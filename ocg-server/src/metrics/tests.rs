use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};

use axum::{
    body::{Body, to_bytes},
    http::{Method, Request, StatusCode, header::CONTENT_TYPE},
};
use deadpool_postgres::Status as PoolStatus;
use tower::ServiceExt;

use crate::types::workers::{
    EnrollmentQueueHealth, MeetingsQueueHealth, QueueHealth, WorkerQueueHealth,
};

use super::*;

#[test]
fn test_activity_tracker_drops_metrics() {
    // Setup an isolated Prometheus recorder
    let recorder = build_test_recorder();

    // Initialize and increment both drop kinds
    metrics::with_local_recorder(&recorder, || {
        init_activity_tracker_metrics();
        record_activity_tracker_dropped_event();
        record_activity_tracker_dropped_event();
        record_activity_tracker_dropped_utm_attribution();
    });

    // Check rendered Prometheus counters
    let rendered = recorder.handle().render();
    assert!(
        rendered.contains(r#"ocg_activity_tracker_drops_total{kind="event"} 2"#),
        "{rendered}"
    );
    assert!(
        rendered.contains(r#"ocg_activity_tracker_drops_total{kind="utm_attribution"} 1"#),
        "{rendered}"
    );
}

#[test]
fn test_db_pool_metrics() {
    // Setup an isolated Prometheus recorder and verify error counter is zero-initialized
    let recorder = build_test_recorder();
    let initial = recorder.handle().render();
    assert!(
        initial.contains("ocg_db_pool_checkout_errors_total 0\n"),
        "{initial}"
    );

    // Record pool status plus one successful and one failed checkout
    let saturated_status = PoolStatus {
        max_size: 25,
        size: 25,
        available: 0,
        waiting: 3,
    };
    metrics::with_local_recorder(&recorder, || {
        record_db_pool_status(saturated_status);
        record_db_pool_checkout(Duration::from_millis(12), true);
        record_db_pool_checkout(Duration::from_millis(250), false);
    });

    // Check pool gauges, checkout error counter, and wait histogram are exported
    let rendered = recorder.handle().render();
    assert!(rendered.contains("ocg_db_pool_available 0\n"), "{rendered}");
    assert!(rendered.contains("ocg_db_pool_max_size 25\n"), "{rendered}");
    assert!(rendered.contains("ocg_db_pool_size 25\n"), "{rendered}");
    assert!(rendered.contains("ocg_db_pool_waiting 3\n"), "{rendered}");
    assert!(
        rendered.contains("ocg_db_pool_checkout_errors_total 1\n"),
        "{rendered}"
    );
    assert!(
        rendered.contains("ocg_db_pool_wait_duration_seconds_count 2\n"),
        "{rendered}"
    );
    assert!(
        rendered.contains(r#"ocg_db_pool_wait_duration_seconds_bucket{le="+Inf"} 2"#),
        "{rendered}"
    );
}

#[test]
fn test_http_request_metrics_bounds_method_labels() {
    // Setup an isolated Prometheus recorder and a custom HTTP method
    let recorder = build_test_recorder();
    let custom_method = Method::from_bytes(b"PROPFIND").unwrap();

    // Record a known method and an arbitrary custom method
    metrics::with_local_recorder(&recorder, || {
        record_http_request(
            &Method::GET,
            "/livez".to_string(),
            StatusCode::OK,
            Duration::from_millis(4),
        );
        record_http_request(
            &custom_method,
            "fallback".to_string(),
            StatusCode::NOT_FOUND,
            Duration::from_millis(15),
        );
    });

    // Check custom methods collapse into OTHER and histogram buckets are emitted
    let rendered = recorder.handle().render();
    assert!(
        rendered.contains(r#"ocg_http_requests_total{method="GET",path="/livez",status="200"} 1"#),
        "{rendered}"
    );
    assert!(
        rendered
            .contains(r#"ocg_http_requests_total{method="OTHER",path="fallback",status="404"} 1"#),
        "{rendered}"
    );
    assert!(
        rendered
            .contains(r#"ocg_http_request_duration_seconds_count{method="GET",path="/livez"} 1"#),
        "{rendered}"
    );
    assert!(
        rendered.contains(
            r#"ocg_http_request_duration_seconds_bucket{method="OTHER",path="fallback",le="+Inf"} 1"#
        ),
        "{rendered}"
    );
}

#[tokio::test]
async fn test_metrics_endpoint_renders_prometheus_output_and_refreshes_pool_status() {
    // Setup an isolated recorder and a dynamic pool status provider
    let recorder = build_test_recorder();
    let available = Arc::new(AtomicUsize::new(19));
    let available_for_scrape = Arc::clone(&available);
    let router = build_metrics_router(
        recorder.handle(),
        Arc::new(move || PoolStatus {
            max_size: 25,
            size: 20,
            available: available_for_scrape.load(Ordering::Relaxed),
            waiting: 0,
        }),
    );

    // Scrape `/metrics` and verify content type and initial pool gauges
    let response = with_local_recorder_future(
        &recorder,
        router
            .clone()
            .oneshot(Request::builder().uri("/metrics").body(Body::empty()).unwrap()),
    )
    .await
    .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.headers().get(CONTENT_TYPE).unwrap(),
        PROMETHEUS_CONTENT_TYPE
    );
    let body =
        String::from_utf8(to_bytes(response.into_body(), usize::MAX).await.unwrap().to_vec())
            .unwrap();
    assert!(body.contains("ocg_db_pool_available 19\n"), "{body}");
    assert!(body.contains("ocg_db_pool_size 20\n"), "{body}");

    // Change pool availability and verify the next scrape refreshes the gauge live
    available.store(14, Ordering::Relaxed);
    let response = with_local_recorder_future(
        &recorder,
        router.oneshot(Request::builder().uri("/metrics").body(Body::empty()).unwrap()),
    )
    .await
    .unwrap();
    let body =
        String::from_utf8(to_bytes(response.into_body(), usize::MAX).await.unwrap().to_vec())
            .unwrap();
    assert!(body.contains("ocg_db_pool_available 14\n"), "{body}");
}

#[tokio::test]
async fn test_metrics_server_serves_over_tcp_and_bounds_shutdown() {
    // Setup an isolated recorder and start the listener on an ephemeral loopback port
    let recorder = build_test_recorder();
    metrics::with_local_recorder(&recorder, || {
        record_worker_registered("notifications", 2, 0);
    });
    let server = MetricsServer::start_with_handle(
        "127.0.0.1:0".parse().unwrap(),
        recorder.handle(),
        Arc::new(|| PoolStatus {
            max_size: 25,
            size: 10,
            available: 8,
            waiting: 0,
        }),
    )
    .await
    .unwrap();
    let addr = server.local_addr;

    // Scrape `/metrics` over a real TCP connection and verify Prometheus exposition output
    let response = reqwest::get(format!("http://{addr}/metrics")).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.headers().get(CONTENT_TYPE).unwrap(),
        PROMETHEUS_CONTENT_TYPE
    );
    let body = response.text().await.unwrap();
    assert!(
        body.contains(r#"ocg_worker_running{worker="notifications"} 2"#),
        "{body}"
    );

    // Hold an unfinished HTTP request open to simulate a stalled scrape client
    let mut stalled_client = tokio::net::TcpStream::connect(addr).await.unwrap();
    tokio::io::AsyncWriteExt::write_all(&mut stalled_client, b"GET /metrics HTTP/1.1\r\n")
        .await
        .unwrap();

    // Check shutdown aborts within its grace period instead of hanging on the stalled client
    timeout(
        Duration::from_secs(1),
        server.shutdown_with_grace_period(Duration::from_millis(50)),
    )
    .await
    .expect("metrics server shutdown to complete within grace period");
}

#[test]
fn test_rate_limit_verdict_metrics() {
    // Setup an isolated Prometheus recorder
    let recorder = build_test_recorder();

    // Record verdicts across modes and limits
    metrics::with_local_recorder(&recorder, || {
        record_rate_limit_verdict("log_in", "allow");
        record_rate_limit_verdict("log_in", "allow_over_limit");
        record_rate_limit_verdict("image_uploads", "reject");
    });

    // Check rendered Prometheus counters
    let rendered = recorder.handle().render();
    assert!(
        rendered.contains(r#"ocg_rate_limit_verdicts_total{limit="log_in",verdict="allow"} 1"#),
        "{rendered}"
    );
    assert!(
        rendered.contains(
            r#"ocg_rate_limit_verdicts_total{limit="log_in",verdict="allow_over_limit"} 1"#
        ),
        "{rendered}"
    );
    assert!(
        rendered
            .contains(r#"ocg_rate_limit_verdicts_total{limit="image_uploads",verdict="reject"} 1"#),
        "{rendered}"
    );
}

#[test]
fn test_worker_and_queue_health_metrics() {
    // Setup an isolated Prometheus recorder and a full queue health snapshot
    let recorder = build_test_recorder();
    let health = WorkerQueueHealth {
        badge_award_jobs: QueueHealth {
            failed: 2,
            pending: 3,
            processing: 1,
            unknown: 0,

            oldest_pending_age_secs: Some(90),
        },
        enrollment: EnrollmentQueueHealth {
            overdue_admission_offers: 4,
            overdue_checkout_holds: 5,
        },
        meetings: MeetingsQueueHealth {
            auto_end_pending: 6,
            auto_end_processing: 1,
            out_of_sync_pending: 7,
            out_of_sync_processing: 2,
        },
        notifications: QueueHealth {
            failed: 8,
            pending: 9,
            processing: 2,
            unknown: 3,

            oldest_pending_age_secs: Some(180),
        },
        payment_jobs: QueueHealth {
            failed: 1,
            pending: 0,
            processing: 1,
            unknown: 0,

            oldest_pending_age_secs: None,
        },
    };

    // Record worker lifecycle events and queue health
    metrics::with_local_recorder(&recorder, || {
        record_worker_registered("notifications", 2, 0);
        record_worker_panic("notifications");
        record_worker_running("notifications", 1);
        record_worker_exhausted("notifications", 1);
        record_worker_early_return("enrollment");
        record_worker_queue_health(&health);
    });

    // Check worker and queue metrics are exported accurately
    let rendered = recorder.handle().render();
    for expected in [
        r#"ocg_worker_exhausted{worker="notifications"} 1"#,
        r#"ocg_worker_running{worker="notifications"} 1"#,
        r#"ocg_worker_panics_total{worker="notifications"} 1"#,
        r#"ocg_worker_early_returns_total{worker="enrollment"} 1"#,
        r#"ocg_worker_queue_jobs{queue="badge_award_jobs",status="failed"} 2"#,
        r#"ocg_worker_queue_jobs{queue="badge_award_jobs",status="pending"} 3"#,
        r#"ocg_worker_queue_jobs{queue="badge_award_jobs",status="processing"} 1"#,
        r#"ocg_worker_queue_jobs{queue="badge_award_jobs",status="unknown"} 0"#,
        r#"ocg_worker_queue_oldest_pending_age_seconds{queue="badge_award_jobs"} 90"#,
        r#"ocg_worker_queue_jobs{queue="notifications",status="failed"} 8"#,
        r#"ocg_worker_queue_jobs{queue="notifications",status="pending"} 9"#,
        r#"ocg_worker_queue_jobs{queue="notifications",status="processing"} 2"#,
        r#"ocg_worker_queue_jobs{queue="notifications",status="unknown"} 3"#,
        r#"ocg_worker_queue_oldest_pending_age_seconds{queue="notifications"} 180"#,
        r#"ocg_worker_queue_jobs{queue="payment_jobs",status="failed"} 1"#,
        r#"ocg_worker_queue_jobs{queue="payment_jobs",status="pending"} 0"#,
        r#"ocg_worker_queue_jobs{queue="payment_jobs",status="processing"} 1"#,
        r#"ocg_worker_queue_jobs{queue="payment_jobs",status="unknown"} 0"#,
        r#"ocg_worker_queue_oldest_pending_age_seconds{queue="payment_jobs"} 0"#,
        r#"ocg_worker_queue_jobs{queue="meetings_auto_end",status="pending"} 6"#,
        r#"ocg_worker_queue_jobs{queue="meetings_auto_end",status="processing"} 1"#,
        r#"ocg_worker_queue_jobs{queue="meetings_out_of_sync",status="pending"} 7"#,
        r#"ocg_worker_queue_jobs{queue="meetings_out_of_sync",status="processing"} 2"#,
        r#"ocg_worker_queue_jobs{queue="enrollment_admission_offers",status="overdue"} 4"#,
        r#"ocg_worker_queue_jobs{queue="enrollment_checkout_holds",status="overdue"} 5"#,
    ] {
        assert!(
            rendered.contains(expected),
            "missing {expected} in:\n{rendered}"
        );
    }
}

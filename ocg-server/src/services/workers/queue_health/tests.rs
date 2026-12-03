use std::sync::Arc;

use mockall::Sequence;
use tokio_util::sync::CancellationToken;

use crate::{
    db::mock::MockDB,
    metrics::{build_test_recorder, with_local_recorder_future},
    types::workers::{EnrollmentQueueHealth, MeetingsQueueHealth, QueueHealth, WorkerQueueHealth},
};

use super::{Reporter, WorkerRegistry};

#[tokio::test]
async fn test_report_leaves_freshness_timestamp_at_zero_when_initial_read_fails() {
    // Fail the very first queue health read
    let mut db = MockDB::new();
    db.expect_get_worker_queue_health()
        .times(1)
        .return_once(|| Err(anyhow::anyhow!("health unavailable")));

    // Report under a fresh recorder and check the freshness gauge stays at 0
    let recorder = build_test_recorder();
    let reporter = reporter(db);
    let rendered = with_local_recorder_future(&recorder, async {
        reporter.report().await;
        recorder.handle().render()
    })
    .await;

    assert!(
        rendered.contains("ocg_worker_queue_health_last_success_timestamp_seconds 0\n"),
        "{rendered}"
    );
}

#[tokio::test]
async fn test_report_reads_queue_health_once_per_report() {
    // Return backlog signals for every queue, then fail the next read
    let mut db = MockDB::new();
    let mut seq = Sequence::new();
    db.expect_get_worker_queue_health()
        .times(1)
        .in_sequence(&mut seq)
        .return_once(|| {
            Ok(WorkerQueueHealth {
                badge_award_jobs: QueueHealth {
                    failed: 1,
                    pending: 1,
                    processing: 0,
                    unknown: 0,

                    oldest_pending_age_secs: Some(30),
                },
                enrollment: EnrollmentQueueHealth {
                    overdue_admission_offers: 2,
                    overdue_checkout_holds: 1,
                },
                meetings: MeetingsQueueHealth {
                    auto_end_pending: 1,
                    auto_end_processing: 0,
                    out_of_sync_pending: 3,
                    out_of_sync_processing: 1,
                },
                notifications: QueueHealth {
                    failed: 2,
                    pending: 3,
                    processing: 1,
                    unknown: 1,

                    oldest_pending_age_secs: Some(120),
                },
                payment_jobs: QueueHealth {
                    failed: 0,
                    pending: 0,
                    processing: 0,
                    unknown: 0,

                    oldest_pending_age_secs: None,
                },
            })
        });
    db.expect_get_worker_queue_health()
        .times(1)
        .in_sequence(&mut seq)
        .return_once(|| Err(anyhow::anyhow!("health unavailable")));

    // Report once (succeeds), capture rendered snapshot, then report again (fails)
    let recorder = build_test_recorder();
    let reporter = reporter(db);
    let after_success = with_local_recorder_future(&recorder, async {
        reporter.report().await;
        recorder.handle().render()
    })
    .await;
    let after_error = with_local_recorder_future(&recorder, async {
        reporter.report().await;
        recorder.handle().render()
    })
    .await;

    // Check queue gauges and freshness timestamp were exported from the successful read
    assert!(
        after_success.contains(r#"ocg_worker_queue_jobs{queue="notifications",status="failed"} 2"#),
        "{after_success}"
    );
    assert!(
        after_success
            .contains(r#"ocg_worker_queue_jobs{queue="notifications",status="unknown"} 1"#),
        "{after_success}"
    );
    assert!(
        after_success
            .contains(r#"ocg_worker_queue_jobs{queue="meetings_out_of_sync",status="pending"} 3"#),
        "{after_success}"
    );
    assert!(
        after_success.contains(
            r#"ocg_worker_queue_jobs{queue="enrollment_admission_offers",status="overdue"} 2"#
        ),
        "{after_success}"
    );

    // Check a failed read does not advance the last-success freshness timestamp
    let timestamp_line = |rendered: &str| {
        rendered
            .lines()
            .find(|line| {
                line.starts_with("ocg_worker_queue_health_last_success_timestamp_seconds ")
            })
            .expect("last-success timestamp gauge to be rendered")
            .to_string()
    };
    let success_ts = timestamp_line(&after_success);
    assert_eq!(timestamp_line(&after_error), success_ts);
}

#[tokio::test]
async fn test_run_stops_during_initial_delay_when_cancelled() {
    // Reject every queue health read
    let mut db = MockDB::new();
    db.expect_get_worker_queue_health().times(0);

    // Cancel before the initial delay elapses
    let reporter = reporter(db);
    reporter.cancellation_token.cancel();
    reporter.run().await;
}

// Helpers.

/// Creates a queue health reporter with a fresh cancellation token.
fn reporter(db: MockDB) -> Reporter {
    Reporter {
        cancellation_token: CancellationToken::new(),
        db: Arc::new(db),
        worker_registry: WorkerRegistry::new(),
    }
}

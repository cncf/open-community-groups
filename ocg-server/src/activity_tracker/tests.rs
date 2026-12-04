//! Tests for the activity tracking module.
//!
//! These tests verify that activities are flushed both periodically and on
//! shutdown, and that no flush occurs if no activities are tracked.

use std::sync::atomic::AtomicUsize;

use anyhow::anyhow;
use mockall::predicate::eq;
use tokio::time::{sleep, timeout};

use crate::{
    db::activity_tracker::MockDBActivityTracker, services::workers::WorkerRegistry,
    test_util::wait_until,
};

use super::*;

/// Static entity IDs used for testing.
static COMMUNITY1_ID: LazyLock<Uuid> =
    LazyLock::new(|| Uuid::parse_str("00000000-0000-0000-0000-000000000201").unwrap());
static COMMUNITY2_ID: LazyLock<Uuid> =
    LazyLock::new(|| Uuid::parse_str("00000000-0000-0000-0000-000000000202").unwrap());
static EVENT1_ID: LazyLock<Uuid> =
    LazyLock::new(|| Uuid::parse_str("00000000-0000-0000-0000-000000000001").unwrap());
static EVENT2_ID: LazyLock<Uuid> =
    LazyLock::new(|| Uuid::parse_str("00000000-0000-0000-0000-000000000002").unwrap());
static GROUP1_ID: LazyLock<Uuid> =
    LazyLock::new(|| Uuid::parse_str("00000000-0000-0000-0000-000000000101").unwrap());
static GROUP2_ID: LazyLock<Uuid> =
    LazyLock::new(|| Uuid::parse_str("00000000-0000-0000-0000-000000000102").unwrap());

/// Test that activities are flushed when the tracker is stopped.
#[tokio::test]
async fn test_flushes_activities_on_stop() {
    // Setup mock database
    let day = current_day();
    let mut mock_db = MockDBActivityTracker::new();
    mock_db
        .expect_update_community_views()
        .with(eq(vec![
            (*COMMUNITY1_ID, day.clone(), 2),
            (*COMMUNITY2_ID, day.clone(), 1),
        ]))
        .times(1)
        .returning(|_| Ok(()));
    mock_db
        .expect_update_event_views()
        .with(eq(vec![
            (*EVENT1_ID, day.clone(), 2),
            (*EVENT2_ID, day.clone(), 1),
        ]))
        .times(1)
        .returning(|_| Ok(()));
    mock_db
        .expect_update_group_views()
        .with(eq(vec![(*GROUP1_ID, day.clone(), 2), (*GROUP2_ID, day, 1)]))
        .times(1)
        .returning(|_| Ok(()));
    let mock_db = Arc::new(mock_db);

    // Setup tracker and track some activities
    let background_tasks = BackgroundTasks::new(Duration::from_secs(5));
    let registry = background_tasks.registry();
    let tracker = ActivityTrackerDB::new(mock_db.clone(), &background_tasks);
    tracker
        .track(Activity::CommunityView {
            community_id: *COMMUNITY1_ID,
        })
        .await
        .unwrap();
    tracker
        .track(Activity::CommunityView {
            community_id: *COMMUNITY1_ID,
        })
        .await
        .unwrap();
    tracker
        .track(Activity::CommunityView {
            community_id: *COMMUNITY2_ID,
        })
        .await
        .unwrap();
    tracker
        .track(Activity::EventView {
            event_id: *EVENT1_ID,
            utm: None,
        })
        .await
        .unwrap();
    tracker
        .track(Activity::EventView {
            event_id: *EVENT1_ID,
            utm: None,
        })
        .await
        .unwrap();
    tracker
        .track(Activity::EventView {
            event_id: *EVENT2_ID,
            utm: None,
        })
        .await
        .unwrap();
    tracker
        .track(Activity::GroupView {
            group_id: *GROUP1_ID,
        })
        .await
        .unwrap();
    tracker
        .track(Activity::GroupView {
            group_id: *GROUP1_ID,
        })
        .await
        .unwrap();
    tracker
        .track(Activity::GroupView {
            group_id: *GROUP2_ID,
        })
        .await
        .unwrap();

    // Stop the tracker and check the shutdown flush wrote every counter
    background_tasks.shutdown().await;
    assert_no_unexpected_exits(&registry);
    drop(mock_db);
}

/// Test that activities are flushed periodically.
#[tokio::test(start_paused = true)]
async fn test_flushes_activities_periodically() {
    // Setup mock database counting the writes it receives
    let day = current_day();
    let writes = Arc::new(AtomicUsize::new(0));
    let mut mock_db = MockDBActivityTracker::new();
    let community_writes = writes.clone();
    mock_db
        .expect_update_community_views()
        .with(eq(vec![(*COMMUNITY1_ID, day.clone(), 1)]))
        .times(1)
        .returning(move |_| {
            community_writes.fetch_add(1, Ordering::SeqCst);
            Ok(())
        });
    let event_writes = writes.clone();
    mock_db
        .expect_update_event_views()
        .with(eq(vec![(*EVENT1_ID, day.clone(), 1)]))
        .times(1)
        .returning(move |_| {
            event_writes.fetch_add(1, Ordering::SeqCst);
            Ok(())
        });
    let group_writes = writes.clone();
    mock_db
        .expect_update_group_views()
        .with(eq(vec![(*GROUP1_ID, day, 1)]))
        .times(1)
        .returning(move |_| {
            group_writes.fetch_add(1, Ordering::SeqCst);
            Ok(())
        });
    let mock_db = Arc::new(mock_db);

    // Setup tracker and track some activities
    let background_tasks = BackgroundTasks::new(Duration::from_secs(5));
    let registry = background_tasks.registry();
    let tracker = ActivityTrackerDB::new(mock_db.clone(), &background_tasks);
    tracker
        .track(Activity::CommunityView {
            community_id: *COMMUNITY1_ID,
        })
        .await
        .unwrap();
    tracker
        .track(Activity::EventView {
            event_id: *EVENT1_ID,
            utm: None,
        })
        .await
        .unwrap();
    tracker
        .track(Activity::GroupView {
            group_id: *GROUP1_ID,
        })
        .await
        .unwrap();

    // Check the periodic flush writes every counter before shutdown is requested
    wait_until(|| writes.load(Ordering::SeqCst) == 3).await;

    // Stop the tracker and check the workers stopped cleanly with nothing left to flush
    background_tasks.shutdown().await;
    assert_no_unexpected_exits(&registry);
    drop(mock_db);
}

/// Test that nothing is flushed if no activities are tracked.
#[tokio::test(start_paused = true)]
async fn test_skips_flush_when_no_activities_are_tracked() {
    // Setup tracker with no activities tracked and a database expecting no writes
    let background_tasks = BackgroundTasks::new(Duration::from_secs(5));
    let registry = background_tasks.registry();
    let _tracker =
        ActivityTrackerDB::new(Arc::new(MockDBActivityTracker::new()), &background_tasks);

    // Wait long enough for a periodic flush attempt
    sleep(FLUSH_FREQUENCY * 2).await;

    // Stop the tracker and check no write reached the database
    background_tasks.shutdown().await;
    assert_no_unexpected_exits(&registry);
}

/// Test that queued activities are drained into the final shutdown batch.
#[tokio::test]
async fn test_drains_queued_activities_on_stop() {
    // Setup channels and cancellation state
    let day = current_day();
    let (activities_tx, activities_rx) = mpsc::channel(10);
    let (batches_tx, mut batches_rx) = mpsc::channel(1);
    let cancellation_token = CancellationToken::new();

    // Queue activities before the aggregator starts listening
    activities_tx
        .send(Activity::CommunityView {
            community_id: *COMMUNITY1_ID,
        })
        .await
        .unwrap();
    activities_tx
        .send(Activity::EventView {
            event_id: *EVENT1_ID,
            utm: None,
        })
        .await
        .unwrap();
    activities_tx
        .send(Activity::GroupView {
            group_id: *GROUP1_ID,
        })
        .await
        .unwrap();

    // Start the aggregator and stop it immediately to force a drain
    let aggregator = Aggregator {
        activities_rx: Mutex::new(activities_rx),
        batches_tx,
        cancellation_token: cancellation_token.clone(),
        reported_dropped_events: AtomicU64::new(0),
        reported_dropped_utm_attributions: AtomicU64::new(0),
        stats: Arc::new(ActivityTrackerStats::default()),
    };
    let aggregator_handle = tokio::spawn(async move {
        aggregator.run().await;
    });
    cancellation_token.cancel();
    aggregator_handle.await.unwrap();

    // Verify all queued activities were included in the final batch
    let batches = batches_rx.recv().await.unwrap();
    assert_eq!(
        prepare_batch_data(&batches.community_views),
        vec![(*COMMUNITY1_ID, day.clone(), 1)]
    );
    assert_eq!(
        prepare_batch_data(&batches.event_views),
        vec![(*EVENT1_ID, day.clone(), 1)]
    );
    assert_eq!(
        prepare_batch_data(&batches.group_views),
        vec![(*GROUP1_ID, day, 1)]
    );
}

/// Test that a batch stops accepting new keys at the cap and counts the overflow.
#[test]
fn test_batches_cap_distinct_keys_and_reject_overflow() {
    // Fill the batch with the maximum number of distinct keys
    let mut batches = Batches::new();
    for _ in 0..MAX_BATCH_KEYS {
        assert_eq!(
            batches.aggregate_activity(Activity::EventView {
                event_id: Uuid::new_v4(),
                utm: None,
            }),
            AggregationOutcome::Counted
        );
    }

    // Check a new key is rejected while an existing key still aggregates
    assert_eq!(
        batches.aggregate_activity(Activity::GroupView {
            group_id: *GROUP1_ID,
        }),
        AggregationOutcome::Dropped
    );
    let existing_event_id = *batches.event_views.keys().next().map(|(id, _)| id).unwrap();
    assert_eq!(
        batches.aggregate_activity(Activity::EventView {
            event_id: existing_event_id,
            utm: None,
        }),
        AggregationOutcome::Counted
    );
    assert_eq!(batches.total_keys, MAX_BATCH_KEYS);
    assert!(batches.group_views.is_empty());
}

#[test]
fn test_batches_cap_utm_keys_without_dropping_views() {
    // Fill the batch with the maximum number of distinct UTM keys
    let mut batches = Batches::new();
    for index in 0..MAX_BATCH_UTM_KEYS {
        assert_eq!(
            batches.aggregate_activity(Activity::EventView {
                event_id: *EVENT1_ID,
                utm: UtmParams::new(None, None, Some(&format!("source-{index}"))),
            }),
            AggregationOutcome::Counted
        );
    }

    // Check a new UTM key only drops the attribution while the view still counts
    assert_eq!(
        batches.aggregate_activity(Activity::EventView {
            event_id: *EVENT1_ID,
            utm: UtmParams::new(None, None, Some("overflow")),
        }),
        AggregationOutcome::AttributionDropped
    );
    assert_eq!(
        batches.event_views.get(&(*EVENT1_ID, current_day())),
        Some(&u32::try_from(MAX_BATCH_UTM_KEYS + 1).unwrap())
    );
    assert_eq!(batches.total_keys, 1);
    assert_eq!(batches.total_utm_keys, MAX_BATCH_UTM_KEYS);

    // Check an existing UTM key still aggregates at the cap
    assert_eq!(
        batches.aggregate_activity(Activity::EventView {
            event_id: *EVENT1_ID,
            utm: UtmParams::new(None, None, Some("source-0")),
        }),
        AggregationOutcome::Counted
    );
    assert_eq!(batches.total_utm_keys, MAX_BATCH_UTM_KEYS);
}

#[test]
fn test_batches_count_utm_attribution_alongside_views() {
    // Aggregate attributed and unattributed views of the same event
    let day = current_day();
    let newsletter = UtmParams::new(Some("launch"), Some("email"), Some("newsletter"));
    let social = UtmParams::new(None, None, Some("mastodon"));
    let mut batches = Batches::new();
    for utm in [newsletter.clone(), newsletter, social, None] {
        assert_eq!(
            batches.aggregate_activity(Activity::EventView {
                event_id: *EVENT1_ID,
                utm,
            }),
            AggregationOutcome::Counted
        );
    }

    // Check every view counts once and attributed views count per UTM parameters
    assert_eq!(
        prepare_batch_data(&batches.event_views),
        vec![(*EVENT1_ID, day.clone(), 4)]
    );
    assert_eq!(
        prepare_utm_batch_data(&batches.event_views_utm),
        vec![
            (
                *EVENT1_ID,
                day.clone(),
                String::new(),
                String::new(),
                "mastodon".to_string(),
                1
            ),
            (
                *EVENT1_ID,
                day,
                "launch".to_string(),
                "email".to_string(),
                "newsletter".to_string(),
                2
            ),
        ]
    );
    assert_eq!(batches.total_keys, 1);
    assert_eq!(batches.total_utm_keys, 2);
}

#[test]
fn test_batches_skip_utm_attribution_of_dropped_views() {
    // Fill the batch with the maximum number of distinct view keys
    let mut batches = Batches::new();
    for _ in 0..MAX_BATCH_KEYS {
        assert_eq!(
            batches.aggregate_activity(Activity::GroupView {
                group_id: Uuid::new_v4(),
            }),
            AggregationOutcome::Counted
        );
    }

    // Check a dropped view is not attributed either
    assert_eq!(
        batches.aggregate_activity(Activity::EventView {
            event_id: *EVENT1_ID,
            utm: UtmParams::new(None, None, Some("newsletter")),
        }),
        AggregationOutcome::Dropped
    );
    assert!(batches.event_views.is_empty());
    assert!(batches.event_views_utm.is_empty());
    assert_eq!(batches.total_utm_keys, 0);
}

/// Test that a busy flusher does not block the aggregator and pending counters keep merging.
#[tokio::test(start_paused = true)]
async fn test_keeps_aggregating_when_flusher_is_busy() {
    // Setup a batches queue whose only slot is taken to simulate a busy flusher
    let day = current_day();
    let (activities_tx, activities_rx) = mpsc::channel(10);
    let (batches_tx, mut batches_rx) = mpsc::channel(1);
    batches_tx.send(Batches::new()).await.unwrap();

    // Start the aggregator
    let cancellation_token = CancellationToken::new();
    let stats = Arc::new(ActivityTrackerStats::default());
    let aggregator = Aggregator {
        activities_rx: Mutex::new(activities_rx),
        batches_tx,
        cancellation_token: cancellation_token.clone(),
        reported_dropped_events: AtomicU64::new(0),
        reported_dropped_utm_attributions: AtomicU64::new(0),
        stats: stats.clone(),
    };
    let aggregator_handle = tokio::spawn(async move {
        aggregator.run().await;
    });

    // Track an activity and let a flush tick pass while the flusher is busy
    activities_tx
        .send(Activity::CommunityView {
            community_id: *COMMUNITY1_ID,
        })
        .await
        .unwrap();
    sleep(FLUSH_FREQUENCY * 2).await;

    // Track another activity for the same key and let it be aggregated while
    // the flusher is still busy, then free the flusher slot
    activities_tx
        .send(Activity::CommunityView {
            community_id: *COMMUNITY1_ID,
        })
        .await
        .unwrap();
    sleep(FLUSH_FREQUENCY * 2).await;
    let placeholder = batches_rx.recv().await.unwrap();
    assert!(placeholder.is_empty());

    // Check the next flush hands over a single merged batch with nothing dropped
    let batches = timeout(FLUSH_FREQUENCY * 5, batches_rx.recv())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        prepare_batch_data(&batches.community_views),
        vec![(*COMMUNITY1_ID, day, 2)]
    );
    assert_eq!(stats.dropped_events(), 0);

    // Stop the aggregator
    cancellation_token.cancel();
    aggregator_handle.await.unwrap();
}

/// Test that a database failure drops the affected counters and the flusher continues.
#[tokio::test]
async fn test_flusher_continues_after_database_failure() {
    // Setup a database that rejects the first batch's community views only
    let day = current_day();
    let mut mock_db = MockDBActivityTracker::new();
    mock_db
        .expect_update_community_views()
        .with(eq(vec![(*COMMUNITY1_ID, day.clone(), 1)]))
        .times(1)
        .returning(|_| Err(anyhow!("database unavailable")));
    mock_db
        .expect_update_event_views()
        .with(eq(vec![(*EVENT1_ID, day.clone(), 1)]))
        .times(1)
        .returning(|_| Ok(()));
    mock_db
        .expect_update_group_views()
        .with(eq(vec![(*GROUP1_ID, day.clone(), 1)]))
        .times(1)
        .returning(|_| Ok(()));

    // Queue two batches: one that fails partially and one that follows it
    let (batches_tx, batches_rx) = mpsc::channel(2);
    let mut first = Batches::new();
    first.aggregate_activity(Activity::CommunityView {
        community_id: *COMMUNITY1_ID,
    });
    first.aggregate_activity(Activity::EventView {
        event_id: *EVENT1_ID,
        utm: None,
    });
    let mut second = Batches::new();
    second.aggregate_activity(Activity::GroupView {
        group_id: *GROUP1_ID,
    });
    batches_tx.send(first).await.unwrap();
    batches_tx.send(second).await.unwrap();
    drop(batches_tx);

    // Run the flusher until the channel closes
    let flusher = Flusher {
        batches_rx: Mutex::new(batches_rx),
        db: Arc::new(mock_db),
    };
    flusher.run().await;
}

#[tokio::test(start_paused = true)]
async fn test_flusher_restarts_after_panic_and_keeps_consuming_batches() {
    // Setup a database that panics on the first batch and persists the second batch
    let day = current_day();
    let second_batch_persisted = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let second_batch_persisted_for_db = second_batch_persisted.clone();
    let mut seq = mockall::Sequence::new();
    let mut mock_db = MockDBActivityTracker::new();
    mock_db
        .expect_update_community_views()
        .with(eq(vec![(*COMMUNITY1_ID, day.clone(), 1)]))
        .times(1)
        .in_sequence(&mut seq)
        .returning(|_| panic!("transient flusher panic"));
    mock_db
        .expect_update_community_views()
        .with(eq(vec![(*COMMUNITY2_ID, day, 1)]))
        .times(1)
        .in_sequence(&mut seq)
        .returning(move |_| {
            second_batch_persisted_for_db.store(true, Ordering::SeqCst);
            Ok(())
        });
    let mock_db = Arc::new(mock_db);

    // Start the tracker and trigger a first flush that panics the flusher
    let background_tasks = BackgroundTasks::new(Duration::from_secs(5));
    let registry = background_tasks.registry();
    let tracker = ActivityTrackerDB::new(mock_db.clone(), &background_tasks);
    tracker
        .track(Activity::CommunityView {
            community_id: *COMMUNITY1_ID,
        })
        .await
        .unwrap();
    sleep(FLUSH_FREQUENCY * 2).await;
    assert_eq!(
        registry.snapshot()["activity-flusher"].unexpected_exits_total,
        1
    );

    // Wait past the restart backoff, queue another activity, and verify the restarted flusher persists it
    sleep(Duration::from_secs(2)).await;
    assert_eq!(registry.snapshot()["activity-flusher"].running, 1);
    tracker
        .track(Activity::CommunityView {
            community_id: *COMMUNITY2_ID,
        })
        .await
        .unwrap();
    sleep(FLUSH_FREQUENCY * 2).await;

    // Check the restarted flusher persisted the second batch with no further panics
    assert!(second_batch_persisted.load(Ordering::SeqCst));
    assert_eq!(
        registry.snapshot()["activity-flusher"].unexpected_exits_total,
        1
    );
    assert_eq!(registry.snapshot()["activity-flusher"].exhausted, 0);

    // Shutdown cleanly so the test body drops the last Arc and verifies mockall expectations
    background_tasks.shutdown().await;
    assert_eq!(registry.snapshot()["activity-flusher"].running, 0);
    drop(mock_db);
}

#[tokio::test]
async fn test_flusher_writes_event_views_utm() {
    // Setup a database expecting the view and UTM counters of one batch
    let day = current_day();
    let mut mock_db = MockDBActivityTracker::new();
    mock_db
        .expect_update_event_views()
        .with(eq(vec![(*EVENT1_ID, day.clone(), 2)]))
        .times(1)
        .returning(|_| Ok(()));
    mock_db
        .expect_update_event_views_utm()
        .with(eq(vec![(
            *EVENT1_ID,
            day,
            String::new(),
            "email".to_string(),
            "newsletter".to_string(),
            1,
        )]))
        .times(1)
        .returning(|_| Ok(()));

    // Queue a batch with one attributed and one unattributed view
    let (batches_tx, batches_rx) = mpsc::channel(1);
    let mut batches = Batches::new();
    batches.aggregate_activity(Activity::EventView {
        event_id: *EVENT1_ID,
        utm: UtmParams::new(None, Some("email"), Some("newsletter")),
    });
    batches.aggregate_activity(Activity::EventView {
        event_id: *EVENT1_ID,
        utm: None,
    });
    batches_tx.send(batches).await.unwrap();
    drop(batches_tx);

    // Run the flusher until the channel closes
    let flusher = Flusher {
        batches_rx: Mutex::new(batches_rx),
        db: Arc::new(mock_db),
    };
    flusher.run().await;
}

/// Test that shutdown completes within the grace period while the flusher is congested.
#[tokio::test(start_paused = true)]
async fn test_shutdown_under_congestion_exits_within_grace_period() {
    // Setup a batches queue whose only slot is taken and never drained
    let (activities_tx, activities_rx) = mpsc::channel(10);
    let (batches_tx, _batches_rx) = mpsc::channel(1);
    batches_tx.send(Batches::new()).await.unwrap();

    // Start the aggregator under shutdown coordination with a five second grace period
    let background_tasks = BackgroundTasks::new(Duration::from_secs(5));
    let stats = Arc::new(ActivityTrackerStats::default());
    let aggregator = Arc::new(Aggregator {
        activities_rx: Mutex::new(activities_rx),
        batches_tx,
        cancellation_token: background_tasks.cancellation_token(),
        reported_dropped_events: AtomicU64::new(0),
        reported_dropped_utm_attributions: AtomicU64::new(0),
        stats: stats.clone(),
    });
    background_tasks.spawn("activity-aggregator", move || {
        let aggregator = aggregator.clone();
        async move {
            aggregator.run().await;
        }
    });

    // Queue an activity so the shutdown flush has a batch to hand over
    activities_tx
        .send(Activity::CommunityView {
            community_id: *COMMUNITY1_ID,
        })
        .await
        .unwrap();

    // Stop the tracker and check shutdown returns at the grace period boundary
    let started_at = Instant::now();
    background_tasks.shutdown().await;
    assert_eq!(started_at.elapsed(), Duration::from_secs(5));
    assert_eq!(stats.dropped_events(), 0);
}

#[test]
fn test_stats_emit_drop_metrics() {
    // Setup an isolated Prometheus recorder and stats counters
    let recorder = crate::metrics::build_test_recorder();
    let stats = ActivityTrackerStats::default();

    // Exercise zero initialization and both drop paths through ActivityTrackerStats
    metrics::with_local_recorder(&recorder, || {
        crate::metrics::init_activity_tracker_metrics();
        stats.record_dropped();
        stats.record_aggregation(AggregationOutcome::Dropped);
        stats.record_aggregation(AggregationOutcome::AttributionDropped);
        stats.record_aggregation(AggregationOutcome::Counted);
    });

    // Check internal atomics and Prometheus counters stay in sync
    assert_eq!(stats.dropped_events(), 2);
    assert_eq!(stats.dropped_utm_attributions(), 1);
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
fn test_stats_record_aggregation_counts_losses_separately() {
    // Record one aggregation outcome of each kind
    let stats = ActivityTrackerStats::default();
    for outcome in [
        AggregationOutcome::AttributionDropped,
        AggregationOutcome::Counted,
        AggregationOutcome::Dropped,
    ] {
        stats.record_aggregation(outcome);
    }

    // Check dropped activities and dropped attributions are counted apart
    assert_eq!(stats.dropped_events(), 1);
    assert_eq!(stats.dropped_utm_attributions(), 1);
}

/// Test that tracking never waits on a full queue and counts the dropped activity.
#[tokio::test]
async fn test_track_drops_activity_when_queue_is_full() {
    // Setup a tracker whose single-slot queue has no consumer
    let (activities_tx, _activities_rx) = mpsc::channel(1);
    let tracker = ActivityTrackerDB {
        activities_tx,
        stats: Arc::new(ActivityTrackerStats::default()),
    };

    // Track two activities without anyone draining the queue
    let result = timeout(Duration::from_secs(1), async {
        tracker
            .track(Activity::EventView {
                event_id: *EVENT1_ID,
                utm: None,
            })
            .await
            .unwrap();
        tracker
            .track(Activity::EventView {
                event_id: *EVENT2_ID,
                utm: None,
            })
            .await
            .unwrap();
    })
    .await;

    // Check the request path returned and the overflow was counted
    assert!(result.is_ok());
    assert_eq!(tracker.stats.dropped_events(), 1);
}

#[test]
fn test_prepare_utm_batch_data_encodes_missing_values_as_empty_strings() {
    // Aggregate a view attributed only to a campaign
    let mut batches = Batches::new();
    batches.aggregate_activity(Activity::EventView {
        event_id: *EVENT1_ID,
        utm: UtmParams::new(Some("spring-launch"), None, None),
    });

    // Check the missing medium and source are encoded as empty strings
    assert_eq!(
        prepare_utm_batch_data(&batches.event_views_utm),
        vec![(
            *EVENT1_ID,
            current_day(),
            "spring-launch".to_string(),
            String::new(),
            String::new(),
            1
        )]
    );
}

// Helpers.

/// Asserts that no activity worker exited unexpectedly.
///
/// Mock panics inside the workers are recorded in the registry instead of
/// failing the test, so this check is what surfaces them.
fn assert_no_unexpected_exits(registry: &WorkerRegistry) {
    for (name, status) in registry.snapshot() {
        assert!(
            status.unexpected_exits.is_empty(),
            "{name} exited unexpectedly: {:?}",
            status.unexpected_exits
        );
    }
}

/// Returns the current day in the tracker date format.
fn current_day() -> Day {
    OffsetDateTime::now_utc().format(&DATE_FORMAT).unwrap()
}

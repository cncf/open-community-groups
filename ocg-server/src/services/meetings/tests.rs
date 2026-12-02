use std::{collections::HashMap, sync::Arc, time::Duration};

use anyhow::anyhow;
use chrono::{DateTime, Utc};
use mockall::Sequence;
use tokio::sync::Notify;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::{
    config::tests::sample_zoom_cfg,
    db::meetings::{MeetingAutoEndCandidate, MockDBMeetings},
};

use super::{
    DynMeetingsProvider, DynMeetingsProviders, Meeting, MeetingAutoEndCheckOutcome,
    MeetingEndResult, MeetingProvider, MeetingProviderError, MeetingProviderMeeting,
    MeetingsAutoEndWorker, MeetingsClaimRecoveryWorker, MeetingsSyncWorker, MockMeetingsProvider,
    SYNC_MAX_ATTEMPTS, SyncAction, SyncError,
};

// MeetingProviderError tests.

#[test]
fn test_meeting_provider_error_retry_classification() {
    let cases = [
        (
            MeetingProviderError::Client("invalid input".to_string()),
            false,
            None,
        ),
        (
            MeetingProviderError::Credentials("invalid_client".to_string()),
            false,
            None,
        ),
        (
            MeetingProviderError::Network("connection refused".to_string()),
            true,
            None,
        ),
        (MeetingProviderError::NotFound, false, None),
        (MeetingProviderError::NoSlotsAvailable, false, None),
        (
            MeetingProviderError::RateLimit {
                retry_after: Duration::from_mins(2),
            },
            true,
            Some(Duration::from_mins(2)),
        ),
        (
            MeetingProviderError::Server("internal error".to_string()),
            true,
            None,
        ),
        (
            MeetingProviderError::Token("expired".to_string()),
            true,
            None,
        ),
    ];
    for (err, is_retryable, retry_after) in cases {
        assert_eq!(err.is_retryable(), is_retryable, "{err:?} is_retryable");
        assert_eq!(err.retry_after(), retry_after, "{err:?} retry_after");
    }
}

// SyncAction::for_meeting tests.

#[test]
fn test_sync_action_for_meeting() {
    let provider_meeting_id = || Some("provider-123".to_string());
    let cases = [
        ("new meeting", None, None, "create"),
        ("new meeting not deleted", None, Some(false), "create"),
        (
            "deleted meeting",
            provider_meeting_id(),
            Some(true),
            "delete",
        ),
        ("deleted meeting never created", None, Some(true), "delete"),
        ("existing meeting", provider_meeting_id(), None, "update"),
        (
            "existing meeting not deleted",
            provider_meeting_id(),
            Some(false),
            "update",
        ),
    ];
    for (case, provider_meeting_id, delete, expected) in cases {
        let meeting = Meeting {
            delete,
            provider_meeting_id,
            ..Default::default()
        };
        let action = match SyncAction::for_meeting(&meeting) {
            SyncAction::Create => "create",
            SyncAction::Delete => "delete",
            SyncAction::Update => "update",
        };
        assert_eq!(action, expected, "{case}");
    }
}

// Meetings workers tests.

#[test]
fn test_retry_delay_for_attempt_applies_exponential_backoff_and_caps() {
    let cases = [
        (-1, None, Duration::from_mins(1)),
        (0, None, Duration::from_mins(1)),
        (1, None, Duration::from_mins(1)),
        (2, None, Duration::from_mins(2)),
        (3, None, Duration::from_mins(4)),
        (4, None, Duration::from_mins(8)),
        (5, None, Duration::from_mins(16)),
        (6, None, Duration::from_mins(30)),
        (9, None, Duration::from_mins(30)),
        (1, Some(Duration::from_secs(30)), Duration::from_mins(1)),
        (1, Some(Duration::from_mins(3)), Duration::from_mins(3)),
        (2, Some(Duration::from_hours(2)), Duration::from_mins(30)),
    ];
    for (attempt, retry_after, expected) in cases {
        assert_eq!(
            MeetingsSyncWorker::retry_delay_for_attempt(attempt, retry_after),
            expected,
            "attempt={attempt}, retry_after={retry_after:?}"
        );
    }
}

#[tokio::test]
async fn test_worker_auto_end_meeting_already_not_running_records_outcome() {
    // Setup database mock
    let candidate = sample_auto_end_candidate("123123123");
    let mut db = MockDBMeetings::new();
    expect_auto_end_claim(&mut db, candidate.clone());
    expect_auto_end_outcome(
        &mut db,
        candidate,
        MeetingAutoEndCheckOutcome::AlreadyNotRunning,
    );

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_end_meeting()
        .times(1)
        .withf(|provider_meeting_id| provider_meeting_id == "123123123")
        .returning(|_| Box::pin(async { Ok(MeetingEndResult::AlreadyNotRunning) }));

    // Setup worker and auto-end meeting
    let worker = sample_auto_end_worker(db, Some(mp));
    let processed = worker.auto_end_meeting().await.unwrap();

    // Check result matches expectations
    assert!(processed);
}

#[tokio::test]
async fn test_worker_auto_end_meeting_auto_ended() {
    // Setup database mock
    let candidate = sample_auto_end_candidate("987654321");
    let mut db = MockDBMeetings::new();
    expect_auto_end_claim(&mut db, candidate.clone());
    expect_auto_end_outcome(&mut db, candidate, MeetingAutoEndCheckOutcome::AutoEnded);

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_end_meeting()
        .times(1)
        .withf(|provider_meeting_id| provider_meeting_id == "987654321")
        .returning(|_| Box::pin(async { Ok(MeetingEndResult::Ended) }));

    // Setup worker and auto-end meeting
    let worker = sample_auto_end_worker(db, Some(mp));
    let processed = worker.auto_end_meeting().await.unwrap();

    // Check result matches expectations
    assert!(processed);
}

#[tokio::test]
async fn test_worker_auto_end_meeting_no_pending_meeting() {
    // Setup database mock
    let mut db = MockDBMeetings::new();
    db.expect_claim_meeting_for_auto_end().times(1).returning(|| Ok(None));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_end_meeting().never();

    // Setup worker and auto-end meeting
    let worker = sample_auto_end_worker(db, Some(mp));
    let processed = worker.auto_end_meeting().await.unwrap();

    // Check result matches expectations
    assert!(!processed);
}

#[tokio::test]
async fn test_worker_auto_end_meeting_credentials_error_releases_claim() {
    // Setup database mock: bad credentials release the auto-end claim instead of abandoning it
    let candidate = sample_auto_end_candidate("601601601");
    let mut db = MockDBMeetings::new();
    expect_auto_end_claim(&mut db, candidate.clone());
    db.expect_set_meeting_auto_end_check_outcome().never();
    db.expect_release_meeting_auto_end_check_claim()
        .times(1)
        .withf(move |recorded| *recorded == candidate)
        .returning(|_| Ok(()));

    // Setup meetings provider mock returning a credentials error
    let mut mp = MockMeetingsProvider::new();
    mp.expect_end_meeting().times(1).returning(|_| {
        Box::pin(async {
            Err(MeetingProviderError::Credentials(
                "invalid_client".to_string(),
            ))
        })
    });

    // Setup worker and auto-end meeting
    let worker = sample_auto_end_worker(db, Some(mp));
    let result = worker.auto_end_meeting().await;

    // Check credentials error propagates so the worker loop pauses before retrying
    assert!(matches!(
        result,
        Err(SyncError::Provider(MeetingProviderError::Credentials(_)))
    ));
}

#[tokio::test]
async fn test_worker_auto_end_meeting_non_retryable_error_records_error_outcome() {
    // Setup database mock
    let candidate = sample_auto_end_candidate("400400400");
    let mut db = MockDBMeetings::new();
    expect_auto_end_claim(&mut db, candidate.clone());
    expect_auto_end_outcome(&mut db, candidate, MeetingAutoEndCheckOutcome::Error);

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_end_meeting()
        .times(1)
        .withf(|provider_meeting_id| provider_meeting_id == "400400400")
        .returning(|_| {
            Box::pin(async { Err(MeetingProviderError::Client("invalid meeting".to_string())) })
        });

    // Setup worker and auto-end meeting
    let worker = sample_auto_end_worker(db, Some(mp));
    let processed = worker.auto_end_meeting().await.unwrap();

    // Check result matches expectations
    assert!(processed);
}

#[tokio::test]
async fn test_worker_auto_end_meeting_not_found_records_not_found_outcome() {
    // Setup database mock
    let candidate = sample_auto_end_candidate("404404404");
    let mut db = MockDBMeetings::new();
    expect_auto_end_claim(&mut db, candidate.clone());
    expect_auto_end_outcome(&mut db, candidate, MeetingAutoEndCheckOutcome::NotFound);

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_end_meeting()
        .times(1)
        .withf(|provider_meeting_id| provider_meeting_id == "404404404")
        .returning(|_| Box::pin(async { Err(MeetingProviderError::NotFound) }));

    // Setup worker and auto-end meeting
    let worker = sample_auto_end_worker(db, Some(mp));
    let processed = worker.auto_end_meeting().await.unwrap();

    // Check result matches expectations
    assert!(processed);
}

#[tokio::test]
async fn test_worker_auto_end_meeting_provider_not_configured_records_error_outcome() {
    // Setup database mock
    let candidate = sample_auto_end_candidate("777777777");
    let mut db = MockDBMeetings::new();
    expect_auto_end_claim(&mut db, candidate.clone());
    expect_auto_end_outcome(&mut db, candidate, MeetingAutoEndCheckOutcome::Error);

    // Setup worker with no providers configured
    let worker = sample_auto_end_worker(db, None);
    let processed = worker.auto_end_meeting().await.unwrap();

    // Check result matches expectations
    assert!(processed);
}

#[tokio::test]
async fn test_worker_auto_end_meeting_retryable_error_releases_claim() {
    // Setup database mock
    let candidate = sample_auto_end_candidate("502502502");
    let mut db = MockDBMeetings::new();
    expect_auto_end_claim(&mut db, candidate.clone());
    db.expect_set_meeting_auto_end_check_outcome().never();
    db.expect_release_meeting_auto_end_check_claim()
        .times(1)
        .withf(move |released| *released == candidate)
        .returning(|_| Ok(()));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_end_meeting().times(1).returning(|_| {
        Box::pin(async { Err(MeetingProviderError::Network("timeout".to_string())) })
    });

    // Setup worker and auto-end meeting
    let worker = sample_auto_end_worker(db, Some(mp));
    let result = worker.auto_end_meeting().await;

    // Check result is a retryable provider error
    assert!(matches!(
        result,
        Err(SyncError::Provider(MeetingProviderError::Network(_)))
    ));
}

#[tokio::test(start_paused = true)]
async fn test_worker_auto_end_run_uses_rate_limit_retry_after() {
    // Setup one rate-limited claim followed by cancellation on the next claim
    let retry_after = Duration::from_secs(45);
    let cancellation_token = CancellationToken::new();
    let cancellation_token_for_claim = cancellation_token.clone();
    let claim_released = Arc::new(Notify::new());
    let claim_released_for_mock = claim_released.clone();
    let candidate = sample_auto_end_candidate("rate-limited-auto-end");
    let mut sequence = Sequence::new();
    let mut db = MockDBMeetings::new();
    db.expect_claim_meeting_for_auto_end()
        .times(1)
        .in_sequence(&mut sequence)
        .return_once(move || Ok(Some(candidate)));
    db.expect_release_meeting_auto_end_check_claim()
        .times(1)
        .in_sequence(&mut sequence)
        .return_once(move |_| {
            claim_released_for_mock.notify_one();
            Ok(())
        });
    db.expect_claim_meeting_for_auto_end()
        .times(1)
        .in_sequence(&mut sequence)
        .return_once(move || {
            cancellation_token_for_claim.cancel();
            Ok(None)
        });
    db.expect_set_meeting_auto_end_check_outcome().never();

    // Return the provider-directed cadence from the first claim
    let mut provider = MockMeetingsProvider::new();
    provider.expect_end_meeting().times(1).returning(move |_| {
        Box::pin(async move { Err(MeetingProviderError::RateLimit { retry_after }) })
    });
    let mut worker = sample_auto_end_worker(db, Some(provider));
    worker.cancellation_token = cancellation_token;

    // Keep the worker paused until the full provider delay elapses
    let worker_task = tokio::spawn(async move { worker.run().await });
    claim_released.notified().await;
    tokio::task::yield_now().await;
    tokio::time::advance(
        retry_after
            .checked_sub(Duration::from_secs(1))
            .expect("rate-limit pause to exceed one second"),
    )
    .await;
    tokio::task::yield_now().await;
    assert!(!worker_task.is_finished());

    // Check the next claim starts as soon as the rate-limit delay ends; the
    // strict mock sequence proves which calls ran
    tokio::time::advance(Duration::from_secs(1)).await;
    tokio::task::yield_now().await;
    assert!(worker_task.is_finished());
    worker_task.await.expect("auto-end worker to stop cleanly");
}

#[tokio::test]
async fn test_worker_claim_recovery_marks_stale_claims_unknown() {
    // Setup database mock
    let mut db = MockDBMeetings::new();
    db.expect_mark_stale_meeting_auto_end_checks_unknown()
        .times(1)
        .withf(|timeout| *timeout == Duration::from_mins(15))
        .returning(|_| Ok(2));
    db.expect_mark_stale_meeting_syncs_unknown()
        .times(1)
        .withf(|timeout| *timeout == Duration::from_mins(15))
        .returning(|_| Ok(3));

    // Setup worker and recover stale claims
    let worker = sample_claim_recovery_worker(db);
    let count = worker.mark_stale_meeting_claims_unknown().await.unwrap();

    // Check result matches expectations
    assert_eq!(count, 5);
}

#[tokio::test]
async fn test_worker_claim_recovery_returns_auto_end_error() {
    // Setup database mock
    let mut db = MockDBMeetings::new();
    db.expect_mark_stale_meeting_auto_end_checks_unknown()
        .times(1)
        .returning(|_| Err(anyhow!("auto-end claim recovery failed")));
    db.expect_mark_stale_meeting_syncs_unknown().never();

    // Setup worker and recover stale claims
    let worker = sample_claim_recovery_worker(db);
    let result = worker.mark_stale_meeting_claims_unknown().await;

    // Check result matches expectations
    assert!(result.is_err());
}

#[tokio::test]
async fn test_worker_claim_recovery_returns_sync_error() {
    // Setup database mock
    let mut db = MockDBMeetings::new();
    db.expect_mark_stale_meeting_auto_end_checks_unknown()
        .times(1)
        .returning(|_| Ok(2));
    db.expect_mark_stale_meeting_syncs_unknown()
        .times(1)
        .returning(|_| Err(anyhow!("sync claim recovery failed")));

    // Setup worker and recover stale claims
    let worker = sample_claim_recovery_worker(db);
    let result = worker.mark_stale_meeting_claims_unknown().await;

    // Check result matches expectations
    assert!(result.is_err());
}

#[tokio::test]
async fn test_worker_sync_meeting_creates_new_meeting() {
    // Setup identifiers and data structures
    let event_id = Uuid::new_v4();
    let meeting_id = Uuid::new_v4();
    let starts_at = chrono::DateTime::from_timestamp(1_900_000_000, 0).unwrap();
    let meeting = Meeting {
        event_id: Some(event_id),
        topic: Some("Test Meeting".to_string()),
        ..sample_create_meeting(meeting_id, starts_at)
    };

    // Setup database mock: the reserved host is stored
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    expect_reserved_zoom_host(&mut db, event_id, starts_at);
    db.expect_add_meeting()
        .times(1)
        .withf(move |m| {
            m.meeting_id == Some(meeting_id)
                && m.provider_meeting_id == Some("zoom-123".to_string())
                && m.provider_host_user_id == Some("host@example.com".to_string())
                && m.join_url == Some("https://zoom.us/j/123".to_string())
                && m.password == Some("secret".to_string())
        })
        .returning(|_| Ok(()));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    expect_zoom_meeting_created(&mut mp, Some("host@example.com"));

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let synced = worker.sync_meeting().await.unwrap();

    // Check result matches expectations
    assert!(synced);
}

#[tokio::test]
async fn test_worker_sync_meeting_keeps_reserved_host_when_provider_reports_none() {
    // Setup identifiers and data structures
    let event_id = Uuid::new_v4();
    let meeting_id = Uuid::new_v4();
    let starts_at = chrono::DateTime::from_timestamp(1_900_000_000, 0).unwrap();
    let meeting = Meeting {
        event_id: Some(event_id),
        topic: Some("Test Meeting".to_string()),
        ..sample_create_meeting(meeting_id, starts_at)
    };

    // Setup database mock: the reserved host is kept when the provider
    // reports no host
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    expect_reserved_zoom_host(&mut db, event_id, starts_at);
    db.expect_add_meeting()
        .times(1)
        .withf(move |m| {
            m.meeting_id == Some(meeting_id)
                && m.provider_meeting_id == Some("zoom-123".to_string())
                && m.provider_host_user_id == Some("host@example.com".to_string())
                && m.join_url == Some("https://zoom.us/j/123".to_string())
                && m.password == Some("secret".to_string())
        })
        .returning(|_| Ok(()));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    expect_zoom_meeting_created(&mut mp, None);

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let synced = worker.sync_meeting().await.unwrap();

    // Check result matches expectations
    assert!(synced);
}

#[tokio::test]
async fn test_worker_sync_meeting_stores_host_owning_adopted_meeting() {
    // Setup identifiers and data structures
    let event_id = Uuid::new_v4();
    let meeting_id = Uuid::new_v4();
    let starts_at = chrono::DateTime::from_timestamp(1_900_000_000, 0).unwrap();
    let meeting = Meeting {
        event_id: Some(event_id),
        topic: Some("Test Meeting".to_string()),
        ..sample_create_meeting(meeting_id, starts_at)
    };

    // Setup database mock: the reserved host differs from the one owning the
    // provider meeting adopted from an interrupted creation
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    expect_reserved_zoom_host(&mut db, event_id, starts_at);
    db.expect_add_meeting()
        .times(1)
        .withf(move |m| {
            m.meeting_id == Some(meeting_id)
                && m.provider_meeting_id == Some("zoom-123".to_string())
                && m.provider_host_user_id == Some("other-host@example.com".to_string())
                && m.join_url == Some("https://zoom.us/j/123".to_string())
                && m.password == Some("secret".to_string())
        })
        .returning(|_| Ok(()));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    expect_zoom_meeting_created(&mut mp, Some("other-host@example.com"));

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let synced = worker.sync_meeting().await.unwrap();

    // Check result matches expectations
    assert!(synced);
}

#[tokio::test]
async fn test_worker_sync_meeting_create_without_duration_records_error() {
    // Setup a create-path meeting without a duration and sync it
    let starts_at = chrono::DateTime::from_timestamp(1_900_040_000, 0).unwrap();
    let meeting = Meeting {
        duration: None,
        ..sample_create_meeting(Uuid::new_v4(), starts_at)
    };
    let synced = sync_unscheduled_create_meeting(meeting, "missing meeting duration").await;

    // Check result matches expectations
    assert!(synced);
}

#[tokio::test]
async fn test_worker_sync_meeting_create_without_start_records_error() {
    // Setup a create-path meeting without a start time and sync it
    let meeting = Meeting {
        starts_at: None,
        ..sample_create_meeting(Uuid::new_v4(), chrono::DateTime::UNIX_EPOCH)
    };
    let synced = sync_unscheduled_create_meeting(meeting, "missing meeting starts_at").await;

    // Check result matches expectations
    assert!(synced);
}

#[tokio::test]
async fn test_worker_sync_meeting_updates_existing_meeting() {
    // Setup identifiers and data structures
    let meeting_id = Uuid::new_v4();
    let provider_meeting_id = "zoom-456".to_string();
    let meeting = Meeting {
        meeting_id: Some(meeting_id),
        provider_meeting_id: Some(provider_meeting_id.clone()),
        topic: Some("Updated Meeting".to_string()),
        ..Default::default()
    };

    // Setup database mock
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_update_meeting()
        .times(1)
        .withf(move |m| {
            m.meeting_id == Some(meeting_id)
                && m.join_url == Some("https://zoom.us/j/456".to_string())
                && m.password == Some("newsecret".to_string())
        })
        .returning(|_| Ok(()));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    let provider_meeting_id_clone = provider_meeting_id.clone();
    mp.expect_update_meeting()
        .times(1)
        .withf(move |pid, _| *pid == provider_meeting_id_clone)
        .returning(|_, _| Box::pin(async { Ok(()) }));
    mp.expect_get_meeting()
        .times(1)
        .withf(move |pid| *pid == provider_meeting_id)
        .returning(|_| {
            Box::pin(async {
                Ok(MeetingProviderMeeting {
                    id: "zoom-456".to_string(),
                    join_url: "https://zoom.us/j/456".to_string(),
                    host_user_id: None,
                    password: Some("newsecret".to_string()),
                })
            })
        });

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let synced = worker.sync_meeting().await.unwrap();

    // Check result matches expectations
    assert!(synced);
}

#[tokio::test]
async fn test_worker_sync_meeting_update_retryable_error_releases_claim() {
    // Setup an existing meeting whose provider update fails transiently on attempt 2
    let meeting_id = Uuid::new_v4();
    let meeting = Meeting {
        meeting_id: Some(meeting_id),
        provider_meeting_id: Some("zoom-456".to_string()),
        sync_attempts: 2,
        ..Default::default()
    };

    // Setup database mock: the claim is released with exponential backoff and nothing is written
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_update_meeting().never();
    db.expect_set_meeting_error().never();
    db.expect_release_meeting_sync_claim()
        .times(1)
        .withf(move |m, retry_after| {
            m.meeting_id == Some(meeting_id) && *retry_after == Some(Duration::from_mins(2))
        })
        .returning(|_, _| Ok(()));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_update_meeting().times(1).returning(|_, _| {
        Box::pin(async { Err(MeetingProviderError::Server("unavailable".to_string())) })
    });
    mp.expect_get_meeting().never();

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let result = worker.sync_meeting().await;

    // Check result is a retryable provider error
    assert!(matches!(
        result,
        Err(SyncError::Provider(MeetingProviderError::Server(_)))
    ));
}

#[tokio::test]
async fn test_worker_sync_meeting_deletes_meeting() {
    // Setup identifiers and data structures
    let meeting_id = Uuid::new_v4();
    let provider_meeting_id = "zoom-789".to_string();
    let meeting = Meeting {
        delete: Some(true),
        meeting_id: Some(meeting_id),
        provider_meeting_id: Some(provider_meeting_id.clone()),
        ..Default::default()
    };

    // Setup database mock
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_delete_meeting()
        .times(1)
        .withf(move |m| m.meeting_id == Some(meeting_id))
        .returning(|_| Ok(()));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_delete_meeting()
        .times(1)
        .withf(move |pid| *pid == provider_meeting_id)
        .returning(|_| Box::pin(async { Ok(()) }));

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let synced = worker.sync_meeting().await.unwrap();

    // Check result matches expectations
    assert!(synced);
}

#[tokio::test]
async fn test_worker_sync_meeting_delete_non_retryable_error_records_error() {
    // Setup a deleted meeting the provider refuses to delete
    let meeting_id = Uuid::new_v4();
    let meeting = Meeting {
        delete: Some(true),
        meeting_id: Some(meeting_id),
        provider_meeting_id: Some("zoom-789".to_string()),
        ..Default::default()
    };

    // Setup database mock: generic error is recorded and the meeting kept
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_delete_meeting().never();
    db.expect_release_meeting_sync_claim().never();
    db.expect_set_meeting_error()
        .times(1)
        .withf(move |m, err| {
            m.meeting_id == Some(meeting_id)
                && err == "Could not synchronize the meeting with the provider. Please try again later or contact an administrator."
                && !err.contains("meeting locked")
        })
        .returning(|_, _| Ok(()));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_delete_meeting().times(1).returning(|_| {
        Box::pin(async { Err(MeetingProviderError::Client("meeting locked".to_string())) })
    });

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let synced = worker.sync_meeting().await.unwrap();

    // Check result matches expectations
    assert!(synced);
}

#[tokio::test]
async fn test_worker_sync_meeting_delete_not_found_succeeds() {
    // Setup identifiers and data structures
    let meeting_id = Uuid::new_v4();
    let provider_meeting_id = "zoom-notfound".to_string();
    let meeting = Meeting {
        delete: Some(true),
        meeting_id: Some(meeting_id),
        provider_meeting_id: Some(provider_meeting_id.clone()),
        ..Default::default()
    };

    // Setup database mock
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_delete_meeting()
        .times(1)
        .withf(move |m| m.meeting_id == Some(meeting_id))
        .returning(|_| Ok(()));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_delete_meeting()
        .times(1)
        .withf(move |pid| *pid == provider_meeting_id)
        .returning(|_| Box::pin(async { Err(MeetingProviderError::NotFound) }));

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let synced = worker.sync_meeting().await.unwrap();

    // Check result matches expectations
    assert!(synced);
}

#[tokio::test]
async fn test_worker_sync_meeting_no_pending_meeting() {
    // Setup database mock
    let mut db = MockDBMeetings::new();
    db.expect_claim_meeting_out_of_sync().times(1).returning(|| Ok(None));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_create_meeting().never();
    mp.expect_update_meeting().never();
    mp.expect_delete_meeting().never();

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let synced = worker.sync_meeting().await.unwrap();

    // Check result matches expectations
    assert!(!synced);
}

#[tokio::test]
async fn test_worker_sync_meeting_delete_credentials_error_stays_on_backoff() {
    // Setup an event delete claim receiving invalid OAuth credentials
    let event_id = Uuid::new_v4();
    let meeting_id = Uuid::new_v4();
    let meeting = Meeting {
        delete: Some(true),
        event_id: Some(event_id),
        meeting_id: Some(meeting_id),
        provider_meeting_id: Some("zoom-delete-creds".to_string()),
        sync_attempts: 1,
        ..Default::default()
    };

    // Setup database mock: delete stays on backoff instead of abandoning the live provider meeting
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_delete_meeting().never();
    db.expect_set_meeting_error().never();
    db.expect_release_meeting_sync_claim()
        .times(1)
        .withf(move |m, retry_after| {
            m.event_id == Some(event_id)
                && m.meeting_id == Some(meeting_id)
                && *retry_after == Some(Duration::from_mins(1))
        })
        .returning(|_, _| Ok(()));

    // Setup meetings provider mock returning a credentials error
    let mut mp = MockMeetingsProvider::new();
    mp.expect_delete_meeting().times(1).returning(|_| {
        Box::pin(async {
            Err(MeetingProviderError::Credentials(
                "invalid_client".to_string(),
            ))
        })
    });

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let result = worker.sync_meeting().await;

    // Check credentials error propagates for backoff on delete claims
    assert!(matches!(
        result,
        Err(SyncError::Provider(MeetingProviderError::Credentials(_)))
    ));
}

#[tokio::test]
async fn test_worker_sync_meeting_orphan_credentials_error_stays_on_backoff_without_deleting() {
    // Setup an orphan meeting delete claim receiving invalid OAuth credentials
    let meeting_id = Uuid::new_v4();
    let meeting = Meeting {
        delete: Some(true),
        meeting_id: Some(meeting_id),
        provider_meeting_id: Some("zoom-orphan-creds".to_string()),
        sync_attempts: SYNC_MAX_ATTEMPTS,
        ..Default::default()
    };

    // Setup database mock: orphan stays on capped backoff instead of deleting its tracking row
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_delete_meeting().never();
    db.expect_set_meeting_error().never();
    db.expect_release_meeting_sync_claim()
        .times(1)
        .withf(move |m, retry_after| {
            m.meeting_id == Some(meeting_id) && *retry_after == Some(Duration::from_mins(30))
        })
        .returning(|_, _| Ok(()));

    // Setup meetings provider mock returning a credentials error
    let mut mp = MockMeetingsProvider::new();
    mp.expect_delete_meeting().times(1).returning(|_| {
        Box::pin(async {
            Err(MeetingProviderError::Credentials(
                "invalid_client".to_string(),
            ))
        })
    });

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let result = worker.sync_meeting().await;

    // Check orphan delete preserves its row and backs off on credentials errors
    assert!(matches!(
        result,
        Err(SyncError::Provider(MeetingProviderError::Credentials(_)))
    ));
}

#[tokio::test]
async fn test_worker_sync_meeting_delete_retryable_error_caps_backoff_past_max_attempts() {
    // Setup an event delete past SYNC_MAX_ATTEMPTS whose provider delete fails transiently
    let event_id = Uuid::new_v4();
    let meeting_id = Uuid::new_v4();
    let meeting = Meeting {
        delete: Some(true),
        event_id: Some(event_id),
        meeting_id: Some(meeting_id),
        provider_meeting_id: Some("zoom-delete".to_string()),
        sync_attempts: SYNC_MAX_ATTEMPTS,
        ..Default::default()
    };

    // Setup database mock: delete stays on capped backoff instead of marking synced
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_delete_meeting().never();
    db.expect_set_meeting_error().never();
    db.expect_release_meeting_sync_claim()
        .times(1)
        .withf(move |m, retry_after| {
            m.event_id == Some(event_id)
                && m.meeting_id == Some(meeting_id)
                && *retry_after == Some(Duration::from_mins(30))
        })
        .returning(|_, _| Ok(()));

    // Setup meetings provider mock returning a retryable outage error
    let mut mp = MockMeetingsProvider::new();
    mp.expect_delete_meeting().times(1).returning(|_| {
        Box::pin(async { Err(MeetingProviderError::Server("unavailable".to_string())) })
    });

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let result = worker.sync_meeting().await;

    // Check result is a retryable provider error
    assert!(matches!(
        result,
        Err(SyncError::Provider(MeetingProviderError::Server(_)))
    ));
}

#[tokio::test]
async fn test_worker_sync_meeting_orphan_retryable_error_caps_backoff_without_deleting() {
    // Setup an orphan meeting past SYNC_MAX_ATTEMPTS whose delete fails transiently
    let meeting_id = Uuid::new_v4();
    let meeting = Meeting {
        delete: Some(true),
        meeting_id: Some(meeting_id),
        provider_meeting_id: Some("zoom-orphan".to_string()),
        sync_attempts: SYNC_MAX_ATTEMPTS,
        ..Default::default()
    };

    // Setup database mock: orphan stays on capped backoff instead of deleting the local row
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_delete_meeting().never();
    db.expect_set_meeting_error().never();
    db.expect_release_meeting_sync_claim()
        .times(1)
        .withf(move |m, retry_after| {
            m.meeting_id == Some(meeting_id) && *retry_after == Some(Duration::from_mins(30))
        })
        .returning(|_, _| Ok(()));

    // Setup meetings provider mock returning a retryable outage error
    let mut mp = MockMeetingsProvider::new();
    mp.expect_delete_meeting().times(1).returning(|_| {
        Box::pin(async { Err(MeetingProviderError::Server("unavailable".to_string())) })
    });

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let result = worker.sync_meeting().await;

    // Check result is a retryable provider error
    assert!(matches!(
        result,
        Err(SyncError::Provider(MeetingProviderError::Server(_)))
    ));
}

#[tokio::test]
async fn test_worker_sync_meeting_retryable_error_exhausted_records_terminal_error() {
    // Setup an event meeting on its final allowed sync attempt
    let event_id = Uuid::new_v4();
    let meeting_id = Uuid::new_v4();
    let starts_at = chrono::DateTime::from_timestamp(1_900_015_000, 0).unwrap();
    let meeting = Meeting {
        event_id: Some(event_id),
        sync_attempts: SYNC_MAX_ATTEMPTS,
        ..sample_create_meeting(meeting_id, starts_at)
    };

    // Setup database mock: terminal generic error is recorded instead of releasing for retry
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_assign_zoom_host_user()
        .times(1)
        .returning(|_, _, _, _, _| Ok(Some("host@example.com".to_string())));
    db.expect_release_meeting_sync_claim().never();
    db.expect_set_meeting_error()
        .times(1)
        .withf(move |m, err| {
            m.meeting_id == Some(meeting_id)
                && err == "The meeting provider could not be reached. Please try again later."
                && !err.contains("timeout")
        })
        .returning(|_, _| Ok(()));

    // Setup meetings provider mock returning a retryable network error
    let mut mp = MockMeetingsProvider::new();
    mp.expect_create_meeting().times(1).returning(|_| {
        Box::pin(async { Err(MeetingProviderError::Network("timeout".to_string())) })
    });

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let synced = worker.sync_meeting().await.unwrap();

    // Check exhausted retryable error completed as terminal
    assert!(synced);
}

#[tokio::test]
async fn test_worker_sync_meeting_retryable_error_releases_claim() {
    // Setup identifiers and data structures on attempt 1
    let meeting_id = Uuid::new_v4();
    let starts_at = chrono::DateTime::from_timestamp(1_900_010_000, 0).unwrap();
    let meeting = Meeting {
        sync_attempts: 1,
        ..sample_create_meeting(meeting_id, starts_at)
    };

    // Setup database mock: attempt 1 schedules the base backoff delay
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_assign_zoom_host_user()
        .times(1)
        .returning(|_, _, _, _, _| Ok(Some("host@example.com".to_string())));
    db.expect_release_meeting_sync_claim()
        .times(1)
        .withf(move |m, retry_after| {
            m.meeting_id == Some(meeting_id) && *retry_after == Some(Duration::from_mins(1))
        })
        .returning(|_, _| Ok(()));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_create_meeting().times(1).returning(|_| {
        Box::pin(async { Err(MeetingProviderError::Network("timeout".to_string())) })
    });

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let result = worker.sync_meeting().await;

    // Check result is a retryable provider error
    assert!(matches!(
        result,
        Err(SyncError::Provider(MeetingProviderError::Network(_)))
    ));
}

#[tokio::test]
async fn test_worker_sync_meeting_retryable_rate_limit_respects_provider_retry_after() {
    // Setup identifiers and data structures on attempt 1 with a longer provider Retry-After
    let meeting_id = Uuid::new_v4();
    let starts_at = chrono::DateTime::from_timestamp(1_900_012_000, 0).unwrap();
    let meeting = Meeting {
        sync_attempts: 1,
        ..sample_create_meeting(meeting_id, starts_at)
    };

    // Setup database mock: the provider Retry-After overrides the shorter attempt-1 backoff
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_assign_zoom_host_user()
        .times(1)
        .returning(|_, _, _, _, _| Ok(Some("host@example.com".to_string())));
    db.expect_release_meeting_sync_claim()
        .times(1)
        .withf(move |m, retry_after| {
            m.meeting_id == Some(meeting_id) && *retry_after == Some(Duration::from_mins(3))
        })
        .returning(|_, _| Ok(()));

    // Setup meetings provider mock returning a 3-minute rate limit
    let mut mp = MockMeetingsProvider::new();
    mp.expect_create_meeting().times(1).returning(|_| {
        Box::pin(async {
            Err(MeetingProviderError::RateLimit {
                retry_after: Duration::from_mins(3),
            })
        })
    });

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let result = worker.sync_meeting().await;

    // Check result is a rate-limit provider error
    assert!(matches!(
        result,
        Err(SyncError::Provider(MeetingProviderError::RateLimit {
            retry_after
        })) if retry_after == Duration::from_mins(3)
    ));
}

#[tokio::test]
async fn test_worker_sync_meeting_non_retryable_error_records_error() {
    // Setup identifiers and data structures
    let meeting_id = Uuid::new_v4();
    let starts_at = chrono::DateTime::from_timestamp(1_900_020_000, 0).unwrap();

    // Setup database mock
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, sample_create_meeting(meeting_id, starts_at));
    db.expect_assign_zoom_host_user()
        .times(1)
        .returning(|_, _, _, _, _| Ok(Some("host@example.com".to_string())));
    db.expect_set_meeting_error()
        .times(1)
        .withf(move |m, err| {
            m.meeting_id == Some(meeting_id)
                && err == "Could not synchronize the meeting with the provider. Please try again later or contact an administrator."
                && !err.contains("invalid meeting data")
        })
        .returning(|_, _| Ok(()));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_create_meeting().times(1).returning(|_| {
        Box::pin(async {
            Err(MeetingProviderError::Client(
                "invalid meeting data".to_string(),
            ))
        })
    });

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let synced = worker.sync_meeting().await.unwrap();

    // Check result matches expectations
    assert!(synced);
}

#[tokio::test]
async fn test_worker_sync_meeting_credentials_error_fails_fast_with_generic_error() {
    // Setup identifiers and data structures on attempt 1
    let meeting_id = Uuid::new_v4();
    let starts_at = chrono::DateTime::from_timestamp(1_900_025_000, 0).unwrap();
    let meeting = Meeting {
        sync_attempts: 1,
        ..sample_create_meeting(meeting_id, starts_at)
    };

    // Setup database mock: bad credentials fail fast without retrying and never leak details
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_assign_zoom_host_user()
        .times(1)
        .returning(|_, _, _, _, _| Ok(Some("host@example.com".to_string())));
    db.expect_release_meeting_sync_claim().never();
    db.expect_set_meeting_error()
        .times(1)
        .withf(move |m, err| {
            m.meeting_id == Some(meeting_id)
                && err == "The meeting provider is currently unavailable. Please try again later or contact an administrator."
                && !err.contains("client_secret")
                && !err.contains("invalid_client")
        })
        .returning(|_, _| Ok(()));

    // Setup meetings provider mock returning invalid OAuth credentials
    let mut mp = MockMeetingsProvider::new();
    mp.expect_create_meeting().times(1).returning(|_| {
        Box::pin(async {
            Err(MeetingProviderError::Credentials(
                "zoom token error (HTTP 400): invalid_client - Invalid client_id or client_secret"
                    .to_string(),
            ))
        })
    });

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let synced = worker.sync_meeting().await.unwrap();

    // Check invalid credentials failed fast on attempt 1
    assert!(synced);
}

#[tokio::test]
async fn test_worker_sync_meeting_no_slots_available_records_error() {
    // Setup identifiers and data structures
    let meeting_id = Uuid::new_v4();
    let starts_at = chrono::DateTime::from_timestamp(1_900_030_000, 0).unwrap();

    // Setup database mock
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, sample_create_meeting(meeting_id, starts_at));
    db.expect_assign_zoom_host_user()
        .times(1)
        .returning(|_, _, _, _, _| Ok(None));
    db.expect_set_meeting_error()
        .times(1)
        .withf(move |m, err| {
            m.meeting_id == Some(meeting_id)
                && err == "No meeting slots are available for this time slot. Try a different time or use a manual meeting link."
        })
        .returning(|_, _| Ok(()));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_create_meeting().never();

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let synced = worker.sync_meeting().await.unwrap();

    // Check result matches expectations
    assert!(synced);
}

#[tokio::test]
async fn test_worker_sync_meeting_delete_without_provider_id() {
    // Setup identifiers and data structures
    let meeting_id = Uuid::new_v4();
    let meeting = Meeting {
        delete: Some(true),
        meeting_id: Some(meeting_id),
        provider_meeting_id: None,
        ..Default::default()
    };

    // Setup database mock
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_delete_meeting()
        .times(1)
        .withf(move |m| m.meeting_id == Some(meeting_id))
        .returning(|_| Ok(()));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_delete_meeting().never();

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    let synced = worker.sync_meeting().await.unwrap();

    // Check result matches expectations
    assert!(synced);
}

#[tokio::test]
async fn test_worker_sync_meeting_provider_not_configured_records_error() {
    // Setup identifiers and data structures
    let meeting_id = Uuid::new_v4();
    let meeting = Meeting {
        meeting_id: Some(meeting_id),
        provider_meeting_id: None,
        ..Default::default()
    };

    // Setup database mock
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_set_meeting_error()
        .times(1)
        .withf(move |m, err| {
            m.meeting_id == Some(meeting_id)
                && err == "The meeting provider is currently unavailable. Please try again later or contact an administrator."
                && !err.contains("provider not configured")
        })
        .returning(|_, _| Ok(()));

    // Setup worker with no providers configured
    let worker = sample_sync_worker(db, None);
    let synced = worker.sync_meeting().await.unwrap();

    // Check result matches expectations
    assert!(synced);
}

// Helpers.

/// Expects one auto-end claim returning `candidate`.
fn expect_auto_end_claim(db: &mut MockDBMeetings, candidate: MeetingAutoEndCandidate) {
    db.expect_claim_meeting_for_auto_end()
        .times(1)
        .return_once(move || Ok(Some(candidate)));
}

/// Expects `outcome` to be recorded once for the claimed `candidate`.
fn expect_auto_end_outcome(
    db: &mut MockDBMeetings,
    candidate: MeetingAutoEndCandidate,
    outcome: MeetingAutoEndCheckOutcome,
) {
    db.expect_set_meeting_auto_end_check_outcome()
        .times(1)
        .withf(move |recorded, recorded_outcome| {
            *recorded == candidate && *recorded_outcome == outcome
        })
        .returning(|_, _| Ok(()));
}

/// Expects one sync claim returning `meeting`.
fn expect_claimed_meeting(db: &mut MockDBMeetings, meeting: Meeting) {
    db.expect_claim_meeting_out_of_sync()
        .times(1)
        .return_once(move || Ok(Some(meeting)));
}

/// Expects the reserved Zoom host to be assigned for the event meeting.
fn expect_reserved_zoom_host(db: &mut MockDBMeetings, event_id: Uuid, starts_at: DateTime<Utc>) {
    db.expect_assign_zoom_host_user()
        .times(1)
        .withf(move |meeting, pool_users, max, start, end| {
            meeting.event_id == Some(event_id)
                && meeting.session_id.is_none()
                && meeting.sync_claimed_at.is_none()
                && pool_users == vec!["host@example.com".to_string()]
                && *max == 1
                && *start == starts_at
                && *end == starts_at + chrono::Duration::minutes(30)
        })
        .returning(|_, _, _, _, _| Ok(Some("host@example.com".to_string())));
}

/// Expects one Zoom meeting creation for the reserved host, reporting the
/// given provider host.
fn expect_zoom_meeting_created(
    mp: &mut MockMeetingsProvider,
    provider_host_user_id: Option<&'static str>,
) {
    mp.expect_create_meeting()
        .times(1)
        .withf(|meeting| meeting.provider_host_user_id == Some("host@example.com".to_string()))
        .returning(move |_| {
            Box::pin(async move {
                Ok(MeetingProviderMeeting {
                    id: "zoom-123".to_string(),
                    join_url: "https://zoom.us/j/123".to_string(),
                    host_user_id: provider_host_user_id.map(str::to_string),
                    password: Some("secret".to_string()),
                })
            })
        });
}

/// Create a sample auto-end candidate for a Zoom meeting claimed now.
fn sample_auto_end_candidate(provider_meeting_id: &str) -> MeetingAutoEndCandidate {
    MeetingAutoEndCandidate {
        auto_end_check_claimed_at: Utc::now(),
        meeting_id: Uuid::new_v4(),
        provider: MeetingProvider::Zoom,
        provider_meeting_id: provider_meeting_id.to_string(),
    }
}

/// Create a sample auto-end worker using the given Zoom provider, if any.
fn sample_auto_end_worker(
    db: MockDBMeetings,
    zoom_provider: Option<MockMeetingsProvider>,
) -> MeetingsAutoEndWorker {
    MeetingsAutoEndWorker {
        cancellation_token: CancellationToken::new(),
        db: Arc::new(db),
        providers: sample_providers(zoom_provider),
    }
}

/// Create a sample claim recovery worker with mock dependencies.
fn sample_claim_recovery_worker(db: MockDBMeetings) -> MeetingsClaimRecoveryWorker {
    MeetingsClaimRecoveryWorker {
        cancellation_token: CancellationToken::new(),
        db: Arc::new(db),
    }
}

/// Create a sample meeting the sync worker has to create on the provider.
fn sample_create_meeting(meeting_id: Uuid, starts_at: DateTime<Utc>) -> Meeting {
    Meeting {
        duration: Some(Duration::from_mins(30)),
        meeting_id: Some(meeting_id),
        provider_meeting_id: None,
        starts_at: Some(starts_at),
        ..Default::default()
    }
}

/// Create the providers map holding the given Zoom provider, if any.
fn sample_providers(zoom_provider: Option<MockMeetingsProvider>) -> DynMeetingsProviders {
    let mut providers = HashMap::new();
    if let Some(zoom_provider) = zoom_provider {
        providers.insert(
            MeetingProvider::Zoom,
            Arc::new(zoom_provider) as DynMeetingsProvider,
        );
    }
    Arc::new(providers)
}

/// Create a sample sync worker using the given Zoom provider, if any.
fn sample_sync_worker(
    db: MockDBMeetings,
    zoom_provider: Option<MockMeetingsProvider>,
) -> MeetingsSyncWorker {
    MeetingsSyncWorker {
        cancellation_token: CancellationToken::new(),
        db: Arc::new(db),
        providers: sample_providers(zoom_provider),
        zoom_cfg: Some(sample_zoom_cfg("webhook-secret")),
    }
}

/// Syncs a create-path `meeting` lacking part of its schedule, expecting the
/// error `message` to be recorded before any host is reserved.
async fn sync_unscheduled_create_meeting(meeting: Meeting, message: &'static str) -> bool {
    // Setup database mock
    let meeting_id = meeting.meeting_id;
    let mut db = MockDBMeetings::new();
    expect_claimed_meeting(&mut db, meeting);
    db.expect_assign_zoom_host_user().never();
    db.expect_set_meeting_error()
        .times(1)
        .withf(move |m, err| {
            m.meeting_id == meeting_id
                && err == "Could not synchronize the meeting with the provider. Please try again later or contact an administrator."
                && !err.contains(message)
        })
        .returning(|_, _| Ok(()));

    // Setup meetings provider mock
    let mut mp = MockMeetingsProvider::new();
    mp.expect_create_meeting().never();

    // Setup worker and sync meeting
    let worker = sample_sync_worker(db, Some(mp));
    worker.sync_meeting().await.unwrap()
}

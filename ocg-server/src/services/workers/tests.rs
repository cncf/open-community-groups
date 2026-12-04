use std::{
    future::ready,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::Duration,
};

use tokio::{
    sync::Notify,
    time::{Instant, sleep, timeout},
};
use tokio_util::sync::CancellationToken;

use crate::test_util::wait_until;

use super::{
    BackgroundTasks, MAX_RETAINED_UNEXPECTED_EXITS, RestartPolicy, WORKER_RESTART_BASE_BACKOFF,
    WORKER_RESTART_MAX_BACKOFF, WORKER_RESTART_MAX_RESTARTS, WORKER_RESTART_STABLE_WINDOW,
    WorkerExit, WorkerIteration, WorkerStatus, run_worker,
};

#[tokio::test(start_paused = true)]
async fn test_background_tasks_does_not_restart_worker_panicking_during_shutdown() {
    // Setup a worker that panics once cancellation is requested
    let background_tasks = BackgroundTasks::new(Duration::from_secs(5));
    let cancellation_token = background_tasks.cancellation_token();
    let starts = Arc::new(AtomicUsize::new(0));
    let starts_for_worker = starts.clone();
    background_tasks.spawn("delivery", move || {
        let cancellation_token = cancellation_token.clone();
        let starts = starts_for_worker.clone();
        async move {
            starts.fetch_add(1, Ordering::SeqCst);
            cancellation_token.cancelled().await;
            panic!("panic during shutdown");
        }
    });
    let registry = background_tasks.registry();

    // Stop the worker and verify the panic is recorded without restarting or exhausting
    let started_at = Instant::now();
    background_tasks.shutdown().await;

    assert_eq!(started_at.elapsed(), Duration::ZERO);
    assert_eq!(starts.load(Ordering::SeqCst), 1);
    assert_eq!(
        registry.snapshot()["delivery"],
        WorkerStatus {
            exhausted: 0,
            running: 0,
            unexpected_exits: vec![WorkerExit::Panicked("panic during shutdown".to_string())],
            unexpected_exits_total: 1,
        }
    );
}

#[tokio::test(start_paused = true)]
async fn test_background_tasks_records_restart_factory_panic_during_shutdown() {
    // Setup a worker whose restart factory cancels shutdown and panics synchronously
    let background_tasks = BackgroundTasks::new(Duration::from_secs(5));
    let cancellation_token = background_tasks.cancellation_token();
    let calls = Arc::new(AtomicUsize::new(0));
    let calls_for_worker = calls.clone();
    background_tasks.spawn("sync-panic-shutdown", move || {
        let attempt = calls_for_worker.fetch_add(1, Ordering::SeqCst);
        if attempt == 1 {
            cancellation_token.cancel();
            panic!("factory panic during shutdown");
        }
        async move {
            panic!("initial worker panic");
        }
    });
    let registry = background_tasks.registry();

    // Auto-advance past the first backoff so the restart factory cancels and panics synchronously
    sleep(Duration::from_secs(2)).await;
    background_tasks.shutdown().await;

    // Check both panics were recorded without restarting again or marking the worker exhausted
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    assert_eq!(
        registry.snapshot()["sync-panic-shutdown"],
        WorkerStatus {
            exhausted: 0,
            running: 0,
            unexpected_exits: vec![
                WorkerExit::Panicked("initial worker panic".to_string()),
                WorkerExit::Panicked("factory panic during shutdown".to_string()),
            ],
            unexpected_exits_total: 2,
        }
    );
}

#[tokio::test(start_paused = true)]
async fn test_background_tasks_resets_restart_budget_after_stable_window() {
    // Setup a worker with a two-restart budget that runs cleanly past the stable window on restart
    let policy = RestartPolicy {
        base_backoff: Duration::from_secs(1),
        max_backoff: Duration::from_secs(10),
        max_restarts: 2,
        stable_window: Duration::from_secs(60),
    };
    let background_tasks = BackgroundTasks::with_restart_policy(Duration::from_secs(5), policy);
    let cancellation_token = background_tasks.cancellation_token();
    let starts = Arc::new(AtomicUsize::new(0));
    let starts_for_worker = starts.clone();
    background_tasks.spawn("stable-recovery", move || {
        let cancellation_token = cancellation_token.clone();
        let starts = starts_for_worker.clone();
        async move {
            let attempt = starts.fetch_add(1, Ordering::SeqCst);
            match attempt {
                // Consume both restarts quickly, then stay healthy past the stable window
                0 | 1 => panic!("initial transient panic {attempt}"),
                2 => {
                    sleep(Duration::from_secs(61)).await;
                    panic!("later transient panic after stable run");
                }
                _ => cancellation_token.cancelled().await,
            }
        }
    });
    let registry = background_tasks.registry();

    // Auto-advance past initial restarts (1s + 2s), stable run (61s), and reset backoff (1s)
    sleep(Duration::from_secs(66)).await;
    assert_eq!(starts.load(Ordering::SeqCst), 4);

    // Check the worker restarted again instead of exhausting its budget
    assert_eq!(
        registry.snapshot()["stable-recovery"],
        WorkerStatus {
            exhausted: 0,
            running: 1,
            unexpected_exits: vec![
                WorkerExit::Panicked("initial transient panic 0".to_string()),
                WorkerExit::Panicked("initial transient panic 1".to_string()),
                WorkerExit::Panicked("later transient panic after stable run".to_string()),
            ],
            unexpected_exits_total: 3,
        }
    );

    // Stop the recovered worker cleanly
    background_tasks.shutdown().await;
    assert_eq!(registry.snapshot()["stable-recovery"].running, 0);
}

#[tokio::test(start_paused = true)]
async fn test_background_tasks_restarts_panicked_worker_with_bounded_backoff_until_exhausted() {
    // Setup a worker that always panics and records the virtual time of every launch
    let background_tasks = BackgroundTasks::new(Duration::from_secs(5));
    let started_at = Instant::now();
    let launch_times = Arc::new(Mutex::new(Vec::new()));
    let launch_times_for_worker = launch_times.clone();
    background_tasks.spawn("crash-loop", move || {
        let launch_times = launch_times_for_worker.clone();
        async move {
            launch_times.lock().unwrap().push(started_at.elapsed());
            panic!("crash loop boom");
        }
    });
    let registry = background_tasks.registry();

    // Auto-advance through the full backoff schedule (1+2+4+8+16+30 = 61s) and beyond
    sleep(Duration::from_secs(600)).await;

    // Check launches followed the bounded exponential backoff schedule (0, 1, 3, 7, 15, 31, 61s)
    let recorded_launches = launch_times.lock().unwrap().clone();
    assert_eq!(
        recorded_launches,
        vec![
            Duration::from_secs(0),
            Duration::from_secs(1),
            Duration::from_secs(3),
            Duration::from_secs(7),
            Duration::from_secs(15),
            Duration::from_secs(31),
            Duration::from_secs(61),
        ]
    );

    // Check the worker stopped permanently with exhausted status and every panic recorded
    let status = &registry.snapshot()["crash-loop"];
    assert_eq!(status.exhausted, 1);
    assert_eq!(status.running, 0);
    assert_eq!(
        status.unexpected_exits.len(),
        WORKER_RESTART_MAX_RESTARTS + 1
    );
    assert_eq!(
        status.unexpected_exits_total,
        WORKER_RESTART_MAX_RESTARTS + 1
    );

    // Check shutdown completes immediately when only an exhausted worker remains
    let shutdown_started = Instant::now();
    background_tasks.shutdown().await;
    assert_eq!(shutdown_started.elapsed(), Duration::ZERO);
}

#[tokio::test(start_paused = true)]
async fn test_background_tasks_shutdown_aborts_stalled_restarted_worker_after_grace_period() {
    // Setup a worker that panics on its first run and then stalls ignoring cancellation on restart
    let background_tasks = BackgroundTasks::new(Duration::from_secs(5));
    let starts = Arc::new(AtomicUsize::new(0));
    let starts_for_worker = starts.clone();
    let restarted_started = Arc::new(Notify::new());
    let restarted_started_for_worker = restarted_started.clone();
    let restarted_completed = Arc::new(AtomicBool::new(false));
    let restarted_completed_for_worker = restarted_completed.clone();
    background_tasks.spawn("stalled-after-restart", move || {
        let starts = starts_for_worker.clone();
        let restarted_started = restarted_started_for_worker.clone();
        let restarted_completed = restarted_completed_for_worker.clone();
        async move {
            assert!(
                starts.fetch_add(1, Ordering::SeqCst) != 0,
                "first attempt panicked"
            );
            restarted_started.notify_one();
            sleep(Duration::from_secs(3600)).await;
            restarted_completed.store(true, Ordering::SeqCst);
        }
    });
    let registry = background_tasks.registry();

    // Let the initial panic occur and advance past the first restart backoff
    wait_until(|| {
        !registry.snapshot()["stalled-after-restart"]
            .unexpected_exits
            .is_empty()
    })
    .await;
    tokio::time::advance(WORKER_RESTART_BASE_BACKOFF).await;
    restarted_started.notified().await;
    assert_eq!(registry.snapshot()["stalled-after-restart"].running, 1);

    // Request shutdown and verify the live restarted worker is aborted at the grace period boundary
    let shutdown_started = Instant::now();
    background_tasks.shutdown().await;

    assert_eq!(shutdown_started.elapsed(), Duration::from_secs(5));
    assert!(!restarted_completed.load(Ordering::SeqCst));
    assert_eq!(starts.load(Ordering::SeqCst), 2);
    assert_eq!(registry.snapshot()["stalled-after-restart"].running, 0);
    assert_eq!(registry.snapshot()["stalled-after-restart"].exhausted, 0);
}

#[tokio::test(start_paused = true)]
async fn test_background_tasks_shutdown_aborts_stalled_worker_after_grace_period() {
    // Setup a worker that ignores cancellation and never finishes on its own
    let background_tasks = BackgroundTasks::new(Duration::from_secs(5));
    let worker_completed = Arc::new(AtomicBool::new(false));
    let worker_completed_for_worker = worker_completed.clone();
    background_tasks.spawn("stalled", move || {
        let worker_completed = worker_completed_for_worker.clone();
        async move {
            sleep(Duration::from_secs(3600)).await;
            worker_completed.store(true, Ordering::SeqCst);
        }
    });

    // Request shutdown and measure how long it takes with paused time
    let started_at = Instant::now();
    background_tasks.shutdown().await;

    // Check shutdown completed at the grace period boundary without the worker finishing
    assert_eq!(started_at.elapsed(), Duration::from_secs(5));
    assert!(!worker_completed.load(Ordering::SeqCst));
}

#[tokio::test]
async fn test_background_tasks_shutdown_cancels_and_waits() {
    // Setup tracked work that completes only after cancellation
    let background_tasks = BackgroundTasks::new(Duration::from_secs(5));
    let cancellation_token = background_tasks.cancellation_token();
    let task_completed = Arc::new(AtomicBool::new(false));
    let task_completed_for_worker = task_completed.clone();
    background_tasks.spawn("cooperative", move || {
        let cancellation_token = cancellation_token.clone();
        let task_completed = task_completed_for_worker.clone();
        async move {
            cancellation_token.cancelled().await;
            task_completed.store(true, Ordering::SeqCst);
        }
    });

    // Request shutdown and wait for the tracked worker
    timeout(Duration::from_secs(1), background_tasks.shutdown())
        .await
        .expect("background tasks to stop promptly");

    // Check cancellation completed the tracked worker before shutdown returned
    assert!(task_completed.load(Ordering::SeqCst));
}

#[tokio::test(start_paused = true)]
async fn test_background_tasks_shutdown_interrupts_restart_backoff() {
    // Setup a worker with a long restart backoff that panics on its first attempt
    let policy = RestartPolicy {
        base_backoff: Duration::from_secs(30),
        max_backoff: Duration::from_secs(60),
        max_restarts: 3,
        stable_window: WORKER_RESTART_STABLE_WINDOW,
    };
    let background_tasks = BackgroundTasks::with_restart_policy(Duration::from_secs(5), policy);
    let starts = Arc::new(AtomicUsize::new(0));
    let starts_for_worker = starts.clone();
    background_tasks.spawn("backoff-worker", move || {
        let starts = starts_for_worker.clone();
        async move {
            starts.fetch_add(1, Ordering::SeqCst);
            panic!("boom before backoff");
        }
    });
    let registry = background_tasks.registry();
    wait_until(|| !registry.snapshot()["backoff-worker"].unexpected_exits.is_empty()).await;

    // Request shutdown while the monitor is sleeping in backoff
    let shutdown_started = Instant::now();
    background_tasks.shutdown().await;

    // Check shutdown exited immediately without waiting for backoff or spawning a restart
    assert_eq!(shutdown_started.elapsed(), Duration::ZERO);
    assert_eq!(starts.load(Ordering::SeqCst), 1);
    assert_eq!(registry.snapshot()["backoff-worker"].exhausted, 0);
}

#[tokio::test(start_paused = true)]
async fn test_background_tasks_shutdown_returns_immediately_when_idle() {
    // Setup a worker that stops as soon as cancellation is requested
    let background_tasks = BackgroundTasks::new(Duration::from_secs(5));
    let cancellation_token = background_tasks.cancellation_token();
    background_tasks.spawn("idle", move || {
        let cancellation_token = cancellation_token.clone();
        async move {
            cancellation_token.cancelled().await;
        }
    });

    // Request shutdown and measure how long it takes with paused time
    let started_at = Instant::now();
    background_tasks.shutdown().await;

    // Check shutdown did not consume the grace period
    assert_eq!(started_at.elapsed(), Duration::ZERO);
}

#[tokio::test(start_paused = true)]
async fn test_background_tasks_supervises_synchronous_factory_panics() {
    // Setup a healthy sibling and a worker whose factory panics synchronously on every call
    let policy = RestartPolicy {
        base_backoff: Duration::from_secs(1),
        max_backoff: Duration::from_secs(4),
        max_restarts: 2,
        stable_window: WORKER_RESTART_STABLE_WINDOW,
    };
    let background_tasks = BackgroundTasks::with_restart_policy(Duration::from_secs(5), policy);
    let sibling_token = background_tasks.cancellation_token();
    background_tasks.spawn("sync-panic", move || {
        let sibling_token = sibling_token.clone();
        async move {
            sibling_token.cancelled().await;
        }
    });
    let factory_calls = Arc::new(AtomicUsize::new(0));
    let factory_calls_for_worker = factory_calls.clone();
    background_tasks.spawn("sync-panic", move || {
        let attempt = factory_calls_for_worker.fetch_add(1, Ordering::SeqCst);
        panic!("factory boom {attempt}");
        #[allow(unreachable_code)]
        async {}
    });
    let registry = background_tasks.registry();

    // Auto-advance past all restart backoffs (1s + 2s)
    sleep(Duration::from_secs(10)).await;

    // Check factory panics exhausted the failing instance without corrupting the healthy sibling
    assert_eq!(factory_calls.load(Ordering::SeqCst), 3);
    assert_eq!(
        registry.snapshot()["sync-panic"],
        WorkerStatus {
            exhausted: 1,
            running: 1,
            unexpected_exits: vec![
                WorkerExit::Panicked("factory boom 0".to_string()),
                WorkerExit::Panicked("factory boom 1".to_string()),
                WorkerExit::Panicked("factory boom 2".to_string()),
            ],
            unexpected_exits_total: 3,
        }
    );

    // Check shutdown stops the healthy sibling cleanly
    background_tasks.shutdown().await;
    assert_eq!(registry.snapshot()["sync-panic"].running, 0);
}

#[test]
fn test_restart_policy_backoff_for_attempt() {
    let policy = RestartPolicy::default();

    for (case, attempt, expected) in [
        ("first attempt uses base backoff", 0, Duration::from_secs(1)),
        ("second attempt doubles", 1, Duration::from_secs(2)),
        ("third attempt quadruples", 2, Duration::from_secs(4)),
        ("fourth attempt", 3, Duration::from_secs(8)),
        ("fifth attempt", 4, Duration::from_secs(16)),
        (
            "sixth attempt caps at max backoff",
            5,
            Duration::from_secs(30),
        ),
        (
            "large attempt saturates without overflow",
            100,
            Duration::from_secs(30),
        ),
    ] {
        assert_eq!(
            policy.backoff_for_attempt(attempt),
            expected,
            "unexpected backoff for case: {case}"
        );
    }
}

#[test]
fn test_worker_registry_caps_retained_unexpected_exits() {
    // Record more panics than the retention cap on one worker name
    let registry = super::WorkerRegistry::new();
    let total_exits = MAX_RETAINED_UNEXPECTED_EXITS + 5;
    for index in 0..total_exits {
        registry.register("flaky");
        registry.record_exit("flaky", WorkerExit::Panicked(format!("boom {index}")));
    }

    // Check total count is preserved while retained exit details stay bounded to the newest entries
    let status = &registry.snapshot()["flaky"];
    assert_eq!(status.unexpected_exits_total, total_exits);
    assert_eq!(status.unexpected_exits.len(), MAX_RETAINED_UNEXPECTED_EXITS);
    assert_eq!(
        status.unexpected_exits.first(),
        Some(&WorkerExit::Panicked("boom 5".to_string()))
    );
    assert_eq!(
        status.unexpected_exits.last(),
        Some(&WorkerExit::Panicked(format!("boom {}", total_exits - 1)))
    );
}

#[tokio::test(start_paused = true)]
async fn test_worker_registry_records_early_return_without_restarting() {
    // Setup a worker that returns immediately and counts factory invocations
    let background_tasks = BackgroundTasks::new(Duration::from_secs(5));
    let starts = Arc::new(AtomicUsize::new(0));
    let starts_for_worker = starts.clone();
    background_tasks.spawn("optional", move || {
        starts_for_worker.fetch_add(1, Ordering::SeqCst);
        async {}
    });
    let registry = background_tasks.registry();

    // Auto-advance well past the restart backoff window
    sleep(WORKER_RESTART_MAX_BACKOFF * 2).await;

    // Check the early return was recorded once without restarting or exhausting
    assert_eq!(starts.load(Ordering::SeqCst), 1);
    assert_eq!(
        registry.snapshot()["optional"],
        WorkerStatus {
            exhausted: 0,
            running: 0,
            unexpected_exits: vec![WorkerExit::ReturnedEarly],
            unexpected_exits_total: 1,
        }
    );

    // Check shutdown completes immediately
    background_tasks.shutdown().await;
}

#[tokio::test]
async fn test_worker_registry_records_metrics_for_lifecycle_transitions() {
    // Setup an isolated Prometheus recorder and a fresh registry
    let recorder = crate::metrics::build_test_recorder();
    let registry = super::WorkerRegistry::new();

    // Exercise registration, panic, restart, exhaustion, early return, and clean stop
    metrics::with_local_recorder(&recorder, || {
        registry.register("notifications");
        registry.register("notifications");
        registry.record_exit("notifications", WorkerExit::Panicked("boom".to_string()));
        registry.record_restart("notifications");
        registry.record_exit(
            "notifications",
            WorkerExit::Panicked("boom again".to_string()),
        );
        registry.record_exhausted("notifications");
        registry.record_exit("notifications", WorkerExit::Stopped);

        registry.register("enrollment");
        registry.record_exit("enrollment", WorkerExit::ReturnedEarly);
    });

    // Check running, exhausted, and exit metrics match every recorded transition
    let rendered = recorder.handle().render();
    assert!(
        rendered.contains(r#"ocg_worker_exhausted{worker="notifications"} 1"#),
        "{rendered}"
    );
    assert!(
        rendered.contains(r#"ocg_worker_running{worker="notifications"} 0"#),
        "{rendered}"
    );
    assert!(
        rendered.contains(r#"ocg_worker_panics_total{worker="notifications"} 2"#),
        "{rendered}"
    );
    assert!(
        rendered.contains(r#"ocg_worker_early_returns_total{worker="notifications"} 0"#),
        "{rendered}"
    );
    assert!(
        rendered.contains(r#"ocg_worker_exhausted{worker="enrollment"} 0"#),
        "{rendered}"
    );
    assert!(
        rendered.contains(r#"ocg_worker_running{worker="enrollment"} 0"#),
        "{rendered}"
    );
    assert!(
        rendered.contains(r#"ocg_worker_early_returns_total{worker="enrollment"} 1"#),
        "{rendered}"
    );
}

#[tokio::test(start_paused = true)]
async fn test_worker_registry_records_panic_and_recovery_on_restart() {
    // Setup a worker that panics once then recovers and a healthy sibling instance
    let background_tasks = BackgroundTasks::new(Duration::from_secs(5));
    let cancellation_token_for_panicker = background_tasks.cancellation_token();
    let starts = Arc::new(AtomicUsize::new(0));
    let starts_for_worker = starts.clone();
    background_tasks.spawn("delivery", move || {
        let cancellation_token = cancellation_token_for_panicker.clone();
        let starts = starts_for_worker.clone();
        async move {
            assert!(
                starts.fetch_add(1, Ordering::SeqCst) != 0,
                "delivery worker exploded"
            );
            cancellation_token.cancelled().await;
        }
    });
    let cancellation_token = background_tasks.cancellation_token();
    background_tasks.spawn("delivery", move || {
        let cancellation_token = cancellation_token.clone();
        async move {
            cancellation_token.cancelled().await;
        }
    });
    let registry = background_tasks.registry();
    wait_until(|| !registry.snapshot()["delivery"].unexpected_exits.is_empty()).await;

    // Check the panic is recorded with its message while the sibling keeps running
    assert_eq!(
        registry.snapshot()["delivery"],
        WorkerStatus {
            exhausted: 0,
            running: 1,
            unexpected_exits: vec![WorkerExit::Panicked("delivery worker exploded".to_string())],
            unexpected_exits_total: 1,
        }
    );

    // Advance past the first backoff and check the restarted worker returns running count to 2
    tokio::time::advance(WORKER_RESTART_BASE_BACKOFF).await;
    wait_until(|| registry.snapshot()["delivery"].running == 2).await;
    assert_eq!(registry.snapshot()["delivery"].exhausted, 0);

    // Check shutdown still completes with both instances stopping cooperatively
    background_tasks.shutdown().await;
    assert_eq!(registry.snapshot()["delivery"].running, 0);
}

#[tokio::test]
async fn test_worker_registry_tracks_running_instances_and_expected_stops() {
    // Setup two cooperative workers under one name and another under a second name
    let background_tasks = BackgroundTasks::new(Duration::from_secs(5));
    for _ in 0..2 {
        let cancellation_token = background_tasks.cancellation_token();
        background_tasks.spawn("delivery", move || {
            let cancellation_token = cancellation_token.clone();
            async move {
                cancellation_token.cancelled().await;
            }
        });
    }
    let cancellation_token = background_tasks.cancellation_token();
    background_tasks.spawn("recovery", move || {
        let cancellation_token = cancellation_token.clone();
        async move {
            cancellation_token.cancelled().await;
        }
    });

    // Check the snapshot while every worker is running
    let snapshot = background_tasks.registry().snapshot();
    assert_eq!(
        snapshot["delivery"],
        WorkerStatus {
            exhausted: 0,
            running: 2,
            unexpected_exits: vec![],
            unexpected_exits_total: 0,
        }
    );
    assert_eq!(snapshot["recovery"].running, 1);

    // Stop the workers and check an expected stop records no unexpected exit
    let registry = background_tasks.registry();
    background_tasks.shutdown().await;
    let snapshot = registry.snapshot();
    assert_eq!(snapshot["delivery"].running, 0);
    assert!(
        snapshot["delivery"].unexpected_exits.is_empty(),
        "delivery worker should have no unexpected exits, got {:?}",
        snapshot["delivery"].unexpected_exits
    );
}

#[tokio::test]
async fn test_run_worker_cancellation_before_first_iteration() {
    // Setup an already canceled driver and observable callback
    let cancellation_token = CancellationToken::new();
    cancellation_token.cancel();
    let call_count = Arc::new(AtomicUsize::new(0));
    let call_count_for_iteration = call_count.clone();

    // Run the driver after cancellation
    run_worker(&cancellation_token, move || {
        call_count_for_iteration.fetch_add(1, Ordering::SeqCst);
        ready(WorkerIteration::Continue)
    })
    .await;

    // Check no iteration started
    assert_eq!(call_count.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn test_run_worker_cancellation_finishes_in_flight_iteration() {
    // Setup an iteration with explicit start and completion boundaries
    let cancellation_token = CancellationToken::new();
    let cancellation_token_for_task = cancellation_token.clone();
    let call_count = Arc::new(AtomicUsize::new(0));
    let call_count_for_iteration = call_count.clone();
    let iteration_completed = Arc::new(AtomicBool::new(false));
    let iteration_completed_for_task = iteration_completed.clone();
    let iteration_release = Arc::new(Notify::new());
    let iteration_release_for_task = iteration_release.clone();
    let iteration_started = Arc::new(Notify::new());
    let iteration_started_for_task = iteration_started.clone();
    let worker_task = tokio::spawn(async move {
        run_worker(&cancellation_token_for_task, move || {
            call_count_for_iteration.fetch_add(1, Ordering::SeqCst);
            let iteration_completed = iteration_completed_for_task.clone();
            let iteration_release = iteration_release_for_task.clone();
            let iteration_started = iteration_started_for_task.clone();
            async move {
                iteration_started.notify_one();
                iteration_release.notified().await;
                iteration_completed.store(true, Ordering::SeqCst);
                WorkerIteration::Continue
            }
        })
        .await;
    });
    iteration_started.notified().await;

    // Request shutdown while the iteration remains in flight
    cancellation_token.cancel();
    tokio::task::yield_now().await;
    assert!(!worker_task.is_finished());
    assert!(!iteration_completed.load(Ordering::SeqCst));

    // Release the iteration and wait for graceful shutdown
    iteration_release.notify_one();
    timeout(Duration::from_secs(1), worker_task)
        .await
        .expect("completed iteration to allow shutdown")
        .expect("worker driver to complete");

    // Check the iteration completed and no further work started
    assert!(iteration_completed.load(Ordering::SeqCst));
    assert_eq!(call_count.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn test_run_worker_cancellation_interrupts_pause() {
    // Setup one iteration that selects a long pause
    let cancellation_token = CancellationToken::new();
    let cancellation_token_for_task = cancellation_token.clone();
    let iteration_completed = Arc::new(Notify::new());
    let iteration_completed_for_task = iteration_completed.clone();
    let worker_task = tokio::spawn(async move {
        run_worker(&cancellation_token_for_task, move || {
            iteration_completed_for_task.notify_one();
            ready(WorkerIteration::Pause(Duration::from_hours(1)))
        })
        .await;
    });
    iteration_completed.notified().await;

    // Cancel without waiting for the selected pause
    cancellation_token.cancel();
    timeout(Duration::from_secs(1), worker_task)
        .await
        .expect("worker pause to stop promptly")
        .expect("worker driver to complete");
}

#[tokio::test]
async fn test_run_worker_cancellation_prevents_subsequent_iteration() {
    // Setup completed work that makes cancellation observable
    let cancellation_token = CancellationToken::new();
    let cancellation_token_for_iteration = cancellation_token.clone();
    let call_count = Arc::new(AtomicUsize::new(0));
    let call_count_for_iteration = call_count.clone();

    // Complete one iteration after requesting shutdown
    run_worker(&cancellation_token, move || {
        call_count_for_iteration.fetch_add(1, Ordering::SeqCst);
        cancellation_token_for_iteration.cancel();
        ready(WorkerIteration::Continue)
    })
    .await;

    // Check the post-iteration guard prevented more work
    assert_eq!(call_count.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn test_run_worker_continue_starts_next_iteration_immediately() {
    // Setup a successful iteration followed by one that cancels the driver
    let cancellation_token = CancellationToken::new();
    let cancellation_token_for_iteration = cancellation_token.clone();
    let call_count = Arc::new(AtomicUsize::new(0));
    let call_count_for_iteration = call_count.clone();

    // Run without advancing time between iterations
    timeout(
        Duration::from_secs(1),
        run_worker(&cancellation_token, move || {
            let call = call_count_for_iteration.fetch_add(1, Ordering::SeqCst);
            if call == 1 {
                cancellation_token_for_iteration.cancel();
            }
            ready(WorkerIteration::Continue)
        }),
    )
    .await
    .expect("continued iteration to run immediately");

    // Check exactly one subsequent iteration started
    assert_eq!(call_count.load(Ordering::SeqCst), 2);
}

#[tokio::test(start_paused = true)]
async fn test_run_worker_pause_waits_for_complete_duration() {
    // Setup one pause followed by cancellation from the next iteration
    let pause = Duration::from_secs(20);
    let cancellation_token = CancellationToken::new();
    let cancellation_token_for_iteration = cancellation_token.clone();
    let call_count = Arc::new(AtomicUsize::new(0));
    let call_count_for_iteration = call_count.clone();
    let first_iteration_completed = Arc::new(Notify::new());
    let first_iteration_completed_for_task = first_iteration_completed.clone();
    let worker_task = tokio::spawn(async move {
        run_worker(&cancellation_token, move || {
            let call = call_count_for_iteration.fetch_add(1, Ordering::SeqCst);
            let iteration = if call == 0 {
                first_iteration_completed_for_task.notify_one();
                WorkerIteration::Pause(pause)
            } else {
                cancellation_token_for_iteration.cancel();
                WorkerIteration::Continue
            };
            ready(iteration)
        })
        .await;
    });
    first_iteration_completed.notified().await;

    // Advance to just before the selected pause ends
    tokio::time::advance(
        pause
            .checked_sub(Duration::from_secs(1))
            .expect("worker pause to exceed one second"),
    )
    .await;
    tokio::task::yield_now().await;
    assert_eq!(call_count.load(Ordering::SeqCst), 1);

    // Finish the pause and check the next iteration begins
    tokio::time::advance(Duration::from_secs(1)).await;
    worker_task.await.expect("worker driver to stop cleanly");
    assert_eq!(call_count.load(Ordering::SeqCst), 2);
}

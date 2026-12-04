//! Shared helpers for background worker services.

use std::{
    any::Any,
    collections::{BTreeMap, VecDeque},
    future::Future,
    panic::{AssertUnwindSafe, catch_unwind},
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use tokio::{
    task::{AbortHandle, JoinError, JoinHandle},
    time::{Instant, sleep, timeout},
};
use tokio_util::{sync::CancellationToken, task::TaskTracker};
use tracing::{error, warn};

pub(crate) mod auth_cleanup;
pub(crate) mod claim_loop;
pub(crate) mod queue_health;

#[cfg(test)]
mod tests;

/// Maximum number of recent unexpected exits retained in memory per worker name.
const MAX_RETAINED_UNEXPECTED_EXITS: usize = 32;

/// Initial backoff applied before the first restart of a panicked worker.
const WORKER_RESTART_BASE_BACKOFF: Duration = Duration::from_secs(1);

/// Maximum consecutive restarts allowed for one worker instance before exhaustion.
const WORKER_RESTART_MAX_RESTARTS: usize = 6;

/// Upper bound on the exponential backoff between panicked worker restarts.
const WORKER_RESTART_MAX_BACKOFF: Duration = Duration::from_secs(30);

/// Healthy runtime after which a worker's consecutive restart budget resets.
const WORKER_RESTART_STABLE_WINDOW: Duration = Duration::from_mins(5);

/// Runs cancellation-aware worker iterations until graceful shutdown.
///
/// Cancellation waits for an in-flight iteration to finish, prevents another
/// iteration from starting, and interrupts any pause between iterations.
pub(crate) async fn run_worker<Iterate, IterateFuture>(
    cancellation_token: &CancellationToken,
    mut iterate: Iterate,
) where
    Iterate: FnMut() -> IterateFuture + Send,
    IterateFuture: Future<Output = WorkerIteration> + Send,
{
    loop {
        // Stop before starting another unit after cancellation
        if cancellation_token.is_cancelled() {
            break;
        }

        // Finish the current unit before honoring graceful shutdown
        let iteration = iterate().await;

        // Avoid starting a pause or another unit after completed work observes shutdown
        if cancellation_token.is_cancelled() {
            break;
        }

        // Apply the iteration's selected cadence without delaying shutdown
        if let WorkerIteration::Pause(duration) = iteration {
            tokio::select! {
                biased;
                () = cancellation_token.cancelled() => break,
                () = sleep(duration) => {}
            }
        }
    }
}

/// Coordinates background worker spawning, supervision, and graceful shutdown.
///
/// Every worker is spawned from a factory under a name and supervised: a panic
/// or a return before cancellation is logged and recorded in the shared
/// [`WorkerRegistry`]. Panicked workers are restarted with bounded exponential
/// backoff up to a per-worker consecutive restart budget; once exhausted, the
/// worker stays stopped and raises `ocg_worker_exhausted`. Shutdown is bounded:
/// workers get the configured grace period to finish their in-flight unit,
/// after which the live task (including any restarted instance) is aborted.
/// Jobs left in a claimed state by an aborted worker are recovered by the
/// existing stale-claim recovery workers on the next start.
pub(crate) struct BackgroundTasks {
    /// Token used to request worker cancellation.
    cancellation_token: CancellationToken,
    /// Observed state of every spawned worker.
    registry: WorkerRegistry,
    /// Restart backoff and budget applied to panicked workers.
    restart_policy: RestartPolicy,
    /// Time granted to workers to stop after cancellation before being aborted.
    shutdown_grace_period: Duration,
    /// Tracker used to await worker completion.
    task_tracker: TaskTracker,
    /// Handles of the spawned workers, used to abort stalled ones.
    workers: Mutex<Vec<WorkerHandle>>,
}

impl BackgroundTasks {
    /// Creates background task coordination primitives.
    pub(crate) fn new(shutdown_grace_period: Duration) -> Self {
        Self::with_restart_policy(shutdown_grace_period, RestartPolicy::default())
    }

    /// Returns a clone of the shared worker cancellation token.
    pub(crate) fn cancellation_token(&self) -> CancellationToken {
        self.cancellation_token.clone()
    }

    /// Returns the shared registry observing worker exits and exhaustion.
    pub(crate) fn registry(&self) -> WorkerRegistry {
        self.registry.clone()
    }

    /// Requests background workers to stop and waits for them within the grace period.
    ///
    /// Workers still running when the grace period expires are aborted,
    /// targeting whichever live restarted task is currently active.
    pub(crate) async fn shutdown(self) {
        // Prevent new tasks from joining the tracked set
        self.task_tracker.close();

        // Request graceful cancellation from every worker and backoff sleep
        self.cancellation_token.cancel();

        // Wait for the workers to finish their shutdown paths within the grace period
        if timeout(self.shutdown_grace_period, self.task_tracker.wait())
            .await
            .is_ok()
        {
            return;
        }

        // Abort the live worker tasks that did not stop in time and wait for them to unwind
        let workers =
            std::mem::take(&mut *self.workers.lock().unwrap_or_else(PoisonError::into_inner));
        let stalled_workers = workers.iter().filter(|worker| !worker.monitor.is_finished()).count();
        warn!(
            stalled_workers,
            grace_period_secs = self.shutdown_grace_period.as_secs(),
            "background workers did not stop within the grace period; aborting them"
        );
        for worker in &workers {
            if let Some(abort_handle) = worker
                .active_task
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .as_ref()
            {
                abort_handle.abort();
            }
        }
        self.task_tracker.wait().await;
    }

    /// Spawns a named worker from `make_task`, tracked for shutdown and panic restarts.
    ///
    /// The worker runs as its own task; a monitor task tracked for shutdown
    /// awaits it, records how it ended, and restarts it with bounded
    /// exponential backoff when it panics outside shutdown. A return before
    /// cancellation and a panic are unexpected exits; a return after
    /// cancellation and an abort during shutdown are expected stops.
    pub(crate) fn spawn<MakeTask, Task>(&self, name: &'static str, mut make_task: MakeTask)
    where
        MakeTask: FnMut() -> Task + Send + 'static,
        Task: Future<Output = ()> + Send + 'static,
    {
        // Register the worker before it can exit
        self.registry.register(name);

        // Start the initial worker task, routing synchronous factory panics through supervision
        let (initial_task, initial_started) = spawn_worker_task(&mut make_task);
        let active_task = Arc::new(Mutex::new(Some(initial_task.abort_handle())));

        // Supervise the worker from a tracked monitor task
        let monitor = self.task_tracker.spawn(supervise_worker(
            name,
            initial_task,
            initial_started,
            make_task,
            active_task.clone(),
            self.cancellation_token.clone(),
            self.registry.clone(),
            self.restart_policy,
        ));

        // Keep the shared live handle so a stalled initial or restarted worker can be aborted
        self.workers
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(WorkerHandle {
                active_task,
                monitor,
            });
    }

    /// Creates background task coordination primitives with an explicit restart policy.
    fn with_restart_policy(shutdown_grace_period: Duration, restart_policy: RestartPolicy) -> Self {
        Self {
            cancellation_token: CancellationToken::new(),
            registry: WorkerRegistry::new(),
            restart_policy,
            shutdown_grace_period,
            task_tracker: TaskTracker::new(),
            workers: Mutex::new(Vec::new()),
        }
    }
}

/// Bounded exponential backoff and restart budget applied to panicked workers.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct RestartPolicy {
    /// Initial delay before the first restart attempt.
    base_backoff: Duration,
    /// Maximum delay between restart attempts.
    max_backoff: Duration,
    /// Maximum consecutive restarts allowed before the worker is marked exhausted.
    max_restarts: usize,
    /// Continuous runtime after which consecutive restarts reset to zero.
    stable_window: Duration,
}

impl RestartPolicy {
    /// Computes the bounded exponential backoff for a zero-based restart attempt.
    fn backoff_for_attempt(&self, attempt: usize) -> Duration {
        let shift = u32::try_from(attempt).unwrap_or(u32::MAX);
        let factor = 1u32.checked_shl(shift).unwrap_or(u32::MAX);
        self.base_backoff.saturating_mul(factor).min(self.max_backoff)
    }
}

impl Default for RestartPolicy {
    fn default() -> Self {
        Self {
            base_backoff: WORKER_RESTART_BASE_BACKOFF,
            max_backoff: WORKER_RESTART_MAX_BACKOFF,
            max_restarts: WORKER_RESTART_MAX_RESTARTS,
            stable_window: WORKER_RESTART_STABLE_WINDOW,
        }
    }
}

/// Observed state of the background workers.
#[derive(Clone, Default)]
pub(crate) struct WorkerRegistry {
    /// State of every registered worker, keyed by name.
    workers: Arc<Mutex<BTreeMap<&'static str, WorkerState>>>,
}

impl WorkerRegistry {
    /// Creates an empty registry.
    pub(crate) fn new() -> Self {
        Self::default()
    }

    /// Returns a snapshot of every registered worker, keyed by name.
    pub(crate) fn snapshot(&self) -> BTreeMap<&'static str, WorkerStatus> {
        let workers = self.workers.lock().unwrap_or_else(PoisonError::into_inner);
        workers
            .iter()
            .map(|(name, state)| {
                (
                    *name,
                    WorkerStatus {
                        exhausted: state.exhausted,
                        running: state.running,
                        unexpected_exits: state.unexpected_exits.iter().cloned().collect(),
                        unexpected_exits_total: state.unexpected_exits_total,
                    },
                )
            })
            .collect()
    }

    /// Records that one instance of the named worker exhausted its restart budget.
    fn record_exhausted(&self, name: &'static str) {
        let mut workers = self.workers.lock().unwrap_or_else(PoisonError::into_inner);
        let state = workers.entry(name).or_default();
        state.exhausted += 1;
        crate::metrics::record_worker_exhausted(name, state.exhausted);
    }

    /// Records how a running worker ended, logging unexpected exits and updating gauges.
    fn record_exit(&self, name: &'static str, exit: WorkerExit) {
        // Log unexpected exits and record exit metrics where they gain operational meaning
        match &exit {
            WorkerExit::Panicked(message) => {
                crate::metrics::record_worker_panic(name);
                error!(worker = name, panic = %message, "background worker panicked");
            }
            WorkerExit::ReturnedEarly => {
                crate::metrics::record_worker_early_return(name);
                warn!(worker = name, "background worker stopped before shutdown");
            }
            WorkerExit::Stopped => {}
        }

        // Update the worker state and running gauge under the same lock so concurrent
        // exits cannot publish stale counts out of order
        let mut workers = self.workers.lock().unwrap_or_else(PoisonError::into_inner);
        let state = workers.entry(name).or_default();
        state.running = state.running.saturating_sub(1);
        if exit != WorkerExit::Stopped {
            state.unexpected_exits_total += 1;
            if state.unexpected_exits.len() >= MAX_RETAINED_UNEXPECTED_EXITS {
                state.unexpected_exits.pop_front();
            }
            state.unexpected_exits.push_back(exit);
        }
        crate::metrics::record_worker_running(name, state.running);
    }

    /// Records one restarted instance of the named worker as running again.
    fn record_restart(&self, name: &'static str) {
        let mut workers = self.workers.lock().unwrap_or_else(PoisonError::into_inner);
        let state = workers.entry(name).or_default();
        state.running += 1;
        crate::metrics::record_worker_running(name, state.running);
    }

    /// Registers one running instance of the named worker.
    fn register(&self, name: &'static str) {
        // Serialize counter initialization and gauge updates with the running count
        let mut workers = self.workers.lock().unwrap_or_else(PoisonError::into_inner);
        let state = workers.entry(name).or_default();
        state.running += 1;
        crate::metrics::record_worker_registered(name, state.running, state.exhausted);
    }
}

/// How a worker task ended.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) enum WorkerExit {
    /// The task panicked; carries the panic message.
    Panicked(String),
    /// The task returned before shutdown was requested.
    ReturnedEarly,
    /// The task returned after cancellation or was aborted during shutdown.
    Stopped,
}

/// Handles kept for a supervised worker.
struct WorkerHandle {
    /// Shared handle to the currently active worker task, updated on every restart.
    active_task: Arc<Mutex<Option<AbortHandle>>>,
    /// Tracked monitor that supervises the worker across restarts.
    monitor: JoinHandle<()>,
}

/// Registered state of one named worker, covering all of its instances.
#[derive(Debug, Default)]
struct WorkerState {
    /// Instances that exhausted their restart budget and stopped permanently.
    exhausted: usize,
    /// Instances currently running.
    running: usize,
    /// Bounded recent unexpected exits recorded since the process started.
    unexpected_exits: VecDeque<WorkerExit>,
    /// Total unexpected exits recorded since the process started.
    unexpected_exits_total: usize,
}

/// Snapshot of one named worker.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct WorkerStatus {
    /// Instances that exhausted their restart budget and stopped permanently.
    pub exhausted: usize,
    /// Instances currently running.
    pub running: usize,
    /// Recent unexpected exits recorded since the process started (bounded).
    pub unexpected_exits: Vec<WorkerExit>,
    /// Total unexpected exits recorded since the process started.
    pub unexpected_exits_total: usize,
}

/// Directs the shared worker driver after one iteration.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum WorkerIteration {
    /// Starts the next iteration immediately.
    Continue,
    /// Waits for the specified duration before the next iteration.
    Pause(Duration),
}

// Helpers.

/// Awaits one worker task and classifies its outcome against graceful shutdown.
async fn await_worker_exit(
    task: JoinHandle<()>,
    cancellation_token: &CancellationToken,
) -> WorkerExit {
    match task.await {
        Ok(()) if cancellation_token.is_cancelled() => WorkerExit::Stopped,
        Ok(()) => WorkerExit::ReturnedEarly,
        Err(err) if err.is_panic() => WorkerExit::Panicked(panic_message(err)),
        Err(_) => WorkerExit::Stopped,
    }
}

/// Extracts a readable message from a panicked task's join error.
fn panic_message(err: JoinError) -> String {
    let payload: Box<dyn Any + Send> = err.into_panic();
    if let Some(message) = payload.downcast_ref::<&str>() {
        (*message).to_string()
    } else if let Some(message) = payload.downcast_ref::<String>() {
        message.clone()
    } else {
        "unknown panic payload".to_string()
    }
}

/// Spawns one worker instance from `make_task`, routing synchronous factory panics
/// into a panicked task so supervision handles all panics uniformly.
///
/// Returns the spawned task handle and whether the factory produced a real worker
/// future (`false` when the factory panicked synchronously).
fn spawn_worker_task<MakeTask, Task>(make_task: &mut MakeTask) -> (JoinHandle<()>, bool)
where
    MakeTask: FnMut() -> Task + Send + 'static,
    Task: Future<Output = ()> + Send + 'static,
{
    match catch_unwind(AssertUnwindSafe(make_task)) {
        Ok(future) => (tokio::spawn(future), true),
        Err(payload) => (
            tokio::spawn(async move {
                std::panic::resume_unwind(payload);
            }),
            false,
        ),
    }
}

/// Supervises one worker instance across bounded panic restarts until stop or exhaustion.
#[allow(clippy::too_many_arguments)]
async fn supervise_worker<MakeTask, Task>(
    name: &'static str,
    initial_task: JoinHandle<()>,
    initial_started: bool,
    mut make_task: MakeTask,
    active_task: Arc<Mutex<Option<AbortHandle>>>,
    cancellation_token: CancellationToken,
    registry: WorkerRegistry,
    restart_policy: RestartPolicy,
) where
    MakeTask: FnMut() -> Task + Send + 'static,
    Task: Future<Output = ()> + Send + 'static,
{
    // Track the active attempt, whether its factory succeeded, and restart budget state
    let mut consecutive_restarts = 0usize;
    let mut started_at = Instant::now();
    let mut task = initial_task;
    let mut task_started = initial_started;

    loop {
        // Wait for the active worker instance to end and capture its runtime immediately
        let exit = await_worker_exit(task, &cancellation_token).await;
        let runtime = started_at.elapsed();

        // Clear the finished abort handle before recording the exit
        *active_task.lock().unwrap_or_else(PoisonError::into_inner) = None;
        let panicked = matches!(exit, WorkerExit::Panicked(_));
        registry.record_exit(name, exit);

        // Only restart panicked workers when shutdown has not been requested
        if !panicked || cancellation_token.is_cancelled() {
            break;
        }

        // Reset the consecutive restart budget after a sustained healthy worker run
        if task_started && runtime >= restart_policy.stable_window {
            consecutive_restarts = 0;
        }

        // Stop permanently and alert once the consecutive restart budget is exhausted
        if consecutive_restarts >= restart_policy.max_restarts {
            registry.record_exhausted(name);
            error!(
                worker = name,
                restarts = consecutive_restarts,
                "background worker exhausted restart budget; leaving it stopped"
            );
            break;
        }

        // Wait for bounded exponential backoff without delaying graceful shutdown
        let backoff = restart_policy.backoff_for_attempt(consecutive_restarts);
        consecutive_restarts += 1;
        warn!(
            worker = name,
            restart_attempt = consecutive_restarts,
            max_restarts = restart_policy.max_restarts,
            backoff_secs = backoff.as_secs(),
            "restarting panicked background worker after backoff"
        );
        tokio::select! {
            biased;
            () = cancellation_token.cancelled() => break,
            () = sleep(backoff) => {}
        }

        // Build the next future outside the lock, then publish atomically against shutdown
        let (next_task, next_started) = match catch_unwind(AssertUnwindSafe(&mut make_task)) {
            Ok(next_future) => {
                // Spawn and publish the live abort handle only if shutdown has not begun
                let mut active_guard = active_task.lock().unwrap_or_else(PoisonError::into_inner);
                if cancellation_token.is_cancelled() {
                    break;
                }
                let next_task = tokio::spawn(next_future);
                *active_guard = Some(next_task.abort_handle());
                (next_task, true)
            }
            Err(payload) => {
                // Route a factory panic through normal exit recording even if shutdown began
                let next_task = tokio::spawn(async move {
                    std::panic::resume_unwind(payload);
                });
                (next_task, false)
            }
        };

        // Record the restarted instance as running and resume supervision
        registry.record_restart(name);
        started_at = Instant::now();
        task = next_task;
        task_started = next_started;
    }
}

//! Periodic reporter of worker health signals.
//!
//! The reporter reads the backlog and dead-letter counts of durable job
//! queues, meeting synchronization and auto-end backlogs, overdue enrollment
//! holds, and the running, exhausted, and unexpected-exit counts of every
//! worker, emitting them through tracing and Prometheus gauges.

use std::{sync::Arc, time::Duration};

use tokio::time::sleep;
use tokio_util::sync::CancellationToken;
use tracing::{error, info};

use crate::{
    db::DynDB,
    metrics,
    services::workers::{BackgroundTasks, WorkerIteration, WorkerRegistry, run_worker},
    types::workers::{QueueHealth, WorkerQueueHealth},
};

#[cfg(test)]
mod tests;

/// Delay before the first report, so every worker has started and had time
/// to make progress.
const INITIAL_REPORT_DELAY: Duration = Duration::from_secs(30);

/// Interval between queue health reports.
const REPORT_INTERVAL: Duration = Duration::from_mins(5);

/// Starts the queue health reporter.
///
/// Call it after every other worker has been spawned so the first report
/// covers all of them.
pub(crate) fn start(
    db: &DynDB,
    worker_registry: WorkerRegistry,
    background_tasks: &BackgroundTasks,
) {
    let reporter = Arc::new(Reporter {
        cancellation_token: background_tasks.cancellation_token(),
        db: db.clone(),
        worker_registry,
    });
    background_tasks.spawn("queue-health", move || {
        let reporter = reporter.clone();
        async move {
            reporter.run().await;
        }
    });
}

/// Reports queue backlog signals on a fixed cadence.
struct Reporter {
    /// Coordinates graceful reporter shutdown.
    cancellation_token: CancellationToken,
    /// Reads the queue backlog signals.
    db: DynDB,
    /// Observed state of the background workers.
    worker_registry: WorkerRegistry,
}

impl Reporter {
    /// Reports queue health until graceful shutdown.
    async fn run(&self) {
        // Let the other workers start before the first report, unless shutdown comes first
        tokio::select! {
            biased;
            () = self.cancellation_token.cancelled() => return,
            () = sleep(INITIAL_REPORT_DELAY) => {}
        }

        run_worker(&self.cancellation_token, || async {
            // Emit one report per queue before the fixed cadence
            self.report().await;
            WorkerIteration::Pause(REPORT_INTERVAL)
        })
        .await;
    }

    /// Logs the backlog signals of every queue and reconciliation loop.
    fn log_health(health: &WorkerQueueHealth) {
        // Log durable job queues
        Self::log_queue("badge_award_jobs", &health.badge_award_jobs);
        Self::log_queue("notifications", &health.notifications);
        Self::log_queue("payment_jobs", &health.payment_jobs);

        // Log meeting synchronization and auto-end backlogs
        info!(
            auto_end_pending = health.meetings.auto_end_pending,
            auto_end_processing = health.meetings.auto_end_processing,
            out_of_sync_pending = health.meetings.out_of_sync_pending,
            out_of_sync_processing = health.meetings.out_of_sync_processing,
            "worker meeting health"
        );

        // Log overdue enrollment hold backlogs
        info!(
            overdue_admission_offers = health.enrollment.overdue_admission_offers,
            overdue_checkout_holds = health.enrollment.overdue_checkout_holds,
            "worker enrollment health"
        );
    }

    /// Logs the backlog and dead-letter signals of one durable queue.
    fn log_queue(queue: &str, health: &QueueHealth) {
        info!(
            queue,
            failed = health.failed,
            pending = health.pending,
            processing = health.processing,
            unknown = health.unknown,
            oldest_pending_age_secs = health.oldest_pending_age_secs,
            "worker queue health"
        );
    }

    /// Logs queue and worker health and updates Prometheus backlog gauges.
    async fn report(&self) {
        // Log the durable queues and export backlog gauges
        match self.db.get_worker_queue_health().await {
            Ok(health) => {
                metrics::record_worker_queue_health(&health);
                Self::log_health(&health);
            }
            Err(err) => {
                error!(error = %format_args!("{err:#}"), "error reading worker queue health");
            }
        }

        // Log the running, exhausted, and unexpected exit counts of every worker
        for (worker, status) in self.worker_registry.snapshot() {
            info!(
                worker,
                exhausted = status.exhausted,
                running = status.running,
                unexpected_exits = status.unexpected_exits_total,
                "worker health"
            );
        }
    }
}

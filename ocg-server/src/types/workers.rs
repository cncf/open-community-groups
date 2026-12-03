//! Background worker health type definitions.

use serde::{Deserialize, Serialize};

/// Backlog signals for enrollment reconciliation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct EnrollmentQueueHealth {
    /// Active admission offers whose deadline has passed.
    pub overdue_admission_offers: i64,
    /// Pending checkout holds whose deadline passed or whose linked admission offer lapsed.
    pub overdue_checkout_holds: i64,
}

/// Backlog signals for meeting synchronization and auto-end checks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct MeetingsQueueHealth {
    /// Overdue meetings waiting for an auto-end check.
    pub auto_end_pending: i64,
    /// Meetings currently claimed for an auto-end check.
    pub auto_end_processing: i64,
    /// Eligible events, sessions, and orphan meetings waiting for sync.
    pub out_of_sync_pending: i64,
    /// Events, sessions, and orphan meetings currently claimed for sync.
    pub out_of_sync_processing: i64,
}

/// Backlog signals for one durable job queue.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct QueueHealth {
    /// Jobs that reached a terminal failed state.
    pub failed: i64,
    /// Jobs waiting to be claimed.
    pub pending: i64,
    /// Jobs currently claimed by a worker.
    pub processing: i64,
    /// Jobs whose delivery or external outcome is unknown.
    pub unknown: i64,

    /// Age in seconds of the oldest job still waiting, when any is pending.
    pub oldest_pending_age_secs: Option<i64>,
}

/// Backlog signals for every worker queue and reconciliation loop.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct WorkerQueueHealth {
    /// Durable badge award job queue.
    pub badge_award_jobs: QueueHealth,
    /// Enrollment overdue hold reconciliation backlog.
    pub enrollment: EnrollmentQueueHealth,
    /// Meeting synchronization and auto-end check backlog.
    pub meetings: MeetingsQueueHealth,
    /// Notification delivery queue.
    pub notifications: QueueHealth,
    /// Durable payment job queue.
    pub payment_jobs: QueueHealth,
}

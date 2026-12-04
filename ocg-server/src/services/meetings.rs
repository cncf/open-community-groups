//! This module defines types and logic to manage meeting synchronization with providers.

use std::{collections::HashMap, sync::Arc, time::Duration};

use anyhow::Result;
use async_trait::async_trait;
#[cfg(test)]
use mockall::automock;
use tokio_util::sync::CancellationToken;
use tracing::{error, info, instrument};

use crate::{
    config::MeetingsZoomConfig,
    db::meetings::DynDBMeetings,
    services::workers::{
        BackgroundTasks, WorkerIteration,
        claim_loop::{self, ClaimLoopConfig},
        run_worker,
    },
    types::meetings::{Meeting, MeetingAutoEndCheckOutcome, MeetingProvider},
};

#[cfg(test)]
mod tests;

pub(crate) mod zoom;

/// Time after which claimed meeting processing requires manual review.
const MEETING_PROCESSING_TIMEOUT: Duration = Duration::from_mins(15);

/// Number of concurrent workers that auto-end meetings.
const NUM_AUTO_END_WORKERS: usize = 1;

/// Number of workers that recover stale meeting processing claims.
const NUM_CLAIM_RECOVERY_WORKERS: usize = 1;

/// Number of concurrent workers that synchronize meetings.
const NUM_SYNC_WORKERS: usize = 2;

/// Time to wait after an auto-end error before retrying.
const PAUSE_ON_AUTO_END_ERROR: Duration = Duration::from_secs(30);

/// Time to wait when there are no meetings to auto-end.
const PAUSE_ON_AUTO_END_NONE: Duration = Duration::from_mins(1);

/// Time to wait after a claim recovery error before retrying.
const PAUSE_ON_CLAIM_RECOVERY_ERROR: Duration = Duration::from_secs(30);

/// Time to wait between claim recovery checks.
const PAUSE_ON_CLAIM_RECOVERY_NONE: Duration = Duration::from_mins(1);

/// Time to wait after a sync error before retrying.
const PAUSE_ON_SYNC_ERROR: Duration = Duration::from_secs(30);

/// Time to wait when there are no meetings to sync.
const PAUSE_ON_SYNC_NONE: Duration = Duration::from_secs(30);

/// Maximum number of sync attempts before a retryable failure becomes terminal.
const SYNC_MAX_ATTEMPTS: i32 = 10;

/// Initial delay before retrying a retryable meeting sync failure.
const SYNC_RETRY_BASE_DELAY: Duration = Duration::from_mins(1);

/// Maximum delay before retrying a retryable meeting sync failure.
const SYNC_RETRY_MAX_DELAY: Duration = Duration::from_mins(30);

/// Trait that defines the interface for a meetings provider.
#[async_trait]
#[cfg_attr(test, automock)]
pub(crate) trait MeetingsProvider {
    /// Create a meeting.
    async fn create_meeting(
        &self,
        meeting: &Meeting,
    ) -> Result<MeetingProviderMeeting, MeetingProviderError>;

    /// Delete a meeting.
    async fn delete_meeting(&self, provider_meeting_id: &str) -> Result<(), MeetingProviderError>;

    /// End a meeting.
    async fn end_meeting(
        &self,
        provider_meeting_id: &str,
    ) -> Result<MeetingEndResult, MeetingProviderError>;

    /// Get meeting details.
    async fn get_meeting(
        &self,
        provider_meeting_id: &str,
    ) -> Result<MeetingProviderMeeting, MeetingProviderError>;

    /// Update a meeting.
    async fn update_meeting(
        &self,
        provider_meeting_id: &str,
        meeting: &Meeting,
    ) -> Result<(), MeetingProviderError>;
}

/// Shared trait object for a meetings provider.
pub(crate) type DynMeetingsProvider = Arc<dyn MeetingsProvider + Send + Sync>;

/// Shared map of meetings providers keyed by provider type.
pub(crate) type DynMeetingsProviders = Arc<HashMap<MeetingProvider, DynMeetingsProvider>>;

/// Meeting details returned by the provider.
#[derive(Clone, Debug)]
pub(crate) struct MeetingProviderMeeting {
    /// Provider-assigned meeting identifier.
    pub id: String,
    /// Join URL returned to attendees.
    pub join_url: String,

    /// Provider host user that owns the meeting, when the provider reports it.
    pub host_user_id: Option<String>,
    /// Optional provider-generated meeting password.
    pub password: Option<String>,
}

/// Error type for meetings provider operations.
#[derive(Debug)]
pub(crate) enum MeetingProviderError {
    /// Non-retryable client/validation errors.
    Client(String),
    /// Non-retryable provider credential or configuration errors.
    Credentials(String),
    /// Network or connection errors (retryable).
    Network(String),
    /// Meeting not found (for delete - treat as success).
    NotFound,
    /// No meeting slot is available for automatic creation.
    NoSlotsAvailable,
    /// Rate limit exceeded (retryable after delay).
    RateLimit { retry_after: Duration },
    /// Server errors (retryable).
    Server(String),
    /// Authentication/token errors (retryable).
    Token(String),
}

impl std::fmt::Display for MeetingProviderError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Client(msg) => write!(f, "provider client error: {msg}"),
            Self::Credentials(msg) => write!(f, "provider credentials error: {msg}"),
            Self::Network(msg) => write!(f, "provider network error: {msg}"),
            Self::NotFound => write!(f, "meeting not found"),
            Self::NoSlotsAvailable => {
                write!(f, "no meeting slots available for automatic creation")
            }
            Self::RateLimit { retry_after } => {
                write!(
                    f,
                    "rate limit exceeded (retry after {}s)",
                    retry_after.as_secs()
                )
            }
            Self::Server(msg) => write!(f, "provider server error: {msg}"),
            Self::Token(msg) => write!(f, "provider token error: {msg}"),
        }
    }
}

impl std::error::Error for MeetingProviderError {}

impl MeetingProviderError {
    /// Returns true if this error should be retried.
    pub(crate) fn is_retryable(&self) -> bool {
        matches!(
            self,
            Self::Network(_) | Self::RateLimit { .. } | Self::Server(_) | Self::Token(_)
        )
    }

    /// Returns the recommended retry delay for rate limit errors.
    pub(crate) fn retry_after(&self) -> Option<Duration> {
        match self {
            Self::RateLimit { retry_after } => Some(*retry_after),
            _ => None,
        }
    }

    /// Returns a safe, generic error message suitable for organizer dashboards.
    pub(crate) fn user_facing_message(&self) -> &'static str {
        match self {
            Self::NoSlotsAvailable => {
                "No meeting slots are available for this time slot. Try a different time or use a manual meeting link."
            }
            Self::RateLimit { .. } => {
                "The meeting provider is temporarily busy. Please try again in a few minutes."
            }
            Self::Network(_) | Self::Server(_) => {
                "The meeting provider could not be reached. Please try again later."
            }
            Self::Credentials(_) | Self::Token(_) => {
                "The meeting provider is currently unavailable. Please try again later or contact an administrator."
            }
            Self::Client(_) | Self::NotFound => {
                "Could not synchronize the meeting with the provider. Please try again later or contact an administrator."
            }
        }
    }
}

/// Meetings manager implementation.
pub(crate) struct MeetingsManager;

impl MeetingsManager {
    /// Create a new `MeetingsManager`.
    #[allow(clippy::needless_pass_by_value)]
    pub(crate) fn new(
        providers: DynMeetingsProviders,
        db: DynDBMeetings,
        zoom_cfg: Option<MeetingsZoomConfig>,
        background_tasks: &BackgroundTasks,
    ) -> Self {
        // Setup and run workers to auto-end overdue meetings
        for _ in 1..=NUM_AUTO_END_WORKERS {
            let worker = Arc::new(MeetingsAutoEndWorker {
                cancellation_token: background_tasks.cancellation_token(),
                db: db.clone(),
                providers: providers.clone(),
            });
            background_tasks.spawn("meetings-auto-end", move || {
                let worker = worker.clone();
                async move {
                    worker.run().await;
                }
            });
        }

        // Setup and run workers to recover abandoned meeting processing claims
        for _ in 1..=NUM_CLAIM_RECOVERY_WORKERS {
            let worker = Arc::new(MeetingsClaimRecoveryWorker {
                cancellation_token: background_tasks.cancellation_token(),
                db: db.clone(),
            });
            background_tasks.spawn("meetings-claim-recovery", move || {
                let worker = worker.clone();
                async move {
                    worker.run().await;
                }
            });
        }

        // Setup and run workers to synchronize meetings
        for _ in 1..=NUM_SYNC_WORKERS {
            let worker = Arc::new(MeetingsSyncWorker {
                cancellation_token: background_tasks.cancellation_token(),
                db: db.clone(),
                providers: providers.clone(),
                zoom_cfg: zoom_cfg.clone(),
            });
            background_tasks.spawn("meetings-sync", move || {
                let worker = worker.clone();
                async move {
                    worker.run().await;
                }
            });
        }

        Self
    }
}

/// Worker responsible for auto-ending overdue meetings.
struct MeetingsAutoEndWorker {
    /// Token to signal worker shutdown.
    cancellation_token: CancellationToken,
    /// Database handle for meeting queries.
    db: DynDBMeetings,
    /// Providers map for meeting operations.
    providers: DynMeetingsProviders,
}

impl MeetingsAutoEndWorker {
    /// Main worker loop: auto-ends meetings until cancelled.
    async fn run(&self) {
        claim_loop::run(
            &self.cancellation_token,
            ClaimLoopConfig {
                pause_on_error: PAUSE_ON_AUTO_END_ERROR,
                pause_on_none: PAUSE_ON_AUTO_END_NONE,
            },
            || self.auto_end_meeting(),
            |err| {
                error!(error = %format_args!("{err:#}"), "error auto-ending meeting");
                err.retry_after()
            },
        )
        .await;
    }

    /// Attempt to auto-end one overdue meeting, if any.
    #[instrument(skip(self), err)]
    async fn auto_end_meeting(&self) -> Result<bool, SyncError> {
        // Claim an overdue meeting candidate before provider side effects
        let Some(candidate) =
            self.db.claim_meeting_for_auto_end().await.map_err(SyncError::Other)?
        else {
            return Ok(false);
        };

        // Ensure this meeting provider is configured and supported at runtime
        let Some(provider) = self.providers.get(&candidate.provider) else {
            error!(
                meeting_id = %candidate.meeting_id,
                provider = %candidate.provider,
                "provider not configured for auto-end, recording error outcome",
            );

            self.db
                .set_meeting_auto_end_check_outcome(&candidate, MeetingAutoEndCheckOutcome::Error)
                .await
                .map_err(SyncError::Other)?;
            return Ok(true);
        };

        // End meeting and map provider outcome to a stored check outcome
        let check_outcome = match provider.end_meeting(&candidate.provider_meeting_id).await {
            Ok(MeetingEndResult::AlreadyNotRunning) => {
                MeetingAutoEndCheckOutcome::AlreadyNotRunning
            }
            Ok(MeetingEndResult::Ended) => MeetingAutoEndCheckOutcome::AutoEnded,
            Err(MeetingProviderError::NotFound) => MeetingAutoEndCheckOutcome::NotFound,
            Err(err)
                if err.is_retryable() || matches!(err, MeetingProviderError::Credentials(_)) =>
            {
                self.db
                    .release_meeting_auto_end_check_claim(&candidate)
                    .await
                    .map_err(SyncError::Other)?;
                return Err(SyncError::Provider(err));
            }
            Err(err) => {
                error!(
                    error = %format_args!("{err:#}"),
                    meeting_id = %candidate.meeting_id,
                    provider_meeting_id = %candidate.provider_meeting_id,
                    "non-retryable auto-end error, recording error outcome",
                );
                MeetingAutoEndCheckOutcome::Error
            }
        };

        // Persist check outcome to avoid reprocessing the same meeting
        self.db
            .set_meeting_auto_end_check_outcome(&candidate, check_outcome)
            .await
            .map_err(SyncError::Other)?;

        Ok(true)
    }
}

/// Worker responsible for marking abandoned meeting processing claims.
struct MeetingsClaimRecoveryWorker {
    /// Token to signal worker shutdown.
    cancellation_token: CancellationToken,
    /// Database handle for meeting queries.
    db: DynDBMeetings,
}

impl MeetingsClaimRecoveryWorker {
    /// Main worker loop: recovers stale meeting claims until cancelled.
    async fn run(&self) {
        run_worker(&self.cancellation_token, || async {
            // Recover stale meeting claims and select the next maintenance cadence
            let pause = match self.mark_stale_meeting_claims_unknown().await {
                Ok(_) => PAUSE_ON_CLAIM_RECOVERY_NONE,
                Err(err) => {
                    error!(error = %format_args!("{err:#}"), "error recovering stale meeting claims");
                    PAUSE_ON_CLAIM_RECOVERY_ERROR
                }
            };
            WorkerIteration::Pause(pause)
        })
        .await;
    }

    /// Mark stale meeting processing claims with an unknown outcome.
    #[instrument(skip(self), err)]
    async fn mark_stale_meeting_claims_unknown(&self) -> Result<usize> {
        let auto_end_count = self
            .db
            .mark_stale_meeting_auto_end_checks_unknown(MEETING_PROCESSING_TIMEOUT)
            .await?;
        let sync_count = self
            .db
            .mark_stale_meeting_syncs_unknown(MEETING_PROCESSING_TIMEOUT)
            .await?;

        Ok(auto_end_count + sync_count)
    }
}

/// Worker responsible for synchronizing meetings with the provider.
struct MeetingsSyncWorker {
    /// Token to signal worker shutdown.
    cancellation_token: CancellationToken,
    /// Database handle for meeting queries.
    db: DynDBMeetings,
    /// Providers map for meeting operations.
    providers: DynMeetingsProviders,
    /// Zoom configuration.
    zoom_cfg: Option<MeetingsZoomConfig>,
}

impl MeetingsSyncWorker {
    /// Main worker loop: synchronizes meetings until cancelled.
    async fn run(&self) {
        claim_loop::run(
            &self.cancellation_token,
            ClaimLoopConfig {
                pause_on_error: PAUSE_ON_SYNC_ERROR,
                pause_on_none: PAUSE_ON_SYNC_NONE,
            },
            || self.sync_meeting(),
            |err| {
                error!(error = %format_args!("{err:#}"), "error syncing meeting");
                err.retry_after()
            },
        )
        .await;
    }

    /// Attempt to sync an out-of-sync meeting, if any.
    #[instrument(skip(self), err)]
    async fn sync_meeting(&self) -> Result<bool, SyncError> {
        // Claim an out-of-sync meeting before provider side effects
        let Some(meeting) = self.db.claim_meeting_out_of_sync().await.map_err(SyncError::Other)?
        else {
            return Ok(false);
        };

        // Look up the provider for this meeting
        let provider = self.providers.get(&meeting.provider);

        // Determine action and sync with provider
        let result = match provider {
            Some(provider) => match SyncAction::for_meeting(&meeting) {
                SyncAction::Create => self.create_meeting(&meeting, provider).await,
                SyncAction::Delete => self.delete_meeting(&meeting, provider).await,
                SyncAction::Update => self.update_meeting(&meeting, provider).await,
            },
            None => Err(SyncError::ProviderNotConfigured(meeting.provider)),
        };

        // Handle errors based on type and remaining retry budget
        if let Err(err) = result {
            // Delete claims (event, session, and orphan) stay on capped backoff on
            // retryable and credentials errors so provider outages or misconfigurations
            // do not leave canceled or orphan provider meetings live
            let is_delete = meeting.delete == Some(true);
            let is_non_retryable = err.is_non_retryable_for(is_delete);
            let retries_exhausted = !is_delete && meeting.sync_attempts >= SYNC_MAX_ATTEMPTS;

            // Non-retryable or exhausted retry budget: log full detail and record generic error
            if is_non_retryable || retries_exhausted {
                let reason = if is_non_retryable {
                    "meeting sync failed with non-retryable error, recording terminal error"
                } else {
                    "meeting sync exhausted retry budget, recording terminal error"
                };
                error!(
                    error = %format_args!("{err:#}"),
                    event_id = meeting.event_id.as_ref().map(tracing::field::display),
                    meeting_id = meeting.meeting_id.as_ref().map(tracing::field::display),
                    provider = %meeting.provider,
                    session_id = meeting.session_id.as_ref().map(tracing::field::display),
                    sync_attempts = meeting.sync_attempts,
                    "{reason}",
                );
                self.db
                    .set_meeting_error(&meeting, err.user_facing_message())
                    .await
                    .map_err(SyncError::Other)?;
                return Ok(true);
            }

            // Retryable error within budget: release the claim with exponential backoff
            let retry_after =
                Self::retry_delay_for_attempt(meeting.sync_attempts, err.retry_after());
            self.db
                .release_meeting_sync_claim(&meeting, Some(retry_after))
                .await
                .map_err(SyncError::Other)?;
            return Err(err);
        }

        Ok(true)
    }

    /// Assign provider-specific host user information before meeting creation.
    async fn assign_provider_host_user(&self, meeting: &Meeting) -> Result<Meeting, SyncError> {
        match meeting.provider {
            MeetingProvider::Zoom => self.assign_zoom_host_user(meeting).await,
        }
    }

    /// Assign a Zoom host user from the configured pool based on overlapping load.
    async fn assign_zoom_host_user(&self, meeting: &Meeting) -> Result<Meeting, SyncError> {
        if meeting.provider_host_user_id.is_some() {
            return Ok(meeting.clone());
        }

        // Ensure Zoom configuration is available
        let zoom_cfg = self
            .zoom_cfg
            .as_ref()
            .ok_or(SyncError::ProviderNotConfigured(MeetingProvider::Zoom))?;

        // Ensure meeting has necessary timing information for slot allocation
        let starts_at = meeting.starts_at.ok_or_else(|| {
            SyncError::Provider(MeetingProviderError::Client(
                "missing meeting starts_at".to_string(),
            ))
        })?;
        let ends_at = meeting.ends_at().ok_or_else(|| {
            SyncError::Provider(MeetingProviderError::Client(
                "missing meeting duration".to_string(),
            ))
        })?;

        // Query database for an available host user with capacity for this meeting's time slot
        let provider_host_user_id = self
            .db
            .assign_zoom_host_user(
                meeting,
                &zoom_cfg.host_pool_users,
                zoom_cfg.max_simultaneous_meetings_per_host,
                starts_at,
                ends_at,
            )
            .await
            .map_err(SyncError::Other)?;

        // No host user available, cannot create meeting
        let Some(provider_host_user_id) = provider_host_user_id else {
            return Err(SyncError::Provider(MeetingProviderError::NoSlotsAvailable));
        };

        Ok(Meeting {
            provider_host_user_id: Some(provider_host_user_id),
            ..meeting.clone()
        })
    }

    /// Create a meeting on the provider and update local database.
    #[instrument(skip(self, meeting, provider), err)]
    async fn create_meeting(
        &self,
        meeting: &Meeting,
        provider: &DynMeetingsProvider,
    ) -> Result<(), SyncError> {
        // Assign provider host user ID when needed before creating the provider meeting
        let meeting = self.assign_provider_host_user(meeting).await?;

        // Call provider to create meeting
        let provider_meeting = provider.create_meeting(&meeting).await?;

        // Update meeting with provider details, keeping the host that owns the
        // provider meeting when an earlier interrupted creation was adopted
        let meeting = Meeting {
            join_url: Some(provider_meeting.join_url),
            password: provider_meeting.password,
            provider_host_user_id: provider_meeting.host_user_id.or(meeting.provider_host_user_id),
            provider_meeting_id: Some(provider_meeting.id),
            ..meeting
        };

        // Add meeting to database
        self.db.add_meeting(&meeting).await.map_err(SyncError::Other)?;

        Self::log_synced("created", &meeting);

        Ok(())
    }

    /// Delete a meeting from the provider and local database.
    #[instrument(skip(self, meeting, provider), err)]
    async fn delete_meeting(
        &self,
        meeting: &Meeting,
        provider: &DynMeetingsProvider,
    ) -> Result<(), SyncError> {
        // Call provider to delete meeting
        if let Some(provider_meeting_id) = &meeting.provider_meeting_id {
            // Attempt to delete; treat "meeting not found" as success (already gone)
            match provider.delete_meeting(provider_meeting_id).await {
                Ok(()) | Err(MeetingProviderError::NotFound) => {
                    // NotFound means meeting already deleted externally
                }
                Err(e) => return Err(SyncError::Provider(e)),
            }
        }

        // Remove meeting from database
        self.db.delete_meeting(meeting).await.map_err(SyncError::Other)?;

        Self::log_synced("deleted", meeting);

        Ok(())
    }

    /// Logs a provider synchronization action with the identifiers needed to
    /// trace it back to the event or session and the provider meeting.
    fn log_synced(action: &str, meeting: &Meeting) {
        info!(
            action,
            meeting_id = meeting.meeting_id.as_ref().map(tracing::field::display),
            event_id = meeting.event_id.as_ref().map(tracing::field::display),
            session_id = meeting.session_id.as_ref().map(tracing::field::display),
            provider = %meeting.provider,
            provider_meeting_id = meeting.provider_meeting_id.as_ref().map(tracing::field::display),
            "meeting synchronized with provider"
        );
    }

    /// Computes the bounded exponential backoff delay for a failed sync attempt,
    /// respecting any longer provider-supplied `retry_after` delay up to the cap.
    fn retry_delay_for_attempt(attempt: i32, retry_after: Option<Duration>) -> Duration {
        // Compute 2^(attempt - 1) * base delay, clamped to prevent overflow
        let exponent = u32::try_from(attempt.saturating_sub(1)).unwrap_or(0).min(30);
        let backoff_secs = SYNC_RETRY_BASE_DELAY
            .as_secs()
            .saturating_mul(1u64 << exponent)
            .min(SYNC_RETRY_MAX_DELAY.as_secs());
        let backoff = Duration::from_secs(backoff_secs);

        // Respect a longer provider-directed delay without exceeding the retry cap
        retry_after
            .map_or(backoff, |delay| backoff.max(delay))
            .min(SYNC_RETRY_MAX_DELAY)
    }

    /// Update a meeting on the provider and mark as synced in database.
    #[instrument(skip(self, meeting, provider), err)]
    async fn update_meeting(
        &self,
        meeting: &Meeting,
        provider: &DynMeetingsProvider,
    ) -> Result<(), SyncError> {
        // Get provider meeting ID
        let provider_meeting_id = meeting.provider_meeting_id.as_ref().ok_or_else(|| {
            SyncError::Other(anyhow::anyhow!("missing provider_meeting_id for update"))
        })?;

        // Call provider to update meeting
        provider.update_meeting(provider_meeting_id, meeting).await?;

        // Fetch updated meeting details from provider (captures auto-generated password)
        let provider_meeting = provider.get_meeting(provider_meeting_id).await?;

        // Update meeting with current details from provider
        let meeting = Meeting {
            join_url: Some(provider_meeting.join_url),
            password: provider_meeting.password,
            ..meeting.clone()
        };

        // Update meeting in database
        self.db.update_meeting(&meeting).await.map_err(SyncError::Other)?;

        Self::log_synced("updated", &meeting);

        Ok(())
    }
}

/// Result returned by providers when trying to end a meeting.
pub(crate) enum MeetingEndResult {
    /// Meeting had already stopped running.
    AlreadyNotRunning,
    /// Meeting was ended by this request.
    Ended,
}

/// Action to take to sync a meeting with the provider.
pub(crate) enum SyncAction {
    /// Create the provider meeting.
    Create,
    /// Delete the provider meeting.
    Delete,
    /// Update the provider meeting.
    Update,
}

impl SyncAction {
    /// Returns the action to take to sync the meeting with the provider.
    pub(crate) fn for_meeting(meeting: &Meeting) -> Self {
        if meeting.delete == Some(true) {
            SyncAction::Delete
        } else if meeting.provider_meeting_id.is_none() {
            SyncAction::Create
        } else {
            SyncAction::Update
        }
    }
}

/// Error type for meeting sync operations.
#[derive(Debug)]
enum SyncError {
    /// Provider error.
    Provider(MeetingProviderError),
    /// Provider not configured.
    ProviderNotConfigured(MeetingProvider),
    /// Other errors (DB, parsing, etc).
    Other(anyhow::Error),
}

impl std::fmt::Display for SyncError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            // Delegate to the source so alternate formatting prints the cause chain
            Self::Provider(e) => std::fmt::Display::fmt(e, f),
            Self::ProviderNotConfigured(p) => write!(f, "provider not configured: {p}"),
            Self::Other(e) => std::fmt::Display::fmt(e, f),
        }
    }
}

impl From<MeetingProviderError> for SyncError {
    fn from(e: MeetingProviderError) -> Self {
        Self::Provider(e)
    }
}

impl From<anyhow::Error> for SyncError {
    fn from(e: anyhow::Error) -> Self {
        Self::Other(e)
    }
}

impl SyncError {
    /// Returns true if this error should not be retried for the given action kind.
    ///
    /// Credential failures fail fast for create/update claims so organizers and
    /// operators notice immediately, while delete claims keep retrying on capped
    /// backoff so canceled or orphan provider meetings are not abandoned.
    fn is_non_retryable_for(&self, is_delete: bool) -> bool {
        match self {
            Self::Provider(MeetingProviderError::Credentials(_)) => !is_delete,
            Self::Provider(provider_err) => !provider_err.is_retryable(),
            Self::ProviderNotConfigured(_) => true,
            Self::Other(_) => false,
        }
    }

    /// Returns the retry delay if this is a rate-limited provider error.
    fn retry_after(&self) -> Option<Duration> {
        match self {
            Self::Provider(provider_err) => provider_err.retry_after(),
            Self::ProviderNotConfigured(_) | Self::Other(_) => None,
        }
    }

    /// Returns a safe, generic error message suitable for organizer dashboards.
    fn user_facing_message(&self) -> &'static str {
        match self {
            Self::Provider(provider_err) => provider_err.user_facing_message(),
            Self::ProviderNotConfigured(_) => {
                "The meeting provider is currently unavailable. Please try again later or contact an administrator."
            }
            Self::Other(_) => {
                "Could not synchronize the meeting with the provider. Please try again later or contact an administrator."
            }
        }
    }
}

//! Database interface for group dashboard operations.

use std::collections::HashMap;

use anyhow::Result;
use async_trait::async_trait;
use cached::cached;
use chrono::{DateTime, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use serde_with::skip_serializing_none;
use tokio_postgres::types::Json;
use tracing::instrument;
use uuid::Uuid;

use crate::{
    db::{PgClient, PgExecutor, cache_probe},
    types::{
        badges::{
            AwardBadgeOutcome, AwardedBadgesFilters, BadgeArtwork, BadgeAwardInput, BadgeFilters,
            BadgeInput, GroupAwardedBadges, GroupBadges,
        },
        dashboard::{
            common::{AuditLogFilters, AuditLogsOutput},
            group::{
                analytics::GroupDashboardStats,
                attendees::{AttendeesFilters, AttendeesOutput},
                check_in::{CheckInScanResult, GroupCheckInEvent},
                cohosts::{CohostedEventsFilters, CohostedEventsOutput},
                event_analytics::EventAnalytics,
                events::{
                    ApprovedSubmissionSummary, CfsSubmissionStatus, EventCohostsEditor,
                    EventsListFilters, GroupEvents,
                },
                home::UserGroupsByCommunity,
                invitation_requests::{InvitationRequestsFilters, InvitationRequestsOutput},
                members::{GroupMembersFilters, GroupMembersOutput},
                refunds::{RefundsFilters, RefundsOutput},
                sponsors::{GroupSponsorsFilters, GroupSponsorsOutput, SponsorInput},
                submissions::{
                    CfsSubmissionNotificationData, CfsSubmissionUpdate, CfsSubmissionsFilters,
                    CfsSubmissionsOutput,
                },
                surveys::{
                    EventSurveyExport, EventSurveyFull, EventSurveyInput, EventSurveyResponseFull,
                    EventSurveyResponseNavigationFilters, EventSurveyResponsesFilters,
                    EventSurveyResponsesOutput, EventSurveyResults, EventSurveyStatusForm,
                    EventSurveySummary, EventSurveyTextAnswersFilters,
                    EventSurveyTextAnswersOutput,
                },
                team::{GroupTeamFilters, GroupTeamOutput},
                waitlist::{WaitlistFilters, WaitlistOutput},
            },
        },
        event::{
            EventCategory, EventCohostGroup, EventCohostStatus,
            EventEnrollmentReconciliationOutcome, EventKindSummary as EventKind, EventSummary,
            SessionKindSummary as SessionKind,
        },
        group::{GroupRole, GroupRoleSummary, GroupSponsor},
        meetings::{MeetingProvider, MeetingProviderLimits},
        payments::{
            GroupExternalPaymentsContext, GroupPaymentRecipient, PaymentConfigurationValidation,
            PaymentProvider,
        },
        utm::GroupUtmSettings,
    },
};

/// Database trait for group dashboard operations.
#[async_trait]
pub(crate) trait DBDashboardGroup {
    /// Accepts a pending event invitation request.
    async fn accept_event_invitation_request(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        user_id: Uuid,
        event_ticket_type_id: Option<Uuid>,
        payment_provider: Option<PaymentProvider>,
    ) -> Result<EventAdmissionAllocationResult>;

    /// Adds a badge definition to a group.
    async fn add_badge(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        group_id: Uuid,
        badge: &BadgeInput,
    ) -> Result<()>;

    /// Adds reusable artwork to a group badge gallery.
    async fn add_badge_artwork(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        group_id: Uuid,
        file_name: &str,
    ) -> Result<()>;

    /// Adds a new event to the database.
    async fn add_event(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event: &serde_json::Value,
        cfg_meeting_limits: &HashMap<MeetingProvider, MeetingProviderLimits>,
        payment_provider: Option<PaymentProvider>,
    ) -> Result<Uuid>;

    /// Adds a linked recurring event series to the database.
    async fn add_event_series(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        events: &[serde_json::Value],
        recurrence: &serde_json::Value,
        cfg_meeting_limits: &HashMap<MeetingProvider, MeetingProviderLimits>,
        payment_provider: Option<PaymentProvider>,
    ) -> Result<Vec<Uuid>>;

    /// Adds a draft survey to an event and returns its identifier.
    async fn add_event_survey(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        survey: &EventSurveyInput,
    ) -> Result<Uuid>;

    /// Adds a new sponsor to the database.
    async fn add_group_sponsor(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        sponsor: &SponsorInput,
    ) -> Result<Uuid>;

    /// Adds a user to the group team (pending by default).
    async fn add_group_team_member(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        user_id: Uuid,
        role: &GroupRole,
    ) -> Result<()>;

    /// Approves a pending co-hosting invitation for the co-host group.
    async fn approve_event_cohost(
        &self,
        actor_user_id: Uuid,
        cohost_group_id: Uuid,
        invitation_id: Uuid,
    ) -> Result<EventCohostResponse>;

    /// Queues a badge for an explicit, atomically validated recipient list.
    async fn award_badge(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        group_id: Uuid,
        input: &BadgeAwardInput,
    ) -> Result<AwardBadgeOutcome>;

    /// Cancels an event (sets canceled=true).
    async fn cancel_event(&self, actor_user_id: Uuid, group_id: Uuid, event_id: Uuid)
    -> Result<()>;

    /// Cancels a group-scoped active admission offer.
    async fn cancel_event_admission_offer(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        admission_offer_id: Uuid,
        payment_provider: Option<PaymentProvider>,
    ) -> Result<EventEnrollmentReconciliationOutcome>;

    /// Cancels free attendance or queues a paid attendance refund from the group dashboard.
    async fn cancel_event_attendee_attendance(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        user_id: Uuid,
        payment_provider: Option<PaymentProvider>,
    ) -> Result<EventAttendeeCancellationOutcome>;

    /// Withdraws an approved co-hosting for the co-host group.
    async fn cancel_event_cohost(
        &self,
        actor_user_id: Uuid,
        cohost_group_id: Uuid,
        invitation_id: Uuid,
    ) -> Result<EventCohostResponse>;

    /// Cancels event series events atomically.
    async fn cancel_event_series_events(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_ids: &[Uuid],
    ) -> Result<()>;

    /// Changes the status of an event survey.
    ///
    /// The status form carries the revision and the opening time the
    /// organizer confirmed; the database rejects the change when either no
    /// longer matches.
    async fn change_event_survey_status(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
        status: &EventSurveyStatusForm,
    ) -> Result<()>;

    /// Resolves and checks in an attendee by their event credential.
    async fn check_in_attendee_by_code(
        &self,
        actor_user_id: Uuid,
        check_in_code: Uuid,
        community_id: Uuid,
        event_id: Uuid,
        group_id: Uuid,
    ) -> Result<CheckInScanResult>;

    /// Checks in a confirmed attendee of an event in the selected group and
    /// returns whether the state changed.
    async fn check_in_event(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        event_id: Uuid,
        group_id: Uuid,
        user_id: Uuid,
    ) -> Result<bool>;

    /// Deletes a badge definition while retaining credential history.
    async fn delete_badge(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        group_id: Uuid,
        badge_id: Uuid,
    ) -> Result<()>;

    /// Deletes an unreferenced badge gallery entry.
    async fn delete_badge_artwork(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        group_id: Uuid,
        badge_artwork_id: Uuid,
    ) -> Result<()>;

    /// Deletes an event (soft delete by setting deleted=true and `deleted_at`).
    async fn delete_event(&self, actor_user_id: Uuid, group_id: Uuid, event_id: Uuid)
    -> Result<()>;

    /// Deletes event series events atomically.
    async fn delete_event_series_events(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_ids: &[Uuid],
    ) -> Result<()>;

    /// Deletes an event survey together with its responses.
    async fn delete_event_survey(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
    ) -> Result<()>;

    /// Deletes a sponsor from the database.
    async fn delete_group_sponsor(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        group_sponsor_id: Uuid,
    ) -> Result<()>;

    /// Deletes a user from the group team.
    async fn delete_group_team_member(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        user_id: Uuid,
    ) -> Result<()>;

    /// Reports whether an event mutation changes paid-ticket readiness fields.
    async fn event_ticketing_configuration_changed(
        &self,
        community_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        event: &serde_json::Value,
    ) -> Result<bool>;

    /// Finds summary event details extended with dashboard-only information.
    ///
    /// Returns `None` when the event does not belong to the community group.
    async fn find_event_summary_dashboard(
        &self,
        community_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<Option<EventSummary>>;

    /// Gets submission notification data for an event owned by the group.
    async fn get_cfs_submission_notification_data(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        cfs_submission_id: Uuid,
    ) -> Result<CfsSubmissionNotificationData>;

    /// Retrieves the analytics of an event owned by a group.
    ///
    /// Returns `None` for missing, foreign or deleted events. Cached for up to
    /// one hour per process, so callers check availability with the uncached
    /// [`DBDashboardGroup::group_has_event`] first.
    async fn get_event_analytics(
        &self,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<Option<EventAnalytics>>;

    /// Gets co-hosting notification content for the given event and group pairs.
    async fn get_event_cohost_notification_data(
        &self,
        items: &[EventCohostRef],
    ) -> Result<Vec<EventCohostNotificationData>>;

    /// Retrieves an event survey with the settings the editor needs.
    ///
    /// Returns `None` when the survey does not belong to the group event.
    async fn get_event_survey(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
    ) -> Result<Option<EventSurveyFull>>;

    /// Retrieves the responses of an event survey for the CSV export.
    ///
    /// The database rejects exports above `max_rows` responses or `max_bytes`
    /// bytes of answers, checking the bounds on the same snapshot it exports.
    async fn get_event_survey_export(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
        max_rows: usize,
        max_bytes: usize,
    ) -> Result<Option<EventSurveyExport>>;

    /// Retrieves the response of one respondent to an identified event
    /// survey, with its previous and next respondents among those matching
    /// the search.
    ///
    /// The database rejects anonymous surveys with `OCG01`. Returns `None`
    /// when the survey does not belong to the group event or the user has no
    /// response matching the search.
    async fn get_event_survey_response(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
        user_id: Uuid,
        filters: &EventSurveyResponseNavigationFilters,
    ) -> Result<Option<EventSurveyResponseFull>>;

    /// Retrieves the aggregated results of an event survey.
    ///
    /// Results never carry respondent identities. Returns `None` when the
    /// survey does not belong to the group event.
    async fn get_event_survey_results(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
    ) -> Result<Option<EventSurveyResults>>;

    /// Loads group-level external-payments eligibility and window limits.
    async fn get_group_external_payments_context(
        &self,
        community_id: Uuid,
        group_id: Uuid,
    ) -> Result<GroupExternalPaymentsContext>;

    /// Reports whether the group's resulting country is on the operator
    /// external-payments allowlist, using `update_group` country semantics:
    /// `None` means the country key was omitted and the stored country applies,
    /// while `Some("")` clears the country. A missing or deleted group is
    /// reported as not allowlisted.
    async fn get_group_external_payments_eligibility(
        &self,
        community_id: Uuid,
        group_id: Uuid,
        country_code: Option<String>,
    ) -> Result<bool>;

    /// Gets the configured payment recipient for a group.
    async fn get_group_payment_recipient(
        &self,
        community_id: Uuid,
        group_id: Uuid,
    ) -> Result<Option<GroupPaymentRecipient>>;

    /// Gets a single sponsor from the database.
    async fn get_group_sponsor(
        &self,
        group_id: Uuid,
        group_sponsor_id: Uuid,
    ) -> Result<GroupSponsor>;

    /// Retrieves analytics statistics for a group.
    ///
    /// Cached for up to one hour per process.
    async fn get_group_stats(
        &self,
        community_id: Uuid,
        group_id: Uuid,
        include_subgroups: bool,
    ) -> Result<GroupDashboardStats>;

    /// Retrieves the UTM values a group accepts for its event page views.
    async fn get_group_utm_settings(
        &self,
        community_id: Uuid,
        group_id: Uuid,
    ) -> Result<GroupUtmSettings>;

    /// Reports whether an event exists, is not deleted and belongs to the group.
    async fn group_has_event(&self, group_id: Uuid, event_id: Uuid) -> Result<bool>;

    /// Creates an organizer-created event invitation.
    async fn invite_event_attendee(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        invitation: &EventAttendeeInvitationInput,
        payment_provider: Option<PaymentProvider>,
    ) -> Result<EventAdmissionAllocationResult>;

    /// Lists searchable group badge award history.
    async fn list_awarded_badges(
        &self,
        group_id: Uuid,
        filters: &AwardedBadgesFilters,
    ) -> Result<GroupAwardedBadges>;

    /// Lists reusable artwork in a group badge gallery.
    async fn list_badge_artwork(&self, group_id: Uuid) -> Result<Vec<BadgeArtwork>>;

    /// Lists searchable group badge definitions.
    async fn list_badges(&self, group_id: Uuid, filters: &BadgeFilters) -> Result<GroupBadges>;

    /// Lists reviewer-available CFS submission statuses.
    ///
    /// Cached for up to one day per process.
    async fn list_cfs_submission_statuses_for_review(&self) -> Result<Vec<CfsSubmissionStatus>>;

    /// Lists the groups of a community that can be invited to co-host events.
    async fn list_cohost_group_options(
        &self,
        community_id: Uuid,
        exclude_group_id: Uuid,
    ) -> Result<Vec<EventCohostGroup>>;

    /// Lists accepted, email-verified community admin user ids.
    async fn list_community_admin_ids(&self, community_id: Uuid) -> Result<Vec<Uuid>>;

    /// Lists approved CFS submissions for an event owned by the group.
    async fn list_event_approved_cfs_submissions(
        &self,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<Vec<ApprovedSubmissionSummary>>;

    /// Lists verified confirmed attendees user ids for an event, optionally
    /// restricted to checked-in attendees.
    async fn list_event_attendees_ids(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        checked_in_only: bool,
    ) -> Result<Vec<Uuid>>;

    /// Lists all event categories for a community.
    async fn list_event_categories(&self, community_id: Uuid) -> Result<Vec<EventCategory>>;

    /// Lists CFS submissions for an event owned by the group.
    async fn list_event_cfs_submissions(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        filters: &CfsSubmissionsFilters,
    ) -> Result<CfsSubmissionsOutput>;

    /// Lists the pending and approved co-hosts of an event owned by the group.
    async fn list_event_cohosts(
        &self,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<EventCohostsEditor>;

    /// Lists all available event kinds.
    ///
    /// Cached for up to one day per process.
    async fn list_event_kinds(&self) -> Result<Vec<EventKind>>;

    /// Lists non-completed event identifiers from the same event series.
    async fn list_event_series_cancelable_event_ids(
        &self,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<Vec<Uuid>>;

    /// Lists active event identifiers from the same event series.
    async fn list_event_series_event_ids(
        &self,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<Vec<Uuid>>;

    /// Lists publishable event identifiers from the same event series.
    async fn list_event_series_publishable_event_ids(
        &self,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<Vec<Uuid>>;

    /// Lists a page of the respondents of an identified event survey matching
    /// the search, oldest response first.
    ///
    /// The database rejects anonymous surveys with `OCG01`. Returns `None`
    /// when the survey does not belong to the group event.
    async fn list_event_survey_responses(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
        filters: &EventSurveyResponsesFilters,
    ) -> Result<Option<EventSurveyResponsesOutput>>;

    /// Lists a page of the answers to a free-text event survey question
    /// matching the search, oldest first, with the question they answer.
    ///
    /// Returns `None` when the survey does not belong to the group event or
    /// the question is not one of its free-text questions.
    async fn list_event_survey_text_answers(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
        question_id: Uuid,
        filters: &EventSurveyTextAnswersFilters,
    ) -> Result<Option<EventSurveyTextAnswersOutput>>;

    /// Lists the surveys of an event, oldest first.
    async fn list_event_surveys(
        &self,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<Vec<EventSurveySummary>>;

    /// Lists all verified waitlisted user ids for an event.
    async fn list_event_waitlist_ids(&self, group_id: Uuid, event_id: Uuid) -> Result<Vec<Uuid>>;

    /// Lists accepted, email-verified group admin user ids.
    async fn list_group_admin_ids(&self, group_id: Uuid) -> Result<Vec<Uuid>>;

    /// Lists the verified members and accepted, verified team members of a group,
    /// deduplicated and sorted.
    async fn list_group_audience_ids(&self, group_id: Uuid) -> Result<Vec<Uuid>>;

    /// Lists group dashboard audit log rows.
    async fn list_group_audit_logs(
        &self,
        group_id: Uuid,
        filters: &AuditLogFilters,
    ) -> Result<AuditLogsOutput>;

    /// Lists active published automatic-tax events that require sponsor readiness.
    async fn list_group_automatic_tax_readiness_event_ids(
        &self,
        community_id: Uuid,
        group_id: Uuid,
    ) -> Result<Vec<Uuid>>;

    /// Lists current and upcoming events available to the group's scanner.
    async fn list_group_check_in_events(&self, group_id: Uuid) -> Result<Vec<GroupCheckInEvent>>;

    /// Lists the events the group was invited to co-host.
    async fn list_group_cohosted_events(
        &self,
        group_id: Uuid,
        filters: &CohostedEventsFilters,
    ) -> Result<CohostedEventsOutput>;

    /// Lists all events for a group for management.
    async fn list_group_events(
        &self,
        group_id: Uuid,
        filters: &EventsListFilters,
    ) -> Result<GroupEvents>;

    /// Lists all group members.
    async fn list_group_members(
        &self,
        group_id: Uuid,
        filters: &GroupMembersFilters,
    ) -> Result<GroupMembersOutput>;

    /// Lists purchase refund workflows for a group.
    async fn list_group_refunds(
        &self,
        group_id: Uuid,
        filters: &RefundsFilters,
    ) -> Result<RefundsOutput>;

    /// Lists all available group roles.
    ///
    /// Cached for up to one day per process.
    async fn list_group_roles(&self) -> Result<Vec<GroupRoleSummary>>;

    /// Lists sponsors for a group.
    /// When `full_list` is true, ignores pagination filters.
    async fn list_group_sponsors(
        &self,
        group_id: Uuid,
        filters: &GroupSponsorsFilters,
        full_list: bool,
    ) -> Result<GroupSponsorsOutput>;

    /// Lists all group team members.
    async fn list_group_team_members(
        &self,
        group_id: Uuid,
        filters: &GroupTeamFilters,
    ) -> Result<GroupTeamOutput>;

    /// Lists supported payment currency codes.
    ///
    /// Cached for up to one day per process.
    async fn list_payment_currency_codes(&self) -> Result<Vec<String>>;

    /// Lists all available session kinds.
    ///
    /// Cached for up to one day per process.
    async fn list_session_kinds(&self) -> Result<Vec<SessionKind>>;

    /// Lists all groups where the user is a team member, grouped by community.
    async fn list_user_groups(&self, user_id: &Uuid) -> Result<Vec<UserGroupsByCommunity>>;

    /// Locks the owner group and the co-host groups in a stable order.
    async fn lock_event_cohost_groups(
        &self,
        group_id: Uuid,
        cohost_group_ids: &[Uuid],
    ) -> Result<()>;

    /// Locks active event cancellation targets for the current transaction.
    async fn lock_events_for_cancellation(&self, group_id: Uuid, event_ids: &[Uuid]) -> Result<()>;

    /// Locks a group and its event mutation targets for the current transaction.
    async fn lock_group_events(&self, group_id: Uuid, event_ids: &[Uuid]) -> Result<()>;

    /// Publishes an event (sets published=true and records publication metadata).
    async fn publish_event(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        payment_provider: Option<PaymentProvider>,
        payment_validation: Option<PaymentConfigurationValidation>,
    ) -> Result<()>;

    /// Publishes event series events atomically.
    async fn publish_event_series_events(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_ids: &[Uuid],
        payment_provider: Option<PaymentProvider>,
        payment_validation: Option<PaymentConfigurationValidation>,
    ) -> Result<()>;

    /// Rejects a pending co-hosting invitation for the co-host group.
    async fn reject_event_cohost(
        &self,
        actor_user_id: Uuid,
        cohost_group_id: Uuid,
        invitation_id: Uuid,
    ) -> Result<EventCohostResponse>;

    /// Rejects a pending event invitation request.
    async fn reject_event_invitation_request(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        user_id: Uuid,
    ) -> Result<()>;

    /// Resolves custom email recipient user ids for an event and recipient scope.
    /// Selected scopes are constrained to `requested_user_ids`.
    async fn resolve_event_custom_notification_recipient_ids(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        recipient_scope: &str,
        requested_user_ids: Option<Vec<Uuid>>,
    ) -> Result<Vec<Uuid>>;

    /// Requeues a failed automatic meeting sync for an event or session.
    async fn retry_event_meeting_sync(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        session_id: Option<Uuid>,
    ) -> Result<()>;

    /// Permanently revokes a group-issued badge.
    async fn revoke_group_user_badge(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        group_id: Uuid,
        user_badge_id: Uuid,
        reason: &str,
    ) -> Result<()>;

    /// Searches attendees for a group's event using filters.
    async fn search_event_attendees(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        filters: &AttendeesFilters,
    ) -> Result<AttendeesOutput>;

    /// Searches invitation requests for a group's event using filters.
    async fn search_event_invitation_requests(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        filters: &InvitationRequestsFilters,
    ) -> Result<InvitationRequestsOutput>;

    /// Searches waitlist entries for a group's event using filters.
    async fn search_event_waitlist(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        filters: &WaitlistFilters,
    ) -> Result<WaitlistOutput>;

    /// Synchronizes the co-hosts of an event with the organizer's selection.
    async fn sync_event_cohosts(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        cohost_group_ids: &[Uuid],
        expected_revision: i32,
    ) -> Result<EventCohostsSync>;

    /// Unpublishes an event (sets published=false and clears publication metadata).
    async fn unpublish_event(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<()>;

    /// Unpublishes event series events atomically.
    async fn unpublish_event_series_events(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_ids: &[Uuid],
    ) -> Result<()>;

    /// Updates a badge definition without changing issued snapshots.
    async fn update_badge(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        group_id: Uuid,
        badge_id: Uuid,
        badge: &BadgeInput,
    ) -> Result<()>;

    /// Updates a CFS submission for an event owned by the group.
    async fn update_cfs_submission(
        &self,
        reviewer_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        cfs_submission_id: Uuid,
        submission: &CfsSubmissionUpdate,
    ) -> Result<bool>;

    /// Updates an event and returns whether it entered the notifiable paid state.
    async fn update_event(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        event: &serde_json::Value,
        cfg_meeting_limits: &HashMap<MeetingProvider, MeetingProviderLimits>,
        payment_provider: Option<PaymentProvider>,
    ) -> Result<bool>;

    /// Updates the settings of an event survey.
    ///
    /// `expected_revision` is the revision the editor loaded; the database
    /// rejects the update when the survey changed since.
    async fn update_event_survey(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
        expected_revision: i64,
        survey: &EventSurveyInput,
    ) -> Result<()>;

    /// Updates an existing sponsor.
    async fn update_group_sponsor(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        group_sponsor_id: Uuid,
        sponsor: &SponsorInput,
    ) -> Result<()>;

    /// Updates the featured flag for an existing sponsor.
    async fn update_group_sponsor_featured(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        group_sponsor_id: Uuid,
        featured: bool,
    ) -> Result<()>;

    /// Updates a group team member role.
    async fn update_group_team_member_role(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        user_id: Uuid,
        role: &GroupRole,
    ) -> Result<()>;
}

#[async_trait]
impl<T> DBDashboardGroup for T
where
    T: PgExecutor + Send + Sync,
{
    /// [`DBDashboardGroup::accept_event_invitation_request`]
    #[instrument(skip(self), err)]
    async fn accept_event_invitation_request(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        user_id: Uuid,
        event_ticket_type_id: Option<Uuid>,
        payment_provider: Option<PaymentProvider>,
    ) -> Result<EventAdmissionAllocationResult> {
        let output: EventAdmissionAllocationOutput = self
            .fetch_json_one(
                "
                select accept_event_invitation_request(
                    $1::uuid,
                    $2::uuid,
                    $3::uuid,
                    $4::uuid,
                    $5::uuid,
                    $6::text
                )
                ",
                &[
                    &actor_user_id,
                    &group_id,
                    &event_id,
                    &user_id,
                    &event_ticket_type_id,
                    &payment_provider.map(|provider| provider.to_string()),
                ],
            )
            .await?;

        Ok(output.into())
    }

    /// [`DBDashboardGroup::add_badge`].
    #[instrument(skip(self, badge), err)]
    async fn add_badge(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        group_id: Uuid,
        badge: &BadgeInput,
    ) -> Result<()> {
        self.execute(
            "select add_badge($1::uuid, $2::uuid, $3::uuid, $4::jsonb)",
            &[&actor_user_id, &community_id, &group_id, &Json(badge)],
        )
        .await
    }

    /// [`DBDashboardGroup::add_badge_artwork`].
    #[instrument(skip(self), err)]
    async fn add_badge_artwork(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        group_id: Uuid,
        file_name: &str,
    ) -> Result<()> {
        self.execute(
            "select add_badge_artwork($1::uuid, $2::uuid, $3::uuid, $4::text)",
            &[&actor_user_id, &community_id, &group_id, &file_name],
        )
        .await
    }

    /// [`DBDashboardGroup::add_event`]
    #[instrument(skip(self, event, cfg_meeting_limits), err)]
    async fn add_event(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event: &serde_json::Value,
        cfg_meeting_limits: &HashMap<MeetingProvider, MeetingProviderLimits>,
        payment_provider: Option<PaymentProvider>,
    ) -> Result<Uuid> {
        self.fetch_scalar_one(
            "select add_event($1::uuid, $2::uuid, $3::jsonb, $4::jsonb, $5::text)::uuid",
            &[
                &actor_user_id,
                &group_id,
                &Json(event),
                &Json(cfg_meeting_limits),
                &payment_provider.map(|provider| provider.to_string()),
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::add_event_series`]
    #[instrument(skip(self, events, recurrence, cfg_meeting_limits), err)]
    async fn add_event_series(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        events: &[serde_json::Value],
        recurrence: &serde_json::Value,
        cfg_meeting_limits: &HashMap<MeetingProvider, MeetingProviderLimits>,
        payment_provider: Option<PaymentProvider>,
    ) -> Result<Vec<Uuid>> {
        self.fetch_scalar_one(
            "select add_event_series($1::uuid, $2::uuid, $3::jsonb, $4::jsonb, $5::jsonb, $6::text)::uuid[]",
            &[
                &actor_user_id,
                &group_id,
                &Json(events),
                &Json(recurrence),
                &Json(cfg_meeting_limits),
                &payment_provider.map(|provider| provider.to_string()),
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::add_event_survey`].
    #[instrument(skip(self, survey), err)]
    async fn add_event_survey(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        survey: &EventSurveyInput,
    ) -> Result<Uuid> {
        self.fetch_scalar_one(
            "select add_event_survey($1::uuid, $2::uuid, $3::uuid, $4::jsonb)::uuid",
            &[&actor_user_id, &group_id, &event_id, &Json(survey)],
        )
        .await
    }

    /// [`DBDashboardGroup::add_group_sponsor`]
    #[instrument(skip(self, sponsor), err)]
    async fn add_group_sponsor(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        sponsor: &SponsorInput,
    ) -> Result<Uuid> {
        self.fetch_scalar_one(
            "select add_group_sponsor($1::uuid, $2::uuid, $3::jsonb)::uuid",
            &[&actor_user_id, &group_id, &Json(sponsor)],
        )
        .await
    }

    /// [`DBDashboardGroup::add_group_team_member`]
    #[instrument(skip(self), err)]
    async fn add_group_team_member(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        user_id: Uuid,
        role: &GroupRole,
    ) -> Result<()> {
        self.execute(
            "select add_group_team_member($1::uuid, $2::uuid, $3::uuid, $4::text)",
            &[&actor_user_id, &group_id, &user_id, &role.to_string()],
        )
        .await
    }

    /// [`DBDashboardGroup::approve_event_cohost`].
    #[instrument(skip(self), err)]
    async fn approve_event_cohost(
        &self,
        actor_user_id: Uuid,
        cohost_group_id: Uuid,
        invitation_id: Uuid,
    ) -> Result<EventCohostResponse> {
        self.fetch_json_one(
            "select approve_event_cohost($1::uuid, $2::uuid, $3::uuid)",
            &[&actor_user_id, &cohost_group_id, &invitation_id],
        )
        .await
    }

    /// [`DBDashboardGroup::award_badge`].
    #[instrument(skip(self), err)]
    async fn award_badge(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        group_id: Uuid,
        input: &BadgeAwardInput,
    ) -> Result<AwardBadgeOutcome> {
        self.fetch_json_one(
            "select award_badge($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid[], $6::uuid)",
            &[
                &actor_user_id,
                &community_id,
                &group_id,
                &input.badge_id,
                &input.user_ids,
                &input.event_id,
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::cancel_event`]
    #[instrument(skip(self), err)]
    async fn cancel_event(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<()> {
        self.execute(
            "select cancel_event($1::uuid, $2::uuid, $3::uuid)",
            &[&actor_user_id, &group_id, &event_id],
        )
        .await
    }

    /// [`DBDashboardGroup::cancel_event_admission_offer`].
    #[instrument(skip(self), err)]
    async fn cancel_event_admission_offer(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        admission_offer_id: Uuid,
        payment_provider: Option<PaymentProvider>,
    ) -> Result<EventEnrollmentReconciliationOutcome> {
        self.fetch_json_one(
            "
            select cancel_event_admission_offer(
                $1::uuid,
                $2::uuid,
                $3::uuid,
                $4::text
            )
            ",
            &[
                &actor_user_id,
                &group_id,
                &admission_offer_id,
                &payment_provider.map(|provider| provider.to_string()),
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::cancel_event_attendee_attendance`].
    #[instrument(skip(self), err)]
    async fn cancel_event_attendee_attendance(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        user_id: Uuid,
        payment_provider: Option<PaymentProvider>,
    ) -> Result<EventAttendeeCancellationOutcome> {
        self.fetch_json_one(
            "select cancel_event_attendee_attendance($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text)",
            &[
                &actor_user_id,
                &group_id,
                &event_id,
                &user_id,
                &payment_provider.map(|provider| provider.to_string()),
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::cancel_event_cohost`].
    #[instrument(skip(self), err)]
    async fn cancel_event_cohost(
        &self,
        actor_user_id: Uuid,
        cohost_group_id: Uuid,
        invitation_id: Uuid,
    ) -> Result<EventCohostResponse> {
        self.fetch_json_one(
            "select cancel_event_cohost($1::uuid, $2::uuid, $3::uuid)",
            &[&actor_user_id, &cohost_group_id, &invitation_id],
        )
        .await
    }

    /// [`DBDashboardGroup::cancel_event_series_events`]
    #[instrument(skip(self), err)]
    async fn cancel_event_series_events(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_ids: &[Uuid],
    ) -> Result<()> {
        self.execute(
            "select cancel_event_series_events($1::uuid, $2::uuid, $3::uuid[])",
            &[&actor_user_id, &group_id, &event_ids],
        )
        .await
    }

    /// [`DBDashboardGroup::change_event_survey_status`].
    #[instrument(skip(self, status), fields(action = %status.action), err)]
    async fn change_event_survey_status(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
        status: &EventSurveyStatusForm,
    ) -> Result<()> {
        self.execute(
            "
            select change_event_survey_status(
                $1::uuid,
                $2::uuid,
                $3::uuid,
                $4::uuid,
                $5::bigint,
                $6::timestamptz,
                $7::text
            )
            ",
            &[
                &actor_user_id,
                &group_id,
                &event_id,
                &event_survey_id,
                &status.revision,
                &status.expected_effective_opens_at,
                &status.action.to_string(),
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::check_in_attendee_by_code`].
    #[instrument(skip(self, check_in_code), err)]
    async fn check_in_attendee_by_code(
        &self,
        actor_user_id: Uuid,
        check_in_code: Uuid,
        community_id: Uuid,
        event_id: Uuid,
        group_id: Uuid,
    ) -> Result<CheckInScanResult> {
        self.fetch_json_one(
            "select check_in_attendee_by_code($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid)",
            &[
                &actor_user_id,
                &check_in_code,
                &community_id,
                &event_id,
                &group_id,
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::check_in_event`].
    #[instrument(skip(self), err)]
    async fn check_in_event(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        event_id: Uuid,
        group_id: Uuid,
        user_id: Uuid,
    ) -> Result<bool> {
        self.fetch_scalar_one(
            "select check_in_event($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid)",
            &[
                &actor_user_id,
                &community_id,
                &event_id,
                &group_id,
                &user_id,
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::delete_badge`].
    #[instrument(skip(self), err)]
    async fn delete_badge(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        group_id: Uuid,
        badge_id: Uuid,
    ) -> Result<()> {
        self.execute(
            "select delete_badge($1::uuid, $2::uuid, $3::uuid, $4::uuid)",
            &[&actor_user_id, &community_id, &group_id, &badge_id],
        )
        .await
    }

    /// [`DBDashboardGroup::delete_badge_artwork`].
    #[instrument(skip(self), err)]
    async fn delete_badge_artwork(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        group_id: Uuid,
        badge_artwork_id: Uuid,
    ) -> Result<()> {
        self.execute(
            "select delete_badge_artwork($1::uuid, $2::uuid, $3::uuid, $4::uuid)",
            &[&actor_user_id, &community_id, &group_id, &badge_artwork_id],
        )
        .await
    }

    /// [`DBDashboardGroup::delete_event`]
    #[instrument(skip(self), err)]
    async fn delete_event(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<()> {
        self.execute(
            "select delete_event($1::uuid, $2::uuid, $3::uuid)",
            &[&actor_user_id, &group_id, &event_id],
        )
        .await
    }

    /// [`DBDashboardGroup::delete_event_series_events`]
    #[instrument(skip(self), err)]
    async fn delete_event_series_events(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_ids: &[Uuid],
    ) -> Result<()> {
        self.execute(
            "select delete_event_series_events($1::uuid, $2::uuid, $3::uuid[])",
            &[&actor_user_id, &group_id, &event_ids],
        )
        .await
    }

    /// [`DBDashboardGroup::delete_event_survey`].
    #[instrument(skip(self), err)]
    async fn delete_event_survey(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
    ) -> Result<()> {
        self.execute(
            "select delete_event_survey($1::uuid, $2::uuid, $3::uuid, $4::uuid)",
            &[&actor_user_id, &group_id, &event_id, &event_survey_id],
        )
        .await
    }

    /// [`DBDashboardGroup::delete_group_sponsor`]
    #[instrument(skip(self), err)]
    async fn delete_group_sponsor(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        group_sponsor_id: Uuid,
    ) -> Result<()> {
        self.execute(
            "select delete_group_sponsor($1::uuid, $2::uuid, $3::uuid)",
            &[&actor_user_id, &group_id, &group_sponsor_id],
        )
        .await
    }

    /// [`DBDashboardGroup::delete_group_team_member`]
    #[instrument(skip(self), err)]
    async fn delete_group_team_member(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        user_id: Uuid,
    ) -> Result<()> {
        self.execute(
            "select delete_group_team_member($1::uuid, $2::uuid, $3::uuid)",
            &[&actor_user_id, &group_id, &user_id],
        )
        .await
    }

    /// [`DBDashboardGroup::event_ticketing_configuration_changed`]
    #[instrument(skip(self, event), err)]
    async fn event_ticketing_configuration_changed(
        &self,
        community_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        event: &serde_json::Value,
    ) -> Result<bool> {
        self.fetch_scalar_one(
            "select event_ticketing_configuration_changed($1::uuid, $2::uuid, $3::uuid, $4::jsonb)::boolean",
            &[&community_id, &group_id, &event_id, &Json(event)],
        )
        .await
    }

    /// [`DBDashboardGroup::find_event_summary_dashboard`].
    #[instrument(skip(self), err)]
    async fn find_event_summary_dashboard(
        &self,
        community_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<Option<EventSummary>> {
        self.fetch_json_opt(
            "select get_event_summary_dashboard($1::uuid, $2::uuid, $3::uuid)",
            &[&community_id, &group_id, &event_id],
        )
        .await
    }

    /// [`DBDashboardGroup::get_cfs_submission_notification_data`]
    #[instrument(skip(self), err)]
    async fn get_cfs_submission_notification_data(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        cfs_submission_id: Uuid,
    ) -> Result<CfsSubmissionNotificationData> {
        self.fetch_json_one(
            "select get_cfs_submission_notification_data($1::uuid, $2::uuid, $3::uuid)",
            &[&group_id, &event_id, &cfs_submission_id],
        )
        .await
    }

    /// [`DBDashboardGroup::get_event_analytics`].
    #[instrument(skip(self), err)]
    async fn get_event_analytics(
        &self,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<Option<EventAnalytics>> {
        async fn fetch(
            db: &PgClient<'_>,
            group_id: Uuid,
            event_id: Uuid,
        ) -> Result<Option<EventAnalytics>> {
            db.fetch_json_opt(
                "select get_event_analytics($1::uuid, $2::uuid)",
                &[&group_id, &event_id],
            )
            .await
        }

        #[cached(
            max_size = 1_000,
            ttl_secs = 3600,
            key = "(Uuid, Uuid)",
            convert = "{ (group_id, event_id) }",
            sync_writes = "by_key"
        )]
        async fn inner(
            db: &PgClient<'_>,
            group_id: Uuid,
            event_id: Uuid,
        ) -> Result<Option<EventAnalytics>> {
            fetch(db, group_id, event_id).await
        }

        // Bypass process-wide caches outside root pooled handles
        if !self.use_cache() {
            let db = self.client().await?;
            return fetch(&db, group_id, event_id).await;
        }

        // Serve a fresh cached value without checking out a client
        if let Some(analytics) = cache_probe(&INNER, &(group_id, event_id)).await {
            return Ok(analytics);
        }

        // Check out the client before the cached fill takes its key lock
        let db = self.client().await?;
        inner(&db, group_id, event_id).await
    }

    /// [`DBDashboardGroup::get_event_cohost_notification_data`].
    #[instrument(skip(self, items), fields(entries = items.len()), err)]
    async fn get_event_cohost_notification_data(
        &self,
        items: &[EventCohostRef],
    ) -> Result<Vec<EventCohostNotificationData>> {
        self.fetch_json_one(
            "select get_event_cohost_notification_data($1::jsonb)",
            &[&Json(items)],
        )
        .await
    }

    /// [`DBDashboardGroup::get_event_survey`].
    #[instrument(skip(self), err)]
    async fn get_event_survey(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
    ) -> Result<Option<EventSurveyFull>> {
        self.fetch_json_opt(
            "select get_event_survey($1::uuid, $2::uuid, $3::uuid)",
            &[&group_id, &event_id, &event_survey_id],
        )
        .await
    }

    /// [`DBDashboardGroup::get_event_survey_export`].
    #[instrument(skip(self), err)]
    async fn get_event_survey_export(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
        max_rows: usize,
        max_bytes: usize,
    ) -> Result<Option<EventSurveyExport>> {
        self.fetch_json_opt(
            "select get_event_survey_export($1::uuid, $2::uuid, $3::uuid, $4::int, $5::bigint)",
            &[
                &group_id,
                &event_id,
                &event_survey_id,
                &i32::try_from(max_rows)?,
                &i64::try_from(max_bytes)?,
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::get_event_survey_response`].
    #[instrument(skip(self, filters), err)]
    async fn get_event_survey_response(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
        user_id: Uuid,
        filters: &EventSurveyResponseNavigationFilters,
    ) -> Result<Option<EventSurveyResponseFull>> {
        self.fetch_json_opt(
            "
            select get_event_survey_response(
                $1::uuid,
                $2::uuid,
                $3::uuid,
                $4::uuid,
                $5::jsonb
            )
            ",
            &[
                &group_id,
                &event_id,
                &event_survey_id,
                &user_id,
                &Json(filters),
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::get_event_survey_results`].
    #[instrument(skip(self), err)]
    async fn get_event_survey_results(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
    ) -> Result<Option<EventSurveyResults>> {
        self.fetch_json_opt(
            "select get_event_survey_results($1::uuid, $2::uuid, $3::uuid)",
            &[&group_id, &event_id, &event_survey_id],
        )
        .await
    }

    /// [`DBDashboardGroup::get_group_external_payments_context`].
    #[instrument(skip(self), err)]
    async fn get_group_external_payments_context(
        &self,
        community_id: Uuid,
        group_id: Uuid,
    ) -> Result<GroupExternalPaymentsContext> {
        self.fetch_json_one(
            "select get_group_external_payments_context($1::uuid, $2::uuid)",
            &[&community_id, &group_id],
        )
        .await
    }

    /// [`DBDashboardGroup::get_group_external_payments_eligibility`].
    #[instrument(skip(self), err)]
    async fn get_group_external_payments_eligibility(
        &self,
        community_id: Uuid,
        group_id: Uuid,
        country_code: Option<String>,
    ) -> Result<bool> {
        self.fetch_scalar_one(
            "select get_group_external_payments_eligibility($1::uuid, $2::uuid, $3::text)",
            &[&community_id, &group_id, &country_code],
        )
        .await
    }

    /// [`DBDashboardGroup::get_group_payment_recipient`].
    #[instrument(skip(self), err)]
    async fn get_group_payment_recipient(
        &self,
        community_id: Uuid,
        group_id: Uuid,
    ) -> Result<Option<GroupPaymentRecipient>> {
        self.fetch_json_opt(
            "
            select (
                select payment_recipient
                from \"group\"
                where community_id = $1::uuid
                and group_id = $2::uuid
            )
            ",
            &[&community_id, &group_id],
        )
        .await
    }

    /// [`DBDashboardGroup::get_group_sponsor`]
    #[instrument(skip(self), err)]
    async fn get_group_sponsor(
        &self,
        group_id: Uuid,
        group_sponsor_id: Uuid,
    ) -> Result<GroupSponsor> {
        self.fetch_json_one(
            "select get_group_sponsor($1::uuid, $2::uuid)",
            &[&group_sponsor_id, &group_id],
        )
        .await
    }

    /// [`DBDashboardGroup::get_group_stats`]
    #[instrument(skip(self), err)]
    async fn get_group_stats(
        &self,
        community_id: Uuid,
        group_id: Uuid,
        include_subgroups: bool,
    ) -> Result<GroupDashboardStats> {
        async fn fetch(
            db: &PgClient<'_>,
            community_id: Uuid,
            group_id: Uuid,
            include_subgroups: bool,
        ) -> Result<GroupDashboardStats> {
            db.fetch_json_one(
                "select get_group_stats($1::uuid, $2::uuid, $3::bool)",
                &[&community_id, &group_id, &include_subgroups],
            )
            .await
        }

        #[cached(
            max_size = 1_000,
            ttl_secs = 3600,
            key = "(Uuid, Uuid, bool)",
            convert = "{ (community_id, group_id, include_subgroups) }",
            sync_writes = "by_key"
        )]
        async fn inner(
            db: &PgClient<'_>,
            community_id: Uuid,
            group_id: Uuid,
            include_subgroups: bool,
        ) -> Result<GroupDashboardStats> {
            fetch(db, community_id, group_id, include_subgroups).await
        }

        // Bypass process-wide caches outside root pooled handles
        if !self.use_cache() {
            let db = self.client().await?;
            return fetch(&db, community_id, group_id, include_subgroups).await;
        }

        // Serve a fresh cached value without checking out a client
        if let Some(stats) = cache_probe(&INNER, &(community_id, group_id, include_subgroups)).await
        {
            return Ok(stats);
        }

        // Check out the client before the cached fill takes its key lock
        let db = self.client().await?;
        inner(&db, community_id, group_id, include_subgroups).await
    }

    /// [`DBDashboardGroup::get_group_utm_settings`]
    #[instrument(skip(self), err)]
    async fn get_group_utm_settings(
        &self,
        community_id: Uuid,
        group_id: Uuid,
    ) -> Result<GroupUtmSettings> {
        self.fetch_json_one(
            "select get_group_utm_settings($1::uuid, $2::uuid)",
            &[&community_id, &group_id],
        )
        .await
    }

    /// [`DBDashboardGroup::group_has_event`]
    #[instrument(skip(self), err)]
    async fn group_has_event(&self, group_id: Uuid, event_id: Uuid) -> Result<bool> {
        self.fetch_scalar_one(
            "select group_has_event($1::uuid, $2::uuid)",
            &[&group_id, &event_id],
        )
        .await
    }

    /// [`DBDashboardGroup::invite_event_attendee`]
    #[instrument(skip(self, invitation), err)]
    async fn invite_event_attendee(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        invitation: &EventAttendeeInvitationInput,
        payment_provider: Option<PaymentProvider>,
    ) -> Result<EventAdmissionAllocationResult> {
        let output: EventAdmissionAllocationOutput = self
            .fetch_json_one(
                "
                select invite_event_attendee(
                    $1::uuid,
                    $2::uuid,
                    $3::uuid,
                    $4::uuid,
                    $5::text,
                    $6::uuid,
                    $7::text
                )
                ",
                &[
                    &actor_user_id,
                    &group_id,
                    &event_id,
                    &invitation.user_id,
                    &invitation.email,
                    &invitation.event_ticket_type_id,
                    &payment_provider.map(|provider| provider.to_string()),
                ],
            )
            .await?;

        Ok(output.into())
    }

    /// [`DBDashboardGroup::list_awarded_badges`].
    #[instrument(skip(self, filters), err)]
    async fn list_awarded_badges(
        &self,
        group_id: Uuid,
        filters: &AwardedBadgesFilters,
    ) -> Result<GroupAwardedBadges> {
        self.fetch_json_one(
            "select list_awarded_badges($1::uuid, $2::jsonb)",
            &[&group_id, &Json(filters)],
        )
        .await
    }

    /// [`DBDashboardGroup::list_badge_artwork`].
    #[instrument(skip(self), err)]
    async fn list_badge_artwork(&self, group_id: Uuid) -> Result<Vec<BadgeArtwork>> {
        self.fetch_json_one("select list_badge_artwork($1::uuid)", &[&group_id])
            .await
    }

    /// [`DBDashboardGroup::list_badges`].
    #[instrument(skip(self, filters), err)]
    async fn list_badges(&self, group_id: Uuid, filters: &BadgeFilters) -> Result<GroupBadges> {
        self.fetch_json_one(
            "select list_badges($1::uuid, $2::jsonb)",
            &[&group_id, &Json(filters)],
        )
        .await
    }

    /// [`DBDashboardGroup::list_cfs_submission_statuses_for_review`].
    #[instrument(skip(self), err)]
    async fn list_cfs_submission_statuses_for_review(&self) -> Result<Vec<CfsSubmissionStatus>> {
        async fn fetch(db: &PgClient<'_>) -> Result<Vec<CfsSubmissionStatus>> {
            db.fetch_json_one("select list_cfs_submission_statuses_for_review()", &[])
                .await
        }

        #[cached(
            ttl_secs = 86400,
            key = "String",
            convert = r#"{ String::from("cfs_submission_statuses_for_review") }"#,
            sync_writes = "by_key"
        )]
        async fn inner(db: &PgClient<'_>) -> Result<Vec<CfsSubmissionStatus>> {
            fetch(db).await
        }

        // Bypass process-wide caches outside root pooled handles
        if !self.use_cache() {
            let db = self.client().await?;
            return fetch(&db).await;
        }

        // Serve a fresh cached value without checking out a client
        if let Some(statuses) = cache_probe(&INNER, "cfs_submission_statuses_for_review").await {
            return Ok(statuses);
        }

        // Check out the client before the cached fill takes its key lock
        let db = self.client().await?;
        inner(&db).await
    }

    /// [`DBDashboardGroup::list_cohost_group_options`].
    #[instrument(skip(self), err)]
    async fn list_cohost_group_options(
        &self,
        community_id: Uuid,
        exclude_group_id: Uuid,
    ) -> Result<Vec<EventCohostGroup>> {
        self.fetch_json_one(
            "select list_cohost_group_options($1::uuid, $2::uuid)",
            &[&community_id, &exclude_group_id],
        )
        .await
    }

    /// [`DBDashboardGroup::list_community_admin_ids`].
    #[instrument(skip(self), err)]
    async fn list_community_admin_ids(&self, community_id: Uuid) -> Result<Vec<Uuid>> {
        self.fetch_scalar_one(
            "select list_community_admin_ids($1::uuid)",
            &[&community_id],
        )
        .await
    }

    /// [`DBDashboardGroup::list_event_approved_cfs_submissions`]
    #[instrument(skip(self), err)]
    async fn list_event_approved_cfs_submissions(
        &self,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<Vec<ApprovedSubmissionSummary>> {
        self.fetch_json_one(
            "select list_event_approved_cfs_submissions($1::uuid, $2::uuid)",
            &[&group_id, &event_id],
        )
        .await
    }

    /// [`DBDashboardGroup::list_event_attendees_ids`]
    #[instrument(skip(self), err)]
    async fn list_event_attendees_ids(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        checked_in_only: bool,
    ) -> Result<Vec<Uuid>> {
        self.fetch_scalar_one(
            "select list_event_attendees_ids($1::uuid, $2::uuid, $3::boolean)",
            &[&group_id, &event_id, &checked_in_only],
        )
        .await
    }

    /// [`DBDashboardGroup::list_event_categories`]
    #[instrument(skip(self), err)]
    async fn list_event_categories(&self, community_id: Uuid) -> Result<Vec<EventCategory>> {
        self.fetch_json_one("select list_event_categories($1::uuid)", &[&community_id])
            .await
    }

    /// [`DBDashboardGroup::list_event_cfs_submissions`]
    #[instrument(skip(self, filters), err)]
    async fn list_event_cfs_submissions(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        filters: &CfsSubmissionsFilters,
    ) -> Result<CfsSubmissionsOutput> {
        self.fetch_json_one(
            "select list_event_cfs_submissions($1::uuid, $2::uuid, $3::jsonb)",
            &[&group_id, &event_id, &Json(filters)],
        )
        .await
    }

    /// [`DBDashboardGroup::list_event_cohosts`].
    #[instrument(skip(self), err)]
    async fn list_event_cohosts(
        &self,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<EventCohostsEditor> {
        self.fetch_json_one(
            "select list_event_cohosts($1::uuid, $2::uuid)",
            &[&group_id, &event_id],
        )
        .await
    }

    /// [`DBDashboardGroup::list_event_kinds`]
    #[instrument(skip(self), err)]
    async fn list_event_kinds(&self) -> Result<Vec<EventKind>> {
        async fn fetch(db: &PgClient<'_>) -> Result<Vec<EventKind>> {
            db.fetch_json_one("select list_event_kinds()", &[]).await
        }

        #[cached(
            ttl_secs = 86400,
            key = "String",
            convert = r#"{ String::from("event_kinds") }"#,
            sync_writes = "by_key"
        )]
        async fn inner(db: &PgClient<'_>) -> Result<Vec<EventKind>> {
            fetch(db).await
        }

        // Bypass process-wide caches outside root pooled handles
        if !self.use_cache() {
            let db = self.client().await?;
            return fetch(&db).await;
        }

        // Serve a fresh cached value without checking out a client
        if let Some(kinds) = cache_probe(&INNER, "event_kinds").await {
            return Ok(kinds);
        }

        // Check out the client before the cached fill takes its key lock
        let db = self.client().await?;
        inner(&db).await
    }

    /// [`DBDashboardGroup::list_event_series_cancelable_event_ids`].
    #[instrument(skip(self), err)]
    async fn list_event_series_cancelable_event_ids(
        &self,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<Vec<Uuid>> {
        self.fetch_scalar_one(
            "select list_event_series_cancelable_event_ids($1::uuid, $2::uuid)",
            &[&group_id, &event_id],
        )
        .await
    }

    /// [`DBDashboardGroup::list_event_series_event_ids`]
    #[instrument(skip(self), err)]
    async fn list_event_series_event_ids(
        &self,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<Vec<Uuid>> {
        self.fetch_scalar_one(
            "select list_event_series_event_ids($1::uuid, $2::uuid)",
            &[&group_id, &event_id],
        )
        .await
    }

    /// [`DBDashboardGroup::list_event_series_publishable_event_ids`]
    #[instrument(skip(self), err)]
    async fn list_event_series_publishable_event_ids(
        &self,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<Vec<Uuid>> {
        self.fetch_scalar_one(
            "select list_event_series_publishable_event_ids($1::uuid, $2::uuid)",
            &[&group_id, &event_id],
        )
        .await
    }

    /// [`DBDashboardGroup::list_event_survey_responses`].
    #[instrument(skip(self, filters), err)]
    async fn list_event_survey_responses(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
        filters: &EventSurveyResponsesFilters,
    ) -> Result<Option<EventSurveyResponsesOutput>> {
        self.fetch_json_opt(
            "select list_event_survey_responses($1::uuid, $2::uuid, $3::uuid, $4::jsonb)",
            &[&group_id, &event_id, &event_survey_id, &Json(filters)],
        )
        .await
    }

    /// [`DBDashboardGroup::list_event_survey_text_answers`].
    #[instrument(skip(self, filters), err)]
    async fn list_event_survey_text_answers(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
        question_id: Uuid,
        filters: &EventSurveyTextAnswersFilters,
    ) -> Result<Option<EventSurveyTextAnswersOutput>> {
        self.fetch_json_opt(
            "
            select list_event_survey_text_answers(
                $1::uuid,
                $2::uuid,
                $3::uuid,
                $4::uuid,
                $5::jsonb
            )
            ",
            &[
                &group_id,
                &event_id,
                &event_survey_id,
                &question_id,
                &Json(filters),
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::list_event_surveys`].
    #[instrument(skip(self), err)]
    async fn list_event_surveys(
        &self,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<Vec<EventSurveySummary>> {
        self.fetch_json_one(
            "select list_event_surveys($1::uuid, $2::uuid)",
            &[&group_id, &event_id],
        )
        .await
    }

    /// [`DBDashboardGroup::list_event_waitlist_ids`]
    #[instrument(skip(self), err)]
    async fn list_event_waitlist_ids(&self, group_id: Uuid, event_id: Uuid) -> Result<Vec<Uuid>> {
        self.fetch_scalar_one(
            "select list_event_waitlist_ids($1::uuid, $2::uuid)",
            &[&group_id, &event_id],
        )
        .await
    }

    /// [`DBDashboardGroup::list_group_admin_ids`].
    #[instrument(skip(self), err)]
    async fn list_group_admin_ids(&self, group_id: Uuid) -> Result<Vec<Uuid>> {
        self.fetch_scalar_one("select list_group_admin_ids($1::uuid)", &[&group_id])
            .await
    }

    /// [`DBDashboardGroup::list_group_audience_ids`].
    #[instrument(skip(self), err)]
    async fn list_group_audience_ids(&self, group_id: Uuid) -> Result<Vec<Uuid>> {
        self.fetch_scalar_one("select list_group_audience_ids($1::uuid)", &[&group_id])
            .await
    }

    /// [`DBDashboardGroup::list_group_audit_logs`]
    #[instrument(skip(self, filters), err)]
    async fn list_group_audit_logs(
        &self,
        group_id: Uuid,
        filters: &AuditLogFilters,
    ) -> Result<AuditLogsOutput> {
        self.fetch_json_one(
            "select list_group_audit_logs($1::uuid, $2::jsonb)",
            &[&group_id, &Json(filters)],
        )
        .await
    }

    /// [`DBDashboardGroup::list_group_automatic_tax_readiness_event_ids`]
    #[instrument(skip(self), err)]
    async fn list_group_automatic_tax_readiness_event_ids(
        &self,
        community_id: Uuid,
        group_id: Uuid,
    ) -> Result<Vec<Uuid>> {
        self.fetch_scalar_one(
            "select list_group_automatic_tax_readiness_event_ids($1::uuid, $2::uuid)",
            &[&community_id, &group_id],
        )
        .await
    }

    /// [`DBDashboardGroup::list_group_check_in_events`].
    #[instrument(skip(self), err)]
    async fn list_group_check_in_events(&self, group_id: Uuid) -> Result<Vec<GroupCheckInEvent>> {
        self.fetch_json_one("select list_group_check_in_events($1::uuid)", &[&group_id])
            .await
    }

    /// [`DBDashboardGroup::list_group_cohosted_events`].
    #[instrument(skip(self, filters), err)]
    async fn list_group_cohosted_events(
        &self,
        group_id: Uuid,
        filters: &CohostedEventsFilters,
    ) -> Result<CohostedEventsOutput> {
        self.fetch_json_one(
            "select list_group_cohosted_events($1::uuid, $2::jsonb)",
            &[&group_id, &Json(filters)],
        )
        .await
    }

    /// [`DBDashboardGroup::list_group_events`]
    #[instrument(skip(self), err)]
    async fn list_group_events(
        &self,
        group_id: Uuid,
        filters: &EventsListFilters,
    ) -> Result<GroupEvents> {
        self.fetch_json_one(
            "select list_group_events($1::uuid, $2::jsonb)",
            &[&group_id, &Json(filters)],
        )
        .await
    }

    /// [`DBDashboardGroup::list_group_members`]
    #[instrument(skip(self), err)]
    async fn list_group_members(
        &self,
        group_id: Uuid,
        filters: &GroupMembersFilters,
    ) -> Result<GroupMembersOutput> {
        self.fetch_json_one(
            "select list_group_members($1::uuid, $2::jsonb)",
            &[&group_id, &Json(filters)],
        )
        .await
    }

    /// [`DBDashboardGroup::list_group_refunds`].
    #[instrument(skip(self, filters), err)]
    async fn list_group_refunds(
        &self,
        group_id: Uuid,
        filters: &RefundsFilters,
    ) -> Result<RefundsOutput> {
        self.fetch_json_one(
            "select list_group_refunds($1::uuid, $2::jsonb)",
            &[&group_id, &Json(filters)],
        )
        .await
    }

    /// [`DBDashboardGroup::list_group_roles`]
    #[instrument(skip(self), err)]
    async fn list_group_roles(&self) -> Result<Vec<GroupRoleSummary>> {
        async fn fetch(db: &PgClient<'_>) -> Result<Vec<GroupRoleSummary>> {
            db.fetch_json_one("select list_group_roles()", &[]).await
        }

        #[cached(
            ttl_secs = 86400,
            key = "String",
            convert = r#"{ String::from("group_roles") }"#,
            sync_writes = "by_key"
        )]
        async fn inner(db: &PgClient<'_>) -> Result<Vec<GroupRoleSummary>> {
            fetch(db).await
        }

        // Bypass process-wide caches outside root pooled handles
        if !self.use_cache() {
            let db = self.client().await?;
            return fetch(&db).await;
        }

        // Serve a fresh cached value without checking out a client
        if let Some(roles) = cache_probe(&INNER, "group_roles").await {
            return Ok(roles);
        }

        // Check out the client before the cached fill takes its key lock
        let db = self.client().await?;
        inner(&db).await
    }

    /// [`DBDashboardGroup::list_group_sponsors`]
    #[instrument(skip(self), err)]
    async fn list_group_sponsors(
        &self,
        group_id: Uuid,
        filters: &GroupSponsorsFilters,
        full_list: bool,
    ) -> Result<GroupSponsorsOutput> {
        self.fetch_json_one(
            "select list_group_sponsors($1::uuid, $2::jsonb, $3::bool)",
            &[&group_id, &Json(filters), &full_list],
        )
        .await
    }

    /// [`DBDashboardGroup::list_group_team_members`]
    #[instrument(skip(self), err)]
    async fn list_group_team_members(
        &self,
        group_id: Uuid,
        filters: &GroupTeamFilters,
    ) -> Result<GroupTeamOutput> {
        self.fetch_json_one(
            "select list_group_team_members($1::uuid, $2::jsonb)",
            &[&group_id, &Json(filters)],
        )
        .await
    }

    /// [`DBDashboardGroup::list_payment_currency_codes`]
    #[instrument(skip(self), err)]
    async fn list_payment_currency_codes(&self) -> Result<Vec<String>> {
        async fn fetch(db: &PgClient<'_>) -> Result<Vec<String>> {
            let row = db.query_one("select list_payment_currency_codes()", &[]).await?;
            let currency_codes = row.try_get::<_, Vec<String>>(0)?;

            Ok(currency_codes)
        }

        #[cached(
            ttl_secs = 86400,
            key = "String",
            convert = r#"{ String::from("payment_currency_codes") }"#,
            sync_writes = "by_key"
        )]
        async fn inner(db: &PgClient<'_>) -> Result<Vec<String>> {
            fetch(db).await
        }

        // Bypass process-wide caches outside root pooled handles
        if !self.use_cache() {
            let db = self.client().await?;
            return fetch(&db).await;
        }

        // Serve a fresh cached value without checking out a client
        if let Some(currency_codes) = cache_probe(&INNER, "payment_currency_codes").await {
            return Ok(currency_codes);
        }

        // Check out the client before the cached fill takes its key lock
        let db = self.client().await?;
        inner(&db).await
    }

    /// [`DBDashboardGroup::list_session_kinds`]
    #[instrument(skip(self), err)]
    async fn list_session_kinds(&self) -> Result<Vec<SessionKind>> {
        async fn fetch(db: &PgClient<'_>) -> Result<Vec<SessionKind>> {
            db.fetch_json_one("select list_session_kinds()", &[]).await
        }

        #[cached(
            ttl_secs = 86400,
            key = "String",
            convert = r#"{ String::from("session_kinds") }"#,
            sync_writes = "by_key"
        )]
        async fn inner(db: &PgClient<'_>) -> Result<Vec<SessionKind>> {
            fetch(db).await
        }

        // Bypass process-wide caches outside root pooled handles
        if !self.use_cache() {
            let db = self.client().await?;
            return fetch(&db).await;
        }

        // Serve a fresh cached value without checking out a client
        if let Some(kinds) = cache_probe(&INNER, "session_kinds").await {
            return Ok(kinds);
        }

        // Check out the client before the cached fill takes its key lock
        let db = self.client().await?;
        inner(&db).await
    }

    /// [`DBDashboardGroup::list_user_groups`]
    #[instrument(skip(self), err)]
    async fn list_user_groups(&self, user_id: &Uuid) -> Result<Vec<UserGroupsByCommunity>> {
        self.fetch_json_one("select list_user_groups($1::uuid)", &[&user_id])
            .await
    }

    /// [`DBDashboardGroup::lock_event_cohost_groups`].
    #[instrument(skip(self, cohost_group_ids), fields(entries = cohost_group_ids.len()), err)]
    async fn lock_event_cohost_groups(
        &self,
        group_id: Uuid,
        cohost_group_ids: &[Uuid],
    ) -> Result<()> {
        self.execute(
            "select lock_event_cohost_groups($1::uuid, $2::uuid[])",
            &[&group_id, &cohost_group_ids],
        )
        .await
    }

    /// [`DBDashboardGroup::lock_events_for_cancellation`].
    #[instrument(skip(self), err)]
    async fn lock_events_for_cancellation(&self, group_id: Uuid, event_ids: &[Uuid]) -> Result<()> {
        self.execute(
            "select lock_events_for_cancellation($1::uuid, $2::uuid[])",
            &[&group_id, &event_ids],
        )
        .await
    }

    /// [`DBDashboardGroup::lock_group_events`].
    #[instrument(skip(self, event_ids), err)]
    async fn lock_group_events(&self, group_id: Uuid, event_ids: &[Uuid]) -> Result<()> {
        self.execute(
            "select lock_group_events($1::uuid, $2::uuid[])",
            &[&group_id, &event_ids],
        )
        .await
    }

    /// [`DBDashboardGroup::publish_event`]
    #[instrument(skip(self), err)]
    async fn publish_event(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        payment_provider: Option<PaymentProvider>,
        payment_validation: Option<PaymentConfigurationValidation>,
    ) -> Result<()> {
        self.execute(
            "select publish_event($1::uuid, $2::uuid, $3::uuid, $4::text, $5::jsonb)",
            &[
                &actor_user_id,
                &group_id,
                &event_id,
                &payment_provider.map(|provider| provider.to_string()),
                &payment_validation.as_ref().map(Json),
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::publish_event_series_events`]
    #[instrument(skip(self, event_ids), err)]
    async fn publish_event_series_events(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_ids: &[Uuid],
        payment_provider: Option<PaymentProvider>,
        payment_validation: Option<PaymentConfigurationValidation>,
    ) -> Result<()> {
        self.execute(
            "select publish_event_series_events($1::uuid, $2::uuid, $3::uuid[], $4::text, $5::jsonb)",
            &[
                &actor_user_id,
                &group_id,
                &event_ids,
                &payment_provider.map(|provider| provider.to_string()),
                &payment_validation.as_ref().map(Json),
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::reject_event_cohost`].
    #[instrument(skip(self), err)]
    async fn reject_event_cohost(
        &self,
        actor_user_id: Uuid,
        cohost_group_id: Uuid,
        invitation_id: Uuid,
    ) -> Result<EventCohostResponse> {
        self.fetch_json_one(
            "select reject_event_cohost($1::uuid, $2::uuid, $3::uuid)",
            &[&actor_user_id, &cohost_group_id, &invitation_id],
        )
        .await
    }

    /// [`DBDashboardGroup::reject_event_invitation_request`]
    #[instrument(skip(self), err)]
    async fn reject_event_invitation_request(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        user_id: Uuid,
    ) -> Result<()> {
        self.execute(
            "select reject_event_invitation_request($1::uuid, $2::uuid, $3::uuid, $4::uuid)",
            &[&actor_user_id, &group_id, &event_id, &user_id],
        )
        .await
    }

    /// [`DBDashboardGroup::resolve_event_custom_notification_recipient_ids`]
    #[instrument(skip(self, requested_user_ids), err)]
    async fn resolve_event_custom_notification_recipient_ids(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        recipient_scope: &str,
        requested_user_ids: Option<Vec<Uuid>>,
    ) -> Result<Vec<Uuid>> {
        self.fetch_scalar_one(
            "select resolve_event_custom_notification_recipient_ids($1::uuid, $2::uuid, $3::text, $4::uuid[])",
            &[&group_id, &event_id, &recipient_scope, &requested_user_ids],
        )
        .await
    }

    /// [`DBDashboardGroup::retry_event_meeting_sync`].
    #[instrument(skip(self), err)]
    async fn retry_event_meeting_sync(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        session_id: Option<Uuid>,
    ) -> Result<()> {
        self.execute(
            "select retry_event_meeting_sync($1::uuid, $2::uuid, $3::uuid)",
            &[&group_id, &event_id, &session_id],
        )
        .await
    }

    /// [`DBDashboardGroup::revoke_group_user_badge`].
    #[instrument(skip(self, reason), err)]
    async fn revoke_group_user_badge(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        group_id: Uuid,
        user_badge_id: Uuid,
        reason: &str,
    ) -> Result<()> {
        self.execute(
            "select revoke_group_user_badge($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text)",
            &[
                &actor_user_id,
                &community_id,
                &group_id,
                &user_badge_id,
                &reason,
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::search_event_attendees`]
    #[instrument(skip(self, filters), err)]
    async fn search_event_attendees(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        filters: &AttendeesFilters,
    ) -> Result<AttendeesOutput> {
        self.fetch_json_one(
            "select search_event_attendees($1::uuid, $2::uuid, $3::jsonb)",
            &[&group_id, &event_id, &Json(filters)],
        )
        .await
    }

    /// [`DBDashboardGroup::search_event_invitation_requests`]
    #[instrument(skip(self, filters), err)]
    async fn search_event_invitation_requests(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        filters: &InvitationRequestsFilters,
    ) -> Result<InvitationRequestsOutput> {
        self.fetch_json_one(
            "select search_event_invitation_requests($1::uuid, $2::uuid, $3::jsonb)",
            &[&group_id, &event_id, &Json(filters)],
        )
        .await
    }

    /// [`DBDashboardGroup::search_event_waitlist`]
    #[instrument(skip(self, filters), err)]
    async fn search_event_waitlist(
        &self,
        group_id: Uuid,
        event_id: Uuid,
        filters: &WaitlistFilters,
    ) -> Result<WaitlistOutput> {
        self.fetch_json_one(
            "select search_event_waitlist($1::uuid, $2::uuid, $3::jsonb)",
            &[&group_id, &event_id, &Json(filters)],
        )
        .await
    }

    /// [`DBDashboardGroup::sync_event_cohosts`].
    #[instrument(skip(self, cohost_group_ids), fields(entries = cohost_group_ids.len()), err)]
    async fn sync_event_cohosts(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        cohost_group_ids: &[Uuid],
        expected_revision: i32,
    ) -> Result<EventCohostsSync> {
        self.fetch_json_one(
            "select sync_event_cohosts($1::uuid, $2::uuid, $3::uuid, $4::uuid[], $5::int)",
            &[
                &actor_user_id,
                &group_id,
                &event_id,
                &cohost_group_ids,
                &expected_revision,
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::unpublish_event`]
    #[instrument(skip(self), err)]
    async fn unpublish_event(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
    ) -> Result<()> {
        self.execute(
            "select unpublish_event($1::uuid, $2::uuid, $3::uuid)",
            &[&actor_user_id, &group_id, &event_id],
        )
        .await
    }

    /// [`DBDashboardGroup::unpublish_event_series_events`]
    #[instrument(skip(self, event_ids), err)]
    async fn unpublish_event_series_events(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_ids: &[Uuid],
    ) -> Result<()> {
        self.execute(
            "select unpublish_event_series_events($1::uuid, $2::uuid, $3::uuid[])",
            &[&actor_user_id, &group_id, &event_ids],
        )
        .await
    }

    /// [`DBDashboardGroup::update_badge`].
    #[instrument(skip(self, badge), err)]
    async fn update_badge(
        &self,
        actor_user_id: Uuid,
        community_id: Uuid,
        group_id: Uuid,
        badge_id: Uuid,
        badge: &BadgeInput,
    ) -> Result<()> {
        self.execute(
            "select update_badge($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::jsonb)",
            &[
                &actor_user_id,
                &community_id,
                &group_id,
                &badge_id,
                &Json(badge),
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::update_cfs_submission`].
    #[instrument(skip(self, submission), err)]
    async fn update_cfs_submission(
        &self,
        reviewer_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        cfs_submission_id: Uuid,
        submission: &CfsSubmissionUpdate,
    ) -> Result<bool> {
        self.fetch_scalar_one(
            "select update_cfs_submission($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::jsonb)::bool",
            &[
                &reviewer_id,
                &group_id,
                &event_id,
                &cfs_submission_id,
                &Json(submission),
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::update_event`]
    #[instrument(skip(self, event, cfg_meeting_limits), err)]
    async fn update_event(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        event: &serde_json::Value,
        cfg_meeting_limits: &HashMap<MeetingProvider, MeetingProviderLimits>,
        payment_provider: Option<PaymentProvider>,
    ) -> Result<bool> {
        self.fetch_scalar_one(
            "select update_event($1::uuid, $2::uuid, $3::uuid, $4::jsonb, $5::jsonb, $6::text)::boolean",
            &[
                &actor_user_id,
                &group_id,
                &event_id,
                &Json(event),
                &Json(cfg_meeting_limits),
                &payment_provider.map(|provider| provider.to_string()),
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::update_event_survey`].
    #[instrument(skip(self, survey), err)]
    async fn update_event_survey(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        event_id: Uuid,
        event_survey_id: Uuid,
        expected_revision: i64,
        survey: &EventSurveyInput,
    ) -> Result<()> {
        self.execute(
            "
            select update_event_survey(
                $1::uuid,
                $2::uuid,
                $3::uuid,
                $4::uuid,
                $5::bigint,
                $6::jsonb
            )
            ",
            &[
                &actor_user_id,
                &group_id,
                &event_id,
                &event_survey_id,
                &expected_revision,
                &Json(survey),
            ],
        )
        .await
    }

    /// [`DBDashboardGroup::update_group_sponsor`]
    #[instrument(skip(self, sponsor), err)]
    async fn update_group_sponsor(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        group_sponsor_id: Uuid,
        sponsor: &SponsorInput,
    ) -> Result<()> {
        self.execute(
            "select update_group_sponsor($1::uuid, $2::uuid, $3::uuid, $4::jsonb)",
            &[&actor_user_id, &group_id, &group_sponsor_id, &Json(sponsor)],
        )
        .await
    }

    /// [`DBDashboardGroup::update_group_sponsor_featured`]
    #[instrument(skip(self), err)]
    async fn update_group_sponsor_featured(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        group_sponsor_id: Uuid,
        featured: bool,
    ) -> Result<()> {
        self.execute(
            "select update_group_sponsor_featured($1::uuid, $2::uuid, $3::uuid, $4::bool)",
            &[&actor_user_id, &group_id, &group_sponsor_id, &featured],
        )
        .await
    }

    /// [`DBDashboardGroup::update_group_team_member_role`]
    #[instrument(skip(self), err)]
    async fn update_group_team_member_role(
        &self,
        actor_user_id: Uuid,
        group_id: Uuid,
        user_id: Uuid,
        role: &GroupRole,
    ) -> Result<()> {
        self.execute(
            "select update_group_team_member_role($1::uuid, $2::uuid, $3::uuid, $4::text)",
            &[&actor_user_id, &group_id, &user_id, &role.to_string()],
        )
        .await
    }
}

/// Successful organizer-controlled event allocation.
#[derive(Debug, Clone, Eq, PartialEq, Deserialize)]
pub(crate) struct EventAdmissionAllocation {
    /// Allocation result kind.
    pub outcome: EventAdmissionAllocationOutcome,
}

/// Conflict returned while allocating organizer-controlled event capacity.
#[derive(Debug, Clone, Copy, Eq, PartialEq, Deserialize, Serialize, strum::Display)]
#[serde(rename_all = "kebab-case")]
#[strum(serialize_all = "kebab-case")]
pub(crate) enum EventAdmissionAllocationConflict {
    /// Queue reconciliation consumed the final available seat.
    QueueHasPriority,
    /// The selected ticket tier has no available capacity.
    TicketTypeSoldOut,
}

/// Successful organizer-controlled event allocation kind.
#[derive(Debug, Clone, Copy, Eq, PartialEq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum EventAdmissionAllocationOutcome {
    /// A new organizer-controlled offer was created.
    OfferCreated,
    /// Queue reconciliation created the user's waitlist offer.
    QueueOffer,
}

/// Database output returned after allocating organizer-controlled event capacity.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum EventAdmissionAllocationOutput {
    /// Allocation could not proceed without violating capacity priority.
    Conflict {
        /// Conflict kind.
        conflict: EventAdmissionAllocationConflict,
    },
    /// Allocation succeeded.
    Success(EventAdmissionAllocation),
}

/// Result of allocating organizer-controlled event capacity.
#[derive(Debug, Clone, Eq, PartialEq)]
pub(crate) enum EventAdmissionAllocationResult {
    /// Allocation could not proceed without violating capacity priority.
    Conflict(EventAdmissionAllocationConflict),
    /// Allocation succeeded.
    Success(EventAdmissionAllocation),
}

impl From<EventAdmissionAllocationOutput> for EventAdmissionAllocationResult {
    /// Converts database allocation output into the caller-facing result.
    fn from(output: EventAdmissionAllocationOutput) -> Self {
        match output {
            EventAdmissionAllocationOutput::Conflict { conflict } => Self::Conflict(conflict),
            EventAdmissionAllocationOutput::Success(allocation) => Self::Success(allocation),
        }
    }
}

/// Result of an organizer canceling confirmed attendee attendance.
#[derive(Debug, Clone, Eq, PartialEq, Deserialize)]
pub(crate) struct EventAttendeeCancellationOutcome {
    /// Whether attendance was canceled or a paid refund was queued.
    pub cancellation_status: EventAttendeeCancellationStatus,
}

/// Organizer attendance-cancellation lifecycle result.
#[derive(Debug, Clone, Copy, Eq, PartialEq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum EventAttendeeCancellationStatus {
    /// Free attendance was canceled immediately.
    AttendanceCanceled,
    /// Paid attendance remains active until its refund is confirmed.
    RefundQueued,
}

/// Target payload for an organizer-created event invitation.
#[derive(Debug, Clone)]
pub(crate) struct EventAttendeeInvitationInput {
    /// Email address used to create or reissue an invitation.
    pub email: Option<String>,
    /// Ticket type assigned to the invitation.
    pub event_ticket_type_id: Option<Uuid>,
    /// Existing registered user identifier.
    pub user_id: Option<Uuid>,
}

/// Co-hosting notification content for one event and co-host group.
#[skip_serializing_none]
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub(crate) struct EventCohostNotificationData {
    /// Whether the event has been canceled.
    pub canceled: bool,
    /// Display name of the co-host group's community.
    pub cohost_community_display_name: String,
    /// Co-host group identifier.
    pub cohost_group_id: Uuid,
    /// Co-host group display name.
    pub cohost_group_name: String,
    /// Event identifier.
    pub event_id: Uuid,
    /// Event name.
    pub event_name: String,
    /// Current invitation identifier.
    pub invitation_id: Uuid,
    /// Display name of the owner group's community.
    pub owner_community_display_name: String,
    /// Owner group's community identifier.
    pub owner_community_id: Uuid,
    /// Owner group identifier.
    pub owner_group_id: Uuid,
    /// Owner group display name.
    pub owner_group_name: String,
    /// Current co-hosting status.
    pub status: EventCohostStatus,
    /// Timezone in which the event times are displayed.
    pub timezone: Tz,

    /// Event start time in UTC.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub starts_at: Option<DateTime<Utc>>,
}

/// Reference to one co-hosting invitation of an event.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
pub(crate) struct EventCohostRef {
    /// Co-host group identifier.
    pub cohost_group_id: Uuid,
    /// Event identifier.
    pub event_id: Uuid,
    /// Invitation identifier.
    pub invitation_id: Uuid,
}

/// Result of a co-host group responding to a co-hosting invitation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
pub(crate) struct EventCohostResponse {
    /// Co-host group identifier.
    pub cohost_group_id: Uuid,
    /// Event identifier.
    pub event_id: Uuid,
    /// Invitation identifier.
    pub invitation_id: Uuid,
    /// Owner group's community identifier.
    pub owner_community_id: Uuid,
    /// Owner group identifier.
    pub owner_group_id: Uuid,
}

/// Result of synchronizing the co-hosts of an event.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
pub(crate) struct EventCohostsSync {
    /// Invitations created or renewed by the synchronization.
    pub added: Vec<EventCohostRef>,
    /// Co-hosts removed by the synchronization.
    pub removed: Vec<EventCohostRef>,
    /// Co-hosts revision after the synchronization.
    pub revision: i32,
}

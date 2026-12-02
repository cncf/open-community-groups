//! DB trait mock implementation for testing.

use std::collections::HashMap;

use anyhow::Result;
use async_trait::async_trait;
use mockall::mock;
use uuid::Uuid;

use crate::{db::inbox::PostedInboxMessage, types::tests::sample_site_settings};

mock! {
    /// Mock `DB` struct for testing purposes, implementing the DB traits.
    pub(crate) DB {}

    #[async_trait]
    impl crate::db::DB for DB {
        async fn begin(&self) -> Result<crate::db::DynDBUnitOfWork>;
    }

    #[async_trait]
    impl crate::db::DBUnitOfWork for DB {
        async fn commit(self: Box<Self>) -> Result<()>;
        async fn rollback(self: Box<Self>) -> Result<()>;
    }

    #[async_trait]
    impl crate::db::badges::DBBadges for DB {
        async fn claim_badge_award_job(
            &self,
        ) -> Result<Option<crate::db::badges::ClaimedBadgeAwardJob>>;
        async fn cleanup_badge_award_jobs(
            &self,
            retention: std::time::Duration,
        ) -> Result<usize>;
        async fn process_badge_award_job_batch(
            &self,
            badge_award_job_id: Uuid,
            claim_id: Uuid,
            batch_size: usize,
            rate_limit: usize,
        ) -> Result<crate::db::badges::BadgeAwardBatchOutcome>;
        async fn record_badge_award_job_failure(
            &self,
            badge_award_job_id: Uuid,
            claim_id: Uuid,
            error: String,
            max_failures: usize,
        ) -> Result<bool>;
        async fn recover_stale_badge_award_jobs(
            &self,
            max_failures: usize,
            processing_timeout: std::time::Duration,
        ) -> Result<usize>;
    }

    #[async_trait]
    impl crate::db::auth::DBAuth for DB {
        async fn activate_pre_registered_user_email_password(
            &self,
            profile: &crate::auth::ExternalUserProfile,
            verification: &crate::db::auth::EmailVerificationNotification,
        ) -> Result<Option<(crate::auth::User, Uuid)>>;
        async fn activate_pre_registered_user_external_provider(
            &self,
            user_id: &Uuid,
            profile: &crate::auth::ExternalUserProfile,
        ) -> Result<crate::auth::User>;
        async fn create_password_reset_token(
            &self,
            email: &str,
            reset: &crate::db::auth::PasswordResetNotification,
        ) -> Result<bool>;
        async fn create_session(
            &self,
            record: &axum_login::tower_sessions::session::Record,
        ) -> Result<()>;
        async fn delete_expired_auth_sessions(&self, batch_size: usize) -> Result<usize>;
        async fn delete_expired_email_verification_codes(&self, batch_size: usize)
        -> Result<usize>;
        async fn delete_expired_password_reset_tokens(&self, batch_size: usize) -> Result<usize>;
        async fn delete_session(
            &self,
            session_id: &axum_login::tower_sessions::session::Id,
        ) -> Result<()>;
        async fn get_session(
            &self,
            session_id: &axum_login::tower_sessions::session::Id,
        ) -> Result<Option<axum_login::tower_sessions::session::Record>>;
        async fn get_user_by_email_for_external_auth(
            &self,
            email: &str,
        ) -> Result<Option<crate::auth::User>>;
        async fn get_user_by_id(&self, user_id: &Uuid) -> Result<Option<crate::auth::User>>;
        async fn get_user_by_linuxfoundation_identity_for_external_auth(
            &self,
            issuer: &str,
            subject: &str,
        ) -> Result<Option<crate::auth::User>>;
        async fn get_user_by_username(
            &self,
            username: &str,
        ) -> Result<Option<crate::auth::User>>;
        async fn get_user_password(&self, user_id: &Uuid) -> Result<Option<String>>;
        async fn group_belongs_to_community(
            &self,
            community_id: &Uuid,
            group_id: &Uuid,
        ) -> Result<bool>;
        async fn has_valid_password_reset_token(&self, token_hash: &[u8; 32]) -> Result<bool>;
        async fn resend_email_verification(
            &self,
            email: &str,
            verification: &crate::db::auth::EmailVerificationNotification,
        ) -> Result<bool>;
        async fn reset_password(&self, token_hash: &[u8; 32], new_password: &str) -> Result<()>;
        async fn sign_up_user(
            &self,
            profile: &crate::auth::ExternalUserProfile,
            email_verified: bool,
            verification: Option<crate::db::auth::EmailVerificationNotification>,
        ) -> Result<(crate::auth::User, Option<Uuid>)>;
        async fn update_session(
            &self,
            record: &axum_login::tower_sessions::session::Record,
        ) -> Result<()>;
        async fn update_user_details(
            &self,
            actor_user_id: &Uuid,
            user: &crate::types::user::UserDetailsInput,
        ) -> Result<()>;
        async fn update_user_external_auth(
            &self,
            user_id: &Uuid,
            profile: &crate::auth::ExternalUserProfile,
        ) -> Result<crate::auth::User>;
        async fn update_user_password(
            &self,
            actor_user_id: &Uuid,
            new_password: &str,
        ) -> Result<()>;
        async fn update_user_provider(
            &self,
            user_id: &Uuid,
            provider: &crate::types::user::UserProvider,
        ) -> Result<()>;
        async fn user_has_community_permission(
            &self,
            community_id: &Uuid,
            user_id: &Uuid,
            permission: crate::types::permissions::CommunityPermission,
        ) -> Result<bool>;
        async fn user_has_group_permission(
            &self,
            community_id: &Uuid,
            group_id: &Uuid,
            user_id: &Uuid,
            permission: crate::types::permissions::GroupPermission,
        ) -> Result<bool>;
        async fn verify_email(&self, code: &Uuid) -> Result<()>;
    }

    #[async_trait]
    impl crate::db::common::DBCommon for DB {
        async fn find_event_summary(
            &self,
            community_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
        ) -> Result<Option<crate::types::event::EventSummary>>;
        async fn get_badge_status_list(
            &self,
            badge_status_list_id: Uuid,
        ) -> Result<Option<crate::types::badges::BadgeStatusList>>;
        async fn get_community_full(
            &self,
            community_id: Uuid,
        ) -> Result<crate::types::community::CommunityFull>;
        async fn get_community_summary(
            &self,
            community_id: Uuid,
        ) -> Result<crate::types::community::CommunitySummary>;
        async fn get_event_full(
            &self,
            community_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
        )
            -> Result<crate::types::event::EventFull>;
        async fn get_event_summary(
            &self,
            community_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
        )
            -> Result<crate::types::event::EventSummary>;
        async fn list_event_labels(&self, event_id: Uuid) -> Result<Vec<crate::types::event::EventLabel>>;
        async fn get_group_full(
            &self,
            community_id: Uuid,
            group_id: Uuid,
        )
            -> Result<crate::types::group::GroupFull>;
        async fn get_group_summary(
            &self,
            community_id: Uuid,
            group_id: Uuid,
        )
            -> Result<crate::types::group::GroupSummary>;
        async fn get_public_user_badge(
            &self,
            user_badge_id: Uuid,
        ) -> Result<Option<crate::types::badges::UserBadge>>;
        async fn get_worker_queue_health(&self) -> Result<crate::types::workers::WorkerQueueHealth>;
        async fn list_group_organizers(&self, group_id: Uuid) -> Result<Vec<crate::types::user::User>>;
        async fn list_timezones(&self) -> Result<Vec<String>>;
        async fn list_user_public_badges(
            &self,
            limit: usize,
            offset: usize,
            username: &str,
        ) -> Result<Vec<crate::types::badges::PublicUserBadge>>;
        async fn list_utm_mediums(&self) -> Result<Vec<String>>;
        async fn search_events(
            &self,
            filters: &crate::types::search::SearchEventsFilters,
        ) -> Result<crate::types::search::SearchEventsOutput>;
        async fn search_groups(
            &self,
            filters: &crate::types::search::SearchGroupsFilters,
        ) -> Result<crate::types::search::SearchGroupsOutput>;
    }

    #[async_trait]
    impl crate::db::community::DBCommunity for DB {
        async fn get_community_id_by_name(&self, name: &str) -> Result<Option<Uuid>>;
        async fn get_community_recently_added_groups(
            &self,
            community_id: Uuid,
        ) -> Result<Vec<crate::types::group::GroupSummary>>;
        async fn get_community_site_stats(
            &self,
            community_id: Uuid,
        ) -> Result<crate::types::community::CommunityStats>;
        async fn get_community_upcoming_events(
            &self,
            community_id: Uuid,
            event_kinds: Vec<crate::types::event::EventKind>,
        ) -> Result<Vec<crate::types::event::EventSummary>>;
    }

    impl crate::db::dashboard::DBDashboard for DB {}

    #[async_trait]
    impl crate::db::dashboard::common::DBDashboardCommon for DB {
        async fn group_has_active_subgroups(
            &self,
            community_id: Uuid,
            group_id: Uuid,
        ) -> Result<bool>;
        async fn group_has_child_links(
            &self,
            community_id: Uuid,
            group_id: Uuid,
        ) -> Result<bool>;
        async fn list_group_parent_options(
            &self,
            community_id: Uuid,
            user_id: Uuid,
            group_id: Option<Uuid>,
        ) -> Result<Vec<crate::types::group::GroupParentOption>>;
        async fn search_user(
            &self,
            query: &str,
        ) -> Result<Vec<crate::types::user::UserSearchResult>>;
        async fn update_group(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            group_id: Uuid,
            group: &crate::types::dashboard::community::groups::GroupInput,
        ) -> Result<()>;
    }

    #[async_trait]
    impl crate::db::dashboard::community::DBDashboardCommunity for DB {
        async fn activate_group(&self, actor_user_id: Uuid, community_id: Uuid, group_id: Uuid) -> Result<()>;
        async fn add_community_team_member(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            user_id: Uuid,
            role: &crate::types::community::CommunityRole,
        ) -> Result<()>;
        async fn add_event_category(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            event_category: &crate::types::dashboard::community::event_categories::EventCategoryInput,
        ) -> Result<Uuid>;
        async fn add_group(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            group: &crate::types::dashboard::community::groups::GroupInput,
        ) -> Result<Uuid>;
        async fn add_group_category(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            group_category: &crate::types::dashboard::community::group_categories::GroupCategoryInput,
        ) -> Result<Uuid>;
        async fn add_region(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            region: &crate::types::dashboard::community::regions::RegionInput,
        ) -> Result<Uuid>;
        async fn deactivate_group(&self, actor_user_id: Uuid, community_id: Uuid, group_id: Uuid)
            -> Result<()>;
        async fn delete_community_team_member(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            user_id: Uuid,
        ) -> Result<()>;
        async fn delete_event_category(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            event_category_id: Uuid,
        ) -> Result<()>;
        async fn delete_group(&self, actor_user_id: Uuid, community_id: Uuid, group_id: Uuid) -> Result<()>;
        async fn delete_group_category(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            group_category_id: Uuid,
        ) -> Result<()>;
        async fn delete_region(&self, actor_user_id: Uuid, community_id: Uuid, region_id: Uuid) -> Result<()>;
        async fn get_community_contact_recipients_summary(
            &self,
            community_id: Uuid,
            filters: &crate::types::dashboard::community::contact::CommunityContactFilters,
        ) -> Result<crate::types::dashboard::community::contact::CommunityContactRecipientsSummary>;
        async fn get_community_stats(
            &self,
            community_id: Uuid,
        ) -> Result<crate::types::dashboard::community::analytics::CommunityDashboardStats>;
        async fn list_community_audit_logs(
            &self,
            community_id: Uuid,
            filters: &crate::types::dashboard::common::AuditLogFilters,
        ) -> Result<crate::types::dashboard::common::AuditLogsOutput>;
        async fn list_community_contact_filter_options(
            &self,
            community_id: Uuid,
        ) -> Result<crate::types::dashboard::community::contact::CommunityContactFilterOptions>;
        async fn list_community_groups(
            &self,
            community_id: Uuid,
            filters: &crate::types::dashboard::community::groups::CommunityGroupsFilters,
        ) -> Result<crate::types::dashboard::community::groups::CommunityGroupsOutput>;
        async fn list_community_roles(
            &self,
        ) -> Result<Vec<crate::types::community::CommunityRoleSummary>>;
        async fn list_community_team_members(
            &self,
            community_id: Uuid,
            filters: &crate::types::dashboard::community::team::CommunityTeamFilters,
        ) -> Result<crate::types::dashboard::community::team::CommunityTeamOutput>;
        async fn list_group_categories(
            &self,
            community_id: Uuid,
        ) -> Result<Vec<crate::types::group::GroupCategory>>;
        async fn list_regions(
            &self,
            community_id: Uuid,
        ) -> Result<Vec<crate::types::group::GroupRegion>>;
        async fn list_user_communities(
            &self,
            user_id: &Uuid,
        ) -> Result<Vec<crate::types::community::CommunitySummary>>;
        async fn update_community(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            community: &crate::types::dashboard::community::settings::CommunityUpdate,
        ) -> Result<()>;
        async fn update_community_team_member_role(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            user_id: Uuid,
            role: &crate::types::community::CommunityRole,
        ) -> Result<()>;
        async fn update_event_category(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            event_category_id: Uuid,
            event_category: &crate::types::dashboard::community::event_categories::EventCategoryInput,
        ) -> Result<()>;
        async fn update_group_category(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            group_category_id: Uuid,
            group_category: &crate::types::dashboard::community::group_categories::GroupCategoryInput,
        ) -> Result<()>;
        async fn update_region(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            region_id: Uuid,
            region: &crate::types::dashboard::community::regions::RegionInput,
        ) -> Result<()>;
    }

    #[async_trait]
    impl crate::db::dashboard::group::DBDashboardGroup for DB {
        async fn accept_event_invitation_request(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
            user_id: Uuid,
            event_ticket_type_id: Option<Uuid>,
            payment_provider: Option<crate::types::payments::PaymentProvider>,
        ) -> Result<crate::db::dashboard::group::EventAdmissionAllocationResult>;
        async fn add_badge(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            group_id: Uuid,
            badge: &crate::types::badges::BadgeInput,
        ) -> Result<()>;
        async fn add_badge_artwork(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            group_id: Uuid,
            file_name: &str,
        ) -> Result<()>;
        async fn add_event(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event: &serde_json::Value,
            cfg_meeting_limits: &HashMap<
                crate::types::meetings::MeetingProvider,
                crate::types::meetings::MeetingProviderLimits,
            >,
            payment_provider: Option<crate::types::payments::PaymentProvider>,
        ) -> Result<Uuid>;
        async fn add_event_series(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            events: &[serde_json::Value],
            recurrence: &serde_json::Value,
            cfg_meeting_limits: &HashMap<
                crate::types::meetings::MeetingProvider,
                crate::types::meetings::MeetingProviderLimits,
            >,
            payment_provider: Option<crate::types::payments::PaymentProvider>,
        ) -> Result<Vec<Uuid>>;
        async fn add_event_survey(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
            survey: &crate::types::dashboard::group::surveys::EventSurveyInput,
        ) -> Result<Uuid>;
        async fn add_group_sponsor(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            sponsor: &crate::types::dashboard::group::sponsors::SponsorInput,
        ) -> Result<Uuid>;
        async fn add_group_team_member(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            user_id: Uuid,
            role: &crate::types::group::GroupRole,
        ) -> Result<()>;
        async fn approve_event_cohost(
            &self,
            actor_user_id: Uuid,
            cohost_group_id: Uuid,
            invitation_id: Uuid,
        ) -> Result<crate::db::dashboard::group::EventCohostResponse>;
        async fn award_badge(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            group_id: Uuid,
            input: &crate::types::badges::BadgeAwardInput,
        ) -> Result<crate::types::badges::AwardBadgeOutcome>;
        async fn cancel_event(&self, actor_user_id: Uuid, group_id: Uuid, event_id: Uuid) -> Result<()>;
        async fn cancel_event_admission_offer(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            admission_offer_id: Uuid,
            payment_provider: Option<crate::types::payments::PaymentProvider>,
        ) -> Result<crate::types::event::EventEnrollmentReconciliationOutcome>;
        async fn cancel_event_attendee_attendance(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
            user_id: Uuid,
            payment_provider: Option<crate::types::payments::PaymentProvider>,
        ) -> Result<crate::db::dashboard::group::EventAttendeeCancellationOutcome>;
        async fn cancel_event_cohost(
            &self,
            actor_user_id: Uuid,
            cohost_group_id: Uuid,
            invitation_id: Uuid,
        ) -> Result<crate::db::dashboard::group::EventCohostResponse>;
        async fn cancel_event_series_events(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_ids: &[Uuid],
        ) -> Result<()>;
        async fn change_event_survey_status(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
            event_survey_id: Uuid,
            status: &crate::types::dashboard::group::surveys::EventSurveyStatusForm,
        ) -> Result<()>;
        async fn check_in_attendee_by_code(
            &self,
            actor_user_id: Uuid,
            check_in_code: Uuid,
            community_id: Uuid,
            event_id: Uuid,
            group_id: Uuid,
        ) -> Result<crate::types::dashboard::group::check_in::CheckInScanResult>;
        async fn check_in_event(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            event_id: Uuid,
            group_id: Uuid,
            user_id: Uuid,
        ) -> Result<bool>;
        async fn delete_badge(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            group_id: Uuid,
            badge_id: Uuid,
        ) -> Result<()>;
        async fn delete_badge_artwork(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            group_id: Uuid,
            badge_artwork_id: Uuid,
        ) -> Result<()>;
        async fn delete_event(&self, actor_user_id: Uuid, group_id: Uuid, event_id: Uuid) -> Result<()>;
        async fn delete_event_series_events(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_ids: &[Uuid],
        ) -> Result<()>;
        async fn delete_event_survey(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
            event_survey_id: Uuid,
        ) -> Result<()>;
        async fn delete_group_sponsor(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            group_sponsor_id: Uuid,
        ) -> Result<()>;
        async fn delete_group_team_member(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            user_id: Uuid,
        ) -> Result<()>;
        async fn event_ticketing_configuration_changed(
            &self,
            community_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
            event: &serde_json::Value,
        ) -> Result<bool>;
        async fn find_event_summary_dashboard(
            &self,
            community_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
        ) -> Result<Option<crate::types::event::EventSummary>>;
        async fn get_cfs_submission_notification_data(
            &self,
            group_id: Uuid,
            event_id: Uuid,
            cfs_submission_id: Uuid,
        ) -> Result<crate::types::dashboard::group::submissions::CfsSubmissionNotificationData>;
        async fn get_event_analytics(
            &self,
            group_id: Uuid,
            event_id: Uuid,
        ) -> Result<Option<crate::types::dashboard::group::event_analytics::EventAnalytics>>;
        async fn get_event_cohost_notification_data(
            &self,
            items: &[crate::db::dashboard::group::EventCohostRef],
        ) -> Result<Vec<crate::db::dashboard::group::EventCohostNotificationData>>;
        async fn get_event_survey(
            &self,
            group_id: Uuid,
            event_id: Uuid,
            event_survey_id: Uuid,
        ) -> Result<Option<crate::types::dashboard::group::surveys::EventSurveyFull>>;
        async fn get_event_survey_export(
            &self,
            group_id: Uuid,
            event_id: Uuid,
            event_survey_id: Uuid,
            max_rows: usize,
            max_bytes: usize,
        ) -> Result<Option<crate::types::dashboard::group::surveys::EventSurveyExport>>;
        async fn get_event_survey_response(
            &self,
            group_id: Uuid,
            event_id: Uuid,
            event_survey_id: Uuid,
            user_id: Uuid,
            filters: &crate::types::dashboard::group::surveys::EventSurveyResponseNavigationFilters,
        ) -> Result<Option<crate::types::dashboard::group::surveys::EventSurveyResponseFull>>;
        async fn get_event_survey_results(
            &self,
            group_id: Uuid,
            event_id: Uuid,
            event_survey_id: Uuid,
        ) -> Result<Option<crate::types::dashboard::group::surveys::EventSurveyResults>>;
        async fn get_group_external_payments_context(
            &self,
            community_id: Uuid,
            group_id: Uuid,
        ) -> Result<crate::types::payments::GroupExternalPaymentsContext>;
        async fn get_group_external_payments_eligibility(
            &self,
            community_id: Uuid,
            group_id: Uuid,
            country_code: Option<String>,
        ) -> Result<bool>;
        async fn get_group_payment_recipient(
            &self,
            community_id: Uuid,
            group_id: Uuid,
        ) -> Result<Option<crate::types::payments::GroupPaymentRecipient>>;
        async fn get_group_sponsor(
            &self,
            group_id: Uuid,
            group_sponsor_id: Uuid,
        ) -> Result<crate::types::group::GroupSponsor>;
        async fn get_group_stats(
            &self,
            community_id: Uuid,
            group_id: Uuid,
            include_subgroups: bool,
        ) -> Result<crate::types::dashboard::group::analytics::GroupDashboardStats>;
        async fn get_group_utm_settings(
            &self,
            community_id: Uuid,
            group_id: Uuid,
        ) -> Result<crate::types::utm::GroupUtmSettings>;
        async fn group_has_event(&self, group_id: Uuid, event_id: Uuid) -> Result<bool>;
        async fn invite_event_attendee(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
            invitation: &crate::db::dashboard::group::EventAttendeeInvitationInput,
            payment_provider: Option<crate::types::payments::PaymentProvider>,
        ) -> Result<crate::db::dashboard::group::EventAdmissionAllocationResult>;
        async fn list_awarded_badges(
            &self,
            group_id: Uuid,
            filters: &crate::types::badges::AwardedBadgesFilters,
        ) -> Result<crate::types::badges::GroupAwardedBadges>;
        async fn list_badge_artwork(
            &self,
            group_id: Uuid,
        ) -> Result<Vec<crate::types::badges::BadgeArtwork>>;
        async fn list_badges(
            &self,
            group_id: Uuid,
            filters: &crate::types::badges::BadgeFilters,
        ) -> Result<crate::types::badges::GroupBadges>;
        async fn list_cfs_submission_statuses_for_review(
            &self,
        ) -> Result<Vec<crate::types::dashboard::group::events::CfsSubmissionStatus>>;
        async fn list_cohost_group_options(
            &self,
            community_id: Uuid,
            exclude_group_id: Uuid,
        ) -> Result<Vec<crate::types::event::EventCohostGroup>>;
        async fn list_community_admin_ids(
            &self,
            community_id: Uuid,
        ) -> Result<Vec<Uuid>>;
        async fn list_event_attendees_ids(
            &self,
            group_id: Uuid,
            event_id: Uuid,
            checked_in_only: bool,
        ) -> Result<Vec<Uuid>>;
        async fn list_event_categories(
            &self,
            community_id: Uuid,
        ) -> Result<Vec<crate::types::event::EventCategory>>;
        async fn list_event_approved_cfs_submissions(
            &self,
            group_id: Uuid,
            event_id: Uuid,
        ) -> Result<Vec<crate::types::dashboard::group::events::ApprovedSubmissionSummary>>;
        async fn list_event_cfs_submissions(
            &self,
            group_id: Uuid,
            event_id: Uuid,
            filters: &crate::types::dashboard::group::submissions::CfsSubmissionsFilters,
        ) -> Result<crate::types::dashboard::group::submissions::CfsSubmissionsOutput>;
        async fn list_event_cohosts(
            &self,
            group_id: Uuid,
            event_id: Uuid,
        ) -> Result<crate::types::dashboard::group::events::EventCohostsEditor>;
        async fn list_event_kinds(&self)
            -> Result<Vec<crate::types::event::EventKindSummary>>;
        async fn list_event_series_cancelable_event_ids(
            &self,
            group_id: Uuid,
            event_id: Uuid,
        ) -> Result<Vec<Uuid>>;
        async fn list_event_series_event_ids(
            &self,
            group_id: Uuid,
            event_id: Uuid,
        ) -> Result<Vec<Uuid>>;
        async fn list_event_series_publishable_event_ids(
            &self,
            group_id: Uuid,
            event_id: Uuid,
        ) -> Result<Vec<Uuid>>;
        async fn list_event_survey_responses(
            &self,
            group_id: Uuid,
            event_id: Uuid,
            event_survey_id: Uuid,
            filters: &crate::types::dashboard::group::surveys::EventSurveyResponsesFilters,
        ) -> Result<Option<crate::types::dashboard::group::surveys::EventSurveyResponsesOutput>>;
        async fn list_event_survey_text_answers(
            &self,
            group_id: Uuid,
            event_id: Uuid,
            event_survey_id: Uuid,
            question_id: Uuid,
            filters: &crate::types::dashboard::group::surveys::EventSurveyTextAnswersFilters,
        ) -> Result<Option<crate::types::dashboard::group::surveys::EventSurveyTextAnswersOutput>>;
        async fn list_event_surveys(
            &self,
            group_id: Uuid,
            event_id: Uuid,
        ) -> Result<Vec<crate::types::dashboard::group::surveys::EventSurveySummary>>;
        async fn list_event_waitlist_ids(
            &self,
            group_id: Uuid,
            event_id: Uuid,
        ) -> Result<Vec<Uuid>>;
        async fn list_group_admin_ids(&self, group_id: Uuid) -> Result<Vec<Uuid>>;
        async fn list_group_audience_ids(&self, group_id: Uuid) -> Result<Vec<Uuid>>;
        async fn list_group_audit_logs(
            &self,
            group_id: Uuid,
            filters: &crate::types::dashboard::common::AuditLogFilters,
        ) -> Result<crate::types::dashboard::common::AuditLogsOutput>;
        async fn list_group_automatic_tax_readiness_event_ids(
            &self,
            community_id: Uuid,
            group_id: Uuid,
        ) -> Result<Vec<Uuid>>;
        async fn list_group_check_in_events(
            &self,
            group_id: Uuid,
        ) -> Result<Vec<crate::types::dashboard::group::check_in::GroupCheckInEvent>>;
        async fn list_group_cohosted_events(
            &self,
            group_id: Uuid,
            filters: &crate::types::dashboard::group::cohosts::CohostedEventsFilters,
        ) -> Result<crate::types::dashboard::group::cohosts::CohostedEventsOutput>;
        async fn list_group_events(
            &self,
            group_id: Uuid,
            filters: &crate::types::dashboard::group::events::EventsListFilters,
        ) -> Result<crate::types::dashboard::group::events::GroupEvents>;
        async fn list_group_members(
            &self,
            group_id: Uuid,
            filters: &crate::types::dashboard::group::members::GroupMembersFilters,
        ) -> Result<crate::types::dashboard::group::members::GroupMembersOutput>;
        async fn list_group_refunds(
            &self,
            group_id: Uuid,
            filters: &crate::types::dashboard::group::refunds::RefundsFilters,
        ) -> Result<crate::types::dashboard::group::refunds::RefundsOutput>;
        async fn list_group_roles(&self)
            -> Result<Vec<crate::types::group::GroupRoleSummary>>;
        async fn list_group_sponsors(
            &self,
            group_id: Uuid,
            filters: &crate::types::dashboard::group::sponsors::GroupSponsorsFilters,
            full_list: bool,
        ) -> Result<crate::types::dashboard::group::sponsors::GroupSponsorsOutput>;
        async fn list_group_team_members(
            &self,
            group_id: Uuid,
            filters: &crate::types::dashboard::group::team::GroupTeamFilters,
        ) -> Result<crate::types::dashboard::group::team::GroupTeamOutput>;
        async fn list_payment_currency_codes(&self) -> Result<Vec<String>>;
        async fn list_session_kinds(&self)
            -> Result<Vec<crate::types::event::SessionKindSummary>>;
        async fn list_user_groups(
            &self,
            user_id: &Uuid,
        ) -> Result<Vec<crate::types::dashboard::group::home::UserGroupsByCommunity>>;
        async fn lock_event_cohost_groups(
            &self,
            group_id: Uuid,
            cohost_group_ids: &[Uuid],
        ) -> Result<()>;
        async fn lock_events_for_cancellation(
            &self,
            group_id: Uuid,
            event_ids: &[Uuid],
        ) -> Result<()>;
        async fn lock_group_events(
            &self,
            group_id: Uuid,
            event_ids: &[Uuid],
        ) -> Result<()>;
        async fn publish_event(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
            payment_provider: Option<crate::types::payments::PaymentProvider>,
            payment_validation: Option<crate::types::payments::PaymentConfigurationValidation>,
        ) -> Result<()>;
        async fn publish_event_series_events(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_ids: &[Uuid],
            payment_provider: Option<crate::types::payments::PaymentProvider>,
            payment_validation: Option<crate::types::payments::PaymentConfigurationValidation>,
        ) -> Result<()>;
        async fn reject_event_cohost(
            &self,
            actor_user_id: Uuid,
            cohost_group_id: Uuid,
            invitation_id: Uuid,
        ) -> Result<crate::db::dashboard::group::EventCohostResponse>;
        async fn reject_event_invitation_request(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
            user_id: Uuid,
        ) -> Result<()>;
        async fn resolve_event_custom_notification_recipient_ids(
            &self,
            group_id: Uuid,
            event_id: Uuid,
            recipient_scope: &str,
            requested_user_ids: Option<Vec<Uuid>>,
        ) -> Result<Vec<Uuid>>;
        async fn retry_event_meeting_sync(
            &self,
            group_id: Uuid,
            event_id: Uuid,
            session_id: Option<Uuid>,
        ) -> Result<()>;
        async fn revoke_group_user_badge(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            group_id: Uuid,
            user_badge_id: Uuid,
            reason: &str,
        ) -> Result<()>;
        async fn search_event_attendees(
            &self,
            group_id: Uuid,
            event_id: Uuid,
            filters: &crate::types::dashboard::group::attendees::AttendeesFilters,
        ) -> Result<crate::types::dashboard::group::attendees::AttendeesOutput>;
        async fn search_event_invitation_requests(
            &self,
            group_id: Uuid,
            event_id: Uuid,
            filters: &crate::types::dashboard::group::invitation_requests::InvitationRequestsFilters,
        ) -> Result<crate::types::dashboard::group::invitation_requests::InvitationRequestsOutput>;
        async fn search_event_waitlist(
            &self,
            group_id: Uuid,
            event_id: Uuid,
            filters: &crate::types::dashboard::group::waitlist::WaitlistFilters,
        ) -> Result<crate::types::dashboard::group::waitlist::WaitlistOutput>;
        async fn sync_event_cohosts(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
            cohost_group_ids: &[Uuid],
            expected_revision: i32,
        ) -> Result<crate::db::dashboard::group::EventCohostsSync>;
        async fn unpublish_event(&self, actor_user_id: Uuid, group_id: Uuid, event_id: Uuid)
            -> Result<()>;
        async fn unpublish_event_series_events(&self, actor_user_id: Uuid, group_id: Uuid, event_ids: &[Uuid])
            -> Result<()>;
        async fn update_badge(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            group_id: Uuid,
            badge_id: Uuid,
            badge: &crate::types::badges::BadgeInput,
        ) -> Result<()>;
        async fn update_cfs_submission(
            &self,
            reviewer_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
            cfs_submission_id: Uuid,
            submission: &crate::types::dashboard::group::submissions::CfsSubmissionUpdate,
        ) -> Result<bool>;
        async fn update_event(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
            event: &serde_json::Value,
            cfg_meeting_limits: &HashMap<
                crate::types::meetings::MeetingProvider,
                crate::types::meetings::MeetingProviderLimits,
            >,
            payment_provider: Option<crate::types::payments::PaymentProvider>,
        ) -> Result<bool>;
        async fn update_event_survey(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_id: Uuid,
            event_survey_id: Uuid,
            expected_revision: i64,
            survey: &crate::types::dashboard::group::surveys::EventSurveyInput,
        ) -> Result<()>;
        async fn update_group_sponsor(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            group_sponsor_id: Uuid,
            sponsor: &crate::types::dashboard::group::sponsors::SponsorInput,
        ) -> Result<()>;
        async fn update_group_sponsor_featured(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            group_sponsor_id: Uuid,
            featured: bool,
        ) -> Result<()>;
        async fn update_group_team_member_role(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            user_id: Uuid,
            role: &crate::types::group::GroupRole,
        ) -> Result<()>;
    }

    #[async_trait]
    impl crate::db::dashboard::user::DBDashboardUser for DB {
        async fn accept_community_team_invitation(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
        ) -> Result<()>;
        async fn accept_group_team_invitation(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
        ) -> Result<()>;
        async fn accept_session_proposal_co_speaker_invitation(
            &self,
            actor_user_id: Uuid,
            session_proposal_id: Uuid,
        ) -> Result<()>;
        async fn add_session_proposal(
            &self,
            actor_user_id: Uuid,
            session_proposal: &crate::types::dashboard::user::session_proposals::SessionProposalInput,
        ) -> Result<Uuid>;
        async fn count_user_pending_invitations(&self, user_id: Uuid) -> Result<usize>;
        async fn count_user_unanswered_event_surveys(&self, user_id: Uuid) -> Result<usize>;
        async fn decline_event_admission_offer(
            &self,
            actor_user_id: Uuid,
            admission_offer_id: Uuid,
            payment_provider: Option<crate::types::payments::PaymentProvider>,
        ) -> Result<crate::types::event::EventEnrollmentReconciliationOutcome>;
        async fn delete_session_proposal(
            &self,
            actor_user_id: Uuid,
            session_proposal_id: Uuid,
        ) -> Result<()>;
        async fn get_session_proposal_co_speaker_user_id(
            &self,
            user_id: Uuid,
            session_proposal_id: Uuid,
        ) -> Result<Option<crate::db::dashboard::user::SessionProposalCoSpeakerUser>>;
        async fn get_user_badge(
            &self,
            user_id: Uuid,
            user_badge_id: Uuid,
        ) -> Result<Option<crate::types::badges::UserBadge>>;
        async fn get_user_check_in_code(
            &self,
            event_id: Uuid,
            user_id: Uuid,
        ) -> Result<Option<Uuid>>;
        async fn get_user_event_survey(
            &self,
            event_survey_id: Uuid,
            user_id: Uuid,
        ) -> Result<Option<crate::types::dashboard::user::surveys::UserEventSurvey>>;
        async fn get_user_notification_preferences(
            &self,
            user_id: Uuid,
        ) -> Result<crate::types::dashboard::user::notifications::NotificationPreferences>;
        async fn list_session_proposal_levels(
            &self,
        ) -> Result<Vec<crate::types::dashboard::user::session_proposals::SessionProposalLevel>>;
        async fn list_user_audit_logs(
            &self,
            actor_user_id: Uuid,
            filters: &crate::types::dashboard::common::AuditLogFilters,
        ) -> Result<crate::types::dashboard::common::AuditLogsOutput>;
        async fn list_user_badges(
            &self,
            user_id: Uuid,
        ) -> Result<Vec<crate::types::badges::UserBadge>>;
        async fn list_user_cfs_submissions(
            &self,
            user_id: Uuid,
            filters: &crate::types::dashboard::user::submissions::CfsSubmissionsFilters,
        ) -> Result<crate::types::dashboard::user::submissions::CfsSubmissionsOutput>;
        async fn list_user_check_in_events(
            &self,
            user_id: Uuid,
        ) -> Result<Vec<crate::types::dashboard::user::check_in::UserCheckInEvent>>;
        async fn list_user_community_team_invitations(
            &self,
            user_id: Uuid,
        ) -> Result<Vec<
            crate::types::dashboard::user::invitations::CommunityTeamInvitation,
        >>;
        async fn list_user_dashboard_groups(
            &self,
            user_id: Uuid,
            filters: &crate::types::dashboard::user::groups::UserGroupsFilters,
        ) -> Result<crate::types::dashboard::user::groups::UserGroupsOutput>;
        async fn list_user_event_invitations(
            &self,
            user_id: Uuid,
        ) -> Result<Vec<
            crate::types::dashboard::user::invitations::EventInvitation,
        >>;
        async fn list_user_event_surveys(
            &self,
            user_id: Uuid,
            filters: &crate::types::dashboard::user::surveys::UserEventSurveysFilters,
        ) -> Result<crate::types::dashboard::user::surveys::UserEventSurveysOutput>;
        async fn list_user_events(
            &self,
            user_id: Uuid,
            filters: &crate::types::dashboard::user::events::UserEventsFilters,
        ) -> Result<crate::types::dashboard::user::events::UserEventsOutput>;
        async fn list_user_group_team_invitations(
            &self,
            user_id: Uuid,
        ) -> Result<Vec<
            crate::types::dashboard::user::invitations::GroupTeamInvitation,
        >>;
        async fn list_user_notification_group_options(
            &self,
            user_id: Uuid,
        ) -> Result<Vec<crate::types::dashboard::user::notifications::NotificationGroupOption>>;
        async fn list_user_pending_session_proposal_co_speaker_invitations(
            &self,
            user_id: Uuid,
        ) -> Result<Vec<
            crate::types::dashboard::user::session_proposals::PendingCoSpeakerInvitation,
        >>;
        async fn list_user_purchase_documents(
            &self,
            user_id: Uuid,
            filters: &crate::types::dashboard::user::purchases::PurchaseDocumentsFilters,
        ) -> Result<crate::types::dashboard::user::purchases::PurchaseDocumentsOutput>;
        async fn list_user_session_proposals(
            &self,
            user_id: Uuid,
            filters: &crate::types::dashboard::user::session_proposals::SessionProposalsFilters,
        ) -> Result<crate::types::dashboard::user::session_proposals::SessionProposalsOutput>;
        async fn mute_user_group_notifications(
            &self,
            user_id: Uuid,
            group_id: Uuid,
        ) -> Result<()>;
        async fn refresh_user_badge_identity(
            &self,
            user_id: Uuid,
            user_badge_id: Uuid,
        ) -> Result<crate::types::badges::UserBadgeIdentity>;
        async fn reject_community_team_invitation(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
        ) -> Result<()>;
        async fn reject_group_team_invitation(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
        ) -> Result<()>;
        async fn reject_session_proposal_co_speaker_invitation(
            &self,
            actor_user_id: Uuid,
            session_proposal_id: Uuid,
        ) -> Result<()>;
        async fn resubmit_cfs_submission(
            &self,
            actor_user_id: Uuid,
            cfs_submission_id: Uuid,
        ) -> Result<()>;
        async fn revoke_user_badge(
            &self,
            actor_user_id: Uuid,
            user_badge_id: Uuid,
        ) -> Result<()>;
        async fn submit_event_registration_answers(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            event_id: Uuid,
            registration_answers: &crate::types::questionnaire::QuestionnaireAnswers,
        ) -> Result<()>;
        async fn submit_event_survey_response(
            &self,
            event_survey_id: Uuid,
            user_id: Uuid,
            expected_revision: i64,
            answers: &crate::types::questionnaire::QuestionnaireAnswers,
        ) -> Result<()>;
        async fn unmute_user_group_notifications(
            &self,
            user_id: Uuid,
            group_id: Uuid,
        ) -> Result<()>;
        async fn update_session_proposal(
            &self,
            actor_user_id: Uuid,
            session_proposal_id: Uuid,
            session_proposal: &crate::types::dashboard::user::session_proposals::SessionProposalInput,
        ) -> Result<()>;
        async fn update_user_badge_listing(
            &self,
            actor_user_id: Uuid,
            user_badge_id: Uuid,
            is_listed: bool,
        ) -> Result<()>;
        async fn update_user_badges_order(
            &self,
            actor_user_id: Uuid,
            user_badge_ids: &[Uuid],
        ) -> Result<()>;
        async fn update_user_notification_preferences(
            &self,
            user_id: Uuid,
            input: &crate::types::dashboard::user::notifications::NotificationPreferencesInput,
        ) -> Result<()>;
        async fn withdraw_cfs_submission(
            &self,
            actor_user_id: Uuid,
            cfs_submission_id: Uuid,
        ) -> Result<()>;
    }

    #[async_trait]
    impl crate::db::event::DBEvent for DB {
        async fn add_cfs_submission(
            &self,
            community_id: Uuid,
            event_id: Uuid,
            user_id: Uuid,
            session_proposal_id: Uuid,
            label_ids: &[Uuid],
        ) -> Result<Uuid>;
        async fn attend_event(
            &self,
            community_id: Uuid,
            event_id: Uuid,
            user_id: Uuid,
            registration_answers: Option<crate::types::questionnaire::QuestionnaireAnswers>,
            event_ticket_type_id: Option<Uuid>,
        ) -> Result<crate::db::event::AttendEventResult>;
        async fn ensure_event_is_active(
            &self,
            community_id: Uuid,
            event_id: Uuid,
        ) -> Result<()>;
        async fn get_event_enrollment(
            &self,
            community_id: Uuid,
            event_id: Uuid,
            user_id: Uuid,
        ) -> Result<crate::types::event::EventEnrollmentState>;
        async fn get_event_full_by_slug(
            &self,
            community_id: Uuid,
            group_slug: &str,
            event_slug: &str,
        ) -> Result<Option<crate::types::event::EventFull>>;
        async fn get_event_registration_questions(
            &self,
            community_id: Uuid,
            event_id: Uuid,
        ) -> Result<Vec<crate::types::questionnaire::QuestionnaireQuestion>>;
        async fn get_event_summary_by_id(
            &self,
            community_id: Uuid,
            event_id: Uuid,
        ) -> Result<crate::types::event::EventSummary>;
        async fn get_event_utm_allowlist(
            &self,
            event_id: Uuid,
        ) -> Result<Option<crate::types::utm::EventUtmAllowlist>>;
        async fn leave_event(
            &self,
            community_id: Uuid,
            event_id: Uuid,
            user_id: Uuid,
            payment_provider: Option<crate::types::payments::PaymentProvider>,
        ) -> Result<crate::types::event::EventLeaveOutcome>;
        async fn list_user_session_proposals_for_cfs_event(
            &self,
            user_id: Uuid,
            event_id: Uuid,
        ) -> Result<Vec<crate::types::event::SessionProposal>>;
    }

    #[async_trait]
    impl crate::db::activity_tracker::DBActivityTracker for DB {
        async fn update_community_views(&self, data: Vec<(Uuid, String, u32)>) -> Result<()>;
        async fn update_event_views(&self, data: Vec<(Uuid, String, u32)>) -> Result<()>;
        async fn update_event_views_utm(
            &self,
            data: Vec<(Uuid, String, String, String, String, u32)>,
        ) -> Result<()>;
        async fn update_group_views(&self, data: Vec<(Uuid, String, u32)>) -> Result<()>;
    }

    #[async_trait]
    impl crate::db::group::DBGroup for DB {
        async fn get_group_full_by_slug(
            &self,
            community_id: Uuid,
            group_slug: &str,
        ) -> Result<Option<crate::types::group::GroupFull>>;
        async fn get_group_past_events(
            &self,
            community_id: Uuid,
            group_slug: &str,
            event_kinds: Vec<crate::types::event::EventKind>,
            limit: i32,
        ) -> Result<Vec<crate::types::event::EventSummary>>;
        async fn get_group_upcoming_events(
            &self,
            community_id: Uuid,
            group_slug: &str,
            event_kinds: Vec<crate::types::event::EventKind>,
            limit: i32,
        ) -> Result<Vec<crate::types::event::EventSummary>>;
        async fn is_group_member(
            &self,
            community_id: Uuid,
            group_id: Uuid,
            user_id: Uuid,
        ) -> Result<bool>;
        async fn join_group(
            &self,
            community_id: Uuid,
            group_id: Uuid,
            user_id: Uuid,
        ) -> Result<()>;
        async fn leave_group(
            &self,
            community_id: Uuid,
            group_id: Uuid,
            user_id: Uuid,
        ) -> Result<()>;
    }

    #[async_trait]
    impl crate::db::images::DBImages for DB {
        async fn get_image(
            &self,
            file_name: &str,
        ) -> Result<Option<crate::types::images::Image>>;
        async fn is_badge_image(
            &self,
            file_name: &str,
        ) -> Result<bool>;
        async fn is_open_graph_image(
            &self,
            file_name: &str,
        ) -> Result<bool>;
        async fn save_image(
            &self,
            user_id: Uuid,
            file_name: &str,
            data: &[u8],
            content_type: &str,
        ) -> Result<()>;
    }

    #[async_trait]
    impl crate::db::inbox::DBInbox for DB {
        async fn add_inbox_group_reply(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            inbox_conversation_id: Uuid,
            body: &str,
        ) -> Result<crate::db::inbox::PostedInboxMessage>;
        async fn add_inbox_user_message(
            &self,
            actor_user_id: Uuid,
            inbox_conversation_id: Uuid,
            body: &str,
        ) -> Result<crate::db::inbox::PostedInboxMessage>;
        async fn close_inbox_conversation(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            inbox_conversation_id: Uuid,
        ) -> Result<()>;
        async fn count_group_open_inbox_conversations(&self, group_id: Uuid) -> Result<usize>;
        async fn get_group_inbox_conversation(
            &self,
            group_id: Uuid,
            inbox_conversation_id: Uuid,
        ) -> Result<Option<crate::types::inbox::InboxConversation>>;
        async fn get_inbox_contact_context(
            &self,
            community_id: Uuid,
            event_id: Uuid,
            user_id: Option<Uuid>,
        ) -> Result<Option<crate::types::inbox::InboxContactContext>>;
        async fn get_user_inbox_conversation(
            &self,
            user_id: Uuid,
            inbox_conversation_id: Uuid,
        ) -> Result<Option<crate::types::inbox::InboxConversation>>;
        async fn list_group_inbox_conversations(
            &self,
            group_id: Uuid,
            filters: &crate::types::inbox::InboxConversationsFilters,
        ) -> Result<crate::types::inbox::InboxConversationsOutput>;
        async fn list_inbox_recipient_ids(&self, group_id: Uuid) -> Result<Vec<Uuid>>;
        async fn list_user_inbox_conversations(
            &self,
            user_id: Uuid,
            filters: &crate::types::inbox::InboxConversationsFilters,
        ) -> Result<crate::types::inbox::InboxConversationsOutput>;
        async fn mark_inbox_conversation_as_spam(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            inbox_conversation_id: Uuid,
        ) -> Result<()>;
        async fn start_inbox_conversation(
            &self,
            actor_user_id: Uuid,
            community_id: Uuid,
            event_id: Uuid,
            body: &str,
        ) -> Result<crate::db::inbox::StartInboxConversationResult>;
        async fn unmark_inbox_conversation_as_spam(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            inbox_conversation_id: Uuid,
        ) -> Result<()>;
    }

    #[async_trait]
    impl crate::db::meetings::DBMeetings for DB {
        async fn add_meeting(
            &self,
            meeting: &crate::types::meetings::Meeting,
        ) -> Result<()>;
        async fn append_meeting_recording_url(
            &self,
            provider: crate::types::meetings::MeetingProvider,
            provider_meeting_id: &str,
            recording_url: &str,
        ) -> Result<()>;
        async fn assign_zoom_host_user(
            &self,
            meeting: &crate::types::meetings::Meeting,
            pool_users: &[String],
            max_simultaneous_meetings_per_user: i32,
            starts_at: chrono::DateTime<chrono::Utc>,
            ends_at: chrono::DateTime<chrono::Utc>,
        ) -> Result<Option<String>>;
        async fn claim_meeting_for_auto_end(
            &self,
        ) -> Result<Option<crate::db::meetings::MeetingAutoEndCandidate>>;
        async fn claim_meeting_out_of_sync(
            &self,
        ) -> Result<Option<crate::types::meetings::Meeting>>;
        async fn delete_meeting(
            &self,
            meeting: &crate::types::meetings::Meeting,
        ) -> Result<()>;
        async fn mark_stale_meeting_auto_end_checks_unknown(
            &self,
            timeout: std::time::Duration,
        ) -> Result<usize>;
        async fn mark_stale_meeting_syncs_unknown(
            &self,
            timeout: std::time::Duration,
        ) -> Result<usize>;
        async fn release_meeting_auto_end_check_claim(
            &self,
            candidate: &crate::db::meetings::MeetingAutoEndCandidate,
        ) -> Result<()>;
        async fn release_meeting_sync_claim(
            &self,
            meeting: &crate::types::meetings::Meeting,
            retry_after: Option<std::time::Duration>,
        ) -> Result<()>;
        async fn set_meeting_auto_end_check_outcome(
            &self,
            candidate: &crate::db::meetings::MeetingAutoEndCandidate,
            outcome: crate::types::meetings::MeetingAutoEndCheckOutcome,
        ) -> Result<()>;
        async fn set_meeting_error(
            &self,
            meeting: &crate::types::meetings::Meeting,
            error: &str,
        ) -> Result<()>;
        async fn update_meeting(
            &self,
            meeting: &crate::types::meetings::Meeting,
        ) -> Result<()>;
    }

    #[async_trait]
    impl crate::db::notifications::DBNotifications for DB {
        async fn claim_pending_notification(
            &self,
        ) -> Result<Option<crate::types::notifications::Notification>>;
        async fn enqueue_due_event_reminders(&self) -> Result<usize>;
        async fn enqueue_due_event_survey_notifications(&self) -> Result<usize>;
        async fn enqueue_notification(
            &self,
            notification: &crate::types::notifications::NewNotification,
        ) -> Result<()>;
        async fn enqueue_tracked_community_custom_notification(
            &self,
            input: crate::db::notifications::CommunityCustomNotificationEnqueue,
        ) -> Result<usize>;
        async fn enqueue_tracked_custom_notification(
            &self,
            notification: &crate::types::notifications::NewNotification,
            tracking: crate::db::notifications::CustomNotificationTracking,
        ) -> Result<()>;
        async fn filter_notification_recipient_ids(
            &self,
            kind: &crate::types::notifications::NotificationKind,
            recipients: &[Uuid],
            group_ids: &[Uuid],
        ) -> Result<Vec<Uuid>>;
        async fn get_notification_attachment(
            &self,
            attachment_id: Uuid
        ) -> Result<crate::types::notifications::Attachment>;
        async fn mark_notification_delivery_unknown(
            &self,
            notification: &crate::types::notifications::Notification,
            error: &str,
        ) -> Result<()>;
        async fn mark_stale_processing_notifications_unknown(
            &self,
            timeout: std::time::Duration,
        ) -> Result<usize>;
        async fn release_notification(
            &self,
            notification: &crate::types::notifications::Notification,
        ) -> Result<()>;
        async fn requeue_notification(
            &self,
            notification: &crate::types::notifications::Notification,
            error: &str,
            base_retry_after: std::time::Duration,
            max_retry_after: std::time::Duration,
            max_delivery_attempts: usize,
        ) -> Result<()>;
        async fn update_notification(
            &self,
            notification: &crate::types::notifications::Notification,
            error: Option<String>,
        ) -> Result<()>;
    }

    #[async_trait]
    impl crate::db::payments::DBPayments for DB {
        async fn approve_external_event_refund_request(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_purchase_id: Uuid,
            review_note: Option<String>,
            notification_template_data: Option<serde_json::Value>,
        ) -> Result<crate::db::payments::CompletedEventPurchase>;
        async fn attach_application_fee_to_event_purchase(
            &self,
            payment_provider: crate::types::payments::PaymentProvider,
            connected_seller_id: &str,
            provider_charge_id: &str,
            provider_application_fee_id: &str,
            amount_minor: i64,
        ) -> Result<()>;
        async fn attach_checkout_session_to_event_purchase(
            &self,
            input: &crate::db::payments::AttachCheckoutSessionInput,
        ) -> Result<()>;
        async fn attach_invoice_to_event_purchase(
            &self,
            event_purchase_id: Uuid,
            connected_seller_id: &str,
            provider_invoice_id: &str,
            provider_invoice_hosted_url: &str,
            provider_invoice_pdf_url: Option<String>,
        ) -> Result<()>;
        async fn cancel_event_checkout(
            &self,
            community_id: Uuid,
            event_id: Uuid,
            user_id: Uuid,
            payment_provider: Option<crate::types::payments::PaymentProvider>,
        ) -> Result<()>;
        async fn claim_payment_job(
            &self,
            kind: crate::types::payments::PaymentJobKind,
            payment_provider: crate::types::payments::PaymentProvider,
        ) -> Result<Option<crate::db::payments::ClaimedPaymentJob>>;
        async fn complete_event_purchase_refund_recovery(
            &self,
            input: &crate::db::payments::CompleteEventPurchaseRefundRecoveryInput,
        ) -> Result<()>;
        async fn complete_external_event_purchase(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_purchase_id: Uuid,
            details: Option<String>,
            notification_attachments: Option<serde_json::Value>,
            notification_template_data: Option<serde_json::Value>,
        ) -> Result<crate::db::payments::CompletedEventPurchase>;
        async fn complete_free_event_purchase(
            &self,
            event_purchase_id: Uuid,
        ) -> Result<crate::db::payments::CompletedEventPurchase>;
        async fn complete_payment_job_recovery(
            &self,
            input: &crate::db::payments::CompletePaymentJobRecoveryInput,
        ) -> Result<()>;
        async fn expire_event_purchase_for_checkout_session(
            &self,
            payment_provider: crate::types::payments::PaymentProvider,
            provider_object_account_id: String,
            provider_session_id: &str,
        ) -> Result<()>;
        async fn finalize_event_purchase_refund(
            &self,
            event_purchase_refund_id: Uuid,
            claim_id: Uuid,
            notification_template_data: serde_json::Value,
            payment_provider: Option<crate::types::payments::PaymentProvider>,
        ) -> Result<()>;
        async fn get_event_purchase_charge_model(
            &self,
            event_purchase_id: Uuid,
        ) -> Result<crate::types::payments::EventPurchaseChargeModel>;
        async fn get_event_purchase_notification_context(
            &self,
            group_id: Uuid,
            event_purchase_id: Uuid,
        ) -> Result<Option<crate::db::payments::EventPurchaseNotificationContext>>;
        async fn get_event_purchase_refund(
            &self,
            event_purchase_id: Uuid,
        ) -> Result<crate::db::payments::EventPurchaseRefund>;
        async fn get_event_purchase_refund_recovery_context(
            &self,
            group_id: Uuid,
            event_purchase_id: Uuid,
        ) -> Result<crate::db::payments::EventPurchaseRefundRecoveryContext>;
        async fn get_event_purchase_summary(
            &self,
            event_purchase_id: Uuid,
        ) -> Result<crate::types::payments::EventPurchaseSummary>;
        async fn get_payment_provider_tax_location(
            &self,
            payment_provider: crate::types::payments::PaymentProvider,
            connected_seller_id: &str,
            fingerprint: &str,
        ) -> Result<Option<String>>;
        async fn get_user_purchase_document_context(
            &self,
            user_id: Uuid,
            event_purchase_id: Uuid,
            event_purchase_credit_note_id: Option<Uuid>,
        ) -> Result<Option<crate::db::payments::UserPurchaseDocumentContext>>;
        async fn prepare_event_checkout_purchase(
            &self,
            community_id: Uuid,
            input: &crate::db::payments::PrepareEventCheckoutPurchaseInput,
        ) -> Result<crate::db::payments::PrepareEventCheckoutPurchaseResult>;
        async fn queue_event_refund_request_approval(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_purchase_id: Uuid,
            review_note: Option<String>,
        ) -> Result<()>;
        async fn reconcile_event_purchase_for_checkout_session(
            &self,
            input: &crate::db::payments::ReconcileEventPurchaseForCheckoutSessionInput,
        ) -> Result<crate::db::payments::ReconcileEventPurchaseResult>;
        async fn reconcile_next_event_enrollment(
            &self,
            payment_provider: Option<crate::types::payments::PaymentProvider>,
        ) -> Result<Option<crate::types::event::EventEnrollmentReconciliationOutcome>>;
        async fn record_event_purchase_application_fee_adjustment_succeeded(
            &self,
            adjustment_id: Uuid,
            claim_id: Uuid,
            provider_application_fee_refund_id: String,
        ) -> Result<()>;
        async fn record_event_purchase_credit_note_succeeded(
            &self,
            credit_note_id: Uuid,
            claim_id: Uuid,
            provider_credit_note_id: String,
            provider_hosted_url: Option<String>,
            provider_pdf_url: Option<String>,
        ) -> Result<()>;
        async fn record_event_purchase_refund_pending(
            &self,
            event_purchase_refund_id: Uuid,
            expected_idempotency_key: String,
            provider_refund_id: String,
            expected_claim_id: Option<Uuid>,
        ) -> Result<crate::db::payments::EventPurchaseRefund>;
        async fn record_event_purchase_refund_succeeded(
            &self,
            event_purchase_refund_id: Uuid,
            expected_idempotency_key: String,
            provider_refund_id: String,
            expected_claim_id: Option<Uuid>,
        ) -> Result<crate::db::payments::EventPurchaseRefund>;
        async fn record_event_purchase_refund_terminal_failed(
            &self,
            event_purchase_refund_id: Uuid,
            expected_idempotency_key: String,
            provider_refund_id: String,
            failure_message: String,
            expected_claim_id: Option<Uuid>,
        ) -> Result<()>;
        async fn record_payment_job_failure(
            &self,
            payment_job_id: Uuid,
            claim_id: Uuid,
            failure_message: String,
        ) -> Result<()>;
        async fn reject_event_refund_request(
            &self,
            actor_user_id: Uuid,
            group_id: Uuid,
            event_purchase_id: Uuid,
            review_note: String,
        ) -> Result<crate::db::payments::CompletedEventPurchase>;
        async fn request_event_refund(
            &self,
            community_id: Uuid,
            event_id: Uuid,
            user_id: Uuid,
            requested_reason: Option<String>,
            notification_template_data: serde_json::Value,
        ) -> Result<()>;
        async fn requeue_payment_job(&self, group_id: Uuid, payment_job_id: Uuid) -> Result<()>;
        async fn requeue_stale_payment_job_claims(&self) -> Result<i32>;
        async fn sync_external_payments_config(
            &self,
            config: Option<crate::config::ExternalPaymentsConfig>,
        ) -> Result<()>;
        async fn upsert_payment_provider_tax_location(
            &self,
            payment_provider: crate::types::payments::PaymentProvider,
            connected_seller_id: &str,
            fingerprint: &str,
            provider_tax_location_id: &str,
            venue: &crate::types::payments::TicketVenue,
        ) -> Result<()>;
    }

    #[async_trait]
    impl crate::db::site::DBSite for DB {
        async fn get_filters_options(
            &self,
            community_name: Option<String>,
            entity: Option<crate::types::site::explore::Entity>,
        ) -> Result<crate::types::site::explore::FiltersOptions>;
        async fn get_public_event_summary(
            &self,
            event_id: Uuid,
        ) -> Result<Option<crate::types::event::EventSummary>>;
        async fn get_public_group_summary(
            &self,
            group_id: Uuid,
        ) -> Result<Option<crate::types::group::GroupSummary>>;
        async fn get_site_home_stats(&self) -> Result<crate::types::site::SiteHomeStats>;
        async fn get_site_recently_added_groups(
            &self,
        ) -> Result<Vec<crate::types::group::GroupSummary>>;
        async fn get_site_settings(&self) -> Result<crate::types::site::SiteSettings>;
        async fn get_site_stats(&self) -> Result<crate::types::site::stats::SiteStats>;
        async fn get_site_upcoming_events(
            &self,
            event_kinds: Vec<crate::types::event::EventKind>,
        ) -> Result<Vec<crate::types::event::EventSummary>>;
        async fn list_communities(&self) -> Result<Vec<crate::types::community::CommunitySummary>>;
        async fn search_events_minimal(
            &self,
            filters: &crate::types::search::SearchEventsFilters,
            limit: usize,
        ) -> Result<crate::types::search::SearchEventsOutput<
                crate::types::event::EventMinimal,
            >>;
        async fn search_groups_minimal(
            &self,
            filters: &crate::types::search::SearchGroupsFilters,
            limit: usize,
        ) -> Result<crate::types::search::SearchGroupsOutput<
                crate::types::group::GroupMinimal,
            >>;
    }
}

/// Expects one transaction on `db` that rolls back `tx` without committing.
pub(crate) fn expect_rolled_back_transaction(db: &mut MockDB, mut tx: MockDB) {
    tx.expect_commit().never();
    tx.expect_rollback().times(1).returning(|| Ok(()));
    db.expect_begin().times(1).return_once(|| Ok(Box::new(tx)));
}

/// Expects one transaction on `db` that commits `tx` without rolling back.
pub(crate) fn expect_successful_transaction(db: &mut MockDB, mut tx: MockDB) {
    tx.expect_commit().times(1).returning(|| Ok(()));
    tx.expect_rollback().never();
    db.expect_begin().times(1).return_once(|| Ok(Box::new(tx)));
}

/// Expects one site settings read returning the sample settings.
pub(crate) fn expect_site_settings(db: &mut MockDB) {
    db.expect_get_site_settings()
        .times(1)
        .returning(|| Ok(sample_site_settings()));
}

/// Returns a posted inbox message with fresh identifiers.
pub(crate) fn sample_posted_inbox_message() -> PostedInboxMessage {
    PostedInboxMessage {
        group_id: Uuid::new_v4(),
        inbox_conversation_id: Uuid::new_v4(),
        inbox_message_id: Uuid::new_v4(),
    }
}

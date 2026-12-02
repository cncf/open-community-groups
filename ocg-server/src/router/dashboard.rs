//! Dashboard router setup for the OCG server.
//!
//! This module configures the community, group, and user dashboard sub-routers
//! with their respective permission-based middleware layers.

use axum::{
    Router, middleware,
    routing::{delete, get, post, put},
};

use crate::{
    handlers::{auth, dashboard, dashboard::common},
    types::permissions::{CommunityPermission, GroupPermission},
};

use super::State;

/// Sets up the community dashboard router and its routes.
#[allow(clippy::too_many_lines)]
pub(super) fn setup_community_dashboard_router(state: &State) -> Router<State> {
    // Setup authorization middleware helpers
    let check_path_community_permission = |permission| {
        middleware::from_fn_with_state(
            (state.db.clone(), permission),
            auth::middleware::user_has_path_community_permission,
        )
    };
    let check_selected_community_permission = |permission| {
        middleware::from_fn_with_state(
            (state.db.clone(), permission),
            auth::middleware::user_has_selected_community_permission,
        )
    };
    let check_community_dashboard_permission = || {
        middleware::from_fn_with_state(
            state.db.clone(),
            auth::middleware::user_has_community_dashboard_permission,
        )
    };

    // Read-only community dashboard endpoints
    let dashboard_read = Router::new()
        .route("/analytics", get(dashboard::community::analytics::page))
        .route("/contact", get(dashboard::community::contact::page))
        // The recipients preview posts its filters but does not change state
        .route(
            "/contact/recipients",
            post(dashboard::community::contact::recipients),
        )
        .route(
            "/event-categories",
            get(dashboard::community::event_categories::list_page),
        )
        .route(
            "/event-categories/add",
            get(dashboard::community::event_categories::add_page),
        )
        .route(
            "/event-categories/{event_category_id}/update",
            get(dashboard::community::event_categories::update_page),
        )
        .route(
            "/group-categories",
            get(dashboard::community::group_categories::list_page),
        )
        .route(
            "/group-categories/add",
            get(dashboard::community::group_categories::add_page),
        )
        .route(
            "/group-categories/{group_category_id}/update",
            get(dashboard::community::group_categories::update_page),
        )
        .route("/groups", get(dashboard::community::groups::list_page))
        .route("/groups/add", get(dashboard::community::groups::add_page))
        .route(
            "/groups/{group_id}/update",
            get(dashboard::community::groups::update_page),
        )
        .route("/logs", get(dashboard::community::logs::list_page))
        .route(
            "/settings/update",
            get(dashboard::community::settings::update_page),
        )
        .route("/team", get(dashboard::community::team::list_page))
        .route("/regions", get(dashboard::community::regions::list_page))
        .route("/regions/add", get(dashboard::community::regions::add_page))
        .route(
            "/regions/{region_id}/update",
            get(dashboard::community::regions::update_page),
        )
        .route_layer(check_selected_community_permission(
            CommunityPermission::Read,
        ));

    // Community groups management endpoints
    let groups_management = Router::new()
        .route("/groups/add", post(dashboard::community::groups::add))
        .route(
            "/groups/{group_id}/activate",
            put(dashboard::community::groups::activate),
        )
        .route(
            "/groups/{group_id}/deactivate",
            put(dashboard::community::groups::deactivate),
        )
        .route(
            "/groups/{group_id}/delete",
            delete(dashboard::community::groups::delete),
        )
        .route(
            "/groups/{group_id}/update",
            put(dashboard::community::groups::update),
        )
        .route(
            "/notifications",
            post(dashboard::community::contact::send_community_custom_notification),
        )
        .route_layer(check_selected_community_permission(
            CommunityPermission::GroupsWrite,
        ));

    // Community settings management endpoints
    let settings_management = Router::new()
        .route(
            "/settings/update",
            put(dashboard::community::settings::update),
        )
        .route_layer(check_selected_community_permission(
            CommunityPermission::SettingsWrite,
        ));

    // Community taxonomy management endpoints
    let taxonomy_management = Router::new()
        .route(
            "/event-categories/add",
            post(dashboard::community::event_categories::add),
        )
        .route(
            "/event-categories/{event_category_id}/delete",
            delete(dashboard::community::event_categories::delete),
        )
        .route(
            "/event-categories/{event_category_id}/update",
            put(dashboard::community::event_categories::update),
        )
        .route(
            "/group-categories/add",
            post(dashboard::community::group_categories::add),
        )
        .route(
            "/group-categories/{group_category_id}/delete",
            delete(dashboard::community::group_categories::delete),
        )
        .route(
            "/group-categories/{group_category_id}/update",
            put(dashboard::community::group_categories::update),
        )
        .route("/regions/add", post(dashboard::community::regions::add))
        .route(
            "/regions/{region_id}/delete",
            delete(dashboard::community::regions::delete),
        )
        .route(
            "/regions/{region_id}/update",
            put(dashboard::community::regions::update),
        )
        .route_layer(check_selected_community_permission(
            CommunityPermission::TaxonomyWrite,
        ));

    // Community team management endpoints
    let team_management = Router::new()
        .route("/team/add", post(dashboard::community::team::add))
        .route(
            "/team/{user_id}/delete",
            delete(dashboard::community::team::delete),
        )
        .route(
            "/team/{user_id}/role",
            put(dashboard::community::team::update_role),
        )
        .route("/users/search", get(common::search_user))
        .route_layer(check_selected_community_permission(
            CommunityPermission::TeamWrite,
        ));

    // Setup router
    Router::new()
        .route(
            "/",
            get(dashboard::community::home::page)
                .route_layer(check_community_dashboard_permission()),
        )
        .merge(dashboard_read)
        .merge(groups_management)
        .merge(settings_management)
        .merge(taxonomy_management)
        .merge(team_management)
        .route(
            "/{community_id}/select",
            put(dashboard::community::select_community)
                .route_layer(check_path_community_permission(CommunityPermission::Read)),
        )
}

/// Sets up the group dashboard router and its routes.
#[allow(clippy::too_many_lines)]
pub(super) fn setup_group_dashboard_router(state: &State) -> Router<State> {
    // Setup authorization middleware helpers
    let check_path_group_community_access = || {
        middleware::from_fn_with_state(
            state.db.clone(),
            auth::middleware::user_has_path_group_community_access,
        )
    };
    let check_path_group_permission = |permission| {
        middleware::from_fn_with_state(
            (state.db.clone(), permission),
            auth::middleware::user_has_path_group_permission,
        )
    };
    let check_selected_group_permission = |permission| {
        middleware::from_fn_with_state(
            (state.db.clone(), permission),
            auth::middleware::user_has_selected_group_permission,
        )
    };

    // Setup permission-bucket subrouters

    // Read-only group dashboard endpoints
    let dashboard_read = Router::new()
        .route("/", get(dashboard::group::home::page))
        .route("/analytics", get(dashboard::group::analytics::page))
        .route("/cohosts", get(dashboard::group::cohosts::list_page))
        .route("/events", get(dashboard::group::events::list_page))
        .route("/events/add", get(dashboard::group::events::add_page))
        .route("/events/search", get(dashboard::group::events::search))
        .route(
            "/events/tax-rates",
            get(dashboard::group::events::tax_rates),
        )
        .route(
            "/events/{event_id}/analytics",
            get(dashboard::group::event_analytics::page),
        )
        .route(
            "/events/{event_id}/attendees",
            get(dashboard::group::attendees::list_page),
        )
        .route(
            "/events/{event_id}/attendees.csv",
            get(dashboard::group::attendees::download_csv),
        )
        .route(
            "/events/{event_id}/attendees-with-answers.csv",
            get(dashboard::group::attendees::download_csv_with_answers),
        )
        .route(
            "/events/{event_id}/invitation-requests",
            get(dashboard::group::invitation_requests::list_page),
        )
        .route(
            "/events/{event_id}/details",
            get(dashboard::group::events::details),
        )
        .route(
            "/events/{event_id}/submissions",
            get(dashboard::group::submissions::list_page),
        )
        .route(
            "/events/{event_id}/surveys",
            get(dashboard::group::surveys::list_page),
        )
        .route(
            "/events/{event_id}/surveys/add",
            get(dashboard::group::surveys::add_page),
        )
        .route(
            "/events/{event_id}/surveys/{event_survey_id}/responses",
            get(dashboard::group::surveys::responses_page),
        )
        .route(
            "/events/{event_id}/surveys/{event_survey_id}/responses.csv",
            get(dashboard::group::surveys::download_csv),
        )
        .route(
            "/events/{event_id}/surveys/{event_survey_id}/responses/{user_id}",
            get(dashboard::group::surveys::response_modal),
        )
        .route(
            "/events/{event_id}/surveys/{event_survey_id}/results",
            get(dashboard::group::surveys::results_page),
        )
        .route(
            "/events/{event_id}/surveys/{event_survey_id}/results/questions/{question_id}/answers",
            get(dashboard::group::surveys::text_answers_modal),
        )
        .route(
            "/events/{event_id}/surveys/{event_survey_id}/update",
            get(dashboard::group::surveys::update_page),
        )
        .route(
            "/events/{event_id}/update",
            get(dashboard::group::events::update_page),
        )
        .route(
            "/events/{event_id}/waitlist",
            get(dashboard::group::waitlist::list_page),
        )
        .route("/logs", get(dashboard::group::logs::list_page))
        .route("/members", get(dashboard::group::members::list_page))
        .route("/refunds", get(dashboard::group::refunds::list_page))
        .route(
            "/settings/update",
            get(dashboard::group::settings::update_page),
        )
        .route("/sponsors", get(dashboard::group::sponsors::list_page))
        .route("/sponsors/add", get(dashboard::group::sponsors::add_page))
        .route(
            "/sponsors/{group_sponsor_id}/update",
            get(dashboard::group::sponsors::update_page),
        )
        .route("/team", get(dashboard::group::team::list_page))
        .route_layer(check_selected_group_permission(GroupPermission::Read));

    // Group badge management endpoints
    let badges_management = Router::new()
        .route("/artwork", get(dashboard::group::badges::artwork_page))
        .route("/awards", get(dashboard::group::badges::awards_page))
        .route(
            "/badges",
            get(dashboard::group::badges::badges_page).post(dashboard::group::badges::add),
        )
        .route(
            "/badges/artwork",
            post(dashboard::group::badges::add_artwork),
        )
        .route(
            "/badges/artwork/{badge_artwork_id}",
            delete(dashboard::group::badges::delete_artwork),
        )
        .route("/badges/award", post(dashboard::group::badges::award))
        .route(
            "/badges/awards/{user_badge_id}/revoke",
            post(dashboard::group::badges::revoke),
        )
        .route("/badges/options", get(dashboard::group::badges::options))
        .route(
            "/badges/{badge_id}",
            put(dashboard::group::badges::update).delete(dashboard::group::badges::delete),
        )
        .route(
            "/events/{event_id}/badges/recipients",
            get(dashboard::group::badges::recipients),
        )
        .route_layer(check_selected_group_permission(
            GroupPermission::BadgesWrite,
        ));

    // Group check-in management endpoints
    let check_ins_management = Router::new()
        .route("/check-in", get(dashboard::group::check_in::list_page))
        .route(
            "/events/{event_id}/attendees/{user_id}/check-in",
            post(dashboard::group::attendees::manual_check_in),
        )
        .route(
            "/events/{event_id}/check-ins/scan",
            post(dashboard::group::check_in::scan),
        )
        .route_layer(check_selected_group_permission(
            GroupPermission::CheckInsWrite,
        ));

    // Group co-hosting response endpoints
    let cohosts_management = Router::new()
        .route(
            "/cohosts/{invitation_id}/approve",
            put(dashboard::group::cohosts::approve),
        )
        .route(
            "/cohosts/{invitation_id}/cancel",
            put(dashboard::group::cohosts::cancel),
        )
        .route(
            "/cohosts/{invitation_id}/reject",
            put(dashboard::group::cohosts::reject),
        )
        .route_layer(check_selected_group_permission(
            GroupPermission::SettingsWrite,
        ));

    // Group events management endpoints
    let events_management = Router::new()
        .route(
            "/admission-offers/{admission_offer_id}/cancel",
            put(dashboard::group::attendees::cancel_event_admission_offer),
        )
        .route("/events/add", post(dashboard::group::events::add))
        .route(
            "/events/cohosts/groups",
            get(dashboard::group::cohosts::group_options),
        )
        .route("/events/preview", post(dashboard::group::events::preview))
        .route(
            "/events/{event_id}/attendees/invite",
            post(dashboard::group::attendees::invite_event_attendee),
        )
        .route(
            "/events/{event_id}/attendees/{user_id}/attendance",
            delete(dashboard::group::attendees::cancel_event_attendee_attendance),
        )
        .route(
            "/events/{event_id}/attendees/{user_id}/invitation-request/accept",
            put(dashboard::group::attendees::accept_invitation_request),
        )
        .route(
            "/events/{event_id}/attendees/{user_id}/invitation-request/reissue",
            put(dashboard::group::attendees::accept_invitation_request),
        )
        .route(
            "/events/{event_id}/attendees/{user_id}/invitation-request/reject",
            put(dashboard::group::attendees::reject_invitation_request),
        )
        .route(
            "/events/{event_id}/automatic-tax/readiness",
            post(dashboard::group::events::automatic_tax_readiness),
        )
        .route(
            "/events/{event_id}/cancel",
            put(dashboard::group::events::cancel),
        )
        .route(
            "/events/{event_id}/delete",
            delete(dashboard::group::events::delete),
        )
        .route(
            "/events/{event_id}/meeting/retry",
            put(dashboard::group::events::retry_meeting_sync),
        )
        .route(
            "/events/{event_id}/publish",
            put(dashboard::group::events::publish),
        )
        .route(
            "/events/{event_id}/purchases/{event_purchase_id}/external-payment",
            post(dashboard::group::attendees::mark_external_payment),
        )
        .route(
            "/events/{event_id}/sessions/{session_id}/meeting/retry",
            put(dashboard::group::events::retry_session_meeting_sync),
        )
        .route(
            "/events/{event_id}/submissions/{cfs_submission_id}",
            put(dashboard::group::submissions::update),
        )
        .route(
            "/events/{event_id}/surveys/add",
            post(dashboard::group::surveys::add),
        )
        .route(
            "/events/{event_id}/surveys/{event_survey_id}/delete",
            delete(dashboard::group::surveys::delete),
        )
        .route(
            "/events/{event_id}/surveys/{event_survey_id}/status",
            put(dashboard::group::surveys::change_status),
        )
        .route(
            "/events/{event_id}/surveys/{event_survey_id}/update",
            put(dashboard::group::surveys::update),
        )
        .route(
            "/events/{event_id}/unpublish",
            put(dashboard::group::events::unpublish),
        )
        .route(
            "/events/{event_id}/update",
            put(dashboard::group::events::update),
        )
        .route(
            "/notifications/{event_id}",
            post(dashboard::group::attendees::send_event_custom_notification),
        )
        .route(
            "/payment-jobs/{payment_job_id}/retry",
            put(dashboard::group::refunds::retry_payment_job),
        )
        .route(
            "/payment-jobs/recovery",
            put(dashboard::group::refunds::complete_payment_job_recovery),
        )
        .route(
            "/refunds/{event_purchase_id}/approve",
            put(dashboard::group::attendees::approve_refund_request),
        )
        .route(
            "/refunds/{event_purchase_id}/reject",
            put(dashboard::group::attendees::reject_refund_request),
        )
        .route(
            "/refunds/recovery",
            put(dashboard::group::refunds::complete_refund_recovery),
        )
        .route("/users/search", get(common::search_user))
        .route_layer(check_selected_group_permission(
            GroupPermission::EventsWrite,
        ));

    // Group inbox endpoints
    let inbox_management = Router::new()
        .route("/inbox", get(dashboard::group::inbox::list_page))
        .route(
            "/inbox/{inbox_conversation_id}",
            get(dashboard::group::inbox::conversation_page),
        )
        .route(
            "/inbox/{inbox_conversation_id}/close",
            put(dashboard::group::inbox::close),
        )
        .route(
            "/inbox/{inbox_conversation_id}/mark-spam",
            put(dashboard::group::inbox::mark_spam),
        )
        .route(
            "/inbox/{inbox_conversation_id}/replies",
            post(dashboard::group::inbox::reply),
        )
        .route(
            "/inbox/{inbox_conversation_id}/unmark-spam",
            put(dashboard::group::inbox::unmark_spam),
        )
        .route_layer(check_selected_group_permission(GroupPermission::InboxWrite));

    // Group member management endpoints
    let members_management = Router::new()
        .route(
            "/notifications",
            post(dashboard::group::members::send_group_custom_notification),
        )
        .route_layer(check_selected_group_permission(
            GroupPermission::MembersWrite,
        ));

    // Group settings management endpoints
    let settings_management = Router::new()
        .route("/settings/update", put(dashboard::group::settings::update))
        .route_layer(check_selected_group_permission(
            GroupPermission::SettingsWrite,
        ));

    // Group sponsor management endpoints
    let sponsors_management = Router::new()
        .route("/sponsors/add", post(dashboard::group::sponsors::add))
        .route(
            "/sponsors/{group_sponsor_id}/delete",
            delete(dashboard::group::sponsors::delete),
        )
        .route(
            "/sponsors/{group_sponsor_id}/featured",
            put(dashboard::group::sponsors::update_featured),
        )
        .route(
            "/sponsors/{group_sponsor_id}/update",
            put(dashboard::group::sponsors::update),
        )
        .route_layer(check_selected_group_permission(
            GroupPermission::SponsorsWrite,
        ));

    // Group team management endpoints
    let team_management = Router::new()
        .route("/team/add", post(dashboard::group::team::add))
        .route(
            "/team/{user_id}/delete",
            delete(dashboard::group::team::delete),
        )
        .route(
            "/team/{user_id}/role",
            put(dashboard::group::team::update_role),
        )
        .route_layer(check_selected_group_permission(GroupPermission::TeamWrite));

    // Setup router
    Router::new()
        .merge(dashboard_read)
        .merge(badges_management)
        .merge(check_ins_management)
        .merge(cohosts_management)
        .merge(events_management)
        .merge(inbox_management)
        .merge(members_management)
        .merge(settings_management)
        .merge(sponsors_management)
        .merge(team_management)
        .route(
            "/{group_id}/select",
            put(dashboard::group::select_group)
                .route_layer(check_path_group_permission(GroupPermission::Read)),
        )
        .route(
            "/community/{community_id}/select",
            put(dashboard::group::select_community)
                .route_layer(check_path_group_community_access()),
        )
}

/// Sets up the user dashboard router and its routes.
#[allow(clippy::too_many_lines)]
pub(super) fn setup_user_dashboard_router() -> Router<State> {
    // Setup router
    Router::new()
        // Home endpoints
        .route("/", get(dashboard::user::home::page))
        // Badges endpoints
        .route("/badges/order", put(dashboard::user::badges::update_order))
        .route(
            "/badges/{user_badge_id}",
            delete(dashboard::user::badges::revoke),
        )
        .route(
            "/badges/{user_badge_id}/export",
            get(dashboard::user::badges::export),
        )
        .route(
            "/badges/{user_badge_id}/listing",
            put(dashboard::user::badges::update_listing),
        )
        // Check-in endpoints
        .route(
            "/check-in/{event_id}/qr-code",
            get(dashboard::user::check_in::qr_code),
        )
        // Events endpoints
        .route("/events", get(dashboard::user::events::list_page))
        .route(
            "/events/{community_name}/{event_id}/attendance",
            delete(dashboard::user::events::cancel_attendance),
        )
        .route(
            "/events/{community_name}/{event_id}/registration-answers",
            put(dashboard::user::events::submit_registration_answers),
        )
        // Groups endpoints
        .route("/groups", get(dashboard::user::groups::list_page))
        .route(
            "/groups/{community_name}/{group_id}/membership",
            delete(dashboard::user::groups::leave_group),
        )
        // Inbox endpoints
        .route("/inbox", get(dashboard::user::inbox::list_page))
        .route(
            "/inbox/{inbox_conversation_id}",
            get(dashboard::user::inbox::conversation_page),
        )
        .route(
            "/inbox/{inbox_conversation_id}/messages",
            post(dashboard::user::inbox::send_message),
        )
        // Invitations endpoints
        .route(
            "/invitations/community/{community_id}/accept",
            put(dashboard::user::invitations::accept_community_team_invitation),
        )
        .route(
            "/invitations/community/{community_id}/reject",
            put(dashboard::user::invitations::reject_community_team_invitation),
        )
        .route(
            "/invitations/event-offers/{admission_offer_id}/decline",
            put(dashboard::user::invitations::decline_event_admission_offer),
        )
        .route(
            "/invitations/group/{group_id}/accept",
            put(dashboard::user::invitations::accept_group_team_invitation),
        )
        .route(
            "/invitations/group/{group_id}/reject",
            put(dashboard::user::invitations::reject_group_team_invitation),
        )
        // Logs endpoints
        .route("/logs", get(dashboard::user::logs::list_page))
        // Notifications endpoints
        .route(
            "/notifications/group-options",
            get(dashboard::user::notifications::group_options),
        )
        .route(
            "/notifications/muted-groups",
            get(dashboard::user::notifications::muted_groups),
        )
        .route(
            "/notifications/muted-groups/{group_id}",
            put(dashboard::user::notifications::mute_group)
                .delete(dashboard::user::notifications::unmute_group),
        )
        .route(
            "/notifications/preferences",
            put(dashboard::user::notifications::update_preferences),
        )
        // Purchases endpoints
        .route("/purchases", get(dashboard::user::purchases::list_page))
        .route(
            "/purchases/{event_purchase_id}/credit-notes/{event_purchase_credit_note_id}",
            get(dashboard::user::purchases::credit_note_document),
        )
        .route(
            "/purchases/{event_purchase_id}/invoice",
            get(dashboard::user::purchases::invoice_document),
        )
        // Session proposals endpoints
        .route(
            "/session-proposals",
            get(dashboard::user::session_proposals::list_page)
                .post(dashboard::user::session_proposals::add),
        )
        .route(
            "/session-proposals/{session_proposal_id}",
            put(dashboard::user::session_proposals::update)
                .delete(dashboard::user::session_proposals::delete),
        )
        .route(
            "/session-proposals/{session_proposal_id}/co-speaker-invitation/accept",
            put(dashboard::user::session_proposals::accept_co_speaker_invitation),
        )
        .route(
            "/session-proposals/{session_proposal_id}/co-speaker-invitation/reject",
            put(dashboard::user::session_proposals::reject_co_speaker_invitation),
        )
        // Submissions endpoints
        .route("/submissions", get(dashboard::user::submissions::list_page))
        .route(
            "/submissions/{cfs_submission_id}/resubmit",
            put(dashboard::user::submissions::resubmit),
        )
        .route(
            "/submissions/{cfs_submission_id}/withdraw",
            put(dashboard::user::submissions::withdraw),
        )
        // Surveys endpoints
        .route("/surveys", get(dashboard::user::surveys::list_page))
        .route(
            "/surveys/{event_survey_id}",
            get(dashboard::user::surveys::survey_modal),
        )
        .route(
            "/surveys/{event_survey_id}/response",
            put(dashboard::user::surveys::submit_response),
        )
        // Users search endpoints
        .route("/users/search", get(common::search_user))
}

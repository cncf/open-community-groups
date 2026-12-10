//! Shared sample data builders for domain types, used by tests across layers.

use std::collections::BTreeMap;

use chrono::{Duration, NaiveDate, TimeZone, Utc};
use chrono_tz::UTC;
use uuid::Uuid;

use crate::types::{
    badges::{BadgeInput, BadgeSnapshot, BadgeSnapshotIssuer, UserBadge},
    community::{CommunityRole, CommunitySummary},
    dashboard::{
        community::team::CommunityTeamMember,
        group::{
            attendees::Attendee,
            event_analytics::{
                EventAdmissionOfferCount, EventAdmissionOfferOutcome, EventAnalytics,
                EventAnalyticsContext, EventAnalyticsMarker, EventAnalyticsMarkerKind,
                EventAnalyticsRange, EventAudienceStats, EventCheckInStats, EventDiscountCodeUsage,
                EventEnrollmentStats, EventInvitationRequestCounts, EventRegistrationPathCounts,
                EventRegistrationsDailySeries, EventSurveyResponseStats, EventSurveysStats,
                EventTicketTypeUsage, EventTicketsStats, EventTrafficStats, EventUtmCombination,
                EventUtmDimension, EventUtmStats, EventUtmValue, EventViewsDailySeries,
                RegistrationSeriesKind, ViewsSeriesKind,
            },
            events::EventInput,
            invitation_requests::InvitationRequest,
            surveys::{EventSurveyFull, EventSurveySummary},
            team::GroupTeamMember,
        },
        user::{
            events::{UserEvent, UserEventRole},
            invitations::{CommunityTeamInvitation, EventInvitation, GroupTeamInvitation},
            session_proposals::{
                SessionProposal as UserSessionProposal,
                SessionProposalLevel as UserSessionProposalLevel,
            },
            submissions::CfsSubmission as UserCfsSubmission,
            surveys::{UserEventSurvey, UserEventSurveyItem},
        },
    },
    event::{
        CfsSessionProposal, EventAdmissionOfferSource, EventAdmissionOfferStatus, EventCohostGroup,
        EventEnrollmentState, EventEnrollmentStatus, EventFull, EventKind, EventMinimal,
        EventSummary,
    },
    event_survey::{EventSurveyAudience, EventSurveyState},
    group::{
        GroupCategory, GroupFull, GroupMinimal, GroupRegion, GroupRole, GroupSponsor, GroupSummary,
    },
    inbox::{
        InboxConversation, InboxConversationStatus, InboxConversationSummary, InboxEvent,
        InboxMessage, InboxMessageKind,
    },
    notifications::CustomNotificationContent,
    payments::{EventPurchaseStatus, EventPurchaseSummary, GroupPaymentRecipient, PaymentProvider},
    questionnaire::{
        QuestionnaireOption, QuestionnaireOptionCount, QuestionnaireQuestion,
        QuestionnaireQuestionBreakdown, QuestionnaireQuestionKind,
    },
    site::{SiteSettings, Theme},
    user::{User, UserSearchResult, UserSummary},
    utm::EventUtmAllowlist,
};

/// Sample attendee used in dashboard group home tests.
pub(crate) fn sample_attendee() -> Attendee {
    let user_id = Uuid::new_v4();

    Attendee {
        can_receive_attendee_email: true,
        checked_in: true,
        created_at: Utc.with_ymd_and_hms(2024, 1, 1, 12, 0, 0).unwrap(),
        email: "attendee@example.test".to_string(),
        enrollment_status:
            crate::types::dashboard::group::attendees::AttendeeEnrollmentStatus::Confirmed,
        manually_invited: false,
        user: sample_dashboard_user_profile(
            user_id,
            "attendee",
            Some("Event Attendee"),
            Some("https://example.test/avatar.png"),
            Some("Engineer"),
            Some("Example"),
        ),

        admission_offer_id: None,
        admission_offer_source: None,
        admission_offer_status: None,
        amount_minor: None,
        charge_model: None,
        checked_in_at: Some(Utc.with_ymd_and_hms(2024, 1, 1, 13, 0, 0).unwrap()),
        completed_at: None,
        currency_code: None,
        discount_code: None,
        event_purchase_id: None,
        event_ticket_type_id: None,
        external_payment_deadline: None,
        external_payment_details: None,
        external_payment_marked_by: None,
        external_payment_reference: None,
        externally_paid: false,
        offer_expires_at: None,
        refund_payment_job_id: None,
        refund_progress: None,
        refund_request_status: None,
        registration_answers: None,
        ticket_title: None,
    }
}

/// Sample badge definition form fixture.
pub(crate) fn sample_badge_input() -> BadgeInput {
    BadgeInput {
        criteria: "Attend the event".to_string(),
        description: "Recognizes participation".to_string(),
        image_file_name: "badge.png".to_string(),
        name: "Participant".to_string(),
    }
}

/// Sample community invitation for dashboard user tests.
pub(crate) fn sample_community_invitation(community_id: Uuid) -> CommunityTeamInvitation {
    CommunityTeamInvitation {
        community_display_name: "Test Community".to_string(),
        community_id,
        community_name: "test-community".to_string(),
        role: CommunityRole::Admin,
        role_display_name: "Admin".to_string(),
        created_at: Utc.with_ymd_and_hms(2024, 1, 1, 0, 0, 0).unwrap(),
    }
}

/// Sample community summary used across tests.
pub(crate) fn sample_community_summary(community_id: Uuid) -> CommunitySummary {
    CommunitySummary {
        banner_mobile_url: "https://example.test/banner_mobile.png".to_string(),
        banner_url: "https://example.test/banner.png".to_string(),
        community_id,
        display_name: "Test".to_string(),
        logo_url: "/static/images/placeholder_cncf.png".to_string(),
        name: "test".to_string(),
        ad_banner_link_url: None,
        ad_banner_url: None,
        banner_dark_url: None,
        banner_mobile_dark_url: None,
        logo_dark_url: None,
        og_image_url: None,
    }
}

/// Sample community team member entry.
pub(crate) fn sample_community_team_member(accepted: bool) -> CommunityTeamMember {
    CommunityTeamMember {
        accepted,
        role: Some(CommunityRole::Admin),
        user_id: Uuid::new_v4(),
        username: "team-member".to_string(),

        company: Some("Example".to_string()),
        name: Some("Team Member".to_string()),
        photo_url: Some("https://example.test/photo.png".to_string()),
        title: Some("Organizer".to_string()),
    }
}

/// Sample custom notification content.
pub(crate) fn sample_custom_notification_content(
    subject: &str,
    body: &str,
) -> CustomNotificationContent {
    CustomNotificationContent {
        body: body.to_string(),
        subject: subject.to_string(),
    }
}

/// Sample public user profile payload used by dashboard row fixtures.
pub(crate) fn sample_dashboard_user_profile(
    user_id: Uuid,
    username: &str,
    name: Option<&str>,
    photo_url: Option<&str>,
    title: Option<&str>,
    company: Option<&str>,
) -> User {
    User {
        user_id,
        username: username.to_string(),

        bio: None,
        bluesky_url: None,
        company: company.map(str::to_string),
        facebook_url: None,
        github_url: None,
        linkedin_url: None,
        name: name.map(str::to_string),
        photo_url: photo_url.map(str::to_string),
        provider: None,
        title: title.map(str::to_string),
        twitter_url: None,
        website_url: None,
    }
}

/// Sample event enrollment state with the given status.
pub(crate) fn sample_enrollment_state(status: EventEnrollmentStatus) -> EventEnrollmentState {
    EventEnrollmentState {
        is_checked_in: false,
        status,

        admission_offer_id: None,
        event_ticket_type_id: None,
        external_payment: None,
        manually_invited: false,
        purchase_amount_minor: None,
        purchase_charge_model: None,
        refund_rejection_reason: None,
        refund_request_status: None,
        resume_checkout_url: None,
    }
}

/// Sample analytics of a past paid event used across tests.
#[allow(clippy::too_many_lines)]
pub(crate) fn sample_event_analytics() -> EventAnalytics {
    let day_series = |counts: [i64; 3]| {
        ["2024-03-08", "2024-03-09", "2024-03-10"]
            .into_iter()
            .zip(counts)
            .map(|(day, count)| (day.to_string(), count))
            .collect::<Vec<_>>()
    };

    EventAnalytics {
        audience: EventAudienceStats {
            questions: vec![QuestionnaireQuestionBreakdown {
                kind: QuestionnaireQuestionKind::SingleSelect,
                options: vec![QuestionnaireOptionCount {
                    count: 3,
                    label: "Developer".to_string(),
                    option_id: Uuid::from_u128(11),
                }],
                position: 1,
                prompt: "Role".to_string(),
                question_id: Uuid::from_u128(10),
                respondents: 3,
                selections: 3,
            }],
            window_end_capped: false,
            window_end_inferred: true,
            window_start_inferred: true,

            members_joined_in_window: Some(4),
            members_joined_in_window_registered: Some(2),
            new_attendees: Some(3),
            returning_attendees: Some(1),
            window_ends_at: Some(Utc.with_ymd_and_hms(2024, 3, 10, 19, 0, 0).unwrap()),
            window_starts_at: Some(Utc.with_ymd_and_hms(2024, 3, 8, 10, 0, 0).unwrap()),
        },
        check_ins: EventCheckInStats {
            bin_minutes: 15,
            bins: vec![(1_710_087_300_000, 1), (1_710_088_200_000, 2)],
            outside_range: 0,
        },
        enrollment: EventEnrollmentStats {
            admission_offers: vec![EventAdmissionOfferCount {
                count: 1,
                outcome: EventAdmissionOfferOutcome::DeadlinePassed,
                source: EventAdmissionOfferSource::Waitlist,
            }],
            cancellations: 1,
            checked_in: 3,
            invitation_requests: EventInvitationRequestCounts {
                accepted: 1,
                pending: 0,
                rejected: 0,
            },
            registrations: 4,
            registrations_by_path: EventRegistrationPathCounts {
                approval: 0,
                direct: 3,
                organizer_invitation: 0,
                unknown: 0,
                waitlist: 1,
            },
            waitlist: 2,
        },
        event: EventAnalyticsContext {
            canceled: false,
            is_paid: true,
            published: true,
            timezone: chrono_tz::Europe::Madrid,

            capacity: Some(10),
            ends_at: Some(Utc.with_ymd_and_hms(2024, 3, 10, 19, 0, 0).unwrap()),
            published_at: Some(Utc.with_ymd_and_hms(2024, 3, 8, 10, 0, 0).unwrap()),
            registration_ends_at: None,
            registration_starts_at: None,
            starts_at: Some(Utc.with_ymd_and_hms(2024, 3, 10, 17, 0, 0).unwrap()),
        },
        markers: vec![EventAnalyticsMarker {
            kind: EventAnalyticsMarkerKind::Published,
            ts: Utc.with_ymd_and_hms(2024, 3, 8, 10, 0, 0).unwrap(),
        }],
        markers_announcements_omitted: 0,
        surveys: EventSurveysStats {
            surveys: vec![EventSurveyResponseStats {
                eligible_count: 4,
                eligible_respondents_count: 3,
                event_survey_id: Uuid::from_u128(30),
                responses_count: 3,
                state: EventSurveyState::Closed,
                title: "Feedback".to_string(),
            }],
            total_eligible_count: 4,
            total_eligible_respondents_count: 3,
        },
        traffic: EventTrafficStats {
            attribution_consistent: true,
            registrations_baseline: 0,
            registrations_by_ticket_type_per_day: vec![EventRegistrationsDailySeries {
                kind: RegistrationSeriesKind::TicketType,
                series: day_series([1, 2, 1]),

                event_ticket_type_id: Some(Uuid::from_u128(20)),
                order: Some(1),
                title: Some("General".to_string()),
            }],
            registrations_running_total: day_series([1, 3, 4]),
            views_after_end: 3,
            views_before_start: 2,
            views_by_source_per_day: vec![
                EventViewsDailySeries {
                    kind: ViewsSeriesKind::Source,
                    series: day_series([4, 0, 0]),

                    source: Some("newsletter".to_string()),
                },
                EventViewsDailySeries {
                    kind: ViewsSeriesKind::Untagged,
                    series: day_series([6, 5, 0]),

                    source: None,
                },
            ],
            views_total: 20,
        },
        utm: EventUtmStats {
            by_campaign: EventUtmDimension {
                not_specified: 4,
                remainder_count: 0,
                remainder_views: 0,
                values: vec![],
            },
            by_medium: EventUtmDimension {
                not_specified: 0,
                remainder_count: 0,
                remainder_views: 0,
                values: vec![EventUtmValue {
                    value: "email".to_string(),
                    views: 4,
                }],
            },
            by_source: EventUtmDimension {
                not_specified: 0,
                remainder_count: 0,
                remainder_views: 0,
                values: vec![EventUtmValue {
                    value: "newsletter".to_string(),
                    views: 4,
                }],
            },
            combinations: vec![EventUtmCombination {
                first_day: NaiveDate::from_ymd_opt(2024, 3, 8).unwrap(),
                last_day: NaiveDate::from_ymd_opt(2024, 3, 8).unwrap(),
                views: 4,

                utm_campaign: None,
                utm_medium: Some("email".to_string()),
                utm_source: Some("newsletter".to_string()),
            }],
            combinations_remainder_views: 0,
            combinations_total_count: 1,
            tagged_views: 4,
        },

        range: Some(EventAnalyticsRange {
            end_day: NaiveDate::from_ymd_opt(2024, 3, 10).unwrap(),
            start_day: NaiveDate::from_ymd_opt(2024, 3, 8).unwrap(),
        }),
        tickets: Some(EventTicketsStats {
            discount_codes: vec![EventDiscountCodeUsage {
                active: true,
                code: "SAVE10".to_string(),
                event_discount_code_id: Uuid::from_u128(30),
                redemptions: 2,
                title: "Save ten".to_string(),

                available: Some(8),
                total_available: Some(10),
            }],
            ticket_types: vec![EventTicketTypeUsage {
                active: true,
                allocated: 5,
                event_ticket_type_id: Uuid::from_u128(20),
                order: 1,
                remaining: 5,
                seats_total: 10,
                sold: 4,
                title: "General".to_string(),
            }],
        }),
    }
}

/// Sample group credited as an event co-host.
pub(crate) fn sample_event_cohost_group(group_id: Uuid, name: &str) -> EventCohostGroup {
    EventCohostGroup {
        community_display_name: "Cohost Community".to_string(),
        community_name: "cohost-community".to_string(),
        group_id,
        logo_url: "https://example.test/cohost.png".to_string(),
        name: name.to_string(),
        slug: format!("cohost-{}", &group_id.simple().to_string()[..7]),

        logo_dark_url: None,
        slug_pretty: None,
    }
}

/// Sample event form payload submitted from the dashboard.
pub(crate) fn sample_event_form() -> EventInput {
    EventInput {
        category_id: Uuid::new_v4(),
        description: "Event description".to_string(),
        kind_id: "virtual".to_string(),
        name: "Sample Event".to_string(),
        timezone: "UTC".to_string(),

        banner_url: Some("https://example.test/banner.png".to_string()),
        capacity: Some(100),
        description_short: Some("Short".to_string()),
        waitlist_enabled: Some(false),
        ..Default::default()
    }
}

/// Sample full event with hosts, sponsors, and schedule.
pub(crate) fn sample_event_full(community_id: Uuid, event_id: Uuid, group_id: Uuid) -> EventFull {
    let starts_at = Utc::now() + Duration::hours(1);
    let mut sessions = BTreeMap::new();
    sessions.insert(starts_at.date_naive(), Vec::new());

    EventFull {
        canceled: false,
        category_name: "Cloud Native".to_string(),
        community: sample_community_summary(community_id),
        created_at: Utc::now(),
        description: "A detailed event description".to_string(),
        event_id,
        group: sample_group_summary(group_id),
        hosts: vec![sample_template_user()],
        kind: EventKind::InPerson,
        logo_url: "https://example.test/logo.png".to_string(),
        name: "Test Event".to_string(),
        organizers: vec![sample_template_user()],
        published: true,
        sessions,
        slug: "abc1234".to_string(),
        timezone: UTC,

        banner_url: Some("https://example.test/banner.png".to_string()),
        capacity: Some(100),
        description_short: Some("A test event".to_string()),
        ends_at: Some(starts_at + Duration::hours(1)),
        latitude: Some(37.0),
        longitude: Some(-122.0),
        starts_at: Some(starts_at),
        venue_address: Some("123 Main St".to_string()),
        venue_city: Some("San Francisco".to_string()),
        venue_country_code: Some("US".to_string()),
        venue_country_name: Some("United States".to_string()),
        venue_name: Some("Main Venue".to_string()),
        venue_state_code: Some("CA".to_string()),
        venue_state_name: Some("California".to_string()),
        waitlist_count: 0,
        waitlist_enabled: false,
        ..Default::default()
    }
}

/// Sample pending organizer invitation to an event used across tests.
pub(crate) fn sample_event_invitation(event_id: Uuid) -> EventInvitation {
    EventInvitation {
        admission_offer_id: Uuid::new_v4(),
        admission_offer_source: EventAdmissionOfferSource::OrganizerInvitation,
        admission_offer_status: EventAdmissionOfferStatus::Pending,
        community_display_name: "Test Community".to_string(),
        community_name: "test-community".to_string(),
        created_at: Utc.with_ymd_and_hms(2024, 1, 1, 12, 0, 0).unwrap(),
        event_id,
        event_name: "Test Event".to_string(),
        event_ticket_type_id: Uuid::new_v4(),
        expires_at: Utc.with_ymd_and_hms(2024, 1, 2, 12, 0, 0).unwrap(),
        group_name: "Test Group".to_string(),
        is_simple_rsvp: false,
        ticket_title: "General admission".to_string(),
        timezone: UTC,

        amount_minor: None,
        currency_code: None,
        external_payment: None,
        registration_answers: None,
        registration_questions: vec![],
        resume_checkout_url: None,
        starts_at: Some(Utc.with_ymd_and_hms(2024, 2, 1, 12, 0, 0).unwrap()),
    }
}

/// Sample minimal event drawn on the explore map and calendar.
pub(crate) fn sample_event_minimal(event_id: Uuid) -> EventMinimal {
    let starts_at = Utc.with_ymd_and_hms(2030, 1, 10, 18, 0, 0).unwrap();
    EventMinimal {
        community_name: "test-community".to_string(),
        event_id,
        group_slug: "def5678".to_string(),
        name: "Sample Minimal Event".to_string(),
        slug: "ghi9abc".to_string(),

        ends_at: Some(starts_at + Duration::hours(2)),
        group_slug_pretty: None,
        latitude: Some(42.3601),
        longitude: Some(-71.0589),
        starts_at: Some(starts_at),
    }
}

/// Sample purchase of a USD 25.00 general admission ticket in the given
/// status.
pub(crate) fn sample_event_purchase_summary(
    event_purchase_id: Uuid,
    status: EventPurchaseStatus,
) -> EventPurchaseSummary {
    EventPurchaseSummary {
        amount_minor: 2_500,
        event_purchase_id,
        status,
        ticket_title: "General admission".to_string(),

        currency_code: Some("USD".to_string()),
        ..EventPurchaseSummary::default()
    }
}

/// Sample event summary used in listings.
pub(crate) fn sample_event_summary(event_id: Uuid) -> EventSummary {
    let starts_at = Utc::now() + Duration::hours(1);
    EventSummary {
        attendee_approval_required: false,
        canceled: false,
        cohosts: vec![],
        community_display_name: "Test Community".to_string(),
        community_name: "test-community".to_string(),
        event_id,
        group_category_name: "Meetup".to_string(),
        group_name: "Test Group".to_string(),
        group_slug: "def5678".to_string(),
        has_external_payment: false,
        has_registration_questions: false,
        has_related_events: false,
        has_ticket_types: true,
        kind: EventKind::Virtual,
        logo_url: "https://example.test/logo.png".to_string(),
        name: "Sample Event".to_string(),
        published: true,
        slug: "ghi9abc".to_string(),
        test_event: false,
        timezone: UTC,

        attendee_count: None,
        capacity: None,
        created_by_display_name: None,
        created_by_username: None,
        delete_eligibility: None,
        description_short: Some("A brief summary of the sample event".to_string()),
        ends_at: Some(starts_at + Duration::hours(2)),
        event_series_id: None,
        group_slug_pretty: None,
        latitude: Some(42.3601),
        logo_dark_url: None,
        longitude: Some(-71.0589),
        meeting_join_instructions: None,
        meeting_join_url: Some("https://example.test/meeting".to_string()),
        meeting_password: None,
        meeting_provider: None,
        payment_currency_code: None,
        pending_cohosts_count: None,
        registration_ends_at: None,
        registration_starts_at: None,
        remaining_capacity: None,
        starts_at: Some(starts_at),
        ticket_types: None,
        venue_address: Some("456 Sample Rd".to_string()),
        venue_city: Some("Boston".to_string()),
        venue_country_code: Some("US".to_string()),
        venue_country_name: Some("United States".to_string()),
        venue_name: Some("Sample Venue".to_string()),
        venue_state_code: Some("MA".to_string()),
        venue_state_name: Some("Massachusetts".to_string()),
        venue_zip_code: Some("02101".to_string()),
        waitlist_count: 0,
        waitlist_enabled: false,
    }
}

/// Sample event survey with one free-text and one single-select question.
pub(crate) fn sample_event_survey_full(event_survey_id: Uuid) -> EventSurveyFull {
    EventSurveyFull {
        created_at: Utc.with_ymd_and_hms(2099, 5, 1, 9, 0, 0).unwrap(),
        questions: vec![
            sample_survey_question(Uuid::from_u128(0x5d01)),
            QuestionnaireQuestion {
                id: Uuid::from_u128(0x5d02),
                kind: QuestionnaireQuestionKind::SingleSelect,
                prompt: "How would you rate the sessions?".to_string(),
                required: true,

                options: vec![QuestionnaireOption {
                    id: Uuid::from_u128(0x5e01),
                    label: "Excellent".to_string(),
                }],
            },
        ],
        summary: EventSurveySummary {
            questions_count: 2,
            ..sample_event_survey_summary(event_survey_id, EventSurveyState::Draft)
        },

        closed_at: None,
        description: Some("Tell us how it went.".to_string()),
        opens_at: None,
        updated_at: None,
    }
}

/// Sample event survey summary in the given state.
pub(crate) fn sample_event_survey_summary(
    event_survey_id: Uuid,
    state: EventSurveyState,
) -> EventSurveySummary {
    EventSurveySummary {
        anonymous: true,
        anonymous_locked: false,
        audience: EventSurveyAudience::Confirmed,
        closed_manually: false,
        eligible_count: 40,
        eligible_respondents_count: 12,
        event_survey_id,
        locked: false,
        questions_count: 1,
        responses_count: 12,
        revision: 3,
        state,
        title: "Session feedback".to_string(),

        closes_at: None,
        effective_opens_at: None,
        open_notification_processed_at: None,
    }
}

/// Sample event UTM allowlist with one campaign, medium and source.
pub(crate) fn sample_event_utm_allowlist() -> EventUtmAllowlist {
    EventUtmAllowlist {
        campaigns: vec!["spring-launch".to_string()],
        mediums: vec!["email".to_string()],
        sources: vec!["newsletter".to_string()],
    }
}

/// Sample group category reused across tests.
pub(crate) fn sample_group_category() -> GroupCategory {
    GroupCategory {
        groups_count: Some(0),
        group_category_id: Uuid::new_v4(),
        name: "Meetup".to_string(),
        normalized_name: "meetup".to_string(),
        order: Some(1),
    }
}

/// Sample full group record used in group pages.
pub(crate) fn sample_group_full(community_id: Uuid, group_id: Uuid) -> GroupFull {
    GroupFull {
        active: true,
        category: sample_group_category(),
        community: sample_community_summary(community_id),
        created_at: Utc.with_ymd_and_hms(2024, 1, 1, 0, 0, 0).unwrap(),
        group_id,
        logo_url: "https://example.test/logo.png".to_string(),
        members_count: 0,
        name: "Test Group".to_string(),
        organizers: Vec::new(),
        slug: "jkm2345".to_string(),
        sponsors: Vec::new(),

        city: Some("Test City".to_string()),
        country_code: Some("US".to_string()),
        country_name: Some("United States".to_string()),
        region: Some(sample_group_region()),
        state: Some("MA".to_string()),
        ..Default::default()
    }
}

/// Sample group team invitation used by user dashboard tests.
pub(crate) fn sample_group_invitation(group_id: Uuid) -> GroupTeamInvitation {
    GroupTeamInvitation {
        community_name: "test-community".to_string(),
        group_id,
        group_name: "Test Group".to_string(),
        role: GroupRole::Admin,
        role_display_name: "Admin".to_string(),
        created_at: Utc.with_ymd_and_hms(2024, 1, 2, 0, 0, 0).unwrap(),
    }
}

/// Sample minimal group used in dashboard selectors and the explore map.
pub(crate) fn sample_group_minimal(group_id: Uuid) -> GroupMinimal {
    GroupMinimal {
        active: true,
        community_name: "test-community".to_string(),
        group_id,
        name: "Test Group".to_string(),
        slug: "test-group".to_string(),

        latitude: Some(37.0),
        longitude: Some(-122.0),
        slug_pretty: None,
    }
}

/// Sample Stripe payment recipient used in group dashboard tests.
pub(crate) fn sample_group_payment_recipient() -> GroupPaymentRecipient {
    GroupPaymentRecipient {
        provider: PaymentProvider::Stripe,
        recipient_id: "acct_test".to_string(),
        seller_display_name: "Test Fiscal Sponsor".to_string(),
    }
}

/// Sample group region definition reused across tests.
pub(crate) fn sample_group_region() -> GroupRegion {
    GroupRegion {
        name: "North America".to_string(),
        normalized_name: "north-america".to_string(),
        region_id: Uuid::new_v4(),

        groups_count: Some(0),
        order: Some(1),
    }
}

/// Sample group sponsor entry.
pub(crate) fn sample_group_sponsor() -> GroupSponsor {
    GroupSponsor {
        featured: true,
        group_sponsor_id: Uuid::new_v4(),
        logo_url: "https://example.test/logo.png".to_string(),
        name: "Sponsor".to_string(),

        website_url: Some("https://example.test".to_string()),
    }
}

/// Sample group summary used by multiple fixtures.
pub(crate) fn sample_group_summary(group_id: Uuid) -> GroupSummary {
    GroupSummary {
        active: true,
        category: sample_group_category(),
        community_display_name: "Test Community".to_string(),
        community_name: "test-community".to_string(),
        created_at: Utc.with_ymd_and_hms(2024, 1, 1, 0, 0, 0).unwrap(),
        group_id,
        logo_url: "https://example.test/logo.png".to_string(),
        name: "Test Group".to_string(),
        slug: "npq6789".to_string(),

        banner_dark_url: None,
        banner_mobile_dark_url: None,
        banner_mobile_url: Some("https://example.test/banner_mobile.png".to_string()),
        banner_url: Some("https://example.test/banner.png".to_string()),
        city: Some("San Francisco".to_string()),
        country_code: Some("US".to_string()),
        country_name: Some("United States".to_string()),
        description_short: Some("An example summary for the sample group".to_string()),
        latitude: Some(37.0),
        logo_dark_url: None,
        longitude: Some(-122.0),
        og_image_url: None,
        region: Some(sample_group_region()),
        slug_pretty: None,
        state: Some("CA".to_string()),
    }
}

/// Sample open inbox conversation started from a public event.
pub(crate) fn sample_inbox_conversation(inbox_conversation_id: Uuid) -> InboxConversation {
    let created_at = Utc.with_ymd_and_hms(2030, 1, 10, 10, 0, 0).unwrap();
    let user = User {
        user_id: Uuid::new_v4(),
        username: "inbox-user".to_string(),

        name: Some("Inbox User".to_string()),
        ..Default::default()
    };

    InboxConversation {
        community_display_name: "Test Community".to_string(),
        community_name: "test".to_string(),
        created_at,
        group_name: "Test Group".to_string(),
        group_slug: "test-group".to_string(),
        inbox_conversation_id,
        last_message_at: created_at,
        messages: vec![InboxMessage {
            body: "When do doors open?".to_string(),
            created_at,
            inbox_message_id: Uuid::new_v4(),
            kind: InboxMessageKind::Initial,

            author: Some(user.clone()),
        }],
        status: InboxConversationStatus::Open,

        event: Some(InboxEvent {
            is_public: true,
            name: "Test Event".to_string(),

            slug: Some("test-event".to_string()),
        }),
        group_slug_pretty: None,
        user: Some(user),
    }
}

/// Sample open inbox conversation summary used by list pages.
pub(crate) fn sample_inbox_conversation_summary(
    inbox_conversation_id: Uuid,
) -> InboxConversationSummary {
    let last_message_at = Utc.with_ymd_and_hms(2030, 1, 10, 10, 0, 0).unwrap();

    InboxConversationSummary {
        community_display_name: "Test Community".to_string(),
        group_name: "Test Group".to_string(),
        inbox_conversation_id,
        last_message_at,
        last_message_excerpt: "When do doors open?".to_string(),
        last_message_kind: InboxMessageKind::Initial,
        status: InboxConversationStatus::Open,

        event: Some(InboxEvent {
            is_public: true,
            name: "Test Event".to_string(),

            slug: None,
        }),
        user: Some(User {
            user_id: Uuid::new_v4(),
            username: "inbox-user".to_string(),

            name: Some("Inbox User".to_string()),
            ..Default::default()
        }),
    }
}

/// Sample invitation request used in dashboard group invitation request tests.
pub(crate) fn sample_invitation_request() -> InvitationRequest {
    let user_id = Uuid::new_v4();

    InvitationRequest {
        created_at: Utc.with_ymd_and_hms(2024, 1, 1, 12, 0, 0).unwrap(),
        invitation_request_status: crate::types::event::EventInvitationRequestStatus::Pending,
        requested_event_ticket_type_id: Some(Uuid::new_v4()),
        requested_ticket_title: Some("General admission".to_string()),
        user: sample_dashboard_user_profile(
            user_id,
            "requesting-user",
            Some("Requesting User"),
            Some("https://example.test/avatar.png"),
            Some("Engineer"),
            Some("Example"),
        ),

        admission_offer_id: None,
        admission_offer_status: None,
        offer_expires_at: None,
        offered_event_ticket_type_id: None,
        offered_ticket_title: None,
        registration_answers: None,
        reviewed_at: None,
    }
}

/// Sample paid event payload for dashboard group event form tests.
pub(crate) fn sample_paid_event_body() -> String {
    let event_form = sample_event_form();

    format!(
        concat!(
            "{}",
            "&payment_currency_code=USD",
            "&ticket_types_present=true",
            "&ticket_types[0][active]=true",
            "&ticket_types[0][order]=1",
            "&ticket_types[0][price_windows][0][amount_minor]=1500",
            "&ticket_types[0][seats_total]=25",
            "&ticket_types[0][title]=General%20admission"
        ),
        serde_qs::to_string(&event_form).unwrap(),
    )
}

/// Sample session proposal used in user session proposals tests.
pub(crate) fn sample_session_proposal(session_proposal_id: Uuid) -> UserSessionProposal {
    UserSessionProposal {
        created_at: Utc.with_ymd_and_hms(2024, 1, 2, 12, 0, 0).unwrap(),
        description: "Session about Rust".to_string(),
        duration_minutes: 45,
        has_submissions: false,
        session_proposal_id,
        session_proposal_level_id: "beginner".to_string(),
        session_proposal_level_name: "Beginner".to_string(),
        session_proposal_status_id: "ready-for-submission".to_string(),
        status_name: "Ready for submission".to_string(),
        title: "Rust 101".to_string(),

        co_speaker: None,
        linked_session_id: None,
        updated_at: None,
    }
}

/// Sample session proposal levels used in user session proposals tests.
pub(crate) fn sample_session_proposal_levels() -> Vec<UserSessionProposalLevel> {
    vec![UserSessionProposalLevel {
        display_name: "Beginner".to_string(),
        session_proposal_level_id: "beginner".to_string(),
    }]
}

/// Sample site settings used across tests.
pub(crate) fn sample_site_settings() -> SiteSettings {
    SiteSettings {
        description: "Test site".to_string(),
        site_id: Uuid::new_v4(),
        theme: Theme {
            palette: BTreeMap::new(),
            primary_color: "#000000".to_string(),
        },
        title: "Test Site".to_string(),
        ..Default::default()
    }
}

/// Sample site stats for stats page tests.
pub(crate) fn sample_site_stats() -> crate::types::site::stats::SiteStats {
    crate::types::site::stats::SiteStats {
        attendees: crate::types::site::stats::SiteStatsSection {
            per_month: vec![],
            running_total: vec![],
            total: 0,
        },
        events: crate::types::site::stats::SiteStatsSection {
            per_month: vec![],
            running_total: vec![],
            total: 0,
        },
        groups: crate::types::site::stats::SiteStatsSection {
            per_month: vec![],
            running_total: vec![],
            total: 0,
        },
        members: crate::types::site::stats::SiteStatsSection {
            per_month: vec![],
            running_total: vec![],
            total: 0,
        },
    }
}

/// Sample optional free-text survey question.
pub(crate) fn sample_survey_question(question_id: Uuid) -> QuestionnaireQuestion {
    QuestionnaireQuestion {
        id: question_id,
        kind: QuestionnaireQuestionKind::FreeText,
        prompt: "What should we improve?".to_string(),
        required: false,

        options: vec![],
    }
}

/// Sample team member listing entry.
pub(crate) fn sample_team_member(accepted: bool) -> GroupTeamMember {
    GroupTeamMember {
        accepted,
        role: Some(GroupRole::Admin),
        user_id: Uuid::new_v4(),
        username: "team-member".to_string(),

        company: Some("Example".to_string()),
        name: Some("Team Member".to_string()),
        photo_url: Some("https://example.test/photo.png".to_string()),
        title: Some("Organizer".to_string()),
    }
}

/// Sample template user used in event fixtures.
pub(crate) fn sample_template_user() -> User {
    User {
        user_id: Uuid::new_v4(),
        username: "organizer".to_string(),

        name: Some("Organizer".to_string()),
        ..Default::default()
    }
}

/// Sample template user with a specific user ID.
pub(crate) fn sample_template_user_with_id(user_id: Uuid) -> User {
    User {
        user_id,
        username: "speaker".to_string(),

        name: Some("Speaker".to_string()),
        ..Default::default()
    }
}

/// Sample active public user badge fixture.
pub(crate) fn sample_user_badge() -> UserBadge {
    let group_id = Uuid::new_v4();
    UserBadge {
        awarded_at: Utc.with_ymd_and_hms(2024, 1, 2, 3, 4, 5).unwrap(),
        badge_status_list_id: Uuid::new_v4(),
        display_order: 0,
        group_id,
        is_listed: true,
        snapshot: BadgeSnapshot {
            criteria: "Attend".to_string(),
            description: "Test badge description".to_string(),
            image_file_name: "test-badge.png".to_string(),
            issuer: BadgeSnapshotIssuer {
                community_id: Uuid::new_v4(),
                community_name: "Test Community".to_string(),
                group_id,
                group_name: "Test Group".to_string(),
            },
            name: "Test Badge".to_string(),
        },
        status_list_index: 1,
        user_badge_id: Uuid::new_v4(),

        badge_id: Some(Uuid::new_v4()),
        event_id: Some(Uuid::new_v4()),
        event_name: Some("Test Event".to_string()),
        identity_bound_at: None,
        identity_hash: None,
        identity_salt: None,
        recipient_name: Some("Ada".to_string()),
        recipient_username: Some("ada".to_string()),
        revocation_reason: None,
        revoked_at: None,
        revoked_by_user_id: None,
        user_id: Some(Uuid::new_v4()),
    }
}

/// Sample CFS submission used in user dashboard tests.
pub(crate) fn sample_user_cfs_submission(
    cfs_submission_id: Uuid,
    event_id: Uuid,
    session_proposal_id: Uuid,
) -> UserCfsSubmission {
    UserCfsSubmission {
        cfs_submission_id,
        created_at: Utc.with_ymd_and_hms(2024, 1, 2, 12, 0, 0).unwrap(),
        event: sample_event_summary(event_id),
        labels: vec![],
        session_proposal: sample_user_cfs_session_proposal(session_proposal_id),
        status_id: "submitted".to_string(),
        status_name: "Submitted".to_string(),

        action_required_message: None,
        linked_session_id: None,
        updated_at: None,
    }
}

/// Sample user dashboard event row with cancelable attendee attendance.
pub(crate) fn sample_user_event(event_id: Uuid) -> UserEvent {
    UserEvent {
        event: sample_event_summary(event_id),
        has_paid_purchase: false,
        manually_invited: false,
        registration_questions: vec![],
        roles: vec![UserEventRole::Attendee],

        admission_offer_id: None,
        admission_offer_source: None,
        admission_offer_status: None,
        amount_minor: None,
        currency_code: None,
        enrollment_status: Some(EventEnrollmentStatus::Attendee),
        event_ticket_type_id: None,
        external_payment: None,
        offer_expires_at: None,
        registration_answers: None,
        refund_rejection_reason: None,
        refund_request_status: None,
        resume_checkout_url: None,
        ticket_title: None,
    }
}

/// Sample open anonymous survey the user can answer, with one required
/// free-text question.
pub(crate) fn sample_user_event_survey(event_survey_id: Uuid, event_id: Uuid) -> UserEventSurvey {
    UserEventSurvey {
        anonymous: true,
        event: sample_event_summary(event_id),
        event_survey_id,
        questions: vec![QuestionnaireQuestion {
            required: true,
            ..sample_survey_question(Uuid::from_u128(0x5d01))
        }],
        revision: 4,
        state: EventSurveyState::Open,
        title: "Session feedback".to_string(),

        closed_at: None,
        closes_at: None,
        description: Some("Tell us how it went.".to_string()),
        response: None,
    }
}

/// Sample open survey of the Surveys tab, without a closing date.
pub(crate) fn sample_user_event_survey_item(
    event_survey_id: Uuid,
    answered: bool,
) -> UserEventSurveyItem {
    UserEventSurveyItem {
        answered,
        event_name: "Sample Event".to_string(),
        event_survey_id,
        group_name: "Test Group".to_string(),
        state: EventSurveyState::Open,
        timezone: UTC,
        title: "Session feedback".to_string(),

        closed_at: None,
        closes_at: None,
    }
}

/// Sample user entry returned by dashboard user searches.
pub(crate) fn sample_user_search_result(user_id: Uuid) -> UserSearchResult {
    UserSearchResult {
        user_id,
        username: "test-user".to_string(),

        name: Some("Test User".to_string()),
        photo_url: Some("https://example.test/avatar.png".to_string()),
    }
}

/// Sample user summary with only the identifier and username set.
pub(crate) fn sample_user_summary(user_id: Uuid, username: &str) -> UserSummary {
    UserSummary {
        user_id,
        username: username.to_string(),

        company: None,
        name: None,
        photo_url: None,
        provider: None,
        title: None,
    }
}

/// Sample CFS session proposal used in user dashboard tests.
fn sample_user_cfs_session_proposal(session_proposal_id: Uuid) -> CfsSessionProposal {
    CfsSessionProposal {
        session_proposal_id,
        title: "Proposal title".to_string(),

        co_speaker: Some(sample_user_summary(Uuid::new_v4(), "co-speaker")),
        description: Some("Proposal description".to_string()),
        duration_minutes: Some(30),
        session_proposal_level_id: Some("beginner".to_string()),
        session_proposal_level_name: Some("Beginner".to_string()),
    }
}

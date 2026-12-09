use std::collections::BTreeMap;

use chrono::{Duration, TimeZone, Utc};

use crate::types::payments::{
    EventTicketCurrentPrice, EventTicketPriceWindow, EventTicketType, EventTicketTypeAvailability,
};

use super::*;

#[test]
fn test_event_enrollment_state_can_request_refund_allows_tbd_events() {
    let enrollment = EventEnrollmentState {
        is_checked_in: false,
        status: EventEnrollmentStatus::Attendee,

        admission_offer_id: None,
        event_ticket_type_id: None,
        external_payment: None,
        manually_invited: false,
        purchase_amount_minor: Some(2_500),
        purchase_charge_model: None,
        refund_rejection_reason: None,
        refund_request_status: None,
        resume_checkout_url: None,
    };

    assert!(enrollment.can_request_refund(Some(Utc::now() + Duration::hours(1))));
    assert!(enrollment.can_request_refund(None));
    assert!(!enrollment.can_request_refund(Some(Utc::now() - Duration::hours(1))));
}

#[test]
fn test_event_full_to_summary_maps_event_fields() {
    let community_id = Uuid::new_v4();
    let event_id = Uuid::new_v4();
    let event_series_id = Uuid::new_v4();
    let group_id = Uuid::new_v4();
    let starts_at = Utc.with_ymd_and_hms(2030, 1, 2, 3, 4, 5).unwrap();
    let ends_at = starts_at + Duration::hours(2);
    let registration_starts_at = starts_at - Duration::days(14);
    let registration_ends_at = starts_at - Duration::hours(1);
    let event = EventFull {
        attendee_count: 4,
        canceled: true,
        community: CommunitySummary {
            community_id,
            display_name: "Community Display".to_string(),
            name: "community".to_string(),
            ..Default::default()
        },
        description_short: Some("Short description".to_string()),
        ends_at: Some(ends_at),
        event_id,
        event_series_id: Some(event_series_id),
        external_payment_url: Some("https://pay.example.test/event".to_string()),
        group: GroupSummary {
            category: crate::types::group::GroupCategory {
                name: "Technology".to_string(),
                ..Default::default()
            },
            group_id,
            name: "Group Name".to_string(),
            slug: "group-slug".to_string(),

            slug_pretty: Some("pretty-group-slug".to_string()),
            ..Default::default()
        },
        has_related_events: true,
        kind: EventKind::Hybrid,
        logo_dark_url: Some("https://example.com/logo-dark.png".to_string()),
        logo_url: "https://example.com/logo.png".to_string(),
        name: "Event Name".to_string(),
        payment_currency_code: Some("USD".to_string()),
        published: true,
        registration_ends_at: Some(registration_ends_at),
        registration_starts_at: Some(registration_starts_at),
        remaining_capacity: Some(7),
        slug: "event-slug".to_string(),
        starts_at: Some(starts_at),
        test_event: true,
        timezone: chrono_tz::Europe::Madrid,
        venue_city: Some("Madrid".to_string()),
        waitlist_count: 3,
        waitlist_enabled: true,
        ..Default::default()
    };
    let summary = EventSummary::from(&event);

    assert_eq!(summary.attendee_count, Some(4));
    assert!(summary.canceled);
    assert_eq!(summary.community_display_name, "Community Display");
    assert_eq!(summary.community_name, "community");
    assert_eq!(
        summary.description_short.as_deref(),
        Some("Short description")
    );
    assert_eq!(summary.ends_at, Some(ends_at));
    assert_eq!(summary.event_id, event_id);
    assert_eq!(summary.event_series_id, Some(event_series_id));
    assert_eq!(summary.group_category_name, "Technology");
    assert_eq!(summary.group_name, "Group Name");
    assert_eq!(summary.group_slug, "group-slug");
    assert_eq!(
        summary.group_slug_pretty.as_deref(),
        Some("pretty-group-slug")
    );
    assert!(summary.has_external_payment);
    assert!(summary.has_related_events);
    assert_eq!(summary.kind, EventKind::Hybrid);
    assert_eq!(
        summary.logo_dark_url.as_deref(),
        Some("https://example.com/logo-dark.png")
    );
    assert_eq!(summary.logo_url, "https://example.com/logo.png");
    assert_eq!(summary.name, "Event Name");
    assert_eq!(summary.payment_currency_code.as_deref(), Some("USD"));
    assert!(summary.published);
    assert_eq!(summary.registration_ends_at, Some(registration_ends_at));
    assert_eq!(summary.registration_starts_at, Some(registration_starts_at));
    assert_eq!(summary.remaining_capacity, Some(7));
    assert_eq!(summary.slug, "event-slug");
    assert_eq!(summary.starts_at, Some(starts_at));
    assert!(summary.test_event);
    assert_eq!(summary.timezone, chrono_tz::Europe::Madrid);
    assert_eq!(summary.venue_city.as_deref(), Some("Madrid"));
    assert_eq!(summary.waitlist_count, 3);
    assert!(summary.waitlist_enabled);
}

#[test]
fn test_event_full_agenda_labels_collects_unique_session_labels_sorted_by_name() {
    // Setup labels shared across sessions and days
    let security = sample_event_label(1, "Security");
    let ai = sample_event_label(2, "AI");
    let room_a = sample_event_label(3, "Room A");
    let day1 = Utc.with_ymd_and_hms(2030, 1, 2, 9, 0, 0).unwrap();
    let day2 = day1 + Duration::days(1);
    let event = EventFull {
        sessions: BTreeMap::from([
            (
                day1.date_naive(),
                vec![
                    Session {
                        labels: vec![security.clone(), room_a.clone()],
                        starts_at: day1,
                        ..Default::default()
                    },
                    Session {
                        starts_at: day1,
                        ..Default::default()
                    },
                ],
            ),
            (
                day2.date_naive(),
                vec![Session {
                    labels: vec![ai.clone(), security.clone()],
                    starts_at: day2,
                    ..Default::default()
                }],
            ),
        ]),
        ..Default::default()
    };

    // Check labels are unique and sorted by name
    assert_eq!(event.agenda_labels(), vec![&ai, &room_a, &security]);
}

#[test]
fn test_event_full_agenda_labels_ignores_event_labels_not_assigned_to_sessions() {
    // Setup an event label without session assignments
    let starts_at = Utc.with_ymd_and_hms(2030, 1, 2, 9, 0, 0).unwrap();
    let event = EventFull {
        labels: vec![sample_event_label(1, "Unused")],
        sessions: BTreeMap::from([(
            starts_at.date_naive(),
            vec![Session {
                starts_at,
                ..Default::default()
            }],
        )]),
        ..Default::default()
    };

    // Check no agenda labels are returned
    assert_eq!(event.agenda_labels(), Vec::<&EventLabel>::new());
}

#[test]
fn test_event_full_banner_pickers_pair_the_dark_variant_with_the_chosen_level() {
    // Setup cases: (label, event desktop pair, event mobile pair, group desktop pair,
    // group mobile pair, expected desktop, expected mobile)
    let cases = [
        (
            "own pairs",
            (Some("e"), Some("e-dark")),
            (Some("em"), Some("em-dark")),
            (Some("g"), Some("g-dark")),
            (Some("gm"), Some("gm-dark")),
            ("e", Some("e-dark")),
            ("em", Some("em-dark")),
        ),
        (
            "own light without dark while the group has a dark",
            (Some("e"), None),
            (Some("em"), None),
            (Some("g"), Some("g-dark")),
            (Some("gm"), Some("gm-dark")),
            ("e", None),
            ("em", None),
        ),
        (
            "orphan own dark falls through to the group pair",
            (None, Some("e-dark")),
            (None, Some("em-dark")),
            (Some("g"), Some("g-dark")),
            (Some("gm"), Some("gm-dark")),
            ("g", Some("g-dark")),
            ("gm", Some("gm-dark")),
        ),
        (
            "group light without dark while the community has a dark",
            (None, None),
            (None, None),
            (Some("g"), None),
            (Some("gm"), None),
            ("g", None),
            ("gm", None),
        ),
        (
            "orphan event and group darks fall through to the community pair",
            (None, Some("e-dark")),
            (None, Some("em-dark")),
            (None, Some("g-dark")),
            (None, Some("gm-dark")),
            ("c", Some("c-dark")),
            ("cm", Some("cm-dark")),
        ),
        (
            "desktop and mobile resolve independently",
            (Some("e"), Some("e-dark")),
            (None, None),
            (None, None),
            (Some("gm"), None),
            ("e", Some("e-dark")),
            ("gm", None),
        ),
    ];

    for (label, event_desktop, event_mobile, group_desktop, group_mobile, desktop, mobile) in cases
    {
        // Build an event over a group and a community with the case banners
        let event = EventFull {
            community: CommunitySummary {
                banner_mobile_url: "cm".to_string(),
                banner_url: "c".to_string(),

                banner_dark_url: Some("c-dark".to_string()),
                banner_mobile_dark_url: Some("cm-dark".to_string()),
                ..Default::default()
            },
            group: GroupSummary {
                banner_dark_url: group_desktop.1.map(str::to_string),
                banner_mobile_dark_url: group_mobile.1.map(str::to_string),
                banner_mobile_url: group_mobile.0.map(str::to_string),
                banner_url: group_desktop.0.map(str::to_string),
                ..Default::default()
            },

            banner_dark_url: event_desktop.1.map(str::to_string),
            banner_mobile_dark_url: event_mobile.1.map(str::to_string),
            banner_mobile_url: event_mobile.0.map(str::to_string),
            banner_url: event_desktop.0.map(str::to_string),
            ..Default::default()
        };

        // Check each banner keeps the dark variant of its own level
        assert_eq!(
            event.banner(),
            ThemedImage {
                url: desktop.0,
                dark_url: desktop.1,
            },
            "{label}"
        );
        assert_eq!(
            event.banner_mobile(),
            ThemedImage {
                url: mobile.0,
                dark_url: mobile.1,
            },
            "{label}"
        );
    }
}

#[test]
fn test_event_full_cfs_predicates_follow_flag_and_window() {
    let hours = |hours| Some(Utc::now() + Duration::hours(hours));
    // (case, cfs_enabled, cfs_starts_at, cfs_ends_at, [enabled, open, closed, upcoming])
    let cases = [
        ("flag missing", None, hours(-1), hours(1), [false; 4]),
        ("disabled", Some(false), hours(-1), hours(1), [false; 4]),
        (
            "within window",
            Some(true),
            hours(-1),
            hours(1),
            [true, true, false, false],
        ),
        (
            "window ended",
            Some(true),
            hours(-2),
            hours(-1),
            [true, false, true, false],
        ),
        (
            "window not started",
            Some(true),
            hours(1),
            hours(2),
            [true, false, false, true],
        ),
        (
            "started without end",
            Some(true),
            hours(-1),
            None,
            [true, false, false, false],
        ),
        (
            "ended without start",
            Some(true),
            None,
            hours(-1),
            [true, false, true, false],
        ),
    ];

    for (case, cfs_enabled, cfs_starts_at, cfs_ends_at, expected) in cases {
        let event = EventFull {
            cfs_enabled,
            cfs_ends_at,
            cfs_starts_at,
            ..Default::default()
        };

        assert_eq!(
            [
                event.cfs_is_enabled(),
                event.cfs_is_open(),
                event.cfs_is_closed(),
                event.cfs_is_upcoming(),
            ],
            expected,
            "{case}"
        );
    }
}

#[test]
fn test_event_full_directions_url_keeps_every_location_part() {
    // Setup a venue longer than any display limit
    let venue_name = "a".repeat(600);
    let event = EventFull {
        venue_city: Some("Madrid".to_string()),
        venue_name: Some(venue_name.clone()),
        ..Default::default()
    };

    // Check the destination keeps the venue and the city
    assert_eq!(
        event.directions_url().as_deref(),
        Some(
            format!("https://www.google.com/maps/dir/?api=1&destination={venue_name}%2C+Madrid")
                .as_str()
        )
    );
}

#[test]
fn test_event_full_directions_url_selects_the_destination() {
    // Setup the expected URLs
    let maps_url = "https://www.google.com/maps/dir/?api=1&destination=";
    let venue = Some("Caf\u{e9} & Bar, Main St".to_string());
    let venue_url = format!("{maps_url}Caf%C3%A9+%26+Bar%2C+Main+St");
    let coordinates_url = format!("{maps_url}40.7128%2C-74.006");

    // Setup the cases: (case, kind, latitude, longitude, venue_name, expected)
    let cases = [
        (
            "coordinates win over the location text",
            EventKind::InPerson,
            Some(40.7128),
            Some(-74.006),
            venue.clone(),
            Some(coordinates_url.clone()),
        ),
        (
            "coordinates on a hybrid event",
            EventKind::Hybrid,
            Some(40.7128),
            Some(-74.006),
            None,
            Some(coordinates_url),
        ),
        (
            "location text without coordinates",
            EventKind::InPerson,
            None,
            None,
            venue.clone(),
            Some(venue_url.clone()),
        ),
        (
            "location text with incomplete coordinates",
            EventKind::Hybrid,
            Some(40.7128),
            None,
            venue.clone(),
            Some(venue_url),
        ),
        (
            "no coordinates and no location text",
            EventKind::InPerson,
            None,
            None,
            None,
            None,
        ),
        (
            "incomplete coordinates and no location text",
            EventKind::InPerson,
            None,
            Some(-74.006),
            None,
            None,
        ),
        (
            "virtual event with venue data",
            EventKind::Virtual,
            Some(40.7128),
            Some(-74.006),
            venue,
            None,
        ),
    ];

    // Check each case selects the expected destination
    for (case, kind, latitude, longitude, venue_name, expected) in cases {
        let event = EventFull {
            kind,

            latitude,
            longitude,
            venue_name,
            ..Default::default()
        };

        assert_eq!(event.directions_url(), expected, "{case}");
    }
}

#[test]
fn test_event_full_has_only_free_visible_ticket_types_requires_all_visible_prices_to_be_free() {
    let free_event = EventFull {
        ticket_types: Some(vec![
            sample_ticket_type(true, Some(0), false, "Free"),
            sample_ticket_type(false, Some(2500), false, "Inactive paid"),
        ]),
        ..Default::default()
    };
    let mixed_event = EventFull {
        ticket_types: Some(vec![
            sample_ticket_type(true, Some(0), false, "Free"),
            sample_ticket_type(true, Some(2500), false, "Paid"),
        ]),
        ..Default::default()
    };

    assert!(free_event.has_only_free_visible_ticket_types());
    assert!(!mixed_event.has_only_free_visible_ticket_types());
}

#[test]
fn test_event_full_has_sellable_ticket_types_returns_false_when_no_tier_is_purchasable() {
    let event = EventFull {
        ticket_types: Some(vec![
            sample_ticket_type(false, Some(0), false, "Hidden free"),
            sample_ticket_type(true, None, false, "No current price"),
            sample_ticket_type(true, Some(1500), true, "Sold out"),
        ]),
        ..Default::default()
    };

    assert!(!event.has_sellable_ticket_types());
}

#[test]
fn test_event_full_has_single_free_public_ticket_type_ignores_private_tiers() {
    let mut private_paid = sample_ticket_type(true, Some(2500), false, "Private paid");
    private_paid.availability = EventTicketTypeAvailability::InvitationOnly;
    let event = EventFull {
        ticket_types: Some(vec![
            sample_ticket_type(true, Some(0), false, "Free"),
            private_paid,
        ]),
        ..Default::default()
    };

    assert!(event.has_single_free_public_ticket_type());
    assert_eq!(
        event
            .single_free_public_ticket_type()
            .map(|ticket_type| ticket_type.title.as_str()),
        Some("Free")
    );
}

#[test]
fn test_event_full_has_sold_out_visible_ticket_types_detects_public_inventory() {
    let event = EventFull {
        ticket_types: Some(vec![
            sample_ticket_type(true, Some(0), false, "Available"),
            sample_ticket_type(true, Some(2500), true, "Sold out"),
        ]),
        ..Default::default()
    };

    assert!(event.has_sold_out_visible_ticket_types());
}

#[test]
fn test_event_full_has_visible_ticket_types_requires_an_active_current_price() {
    let mut private = sample_ticket_type(true, Some(0), false, "Private");
    private.availability = EventTicketTypeAvailability::InvitationOnly;
    let hidden_event = EventFull {
        ticket_types: Some(vec![
            sample_ticket_type(false, Some(0), false, "Inactive"),
            sample_ticket_type(true, None, false, "No current price"),
        ]),
        ..Default::default()
    };
    let private_event = EventFull {
        ticket_types: Some(vec![private]),
        ..Default::default()
    };

    assert!(!hidden_event.has_visible_ticket_types());
    assert!(private_event.has_visible_ticket_types());
}

#[test]
fn test_event_full_is_live_includes_lead_time() {
    let minutes = |minutes| Some(Utc::now() + Duration::minutes(minutes));
    // (case, starts_at, ends_at, expected)
    let cases = [
        ("live", minutes(-60), minutes(60), true),
        (
            "starts within the lead time",
            minutes(EVENT_LIVE_LEAD_TIME_MINUTES - 5),
            minutes(60),
            true,
        ),
        (
            "starts after the lead time",
            minutes(EVENT_LIVE_LEAD_TIME_MINUTES + 5),
            minutes(60),
            false,
        ),
        ("ended", minutes(-120), minutes(-60), false),
        ("without end", minutes(-60), None, false),
        ("without start", None, minutes(60), false),
    ];

    for (case, starts_at, ends_at, expected) in cases {
        let event = EventFull {
            ends_at,
            starts_at,
            ..Default::default()
        };

        assert_eq!(event.is_live(), expected, "{case}");
    }
}

#[test]
fn test_event_is_past_at_uses_end_or_start_time() {
    let now = Utc.with_ymd_and_hms(2030, 1, 1, 12, 0, 0).unwrap();
    let hours = |hours| Some(now + Duration::hours(hours));
    // (case, starts_at, ends_at, expected)
    let cases = [
        ("without times", None, None, false),
        ("ends in the future", hours(-1), hours(1), false),
        ("ends now", hours(-1), Some(now), false),
        ("ended", hours(-2), hours(-1), true),
        ("starts in the future without end", hours(1), None, false),
        ("started without end", hours(-1), None, true),
    ];

    for (case, starts_at, ends_at, expected) in cases {
        let event = EventFull {
            ends_at,
            starts_at,
            ..Default::default()
        };
        let summary = EventSummary {
            ends_at,
            starts_at,
            ..sample_event_summary(vec![])
        };

        assert_eq!(event.is_past_at(now), expected, "{case}: full");
        assert_eq!(summary.is_past_at(now), expected, "{case}: summary");
    }
}

#[test]
fn test_event_full_paid_capability_includes_future_and_inactive_prices() {
    let event = EventFull {
        ticket_types: Some(vec![EventTicketType {
            active: false,
            price_windows: vec![EventTicketPriceWindow {
                amount_minor: 2500,
                starts_at: Some(Utc::now() + Duration::days(10)),
                ..Default::default()
            }],
            ..sample_ticket_type(false, None, false, "Future paid")
        }]),
        ..Default::default()
    };

    assert!(event.is_paid_capable());
}

#[test]
fn test_event_full_speakers_ids_collects_both_event_and_session_level_speakers() {
    let event_speaker_id = Uuid::from_u128(1);
    let session_speaker_id = Uuid::from_u128(2);
    let date = Utc::now().date_naive();

    let event = EventFull {
        speakers: vec![speaker(event_speaker_id)],
        sessions: BTreeMap::from([(
            date,
            vec![Session {
                speakers: vec![speaker(session_speaker_id)],
                starts_at: Utc::now(),
                ..Default::default()
            }],
        )]),
        ..Default::default()
    };

    let ids = event.speakers_ids();
    assert_eq!(ids.len(), 2);
    assert!(ids.contains(&event_speaker_id));
    assert!(ids.contains(&session_speaker_id));
}

#[test]
fn test_event_full_speakers_ids_deduplicates_speakers() {
    let shared_speaker_id = Uuid::from_u128(1);
    let date = Utc::now().date_naive();

    // Same speaker appears at both event and session level
    let event = EventFull {
        speakers: vec![speaker(shared_speaker_id)],
        sessions: BTreeMap::from([(
            date,
            vec![Session {
                speakers: vec![speaker(shared_speaker_id)],
                starts_at: Utc::now(),
                ..Default::default()
            }],
        )]),
        ..Default::default()
    };

    let ids = event.speakers_ids();
    assert_eq!(ids.len(), 1);
    assert_eq!(ids[0], shared_speaker_id);
}

#[test]
fn test_event_full_speakers_ids_returns_empty_when_no_speakers() {
    let event = EventFull::default();
    assert!(
        event.speakers_ids().is_empty(),
        "event without speakers should have no speaker ids, got {:?}",
        event.speakers_ids()
    );
}

#[test]
fn test_event_full_speakers_ids_returns_sorted_ids() {
    let id_a = Uuid::from_u128(100);
    let id_b = Uuid::from_u128(50);
    let id_c = Uuid::from_u128(200);

    let event = EventFull {
        speakers: vec![speaker(id_a), speaker(id_b), speaker(id_c)],
        ..Default::default()
    };

    let ids = event.speakers_ids();
    assert_eq!(ids, vec![id_b, id_a, id_c]); // Sorted by UUID value
}

#[test]
fn test_event_full_sellable_ticket_types_filters_unsellable_tiers() {
    let event = EventFull {
        ticket_types: Some(vec![
            sample_ticket_type(false, Some(0), false, "Hidden free"),
            sample_ticket_type(true, None, false, "No current price"),
            sample_ticket_type(true, Some(1500), true, "Sold out"),
            sample_ticket_type(true, Some(2500), false, "General"),
        ]),
        ..Default::default()
    };

    let ticket_titles: Vec<_> = event
        .sellable_ticket_types()
        .into_iter()
        .map(|ticket_type| ticket_type.title.as_str())
        .collect();

    assert_eq!(ticket_titles, vec!["General"]);
}

#[test]
fn test_event_full_registration_window_message_describes_window_state() {
    let past = Some(Utc.with_ymd_and_hms(2000, 1, 1, 10, 0, 0).unwrap());
    let later_past = Some(Utc.with_ymd_and_hms(2000, 2, 1, 10, 0, 0).unwrap());
    let future = Some(Utc.with_ymd_and_hms(2099, 1, 1, 10, 0, 0).unwrap());
    let later_future = Some(Utc.with_ymd_and_hms(2099, 2, 1, 10, 0, 0).unwrap());
    // (case, registration_starts_at, registration_ends_at, event starts_at, expected)
    let cases = [
        ("not configured", None, None, future, None),
        (
            "opens and closes later",
            future,
            later_future,
            None,
            Some(
                "Registration opens Jan 1, 2099 at 10:00 AM UTC and closes Feb 1, 2099 at 10:00 AM UTC.",
            ),
        ),
        (
            "opens later and closes at the event start",
            future,
            None,
            later_future,
            Some(
                "Registration opens Jan 1, 2099 at 10:00 AM UTC and closes Feb 1, 2099 at 10:00 AM UTC.",
            ),
        ),
        (
            "closed",
            past,
            later_past,
            future,
            Some("Registration closed Feb 1, 2000 at 10:00 AM UTC."),
        ),
        (
            "open until the close",
            past,
            future,
            later_future,
            Some("Registration is open until Jan 1, 2099 at 10:00 AM UTC."),
        ),
        (
            "open until the close without start",
            None,
            future,
            later_future,
            Some("Registration is open until Jan 1, 2099 at 10:00 AM UTC."),
        ),
        (
            "opens later without event start",
            future,
            None,
            None,
            Some("Registration opens Jan 1, 2099 at 10:00 AM UTC."),
        ),
        (
            "opened without event start",
            past,
            None,
            None,
            Some("Registration opened Jan 1, 2000 at 10:00 AM UTC."),
        ),
    ];

    for (case, registration_starts_at, registration_ends_at, starts_at, expected) in cases {
        let event = EventFull {
            has_ticket_types: true,
            registration_ends_at,
            registration_starts_at,
            starts_at,
            timezone: chrono_tz::UTC,
            ..Default::default()
        };

        assert_eq!(
            event.registration_window_message().as_deref(),
            expected,
            "{case}"
        );
    }
}

#[test]
fn test_event_full_registration_window_message_suppresses_open_copy_without_tickets() {
    let past = Some(Utc.with_ymd_and_hms(2000, 1, 1, 10, 0, 0).unwrap());
    let later_past = Some(Utc.with_ymd_and_hms(2000, 2, 1, 10, 0, 0).unwrap());
    let future = Some(Utc.with_ymd_and_hms(2099, 1, 1, 10, 0, 0).unwrap());
    let later_future = Some(Utc.with_ymd_and_hms(2099, 2, 1, 10, 0, 0).unwrap());

    // Open window is suppressed while no ticket types are configured
    let open = EventFull {
        has_ticket_types: false,
        registration_ends_at: future,
        registration_starts_at: past,
        starts_at: later_future,
        timezone: chrono_tz::UTC,
        ..Default::default()
    };
    assert_eq!(open.registration_window_message(), None);

    // Future and closed windows remain visible so visitors know the schedule
    let upcoming = EventFull {
        has_ticket_types: false,
        registration_ends_at: later_future,
        registration_starts_at: future,
        starts_at: None,
        timezone: chrono_tz::UTC,
        ..Default::default()
    };
    assert!(
        upcoming
            .registration_window_message()
            .as_deref()
            .is_some_and(|message| message.starts_with("Registration opens "))
    );

    let closed = EventFull {
        has_ticket_types: false,
        registration_ends_at: later_past,
        registration_starts_at: past,
        starts_at: future,
        timezone: chrono_tz::UTC,
        ..Default::default()
    };
    assert!(
        closed
            .registration_window_message()
            .as_deref()
            .is_some_and(|message| message.starts_with("Registration closed "))
    );
}

#[test]
fn test_event_full_unconfigured_registration_window_stays_open_after_event_start() {
    let now = Utc::now();
    let event = EventFull {
        ends_at: Some(now + Duration::hours(1)),
        registration_ends_at: None,
        registration_starts_at: None,
        starts_at: Some(now - Duration::hours(1)),
        timezone: chrono_tz::UTC,
        ..Default::default()
    };

    assert!(event.registration_window_is_open());
    assert_eq!(event.registration_window_message(), None);
    assert_eq!(event.registration_window_unavailable_title(), None);
}

#[test]
fn test_event_full_visible_ticket_types_include_sold_out_tiers_sorted_by_price() {
    let event = EventFull {
        ticket_types: Some(vec![
            sample_ticket_type(false, Some(500), false, "Inactive cheap"),
            sample_ticket_type(true, None, false, "No current price"),
            sample_ticket_type(true, Some(3000), false, "General"),
            sample_ticket_type(true, Some(1500), true, "Sold out"),
            sample_ticket_type(true, Some(2000), false, "Regular"),
        ]),
        ..Default::default()
    };

    let ticket_titles: Vec<_> = event
        .visible_ticket_types()
        .into_iter()
        .map(|ticket_type| ticket_type.title.as_str())
        .collect();

    assert_eq!(ticket_titles, vec!["Sold out", "Regular", "General"]);
}

#[test]
fn test_event_summary_registration_window_closes_open_only_window_at_event_start() {
    let now = Utc::now();
    let mut event = sample_event_summary(vec![]);
    event.ends_at = Some(now + Duration::hours(1));
    event.registration_ends_at = None;
    event.registration_starts_at = Some(now - Duration::hours(2));
    event.starts_at = Some(now - Duration::hours(1));
    event.timezone = chrono_tz::UTC;

    assert!(!event.registration_window_is_open());
    assert!(
        event
            .registration_window_message()
            .is_some_and(|message| message.starts_with("Registration closed "))
    );
    assert!(
        event
            .registration_window_unavailable_title()
            .is_some_and(|message| message.starts_with("Registration closed "))
    );
}

#[test]
fn test_event_summary_delete_unavailable_title_explains_blocked_deletion() {
    // (case, delete eligibility, expected title)
    let cases = [
        (
            "cancel first",
            Some(EventDeleteEligibility::CancelFirst),
            Some("Cancel this event before deleting it."),
        ),
        (
            "refunds pending",
            Some(EventDeleteEligibility::RefundsPending),
            Some("Resolve pending checkouts and refunds before deleting this event."),
        ),
        ("allowed", Some(EventDeleteEligibility::Allowed), None),
        ("unknown", None, None),
    ];

    for (case, delete_eligibility, expected) in cases {
        let event = EventSummary {
            delete_eligibility,
            ..sample_event_summary(vec![])
        };

        assert_eq!(event.delete_unavailable_title(), expected, "{case}");
    }
}

#[test]
fn test_event_summary_formatted_ticket_price_badge_ignores_unsellable_tiers() {
    let event = sample_event_summary(vec![
        sample_ticket_type(false, Some(0), false, "Inactive free"),
        sample_ticket_type(true, Some(1000), true, "Sold out early bird"),
        sample_ticket_type(true, Some(2500), false, "General"),
    ]);

    assert_eq!(
        event.formatted_ticket_price_badge(),
        Some("From USD 25.00".to_string())
    );
}

#[test]
fn test_event_summary_formatted_ticket_price_badge_returns_free_and_up_when_mixed() {
    let event = sample_event_summary(vec![
        sample_ticket_type(true, Some(0), false, "Free"),
        sample_ticket_type(true, Some(2500), false, "General"),
    ]);

    assert_eq!(
        event.formatted_ticket_price_badge(),
        Some("Free and up".to_string())
    );
}

#[test]
fn test_event_summary_has_started_after_start_time() {
    // (case, starts_at, expected)
    let cases = [
        ("before start", Some(Utc::now() + Duration::hours(1)), false),
        ("without start", None, false),
        (
            "after start",
            Some(Utc::now() - Duration::minutes(15)),
            true,
        ),
    ];

    for (case, starts_at, expected) in cases {
        let event = EventSummary {
            starts_at,
            ..sample_event_summary(vec![])
        };

        assert_eq!(event.has_started(), expected, "{case}");
    }
}

#[test]
fn test_event_summary_publish_unavailable_title_reports_pending_cohosts() {
    let mut event = sample_event_summary(vec![]);
    event.pending_cohosts_count = Some(2);

    assert_eq!(
        event.publish_unavailable_title().as_deref(),
        Some("Waiting for 2 co-host(s) to respond.")
    );
}

#[test]
fn test_event_summary_publish_unavailable_title_returns_none_without_pending_cohosts() {
    let mut event = sample_event_summary(vec![]);
    event.pending_cohosts_count = Some(0);

    assert!(event.publish_unavailable_title().is_none());
    event.pending_cohosts_count = None;
    assert!(event.publish_unavailable_title().is_none());
}

#[test]
fn test_event_summary_single_public_ticket_type_requires_exactly_one_visible_tier() {
    let single = sample_event_summary(vec![sample_ticket_type(true, Some(0), false, "General")]);
    let multiple = sample_event_summary(vec![
        sample_ticket_type(true, Some(0), false, "Free"),
        sample_ticket_type(true, Some(2500), false, "Paid"),
    ]);

    assert_eq!(
        single
            .single_public_ticket_type()
            .map(|ticket_type| ticket_type.title.as_str()),
        Some("General")
    );
    assert!(multiple.single_public_ticket_type().is_none());
}

#[test]
fn test_event_summary_ticket_type_is_sold_out_matches_the_requested_tier() {
    // Setup one sold-out tier and one tier with seats
    let available_id = Uuid::from_u128(1);
    let sold_out_id = Uuid::from_u128(2);
    let event = sample_event_summary(vec![
        EventTicketType {
            event_ticket_type_id: available_id,
            ..sample_ticket_type(true, Some(0), false, "Available")
        },
        EventTicketType {
            event_ticket_type_id: sold_out_id,
            ..sample_ticket_type(true, Some(0), true, "Sold out")
        },
    ]);
    let event_without_ticket_types = EventSummary {
        ticket_types: None,
        ..event.clone()
    };

    // Check only the sold-out tier is reported
    assert!(!event.ticket_type_is_sold_out(&available_id));
    assert!(event.ticket_type_is_sold_out(&sold_out_id));
    assert!(!event.ticket_type_is_sold_out(&Uuid::from_u128(3)));
    assert!(!event_without_ticket_types.ticket_type_is_sold_out(&sold_out_id));
}

#[test]
fn test_event_has_ticket_types_defaults_true_for_legacy_json() {
    let summary = crate::types::tests::sample_event_summary(Uuid::nil());
    let mut summary_payload = serde_json::to_value(&summary).unwrap();
    summary_payload.as_object_mut().unwrap().remove("has_ticket_types");

    let legacy_summary: EventSummary = serde_json::from_value(summary_payload.clone()).unwrap();
    assert!(legacy_summary.has_ticket_types());

    summary_payload["has_ticket_types"] = serde_json::json!(false);
    let ticketless_summary: EventSummary = serde_json::from_value(summary_payload).unwrap();
    assert!(!ticketless_summary.has_ticket_types());

    let full = crate::types::tests::sample_event_full(Uuid::nil(), Uuid::nil(), Uuid::nil());
    let mut full_payload = serde_json::to_value(&full).unwrap();
    full_payload.as_object_mut().unwrap().remove("has_ticket_types");
    full_payload.as_object_mut().unwrap().remove("ticket_types");

    let legacy_full: EventFull = serde_json::from_value(full_payload.clone()).unwrap();
    assert!(legacy_full.has_ticket_types());

    full_payload["has_ticket_types"] = serde_json::json!(false);
    let ticketless_full: EventFull = serde_json::from_value(full_payload).unwrap();
    assert!(!ticketless_full.has_ticket_types());
}

// Helpers.

/// Build a sample event label with a deterministic identifier for testing.
fn sample_event_label(id: u128, name: &str) -> EventLabel {
    EventLabel {
        color: "#DBEAFE".to_string(),
        event_label_id: Uuid::from_u128(id),
        name: name.to_string(),
    }
}

/// Build a sample ticket type with specified properties for testing.
fn sample_ticket_type(
    active: bool,
    amount_minor: Option<i64>,
    sold_out: bool,
    title: &str,
) -> EventTicketType {
    EventTicketType {
        active,
        availability: EventTicketTypeAvailability::Public,
        event_ticket_type_id: Uuid::nil(),
        order: 1,
        title: title.to_string(),

        current_price: amount_minor.map(|amount_minor| EventTicketCurrentPrice {
            amount_minor,
            ..Default::default()
        }),
        description: None,
        price_windows: vec![],
        remaining_seats: None,
        seats_total: None,
        sold_out,
    }
}

/// Build a sample event summary with specified ticket types for testing.
fn sample_event_summary(ticket_types: Vec<EventTicketType>) -> EventSummary {
    EventSummary {
        payment_currency_code: Some("USD".to_string()),
        ticket_types: Some(ticket_types),
        ..crate::types::tests::sample_event_summary(Uuid::nil())
    }
}

/// Build a speaker for the given user.
fn speaker(user_id: Uuid) -> Speaker {
    Speaker {
        featured: false,
        user: User {
            user_id,
            ..Default::default()
        },
    }
}

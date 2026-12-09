//! Utility functions shared across modules.

use anyhow::{Context, Result};
use chrono::{DateTime, Datelike, Timelike, Utc};
use icalendar::{Calendar, Component as _, Event, EventLike as _, EventStatus, Property};
use sha2::{Digest, Sha256};

use crate::{
    config::HttpClientConfig,
    types::{
        event::{EventKind, EventSummary},
        notifications::Attachment,
    },
};

/// Returns a base URL without trailing slashes.
pub(crate) fn base_url_without_trailing_slash(base_url: &str) -> &str {
    base_url.trim_end_matches('/')
}

/// Build an iCalendar (ICS) attachment for the specified event.
pub(crate) fn build_event_calendar_attachment(base_url: &str, event: &EventSummary) -> Attachment {
    // Prepare some event data
    let description = build_event_calendar_description(event);
    let event_name = replace_ics_line_breaks(&event.name);
    let group_name = replace_ics_line_breaks(&event.group_name);
    let location = event.location(512).map(|location| replace_ics_line_breaks(&location));
    let uid = format!("{}", event.event_id);
    let tz_string = event.timezone.to_string();

    // Setup ical event
    let mut ical_event = Event::new();
    ical_event
        .summary(&event_name)
        .uid(&uid)
        .timestamp(Utc::now())
        .created(Utc::now())
        .append_property(Property::new("URL", build_event_page_link(base_url, event)));
    if !description.is_empty() {
        ical_event.description(&description);
    }
    if event.canceled {
        ical_event.status(EventStatus::Cancelled);
    } else {
        ical_event.status(EventStatus::Confirmed);
    }

    // Add start time with timezone
    if let Some(start) = event.starts_at {
        let tz_start = start.with_timezone(&event.timezone);
        let mut dtstart_prop = Property::new("DTSTART", format_datetime_for_ics(&tz_start));
        dtstart_prop.add_parameter("TZID", &tz_string);
        ical_event.append_property(dtstart_prop);
    }

    // Add end time with timezone
    if let Some(end) = event.ends_at {
        let tz_end = end.with_timezone(&event.timezone);
        let mut dtend_prop = Property::new("DTEND", format_datetime_for_ics(&tz_end));
        dtend_prop.add_parameter("TZID", &tz_string);
        ical_event.append_property(dtend_prop);
    }

    // Add location and geo coordinates
    if let Some(location) = &location {
        ical_event.location(location);
    }
    if let (Some(lat), Some(lon)) = (event.latitude, event.longitude) {
        ical_event.append_property(Property::new("GEO", format!("{lat:.6};{lon:.6}")));

        // Apple structured location
        let mut apple_loc = Property::new(
            "X-APPLE-STRUCTURED-LOCATION",
            format!("geo:{lat:.6},{lon:.6}"),
        );
        apple_loc
            .append_parameter(("VALUE", "URI"))
            .append_parameter(("X-APPLE-RADIUS", "100"))
            .append_parameter((
                "X-APPLE-TITLE",
                quote_ics_parameter_value(location.as_deref().unwrap_or(&event_name)).as_str(),
            ));
        if let Some(address) = &location {
            let escaped_address = quote_ics_parameter_value(address);
            apple_loc.append_parameter(("X-ADDRESS", escaped_address.as_str()));
        }
        ical_event.append_property(apple_loc);
    }

    // Setup calendar and add ical event
    let calendar_name = format!("{group_name} - {event_name}");
    let mut calendar = Calendar::new();
    calendar
        .name(&calendar_name)
        .description(&description)
        .append_property(Property::new("X-WR-TIMEZONE", event.timezone.to_string()))
        .push(ical_event.done());

    // Setup attachment and return it
    Attachment {
        data: calendar.to_string().into_bytes(),
        file_name: format!("event-{}.ics", event.slug),
        content_type: "text/calendar; charset=utf-8".to_string(),
    }
}

/// Build the event description for the calendar entry.
fn build_event_calendar_description(event: &EventSummary) -> String {
    let mut description = Vec::new();

    // Add cancellation notice on top if applicable
    if event.canceled {
        description.push("** This event has been canceled **".to_string());
    }

    // Add short description if available
    if let Some(description_short) = event
        .description_short
        .as_deref()
        .filter(|value| !value.trim().is_empty())
    {
        description.push(description_short.trim().to_string());
    }

    // Meeting URL if available
    if let Some(meeting_join_url) =
        event.meeting_join_url.as_deref().filter(|url| !url.trim().is_empty())
    {
        description.push(format!("Meeting link: {meeting_join_url}"));
    }

    // Meeting password if available
    if let Some(password) = event.meeting_password.as_deref().filter(|p| !p.trim().is_empty()) {
        description.push(format!("Meeting password: {password}"));
    }

    // Keep line breaks only between the parts
    description
        .iter()
        .map(|part| replace_ics_line_breaks(part))
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// Build the event page link based on the base URL and event and group slugs.
pub(crate) fn build_event_page_link(base_url: &str, event: &EventSummary) -> String {
    let base = base_url_without_trailing_slash(base_url);
    format!(
        "{}/{}/group/{}/event/{}",
        base,
        event.community_name,
        event.public_group_slug(),
        event.slug
    )
}

/// Builds an outbound HTTP client with the configured connection and request deadlines.
///
/// The request deadline covers the whole exchange, including reading the
/// response body, so a peer that accepts the connection and never answers
/// fails within `request_timeout` instead of holding the caller indefinitely.
pub(crate) fn build_http_client(cfg: &HttpClientConfig) -> Result<reqwest::Client> {
    reqwest::Client::builder()
        .connect_timeout(cfg.connect_timeout())
        .timeout(cfg.request_timeout())
        .build()
        .context("error building http client")
}

/// Build the publicly downloadable iCalendar (ICS) file for the specified event.
///
/// Anyone can fetch this file, so it never carries meeting access details, nor
/// venue data left on a virtual event, which the event page does not show.
pub(crate) fn build_public_event_calendar_attachment(
    base_url: &str,
    event: &EventSummary,
) -> Attachment {
    // Remove the meeting access details from a copy of the event
    let mut public_event = EventSummary {
        meeting_join_instructions: None,
        meeting_join_url: None,
        meeting_password: None,
        ..event.clone()
    };

    // Remove the venue of a virtual event
    if public_event.kind == EventKind::Virtual {
        public_event.latitude = None;
        public_event.longitude = None;
        public_event.venue_address = None;
        public_event.venue_city = None;
        public_event.venue_country_code = None;
        public_event.venue_country_name = None;
        public_event.venue_name = None;
        public_event.venue_state_code = None;
        public_event.venue_state_name = None;
        public_event.venue_zip_code = None;
    }

    // Build the calendar from the public copy
    build_event_calendar_attachment(base_url, &public_event)
}

/// Build the user dashboard events link.
pub(crate) fn build_user_dashboard_events_link(base_url: &str) -> String {
    let base = base_url_without_trailing_slash(base_url);
    format!("{base}/dashboard/user?tab=events")
}

/// Computes the SHA-256 hash of the provided bytes and returns a hex string.
pub(crate) fn compute_hash(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// Computes the 32-byte SHA-256 digest stored for a password reset token.
pub(crate) fn hash_password_reset_token(token: &str) -> [u8; 32] {
    Sha256::digest(token.as_bytes()).into()
}

/// Helper function to format `DateTime` with timezone for ICS format (YYYYMMDDTHHMMSS)
fn format_datetime_for_ics<Tz: chrono::TimeZone>(dt: &DateTime<Tz>) -> String {
    format!(
        "{:04}{:02}{:02}T{:02}{:02}{:02}",
        dt.year(),
        dt.month(),
        dt.day(),
        dt.hour(),
        dt.minute(),
        dt.second()
    )
}

/// Quote parameter value for ICS output according to RFC 5545 section 3.2.
fn quote_ics_parameter_value(input: &str) -> String {
    // Remove characters not allowed
    let sanitized = replace_ics_line_breaks(input).replace('"', "");

    // Quote if it contains special characters
    if sanitized.contains(',') || sanitized.contains(';') || sanitized.contains(':') {
        format!("\"{sanitized}\"")
    } else {
        sanitized
    }
}

/// Replaces CR and LF with spaces, so a value cannot start a new ICS content line.
fn replace_ics_line_breaks(input: &str) -> String {
    input.replace(['\r', '\n'], " ")
}

#[cfg(test)]
mod tests {
    use chrono::{TimeZone, Utc};
    use chrono_tz::America::Los_Angeles;
    use uuid::Uuid;

    use super::*;

    const BASE_URL: &str = "https://example.test";

    #[test]
    fn test_base_url_without_trailing_slash_removes_all_trailing_slashes() {
        assert_eq!(
            base_url_without_trailing_slash("https://example.test///"),
            BASE_URL
        );
    }

    #[test]
    fn test_build_event_calendar_attachment_confirmed() {
        let event = sample_event(false);
        let attachment = build_event_calendar_attachment(BASE_URL, &event);
        let data = String::from_utf8(attachment.data).unwrap();
        let unfolded = data.replace("\r\n ", "").replace("\n ", "");

        assert_eq!(attachment.content_type, "text/calendar; charset=utf-8");
        assert_eq!(attachment.file_name, "event-test-event.ics");
        assert!(unfolded.contains("CREATED:"));
        assert!(unfolded.contains("DESCRIPTION:"));
        assert!(unfolded.contains("Short description"));
        assert!(unfolded.contains("Meeting link: https://example.test/live"));
        assert!(unfolded.contains("Meeting password: secret123"));
        assert!(unfolded.contains("DTEND;TZID=America/Los_Angeles:20260112T130000"));
        assert!(unfolded.contains("DTSTAMP:"));
        assert!(unfolded.contains("DTSTART;TZID=America/Los_Angeles:20260112T110000"));
        assert!(unfolded.contains("GEO:37.780000;-122.420000"));
        assert!(unfolded.contains(
            "LOCATION:Test Venue\\, 123 Main St\\, San Francisco\\, California\\, United States"
        ));
        assert!(unfolded.contains("NAME:Test Group - Test Event"));
        assert!(unfolded.contains("STATUS:CONFIRMED"));
        assert!(!unfolded.contains("STATUS:CANCELLED"));
        assert!(!unfolded.contains("This event has been canceled"));
        assert!(unfolded.contains("SUMMARY:Test Event"));
        assert!(unfolded.contains("UID:00000000-0000-0000-0000-000000000001"));
        assert!(
            unfolded.contains(
                "URL:https://example.test/test-community/group/test-group/event/test-event"
            )
        );
        assert!(unfolded.contains("X-APPLE-STRUCTURED-LOCATION;VALUE=URI"));
        assert!(unfolded.contains(
            "X-ADDRESS=\"Test Venue, 123 Main St, San Francisco, California, United States\""
        ));
        assert!(unfolded.contains("X-APPLE-RADIUS=100"));
        assert!(unfolded.contains(
            "X-APPLE-TITLE=\"Test Venue, 123 Main St, San Francisco, California, United States\""
        ));
    }

    #[test]
    fn test_build_event_calendar_attachment_canceled() {
        let event = sample_event(true);
        let attachment = build_event_calendar_attachment(BASE_URL, &event);
        let data = String::from_utf8(attachment.data).unwrap();
        let unfolded = data.replace("\r\n ", "").replace("\n ", "");

        // The rest of the calendar matches the confirmed event
        assert!(unfolded.contains("DESCRIPTION:** This event has been canceled **"));
        assert!(unfolded.contains("Short description"));
        assert!(unfolded.contains("STATUS:CANCELLED"));
        assert!(!unfolded.contains("STATUS:CONFIRMED"));
        assert!(unfolded.contains("UID:00000000-0000-0000-0000-000000000001"));
    }

    #[test]
    fn test_build_event_calendar_attachment_replaces_line_breaks() {
        // Setup a canceled event, whose description has several parts, with
        // properties injected into every free text field
        let mut event = sample_event(true);
        event.description_short =
            Some("URL:https://evil.test/first\r\nURL:https://evil.test/second".to_string());
        event.group_name = "Group\r\nURL:https://evil.test/group".to_string();
        event.name =
            "Meetup\r\nBEGIN:VEVENT\r\nUID:injected\r\nSUMMARY:Injected\r\nEND:VEVENT\rX-CR:bare"
                .to_string();
        event.venue_address = Some("Hall\r\nURL:https://evil.test/venue".to_string());

        // Build the calendar and split it into unfolded content lines
        let attachment = build_event_calendar_attachment(BASE_URL, &event);
        let data = String::from_utf8(attachment.data).unwrap();
        let unfolded = data.replace("\r\n ", "");
        let lines: Vec<&str> = unfolded.split("\r\n").collect();

        // Check no line break is left inside a content line
        assert!(lines.iter().all(|line| !line.contains(['\r', '\n'])));

        // Check no injected property starts a line
        for line in ["BEGIN:VEVENT", "END:VEVENT"] {
            assert_eq!(lines.iter().filter(|value| **value == line).count(), 1);
        }
        for prefix in [
            "SUMMARY:Injected",
            "UID:injected",
            "URL:https://evil.test",
            "X-CR:",
        ] {
            assert!(
                !lines.iter().any(|line| line.starts_with(prefix)),
                "{prefix}"
            );
        }

        // Check the text stays on its own property
        assert!(unfolded.contains("SUMMARY:Meetup  BEGIN:VEVENT  UID:injected"));
        assert!(unfolded.contains("LOCATION:Test Venue\\, Hall  URL:https://evil.test/venue"));
        assert!(unfolded.contains("NAME:Group  URL:https://evil.test/group - Meetup"));
        assert!(unfolded.contains(concat!(
            r"DESCRIPTION:** This event has been canceled **\n\n",
            "URL:https://evil.test/first  URL:https://evil.test/second",
        )));
    }

    #[test]
    fn test_build_public_event_calendar_attachment_removes_meeting_access() {
        // Setup an event with every meeting access detail
        let mut event = sample_event(false);
        event.meeting_join_instructions = Some("Use the private room".to_string());

        // Build the public calendar
        let attachment = build_public_event_calendar_attachment(BASE_URL, &event);
        let data = String::from_utf8(attachment.data).unwrap();
        let unfolded = data.replace("\r\n ", "").replace("\n ", "");

        // Check the meeting access details are gone
        assert!(!unfolded.contains("Meeting link"));
        assert!(!unfolded.contains("https://example.test/live"));
        assert!(!unfolded.contains("Meeting password"));
        assert!(!unfolded.contains("secret123"));
        assert!(!unfolded.contains("Use the private room"));

        // Check the rest of the calendar is kept
        assert_eq!(attachment.content_type, "text/calendar; charset=utf-8");
        assert_eq!(attachment.file_name, "event-test-event.ics");
        assert!(unfolded.contains("DESCRIPTION:Short description"));
        assert!(unfolded.contains("DTSTART;TZID=America/Los_Angeles:20260112T110000"));
        assert!(unfolded.contains("SUMMARY:Test Event"));
        assert!(
            unfolded.contains(
                "URL:https://example.test/test-community/group/test-group/event/test-event"
            )
        );
    }

    #[test]
    fn test_build_public_event_calendar_attachment_removes_venue_of_virtual_events() {
        // Setup the cases: (kind, venue kept)
        let cases = [
            (EventKind::Hybrid, true),
            (EventKind::InPerson, true),
            (EventKind::Virtual, false),
        ];

        for (kind, venue_kept) in cases {
            // Setup an event with venue data
            let mut event = sample_event(false);
            event.kind = kind.clone();

            // Build the public calendar
            let attachment = build_public_event_calendar_attachment(BASE_URL, &event);
            let data = String::from_utf8(attachment.data).unwrap();
            let unfolded = data.replace("\r\n ", "").replace("\n ", "");

            // Check the venue is only kept for events that have one
            assert_eq!(
                unfolded.contains("GEO:37.780000;-122.420000"),
                venue_kept,
                "{kind}"
            );
            assert_eq!(unfolded.contains("\r\nLOCATION:"), venue_kept, "{kind}");
            assert_eq!(unfolded.contains("Test Venue"), venue_kept, "{kind}");
            assert_eq!(
                unfolded.contains("X-APPLE-STRUCTURED-LOCATION"),
                venue_kept,
                "{kind}"
            );

            // Check the rest of the calendar is kept
            assert!(unfolded.contains("SUMMARY:Test Event"), "{kind}");
        }
    }

    #[test]
    fn test_format_datetime_for_ics() {
        let dt = Utc.with_ymd_and_hms(2026, 1, 12, 19, 0, 0).unwrap();
        let formatted = format_datetime_for_ics(&dt);
        assert_eq!(formatted, "20260112T190000");

        let dt_la = dt.with_timezone(&Los_Angeles);
        let formatted_la = format_datetime_for_ics(&dt_la);
        assert_eq!(formatted_la, "20260112T110000");
    }

    #[test]
    fn test_quote_ics_parameter_value_quotes_and_strips_double_quotes() {
        let cases = [
            ("plain value", "Simple Venue", "Simple Venue"),
            ("comma", "Venue, With Comma", "\"Venue, With Comma\""),
            ("semicolon", "Room A; Floor 2", "\"Room A; Floor 2\""),
            ("colon", "Hall: B", "\"Hall: B\""),
            (
                "double quotes",
                r#"Joe's "Best" Venue, 123 Main St"#,
                r#""Joe's Best Venue, 123 Main St""#,
            ),
            (
                "line breaks",
                "Hall\r\nURL:https://evil.test\rB\nC",
                "\"Hall  URL:https://evil.test B C\"",
            ),
        ];

        for (case, input, expected) in cases {
            assert_eq!(quote_ics_parameter_value(input), expected, "{case}");
        }
    }

    // Helpers

    fn sample_event(canceled: bool) -> EventSummary {
        EventSummary {
            attendee_approval_required: false,
            canceled,
            cohosts: vec![],
            community_display_name: "Test Community".to_string(),
            community_name: "test-community".to_string(),
            event_id: Uuid::parse_str("00000000-0000-0000-0000-000000000001").unwrap(),
            group_category_name: "Community".to_string(),
            group_name: "Test Group".to_string(),
            group_slug: "test-group".to_string(),
            has_external_payment: false,
            has_registration_questions: false,
            has_related_events: false,
            has_ticket_types: true,
            kind: EventKind::InPerson,
            logo_url: "https://example.test/logo.png".to_string(),
            name: "Test Event".to_string(),
            published: true,
            slug: "test-event".to_string(),
            test_event: false,
            timezone: Los_Angeles,

            attendee_count: None,
            capacity: None,
            created_by_display_name: None,
            created_by_username: None,
            delete_eligibility: None,
            description_short: Some("Short description".to_string()),
            ends_at: Some(Utc.with_ymd_and_hms(2026, 1, 12, 21, 0, 0).unwrap()),
            event_series_id: None,
            group_slug_pretty: None,
            latitude: Some(37.78),
            logo_dark_url: None,
            longitude: Some(-122.42),
            meeting_join_instructions: None,
            meeting_join_url: Some("https://example.test/live".to_string()),
            meeting_password: Some("secret123".to_string()),
            meeting_provider: None,
            payment_currency_code: None,
            pending_cohosts_count: None,
            registration_ends_at: None,
            registration_starts_at: None,
            remaining_capacity: Some(15),
            starts_at: Some(Utc.with_ymd_and_hms(2026, 1, 12, 19, 0, 0).unwrap()),
            ticket_types: None,
            waitlist_count: 0,
            waitlist_enabled: false,
            venue_address: Some("123 Main St".to_string()),
            venue_city: Some("San Francisco".to_string()),
            venue_country_code: Some("US".to_string()),
            venue_country_name: Some("United States".to_string()),
            venue_name: Some("Test Venue".to_string()),
            venue_state_code: Some("CA".to_string()),
            venue_state_name: Some("California".to_string()),
            venue_zip_code: Some("94105".to_string()),
        }
    }
}

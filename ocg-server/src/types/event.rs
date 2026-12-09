//! Event type definitions.

use std::collections::{BTreeMap, HashSet};

use chrono::{DateTime, Duration, NaiveDate, Utc};
use chrono_tz::Tz;
use garde::Validate;
use serde::{Deserialize, Serialize};
use serde_with::skip_serializing_none;
use uuid::Uuid;

use crate::types::{
    community::CommunitySummary,
    group::GroupSummary,
    images::ThemedImage,
    location::{LocationParts, build_location},
    meetings::MeetingProvider,
    payments::{
        EventDiscountCode, EventPurchaseChargeModel, EventRefundRequestStatus, EventTicketType,
        ExternalPaymentInfo, TicketTaxBehavior, TicketTaxCalculationMode, TicketVenue,
        format_amount_minor,
    },
    questionnaire::{OptionalQuestionnaireAnswersForm, QuestionnaireQuestion},
    user::{User, UserSummary},
};

#[cfg(test)]
mod tests;

/// Minutes before the scheduled start when attendee meeting access opens.
const EVENT_LIVE_LEAD_TIME_MINUTES: i64 = 15;

// Event types: minimal, summary and full.

/// Minimal event information used to draw the explore map and calendar.
#[skip_serializing_none]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventMinimal {
    /// Name of the community this event belongs to (slug for URLs).
    pub community_name: String,
    /// Unique identifier for the event.
    pub event_id: Uuid,
    /// Generated URL-friendly identifier for the group hosting this event.
    pub group_slug: String,
    /// Display name of the event.
    pub name: String,
    /// URL-friendly identifier for this event.
    pub slug: String,

    /// Event end time in UTC.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub ends_at: Option<DateTime<Utc>>,
    /// Admin-managed URL-friendly identifier for the group hosting this event.
    pub group_slug_pretty: Option<String>,
    /// Latitude of the event's own location.
    pub latitude: Option<f64>,
    /// Longitude of the event's own location.
    pub longitude: Option<f64>,
    /// UTC timestamp when the event starts.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub starts_at: Option<DateTime<Utc>>,
}

/// Summary event information.
#[skip_serializing_none]
#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventSummary {
    /// Whether attendance requests require organizer approval.
    #[serde(default)]
    pub attendee_approval_required: bool,
    /// Whether the event has been canceled.
    pub canceled: bool,
    /// Groups publicly credited as co-hosts of the event.
    #[serde(default)]
    pub cohosts: Vec<EventCohostGroup>,
    /// Human-readable display name of the community this event belongs to.
    pub community_display_name: String,
    /// Name of the community this event belongs to (slug for URLs).
    pub community_name: String,
    /// Unique identifier for the event.
    pub event_id: Uuid,
    /// Category of the hosting group.
    pub group_category_name: String,
    /// Name of the group hosting this event.
    pub group_name: String,
    /// Generated URL-friendly identifier for the group hosting this event.
    pub group_slug: String,
    /// Whether paid tickets are collected outside the platform.
    #[serde(default)]
    pub has_external_payment: bool,
    /// Whether this event has registration questions configured.
    #[serde(default)]
    pub has_registration_questions: bool,
    /// Whether this event has active related events in the same series.
    #[serde(default)]
    pub has_related_events: bool,
    /// Whether this event has at least one configured ticket type.
    #[serde(default = "default_has_ticket_types")]
    pub has_ticket_types: bool,
    /// Type of event (in-person or virtual).
    pub kind: EventKind,
    /// URL to the event or group's logo image.
    pub logo_url: String,
    /// Display name of the event.
    pub name: String,
    /// Whether the event is published.
    pub published: bool,
    /// URL-friendly identifier for this event.
    pub slug: String,
    /// Whether the event was created only for testing.
    #[serde(default)]
    pub test_event: bool,
    /// Timezone in which the event times should be displayed.
    pub timezone: Tz,
    /// Current number of users on the waiting list.
    #[serde(default)]
    pub waitlist_count: i32,
    /// Whether joining the waiting list is enabled for the event.
    #[serde(default)]
    pub waitlist_enabled: bool,

    /// Number of occupied attendee seats when available.
    pub attendee_count: Option<i32>,
    /// Maximum capacity for the event.
    pub capacity: Option<i32>,
    /// Display name for the user who created the event, in dashboard views.
    pub created_by_display_name: Option<String>,
    /// Username for the user who created the event, in dashboard views.
    pub created_by_username: Option<String>,
    /// Dashboard deletion eligibility for this event.
    pub delete_eligibility: Option<EventDeleteEligibility>,
    /// Brief event description for listings.
    pub description_short: Option<String>,
    /// Event end time in UTC.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub ends_at: Option<DateTime<Utc>>,
    /// Linked event series identifier, when the event was created as recurring.
    pub event_series_id: Option<Uuid>,
    /// Admin-managed URL-friendly identifier for the group hosting this event.
    pub group_slug_pretty: Option<String>,
    /// Latitude of the event's location.
    pub latitude: Option<f64>,
    /// URL to the logo image shown in dark mode in place of `logo_url`,
    /// taken from the same level (event, group or community) as `logo_url`.
    pub logo_dark_url: Option<String>,
    /// Longitude of the event's location.
    pub longitude: Option<f64>,
    /// Extra instructions attendees need to join the meeting.
    pub meeting_join_instructions: Option<String>,
    /// URL to join the meeting.
    pub meeting_join_url: Option<String>,
    /// Password required to join the meeting.
    pub meeting_password: Option<String>,
    /// Desired meeting provider for this event.
    pub meeting_provider: Option<MeetingProvider>,
    /// Event currency used for ticket purchases.
    pub payment_currency_code: Option<String>,
    /// Number of unanswered co-host invitations, in dashboard views.
    pub pending_cohosts_count: Option<i32>,
    /// Registration end time in UTC.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub registration_ends_at: Option<DateTime<Utc>>,
    /// Registration start time in UTC.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub registration_starts_at: Option<DateTime<Utc>>,
    /// Remaining capacity after subtracting registered attendees.
    pub remaining_capacity: Option<i32>,
    /// UTC timestamp when the event starts.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub starts_at: Option<DateTime<Utc>>,
    /// Ticket types available for the event.
    pub ticket_types: Option<Vec<EventTicketType>>,
    /// Street address of the venue.
    pub venue_address: Option<String>,
    /// City where the event venue is located (for in-person events).
    pub venue_city: Option<String>,
    /// ISO country code of the venue's location.
    pub venue_country_code: Option<String>,
    /// Full country name of the venue's location.
    pub venue_country_name: Option<String>,
    /// Name of the venue.
    pub venue_name: Option<String>,
    /// ISO state or province code of the venue's location.
    pub venue_state_code: Option<String>,
    /// Full state or province name of the venue's location.
    pub venue_state_name: Option<String>,
    /// Venue zip code.
    #[serde(alias = "zip_code")]
    pub venue_zip_code: Option<String>,
}

impl EventSummary {
    /// Returns whether the event can currently be deleted.
    pub fn can_delete(&self) -> bool {
        self.delete_eligibility
            .is_none_or(|eligibility| eligibility == EventDeleteEligibility::Allowed)
    }

    /// Returns the comma-separated names of the event co-hosts.
    pub fn cohost_names(&self) -> String {
        cohost_names(&self.cohosts)
    }

    /// Returns dashboard tooltip text for the user who created the event.
    pub fn created_by_tooltip(&self) -> Option<String> {
        match (
            self.created_by_display_name.as_deref(),
            self.created_by_username.as_deref(),
        ) {
            (Some(display_name), Some(username)) if display_name != username => {
                Some(format!("Created by {display_name} (@{username})"))
            }
            (Some(display_name), _) => Some(format!("Created by {display_name}")),
            (None, Some(username)) => Some(format!("Created by @{username}")),
            (None, None) => None,
        }
    }

    /// Returns the dashboard explanation when deletion is unavailable.
    pub fn delete_unavailable_title(&self) -> Option<&'static str> {
        match self.delete_eligibility {
            Some(EventDeleteEligibility::CancelFirst) => {
                Some("Cancel this event before deleting it.")
            }
            Some(EventDeleteEligibility::RefundsPending) => {
                Some("Resolve pending checkouts and refunds before deleting this event.")
            }
            Some(EventDeleteEligibility::Allowed) | None => None,
        }
    }

    /// Returns the cheapest attendee-facing ticket price available right now.
    pub fn formatted_ticket_price_badge(&self) -> Option<String> {
        format_ticket_price_badge(
            self.payment_currency_code.as_deref(),
            self.ticket_types.as_deref(),
        )
    }

    /// Returns true when the scheduled start time has been reached.
    pub fn has_started(&self) -> bool {
        self.starts_at.is_some_and(|starts_at| starts_at <= Utc::now())
    }

    /// Returns true when the event has at least one configured ticket type.
    pub fn has_ticket_types(&self) -> bool {
        self.has_ticket_types
            || self
                .ticket_types
                .as_deref()
                .is_some_and(|ticket_types| !ticket_types.is_empty())
    }

    /// Returns true when the given group is credited as a co-host of the event.
    pub fn is_cohosted_by(&self, group_id: Uuid) -> bool {
        self.cohosts.iter().any(|cohost| cohost.group_id == group_id)
    }

    /// Check if the event is in the past.
    pub fn is_past(&self) -> bool {
        self.is_past_at(Utc::now())
    }

    /// Returns whether the event ended, or started without an end time, before `now`.
    pub fn is_past_at(&self, now: DateTime<Utc>) -> bool {
        let reference_time = self.ends_at.or(self.starts_at);
        match reference_time {
            Some(time) => time < now,
            None => false,
        }
    }

    /// Build a display-friendly location string from available location data.
    pub fn location(&self, max_len: usize) -> Option<String> {
        let parts = LocationParts::new()
            .address(self.venue_address.as_deref())
            .city(self.venue_city.as_deref())
            .country_code(self.venue_country_code.as_deref())
            .country_name(self.venue_country_name.as_deref())
            .name(self.venue_name.as_deref())
            .state_code(self.venue_state_code.as_deref())
            .state_name(self.venue_state_name.as_deref());

        build_location(&parts, max_len)
    }

    /// Returns the group slug to use in public URLs.
    pub fn public_group_slug(&self) -> &str {
        self.group_slug_pretty.as_deref().unwrap_or(&self.group_slug)
    }

    /// Returns the dashboard explanation when publishing is unavailable.
    pub fn publish_unavailable_title(&self) -> Option<String> {
        self.pending_cohosts_count
            .filter(|count| *count > 0)
            .map(|count| format!("Waiting for {count} co-host(s) to respond."))
    }

    /// Returns true when attendee registration is currently open.
    pub fn registration_window_is_open(&self) -> bool {
        registration_window_is_open(
            self.registration_starts_at,
            self.registration_ends_at,
            self.starts_at,
        )
    }

    /// Returns user-facing registration window copy.
    ///
    /// Suppresses open-window copy when no ticket types exist so visitors are not
    /// told registration is open while ticketing is still unconfigured.
    pub fn registration_window_message(&self) -> Option<String> {
        if !self.has_ticket_types() && self.registration_window_is_open() {
            return None;
        }
        registration_window_message(
            self.registration_starts_at,
            self.registration_ends_at,
            self.starts_at,
            self.timezone,
        )
    }

    /// Returns disabled-control tooltip copy when registration is unavailable.
    pub fn registration_window_unavailable_title(&self) -> Option<String> {
        registration_window_unavailable_title(
            self.registration_starts_at,
            self.registration_ends_at,
            self.starts_at,
            self.timezone,
        )
    }

    /// Returns the sole active public ticket type with a current price.
    pub fn single_public_ticket_type(&self) -> Option<&EventTicketType> {
        single_public_ticket_type(self.ticket_types.as_deref())
    }

    /// Returns true when the given ticket type has no seats left.
    pub fn ticket_type_is_sold_out(&self, event_ticket_type_id: &Uuid) -> bool {
        self.ticket_types.as_deref().is_some_and(|ticket_types| {
            ticket_types.iter().any(|ticket_type| {
                ticket_type.event_ticket_type_id == *event_ticket_type_id && ticket_type.sold_out
            })
        })
    }
}

/// Full event information.
#[skip_serializing_none]
#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct EventFull {
    /// Whether attendance requests require organizer approval.
    #[serde(default)]
    pub attendee_approval_required: bool,
    /// Number of occupied attendee seats.
    #[serde(default)]
    pub attendee_count: i32,
    /// Whether the event has been canceled.
    pub canceled: bool,
    /// Event category information.
    pub category_name: String,
    /// Groups publicly credited as co-hosts of the event.
    #[serde(default)]
    pub cohosts: Vec<EventCohostGroup>,
    /// Community this event belongs to.
    pub community: CommunitySummary,
    /// When the event was created.
    #[serde(with = "chrono::serde::ts_seconds")]
    pub created_at: DateTime<Utc>,
    /// Full event description.
    pub description: String,
    /// Unique identifier for the event.
    pub event_id: Uuid,
    /// Group hosting the event.
    pub group: GroupSummary,
    /// Whether this event has registration questions configured.
    #[serde(default)]
    pub has_registration_questions: bool,
    /// Whether this event has active related events in the same series.
    #[serde(default)]
    pub has_related_events: bool,
    /// Whether any ticket purchases already exist for this event.
    pub has_ticket_purchases: bool,
    /// Whether this event has at least one configured ticket type.
    #[serde(default = "default_has_ticket_types")]
    pub has_ticket_types: bool,
    /// Event hosts.
    pub hosts: Vec<User>,
    /// Type of event (in-person, online, hybrid).
    pub kind: EventKind,
    /// Labels shared by the event sessions and CFS submissions.
    #[serde(default)]
    pub labels: Vec<EventLabel>,
    /// URL to the event logo.
    pub logo_url: String,
    /// Stripe Tax Rate identifiers selected for manual tax.
    #[serde(default)]
    pub manual_tax_rate_ids: Vec<String>,
    /// Event title.
    pub name: String,
    /// Event organizers, in display order.
    pub organizers: Vec<User>,
    /// Whether the event is published.
    pub published: bool,
    /// Registration questions configured for the event.
    #[serde(default)]
    pub registration_questions: Vec<QuestionnaireQuestion>,
    /// Whether registration questions are read-only for this event.
    #[serde(default)]
    pub registration_questions_locked: bool,
    /// Event sessions grouped by day.
    pub sessions: BTreeMap<NaiveDate, Vec<Session>>,
    /// URL slug of the event.
    pub slug: String,
    /// Event speakers (at the event level).
    pub speakers: Vec<Speaker>,
    /// Event sponsors.
    pub sponsors: Vec<EventSponsor>,
    /// Whether ticket prices include tax or have tax added at Checkout.
    pub tax_behavior: TicketTaxBehavior,
    /// Automatic Stripe Tax, manual Stripe rates, or no tax collection.
    pub tax_calculation_mode: TicketTaxCalculationMode,
    /// Whether the event was created only for testing.
    #[serde(default)]
    pub test_event: bool,
    /// Timezone for event times.
    pub timezone: Tz,
    /// Current number of users on the waiting list.
    pub waitlist_count: i32,
    /// Whether joining the waiting list is enabled for the event.
    pub waitlist_enabled: bool,

    /// URL to the event banner image shown in dark mode in place of
    /// `banner_url`. On its own, without `banner_url`, it is ignored.
    pub banner_dark_url: Option<String>,
    /// URL to the event mobile banner image shown in dark mode in place of
    /// `banner_mobile_url`. On its own, without `banner_mobile_url`, it is
    /// ignored.
    pub banner_mobile_dark_url: Option<String>,
    /// URL to the event banner image optimized for mobile devices.
    pub banner_mobile_url: Option<String>,
    /// URL to the event banner image.
    pub banner_url: Option<String>,
    /// Maximum capacity for the event.
    pub capacity: Option<i32>,
    /// Call for speakers description.
    pub cfs_description: Option<String>,
    /// Whether call for speakers is enabled.
    pub cfs_enabled: Option<bool>,
    /// Call for speakers end time in UTC.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub cfs_ends_at: Option<DateTime<Utc>>,
    /// Call for speakers start time in UTC.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub cfs_starts_at: Option<DateTime<Utc>>,
    /// URL to the event's own logo shown in dark mode in place of
    /// `custom_logo_url`. On its own, without `custom_logo_url`, it is
    /// ignored.
    pub custom_logo_dark_url: Option<String>,
    /// URL to the event's own logo, without the group or community fallback.
    pub custom_logo_url: Option<String>,
    /// Brief event description.
    pub description_short: Option<String>,
    /// Discount codes configured for the event.
    pub discount_codes: Option<Vec<EventDiscountCode>>,
    /// Event end time in UTC.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub ends_at: Option<DateTime<Utc>>,
    /// Whether event reminder notifications are enabled.
    pub event_reminder_enabled: Option<bool>,
    /// Linked event series identifier, when the event was created as recurring.
    pub event_series_id: Option<Uuid>,
    /// Organizer-supplied instructions for paying outside the platform.
    pub external_payment_instructions: Option<String>,
    /// External payment URL required for paid events in external mode.
    pub external_payment_url: Option<String>,
    /// Organizer-confirmation window in hours for external payments.
    pub external_payment_window_hours: Option<i32>,
    /// Latitude of the event's location.
    pub latitude: Option<f64>,
    /// Legacy event hosts.
    pub legacy_hosts: Option<Vec<LegacyUser>>,
    /// Legacy event speakers.
    pub legacy_speakers: Option<Vec<LegacyUser>>,
    /// URL to the logo image shown in dark mode in place of `logo_url`,
    /// taken from the same level (event, group or community) as `logo_url`.
    pub logo_dark_url: Option<String>,
    /// Longitude of the event's location.
    pub longitude: Option<f64>,
    /// Luma URL for the event.
    pub luma_url: Option<String>,
    /// Error message if meeting sync failed.
    pub meeting_error: Option<String>,
    /// Meeting hosts to synchronize with provider (email addresses).
    pub meeting_hosts: Option<Vec<String>>,
    /// Whether the event meeting is in sync.
    pub meeting_in_sync: Option<bool>,
    /// Extra instructions attendees need to join the event meeting.
    pub meeting_join_instructions: Option<String>,
    /// URL to join the meeting.
    pub meeting_join_url: Option<String>,
    /// Password required to join the event meeting.
    pub meeting_password: Option<String>,
    /// Desired meeting provider for this event.
    pub meeting_provider: Option<MeetingProvider>,
    /// Public URL for the meeting recording.
    pub meeting_recording_public_url: Option<String>,
    /// Whether the meeting recording is publicly visible.
    pub meeting_recording_published: Option<bool>,
    /// Read-only raw URLs for synced provider recordings.
    pub meeting_recording_raw_urls: Option<Vec<String>>,
    /// Whether automatic event meetings should be recorded.
    pub meeting_recording_requested: Option<bool>,
    /// Organizer-managed final URL for meeting recording.
    pub meeting_recording_url: Option<String>,
    /// Whether the event requests a meeting.
    pub meeting_requested: Option<bool>,
    /// Meetup.com URL for the event.
    pub meetup_url: Option<String>,
    /// Currency used for event ticket purchases.
    pub payment_currency_code: Option<String>,
    /// URLs to event photos.
    pub photos_urls: Option<Vec<String>>,
    /// When the event was published.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub published_at: Option<DateTime<Utc>>,
    /// Registration end time in UTC.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub registration_ends_at: Option<DateTime<Utc>>,
    /// Registration start time in UTC.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub registration_starts_at: Option<DateTime<Utc>>,
    /// Remaining capacity after subtracting registered attendees.
    pub remaining_capacity: Option<i32>,
    /// Legal name of the entity selling tickets on the event's payment rail.
    pub seller_display_name: Option<String>,
    /// Event start time in UTC.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub starts_at: Option<DateTime<Utc>>,
    /// Event tags for categorization.
    pub tags: Option<Vec<String>>,
    /// Ticket types available for the event.
    pub ticket_types: Option<Vec<EventTicketType>>,
    /// Street address of the venue.
    pub venue_address: Option<String>,
    /// City where the event takes place.
    pub venue_city: Option<String>,
    /// ISO country code of the venue's location.
    pub venue_country_code: Option<String>,
    /// Full country name of the venue's location.
    pub venue_country_name: Option<String>,
    /// Name of the venue.
    pub venue_name: Option<String>,
    /// ISO state or province code of the venue's location.
    pub venue_state_code: Option<String>,
    /// Full state or province name of the venue's location.
    pub venue_state_name: Option<String>,
    /// Venue zip code.
    pub venue_zip_code: Option<String>,
}

impl EventFull {
    /// Collect the unique labels assigned to the event sessions, sorted by name.
    pub fn agenda_labels(&self) -> Vec<&EventLabel> {
        // Collect each session label once
        let mut seen = HashSet::new();
        let mut labels: Vec<&EventLabel> = self
            .sessions
            .values()
            .flatten()
            .flat_map(|session| &session.labels)
            .filter(|label| seen.insert(label.event_label_id))
            .collect();

        // Sort labels by name
        labels.sort_by(|a, b| a.name.cmp(&b.name));
        labels
    }

    /// Returns the desktop banner of the first level that has one (event,
    /// group, then community), with that level's dark mode variant.
    pub fn banner(&self) -> ThemedImage<'_> {
        ThemedImage::first_or(
            [
                (self.banner_url.as_deref(), self.banner_dark_url.as_deref()),
                (
                    self.group.banner_url.as_deref(),
                    self.group.banner_dark_url.as_deref(),
                ),
            ],
            self.community.banner(),
        )
    }

    /// Returns the mobile banner of the first level that has one (event,
    /// group, then community), with that level's dark mode variant.
    pub fn banner_mobile(&self) -> ThemedImage<'_> {
        ThemedImage::first_or(
            [
                (
                    self.banner_mobile_url.as_deref(),
                    self.banner_mobile_dark_url.as_deref(),
                ),
                (
                    self.group.banner_mobile_url.as_deref(),
                    self.group.banner_mobile_dark_url.as_deref(),
                ),
            ],
            self.community.banner_mobile(),
        )
    }

    /// Check if call for speakers has closed.
    pub fn cfs_is_closed(&self) -> bool {
        if self.cfs_enabled.unwrap_or(false)
            && let Some(ends_at) = self.cfs_ends_at
        {
            return Utc::now() >= ends_at;
        }
        false
    }

    /// Check if call for speakers is enabled.
    pub fn cfs_is_enabled(&self) -> bool {
        self.cfs_enabled.unwrap_or(false)
    }

    /// Check if call for speakers is open.
    pub fn cfs_is_open(&self) -> bool {
        if self.cfs_enabled.unwrap_or(false)
            && let (Some(starts_at), Some(ends_at)) = (self.cfs_starts_at, self.cfs_ends_at)
        {
            let now = Utc::now();
            return now >= starts_at && now < ends_at;
        }
        false
    }

    /// Check if call for speakers has not started yet.
    pub fn cfs_is_upcoming(&self) -> bool {
        if self.cfs_enabled.unwrap_or(false)
            && let Some(starts_at) = self.cfs_starts_at
        {
            return Utc::now() < starts_at;
        }
        false
    }

    /// Returns the Google Maps directions URL for the event venue, if it has one.
    ///
    /// Coordinates are preferred over the location text. Virtual events have no
    /// venue, so they never get a URL.
    pub fn directions_url(&self) -> Option<String> {
        // Virtual events have no venue to navigate to
        if self.kind == EventKind::Virtual {
            return None;
        }

        // Select the most precise destination available
        let destination = match (self.latitude, self.longitude) {
            (Some(latitude), Some(longitude)) => format!("{latitude},{longitude}"),
            _ => self.location(usize::MAX)?,
        };

        // Encode the destination as a query parameter
        let query =
            serde_urlencoded::to_string([("api", "1"), ("destination", destination.as_str())])
                .ok()?;

        Some(format!("https://www.google.com/maps/dir/?{query}"))
    }

    /// Check if event reminders are enabled.
    pub fn event_reminder_is_enabled(&self) -> bool {
        self.event_reminder_enabled.unwrap_or(true)
    }

    /// Returns the cheapest attendee-facing ticket price available right now.
    pub fn formatted_ticket_price_badge(&self) -> Option<String> {
        format_ticket_price_badge(
            self.payment_currency_code.as_deref(),
            self.ticket_types.as_deref(),
        )
    }

    /// Returns true when every public ticket type currently has a zero price.
    pub fn has_only_free_visible_ticket_types(&self) -> bool {
        let ticket_types = self.visible_ticket_types();

        !ticket_types.is_empty()
            && ticket_types
                .iter()
                .all(|ticket_type| ticket_type.current_amount_minor() == Some(0))
    }

    /// Returns true when attendees can currently select a ticket.
    pub fn has_sellable_ticket_types(&self) -> bool {
        has_sellable_ticket_types(self.ticket_types.as_deref())
    }

    /// Returns true when the event can use the plain RSVP experience.
    pub fn has_single_free_public_ticket_type(&self) -> bool {
        self.single_free_public_ticket_type().is_some()
    }

    /// Returns true when at least one public ticket type is sold out.
    pub fn has_sold_out_visible_ticket_types(&self) -> bool {
        self.visible_ticket_types()
            .iter()
            .any(|ticket_type| ticket_type.sold_out)
    }

    /// Returns true when the event start time has been reached.
    pub fn has_started(&self) -> bool {
        self.has_started_at(Utc::now())
    }

    /// Returns true when the event start time is at or before `now`.
    pub fn has_started_at(&self, now: DateTime<Utc>) -> bool {
        self.starts_at.is_some_and(|starts_at| starts_at <= now)
    }

    /// Returns true when the event has at least one configured ticket type.
    pub fn has_ticket_types(&self) -> bool {
        self.has_ticket_types
            || self
                .ticket_types
                .as_deref()
                .is_some_and(|ticket_types| !ticket_types.is_empty())
    }

    /// Returns true when the event page has at least one public ticket type.
    pub fn has_visible_ticket_types(&self) -> bool {
        !self.visible_ticket_types().is_empty()
    }

    /// Check if the event is currently live, including attendee access lead time.
    pub fn is_live(&self) -> bool {
        match (self.starts_at, self.ends_at) {
            (Some(starts_at), Some(ends_at)) => {
                let now = Utc::now();
                let live_starts_at = starts_at - Duration::minutes(EVENT_LIVE_LEAD_TIME_MINUTES);

                now >= live_starts_at && now <= ends_at
            }
            _ => false,
        }
    }

    /// Returns true when any configured ticket price can require payment.
    pub fn is_paid_capable(&self) -> bool {
        has_paid_capable_ticket_types(self.ticket_types.as_deref())
    }

    /// Check if the event is in the past.
    pub fn is_past(&self) -> bool {
        self.is_past_at(Utc::now())
    }

    /// Returns whether the event ended, or started without an end time, before `now`.
    pub fn is_past_at(&self, now: DateTime<Utc>) -> bool {
        let reference_time = self.ends_at.or(self.starts_at);
        match reference_time {
            Some(time) => time < now,
            None => false,
        }
    }

    /// Build a display-friendly location string from available location data.
    pub fn location(&self, max_len: usize) -> Option<String> {
        let parts = LocationParts::new()
            .address(self.venue_address.as_deref())
            .city(self.venue_city.as_deref())
            .country_code(self.venue_country_code.as_deref())
            .country_name(self.venue_country_name.as_deref())
            .name(self.venue_name.as_deref())
            .state_code(self.venue_state_code.as_deref())
            .state_name(self.venue_state_name.as_deref());

        build_location(&parts, max_len)
    }

    /// Returns true when attendee registration is currently open.
    pub fn registration_window_is_open(&self) -> bool {
        registration_window_is_open(
            self.registration_starts_at,
            self.registration_ends_at,
            self.starts_at,
        )
    }

    /// Returns user-facing registration window copy.
    ///
    /// Suppresses open-window copy when no ticket types exist so visitors are not
    /// told registration is open while ticketing is still unconfigured.
    pub fn registration_window_message(&self) -> Option<String> {
        if !self.has_ticket_types() && self.registration_window_is_open() {
            return None;
        }
        registration_window_message(
            self.registration_starts_at,
            self.registration_ends_at,
            self.starts_at,
            self.timezone,
        )
    }

    /// Returns disabled-control tooltip copy when registration is unavailable.
    pub fn registration_window_unavailable_title(&self) -> Option<String> {
        registration_window_unavailable_title(
            self.registration_starts_at,
            self.registration_ends_at,
            self.starts_at,
            self.timezone,
        )
    }

    /// Returns the attendee-selectable ticket types for the event page.
    pub fn sellable_ticket_types(&self) -> Vec<&EventTicketType> {
        self.ticket_types.as_ref().map_or_default(|ticket_types| {
            ticket_types
                .iter()
                .filter(|ticket_type| ticket_type.is_sellable_now())
                .collect()
        })
    }

    /// Returns whether attendee prices require an additional-tax label.
    pub fn shows_additional_ticket_tax(&self) -> bool {
        self.tax_calculation_mode.collects_tax()
            && self.tax_behavior == TicketTaxBehavior::Exclusive
    }

    /// Returns the sole active, public, free ticket type when the event is a simple RSVP.
    pub fn single_free_public_ticket_type(&self) -> Option<&EventTicketType> {
        single_free_public_ticket_type(self.ticket_types.as_deref())
    }

    /// Collect all unique speaker user IDs (event-level + session-level).
    pub fn speakers_ids(&self) -> Vec<Uuid> {
        // Event-level speakers
        let mut ids: HashSet<Uuid> = self.speakers.iter().map(|s| s.user.user_id).collect();

        // Session-level speakers
        for sessions in self.sessions.values() {
            for session in sessions {
                for speaker in &session.speakers {
                    ids.insert(speaker.user.user_id);
                }
            }
        }

        let mut ids: Vec<Uuid> = ids.into_iter().collect();
        ids.sort();
        ids
    }

    /// Builds the provider venue from the persisted venue fields.
    pub fn ticket_venue(&self) -> TicketVenue {
        TicketVenue {
            address: self.venue_address.clone().unwrap_or_default(),
            city: self.venue_city.clone().unwrap_or_default(),
            country_code: self.venue_country_code.clone().unwrap_or_default(),
            name: self.venue_name.clone().unwrap_or_default(),
            zip_code: self.venue_zip_code.clone().unwrap_or_default(),

            state_code: self.venue_state_code.clone(),
            state_name: self.venue_state_name.clone(),
        }
    }

    /// Returns active ticket types shown in the tickets modal, sorted by price.
    pub fn visible_ticket_types(&self) -> Vec<&EventTicketType> {
        let mut ticket_types: Vec<_> = self.ticket_types.as_ref().map_or_default(|ticket_types| {
            ticket_types
                .iter()
                .filter(|ticket_type| {
                    ticket_type.active && ticket_type.current_amount_minor().is_some()
                })
                .collect()
        });

        ticket_types
            .sort_by_key(|ticket_type| ticket_type.current_amount_minor().unwrap_or_default());
        ticket_types
    }
}

impl From<&EventFull> for EventSummary {
    fn from(event: &EventFull) -> Self {
        EventSummary {
            attendee_approval_required: event.attendee_approval_required,
            canceled: event.canceled,
            cohosts: event.cohosts.clone(),
            community_display_name: event.community.display_name.clone(),
            community_name: event.community.name.clone(),
            event_id: event.event_id,
            group_category_name: event.group.category.name.clone(),
            group_name: event.group.name.clone(),
            group_slug: event.group.slug.clone(),
            has_external_payment: event.external_payment_url.is_some(),
            has_registration_questions: event.has_registration_questions
                || !event.registration_questions.is_empty(),
            has_related_events: event.has_related_events,
            has_ticket_types: event.has_ticket_types(),
            kind: event.kind.clone(),
            logo_url: event.logo_url.clone(),
            name: event.name.clone(),
            published: event.published,
            slug: event.slug.clone(),
            test_event: event.test_event,
            timezone: event.timezone,
            waitlist_count: event.waitlist_count,
            waitlist_enabled: event.waitlist_enabled,

            attendee_count: Some(event.attendee_count),
            capacity: event.capacity,
            created_by_display_name: None,
            created_by_username: None,
            delete_eligibility: None,
            description_short: event.description_short.clone(),
            ends_at: event.ends_at,
            event_series_id: event.event_series_id,
            group_slug_pretty: event.group.slug_pretty.clone(),
            latitude: event.latitude,
            logo_dark_url: event.logo_dark_url.clone(),
            longitude: event.longitude,
            meeting_join_instructions: event.meeting_join_instructions.clone(),
            meeting_join_url: event.meeting_join_url.clone(),
            meeting_password: event.meeting_password.clone(),
            meeting_provider: event.meeting_provider,
            payment_currency_code: event.payment_currency_code.clone(),
            pending_cohosts_count: None,
            registration_ends_at: event.registration_ends_at,
            registration_starts_at: event.registration_starts_at,
            remaining_capacity: event.remaining_capacity,
            starts_at: event.starts_at,
            ticket_types: event.ticket_types.clone(),
            venue_address: event.venue_address.clone(),
            venue_city: event.venue_city.clone(),
            venue_country_code: event.venue_country_code.clone(),
            venue_country_name: event.venue_country_name.clone(),
            venue_name: event.venue_name.clone(),
            venue_state_code: event.venue_state_code.clone(),
            venue_state_name: event.venue_state_name.clone(),
            venue_zip_code: event.venue_zip_code.clone(),
        }
    }
}

// Other related types.

/// Session proposal summary for a submission.
#[skip_serializing_none]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct CfsSessionProposal {
    /// Session proposal identifier.
    pub session_proposal_id: Uuid,
    /// Proposal title.
    pub title: String,

    /// Co-speaker information.
    pub co_speaker: Option<UserSummary>,
    /// Proposal description.
    pub description: Option<String>,
    /// Duration in minutes.
    pub duration_minutes: Option<i32>,
    /// Session proposal level identifier.
    pub session_proposal_level_id: Option<String>,
    /// Session proposal level display name.
    pub session_proposal_level_name: Option<String>,
}

/// Origin of an event admission offer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, strum::Display)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum EventAdmissionOfferSource {
    /// Offer created after an organizer approved an attendance request.
    Approval,
    /// Offer created directly by an organizer.
    OrganizerInvitation,
    /// Offer created after promotion from a ticket waiting list.
    Waitlist,
}

/// Lifecycle status of an event admission offer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, strum::Display)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum EventAdmissionOfferStatus {
    /// Offer was canceled by an organizer or event lifecycle transition.
    Canceled,
    /// Recipient started checkout against the offer.
    CheckoutPending,
    /// Recipient completed attendance enrollment through the offer.
    Completed,
    /// Recipient declined the offer.
    Declined,
    /// Offer deadline elapsed before completion.
    Expired,
    /// Offer is available for the recipient to claim.
    Pending,
}

/// Public RSVP, approval request, or waitlist form data.
#[derive(Debug, Clone, Default, Deserialize, Validate)]
pub(crate) struct EventAttendanceInput {
    /// Ticket type selected by the attendee.
    #[garde(skip)]
    pub event_ticket_type_id: Option<Uuid>,
    /// Questionnaire answers encoded as JSON.
    #[serde(default, flatten)]
    #[garde(dive)]
    pub registration_answers: OptionalQuestionnaireAnswersForm,
}

/// Event category information.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventCategory {
    /// Category identifier.
    pub event_category_id: Uuid,
    /// Category name.
    pub name: String,
    /// URL-friendly identifier.
    pub slug: String,

    /// Number of events currently using this category.
    pub events_count: Option<usize>,
}

/// Group credited as a co-host of an event.
#[skip_serializing_none]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EventCohostGroup {
    /// Human-readable display name of the co-host group's community.
    pub community_display_name: String,
    /// Name of the co-host group's community (slug for URLs).
    pub community_name: String,
    /// Co-host group identifier.
    pub group_id: Uuid,
    /// URL to the co-host group's logo, falling back to its community logo.
    pub logo_url: String,
    /// Co-host group display name.
    pub name: String,
    /// Generated URL-friendly identifier for the co-host group.
    pub slug: String,

    /// URL to the logo image shown in dark mode in place of `logo_url`,
    /// taken from the same level (group or community) as `logo_url`.
    pub logo_dark_url: Option<String>,
    /// Admin-managed URL-friendly identifier for the co-host group.
    pub slug_pretty: Option<String>,
}

impl EventCohostGroup {
    /// Returns the group slug to use in public URLs.
    pub fn public_slug(&self) -> &str {
        self.slug_pretty.as_deref().unwrap_or(&self.slug)
    }
}

/// Status of a group's co-hosting of an event.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, strum::Display, strum::EnumString,
)]
#[serde(rename_all = "kebab-case")]
#[strum(serialize_all = "kebab-case")]
pub enum EventCohostStatus {
    /// The co-host group approved the invitation.
    Approved,
    /// The co-host group withdrew after approving.
    Canceled,
    /// The event was canceled while the co-hosting was open.
    EventCanceled,
    /// The event was deleted while the co-hosting was open.
    EventDeleted,
    /// The invitation awaits the co-host group's response.
    Pending,
    /// The co-host group rejected the invitation.
    Rejected,
    /// The owning group removed the co-host.
    Removed,
}

impl EventCohostStatus {
    /// Returns the user-facing label for the status.
    pub fn display_name(self) -> &'static str {
        match self {
            EventCohostStatus::Approved => "Approved",
            EventCohostStatus::Canceled => "Canceled",
            EventCohostStatus::EventCanceled => "Event canceled",
            EventCohostStatus::EventDeleted => "Event deleted",
            EventCohostStatus::Pending => "Pending",
            EventCohostStatus::Rejected => "Rejected",
            EventCohostStatus::Removed => "Removed by organizer",
        }
    }
}

/// Dashboard eligibility for deleting an event.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum EventDeleteEligibility {
    /// The event can be deleted now.
    Allowed,
    /// The event must be canceled before deletion.
    CancelFirst,
    /// Checkout or refund work must settle before deletion.
    RefundsPending,
}

/// Context returned after event enrollment reconciliation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EventEnrollmentReconciliationOutcome {
    /// Community containing the reconciled event.
    pub community_id: Uuid,
    /// Reconciled event identifier.
    pub event_id: Uuid,
    /// Group containing the reconciled event.
    pub group_id: Uuid,
}

/// Current enrollment state for a user's relationship to an event.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventEnrollmentState {
    /// Whether the enrolled attendee has checked in.
    pub is_checked_in: bool,
    /// Current enrollment status.
    pub status: EventEnrollmentStatus,

    /// Active admission offer identifier.
    #[serde(default)]
    pub admission_offer_id: Option<Uuid>,
    /// Ticket type assigned to the active admission offer.
    #[serde(default)]
    pub event_ticket_type_id: Option<Uuid>,
    /// Snapshot of an unpaid external purchase the attendee must complete.
    #[serde(default)]
    pub external_payment: Option<ExternalPaymentInfo>,
    /// Whether the enrollment comes from a manual organizer invitation.
    #[serde(default)]
    pub manually_invited: bool,
    /// Purchase amount associated with the user and event.
    pub purchase_amount_minor: Option<i64>,
    /// Charge model of the current purchase, when one exists.
    #[serde(default)]
    pub purchase_charge_model: Option<EventPurchaseChargeModel>,
    /// Attendee-visible reason for a rejected refund request.
    pub refund_rejection_reason: Option<String>,
    /// Refund request state associated with the user purchase.
    pub refund_request_status: Option<EventRefundRequestStatus>,
    /// Provider URL for resuming a pending checkout.
    pub resume_checkout_url: Option<String>,
}

impl EventEnrollmentState {
    /// Returns true when the attendee can submit a refund request.
    pub fn can_request_refund(&self, starts_at: Option<DateTime<Utc>>) -> bool {
        self.status == EventEnrollmentStatus::Attendee
            && self
                .purchase_amount_minor
                .is_some_and(|purchase_amount_minor| purchase_amount_minor > 0)
            && self.refund_request_status.is_none()
            && starts_at.is_none_or(|starts_at| starts_at > Utc::now())
    }
}

/// Enrollment status for the current user on an event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, strum::EnumString)]
#[serde(rename_all = "kebab-case")]
#[strum(serialize_all = "kebab-case")]
pub enum EventEnrollmentStatus {
    /// The user became a confirmed attendee.
    Attendee,
    /// The user's invitation request was approved and can be used to attend.
    InvitationApproved,
    /// The user has no enrollment relationship with the event.
    None,
    /// The user's ticket offer expired before it was claimed.
    OfferExpired,
    /// The user requested an invitation and is waiting for review.
    PendingApproval,
    /// The user started checkout but has not completed payment yet.
    PendingPayment,
    /// The user's seat is reserved until registration questions are answered.
    RegistrationQuestionsPending,
    /// The user's invitation request was rejected.
    Rejected,
    /// The user joined the waiting list.
    Waitlisted,
}

/// Status of an event invitation request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, strum::Display)]
#[serde(rename_all = "kebab-case")]
#[strum(serialize_all = "kebab-case")]
pub enum EventInvitationRequestStatus {
    /// Invitation request was accepted.
    Accepted,
    /// Invitation request awaits review.
    Pending,
    /// Invitation request was rejected.
    Rejected,
}

/// Categorization of event attendance modes.
///
/// Distinguishes between physical, online, and mixed attendance events
/// for filtering and display purposes.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, strum::Display)]
#[serde(rename_all = "kebab-case")]
#[strum(serialize_all = "kebab-case")]
pub enum EventKind {
    /// Event supports both in-person and virtual attendance.
    Hybrid,
    /// Event requires in-person attendance.
    #[default]
    InPerson,
    /// Event is attended virtually.
    Virtual,
}

/// Event kind summary.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventKindSummary {
    /// Display name.
    pub display_name: String,
    /// Kind identifier.
    pub event_kind_id: String,
}

/// Event label shared by sessions and CFS submissions.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct EventLabel {
    /// Label color.
    pub color: String,
    /// Event label identifier.
    pub event_label_id: Uuid,
    /// Label name.
    pub name: String,
}

/// Result returned when leaving an event or waiting list.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EventLeaveOutcome {
    /// The status the user left from.
    pub left_status: EventEnrollmentStatus,
}

/// Event sponsor information.
#[skip_serializing_none]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventSponsor {
    /// Group sponsor identifier.
    pub group_sponsor_id: Uuid,
    /// Sponsor level for this event.
    pub level: String,
    /// URL to sponsor logo.
    pub logo_url: String,
    /// Sponsor name.
    pub name: String,

    /// Sponsor website URL.
    pub website_url: Option<String>,
}

/// Legacy user information.
#[skip_serializing_none]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LegacyUser {
    /// Short biography.
    pub bio: Option<String>,
    /// Display name.
    pub name: Option<String>,
    /// URL to the profile photo.
    pub photo_url: Option<String>,
    /// Professional title.
    pub title: Option<String>,
}

/// Session information within an event.
#[skip_serializing_none]
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Session {
    /// Type of session (hybrid, in-person, virtual).
    pub kind: SessionKind,
    /// Session title.
    pub name: String,
    /// Unique identifier for the session.
    pub session_id: Uuid,
    /// Session speakers.
    pub speakers: Vec<Speaker>,
    /// Session start time in UTC.
    #[serde(with = "chrono::serde::ts_seconds")]
    pub starts_at: DateTime<Utc>,

    /// Linked CFS submission identifier.
    pub cfs_submission_id: Option<Uuid>,
    /// Full session description.
    pub description: Option<String>,
    /// Session end time in UTC.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub ends_at: Option<DateTime<Utc>>,
    /// Event labels assigned to the session.
    #[serde(default)]
    pub labels: Vec<EventLabel>,
    /// Location details for the session.
    pub location: Option<String>,
    /// Error message if meeting sync failed.
    pub meeting_error: Option<String>,
    /// Meeting hosts to synchronize with provider (email addresses).
    pub meeting_hosts: Option<Vec<String>>,
    /// Whether the meeting data is in sync with the provider.
    pub meeting_in_sync: Option<bool>,
    /// Extra instructions attendees need to join the session meeting.
    pub meeting_join_instructions: Option<String>,
    /// URL to join the meeting.
    pub meeting_join_url: Option<String>,
    /// Password required to join the session meeting.
    pub meeting_password: Option<String>,
    /// Desired meeting provider for this session.
    pub meeting_provider: Option<MeetingProvider>,
    /// Public URL for the meeting recording.
    pub meeting_recording_public_url: Option<String>,
    /// Whether the meeting recording is publicly visible.
    pub meeting_recording_published: Option<bool>,
    /// Read-only raw URLs for synced provider recordings.
    pub meeting_recording_raw_urls: Option<Vec<String>>,
    /// Organizer-managed final URL for meeting recording.
    pub meeting_recording_url: Option<String>,
    /// Whether the session requests a meeting.
    pub meeting_requested: Option<bool>,
}

/// Categorization of session attendance modes.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, strum::Display)]
#[serde(rename_all = "kebab-case")]
#[strum(serialize_all = "kebab-case")]
pub enum SessionKind {
    /// Session supports both in-person and virtual attendance.
    Hybrid,
    /// Session requires in-person attendance.
    #[default]
    InPerson,
    /// Session is attended virtually.
    Virtual,
}

/// Session kind summary.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionKindSummary {
    /// Display name.
    pub display_name: String,
    /// Kind identifier.
    pub session_kind_id: String,
}

/// Session proposal details for CFS modal.
#[skip_serializing_none]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct SessionProposal {
    /// Proposal creation time.
    #[serde(with = "chrono::serde::ts_seconds")]
    pub created_at: DateTime<Utc>,
    /// Proposal description.
    pub description: String,
    /// Duration in minutes.
    pub duration_minutes: i32,
    /// Whether the proposal has already been submitted.
    pub is_submitted: bool,
    /// Session proposal identifier.
    pub session_proposal_id: Uuid,
    /// Session proposal level identifier.
    pub session_proposal_level_id: String,
    /// Session proposal level display name.
    pub session_proposal_level_name: String,
    /// Proposal status identifier.
    pub session_proposal_status_id: String,
    /// Proposal status name.
    pub status_name: String,
    /// Proposal title.
    pub title: String,

    /// Co-speaker information.
    pub co_speaker: Option<UserSummary>,
    /// Submission status identifier.
    pub submission_status_id: Option<String>,
    /// Submission status name.
    pub submission_status_name: Option<String>,
    /// Proposal last update time.
    #[serde(default, with = "chrono::serde::ts_seconds_option")]
    pub updated_at: Option<DateTime<Utc>>,
}

/// Event/session speaker details.
#[skip_serializing_none]
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Speaker {
    /// Whether the speaker is highlighted.
    #[serde(default)]
    pub featured: bool,
    /// Embedded user profile information.
    #[serde(flatten)]
    pub user: User,
}

// Helpers.

/// Returns the comma-separated names of the given co-host groups.
pub(crate) fn cohost_names(cohosts: &[EventCohostGroup]) -> String {
    cohosts
        .iter()
        .map(|cohost| cohost.name.as_str())
        .collect::<Vec<_>>()
        .join(", ")
}

/// Default value for `EventSummary::has_ticket_types` and
/// `EventFull::has_ticket_types` when deserializing older payloads that predate
/// ticketless events.
fn default_has_ticket_types() -> bool {
    true
}

/// Returns a local datetime label for registration window copy.
fn format_registration_window_time(time: DateTime<Utc>, timezone: Tz) -> String {
    time.with_timezone(&timezone)
        .format("%b %-e, %Y at %-I:%M %p %Z")
        .to_string()
}

/// Returns the attendee-facing ticket price badge content.
fn format_ticket_price_badge(
    payment_currency_code: Option<&str>,
    ticket_types: Option<&[EventTicketType]>,
) -> Option<String> {
    let sellable_amounts: Vec<_> = ticket_types?
        .iter()
        .filter(|ticket_type| ticket_type.is_sellable_now())
        .filter_map(EventTicketType::current_amount_minor)
        .collect();

    let amount_minor = sellable_amounts.iter().min().copied()?;

    if amount_minor == 0 {
        return if sellable_amounts.iter().any(|amount| *amount > 0) {
            Some("Free and up".to_string())
        } else {
            Some("Free".to_string())
        };
    }

    let currency_code = payment_currency_code?;

    Some(format!(
        "From {}",
        format_amount_minor(amount_minor, currency_code)
    ))
}

/// Returns true when attendees can currently select a ticket.
fn has_sellable_ticket_types(ticket_types: Option<&[EventTicketType]>) -> bool {
    ticket_types
        .is_some_and(|ticket_types| ticket_types.iter().any(EventTicketType::is_sellable_now))
}

/// Returns true when any configured ticket price can require payment.
fn has_paid_capable_ticket_types(ticket_types: Option<&[EventTicketType]>) -> bool {
    ticket_types.is_some_and(|ticket_types| {
        ticket_types.iter().any(|ticket_type| {
            ticket_type
                .price_windows
                .iter()
                .any(|price_window| price_window.amount_minor > 0)
        })
    })
}

/// Returns true when a registration window has been configured.
fn registration_window_configured(
    starts_at: Option<DateTime<Utc>>,
    ends_at: Option<DateTime<Utc>>,
) -> bool {
    starts_at.is_some() || ends_at.is_some()
}

/// Returns the configured or implied registration close time.
fn registration_window_effective_ends_at(
    starts_at: Option<DateTime<Utc>>,
    ends_at: Option<DateTime<Utc>>,
    event_starts_at: Option<DateTime<Utc>>,
) -> Option<DateTime<Utc>> {
    if ends_at.is_some() {
        ends_at
    } else if starts_at.is_some() {
        event_starts_at
    } else {
        None
    }
}

/// Returns true when the registration window is currently open.
fn registration_window_is_open(
    starts_at: Option<DateTime<Utc>>,
    ends_at: Option<DateTime<Utc>>,
    event_starts_at: Option<DateTime<Utc>>,
) -> bool {
    let now = Utc::now();
    let effective_ends_at =
        registration_window_effective_ends_at(starts_at, ends_at, event_starts_at);

    starts_at.is_none_or(|starts_at| now >= starts_at)
        && effective_ends_at.is_none_or(|ends_at| now < ends_at)
}

/// Returns user-facing registration window copy.
fn registration_window_message(
    starts_at: Option<DateTime<Utc>>,
    ends_at: Option<DateTime<Utc>>,
    event_starts_at: Option<DateTime<Utc>>,
    timezone: Tz,
) -> Option<String> {
    if !registration_window_configured(starts_at, ends_at) {
        return None;
    }

    let now = Utc::now();
    let effective_ends_at =
        registration_window_effective_ends_at(starts_at, ends_at, event_starts_at);
    match (starts_at, effective_ends_at) {
        (Some(starts_at), Some(ends_at)) if now < starts_at => Some(format!(
            "Registration opens {} and closes {}.",
            format_registration_window_time(starts_at, timezone),
            format_registration_window_time(ends_at, timezone),
        )),
        (_, Some(ends_at)) if now >= ends_at => Some(format!(
            "Registration closed {}.",
            format_registration_window_time(ends_at, timezone),
        )),
        (Some(_) | None, Some(ends_at)) => Some(format!(
            "Registration is open until {}.",
            format_registration_window_time(ends_at, timezone),
        )),
        (Some(starts_at), None) if now < starts_at => Some(format!(
            "Registration opens {}.",
            format_registration_window_time(starts_at, timezone),
        )),
        (Some(starts_at), None) => Some(format!(
            "Registration opened {}.",
            format_registration_window_time(starts_at, timezone),
        )),
        (None, None) => None,
    }
}

/// Returns disabled-control tooltip copy when registration is unavailable.
fn registration_window_unavailable_title(
    starts_at: Option<DateTime<Utc>>,
    ends_at: Option<DateTime<Utc>>,
    event_starts_at: Option<DateTime<Utc>>,
    timezone: Tz,
) -> Option<String> {
    let now = Utc::now();
    let effective_ends_at =
        registration_window_effective_ends_at(starts_at, ends_at, event_starts_at);

    // Explain why controls are disabled before registration opens
    if let Some(starts_at) = starts_at
        && now < starts_at
    {
        return Some(format!(
            "Registration opens {}.",
            format_registration_window_time(starts_at, timezone)
        ));
    }

    // Explain why controls are disabled after the configured or implicit close
    if let Some(ends_at) = effective_ends_at
        && now >= ends_at
    {
        return Some(format!(
            "Registration closed {}.",
            format_registration_window_time(ends_at, timezone)
        ));
    }

    None
}

/// Returns the sole active public ticket type with a current price when one exists.
fn single_public_ticket_type(ticket_types: Option<&[EventTicketType]>) -> Option<&EventTicketType> {
    let mut public_ticket_types = ticket_types?.iter().filter(|ticket_type| {
        ticket_type.active
            && ticket_type.availability
                == crate::types::payments::EventTicketTypeAvailability::Public
            && ticket_type.current_amount_minor().is_some()
    });
    let ticket_type = public_ticket_types.next()?;

    public_ticket_types.next().is_none().then_some(ticket_type)
}

/// Returns the sole active, public, free ticket type when one exists.
fn single_free_public_ticket_type(
    ticket_types: Option<&[EventTicketType]>,
) -> Option<&EventTicketType> {
    single_public_ticket_type(ticket_types)
        .filter(|ticket_type| ticket_type.current_amount_minor() == Some(0))
}

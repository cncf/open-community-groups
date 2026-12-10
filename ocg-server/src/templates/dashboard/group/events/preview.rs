//! Event preview templates and types for the group dashboard.

use askama::Template;
use chrono::NaiveDateTime;
use garde::Validate;
use serde::{Deserialize, Serialize};
use serde_with::skip_serializing_none;

use crate::{
    templates::filters,
    types::images::ThemedImage,
    validation::{EVENT_LABEL_COLORS, is_safe_image_url},
};

#[cfg(test)]
mod tests;

/// Preview status of a co-host that approved the invitation.
const COHOST_STATUS_APPROVED: &str = "approved";

/// Preview status of a co-host that has not responded yet.
const COHOST_STATUS_PENDING: &str = "pending";

// Pages templates.

/// Event preview modal template.
#[derive(Debug, Clone, Template)]
#[template(path = "dashboard/group/event_preview.html")]
pub(crate) struct Page {
    /// Prepared event preview data rendered in the modal.
    pub event: Event,
}

// Types.

/// Prepared view model for rendering the event preview.
#[derive(Debug, Clone, Default)]
pub(crate) struct Event {
    /// Dark mode variant of `banner_url`, from the same level.
    pub banner_dark_url: Option<String>,
    /// Banner image URL selected for the preview.
    pub banner_url: Option<String>,
    /// Co-hosts selected in the editor, with pending or approved status.
    pub cohosts: Vec<ContextCohost>,
    /// Community display name.
    pub community_display_name: Option<String>,
    /// Event description.
    pub description: Option<String>,
    /// Whether the event editor currently has at least one configured ticket type.
    pub has_ticket_types: bool,
    /// Event-level hosts.
    pub hosts: Vec<ContextPerson>,
    /// Submitted editor state used to build the preview.
    pub input: Input,
    /// Event kind display label.
    pub kind_label: Option<String>,
    /// Dark mode variant of `logo_url`, from the same level.
    pub logo_dark_url: Option<String>,
    /// Logo image URL selected for the preview.
    pub logo_url: Option<String>,
    /// Missing or incomplete fields to highlight.
    pub missing_fields: Vec<String>,
    /// Event organizers with a full name, in submitted order.
    pub organizers: Vec<ContextPerson>,
    /// Event photo URLs.
    pub photos: Vec<String>,
    /// Event sessions.
    pub sessions: Vec<Session>,
    /// Event-level speakers.
    pub speakers: Vec<ContextPerson>,
    /// Event sponsors.
    pub sponsors: Vec<ContextSponsor>,
    /// Venue or location label.
    pub venue_label: Option<String>,
}

impl Event {
    /// Returns the configured capacity label or an unlimited fallback.
    pub(crate) fn capacity_label(&self) -> String {
        normalize_text(self.input.capacity.clone()).unwrap_or_else(|| "Unlimited".to_string())
    }

    /// Returns the CFS date range label.
    pub(crate) fn cfs_date_label(&self) -> String {
        let starts_at = parse_datetime(self.input.cfs_starts_at.as_deref());
        let ends_at = parse_datetime(self.input.cfs_ends_at.as_deref());

        match (starts_at, ends_at) {
            (Some(starts_at), Some(ends_at)) => format!(
                "{} - {}",
                starts_at.format("%b %-e, %Y %-I:%M %p"),
                ends_at.format("%b %-e, %Y %-I:%M %p")
            ),
            (Some(starts_at), None) => {
                format!("Opens {}", starts_at.format("%b %-e, %Y %-I:%M %p"))
            }
            (None, Some(ends_at)) => format!("Closes {}", ends_at.format("%b %-e, %Y %-I:%M %p")),
            (None, None) => "Missing CFS window".to_string(),
        }
    }

    /// Returns the event date display label.
    pub(crate) fn date_label(&self) -> String {
        match parse_datetime(self.input.starts_at.as_deref()) {
            Some(starts_at) => starts_at.format("%B %-e, %Y").to_string(),
            None => "Missing start date".to_string(),
        }
    }

    /// Returns the event group display label.
    pub(crate) fn group_name(&self) -> String {
        self.input
            .context()
            .group
            .and_then(|group| first_text([group.name.as_deref(), group.slug.as_deref()]))
            .unwrap_or_else(|| "Current group".to_string())
    }

    /// Returns true when CFS details should be shown.
    pub(crate) fn has_cfs(&self) -> bool {
        option_truthy(self.input.cfs_enabled.as_deref())
    }

    /// Returns whether the event includes an online meeting component.
    pub(crate) fn has_online_component(&self) -> bool {
        matches!(
            normalize_text(self.input.kind_id.clone()).as_deref(),
            Some("virtual" | "hybrid")
        )
    }

    /// Returns true when the event has speakers, hosts, organizers, or sponsors to show.
    pub(crate) fn has_people_or_sponsors(&self) -> bool {
        !self.hosts.is_empty()
            || !self.organizers.is_empty()
            || !self.speakers.is_empty()
            || !self.sponsors.is_empty()
    }

    /// Returns whether the event includes an in-person venue component.
    pub(crate) fn has_venue_component(&self) -> bool {
        matches!(
            normalize_text(self.input.kind_id.clone()).as_deref(),
            Some("in-person" | "hybrid")
        )
    }

    /// Returns the event kind label or a missing-field placeholder.
    pub(crate) fn kind_display_label(&self) -> String {
        self.kind_label
            .clone()
            .unwrap_or_else(|| "Missing event type".to_string())
    }

    /// Returns the event title or a missing-field placeholder.
    pub(crate) fn name_label(&self) -> String {
        normalize_text(self.input.name.clone()).unwrap_or_else(|| "Missing event name".to_string())
    }

    /// Returns the event time display label.
    pub(crate) fn time_label(&self) -> String {
        let starts_at = parse_datetime(self.input.starts_at.as_deref());
        let ends_at = parse_datetime(self.input.ends_at.as_deref());
        let timezone = normalize_text(self.input.timezone.clone()).unwrap_or_default();

        match (starts_at, ends_at) {
            (Some(starts_at), Some(ends_at)) if starts_at.date() == ends_at.date() => {
                format!(
                    "{} - {} {}",
                    starts_at.format("%-I:%M %p"),
                    ends_at.format("%-I:%M %p"),
                    timezone
                )
            }
            (Some(starts_at), Some(ends_at)) => {
                format!(
                    "{} - {} {}",
                    starts_at.format("%b %-e, %-I:%M %p"),
                    ends_at.format("%b %-e, %-I:%M %p"),
                    timezone
                )
            }
            (Some(starts_at), None) => format!("{} {}", starts_at.format("%-I:%M %p"), timezone),
            (None, _) => "Missing start time".to_string(),
        }
    }
}

impl From<Input> for Event {
    /// Builds display-oriented preview data from submitted editor state.
    fn from(input: Input) -> Self {
        // Load display-only context supplied by the dashboard editor
        let context = input.context();

        // Resolve branding, taxonomy, and public URL fallbacks
        let group = context.group.as_ref();
        let community = context.community.as_ref();
        let (banner_url, banner_dark_url) = first_image([
            (
                input.banner_url.as_deref(),
                input.banner_dark_url.as_deref(),
            ),
            (
                group.and_then(|group| group.banner_url.as_deref()),
                group.and_then(|group| group.banner_dark_url.as_deref()),
            ),
            (
                community.and_then(|community| community.banner_url.as_deref()),
                community.and_then(|community| community.banner_dark_url.as_deref()),
            ),
        ]);
        let community_display_name = first_text([
            community.and_then(|community| community.display_name.as_deref()),
            community.and_then(|community| community.name.as_deref()),
        ]);
        let kind_label = first_text([context.kind_label.as_deref(), input.kind_id.as_deref()]);
        let (logo_url, logo_dark_url) = first_image([
            (input.logo_url.as_deref(), input.logo_dark_url.as_deref()),
            (
                group.and_then(|group| group.logo_url.as_deref()),
                group.and_then(|group| group.logo_dark_url.as_deref()),
            ),
            (
                community.and_then(|community| community.logo_url.as_deref()),
                community.and_then(|community| community.logo_dark_url.as_deref()),
            ),
        ]);

        // Normalize submitted collections, keeping only people the public page lists
        let cohosts = build_cohosts(&context.cohosts);
        let hosts = named_people(&context.hosts);
        let organizers = named_people(&context.organizers);
        let photos = input
            .photos_urls
            .clone()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|value| sanitize_image_url(Some(&value)).map(str::to_string))
            .collect();
        let sessions = build_sessions(
            input.sessions.as_deref(),
            context.sessions.as_slice(),
            input.timezone.as_deref(),
        );
        let speakers = named_people(&context.speakers);
        let sponsors = build_sponsors(&context.sponsors);

        // Derive location and missing-field display state
        let venue_label = build_location(&input);
        let missing_fields = build_missing_fields(&input, &context, venue_label.as_deref());

        // Assemble the render model
        Self {
            banner_dark_url,
            banner_url,
            cohosts,
            community_display_name,
            description: normalize_text(input.description.clone()),
            has_ticket_types: context.has_ticket_types.unwrap_or(true),
            hosts,
            input,
            kind_label,
            logo_dark_url,
            logo_url,
            missing_fields,
            organizers,
            photos,
            sessions,
            speakers,
            sponsors,
            venue_label,
        }
    }
}

/// Prepared preview session data.
#[derive(Debug, Clone, Default)]
pub(crate) struct Session {
    /// Session description.
    pub description: Option<String>,
    /// Session kind label.
    pub kind_label: Option<String>,
    /// Session labels with palette colors.
    pub labels: Vec<SessionLabel>,
    /// Session location label.
    pub location: Option<String>,
    /// Session name.
    pub name: Option<String>,
    /// Session online meeting label.
    pub online_label: Option<String>,
    /// Session speakers.
    pub speakers: Vec<ContextPerson>,
    /// Session time label.
    pub time_label: String,
}

impl Session {
    /// Returns the session kind label or a missing-field placeholder.
    pub(crate) fn kind_display_label(&self) -> String {
        self.kind_label
            .clone()
            .unwrap_or_else(|| "Missing session type".to_string())
    }

    /// Returns the session display name or a missing-field placeholder.
    pub(crate) fn name_label(&self) -> String {
        self.name
            .clone()
            .unwrap_or_else(|| "Missing session name".to_string())
    }
}

/// Prepared preview session label.
#[derive(Debug, Clone, Default)]
pub(crate) struct SessionLabel {
    /// Label color from the event label palette.
    pub color: String,
    /// Label name.
    pub name: String,
}

// Input types.

/// Submitted event editor payload accepted by the preview endpoint.
///
/// Accepts incomplete drafts so the preview can highlight missing fields while
/// sanitizing unsafe URLs during rendering.
#[skip_serializing_none]
#[derive(Debug, Clone, Default, Serialize, Deserialize, Validate)]
#[garde(allow_unvalidated)]
pub(crate) struct Input {
    /// Event category identifier from the editor.
    pub category_id: Option<String>,
    /// Call for speakers description.
    pub cfs_description: Option<String>,
    /// Whether call for speakers is enabled.
    pub cfs_enabled: Option<String>,
    /// Call for speakers close time.
    pub cfs_ends_at: Option<String>,
    /// Call for speakers open time.
    pub cfs_starts_at: Option<String>,
    /// Event description.
    pub description: Option<String>,
    /// Event type identifier.
    pub kind_id: Option<String>,
    /// Event name.
    pub name: Option<String>,
    /// Timezone selected for the event.
    pub timezone: Option<String>,

    /// Attendee capacity configured in the editor.
    pub capacity: Option<String>,
    /// Event banner image URL shown in dark mode in place of `banner_url`.
    pub banner_dark_url: Option<String>,
    /// Event banner image URL.
    pub banner_url: Option<String>,
    /// Event end time.
    pub ends_at: Option<String>,
    /// Event logo image URL shown in dark mode in place of `logo_url`.
    pub logo_dark_url: Option<String>,
    /// Event logo image URL.
    pub logo_url: Option<String>,
    /// Meeting join instructions.
    pub meeting_join_instructions: Option<String>,
    /// Meeting join URL.
    pub meeting_join_url: Option<String>,
    /// Whether an automatic meeting was requested.
    pub meeting_requested: Option<String>,
    /// Event gallery image URLs.
    pub photos_urls: Option<Vec<String>>,
    /// Preview-only JSON context provided by the dashboard page.
    pub preview_context: Option<String>,
    /// Event sessions configured in the editor.
    pub sessions: Option<Vec<InputSession>>,
    /// Event start time.
    pub starts_at: Option<String>,
    /// Venue address.
    pub venue_address: Option<String>,
    /// Venue city.
    pub venue_city: Option<String>,
    /// Venue country code.
    pub venue_country_code: Option<String>,
    /// Venue country name.
    pub venue_country_name: Option<String>,
    /// Venue name.
    pub venue_name: Option<String>,
    /// Venue state or province code.
    pub venue_state_code: Option<String>,
    /// Venue state or province name.
    pub venue_state_name: Option<String>,
    /// Venue zip code.
    pub venue_zip_code: Option<String>,
}

impl Input {
    /// Parses display-only JSON context from the form payload.
    pub(crate) fn context(&self) -> Context {
        self.preview_context
            .as_deref()
            .and_then(|value| serde_json::from_str(value).ok())
            .unwrap_or_default()
    }
}

/// Tolerant preview-only session editor payload.
#[skip_serializing_none]
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct InputSession {
    /// Session description.
    pub description: Option<String>,
    /// Session end time.
    pub ends_at: Option<String>,
    /// Session type identifier.
    pub kind: Option<String>,
    /// Session location.
    pub location: Option<String>,
    /// Session meeting instructions.
    pub meeting_join_instructions: Option<String>,
    /// Session meeting URL.
    pub meeting_join_url: Option<String>,
    /// Whether an automatic meeting was requested.
    pub meeting_requested: Option<String>,
    /// Session name.
    pub name: Option<String>,
    /// Session speakers submitted in the form.
    pub speakers: Option<Vec<InputSessionSpeaker>>,
    /// Session start time.
    pub starts_at: Option<String>,
}

/// Tolerant preview-only session speaker payload.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct InputSessionSpeaker {
    /// Whether the speaker is featured.
    pub featured: Option<String>,
    /// Speaker user identifier.
    pub user_id: Option<String>,
}

// Context types.

/// Preview-only JSON context provided by dashboard JavaScript.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct Context {
    /// Category display label selected in the editor.
    pub category_label: Option<String>,
    /// Co-hosts selected in the editor.
    #[serde(default)]
    pub cohosts: Vec<ContextCohost>,
    /// Community details for fallback branding.
    pub community: Option<ContextCommunity>,
    /// Group details for fallback branding.
    pub group: Option<ContextGroup>,
    /// Whether the editor currently has at least one configured ticket type.
    pub has_ticket_types: Option<bool>,
    /// Event-level hosts selected in the editor.
    #[serde(default)]
    pub hosts: Vec<ContextPerson>,
    /// Event type display label selected in the editor.
    pub kind_label: Option<String>,
    /// Event organizers selected in the editor.
    #[serde(default)]
    pub organizers: Vec<ContextPerson>,
    /// Event sessions with display-only speaker data.
    #[serde(default)]
    pub sessions: Vec<ContextSession>,
    /// Event-level speakers selected in the editor.
    #[serde(default)]
    pub speakers: Vec<ContextPerson>,
    /// Event sponsors selected in the editor.
    #[serde(default)]
    pub sponsors: Vec<ContextSponsor>,
}

/// Preview co-host display context.
#[skip_serializing_none]
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct ContextCohost {
    /// Co-host group logo URL shown in dark mode in place of `logo_url`.
    pub logo_dark_url: Option<String>,
    /// Co-host group logo URL.
    pub logo_url: Option<String>,
    /// Co-host group name.
    pub name: Option<String>,
    /// Co-hosting status (pending or approved).
    pub status: Option<String>,
}

impl ContextCohost {
    /// Returns true when the co-host approved the invitation.
    pub(crate) fn is_approved(&self) -> bool {
        self.status.as_deref() == Some(COHOST_STATUS_APPROVED)
    }

    /// Returns the co-host display name.
    pub(crate) fn name_label(&self) -> String {
        normalize_text(self.name.clone()).unwrap_or_default()
    }
}

/// Preview community display context.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct ContextCommunity {
    /// Community banner image URL shown in dark mode in place of
    /// `banner_url`.
    pub banner_dark_url: Option<String>,
    /// Community banner image URL.
    pub banner_url: Option<String>,
    /// Community display name.
    pub display_name: Option<String>,
    /// Community logo image URL shown in dark mode in place of `logo_url`.
    pub logo_dark_url: Option<String>,
    /// Community logo image URL.
    pub logo_url: Option<String>,
    /// Community URL name.
    pub name: Option<String>,
}

/// Preview group display context.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct ContextGroup {
    /// Group banner image URL shown in dark mode in place of `banner_url`.
    pub banner_dark_url: Option<String>,
    /// Group banner image URL.
    pub banner_url: Option<String>,
    /// Effective group logo image URL shown in dark mode in place of
    /// `logo_url`, taken from the same level (group or community) as
    /// `logo_url`.
    pub logo_dark_url: Option<String>,
    /// Group logo image URL.
    pub logo_url: Option<String>,
    /// Group display name.
    pub name: Option<String>,
    /// Group URL slug.
    pub slug: Option<String>,
}

/// Preview label display context.
#[skip_serializing_none]
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct ContextLabel {
    /// Label color.
    pub color: Option<String>,
    /// Label name.
    pub name: Option<String>,
}

/// Preview person display context.
#[skip_serializing_none]
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct ContextPerson {
    /// Person company.
    pub company: Option<String>,
    /// Whether the speaker is featured.
    pub featured: Option<bool>,
    /// Person display name.
    pub name: Option<String>,
    /// Person profile image URL.
    pub photo_url: Option<String>,
    /// Person title.
    pub title: Option<String>,
    /// Person username.
    pub username: Option<String>,
}

impl ContextPerson {
    /// Returns the display name for the person.
    pub(crate) fn display_name(&self) -> String {
        first_text([self.name.as_deref(), self.username.as_deref()])
            .unwrap_or_else(|| "Unnamed person".to_string())
    }

    /// Returns the best subtitle for the person.
    pub(crate) fn subtitle(&self) -> Option<String> {
        match (
            normalize_text(self.title.clone()),
            normalize_text(self.company.clone()),
        ) {
            (Some(title), Some(company)) => Some(format!("{title}, {company}")),
            (Some(title), None) => Some(title),
            (None, Some(company)) => Some(company),
            (None, None) => None,
        }
    }
}

/// Preview-only session display context.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct ContextSession {
    /// Session type display label.
    pub kind_label: Option<String>,
    /// Session labels with display data.
    #[serde(default)]
    pub labels: Vec<ContextLabel>,
    /// Session name.
    pub name: Option<String>,
    /// Session speakers with display data.
    #[serde(default)]
    pub speakers: Vec<ContextPerson>,
}

/// Preview sponsor display context.
#[skip_serializing_none]
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct ContextSponsor {
    /// Sponsor level for this event.
    pub level: Option<String>,
    /// Sponsor logo URL.
    pub logo_url: Option<String>,
    /// Sponsor name.
    pub name: Option<String>,
    /// Sponsor website URL.
    pub website_url: Option<String>,
}

impl ContextSponsor {
    /// Returns the display label for the sponsor level.
    pub(crate) fn level_label(&self) -> String {
        normalize_text(self.level.clone()).unwrap_or_else(|| "Sponsor".to_string())
    }

    /// Returns the sponsor display name.
    pub(crate) fn name_label(&self) -> String {
        normalize_text(self.name.clone()).unwrap_or_else(|| "Unnamed sponsor".to_string())
    }
}

// Helpers.

/// Keeps named co-hosts with a supported status and normalizes their values.
fn build_cohosts(cohosts: &[ContextCohost]) -> Vec<ContextCohost> {
    cohosts
        .iter()
        .filter_map(|cohost| {
            let name = normalize_text(cohost.name.clone())?;
            let status = normalize_text(cohost.status.clone())
                .map(|status| status.to_lowercase())
                .filter(|status| {
                    status == COHOST_STATUS_APPROVED || status == COHOST_STATUS_PENDING
                })?;

            // Keep the dark logo only together with its light logo
            let logo_url = sanitize_image_url(cohost.logo_url.as_deref()).map(str::to_string);
            let logo_dark_url = logo_url
                .as_ref()
                .and_then(|_| sanitize_image_url(cohost.logo_dark_url.as_deref()))
                .map(str::to_string);

            Some(ContextCohost {
                logo_dark_url,
                logo_url,
                name: Some(name),
                status: Some(status),
            })
        })
        .collect()
}

/// Builds a display-friendly location string from submitted venue fields.
fn build_location(input: &Input) -> Option<String> {
    // Normalize location parts supplied by the editor
    let country = normalize_text(input.venue_country_name.clone())
        .or_else(|| normalize_text(input.venue_country_code.clone()));
    let parts = [
        input.venue_name.clone(),
        input.venue_address.clone(),
        input.venue_city.clone(),
        input
            .venue_state_name
            .clone()
            .or_else(|| input.venue_state_code.clone()),
        country,
        input.venue_zip_code.clone(),
    ];
    let normalized: Vec<_> = parts.into_iter().filter_map(normalize_text).collect();

    // Join only the details that have visible content
    if normalized.is_empty() {
        None
    } else {
        Some(normalized.join(", "))
    }
}

/// Builds the missing-fields summary shown in the preview.
fn build_missing_fields(
    input: &Input,
    context: &Context,
    venue_label: Option<&str>,
) -> Vec<String> {
    let mut missing = Vec::new();

    // Check core publishing and display fields
    if normalize_text(input.name.clone()).is_none() {
        missing.push("Event name".to_string());
    }
    if first_text([context.kind_label.as_deref(), input.kind_id.as_deref()]).is_none() {
        missing.push("Event type".to_string());
    }
    if first_text([
        context.category_label.as_deref(),
        input.category_id.as_deref(),
    ])
    .is_none()
    {
        missing.push("Category".to_string());
    }
    if normalize_text(input.timezone.clone()).is_none() {
        missing.push("Timezone".to_string());
    }
    if normalize_text(input.starts_at.clone()).is_none() {
        missing.push("Start date".to_string());
    }
    if normalize_text(input.description.clone()).is_none() {
        missing.push("Description".to_string());
    }

    // Check venue details for in-person or hybrid events
    match normalize_text(input.kind_id.clone()).as_deref() {
        Some("in-person" | "hybrid") if venue_label.is_none() => {
            missing.push("Venue details".to_string());
        }
        _ => {}
    }

    // Check meeting details for virtual or hybrid events
    match normalize_text(input.kind_id.clone()).as_deref() {
        Some("virtual" | "hybrid")
            if normalize_text(input.meeting_join_url.clone()).is_none()
                && !option_truthy(input.meeting_requested.as_deref()) =>
        {
            missing.push("Online meeting details".to_string());
        }
        _ => {}
    }

    // Check call-for-speakers fields only when enabled
    if option_truthy(input.cfs_enabled.as_deref()) {
        if normalize_text(input.cfs_starts_at.clone()).is_none() {
            missing.push("CFS open date".to_string());
        }
        if normalize_text(input.cfs_ends_at.clone()).is_none() {
            missing.push("CFS close date".to_string());
        }
        if normalize_text(input.cfs_description.clone()).is_none() {
            missing.push("CFS description".to_string());
        }
    }

    // Highlight events without ticket types since registration will remain closed
    if context.has_ticket_types == Some(false) {
        missing.push("Ticket types".to_string());
    }

    missing
}

/// Builds preview session labels, keeping only named labels with palette colors.
fn build_session_labels(labels: &[ContextLabel]) -> Vec<SessionLabel> {
    labels
        .iter()
        .filter_map(|label| {
            let name = normalize_text(label.name.as_deref())?;
            let color = label
                .color
                .as_deref()
                .filter(|color| EVENT_LABEL_COLORS.contains(color))?;

            Some(SessionLabel {
                color: color.to_string(),
                name,
            })
        })
        .collect()
}

/// Builds a display label for a session's online details.
fn build_session_online_label(input: &InputSession) -> Option<String> {
    if normalize_text(input.meeting_join_url.clone()).is_some() {
        Some("Meeting link provided".to_string())
    } else if option_truthy(input.meeting_requested.as_deref()) {
        Some("Automatic meeting requested".to_string())
    } else {
        None
    }
}

/// Builds preview sessions from editor payload and display context.
fn build_sessions(
    input_sessions: Option<&[InputSession]>,
    context_sessions: &[ContextSession],
    timezone: Option<&str>,
) -> Vec<Session> {
    // Align submitted sessions with display-only context by index
    let empty_sessions = [];
    let input_sessions = input_sessions.unwrap_or(&empty_sessions);
    let session_count = input_sessions.len().max(context_sessions.len());

    // Build only rows with visible content
    (0..session_count)
        .filter_map(|index| {
            let input = input_sessions.get(index).cloned().unwrap_or_default();
            let context = context_sessions.get(index).cloned().unwrap_or_default();

            if !session_has_content(&input, &context) {
                return None;
            }

            let kind_label = first_text([context.kind_label.as_deref(), input.kind.as_deref()]);
            let online_label = build_session_online_label(&input);

            Some(Session {
                description: normalize_text(input.description),
                kind_label,
                labels: build_session_labels(&context.labels),
                location: normalize_text(input.location),
                name: first_text([input.name.as_deref(), context.name.as_deref()]),
                online_label,
                speakers: named_people(&context.speakers),
                time_label: session_time_label(
                    input.starts_at.as_deref(),
                    input.ends_at.as_deref(),
                    timezone,
                ),
            })
        })
        .collect()
}

/// Sanitizes preview sponsor logo URLs while preserving submitted details.
fn build_sponsors(sponsors: &[ContextSponsor]) -> Vec<ContextSponsor> {
    sponsors
        .iter()
        .cloned()
        .map(|mut sponsor| {
            sponsor.logo_url = sanitize_image_url(sponsor.logo_url.as_deref()).map(str::to_string);
            sponsor
        })
        .collect()
}

/// Returns the first level with a valid light image URL, paired with the
/// validated dark image URL of that same level.
///
/// Each level is a (light URL, dark URL) pair, sanitized first and then
/// resolved by [`ThemedImage::first`].
fn first_image(levels: [(Option<&str>, Option<&str>); 3]) -> (Option<String>, Option<String>) {
    // Drop blank or unsafe URLs before resolving the level
    let levels =
        levels.map(|(url, dark_url)| (sanitize_image_url(url), sanitize_image_url(dark_url)));

    // Return owned URLs of the level that provides the light image
    ThemedImage::first(levels).map_or((None, None), |image| {
        (
            Some(image.url.to_string()),
            image.dark_url.map(str::to_string),
        )
    })
}

/// Returns the first non-empty string in the provided collection.
fn first_text<I, T>(values: I) -> Option<String>
where
    I: IntoIterator<Item = Option<T>>,
    T: AsRef<str>,
{
    values.into_iter().find_map(normalize_text)
}

/// Keeps the people with a full name and sanitized photo URLs, matching the
/// public event page.
fn named_people(people: &[ContextPerson]) -> Vec<ContextPerson> {
    people
        .iter()
        .filter(|person| normalize_text(person.name.as_deref()).is_some())
        .cloned()
        .map(|mut person| {
            person.photo_url = sanitize_image_url(person.photo_url.as_deref()).map(str::to_string);
            person
        })
        .collect()
}

/// Normalizes optional text by trimming whitespace and dropping empty strings.
fn normalize_text<T: AsRef<str>>(value: Option<T>) -> Option<String> {
    let trimmed = value?.as_ref().trim().to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

/// Returns true when a submitted option-style value means enabled.
fn option_truthy(value: Option<&str>) -> bool {
    matches!(value.map(str::trim), Some("true" | "1" | "on" | "yes"))
}

/// Parses a preview datetime submitted by the dashboard editor.
fn parse_datetime(value: Option<&str>) -> Option<NaiveDateTime> {
    // Normalize the browser datetime-local value
    let value = value?.trim();
    if value.is_empty() {
        return None;
    }

    // Accept values with or without seconds
    NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M:%S")
        .or_else(|_| NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M"))
        .ok()
}

/// Returns a trimmed image URL when it passes image URL validation.
fn sanitize_image_url(value: Option<&str>) -> Option<&str> {
    trimmed_text(value).filter(|url| is_safe_image_url(url))
}

/// Returns true when a submitted session should be rendered.
fn session_has_content(input: &InputSession, context: &ContextSession) -> bool {
    // Check submitted and display-only session fields
    first_text([
        input.name.as_deref(),
        input.description.as_deref(),
        input.kind.as_deref(),
        input.starts_at.as_deref(),
        input.ends_at.as_deref(),
        input.location.as_deref(),
        context.name.as_deref(),
        context.kind_label.as_deref(),
    ])
    .is_some()
        || !context.speakers.is_empty()
        || input.speakers.as_ref().is_some_and(|speakers| !speakers.is_empty())
}

/// Formats a time label for preview datetime strings.
fn session_time_label(
    starts_at: Option<&str>,
    ends_at: Option<&str>,
    timezone: Option<&str>,
) -> String {
    // Parse submitted session bounds and optional timezone
    let starts_at = parse_datetime(starts_at);
    let ends_at = parse_datetime(ends_at);
    let timezone = timezone
        .and_then(|value| normalize_text(Some(value)))
        .unwrap_or_default();

    // Format same-day, cross-day, and open-ended sessions
    match (starts_at, ends_at) {
        (Some(starts_at), Some(ends_at)) if starts_at.date() == ends_at.date() => {
            format!(
                "{} - {} {}",
                starts_at.format("%-I:%M %p"),
                ends_at.format("%-I:%M %p"),
                timezone
            )
        }
        (Some(starts_at), Some(ends_at)) => {
            format!(
                "{} - {} {}",
                starts_at.format("%b %-e, %-I:%M %p"),
                ends_at.format("%b %-e, %-I:%M %p"),
                timezone
            )
        }
        (Some(starts_at), None) => format!("{} {}", starts_at.format("%-I:%M %p"), timezone),
        (None, _) => "Missing start time".to_string(),
    }
}

/// Trims optional text, treating a blank value as missing.
fn trimmed_text(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

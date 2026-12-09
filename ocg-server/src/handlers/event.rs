//! HTTP handlers for the event page.

use askama::Template;
use axum::{
    Json,
    extract::{Path, State},
    http::{
        HeaderMap, HeaderValue, StatusCode, Uri,
        header::{CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_TYPE},
    },
    response::{Html, IntoResponse, Redirect, Response},
};
use garde::Validate;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tracing::{instrument, warn};
use uuid::Uuid;

use crate::{
    activity_tracker::{Activity, DynActivityTracker},
    auth::AuthSession,
    config::{HttpServerConfig, PaymentsConfig},
    db::DynDB,
    handlers::{
        extractors::{CurrentUser, ValidatedForm, ValidatedFormQs, ValidatedQuery},
        request_headers_match_site_origin,
        site::not_found,
        trim_public_gallery_images,
    },
    router::{CACHE_CONTROL_NO_STORE, PUBLIC_SHARED_CACHE_HEADERS},
    services::{
        enrollment::{
            AttendEventInput, AttendOutcome, DynEnrollmentManager, LeaveEventInput,
            StartCheckoutInput,
        },
        inbox::{DynInboxManager, StartConversationInput},
        payments::{DynPaymentsManager, RequestRefundInput},
    },
    templates::{
        PageId,
        auth::UserMenuState,
        event::{CfsModal, ContactModal, Page},
    },
    types::{
        event::{EventAttendanceInput, EventEnrollmentStatus, EventFull, EventSummary},
        inbox::InboxMessageInput,
        payments::{CheckoutInput, EventTicketType, PreparedEventCheckout},
        utm::UtmParams,
    },
    util::build_public_event_calendar_attachment,
    validation::{MAX_ASSIGNED_EVENT_LABELS, MAX_LEN_DESCRIPTION_SHORT, trimmed_non_empty_opt},
};

use super::{error::HandlerError, extractors::CommunityId};

#[cfg(test)]
mod tests;

// Pages handlers.

/// Handler that renders the event page.
#[instrument(skip_all)]
pub(crate) async fn page(
    State(db): State<DynDB>,
    State(server_cfg): State<HttpServerConfig>,
    Path((community_name, group_slug, event_slug)): Path<(String, String, String)>,
    uri: Uri,
) -> Result<impl IntoResponse, HandlerError> {
    // Get community and site settings
    let (community_id, site_settings) = tokio::try_join!(
        db.get_community_id_by_name(&community_name),
        db.get_site_settings()
    )?;
    let Some(community_id) = community_id else {
        return not_found::render(site_settings);
    };

    // Fetch event page data
    let event = db
        .get_event_full_by_slug(community_id, &group_slug, &event_slug)
        .await?;
    let Some(mut event) = event else {
        return not_found::render(site_settings);
    };

    // Redirect generated group slugs to their pretty URL
    if should_redirect_to_pretty_group_slug(&event, &group_slug) {
        let url = public_event_url(
            &community_name,
            event.group.public_slug(),
            &event.slug,
            &uri,
        );
        return Ok(Redirect::temporary(&url).into_response());
    }

    // Trim gallery media
    trim_public_gallery_images(&mut event.photos_urls);

    // Prepare template
    let template = Page {
        base_url: server_cfg.base_url,
        event,
        page_id: PageId::Event,
        path: uri.path().to_string(),
        site_settings,
        user: UserMenuState::default(),
    };

    Ok((PUBLIC_SHARED_CACHE_HEADERS, Html(template.render()?)).into_response())
}

/// Handler that renders the CFS submission modal.
#[instrument(skip_all)]
pub(crate) async fn cfs_modal(
    auth_session: AuthSession,
    State(db): State<DynDB>,
    Path((_, event_id)): Path<(String, Uuid)>,
    CommunityId(community_id): CommunityId,
) -> Result<impl IntoResponse, HandlerError> {
    // Get user from session (endpoint is public; anonymous visitors get a sign-in prompt)
    let user_id = auth_session.user.as_ref().map(|user| user.user_id);
    let user = UserMenuState::from_session(auth_session).await?;

    // Get event details, labels and user's session proposals
    let (event, labels, session_proposals) = tokio::try_join!(
        db.get_event_summary_by_id(community_id, event_id),
        db.list_event_labels(event_id),
        async {
            if let Some(user_id) = user_id {
                db.list_user_session_proposals_for_cfs_event(user_id, event_id).await
            } else {
                Ok(vec![])
            }
        }
    )?;

    // Prepare template
    let template = CfsModal {
        event,
        labels,
        session_proposals,
        user,
        notice: None,
    };

    Ok(Html(template.render()?))
}

/// Handler that renders the contact organizers modal.
///
/// The endpoint is public and its response is never cached, so the event page
/// itself stays identical for every visitor.
#[instrument(skip_all)]
pub(crate) async fn contact_modal(
    auth_session: AuthSession,
    State(db): State<DynDB>,
    Path((_, event_id)): Path<(String, Uuid)>,
    CommunityId(community_id): CommunityId,
) -> Result<impl IntoResponse, HandlerError> {
    // Get user from session (endpoint is public; anonymous visitors get a sign-in prompt)
    let user_id = auth_session.user.as_ref().map(|user| user.user_id);
    let user = UserMenuState::from_session(auth_session).await?;

    // Load the contact context, rejecting events that do not accept contact
    let Some(context) = db.get_inbox_contact_context(community_id, event_id, user_id).await? else {
        return Err(HandlerError::NotFound);
    };

    // Prepare template
    let template = ContactModal {
        user,
        context: Some(context),
        sent_inbox_conversation_id: None,
    };

    Ok(Html(template.render()?))
}

// Calendar handlers.

/// Handler that serves the public calendar file of an event.
///
/// The file is identical for every visitor and carries no meeting access
/// details, so it can be cached like the event page.
#[instrument(skip_all)]
pub(crate) async fn calendar(
    State(db): State<DynDB>,
    State(server_cfg): State<HttpServerConfig>,
    CommunityId(community_id): CommunityId,
    Path((_, group_slug, event_slug)): Path<(String, String, String)>,
) -> Result<impl IntoResponse, HandlerError> {
    // Get the event, which is only returned when it is public
    let event = db
        .get_event_full_by_slug(community_id, &group_slug, &event_slug)
        .await?
        .ok_or(HandlerError::NotFound)?;

    // A calendar entry cannot be imported without a start time
    if event.starts_at.is_none() {
        return Err(HandlerError::NotFound);
    }

    // Build the calendar file
    let attachment =
        build_public_event_calendar_attachment(&server_cfg.base_url, &EventSummary::from(&event));

    // Prepare response
    let headers = [
        (
            CONTENT_DISPOSITION,
            format!("attachment; filename=\"{}\"", attachment.file_name),
        ),
        (CONTENT_TYPE, attachment.content_type),
    ];

    Ok((PUBLIC_SHARED_CACHE_HEADERS, headers, attachment.data).into_response())
}

// JSON handlers.

/// Handler that returns fresh public availability for the event page.
#[instrument(skip_all)]
pub(crate) async fn availability(
    State(db): State<DynDB>,
    CommunityId(community_id): CommunityId,
    Path((_, group_slug, event_slug)): Path<(String, String, String)>,
) -> Result<impl IntoResponse, HandlerError> {
    // Get current public event availability
    let event = db
        .get_event_full_by_slug(community_id, &group_slug, &event_slug)
        .await?
        .ok_or(HandlerError::NotFound)?;

    // Prevent volatile seat availability from being cached
    let mut headers = HeaderMap::new();
    headers.insert(
        CACHE_CONTROL,
        HeaderValue::from_static(CACHE_CONTROL_NO_STORE),
    );

    Ok((headers, Json(EventAvailability::from_event(&event))).into_response())
}

// Actions handlers.

/// Handler for attending an event.
#[instrument(skip_all)]
pub(crate) async fn attend_event(
    CurrentUser(user): CurrentUser,
    State(enrollment_manager): State<DynEnrollmentManager>,
    Path((_, event_id)): Path<(String, Uuid)>,
    CommunityId(community_id): CommunityId,
    ValidatedForm(attendance): ValidatedForm<EventAttendanceInput>,
) -> Result<impl IntoResponse, HandlerError> {
    // Register the attendance, waitlist entry, or checkout hold
    let outcome = enrollment_manager
        .attend_event(&AttendEventInput {
            attendance,
            community_id,
            event_id,
            user_id: user.user_id,
        })
        .await?;

    Ok(attend_outcome_response(outcome))
}

/// Handler for canceling an active checkout hold.
#[instrument(skip_all)]
pub(crate) async fn cancel_checkout(
    CurrentUser(user): CurrentUser,
    State(db): State<DynDB>,
    State(payments_cfg): State<Option<PaymentsConfig>>,
    Path((_, event_id)): Path<(String, Uuid)>,
    CommunityId(community_id): CommunityId,
) -> Result<impl IntoResponse, HandlerError> {
    db.cancel_event_checkout(
        community_id,
        event_id,
        user.user_id,
        payments_cfg.as_ref().map(PaymentsConfig::provider),
    )
    .await?;

    // Return the authoritative enrollment state restored by cancellation
    let enrollment = db.get_event_enrollment(community_id, event_id, user.user_id).await?;

    Ok((
        StatusCode::OK,
        Json(json!({
            "status": enrollment.status,
        })),
    ))
}

/// Handler that returns the current user's event enrollment state.
#[instrument(skip_all)]
pub(crate) async fn enrollment_state(
    CurrentUser(user): CurrentUser,
    State(db): State<DynDB>,
    Path((_, event_id)): Path<(String, Uuid)>,
    CommunityId(community_id): CommunityId,
) -> Result<impl IntoResponse, HandlerError> {
    // Load enrollment state without failing when the event is stale or inactive
    let enrollment = db.get_event_enrollment(community_id, event_id, user.user_id).await?;
    let can_request_refund = if enrollment.status == EventEnrollmentStatus::Attendee
        && enrollment
            .purchase_amount_minor
            .is_some_and(|purchase_amount_minor| purchase_amount_minor > 0)
        && enrollment.refund_request_status.is_none()
    {
        let event = db.get_event_summary_by_id(community_id, event_id).await?;
        enrollment.can_request_refund(event.starts_at)
    } else {
        false
    };

    Ok(Json(json!({
        "admission_offer_id": enrollment.admission_offer_id,
        "can_request_refund": can_request_refund,
        "event_ticket_type_id": enrollment.event_ticket_type_id,
        "external_payment": enrollment.external_payment,
        "is_checked_in": enrollment.is_checked_in,
        "manually_invited": enrollment.manually_invited,
        "purchase_amount_minor": enrollment.purchase_amount_minor,
        "refund_rejection_reason": enrollment.refund_rejection_reason,
        "refund_request_status": enrollment.refund_request_status,
        "resume_checkout_url": enrollment.resume_checkout_url,
        "status": enrollment.status
    })))
}

/// Handler for leaving an event.
#[instrument(skip_all)]
pub(crate) async fn leave_event(
    CurrentUser(user): CurrentUser,
    State(enrollment_manager): State<DynEnrollmentManager>,
    Path((_, event_id)): Path<(String, Uuid)>,
    CommunityId(community_id): CommunityId,
) -> Result<impl IntoResponse, HandlerError> {
    // Leave the event with its required and best-effort notifications
    let outcome = enrollment_manager
        .leave_event(&LeaveEventInput {
            community_id,
            event_id,
            user_id: user.user_id,
        })
        .await?;

    Ok((
        StatusCode::OK,
        Json(json!({
            "left_status": outcome.left_status,
        })),
    ))
}

/// Handler for requesting a refund.
#[instrument(skip_all)]
pub(crate) async fn request_refund(
    CurrentUser(user): CurrentUser,
    State(payments_manager): State<DynPaymentsManager>,
    Path((_, event_id)): Path<(String, Uuid)>,
    CommunityId(community_id): CommunityId,
    ValidatedForm(input): ValidatedForm<RefundRequestInput>,
) -> Result<impl IntoResponse, HandlerError> {
    payments_manager
        .request_refund(&RequestRefundInput {
            community_id,
            event_id,
            user_id: user.user_id,

            requested_reason: input.requested_reason.clone(),
        })
        .await?;

    Ok((
        StatusCode::OK,
        Json(json!({
            "status": "refund-requested",
        })),
    ))
}

/// Handler that sends a first message to the group that owns an event.
#[instrument(skip_all)]
pub(crate) async fn send_contact_message(
    CurrentUser(user): CurrentUser,
    auth_session: AuthSession,
    State(inbox_manager): State<DynInboxManager>,
    Path((_, event_id)): Path<(String, Uuid)>,
    CommunityId(community_id): CommunityId,
    ValidatedForm(input): ValidatedForm<InboxMessageInput>,
) -> Result<impl IntoResponse, HandlerError> {
    // Start the conversation and queue the email to the group team
    let inbox_conversation_id = inbox_manager
        .start_conversation(&StartConversationInput {
            body: input.body,
            community_id,
            event_id,
            user_id: user.user_id,
        })
        .await?;

    // Render the sent notice, which needs no read after the commit
    let template = ContactModal {
        user: UserMenuState::from_session(auth_session).await?,
        context: None,
        sent_inbox_conversation_id: Some(inbox_conversation_id),
    };

    Ok(Html(template.render()?))
}

/// Handler for starting or resuming event checkout.
#[instrument(skip_all)]
pub(crate) async fn start_checkout(
    CurrentUser(user): CurrentUser,
    State(enrollment_manager): State<DynEnrollmentManager>,
    Path((_, event_id)): Path<(String, Uuid)>,
    CommunityId(community_id): CommunityId,
    ValidatedForm(checkout): ValidatedForm<CheckoutInput>,
) -> Result<impl IntoResponse, HandlerError> {
    // Reserve the ticket hold and resolve the attendee-facing outcome
    let outcome = enrollment_manager
        .start_checkout(&StartCheckoutInput {
            checkout,
            community_id,
            event_id,
            user_id: user.user_id,
        })
        .await?;

    Ok(attend_outcome_response(outcome))
}

/// Handler for submitting a CFS proposal to an event.
#[instrument(skip_all)]
pub(crate) async fn submit_cfs_submission(
    CurrentUser(user): CurrentUser,
    auth_session: AuthSession,
    State(db): State<DynDB>,
    Path((_, event_id)): Path<(String, Uuid)>,
    CommunityId(community_id): CommunityId,
    ValidatedFormQs(input): ValidatedFormQs<CfsSubmissionInput>,
) -> Result<impl IntoResponse, HandlerError> {
    // Prepare the authenticated user context
    let user_id = user.user_id;
    let user = UserMenuState::from_session(auth_session).await?;

    // Add CFS submission to database
    db.add_cfs_submission(
        community_id,
        event_id,
        user_id,
        input.session_proposal_id,
        &input.label_ids,
    )
    .await?;

    // Prepare template
    let (event, labels, session_proposals) = tokio::try_join!(
        db.get_event_summary_by_id(community_id, event_id),
        db.list_event_labels(event_id),
        db.list_user_session_proposals_for_cfs_event(user_id, event_id),
    )?;
    let template = CfsModal {
        event,
        labels,
        session_proposals,
        user,
        notice: Some("Submission received. We'll review it soon.".to_string()),
    };

    Ok(Html(template.render()?))
}

/// Tracks an event page view.
///
/// UTM attribution is best-effort: a malformed query string, UTM values the
/// event group does not accept, or a failed lookup of the accepted values drop
/// the attribution while the view is still counted.
#[instrument(skip_all)]
pub(crate) async fn track_view(
    headers: HeaderMap,
    State(activity_tracker): State<DynActivityTracker>,
    State(db): State<DynDB>,
    State(server_cfg): State<HttpServerConfig>,
    Path(event_id): Path<Uuid>,
    query: Result<ValidatedQuery<EventViewQuery>, Response>,
) -> Result<impl IntoResponse, HandlerError> {
    // Require same-origin evidence before accepting analytics activity
    if !request_headers_match_site_origin(&server_cfg, &headers)? {
        return Ok(StatusCode::FORBIDDEN);
    }

    // Attribute the view to the UTM parameters accepted for the event
    let utm = match query {
        Ok(ValidatedQuery(query)) => accepted_utm_params(&db, event_id, &query).await,
        Err(_) => None,
    };

    // Record the verified page view
    activity_tracker.track(Activity::EventView { event_id, utm }).await?;

    Ok(StatusCode::NO_CONTENT)
}

// Types.

/// Submitted CFS proposal form data.
#[derive(Debug, Deserialize, Validate)]
pub(crate) struct CfsSubmissionInput {
    /// Labels selected by the submitter for this proposal.
    #[serde(default)]
    #[garde(length(max = MAX_ASSIGNED_EVENT_LABELS))]
    label_ids: Vec<Uuid>,
    /// Session proposal being submitted to the event CFS.
    #[garde(skip)]
    session_proposal_id: Uuid,
}

/// Public event availability returned to hydrate cached event pages.
#[derive(Debug, Serialize)]
#[allow(clippy::struct_excessive_bools)]
struct EventAvailability {
    /// Whether attendance requests require organizer approval.
    attendee_approval_required: bool,
    /// Current number of event attendees.
    attendee_count: i32,
    /// Whether the event has been canceled.
    canceled: bool,
    /// Whether every public ticket type currently has a zero price.
    has_only_free_ticket_types: bool,
    /// Whether the event has at least one ticket type selectable now.
    has_sellable_ticket_types: bool,
    /// Whether the event page has at least one sold-out public ticket type.
    has_sold_out_ticket_types: bool,
    /// Whether the event has at least one configured ticket type.
    has_ticket_types: bool,
    /// Whether the event page has at least one public ticket type.
    has_visible_ticket_types: bool,
    /// Whether the event is live for attendee-facing access.
    is_live: bool,
    /// Whether the event has already ended or started without an end time.
    is_past: bool,
    /// Whether the event can use the plain RSVP experience.
    is_simple_rsvp: bool,
    /// Whether any public ticket configuration can require payment.
    paid_capable: bool,
    /// Whether attendee registration is currently open.
    registration_window_open: bool,
    /// Current public availability for each ticket type.
    ticket_types: Vec<EventTicketAvailability>,
    /// Current number of users on the waiting list.
    waitlist_count: i32,
    /// Whether joining the waiting list is enabled.
    waitlist_enabled: bool,

    /// Maximum capacity for the event.
    capacity: Option<i32>,
    /// Message describing the configured registration window.
    registration_window_message: Option<String>,
    /// Disabled-control title explaining why registration is unavailable.
    registration_window_unavailable_title: Option<String>,
    /// Remaining capacity after subtracting registered attendees.
    remaining_capacity: Option<i32>,
}

impl EventAvailability {
    /// Builds a public availability payload from the current event state.
    fn from_event(event: &EventFull) -> Self {
        Self {
            attendee_approval_required: event.attendee_approval_required,
            attendee_count: event.attendee_count,
            canceled: event.canceled,
            has_only_free_ticket_types: event.has_only_free_visible_ticket_types(),
            has_sellable_ticket_types: event.has_sellable_ticket_types(),
            has_sold_out_ticket_types: event.has_sold_out_visible_ticket_types(),
            has_ticket_types: event.has_ticket_types(),
            has_visible_ticket_types: event.has_visible_ticket_types(),
            is_live: event.is_live(),
            is_past: event.is_past(),
            is_simple_rsvp: event.has_single_free_public_ticket_type(),
            paid_capable: event.is_paid_capable(),
            registration_window_open: event.registration_window_is_open(),
            ticket_types: event
                .ticket_types
                .as_deref()
                .unwrap_or_default()
                .iter()
                .map(|ticket_type| {
                    EventTicketAvailability::from_ticket_type(
                        ticket_type,
                        event.payment_currency_code.as_deref(),
                    )
                })
                .collect(),
            waitlist_count: event.waitlist_count,
            waitlist_enabled: event.waitlist_enabled,

            capacity: event.capacity,
            registration_window_message: event.registration_window_message(),
            registration_window_unavailable_title: event.registration_window_unavailable_title(),
            remaining_capacity: event.remaining_capacity,
        }
    }
}

/// Public ticket type availability returned to hydrate cached event pages.
#[derive(Debug, Serialize)]
struct EventTicketAvailability {
    /// Whether the ticket type is active.
    active: bool,
    /// Unique identifier for the ticket type.
    event_ticket_type_id: Uuid,
    /// Whether attendees can currently select this ticket type.
    is_sellable_now: bool,
    /// Whether all seats for this ticket type are currently reserved.
    sold_out: bool,
    /// Ticket type display name.
    title: String,

    /// Current attendee-facing price label for this ticket type.
    current_price_label: Option<String>,
    /// Current ticket price in minor units.
    current_price_minor: Option<i64>,
    /// Optional subtitle shown below the ticket type name.
    description: Option<String>,
    /// Number of seats still available for this ticket type.
    remaining_seats: Option<i32>,
}

impl EventTicketAvailability {
    /// Builds a public availability payload for one ticket type.
    fn from_ticket_type(
        ticket_type: &EventTicketType,
        payment_currency_code: Option<&str>,
    ) -> Self {
        Self {
            active: ticket_type.active,
            event_ticket_type_id: ticket_type.event_ticket_type_id,
            is_sellable_now: ticket_type.is_sellable_now(),
            sold_out: ticket_type.sold_out,
            title: ticket_type.title.clone(),

            current_price_label: match ticket_type.current_amount_minor() {
                Some(0) => Some("Free".to_string()),
                Some(_) => payment_currency_code
                    .and_then(|currency_code| ticket_type.formatted_current_price(currency_code)),
                None => None,
            },
            current_price_minor: ticket_type.current_amount_minor(),
            description: ticket_type.description.clone(),
            remaining_seats: ticket_type.remaining_seats,
        }
    }
}

/// Query parameters accepted when tracking an event page view.
///
/// Values are normalized by [`UtmParams::new`] instead of being validated, so
/// unusable UTM values never prevent the view from being counted.
#[derive(Debug, Deserialize, Validate)]
pub(crate) struct EventViewQuery {
    /// Raw `utm_campaign` value of the viewed page.
    #[garde(skip)]
    utm_campaign: Option<String>,
    /// Raw `utm_medium` value of the viewed page.
    #[garde(skip)]
    utm_medium: Option<String>,
    /// Raw `utm_source` value of the viewed page.
    #[garde(skip)]
    utm_source: Option<String>,
}

/// Refund request form data.
#[derive(Debug, Deserialize, Validate)]
pub(crate) struct RefundRequestInput {
    /// Optional reason provided by the attendee.
    #[garde(custom(trimmed_non_empty_opt), length(max = MAX_LEN_DESCRIPTION_SHORT))]
    requested_reason: Option<String>,
}

// Helpers.

/// Returns the UTM parameters of a view when the event accepts all of them.
///
/// Parameters are only looked up when they have a supported format, so views
/// without usable UTM parameters never reach the database.
async fn accepted_utm_params(
    db: &DynDB,
    event_id: Uuid,
    query: &EventViewQuery,
) -> Option<UtmParams> {
    // Normalize the raw parameters, skipping views without a usable attribution
    let utm = UtmParams::new(
        query.utm_campaign.as_deref(),
        query.utm_medium.as_deref(),
        query.utm_source.as_deref(),
    )?;

    // Keep the attribution only when the event accepts every parameter
    match db.get_event_utm_allowlist(event_id).await {
        Ok(allowlist) => allowlist
            .is_some_and(|allowlist| allowlist.permits(&utm))
            .then_some(utm),
        Err(err) => {
            warn!(
                error = %format_args!("{err:#}"),
                %event_id,
                "error loading event utm allowlist, dropping view attribution"
            );
            None
        }
    }
}

/// Maps an enrollment outcome to the attendee-facing JSON response.
fn attend_outcome_response(outcome: AttendOutcome) -> Response {
    match outcome {
        AttendOutcome::CheckoutRedirect {
            hold_expires_at,
            redirect_url,
        } => (
            StatusCode::OK,
            Json(json!({
                "hold_expires_at": hold_expires_at,
                "redirect_url": redirect_url,
                "status": EventEnrollmentStatus::PendingPayment,
            })),
        )
            .into_response(),
        AttendOutcome::Conflict(conflict) => (
            StatusCode::CONFLICT,
            Json(json!({
                "conflict": conflict,
            })),
        )
            .into_response(),
        AttendOutcome::Enrolled(status) => (
            StatusCode::OK,
            Json(json!({
                "status": status,
            })),
        )
            .into_response(),
        AttendOutcome::ExternalPendingPayment(prepared_checkout) => (
            StatusCode::OK,
            Json(external_pending_payment_response(&prepared_checkout)),
        )
            .into_response(),
    }
}

/// Builds the attendee-facing pending-payment payload for an external purchase.
fn external_pending_payment_response(
    prepared_checkout: &PreparedEventCheckout,
) -> serde_json::Value {
    json!({
        "external_payment": {
            "amount_minor": prepared_checkout.purchase.amount_minor,
            "currency_code": prepared_checkout.purchase.currency_code,
            "deadline": prepared_checkout.purchase.hold_expires_at.map(|deadline| deadline.timestamp()),
            "instructions": prepared_checkout.purchase.external_payment_instructions,
            "reference": prepared_checkout.purchase.event_purchase_id,
            "url": prepared_checkout.purchase.external_payment_url,
        },
        "hold_expires_at": prepared_checkout
            .purchase
            .hold_expires_at
            .map(|deadline| deadline.timestamp()),
        "status": EventEnrollmentStatus::PendingPayment,
    })
}

/// Builds a public event URL with the original query string, if present.
fn public_event_url(community_name: &str, group_slug: &str, event_slug: &str, uri: &Uri) -> String {
    let mut url = format!("/{community_name}/group/{group_slug}/event/{event_slug}");
    if let Some(query) = uri.query() {
        url.push('?');
        url.push_str(query);
    }

    url
}

/// Returns whether a public event request should canonicalize to a pretty group slug.
fn should_redirect_to_pretty_group_slug(event: &EventFull, group_slug: &str) -> bool {
    event
        .group
        .slug_pretty
        .as_deref()
        .is_some_and(|_| group_slug == event.group.slug)
}

//! Contract tests for the `DBDashboardGroup` functions.

use std::collections::{HashMap, HashSet};

use anyhow::{Context, Result};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use tokio_postgres::{
    error::SqlState,
    types::{Json, ToSql},
};
use uuid::Uuid;

use crate::{
    db::{
        DB, DBUnitOfWork, PgExecutor, PgUnitOfWork,
        common::DBCommon,
        dashboard::{
            group::{
                DBDashboardGroup, EventAdmissionAllocationOutcome, EventAdmissionAllocationResult,
                EventAttendeeCancellationStatus, EventAttendeeInvitationInput, EventCohostRef,
            },
            user::DBDashboardUser,
        },
        payments::{DBPayments, EventPurchaseRefundKind, EventPurchaseRefundStatus},
    },
    types::{
        badges::{
            AwardedBadgesFilters, Badge, BadgeArtwork, BadgeAwardDefinition, BadgeAwardInput,
            BadgeAwardSource, BadgeAwardSourceFilter, BadgeFilters, BadgeStatusList,
            PublicBadgeSnapshot, PublicBadgeSnapshotIssuer, PublicUserBadge, UserBadge,
        },
        dashboard::{
            common::AuditLogFilters,
            group::{
                attendees::{
                    AttendeeEnrollmentStatus, AttendeeEnrollmentStatusFilter, AttendeesFilters,
                },
                check_in::CheckInOutcome,
                cohosts::CohostedEventsFilters,
                event_analytics::{
                    EventAnalyticsMarkerKind, RegistrationSeriesKind, ViewsSeriesKind,
                },
                events::{
                    DiscountCodeInput, EventInput, EventsListFilters, TicketPriceWindowInput,
                    TicketTypeInput,
                },
                invitation_requests::{InvitationRequestsFilters, InvitationRequestsStatusFilter},
                members::GroupMembersFilters,
                refunds::{FinancialRecoveryKind, GroupRefundStatus, RefundsFilters, RefundsView},
                sponsors::GroupSponsorsFilters,
                submissions::CfsSubmissionsFilters as GroupCfsSubmissionsFilters,
                team::GroupTeamFilters,
                waitlist::WaitlistFilters,
            },
        },
        event::{
            EventAdmissionOfferSource, EventAdmissionOfferStatus, EventCohostStatus,
            EventDeleteEligibility, EventFull, EventInvitationRequestStatus, EventKind,
        },
        group::GroupRole,
        images::ThemedImage,
        payments::{EventPurchaseChargeModel, EventTicketTypeAvailability, PaymentProvider},
        questionnaire::{QuestionnaireAnswerValue, QuestionnaireQuestionKind},
        utm::GroupUtmSettings,
    },
};

use super::helpers::*;

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_accept_event_invitation_request_deserializes() -> Result<()> {
    // Setup a rolled-back unit of work and the pending RSVP request fixture
    let uow = contract_unit_of_work().await?;

    // Accept the pending request through the Rust JSON contract
    let result = uow
        .accept_event_invitation_request(
            organizer_id(),
            subgroup_id(),
            request_event_id(),
            requester_id(),
            None,
            None,
        )
        .await?;

    // Require the successful allocation variant
    let EventAdmissionAllocationResult::Success(allocation) = result else {
        panic!("request acceptance should succeed");
    };

    // Check the RSVP allocation fields deserialize completely
    assert_eq!(
        allocation.outcome,
        EventAdmissionAllocationOutcome::OfferCreated
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_add_and_update_event_without_ticket_types() -> Result<()> {
    // Setup a unit of work for adding and updating a ticketless event
    let uow = contract_unit_of_work().await?;
    let mut event = EventInput {
        category_id: event_category_id(),
        description: "Event published before ticket pricing is ready".to_string(),
        kind_id: "virtual".to_string(),
        name: "Ticketless Contract Event".to_string(),
        timezone: "UTC".to_string(),

        ticket_types: None,
        ticket_types_present: Some(true),
        ..EventInput::default()
    };

    // Add the event with an empty ticket list
    let new_event_id = uow
        .add_event(
            organizer_id(),
            group_id(),
            &event.to_db_payload()?,
            &HashMap::new(),
            None,
        )
        .await?;

    // Check full and summary projections report no tickets and null capacity
    let full = uow.get_event_full(community_id(), group_id(), new_event_id).await?;
    assert!(!full.has_ticket_types());
    assert_eq!(full.capacity, None);
    assert!(full.ticket_types.is_none());

    let summary = uow
        .find_event_summary_dashboard(community_id(), group_id(), new_event_id)
        .await?
        .expect("new ticketless event should have a dashboard summary");
    assert!(!summary.has_ticket_types());
    assert_eq!(summary.capacity, None);

    // Add a free ticket type through update_event
    event.ticket_types = Some(vec![TicketTypeInput {
        active: true,
        availability: EventTicketTypeAvailability::Public,
        order: 1,
        price_windows: vec![TicketPriceWindowInput {
            amount_minor: 0,
            ends_at: None,
            event_ticket_price_window_id: Some(Uuid::new_v4()),
            starts_at: None,
        }],
        title: "General Admission".to_string(),

        description: None,
        event_ticket_type_id: Some(Uuid::new_v4()),
        seats_total: Some(25),
    }]);
    uow.update_event(
        organizer_id(),
        group_id(),
        new_event_id,
        &event.to_db_payload()?,
        &HashMap::new(),
        None,
    )
    .await?;

    let updated_full = uow.get_event_full(community_id(), group_id(), new_event_id).await?;
    assert!(updated_full.has_ticket_types());
    assert_eq!(updated_full.capacity, Some(25));

    // Clear all ticket types back to empty through update_event
    event.ticket_types = None;
    uow.update_event(
        organizer_id(),
        group_id(),
        new_event_id,
        &event.to_db_payload()?,
        &HashMap::new(),
        None,
    )
    .await?;

    let cleared_full = uow.get_event_full(community_id(), group_id(), new_event_id).await?;
    assert!(!cleared_full.has_ticket_types());
    assert_eq!(cleared_full.capacity, None);
    assert!(cleared_full.ticket_types.is_none());

    let cleared_summary = uow
        .find_event_summary_dashboard(community_id(), group_id(), new_event_id)
        .await?
        .expect("cleared ticketless event should have a dashboard summary");
    assert!(!cleared_summary.has_ticket_types());
    assert_eq!(cleared_summary.capacity, None);

    // Roll back the fixture changes
    Box::new(uow).rollback().await?;

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_add_event_stores_dark_images() -> Result<()> {
    // Setup a rolled-back unit of work and an event with paired dark images
    let uow = contract_unit_of_work().await?;
    let banner_url = "https://example.com/added-event-banner.png";
    let banner_dark_url = "https://example.com/added-event-banner-dark.png";
    let banner_mobile_url = "https://example.com/added-event-banner-mobile.png";
    let banner_mobile_dark_url = "https://example.com/added-event-banner-mobile-dark.png";
    let logo_url = "https://example.com/added-event-logo.png";
    let logo_dark_url = "https://example.com/added-event-logo-dark.png";
    let event = EventInput {
        banner_dark_url: Some(banner_dark_url.to_string()),
        banner_mobile_dark_url: Some(banner_mobile_dark_url.to_string()),
        banner_mobile_url: Some(banner_mobile_url.to_string()),
        banner_url: Some(banner_url.to_string()),
        logo_dark_url: Some(logo_dark_url.to_string()),
        logo_url: Some(logo_url.to_string()),
        ..contract_event_input("Contract Dark Images Event", 2)
    };

    // Add the event through the Rust contract
    let event_id = uow
        .add_event(
            organizer_id(),
            group_id(),
            &event.to_db_payload()?,
            &HashMap::new(),
            None,
        )
        .await?;

    // Check the dark images are read back with their light counterparts
    let event_full = uow.get_event_full(community_id(), group_id(), event_id).await?;
    assert_eq!(
        event_full.banner(),
        ThemedImage {
            url: banner_url,
            dark_url: Some(banner_dark_url),
        }
    );
    assert_eq!(
        event_full.banner_mobile(),
        ThemedImage {
            url: banner_mobile_url,
            dark_url: Some(banner_mobile_dark_url),
        }
    );
    assert_eq!(
        event_full.custom_logo_dark_url.as_deref(),
        Some(logo_dark_url)
    );
    assert_eq!(event_full.logo_dark_url.as_deref(), Some(logo_dark_url));

    // Update the event without its dark images
    let event = EventInput {
        banner_dark_url: None,
        banner_mobile_dark_url: None,
        logo_dark_url: None,
        ..event
    };
    uow.update_event(
        organizer_id(),
        group_id(),
        event_id,
        &event.to_db_payload()?,
        &HashMap::new(),
        None,
    )
    .await?;

    // Check the omitted dark images are cleared and the group dark logo is not used
    let event_full = uow.get_event_full(community_id(), group_id(), event_id).await?;
    assert_eq!(event_full.banner_dark_url, None);
    assert_eq!(event_full.banner_mobile_dark_url, None);
    assert_eq!(event_full.custom_logo_dark_url, None);
    assert_eq!(event_full.custom_logo_url.as_deref(), Some(logo_url));
    assert_eq!(event_full.logo_dark_url, None);

    // Roll back the created event
    Box::new(uow).rollback().await?;

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_add_event_stores_submitted_organizers() -> Result<()> {
    // Setup a rolled-back unit of work and an event with submitted organizers
    let uow = contract_unit_of_work().await?;
    let event = EventInput {
        organizers: Some(vec![organizer_id()]),
        organizers_present: Some(true),
        ..contract_event_input("Contract Organizers Event", 1)
    };

    // Add the event through the Rust contract
    let event_id = uow
        .add_event(
            organizer_id(),
            group_id(),
            &event.to_db_payload()?,
            &HashMap::new(),
            None,
        )
        .await?;

    // Check the submitted team member is stored as the organizer
    let event_full = uow.get_event_full(community_id(), group_id(), event_id).await?;
    assert_eq!(organizer_user_ids(&event_full), vec![organizer_id()]);

    // Check an organizer outside the group team is rejected as a user-facing error
    let event = EventInput {
        organizers: Some(vec![attendee_id()]),
        organizers_present: Some(true),
        ..contract_event_input("Contract Outside Organizer Event", 1)
    };
    let err = uow
        .add_event(
            organizer_id(),
            group_id(),
            &event.to_db_payload()?,
            &HashMap::new(),
            None,
        )
        .await
        .expect_err("organizers outside the group team should be rejected");
    assert_ocg01(&err, "organizer is not a group team member");

    // Roll back the created event
    Box::new(uow).rollback().await?;

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_approve_event_cohost_deserializes() -> Result<()> {
    // Setup a rolled-back unit of work for the approval
    let uow = contract_unit_of_work().await?;

    // Approve the pending invitation through the Rust contract
    let response = uow
        .approve_event_cohost(
            cohost_admin_id(),
            cohost_pending_group_id(),
            cohost_pending_invitation_id(),
        )
        .await?;

    // Check the response identifies the owner of the co-hosted event
    assert_eq!(response.cohost_group_id, cohost_pending_group_id());
    assert_eq!(response.event_id, cohost_matrix_event_id());
    assert_eq!(response.invitation_id, cohost_pending_invitation_id());
    assert_eq!(response.owner_community_id, community_id());
    assert_eq!(response.owner_group_id, subgroup_id());

    // Check a replayed approval is rejected as a user-facing error
    let err = uow
        .approve_event_cohost(
            cohost_admin_id(),
            cohost_pending_group_id(),
            cohost_pending_invitation_id(),
        )
        .await
        .expect_err("replayed approval should be rejected");
    assert_ocg01(&err, "co-hosting invitation is no longer pending");

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_approve_event_cohost_rejects_concurrently_reinvited_invitation() -> Result<()>
{
    // Setup owner editor, co-host approval, and probe connections
    let editor_uow = contract_unit_of_work().await?;
    let approval_uow = contract_unit_of_work().await?;
    let probe_client = contract_tests_pool()?.get().await?;
    let editor_backend_pid = uow_backend_pid(&editor_uow).await?;
    let approval_backend_pid = uow_backend_pid(&approval_uow).await?;

    // Remove and re-invite the pending co-host while retaining the event lock
    let removal = editor_uow
        .sync_event_cohosts(
            organizer_id(),
            subgroup_id(),
            cohost_reinvite_race_event_id(),
            &[],
            0,
        )
        .await?;
    let reinvitation = editor_uow
        .sync_event_cohosts(
            organizer_id(),
            subgroup_id(),
            cohost_reinvite_race_event_id(),
            &[group_id()],
            removal.revision,
        )
        .await?;
    assert_eq!(reinvitation.added.len(), 1);
    let new_invitation_id = reinvitation.added[0].invitation_id;
    assert_ne!(new_invitation_id, cohost_reinvite_race_invitation_id());

    // Start approving the old invitation, which resolves before the rotation commits
    let approval = tokio::spawn(async move {
        approval_uow
            .approve_event_cohost(
                organizer_id(),
                group_id(),
                cohost_reinvite_race_invitation_id(),
            )
            .await
    });
    wait_for_backend_blocker(&probe_client, editor_backend_pid, approval_backend_pid).await?;

    // Commit the re-invitation so the waiting approval observes it
    Box::new(editor_uow).commit().await?;
    let err = approval
        .await?
        .expect_err("the rotated invitation should not be approved");

    // Check the approval rechecked the invitation under the event lock
    assert_ocg01(&err, "co-hosting invitation not found");
    let cohost = probe_client
        .query_one(
            "select approved_at, event_cohost_status_id, invitation_id from event_cohost where event_id = $1::uuid and group_id = $2::uuid",
            &[&cohost_reinvite_race_event_id(), &group_id()],
        )
        .await?;
    assert!(cohost.get::<_, Option<DateTime<Utc>>>(0).is_none());
    assert_eq!(cohost.get::<_, String>(1), "pending");
    assert_eq!(cohost.get::<_, Uuid>(2), new_invitation_id);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_award_badge_deserializes() -> Result<()> {
    // Setup a rolled-back unit of work and the badge recipient
    let uow = contract_unit_of_work().await?;

    // Queue the badge award through the Rust contract
    let outcome = uow
        .award_badge(
            organizer_id(),
            community_id(),
            group_id(),
            &BadgeAwardInput {
                badge_id: badge_id(),
                user_ids: vec![organizer_id()],
                event_id: None,
            },
        )
        .await?;

    // Check the award queue outcome
    assert_eq!(outcome.queued_count, 1);
    assert_eq!(outcome.skipped_count, 0);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
#[allow(clippy::too_many_lines)]
async fn db_contracts_badge_json_deserializes() -> Result<()> {
    // Setup the contract database
    let db = contract_tests_db()?;

    // Read every badge JSON shape through its production database wrapper
    let artwork = db.list_badge_artwork(group_id()).await?;
    let badges = db
        .list_badges(
            group_id(),
            &BadgeFilters {
                limit: 10,
                offset: 0,
                query: Some("Contract Participant".to_string()),
            },
        )
        .await?;
    let awards = db
        .list_awarded_badges(
            group_id(),
            &AwardedBadgesFilters {
                limit: 10,
                offset: 0,
                ..Default::default()
            },
        )
        .await?;
    let group_awards = db
        .list_awarded_badges(
            group_id(),
            &AwardedBadgesFilters {
                limit: 10,
                offset: 0,
                source: Some(BadgeAwardSourceFilter::Group),
                ..Default::default()
            },
        )
        .await?;
    let active = db
        .get_user_badge(attendee_id(), active_user_badge_id())
        .await?
        .context("active contract badge should exist")?;
    let public = db
        .get_public_user_badge(active_user_badge_id())
        .await?
        .context("public contract badge should exist")?;
    let profile = db.list_user_public_badges(50, 0, "contract-attendee").await?;
    let status = db
        .get_badge_status_list(badge_status_list_id())
        .await?
        .context("contract status list should exist")?;
    let user_badges = db.list_user_badges(attendee_id()).await?;

    // Check every required, optional, and revocation field
    let snapshot = contract_badge_snapshot();
    assert_eq!(
        artwork,
        vec![BadgeArtwork {
            badge_artwork_id: badge_artwork_id(),
            file_name: "contract-badge.png".to_string(),
        }]
    );
    assert_eq!(badges.total, 1);
    assert_eq!(
        badges.badges,
        vec![Badge {
            badge_id: badge_id(),
            criteria: "Attend the contract event".to_string(),
            description: "Recognizes contract event participation".to_string(),
            image_file_name: "contract-badge.png".to_string(),
            name: "Contract Participant".to_string(),
        }]
    );
    assert_eq!(awards.total, 2);
    assert_eq!(
        awards.badges,
        vec![BadgeAwardDefinition {
            badge_id: badge_id(),
            name: "Contract Participant".to_string(),
        }]
    );
    assert_eq!(
        awards.sources,
        vec![
            BadgeAwardSource {
                name: "Group".to_string(),
                event_id: None,
            },
            BadgeAwardSource {
                name: "Future Contract Event".to_string(),
                event_id: Some(event_id()),
            },
        ]
    );
    assert_eq!(
        awards.awards,
        vec![
            contract_active_user_badge(
                snapshot.clone(),
                Some("Future Contract Event".to_string()),
                Some("Contract Attendee".to_string()),
                Some("contract-attendee".to_string()),
            ),
            UserBadge {
                awarded_at: DateTime::from_timestamp(1_704_880_800, 0).unwrap(),
                badge_status_list_id: badge_status_list_id(),
                display_order: 1,
                group_id: group_id(),
                is_listed: false,
                snapshot: snapshot.clone(),
                status_list_index: 11,
                user_badge_id: revoked_user_badge_id(),

                badge_id: Some(badge_id()),
                event_id: None,
                event_name: None,
                identity_bound_at: None,
                identity_hash: None,
                identity_salt: None,
                recipient_name: Some("Contract Attendee".to_string()),
                recipient_username: Some("contract-attendee".to_string()),
                revocation_reason: Some("contract revocation".to_string()),
                revoked_at: Some(DateTime::from_timestamp(1_705_140_000, 0).unwrap()),
                revoked_by_user_id: Some(organizer_id()),
                user_id: Some(attendee_id()),
            },
        ]
    );
    assert_eq!(group_awards.total, 1);
    assert_eq!(
        group_awards.awards.first().map(|award| award.user_badge_id),
        Some(revoked_user_badge_id())
    );
    assert_eq!(
        active,
        contract_active_user_badge(snapshot.clone(), None, None, None)
    );
    assert_eq!(
        public,
        contract_active_user_badge(
            snapshot.clone(),
            None,
            Some("Contract Attendee".to_string()),
            Some("contract-attendee".to_string()),
        )
    );
    assert_eq!(
        profile,
        vec![PublicUserBadge {
            snapshot: PublicBadgeSnapshot {
                image_file_name: "contract-badge.png".to_string(),
                issuer: PublicBadgeSnapshotIssuer {
                    community_name: "Contract Community".to_string(),
                    group_name: "Contract Group".to_string(),
                },
                name: "Contract Participant".to_string(),
            },
            user_badge_id: active_user_badge_id(),
        }]
    );
    assert_eq!(
        status,
        BadgeStatusList {
            badge_status_list_id: badge_status_list_id(),
            group_id: group_id(),
            revoked_indexes: vec![11],
        }
    );
    assert_eq!(
        user_badges,
        vec![contract_active_user_badge(snapshot, None, None, None)]
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_cancel_event_admission_offer_deserializes() -> Result<()> {
    // Setup a rolled-back unit of work and the dedicated RSVP offer fixture
    let uow = contract_unit_of_work().await?;

    // Cancel the offer through the Rust JSON contract
    let outcome = uow
        .cancel_event_admission_offer(organizer_id(), group_id(), mutation_offer_id(), None)
        .await?;

    // Check the reconciliation context deserializes completely
    assert_eq!(outcome.community_id, community_id());
    assert_eq!(outcome.event_id, mutation_event_id());
    assert_eq!(outcome.group_id, group_id());

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_cancel_event_attendee_attendance_deserializes() -> Result<()> {
    // Setup a rolled-back unit of work and the attendance fixture
    let uow = contract_unit_of_work().await?;

    // Cancel the attendee through the Rust contract
    let outcome = uow
        .cancel_event_attendee_attendance(
            organizer_id(),
            group_id(),
            mutation_event_id(),
            cancelee_id(),
            None,
        )
        .await?;

    // Check the cancellation lifecycle result
    assert_eq!(
        outcome.cancellation_status,
        EventAttendeeCancellationStatus::AttendanceCanceled
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_cancel_event_attendee_attendance_queues_paid_refund_deserializes()
-> Result<()> {
    // Setup a rolled-back unit of work and the paid attendance fixture
    let uow = contract_unit_of_work().await?;

    // Queue cancellation through the real paid-attendance database contract
    let outcome = uow
        .cancel_event_attendee_attendance(
            organizer_id(),
            group_id(),
            paid_event_id(),
            paid_cancellation_user_id(),
            Some(PaymentProvider::Stripe),
        )
        .await?;

    // Check both cancellation and durable refund enums deserialize completely
    assert_eq!(
        outcome.cancellation_status,
        EventAttendeeCancellationStatus::RefundQueued
    );
    let refund = uow.get_event_purchase_refund(paid_cancellation_purchase_id()).await?;
    assert_eq!(refund.event_purchase_id, paid_cancellation_purchase_id());
    assert_eq!(refund.kind, EventPurchaseRefundKind::AttendanceCancellation);
    assert_eq!(refund.status, EventPurchaseRefundStatus::ProviderPending);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_cancel_event_cohost_requires_approval() -> Result<()> {
    // Setup a rolled-back unit of work for the withdrawals
    let uow = contract_unit_of_work().await?;

    // Withdraw the approved cross-community co-hosting
    let response = uow
        .cancel_event_cohost(
            cohost_admin_id(),
            cohost_cross_community_group_id(),
            cohost_cross_community_invitation_id(),
        )
        .await?;

    // Check the response deserializes
    assert_eq!(response.cohost_group_id, cohost_cross_community_group_id());
    assert_eq!(response.owner_group_id, subgroup_id());

    // Check a pending invitation cannot be withdrawn
    let err = uow
        .cancel_event_cohost(
            cohost_admin_id(),
            cohost_pending_group_id(),
            cohost_pending_invitation_id(),
        )
        .await
        .expect_err("pending co-hosting should not be withdrawn");
    assert_ocg01(&err, "co-hosting is not approved");

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_cfs_session_link_serializes_submission_rejection() -> Result<()> {
    // Setup independent session-link and submission-review connections
    let pool = contract_tests_pool()?;
    let review_client = pool.get().await?;
    let session_client = pool.get().await?;
    review_client.batch_execute("set lock_timeout = '250ms'").await?;
    session_client.batch_execute("begin").await?;

    // Link the approved submission while retaining its share lock
    session_client
        .execute(
            "insert into session (cfs_submission_id, ends_at, event_id, name, session_id, session_kind_id, starts_at) values ($1::uuid, '2099-05-20 18:30:00+00', $2::uuid, 'CFS Lock Session', $3::uuid, 'hybrid', '2099-05-20 18:00:00+00')",
            &[&cfs_submission_id(), &event_id(), &cfs_lock_session_id()],
        )
        .await?;

    // Check a concurrent rejection cannot pass the session-link share lock
    let lock_err = review_client
        .query_one(
            "select update_cfs_submission($1::uuid, $2::uuid, $3::uuid, $4::uuid, '{\"label_ids\": [], \"status_id\": \"rejected\"}'::jsonb)",
            &[&organizer_id(), &group_id(), &event_id(), &cfs_submission_id()],
        )
        .await
        .expect_err("submission rejection should wait for the session link lock");
    assert_eq!(lock_err.code(), Some(&SqlState::LOCK_NOT_AVAILABLE));

    // Commit the session link before retrying the review
    session_client.batch_execute("commit").await?;

    // Check the serialized rejection observes the committed session link
    let linked_err = review_client
        .query_one(
            "select update_cfs_submission($1::uuid, $2::uuid, $3::uuid, $4::uuid, '{\"label_ids\": [], \"status_id\": \"rejected\"}'::jsonb)",
            &[&organizer_id(), &group_id(), &event_id(), &cfs_submission_id()],
        )
        .await;

    // Restore the shared submission fixture before any check can fail
    review_client
        .execute(
            "delete from session where session_id = $1::uuid",
            &[&cfs_lock_session_id()],
        )
        .await?;
    let linked_err = linked_err.expect_err("linked submissions should remain approved");
    assert_pg_ocg01(linked_err, "linked submissions must remain approved");

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_check_in_attendee_by_code_deserializes() -> Result<()> {
    // Setup the contract database and already checked-in attendee credential
    let db = contract_tests_db()?;

    // Scan the credential through the Rust JSON contract
    let result = db
        .check_in_attendee_by_code(
            organizer_id(),
            check_in_code(),
            community_id(),
            event_id(),
            group_id(),
        )
        .await?;

    // Check duplicate outcome and attendee context deserialize completely
    assert_eq!(result.attendee.username, "contract-attendee");
    assert_eq!(result.attendee.name.as_deref(), Some("Contract Attendee"));
    assert_eq!(
        result.attendee.photo_url.as_deref(),
        Some("https://example.com/attendee.png")
    );
    assert_eq!(
        result.checked_in_at,
        DateTime::parse_from_rfc3339("2099-05-20T17:30:00Z")?
    );
    assert_eq!(result.outcome, CheckInOutcome::AlreadyCheckedIn);
    assert_eq!(result.ticket_title.as_deref(), Some("General Admission"));

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_check_in_attendee_by_code_rejects_concurrently_revoked_code() -> Result<()> {
    // Setup independent event-lock, scanner, and credential-rotation connections
    let pool = contract_tests_pool()?;
    let event_lock_client = pool.get().await?;
    let scan_client = pool.get().await?;
    let rotation_client = pool.get().await?;
    event_lock_client.batch_execute("begin").await?;
    event_lock_client
        .query_one(
            "select event_id from event where event_id = $1::uuid for update",
            &[&event_id()],
        )
        .await?;

    // Start an old-credential scan while event validation is blocked
    let scan = tokio::spawn(async move {
        scan_client
            .query_one(
                "select check_in_attendee_by_code($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid)",
                &[
                    &organizer_id(),
                    &check_in_code(),
                    &community_id(),
                    &event_id(),
                    &group_id(),
                ],
            )
            .await
    });

    // Cancel and reconfirm attendance to rotate the credential before validation continues
    rotation_client
        .execute(
            "update event_attendee set attendance_canceled_at = current_timestamp, status = 'attendance-canceled' where event_id = $1::uuid and user_id = $2::uuid",
            &[&event_id(), &attendee_id()],
        )
        .await?;
    rotation_client
        .execute(
            "update event_attendee set attendance_canceled_at = null, attendance_canceled_by_user_id = null, status = 'confirmed' where event_id = $1::uuid and user_id = $2::uuid",
            &[&event_id(), &attendee_id()],
        )
        .await?;
    event_lock_client.batch_execute("commit").await?;
    let scan_result = scan.await?;

    // Restore the deterministic fixture credential before checking the scan failure
    rotation_client
        .execute(
            "update event_attendee set check_in_code = $1::uuid where event_id = $2::uuid and user_id = $3::uuid",
            &[&check_in_code(), &event_id(), &attendee_id()],
        )
        .await?;
    let scan_err =
        scan_result.expect_err("the revoked credential should not pass the attendee lock");
    assert_pg_ocg01(scan_err, "check-in credential not found");

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_check_in_event_serializes_concurrent_transitions() -> Result<()> {
    // Seed one unchecked attendee and open two independent check-in connections
    let pool = contract_tests_pool()?;
    let setup_client = pool.get().await?;
    let first_client = pool.get().await?;
    let second_client = pool.get().await?;
    let actor_user_id = organizer_id();
    let attendee_user_id = cancellation_lock_attendee_id();
    let check_in_community_id = community_id();
    let check_in_event_id = cancellation_lock_event_id();
    let check_in_group_id = subgroup_id();
    setup_client
        .execute(
            "insert into event_attendee (event_id, user_id, status) values ($1::uuid, $2::uuid, 'confirmed')",
            &[&check_in_event_id, &attendee_user_id],
        )
        .await?;

    // Race both organizer transitions against the same attendee row
    let check_in_params: [&(dyn ToSql + Sync); 5] = [
        &actor_user_id,
        &check_in_community_id,
        &check_in_event_id,
        &check_in_group_id,
        &attendee_user_id,
    ];
    let (first_result, second_result) = tokio::join!(
        first_client.query_one(
            "select check_in_event($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid)",
            &check_in_params,
        ),
        second_client.query_one(
            "select check_in_event($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid)",
            &check_in_params,
        ),
    );

    // Load the persisted attendee and audit outcomes
    let state = setup_client
        .query_one(
            "select checked_in, checked_in_at from event_attendee where event_id = $1::uuid and user_id = $2::uuid",
            &[&check_in_event_id, &attendee_user_id],
        )
        .await?;
    let audit_count = setup_client
        .query_one(
            "select count(*) from audit_log where action = 'event_attendee_checked_in' and event_id = $1::uuid and resource_id = $2::uuid",
            &[&check_in_event_id, &attendee_user_id],
        )
        .await?
        .get::<_, i64>(0);

    // Check exactly one call transitioned, timestamped, and audited the attendee
    let first_transition = first_result?.get::<_, bool>(0);
    let second_transition = second_result?.get::<_, bool>(0);
    assert_ne!(first_transition, second_transition);
    assert!(state.get::<_, bool>(0));
    assert!(state.get::<_, Option<DateTime<Utc>>>(1).is_some());
    assert_eq!(audit_count, 1);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_event_ticketing_configuration_changed_deserializes() -> Result<()> {
    // Setup the contract database and the seeded paid event
    let db = contract_tests_db()?;

    // A venue change on the paid event governs its tax readiness
    let changed = db
        .event_ticketing_configuration_changed(
            community_id(),
            group_id(),
            paid_event_id(),
            &serde_json::json!({
                "kind_id": "in-person",
                "venue_city": "Oakland"
            }),
        )
        .await?;
    assert!(changed);

    // Dropping every ticket type makes the event free, so nothing to validate
    let unchanged = db
        .event_ticketing_configuration_changed(
            community_id(),
            group_id(),
            paid_event_id(),
            &serde_json::json!({
                "kind_id": "in-person",
                "ticket_types": [],
                "venue_city": "Oakland"
            }),
        )
        .await?;
    assert!(!unchanged);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_event_ticketing_configuration_changed_ignores_dated_editor_roundtrip()
-> Result<()> {
    // Setup a unit of work under a non-UTC session time zone
    let uow = contract_unit_of_work().await?;
    uow.execute("set local time zone 'Europe/Madrid'", &[]).await?;

    // Date the paid price window and add discount codes with live inventory
    uow.execute(
        "
        update event_ticket_price_window
        set
            ends_at = '2030-06-01 10:00:00+00',
            starts_at = '2030-01-01 10:00:00+00'
        where event_ticket_price_window_id = $1::uuid
        ",
        &[&paid_ticket_price_window_id()],
    )
    .await?;
    uow.execute(
        "
        insert into event_discount_code (
            event_discount_code_id, code, event_id, kind, title, amount_minor, available,
            available_override_active, ends_at, percentage, starts_at, total_available
        ) values
            (
                $1::uuid, 'BETA', $3::uuid, 'percentage', 'beta', null, 3,
                true, '2030-06-01 10:00:00+00', 10, '2030-01-01 10:00:00+00', 10
            ),
            (
                $2::uuid, 'ALPHA', $3::uuid, 'fixed_amount', 'Alpha', 500, null,
                false, null, null, null, null
            )
        ",
        &[&Uuid::new_v4(), &Uuid::new_v4(), &paid_event_id()],
    )
    .await?;

    // Echo the stored configuration the way the dashboard editors submit it
    let event_full = uow
        .get_event_full(community_id(), group_id(), paid_event_id())
        .await?;
    let event = dated_editor_event_input(&event_full);
    let payload = event.to_db_payload()?;
    let window_starts_at = payload["ticket_types"][0]["price_windows"][0]["starts_at"]
        .as_str()
        .context("dated price window should serialize its start")?;
    assert!(window_starts_at.ends_with('Z'));
    let discount_starts_at = payload["discount_codes"][0]["starts_at"]
        .as_str()
        .context("dated discount code should serialize its start")?;
    assert!(discount_starts_at.ends_with('Z'));
    assert!(payload["discount_codes"][0].get("available").is_none());

    // Check the unchanged echo is not reported as a configuration change
    let changed = uow
        .event_ticketing_configuration_changed(
            community_id(),
            group_id(),
            paid_event_id(),
            &payload,
        )
        .await?;
    assert!(!changed);

    // Check shifting the dated window by one hour is reported as a change
    let mut shifted = event.clone();
    let shifted_window = &mut shifted
        .ticket_types
        .as_mut()
        .context("editor input should carry ticket types")?[0]
        .price_windows[0];
    shifted_window.starts_at = shifted_window
        .starts_at
        .map(|starts_at| starts_at + Duration::hours(1));
    let changed = uow
        .event_ticketing_configuration_changed(
            community_id(),
            group_id(),
            paid_event_id(),
            &shifted.to_db_payload()?,
        )
        .await?;
    assert!(changed);

    // Check the unchanged echo also compares equal under UTC
    uow.execute("set local time zone 'UTC'", &[]).await?;
    let changed = uow
        .event_ticketing_configuration_changed(
            community_id(),
            group_id(),
            paid_event_id(),
            &payload,
        )
        .await?;
    assert!(!changed);

    // Roll back the fixture changes
    Box::new(uow).rollback().await?;

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_find_event_summary_dashboard_deserializes() -> Result<()> {
    // Setup the contract database and event fixture
    let db = contract_tests_db()?;

    // Load the dashboard event summary through the Rust contract
    let event = db
        .find_event_summary_dashboard(community_id(), group_id(), event_id())
        .await?
        .expect("group event should have a dashboard summary");

    // Check shared summary fields
    assert_eq!(event.event_id, event_id());
    assert!(event.has_registration_questions);
    assert_eq!(event.kind, EventKind::Hybrid);

    // Check dashboard-only fields
    assert_eq!(event.attendee_count, Some(2));
    assert_eq!(
        event.created_by_display_name.as_deref(),
        Some("Contract Organizer")
    );
    assert_eq!(
        event.created_by_username.as_deref(),
        Some("contract-organizer")
    );
    assert_eq!(
        event.delete_eligibility,
        Some(EventDeleteEligibility::CancelFirst)
    );
    assert_eq!(event.pending_cohosts_count, Some(0));

    // Check the full ticket type inventory is included
    let ticket_types = event.ticket_types.as_deref().unwrap_or_default();
    assert_eq!(ticket_types.len(), 1);
    assert_eq!(ticket_types[0].title, "General Admission");

    // Check only pending co-hosting invitations are counted
    let cohosted_event = db
        .find_event_summary_dashboard(community_id(), subgroup_id(), cohost_matrix_event_id())
        .await?
        .expect("subgroup event should have a dashboard summary");
    assert_eq!(cohosted_event.pending_cohosts_count, Some(2));

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_find_event_summary_dashboard_returns_none_for_event_of_another_group()
-> Result<()> {
    // Setup the contract database
    let db = contract_tests_db()?;

    // Load the dashboard event summary through a group the event does not belong to
    let event = db
        .find_event_summary_dashboard(community_id(), subgroup_id(), event_id())
        .await?;

    // Check the foreign pairing has no summary
    assert!(
        event.is_none(),
        "foreign event should have no summary, got {event:?}"
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_get_cfs_submission_notification_data_deserializes() -> Result<()> {
    // Setup the contract database and submission fixture
    let db = contract_tests_db()?;

    // Load notification data through the Rust contract
    let data = db
        .get_cfs_submission_notification_data(group_id(), event_id(), cfs_submission_id())
        .await?;

    // Check the submission status and recipient fields
    assert_eq!(data.action_required_message, None);
    assert_eq!(data.status_id, "approved");
    assert_eq!(data.status_name, "Approved");
    assert_eq!(data.user_id, attendee_id());

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
#[allow(clippy::too_many_lines)]
async fn db_contracts_get_event_analytics_deserializes() -> Result<()> {
    // Setup the contract database and the event analytics fixture
    let db = contract_tests_db()?;

    // Load the event analytics through the Rust contract
    let stats = db
        .get_event_analytics(analytics_group_id(), analytics_event_id())
        .await?
        .context("event analytics should exist")?;

    // Check the event configuration, range and markers
    assert!(!stats.event.canceled);
    assert!(stats.event.is_paid);
    assert!(stats.event.published);
    assert_eq!(stats.event.timezone, chrono_tz::Europe::Madrid);
    assert_eq!(stats.event.capacity, Some(50));
    assert_eq!(
        stats.event.ends_at,
        DateTime::from_timestamp(1_741_633_200, 0)
    );
    assert_eq!(
        stats.event.published_at,
        DateTime::from_timestamp(1_740_823_200, 0)
    );
    assert_eq!(stats.event.registration_ends_at, None);
    assert_eq!(stats.event.registration_starts_at, None);
    assert_eq!(
        stats.event.starts_at,
        DateTime::from_timestamp(1_741_626_000, 0)
    );
    let range = stats.range.as_ref().context("range should be resolved")?;
    assert_eq!(range.end_day, NaiveDate::from_ymd_opt(2025, 3, 10).unwrap());
    assert_eq!(
        range.start_day,
        NaiveDate::from_ymd_opt(2025, 3, 1).unwrap()
    );
    let markers = stats
        .markers
        .iter()
        .map(|marker| (marker.kind, marker.ts.timestamp()))
        .collect::<Vec<_>>();
    assert_eq!(
        markers,
        vec![
            (EventAnalyticsMarkerKind::Published, 1_740_823_200),
            (EventAnalyticsMarkerKind::Announcement, 1_741_424_400),
            (EventAnalyticsMarkerKind::EventStart, 1_741_626_000),
        ]
    );
    assert_eq!(stats.markers_announcements_omitted, 0);

    // Check the traffic series kinds and stack sums
    assert!(stats.traffic.attribution_consistent);
    assert_eq!(stats.traffic.views_after_end, 3);
    assert_eq!(stats.traffic.views_before_start, 2);
    assert_eq!(stats.traffic.views_total, 15);
    let views_kinds = stats
        .traffic
        .views_by_source_per_day
        .iter()
        .map(|series| (series.kind, series.source.clone(), series.series.len()))
        .collect::<Vec<_>>();
    assert_eq!(
        views_kinds,
        vec![
            (ViewsSeriesKind::Source, Some("newsletter".to_string()), 10),
            (ViewsSeriesKind::NoSource, None, 10),
            (ViewsSeriesKind::Untagged, None, 10),
        ]
    );
    let stacked_views: i64 = stats
        .traffic
        .views_by_source_per_day
        .iter()
        .flat_map(|series| series.series.iter())
        .filter(|(day, _)| day == "2025-03-05")
        .map(|(_, count)| count)
        .sum();
    assert_eq!(stacked_views, 10);
    let registrations = &stats.traffic.registrations_by_ticket_type_per_day;
    assert_eq!(registrations.len(), 1);
    assert_eq!(registrations[0].kind, RegistrationSeriesKind::TicketType);
    assert_eq!(
        registrations[0].event_ticket_type_id,
        Some(analytics_ticket_type_id())
    );
    assert_eq!(registrations[0].order, Some(1));
    assert_eq!(registrations[0].title.as_deref(), Some("Analytics Pass"));
    assert_eq!(stats.traffic.registrations_baseline, 0);
    assert_eq!(
        stats.traffic.registrations_running_total.last(),
        Some(&("2025-03-10".to_string(), 1))
    );

    // Check the UTM dimensions and combinations
    assert_eq!(stats.utm.tagged_views, 6);
    assert_eq!(stats.utm.by_source.not_specified, 2);
    assert_eq!(stats.utm.by_source.values[0].value, "newsletter");
    assert_eq!(stats.utm.by_source.values[0].views, 4);
    assert_eq!(stats.utm.by_campaign.not_specified, 4);
    assert_eq!(stats.utm.by_medium.remainder_count, 0);
    assert_eq!(stats.utm.combinations_remainder_views, 0);
    assert_eq!(stats.utm.combinations_total_count, 2);
    let first_combination = &stats.utm.combinations[0];
    assert_eq!(
        first_combination.first_day,
        NaiveDate::from_ymd_opt(2025, 3, 5).unwrap()
    );
    assert_eq!(first_combination.views, 4);
    assert_eq!(first_combination.utm_campaign, None);
    assert_eq!(first_combination.utm_medium.as_deref(), Some("email"));
    assert_eq!(first_combination.utm_source.as_deref(), Some("newsletter"));
    assert_eq!(
        stats.utm.combinations[1].utm_campaign.as_deref(),
        Some("spring")
    );
    assert_eq!(stats.utm.combinations[1].utm_source, None);

    // Check the enrollment and ticket counts
    assert!(stats.enrollment.admission_offers.is_empty());
    assert_eq!(stats.enrollment.checked_in, 1);
    assert_eq!(stats.enrollment.invitation_requests.pending, 0);
    assert_eq!(stats.enrollment.registrations, 1);
    let paths = &stats.enrollment.registrations_by_path;
    assert_eq!(paths.approval, 0);
    assert_eq!(paths.direct, 1);
    assert_eq!(paths.organizer_invitation, 0);
    assert_eq!(paths.unknown, 0);
    assert_eq!(paths.waitlist, 0);
    let tickets = stats.tickets.as_ref().context("paid events report tickets")?;
    assert!(tickets.discount_codes.is_empty());
    let ticket_type = &tickets.ticket_types[0];
    assert_eq!(ticket_type.allocated, 1);
    assert_eq!(ticket_type.event_ticket_type_id, analytics_ticket_type_id());
    assert_eq!(ticket_type.remaining, 49);
    assert_eq!(ticket_type.seats_total, 50);
    assert_eq!(ticket_type.sold, 1);

    // Check the audience window flags and question options
    let question = &stats.audience.questions[0];
    assert_eq!(question.kind, QuestionnaireQuestionKind::SingleSelect);
    assert_eq!(question.options[0].count, 1);
    assert_eq!(question.options[0].label, "Developer");
    assert_eq!(question.position, 1);
    assert_eq!(question.question_id, analytics_question_id());
    assert_eq!(question.respondents, 1);
    assert!(!stats.audience.window_end_capped);
    assert!(stats.audience.window_end_inferred);
    assert!(stats.audience.window_start_inferred);
    assert_eq!(stats.audience.members_joined_in_window, Some(0));
    assert_eq!(stats.audience.new_attendees, Some(1));
    assert_eq!(stats.audience.returning_attendees, Some(0));
    assert_eq!(
        stats.audience.window_ends_at,
        DateTime::from_timestamp(1_741_633_200, 0)
    );
    assert_eq!(
        stats.audience.window_starts_at,
        DateTime::from_timestamp(1_740_823_200, 0)
    );

    // Check the check-in bins
    assert_eq!(stats.check_ins.bin_minutes, 15);
    assert_eq!(
        stats.check_ins.bins,
        vec![
            (1_741_622_400_000, 0),
            (1_741_623_300_000, 0),
            (1_741_624_200_000, 0),
            (1_741_625_100_000, 1),
        ]
    );
    assert_eq!(stats.check_ins.outside_range, 0);

    // Check the event without surveys has an empty survey summary
    assert!(stats.surveys.surveys.is_empty());
    assert_eq!(stats.surveys.total_eligible_count, 0);
    assert_eq!(stats.surveys.total_eligible_respondents_count, 0);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_get_event_cohost_notification_data_deserializes() -> Result<()> {
    // Setup the contract database and the requested pairs
    let db = contract_tests_db()?;
    let items = [
        EventCohostRef {
            cohost_group_id: cohost_pending_group_id(),
            event_id: cohost_matrix_event_id(),
            invitation_id: cohost_pending_invitation_id(),
        },
        EventCohostRef {
            cohost_group_id: cohost_event_deleted_group_id(),
            event_id: cohost_deleted_event_id(),
            invitation_id: cohost_event_deleted_invitation_id(),
        },
    ];

    // Load the notification content through the Rust contract
    let data = db.get_event_cohost_notification_data(&items).await?;

    // Check the pending invitation content
    assert_eq!(data.len(), 2);
    let pending = data
        .iter()
        .find(|item| item.cohost_group_id == cohost_pending_group_id())
        .expect("pending invitation content to be returned");
    assert!(!pending.canceled);
    assert_eq!(
        pending.cohost_community_display_name,
        "Contract Cross Community"
    );
    assert_eq!(pending.cohost_group_name, "Contract Pending Co-host");
    assert_eq!(pending.event_name, "Contract Co-host Matrix Event");
    assert_eq!(pending.invitation_id, cohost_pending_invitation_id());
    assert_eq!(pending.owner_community_id, community_id());
    assert_eq!(pending.owner_group_id, subgroup_id());
    assert_eq!(pending.status, EventCohostStatus::Pending);
    assert_eq!(pending.timezone.to_string(), "UTC");
    assert_eq!(
        pending.starts_at,
        Some(DateTime::parse_from_rfc3339("2099-10-01T10:00:00Z")?.with_timezone(&Utc))
    );

    // Check deleted events still return their content
    let deleted = data
        .iter()
        .find(|item| item.cohost_group_id == cohost_event_deleted_group_id())
        .expect("deleted event content to be returned");
    assert_eq!(deleted.event_id, cohost_deleted_event_id());
    assert_eq!(deleted.status, EventCohostStatus::EventDeleted);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_get_group_external_payments_context_deserializes() -> Result<()> {
    // Setup the contract database and group fixture
    let db = contract_tests_db()?;

    // Load the external-payments settings context through the Rust contract
    let context = db
        .get_group_external_payments_context(community_id(), group_id())
        .await?;

    // Check eligibility, toggle, payee, and window limits
    assert!(context.configured);
    assert!(context.eligible);
    assert!(context.enabled);
    assert_eq!(context.country_code.as_deref(), Some("US"));
    assert_eq!(context.default_payment_window_hours, Some(72));
    assert_eq!(context.max_payment_window_hours, Some(336));
    assert_eq!(
        context.seller_display_name.as_deref(),
        Some("Contract External Payee")
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_get_group_external_payments_eligibility_deserializes() -> Result<()> {
    // Setup the contract database and group fixture (stored country US, allowlisted)
    let db = contract_tests_db()?;

    // Check how the submitted country is encoded and matched for each case
    for (case, target_group_id, country_code, expected) in [
        (
            "an omitted country resolves to the stored one",
            group_id(),
            None,
            true,
        ),
        (
            "a non-allowlisted country overrides the stored one",
            group_id(),
            Some("FR"),
            false,
        ),
        (
            "a lowercase country is normalized before matching",
            group_id(),
            Some("us"),
            true,
        ),
        (
            "an explicit empty country clears the stored one",
            group_id(),
            Some(""),
            false,
        ),
        (
            "a missing group is not allowlisted instead of null",
            Uuid::new_v4(),
            None,
            false,
        ),
    ] {
        let eligible = db
            .get_group_external_payments_eligibility(
                community_id(),
                target_group_id,
                country_code.map(str::to_string),
            )
            .await?;
        assert_eq!(eligible, expected, "{case}");
    }

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_get_group_utm_settings_deserializes() -> Result<()> {
    // Setup the contract database and group fixture
    let db = contract_tests_db()?;

    // Load the UTM values accepted by the group
    let utm_settings = db.get_group_utm_settings(community_id(), group_id()).await?;

    // Check the group campaigns, extra mediums, and sources
    assert_eq!(
        utm_settings,
        GroupUtmSettings {
            campaigns: vec!["contract-campaign".to_string()],
            mediums: vec!["podcast".to_string()],
            sources: vec!["contract-source".to_string()],
        }
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_get_group_payment_recipient_deserializes() -> Result<()> {
    // Setup the contract database and group fixture
    let db = contract_tests_db()?;

    // Load the payment recipient through the Rust contract
    let payment_recipient = db
        .get_group_payment_recipient(community_id(), group_id())
        .await?
        .expect("contract group should have a payment recipient");

    // Check provider and recipient identifiers
    assert_eq!(payment_recipient.provider, PaymentProvider::Stripe);
    assert_eq!(payment_recipient.recipient_id, "acct_contract");
    assert_eq!(
        payment_recipient.seller_display_name,
        "Contract Fiscal Sponsor"
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_get_group_sponsor_deserializes() -> Result<()> {
    // Setup the contract database and sponsor fixture
    let db = contract_tests_db()?;

    // Load the group sponsor through the Rust contract
    let sponsor = db.get_group_sponsor(group_id(), group_sponsor_id()).await?;

    // Check sponsor identity and visibility fields
    assert_eq!(sponsor.group_sponsor_id, group_sponsor_id());
    assert_eq!(sponsor.name, "Contract Sponsor");
    assert!(sponsor.featured);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_get_group_stats_deserializes() -> Result<()> {
    // Setup the contract database and group fixture
    let db = contract_tests_db()?;

    // Load dashboard group statistics through the Rust contract
    let stats = db.get_group_stats(community_id(), group_id(), false).await?;

    // Check entity and page-view totals
    assert_eq!(stats.attendees.total, 1);
    assert_eq!(stats.events.total, 2);
    assert_eq!(stats.members.total, 1);
    assert_eq!(stats.page_views.events.total_views, 2);
    assert_eq!(stats.page_views.group.total_views, 3);
    assert_eq!(stats.page_views.total_views, 5);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_group_has_event_checks_ownership() -> Result<()> {
    // Setup the contract database
    let db = contract_tests_db()?;

    // Check the owning group sees its event
    assert!(db.group_has_event(analytics_group_id(), analytics_event_id()).await?);

    // Check events of other groups are reported as unavailable
    assert!(!db.group_has_event(analytics_group_id(), event_id()).await?);
    assert!(!db.group_has_event(group_id(), analytics_event_id()).await?);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_invite_event_attendee_deserializes() -> Result<()> {
    // Setup a rolled-back unit of work and the dedicated invitee fixture
    let uow = contract_unit_of_work().await?;

    // Invite the registered user through the Rust JSON contract
    let result = uow
        .invite_event_attendee(
            organizer_id(),
            subgroup_id(),
            invite_event_id(),
            &EventAttendeeInvitationInput {
                email: None,
                event_ticket_type_id: None,
                user_id: Some(invitee_id()),
            },
            None,
        )
        .await?;

    // Require the successful allocation variant
    let EventAdmissionAllocationResult::Success(allocation) = result else {
        panic!("invitation should succeed");
    };

    // Check the invitation allocation fields deserialize completely
    assert_eq!(
        allocation.outcome,
        EventAdmissionAllocationOutcome::OfferCreated
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_invite_event_attendee_queue_offer_deserializes() -> Result<()> {
    // Setup a rolled-back unit of work and the queued invitee fixture
    let uow = contract_unit_of_work().await?;

    // Invite the queue head so reconciliation allocates the released seat
    let result = uow
        .invite_event_attendee(
            organizer_id(),
            subgroup_id(),
            queue_invite_event_id(),
            &EventAttendeeInvitationInput {
                email: None,
                event_ticket_type_id: None,
                user_id: Some(queue_invitee_id()),
            },
            None,
        )
        .await?;

    // Require the queue-specific allocation variant
    let EventAdmissionAllocationResult::Success(allocation) = result else {
        panic!("queued invitation should succeed");
    };
    assert_eq!(
        allocation.outcome,
        EventAdmissionAllocationOutcome::QueueOffer
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_cfs_submission_statuses_for_review_deserializes() -> Result<()> {
    // Setup the contract database
    let db = contract_tests_db()?;

    // Load review statuses through the Rust contract
    let statuses = db.list_cfs_submission_statuses_for_review().await?;

    // Check status ordering and display fields
    assert_eq!(statuses.len(), 4);
    assert_eq!(statuses[0].cfs_submission_status_id, "approved");
    assert_eq!(statuses[0].display_name, "Approved");

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_cohost_group_options_deserializes() -> Result<()> {
    // Setup the contract database
    let db = contract_tests_db()?;

    // Load the community's co-host options excluding the owner group
    let options = db.list_cohost_group_options(community_id(), group_id()).await?;

    // Check the owner group is excluded and the subgroup is offered
    assert!(options.iter().all(|option| option.group_id != group_id()));
    let subgroup = options
        .iter()
        .find(|option| option.group_id == subgroup_id())
        .expect("subgroup to be offered as a co-host");
    assert_eq!(subgroup.community_name, "contract-community");
    assert_eq!(subgroup.logo_url, "https://example.com/community-logo.png");
    assert_eq!(
        subgroup.logo_dark_url.as_deref(),
        Some("https://example.com/community-logo-dark.png")
    );

    // Check inactive communities offer no options
    let inactive_options = db
        .list_cohost_group_options(cohost_community_id(), group_id())
        .await?;
    assert!(
        inactive_options.is_empty(),
        "inactive community should offer no co-host options, got {inactive_options:?}"
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_event_approved_cfs_submissions_deserializes() -> Result<()> {
    // Setup the contract database and event fixture
    let db = contract_tests_db()?;

    // Load approved submissions through the Rust contract
    let submissions = db.list_event_approved_cfs_submissions(group_id(), event_id()).await?;

    // Check proposal and speaker fields
    assert_eq!(submissions.len(), 1);
    assert_eq!(submissions[0].cfs_submission_id, cfs_submission_id());
    assert_eq!(submissions[0].session_proposal_id, session_proposal_id());
    assert_eq!(submissions[0].speaker_name, "Contract Attendee");
    assert_eq!(submissions[0].title, "Contract Rust Proposal");
    assert_eq!(submissions[0].label_ids, vec![event_label_id()]);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_event_categories_deserializes() -> Result<()> {
    // Setup the contract database and community fixture
    let db = contract_tests_db()?;

    // Load event categories through the Rust contract
    let categories = db.list_event_categories(community_id()).await?;

    // Check the seeded category
    assert_eq!(categories.len(), 1);
    assert_eq!(categories[0].name, "Conference");

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_event_cfs_submissions_deserializes() -> Result<()> {
    // Setup the contract database and submission filters
    let db = contract_tests_db()?;
    let filters = GroupCfsSubmissionsFilters {
        limit: Some(10),
        offset: Some(0),

        ..Default::default()
    };

    // Load event submissions through the Rust contract
    let output = db
        .list_event_cfs_submissions(group_id(), event_id(), &filters)
        .await?;

    // Check submission pagination totals and labels
    assert_eq!(output.total, 1);
    assert_eq!(output.submissions.len(), 1);
    assert_eq!(output.submissions[0].labels, vec![contract_event_label()]);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_event_cohosts_deserializes() -> Result<()> {
    // Setup the contract database
    let db = contract_tests_db()?;

    // Load the editor co-hosts through the Rust contract
    let editor = db.list_event_cohosts(subgroup_id(), cohost_matrix_event_id()).await?;

    // Check only pending and approved co-hosts are listed
    assert_eq!(editor.revision, 9);
    let group_ids = editor
        .cohosts
        .iter()
        .map(|cohost| cohost.group_id)
        .collect::<HashSet<_>>();
    assert_eq!(editor.cohosts.len(), 4);
    assert_eq!(
        group_ids,
        HashSet::from([
            cohost_approved_group_id(),
            cohost_cross_community_group_id(),
            cohost_pending_group_id(),
            cohost_reinvited_group_id(),
        ])
    );

    // Check the pending invitation fields
    let pending = editor
        .cohosts
        .iter()
        .find(|cohost| cohost.group_id == cohost_pending_group_id())
        .expect("pending co-host to be listed");
    assert_eq!(pending.community_display_name, "Contract Cross Community");
    assert_eq!(pending.community_name, "contract-cross-community");
    assert_eq!(pending.invitation_id, cohost_pending_invitation_id());
    assert_eq!(
        pending.invited_at,
        DateTime::parse_from_rfc3339("2024-02-01T10:00:00Z")?
    );
    assert_eq!(pending.logo_dark_url, None);
    assert_eq!(
        pending.logo_url,
        "https://example.com/cohost-pending-logo.png"
    );
    assert_eq!(pending.name, "Contract Pending Co-host");
    assert_eq!(pending.slug, "contract-pending-cohost");
    assert_eq!(pending.slug_pretty.as_deref(), Some("pending-cohost"));
    assert_eq!(pending.status, EventCohostStatus::Pending);

    // Check inactive groups are flagged and approved rows keep their status
    let reinvited = editor
        .cohosts
        .iter()
        .find(|cohost| cohost.group_id == cohost_reinvited_group_id())
        .expect("reinvited co-host to be listed");
    assert!(!reinvited.group_active);
    let approved = editor
        .cohosts
        .iter()
        .find(|cohost| cohost.group_id == cohost_approved_group_id())
        .expect("approved co-host to be listed");
    assert_eq!(approved.status, EventCohostStatus::Approved);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_event_kinds_deserializes() -> Result<()> {
    // Setup the contract database
    let db = contract_tests_db()?;

    // Load event kinds through the Rust contract
    let kinds = db.list_event_kinds().await?;

    // Check kind ordering and display fields
    assert_eq!(kinds.len(), 3);
    assert_eq!(kinds[0].event_kind_id, "hybrid");
    assert_eq!(kinds[0].display_name, "Hybrid");

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_group_admin_ids_returns_group_admins() -> Result<()> {
    // Setup the contract database
    let db = contract_tests_db()?;

    // Load the co-host group admins through the Rust contract
    let admin_ids = db.list_group_admin_ids(cohost_pending_group_id()).await?;

    // Check only the seeded admin is returned
    assert_eq!(admin_ids, vec![cohost_admin_id()]);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_group_audit_logs_deserializes() -> Result<()> {
    // Setup the contract database and scoped audit filters
    let db = contract_tests_db()?;
    let filters = AuditLogFilters {
        // Scope to the fixture action so refund mutation tests do not interfere
        action: Some("group_payment_recipient_updated".to_string()),
        limit: Some(10),
        offset: Some(0),

        ..Default::default()
    };

    // Load group audit logs through the Rust contract
    let output = db.list_group_audit_logs(group_id(), &filters).await?;

    // Check pagination, actor, and resource fields
    assert_eq!(output.total, 1);
    assert_eq!(output.logs.len(), 1);
    assert_eq!(output.logs[0].action, "group_payment_recipient_updated");
    assert_eq!(
        output.logs[0].actor_username.as_deref(),
        Some("contract-organizer")
    );
    assert_eq!(output.logs[0].resource_id, group_id());

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_group_check_in_events_deserializes() -> Result<()> {
    // Setup the contract database and group fixture
    let db = contract_tests_db()?;

    // Load scanner cards through the Rust JSON contract
    let events = db.list_group_check_in_events(group_id()).await?;

    // Check the narrow event card fields deserialize completely
    let event = events
        .iter()
        .find(|event| event.event_id == event_id())
        .expect("future contract event to be available for check-in");
    assert!(
        event.cohosts.is_empty(),
        "event should have no cohosts, got {:?}",
        event.cohosts
    );
    assert_eq!(event.event_id, event_id());
    assert!(!event.in_progress);
    assert_eq!(event.kind, EventKind::Hybrid);
    assert_eq!(event.name, "Future Contract Event");
    assert_eq!(
        event.starts_at,
        DateTime::parse_from_rfc3339("2099-05-20T17:00:00Z")?
    );
    assert_eq!(event.timezone.to_string(), "America/Los_Angeles");
    assert_eq!(
        event.logo_dark_url.as_deref(),
        Some("https://example.com/future-event-logo-dark.png")
    );
    assert_eq!(
        event.logo_url.as_deref(),
        Some("https://example.com/future-event-logo.png")
    );
    assert_eq!(
        event.location.as_deref(),
        Some("Contract Hall, San Francisco, California, United States")
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_group_cohosted_events_deserializes() -> Result<()> {
    // Setup the contract database and pagination filters
    let db = contract_tests_db()?;
    let filters = CohostedEventsFilters {
        limit: Some(10),
        offset: Some(0),
    };

    // Load the canceled event co-hosting through the Rust contract
    let output = db
        .list_group_cohosted_events(cohost_event_canceled_group_id(), &filters)
        .await?;

    // Check the co-hosted event row
    assert_eq!(output.total, 1);
    let event = &output.events[0];
    assert!(event.canceled);
    assert_eq!(event.event_id, cohost_canceled_event_id());
    assert_eq!(event.event_kind, EventKind::Virtual);
    assert_eq!(
        event.event_logo_dark_url.as_deref(),
        Some("https://example.com/community-logo-dark.png")
    );
    assert_eq!(
        event.event_logo_url,
        "https://example.com/community-logo.png"
    );
    assert_eq!(event.event_name, "Contract Co-host Canceled Event");
    assert_eq!(event.event_slug, "contract-cohost-canceled-event");
    assert_eq!(event.owner_community_display_name, "Contract Community");
    assert_eq!(event.owner_community_name, "contract-community");
    assert_eq!(
        event.owner_group_logo_dark_url.as_deref(),
        Some("https://example.com/community-logo-dark.png")
    );
    assert_eq!(
        event.owner_group_logo_url,
        "https://example.com/community-logo.png"
    );
    assert!(!event.published);
    assert_eq!(event.status, EventCohostStatus::EventCanceled);
    assert_eq!(event.timezone.to_string(), "UTC");
    assert_eq!(
        event.ends_at,
        Some(DateTime::parse_from_rfc3339("2099-10-02T12:00:00Z")?.with_timezone(&Utc))
    );
    assert_eq!(
        event.responded_at,
        Some(DateTime::parse_from_rfc3339("2024-02-03T10:00:00Z")?.with_timezone(&Utc))
    );
    assert_eq!(
        event.starts_at,
        Some(DateTime::parse_from_rfc3339("2099-10-02T10:00:00Z")?.with_timezone(&Utc))
    );

    // Check deleted events are not listed
    let deleted_output = db
        .list_group_cohosted_events(cohost_event_deleted_group_id(), &filters)
        .await?;
    assert_eq!(deleted_output.total, 0);
    assert!(deleted_output.events.is_empty());

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_group_events_deserializes() -> Result<()> {
    // Setup database and pagination filters
    let db = contract_tests_db()?;
    let filters = EventsListFilters {
        limit: Some(10),
        past_offset: Some(0),
        upcoming_offset: Some(0),

        ..Default::default()
    };

    // Load both dashboard event collections
    let events = db.list_group_events(group_id(), &filters).await?;

    // Check the group and community states and collection totals
    assert!(events.community_active);
    assert!(events.group_active);
    assert_eq!(events.past.total, 1);
    assert_eq!(events.upcoming.total, 4);

    // Check event capacity and occupied reservations deserialize together
    let event = events
        .upcoming
        .events
        .iter()
        .find(|event| event.event_id == event_id())
        .expect("future contract event to be listed");
    assert_eq!(event.attendee_count, Some(2));
    assert_eq!(event.capacity, Some(100));

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_group_members_deserializes() -> Result<()> {
    // Setup the contract database and member filters
    let db = contract_tests_db()?;
    let filters = GroupMembersFilters {
        limit: Some(10),
        offset: Some(0),
    };

    // Load group members through the Rust contract
    let output = db.list_group_members(group_id(), &filters).await?;

    // Check pagination and member identity fields
    assert_eq!(output.total, 1);
    assert_eq!(output.members.len(), 1);
    assert_eq!(output.members[0].username, "contract-attendee");

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_group_refunds_deserializes() -> Result<()> {
    // Setup the contract database and refund filters
    let db = contract_tests_db()?;
    let filters = RefundsFilters {
        view: RefundsView::All,
        event_id: Some(paid_event_id()),
        limit: Some(10),
        offset: Some(0),
        ts_query: Some("buyer-refund-reject.contract@example.com".to_string()),
    };

    // Load the filtered group refunds through the Rust contract
    let output = db.list_group_refunds(group_id(), &filters).await?;

    // Check event options include every seeded refund event; the durable
    // enrollment manager contracts may add the mutation event
    let event_options = output
        .events
        .iter()
        .map(|event| (event.event_id, event.name.as_str()))
        .collect::<HashSet<_>>();
    assert!(
        event_options.is_superset(&HashSet::from([
            (external_event_id(), "Contract External Event"),
            (paid_event_id(), "Contract Paid Event"),
        ])),
        "unexpected refund event options: {event_options:?}"
    );
    assert_eq!(output.refunds.len(), 1);
    assert_eq!(output.total, 2);

    // Check the application-fee recovery JSON contract
    assert_eq!(output.financial_recoveries.len(), 1);
    let recovery = &output.financial_recoveries[0];
    assert_eq!(recovery.amount_minor, 25);
    assert_eq!(recovery.attempt_count, 10);
    assert_eq!(recovery.currency_code, "USD");
    assert_eq!(recovery.email, "buyer-refund-reject.contract@example.com");
    assert_eq!(recovery.event_name, "Contract Paid Event");
    assert_eq!(recovery.failure_message, "Contract application-fee failure");
    assert_eq!(
        recovery.kind,
        FinancialRecoveryKind::EventPurchaseApplicationFeeAdjustment
    );
    assert_eq!(recovery.operation, "Application-fee refund");
    assert_eq!(
        recovery.payment_job_id,
        financial_recovery_adjustment_job_id()
    );
    assert_eq!(recovery.username, "contract-buyer-refund-reject");
    assert_eq!(
        recovery.name.as_deref(),
        Some("Contract Buyer Refund Reject")
    );

    // Check required refund row fields
    let refund = &output.refunds[0];
    assert_eq!(refund.amount_minor, 2500);
    assert!(refund.created_at <= refund.updated_at);
    assert_eq!(refund.currency_code, "USD");
    assert_eq!(refund.email, "buyer-refund-reject.contract@example.com");
    assert_eq!(refund.event_id, paid_event_id());
    assert_eq!(refund.event_name, "Contract Paid Event");
    assert_eq!(refund.event_purchase_id, refund_reject_purchase_id());
    assert_eq!(refund.status, GroupRefundStatus::NeedsReview);
    assert_eq!(refund.ticket_title, "Contract Paid Ticket");
    assert_eq!(refund.user_id, refund_reject_buyer_id());
    assert_eq!(refund.username, "contract-buyer-refund-reject");

    // Check optional workflow and profile fields
    assert_eq!(refund.attempt_count, None);
    assert_eq!(refund.failure_message, None);
    assert_eq!(refund.kind.as_deref(), Some("refund-request-approval"));
    assert_eq!(refund.name.as_deref(), Some("Contract Buyer Refund Reject"));
    assert_eq!(refund.payment_job_id, None);
    assert_eq!(refund.photo_url, None);
    assert_eq!(refund.provider_refund_id, None);
    assert_eq!(
        refund.requested_reason.as_deref(),
        Some("Cannot attend anymore")
    );
    assert_eq!(refund.review_note, None);

    // Load and check the credit-note recovery JSON contract independently
    let credit_note_filters = RefundsFilters {
        view: RefundsView::Attention,
        event_id: Some(paid_event_id()),
        limit: Some(10),
        offset: Some(0),
        ts_query: Some("buyer-refund-approve.contract@example.com".to_string()),
    };
    let credit_note_output = db.list_group_refunds(group_id(), &credit_note_filters).await?;
    assert_eq!(credit_note_output.financial_recoveries.len(), 1);
    let recovery = &credit_note_output.financial_recoveries[0];
    assert_eq!(recovery.amount_minor, 2500);
    assert_eq!(recovery.attempt_count, 10);
    assert_eq!(recovery.currency_code, "USD");
    assert_eq!(recovery.email, "buyer-refund-approve.contract@example.com");
    assert_eq!(recovery.event_name, "Contract Paid Event");
    assert_eq!(recovery.failure_message, "Contract credit-note failure");
    assert_eq!(
        recovery.kind,
        FinancialRecoveryKind::EventPurchaseCreditNote
    );
    assert_eq!(recovery.operation, "Credit note");
    assert_eq!(
        recovery.payment_job_id,
        financial_recovery_credit_note_job_id()
    );
    assert_eq!(recovery.username, "contract-buyer-refund-approve");
    assert_eq!(
        recovery.name.as_deref(),
        Some("Contract Buyer Refund Approve")
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_group_roles_deserializes() -> Result<()> {
    // Setup the contract database
    let db = contract_tests_db()?;

    // Load group roles through the Rust contract
    let roles = db.list_group_roles().await?;

    // Check role ordering and display fields
    assert_eq!(roles.len(), 4);
    assert_eq!(roles[0].group_role_id, "admin");
    assert_eq!(roles[0].display_name, "Admin");
    assert_eq!(roles[1].group_role_id, "check-in-manager");
    assert_eq!(roles[1].display_name, "Check-In Manager");

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_group_sponsors_deserializes() -> Result<()> {
    // Setup the contract database and sponsor filters
    let db = contract_tests_db()?;
    let filters = GroupSponsorsFilters {
        limit: Some(10),
        offset: Some(0),
    };

    // Load group sponsors through the Rust contract
    let output = db.list_group_sponsors(group_id(), &filters, false).await?;

    // Check pagination and sponsor fields
    assert_eq!(output.total, 1);
    assert_eq!(output.sponsors.len(), 1);
    assert_eq!(output.sponsors[0].group_sponsor_id, group_sponsor_id());
    assert_eq!(
        output.sponsors[0].website_url.as_deref(),
        Some("https://example.com/sponsor")
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_group_team_members_deserializes() -> Result<()> {
    // Setup the contract database and team filters
    let db = contract_tests_db()?;
    let filters = GroupTeamFilters {
        limit: Some(10),
        offset: Some(0),
    };

    // Load group team members through the Rust contract
    let output = db.list_group_team_members(group_id(), &filters).await?;

    // Check accepted totals and member role fields
    assert_eq!(output.total, 1);
    assert_eq!(output.total_accepted, 1);
    assert_eq!(output.total_admins_accepted, 1);
    assert_eq!(output.members[0].role, Some(GroupRole::Admin));
    assert_eq!(output.members[0].user_id, organizer_id());

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_session_kinds_deserializes() -> Result<()> {
    // Setup the contract database
    let db = contract_tests_db()?;

    // Load session kinds through the Rust contract
    let kinds = db.list_session_kinds().await?;

    // Check kind ordering and display fields
    assert_eq!(kinds.len(), 3);
    assert_eq!(kinds[0].session_kind_id, "hybrid");
    assert_eq!(kinds[0].display_name, "Hybrid");

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_list_user_groups_deserializes() -> Result<()> {
    // Setup the contract database and user fixture
    let db = contract_tests_db()?;

    // Load the user's organized groups through the Rust contract
    let output = db.list_user_groups(&organizer_id()).await?;

    // Check the community, its state and all seeded groups
    assert_eq!(output.len(), 1);
    assert_eq!(output[0].community.community_id, community_id());
    assert!(output[0].community_active);
    assert_eq!(output[0].groups.len(), 3);
    assert!(
        output[0]
            .groups
            .iter()
            .all(|group| group.community_name == "contract-community")
    );
    assert_eq!(
        output[0]
            .groups
            .iter()
            .map(|group| group.group_id)
            .collect::<HashSet<_>>(),
        HashSet::from([claim_group_id(), group_id(), subgroup_id()])
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_lock_event_cohost_groups_locks_in_group_id_order() -> Result<()> {
    // Setup blocker, helper, and probe connections
    let pool = contract_tests_pool()?;
    let blocker_client = pool.get().await?;
    let probe_client = pool.get().await?;
    let lock_uow = contract_unit_of_work().await?;
    let blocker_backend_pid = backend_pid(&blocker_client).await?;
    let lock_backend_pid = uow_backend_pid(&lock_uow).await?;
    let high_group_id = cohost_lock_order_high_group_id();
    let low_group_id = cohost_lock_order_low_group_id();

    // Hold the higher group so the helper stops after its first lock
    blocker_client.batch_execute("begin").await?;
    blocker_client
        .query_one(
            r#"select group_id from "group" where group_id = $1::uuid for update"#,
            &[&high_group_id],
        )
        .await?;

    // Lock both groups with the higher group as the inviting owner
    let lock_task = tokio::spawn(async move {
        lock_uow
            .lock_event_cohost_groups(high_group_id, &[low_group_id])
            .await?;
        Box::new(lock_uow).rollback().await
    });
    wait_for_backend_blocker(&probe_client, blocker_backend_pid, lock_backend_pid).await?;

    // Probe whether the helper already holds the lower group
    let probe_code = probe_lock(
        &probe_client,
        r#"select group_id from "group" where group_id = $1::uuid for update"#,
        &[&low_group_id],
    )
    .await?;

    // Release the blocker so the helper can finish
    blocker_client.batch_execute("rollback").await?;
    lock_task.await??;

    // Check the lower group is locked first, so crossed invitations cannot deadlock
    assert_eq!(
        probe_code,
        Some(SqlState::LOCK_NOT_AVAILABLE),
        "the lower group should already be locked"
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_lock_group_events_serializes_update() -> Result<()> {
    // Setup independent event-lock and update connections
    let db = contract_tests_db()?;
    let racing_pool = contract_tests_pool()?;
    let racing_client = racing_pool.get().await?;
    let event_id = group_lock_first_event_id();
    let event_payload =
        Json(contract_event_input("Contract Group Lock Event One Updated", 3).to_db_payload()?);
    racing_client.batch_execute("set lock_timeout = '250ms'").await?;

    // Lock the group and event through the Rust database contract
    let uow = db.begin().await?;
    uow.lock_group_events(claim_group_id(), &[event_id]).await?;

    // Check a competing event update cannot pass the helper's locks
    let lock_err = racing_client
        .query_one(
            "select update_event($1::uuid, $2::uuid, $3::uuid, $4::jsonb)",
            &[
                &organizer_id(),
                &claim_group_id(),
                &event_id,
                &event_payload,
            ],
        )
        .await
        .expect_err("event update should wait for the group event locks");
    assert_eq!(lock_err.code(), Some(&SqlState::LOCK_NOT_AVAILABLE));

    // Release the helper locks before retrying the update
    uow.commit().await?;

    // Check the serialized update succeeds after the locks are released, then
    // roll it back so the fixture event keeps its seeded state
    racing_client.batch_execute("begin").await?;
    let updated = racing_client
        .query_one(
            "select update_event($1::uuid, $2::uuid, $3::uuid, $4::jsonb)",
            &[
                &organizer_id(),
                &claim_group_id(),
                &event_id,
                &event_payload,
            ],
        )
        .await?;
    racing_client.batch_execute("rollback").await?;
    assert!(!updated.get::<_, bool>(0));

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_publish_event_reads_group_payment_state_after_group_lock() -> Result<()> {
    // Setup blocker, publisher, and probe connections
    let pool = contract_tests_pool()?;
    let blocker_client = pool.get().await?;
    let probe_client = pool.get().await?;
    let publish_uow = contract_unit_of_work().await?;
    let blocker_backend_pid = backend_pid(&blocker_client).await?;
    let publish_backend_pid = uow_backend_pid(&publish_uow).await?;

    // Clear the seller name while holding the group row lock
    blocker_client.batch_execute("begin").await?;
    blocker_client
        .execute(
            r#"update "group" set external_payments_seller_display_name = null where group_id = $1::uuid"#,
            &[&payment_lock_group_id()],
        )
        .await?;

    // Start publishing while the seller name change is still uncommitted
    let publication = tokio::spawn(async move {
        publish_uow
            .publish_event(
                payment_lock_admin_id(),
                payment_lock_group_id(),
                payment_lock_event_id(),
                None,
                None,
            )
            .await
    });
    wait_for_backend_blocker(&probe_client, blocker_backend_pid, publish_backend_pid).await?;

    // Commit the change so the waiting publication observes it
    blocker_client.batch_execute("commit").await?;
    let err = publication
        .await?
        .expect_err("the committed missing seller name should block publication");

    // Check the readiness helpers read the group state after the group lock
    assert_ocg01(
        &err,
        "external payments require the legal name of the organization collecting payments",
    );
    let published = probe_client
        .query_one(
            "select published from event where event_id = $1::uuid",
            &[&payment_lock_event_id()],
        )
        .await?
        .get::<_, bool>(0);
    assert!(!published);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_publish_event_rechecks_cohosts_after_concurrent_invitation() -> Result<()> {
    // Setup owner editor, publisher, and probe connections
    let editor_uow = contract_unit_of_work().await?;
    let publish_uow = contract_unit_of_work().await?;
    let probe_client = contract_tests_pool()?.get().await?;
    let editor_backend_pid = uow_backend_pid(&editor_uow).await?;
    let publish_backend_pid = uow_backend_pid(&publish_uow).await?;

    // Invite a co-host while retaining the event lock
    let sync = editor_uow
        .sync_event_cohosts(
            organizer_id(),
            subgroup_id(),
            cohost_publish_race_event_id(),
            &[group_id()],
            0,
        )
        .await?;
    assert_eq!(sync.added.len(), 1);

    // Start publishing while the invitation is still uncommitted
    let publication = tokio::spawn(async move {
        publish_uow
            .publish_event(
                organizer_id(),
                subgroup_id(),
                cohost_publish_race_event_id(),
                None,
                None,
            )
            .await
    });
    wait_for_backend_blocker(&probe_client, editor_backend_pid, publish_backend_pid).await?;

    // Commit the invitation so the waiting publication observes it
    Box::new(editor_uow).commit().await?;
    let err = publication
        .await?
        .expect_err("the committed pending co-host should block publication");

    // Check the publish gate rechecked the co-hosts under the event lock
    assert_ocg01(
        &err,
        "co-hosts must respond before the event can be published",
    );
    let published = probe_client
        .query_one(
            "select published from event where event_id = $1::uuid",
            &[&cohost_publish_race_event_id()],
        )
        .await?
        .get::<_, bool>(0);
    assert!(!published);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_reject_event_cohost_deserializes() -> Result<()> {
    // Setup a rolled-back unit of work for the rejection
    let uow = contract_unit_of_work().await?;

    // Reject the pending invitation through the Rust contract
    let response = uow
        .reject_event_cohost(
            cohost_admin_id(),
            cohost_pending_group_id(),
            cohost_pending_invitation_id(),
        )
        .await?;

    // Check the response identifies the owner of the co-hosted event
    assert_eq!(response.event_id, cohost_matrix_event_id());
    assert_eq!(response.owner_group_id, subgroup_id());

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_search_event_attendees_deserializes() -> Result<()> {
    // Setup the contract database and attendee filters
    let db = contract_tests_db()?;
    let filters = AttendeesFilters {
        limit: Some(10),
        offset: Some(0),

        ..Default::default()
    };

    // Search event attendees through the Rust contract
    let output = db.search_event_attendees(group_id(), event_id(), &filters).await?;

    // Check attendee totals and registered user fields
    assert_eq!(output.all_attendees_email_recipient_total, 1);
    assert_eq!(output.total, 2);
    assert_eq!(output.attendees.len(), 2);
    assert_eq!(output.attendees[0].user.user_id, attendee_id());
    assert_eq!(output.attendees[0].user.username, "contract-attendee");
    assert_eq!(
        output.attendees[0].user.bio.as_deref(),
        Some("Attends contract test events")
    );
    assert_eq!(
        output.attendees[0].user.github_url.as_deref(),
        Some("https://github.com/contract-attendee")
    );
    assert_eq!(
        output.attendees[0]
            .user
            .provider
            .as_ref()
            .and_then(|provider| provider.github.as_ref())
            .map(|github| github.username.as_str()),
        Some("contract-attendee")
    );
    assert!(output.attendees[0].can_receive_attendee_email);
    assert!(output.attendees[0].checked_in);
    assert!(output.attendees[0].registration_answers.is_some());

    // Check the pending pre-registered attendee offer fields
    assert_eq!(
        output.attendees[1].admission_offer_id,
        Some(invitation_offer_id())
    );
    assert_eq!(
        output.attendees[1].admission_offer_source,
        Some(EventAdmissionOfferSource::OrganizerInvitation)
    );
    assert_eq!(
        output.attendees[1].admission_offer_status,
        Some(EventAdmissionOfferStatus::Pending)
    );
    assert_eq!(output.attendees[1].amount_minor, None);
    assert_eq!(output.attendees[1].currency_code, None);
    assert_eq!(
        output.attendees[1].email,
        "pre-registered.contract@example.com"
    );
    assert_eq!(
        output.attendees[1].event_ticket_type_id,
        Some(invitation_ticket_type_id())
    );
    assert!(output.attendees[1].manually_invited);
    assert_eq!(
        output.attendees[1].offer_expires_at,
        Some(DateTime::parse_from_rfc3339("2099-05-20T18:30:00Z")?.with_timezone(&Utc),)
    );
    assert_eq!(
        output.attendees[1].enrollment_status,
        AttendeeEnrollmentStatus::InvitationPending
    );
    assert_eq!(
        output.attendees[1].ticket_title.as_deref(),
        Some("General Admission")
    );
    assert_eq!(output.attendees[1].user.user_id, pre_registered_id());

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_search_event_attendees_external_payment_deserializes() -> Result<()> {
    // Setup the contract database and unfiltered external-event search
    let db = contract_tests_db()?;
    let filters = AttendeesFilters {
        limit: Some(10),
        offset: Some(0),
        status: Some(AttendeeEnrollmentStatusFilter::All),

        ..Default::default()
    };

    // Search external-payment attendees through the Rust contract
    let output = db
        .search_event_attendees(group_id(), external_event_id(), &filters)
        .await?;

    // Check pending and completed external purchase encodings
    assert_eq!(output.total, 4);
    let pending = output
        .attendees
        .iter()
        .find(|attendee| attendee.user.user_id == external_pending_user_id())
        .expect("pending external attendee to be returned");
    assert_eq!(pending.amount_minor, Some(5000));
    assert_eq!(
        pending.charge_model,
        Some(EventPurchaseChargeModel::External)
    );
    assert_eq!(pending.currency_code.as_deref(), Some("USD"));
    assert_eq!(
        pending.enrollment_status,
        AttendeeEnrollmentStatus::PaymentPending
    );
    assert_eq!(
        pending.event_purchase_id,
        Some(external_pending_purchase_id())
    );
    assert_eq!(
        pending.external_payment_deadline,
        Some(DateTime::parse_from_rfc3339("2099-08-30T10:00:00Z")?.with_timezone(&Utc))
    );
    assert!(pending.external_payment_details.is_none());
    assert!(pending.external_payment_marked_by.is_none());
    assert_eq!(
        pending.external_payment_reference,
        Some(external_pending_purchase_id())
    );
    assert!(!pending.externally_paid);
    assert_eq!(pending.ticket_title.as_deref(), Some("External Admission"));

    let completed = output
        .attendees
        .iter()
        .find(|attendee| attendee.user.user_id == external_completed_user_id())
        .expect("completed external attendee to be returned");
    assert_eq!(
        completed.charge_model,
        Some(EventPurchaseChargeModel::External)
    );
    assert_eq!(
        completed.completed_at,
        Some(DateTime::parse_from_rfc3339("2024-03-02T10:00:00Z")?.with_timezone(&Utc))
    );
    assert_eq!(
        completed.enrollment_status,
        AttendeeEnrollmentStatus::Confirmed
    );
    assert_eq!(
        completed.event_purchase_id,
        Some(external_completed_purchase_id())
    );
    assert_eq!(
        completed.external_payment_details.as_deref(),
        Some("Bank transfer received")
    );
    assert_eq!(
        completed.external_payment_marked_by.as_deref(),
        Some("contract-organizer")
    );
    assert_eq!(
        completed.external_payment_reference,
        Some(external_completed_purchase_id())
    );
    assert!(completed.externally_paid);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_search_event_attendees_terminal_offer_statuses_deserialize() -> Result<()> {
    // Setup the contract database and unfiltered status event search
    let db = contract_tests_db()?;
    let filters = AttendeesFilters {
        limit: Some(10),
        offset: Some(0),
        status: Some(AttendeeEnrollmentStatusFilter::All),

        ..Default::default()
    };

    // Search terminal organizer offers through the Rust contract
    let output = db
        .search_event_attendees(subgroup_id(), status_event_id(), &filters)
        .await?;

    // Check canceled, declined, and expired offer encodings
    assert_eq!(output.total, 3);
    for (user_id, enrollment_status, offer_status) in [
        (
            status_canceled_user_id(),
            AttendeeEnrollmentStatus::InvitationCanceled,
            EventAdmissionOfferStatus::Canceled,
        ),
        (
            status_declined_user_id(),
            AttendeeEnrollmentStatus::InvitationDeclined,
            EventAdmissionOfferStatus::Declined,
        ),
        (
            status_expired_user_id(),
            AttendeeEnrollmentStatus::InvitationExpired,
            EventAdmissionOfferStatus::Expired,
        ),
    ] {
        let attendee = output
            .attendees
            .iter()
            .find(|attendee| attendee.user.user_id == user_id)
            .expect("terminal offer attendee to be returned");
        assert_eq!(attendee.enrollment_status, enrollment_status);
        assert_eq!(attendee.admission_offer_status, Some(offer_status));
    }

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_search_event_invitation_requests_deserializes() -> Result<()> {
    // Setup the contract database and invitation request filters
    let db = contract_tests_db()?;
    let filters = InvitationRequestsFilters {
        status: InvitationRequestsStatusFilter::All,

        limit: Some(10),
        offset: Some(0),

        ..Default::default()
    };

    // Search invitation requests through the Rust contract
    let output = db
        .search_event_invitation_requests(group_id(), event_id(), &filters)
        .await?;

    // Check request status and user profile fields
    assert_eq!(output.total, 1);
    assert_eq!(output.invitation_requests.len(), 1);
    assert_eq!(
        output.invitation_requests[0].invitation_request_status,
        EventInvitationRequestStatus::Pending
    );
    assert_eq!(output.invitation_requests[0].user.user_id, waitlist_id());
    assert_eq!(
        output.invitation_requests[0].user.username,
        "contract-waitlist"
    );
    assert_eq!(
        output.invitation_requests[0].user.bio.as_deref(),
        Some("Waits for contract test events")
    );
    assert_eq!(output.invitation_requests[0].admission_offer_id, None);
    assert_eq!(output.invitation_requests[0].admission_offer_status, None);
    assert_eq!(output.invitation_requests[0].offer_expires_at, None);
    assert_eq!(
        output.invitation_requests[0].offered_event_ticket_type_id,
        None
    );
    assert_eq!(output.invitation_requests[0].offered_ticket_title, None);
    assert!(output.invitation_requests[0].registration_answers.is_some());
    assert_eq!(
        output.invitation_requests[0].requested_event_ticket_type_id,
        Some(invitation_ticket_type_id())
    );
    assert_eq!(
        output.invitation_requests[0].requested_ticket_title.as_deref(),
        Some("General Admission")
    );
    assert_eq!(output.invitation_requests[0].reviewed_at, None);

    // Check the single-select registration answers payload
    let answers = output.invitation_requests[0]
        .registration_answers
        .as_ref()
        .expect("contract invitation request should include registration answers");
    assert_eq!(answers.answers.len(), 1);
    assert_eq!(answers.answers[0].question_id, registration_question_id());
    match &answers.answers[0].value {
        QuestionnaireAnswerValue::One(value) => {
            assert_eq!(*value, registration_question_option_id().to_string());
        }
        QuestionnaireAnswerValue::Many(_) => panic!("expected single-select answer"),
    }

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_search_event_waitlist_deserializes() -> Result<()> {
    // Setup the contract database and waitlist filters
    let db = contract_tests_db()?;
    let filters = WaitlistFilters {
        limit: Some(10),
        offset: Some(0),

        ..Default::default()
    };

    // Search the event waitlist through the Rust contract
    let output = db.search_event_waitlist(group_id(), event_id(), &filters).await?;

    // Check waitlist totals, profile, and position fields
    assert_eq!(output.total, 1);
    assert_eq!(output.waitlist.len(), 1);
    assert_eq!(output.waitlist[0].user.user_id, waitlist_id());
    assert_eq!(output.waitlist[0].user.username, "contract-waitlist");
    assert_eq!(
        output.waitlist[0].user.website_url.as_deref(),
        Some("https://example.com/waitlist")
    );
    assert_eq!(output.waitlist[0].admission_offer_id, None);
    assert_eq!(output.waitlist[0].admission_offer_status, None);
    assert_eq!(
        output.waitlist[0].event_ticket_type_id,
        invitation_ticket_type_id()
    );
    assert_eq!(output.waitlist[0].offer_expires_at, None);
    assert_eq!(output.waitlist[0].ticket_title, "General Admission");
    assert_eq!(output.waitlist[0].waitlist_position, Some(1));

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_sync_event_cohosts_deserializes() -> Result<()> {
    // Setup a rolled-back unit of work with the co-host community active
    let uow = contract_unit_of_work().await?;
    uow.execute(
        "update community set active = true where community_id = $1::uuid",
        &[&cohost_community_id()],
    )
    .await?;

    // Keep the approved co-host, re-invite the canceled one, drop the rest
    let sync = uow
        .sync_event_cohosts(
            organizer_id(),
            subgroup_id(),
            cohost_matrix_event_id(),
            &[cohost_approved_group_id(), cohost_canceled_group_id()],
            9,
        )
        .await?;

    // Check the added and removed references deserialize with their event
    assert_eq!(sync.revision, 10);
    assert_eq!(sync.added.len(), 1);
    assert_eq!(sync.added[0].cohost_group_id, cohost_canceled_group_id());
    assert_eq!(sync.added[0].event_id, cohost_matrix_event_id());
    let removed_group_ids = sync
        .removed
        .iter()
        .map(|reference| reference.cohost_group_id)
        .collect::<HashSet<_>>();
    assert_eq!(sync.removed.len(), 3);
    assert_eq!(
        removed_group_ids,
        HashSet::from([
            cohost_cross_community_group_id(),
            cohost_pending_group_id(),
            cohost_reinvited_group_id(),
        ])
    );
    assert!(
        sync.removed
            .iter()
            .all(|reference| reference.event_id == cohost_matrix_event_id())
    );

    // Check the removed invitation can no longer be approved
    uow.execute("savepoint removed_invitation", &[]).await?;
    let err = uow
        .approve_event_cohost(
            cohost_admin_id(),
            cohost_pending_group_id(),
            cohost_pending_invitation_id(),
        )
        .await
        .expect_err("removed invitation should not be approved");
    assert_ocg01(&err, "co-hosting invitation is no longer pending");
    uow.execute("rollback to savepoint removed_invitation", &[]).await?;

    // Check a second editor on the old revision is rejected
    let err = uow
        .sync_event_cohosts(
            organizer_id(),
            subgroup_id(),
            cohost_matrix_event_id(),
            &[cohost_approved_group_id()],
            9,
        )
        .await
        .expect_err("stale co-hosts revision should be rejected");
    assert_ocg01(
        &err,
        "co-hosts changed since this page was loaded; reload to continue",
    );

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_update_event_deserializes() -> Result<()> {
    // Setup a rolled-back unit of work and the mutation event update
    let uow = contract_unit_of_work().await?;
    let event = contract_event_input("Contract Mutation Event", 1);

    // Serialize the event update for the database contract
    let payload = event.to_db_payload()?;

    // Update the event through the Rust contract
    let requires_paid_notification = uow
        .update_event(
            organizer_id(),
            group_id(),
            mutation_event_id(),
            &payload,
            &HashMap::new(),
            Some(PaymentProvider::Stripe),
        )
        .await?;

    // Check the free test event remained outside the notifiable paid state
    assert!(!requires_paid_notification);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_update_event_syncs_submitted_organizers() -> Result<()> {
    // Setup a rolled-back unit of work and the mutation event update
    let uow = contract_unit_of_work().await?;
    let base_event = contract_event_input("Contract Mutation Event", 1);

    // Submit the organizers with their marker
    let event = EventInput {
        organizers: Some(vec![organizer_id()]),
        organizers_present: Some(true),
        ..base_event.clone()
    };
    update_mutation_event(&uow, &event).await?;
    let event_full = uow
        .get_event_full(community_id(), group_id(), mutation_event_id())
        .await?;
    assert_eq!(organizer_user_ids(&event_full), vec![organizer_id()]);

    // Omit the organizers section and check the stored list is kept
    update_mutation_event(&uow, &base_event).await?;
    let event_full = uow
        .get_event_full(community_id(), group_id(), mutation_event_id())
        .await?;
    assert_eq!(organizer_user_ids(&event_full), vec![organizer_id()]);

    // Submit the marker without users and check the list is cleared
    let event = EventInput {
        organizers_present: Some(true),
        ..base_event.clone()
    };
    update_mutation_event(&uow, &event).await?;
    let event_full = uow
        .get_event_full(community_id(), group_id(), mutation_event_id())
        .await?;
    assert!(event_full.organizers.is_empty());

    // Submit organizers without their marker and check they replace the list
    let event = EventInput {
        organizers: Some(vec![organizer_id()]),
        ..base_event
    };
    update_mutation_event(&uow, &event).await?;
    let event_full = uow
        .get_event_full(community_id(), group_id(), mutation_event_id())
        .await?;
    assert_eq!(organizer_user_ids(&event_full), vec![organizer_id()]);

    // Roll back the organizer changes
    Box::new(uow).rollback().await?;

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_update_event_reads_session_after_session_lock() -> Result<()> {
    // Setup blocker, updater, and probe connections
    let pool = contract_tests_pool()?;
    let blocker_client = pool.get().await?;
    let probe_client = pool.get().await?;
    let updater_client = pool.get().await?;
    let blocker_backend_pid = backend_pid(&blocker_client).await?;
    let updater_backend_pid = backend_pid(&updater_client).await?;

    // Setup an update that keeps the session and omits its recording flag
    let mut event_payload =
        contract_event_input("Contract Group Lock Event Two Updated", 4).to_db_payload()?;
    event_payload["sessions"] = serde_json::json!([{
        "ends_at": "2099-08-04T10:45:00",
        "kind": "virtual",
        "name": "Contract Session Lock Session",
        "session_id": session_lock_session_id(),
        "starts_at": "2099-08-04T10:15:00",
    }]);
    let event_payload = Json(event_payload);

    // Publish the session recording while holding the session row lock
    blocker_client.batch_execute("begin").await?;
    blocker_client
        .execute(
            "update session set meeting_recording_published = true where session_id = $1::uuid",
            &[&session_lock_session_id()],
        )
        .await?;

    // Start updating the event while the recording change is still uncommitted,
    // rolling the update back so the fixture event keeps its seeded state
    updater_client.batch_execute("begin").await?;
    let update = tokio::spawn(async move {
        let updated = updater_client
            .query_one(
                "select update_event($1::uuid, $2::uuid, $3::uuid, $4::jsonb)",
                &[
                    &organizer_id(),
                    &claim_group_id(),
                    &group_lock_second_event_id(),
                    &event_payload,
                ],
            )
            .await;
        let recording_published = updater_client
            .query_one(
                "select meeting_recording_published from session where session_id = $1::uuid",
                &[&session_lock_session_id()],
            )
            .await;
        updater_client.batch_execute("rollback").await?;
        updated?;
        anyhow::Ok(recording_published?.get::<_, bool>(0))
    });
    let blocked =
        wait_for_backend_blocker(&probe_client, blocker_backend_pid, updater_backend_pid).await;

    // Commit the change so the waiting update observes it
    blocker_client.batch_execute("commit").await?;
    let recording_published = update.await?;

    // Restore the shared session fixture before any check can fail
    probe_client
        .execute(
            "update session set meeting_recording_published = false where session_id = $1::uuid",
            &[&session_lock_session_id()],
        )
        .await?;

    // Check the update kept the recording flag it read after the session lock
    blocked?;
    assert!(recording_published?);

    Ok(())
}

#[tokio::test]
#[ignore = "requires the contract test database"]
async fn db_contracts_update_event_serializes_same_group_mutations() -> Result<()> {
    // Setup two event updates targeting different events in the same group
    let db = contract_tests_db()?;
    let racing_pool = contract_tests_pool()?;
    let racing_client = racing_pool.get().await?;
    let first_event_id = group_lock_first_event_id();
    let first_payload =
        contract_event_input("Contract Group Lock Event One Updated", 3).to_db_payload()?;
    let second_event_id = group_lock_second_event_id();
    let second_payload =
        Json(contract_event_input("Contract Group Lock Event Two Updated", 4).to_db_payload()?);
    racing_client.batch_execute("set lock_timeout = '250ms'").await?;

    // Update the first event while retaining the owning group lock
    let uow = db.begin().await?;
    let requires_paid_notification = uow
        .update_event(
            organizer_id(),
            claim_group_id(),
            first_event_id,
            &first_payload,
            &HashMap::new(),
            None,
        )
        .await?;
    assert!(!requires_paid_notification);

    // Check the second event update cannot pass the shared group lock
    let lock_err = racing_client
        .query_one(
            "select update_event($1::uuid, $2::uuid, $3::uuid, $4::jsonb)",
            &[
                &organizer_id(),
                &claim_group_id(),
                &second_event_id,
                &second_payload,
            ],
        )
        .await
        .expect_err("same-group event update should wait for the group lock");
    assert_eq!(lock_err.code(), Some(&SqlState::LOCK_NOT_AVAILABLE));

    // Roll back the first update to release the group lock
    uow.rollback().await?;

    // Check the second update succeeds once the group lock is released, then
    // roll it back so the fixture event keeps its seeded state
    racing_client.batch_execute("begin").await?;
    let updated = racing_client
        .query_one(
            "select update_event($1::uuid, $2::uuid, $3::uuid, $4::jsonb)",
            &[
                &organizer_id(),
                &claim_group_id(),
                &second_event_id,
                &second_payload,
            ],
        )
        .await?;
    racing_client.batch_execute("rollback").await?;
    assert!(!updated.get::<_, bool>(0));

    Ok(())
}

// Helpers.

/// Builds the dashboard editor input that echoes a stored paid event: dated
/// windows as `DateTime<Utc>`, discount codes in reversed order without their
/// live inventory count, and the seeded venue and tax context.
fn dated_editor_event_input(event: &EventFull) -> EventInput {
    let mut discount_codes: Vec<DiscountCodeInput> = event
        .discount_codes
        .iter()
        .flatten()
        .map(|discount_code| DiscountCodeInput {
            active: discount_code.active,
            code: discount_code.code.clone(),
            kind: discount_code.kind,
            title: discount_code.title.clone(),

            available: None,
            available_override_active: Some(discount_code.available_override_active),
            available_cleared: None,
            amount_minor: discount_code.amount_minor,
            ends_at: discount_code.ends_at,
            event_discount_code_id: Some(discount_code.event_discount_code_id),
            percentage: discount_code.percentage,
            starts_at: discount_code.starts_at,
            total_available: discount_code.total_available,
        })
        .collect();
    discount_codes.reverse();

    let ticket_types = event
        .ticket_types
        .iter()
        .flatten()
        .map(|ticket_type| TicketTypeInput {
            active: ticket_type.active,
            availability: ticket_type.availability,
            order: ticket_type.order,
            price_windows: ticket_type
                .price_windows
                .iter()
                .map(|price_window| TicketPriceWindowInput {
                    amount_minor: price_window.amount_minor,

                    ends_at: price_window.ends_at,
                    event_ticket_price_window_id: Some(price_window.event_ticket_price_window_id),
                    starts_at: price_window.starts_at,
                })
                .collect(),
            title: ticket_type.title.clone(),

            description: ticket_type.description.clone(),
            event_ticket_type_id: Some(ticket_type.event_ticket_type_id),
            seats_total: ticket_type.seats_total,
        })
        .collect();

    EventInput {
        category_id: event_category_id(),
        description: "Unrelated description edit".to_string(),
        kind_id: "in-person".to_string(),
        name: event.name.clone(),
        timezone: event.timezone.to_string(),

        discount_codes: Some(discount_codes),
        discount_codes_present: Some(true),
        payment_currency_code: event.payment_currency_code.clone(),
        ticket_types: Some(ticket_types),
        ticket_types_present: Some(true),
        venue_address: event.venue_address.clone(),
        venue_city: event.venue_city.clone(),
        venue_country_code: event.venue_country_code.clone(),
        venue_country_name: event.venue_country_name.clone(),
        venue_name: event.venue_name.clone(),
        venue_state_code: event.venue_state_code.clone(),
        venue_state_name: event.venue_state_name.clone(),
        venue_zip_code: event.venue_zip_code.clone(),
        ..EventInput::default()
    }
}

/// Returns the organizer user IDs of an event in their stored order.
fn organizer_user_ids(event: &EventFull) -> Vec<Uuid> {
    event.organizers.iter().map(|user| user.user_id).collect()
}

/// Updates the mutation event with the given input inside the unit of work.
async fn update_mutation_event(uow: &PgUnitOfWork, event: &EventInput) -> Result<()> {
    uow.update_event(
        organizer_id(),
        group_id(),
        mutation_event_id(),
        &event.to_db_payload()?,
        &HashMap::new(),
        None,
    )
    .await?;

    Ok(())
}

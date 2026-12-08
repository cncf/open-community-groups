import { queryE2eDatabase, sqlUuid } from "../database.js";
import { TEST_EVENT_IDS, TEST_TICKETING_EVENTS, TEST_USER_IDS, TEST_WAITLIST_INVITE_EVENT } from "../seed.js";

// Seeded ticket tier of the paid offers lab that member1's waitlist offer is for.
const PAID_OFFERS_TICKET_TYPE_ID = "56555555-5555-5555-5555-555555555916";

/**
 * Removes a user's waitlist entry from an event, for entries a test queued.
 * @param {{ eventId: string, userId: string }} options - Waitlist entry identifiers.
 * @returns {void}
 */
export const cleanupWaitlistEntry = ({ eventId, userId }) => {
  queryE2eDatabase(`
    delete from event_waitlist
    where event_id = ${sqlUuid(eventId)}
    and user_id = ${sqlUuid(userId)};
  `);
};

/**
 * Restores member1's pending waitlist offer on the seeded paid offers lab after a test declined
 * it. Declined offers cannot become pending again, so the declined row is replaced by a new
 * pending one, unless member1 already holds a pending or checkout pending offer.
 * @returns {void}
 */
export const resetPaidOfferWaitlistOffer = () => {
  const eventId = sqlUuid(TEST_TICKETING_EVENTS.paidOffers.id);
  const userId = sqlUuid(TEST_USER_IDS.member1);

  queryE2eDatabase(`
    delete from admission_offer
    where event_id = ${eventId}
    and user_id = ${userId}
    and source = 'waitlist'
    and status = 'declined';

    insert into admission_offer (event_id, event_ticket_type_id, expires_at, source, status, user_id)
    select
      ${eventId},
      ${sqlUuid(PAID_OFFERS_TICKET_TYPE_ID)},
      current_timestamp + interval '7 days',
      'waitlist',
      'pending',
      ${userId}
    where not exists (
      select 1
      from admission_offer
      where event_id = ${eventId}
      and user_id = ${userId}
      and status in ('checkout_pending', 'pending')
    );
  `);
};

/**
 * Restores the seeded waitlist invite lab after organizer invitations: deletes every offer except
 * the four seeded ones and queues pending1 again for the sold-out tier if it left the waitlist.
 * @returns {void}
 */
export const resetWaitlistInviteLab = () => {
  const eventId = sqlUuid(TEST_WAITLIST_INVITE_EVENT.id);

  queryE2eDatabase(`
    delete from admission_offer
    where event_id = ${eventId}
    and admission_offer_id not in (
      ${sqlUuid(TEST_WAITLIST_INVITE_EVENT.expiredOfferId)},
      ${sqlUuid(TEST_WAITLIST_INVITE_EVENT.claimedOfferId)},
      ${sqlUuid(TEST_WAITLIST_INVITE_EVENT.queuedEarlierOfferId)},
      ${sqlUuid(TEST_WAITLIST_INVITE_EVENT.claimedEarlierOfferId)}
    );

    insert into event_waitlist (event_id, event_ticket_type_id, user_id)
    values (
      ${eventId},
      ${sqlUuid(TEST_WAITLIST_INVITE_EVENT.queuedTicketTypeId)},
      ${sqlUuid(TEST_USER_IDS.pending1)}
    )
    on conflict do nothing;
  `);
};

/**
 * Resets the seeded waitlist lab event to its seeded shape: one seat held by organizer1 through a
 * confirmed attendee row and a completed zero-value purchase of the first ticket type, with no
 * waitlist entries, admission offers or invitation requests. Every other attendee, purchase and
 * purchase dependent of the event is deleted. The re-inserted attendee gets a new check-in code.
 * @returns {void}
 */
export const resetWaitlistLab = () => {
  queryE2eDatabase(`
    do $$
    declare
      v_event_id uuid := ${sqlUuid(TEST_EVENT_IDS.alpha.waitlistLab)};
      v_organizer_id uuid := ${sqlUuid(TEST_USER_IDS.organizer1)};
    begin
      -- Remove purchases and their dependents before the offers they reference.
      delete from event_purchase_credit_note
      where event_purchase_refund_id in (
        select event_purchase_refund_id
        from event_purchase_refund
        where event_purchase_id in (
          select event_purchase_id from event_purchase where event_id = v_event_id
        )
      );
      delete from event_purchase_application_fee_adjustment
      where event_purchase_id in (
        select event_purchase_id from event_purchase where event_id = v_event_id
      );
      delete from event_purchase_refund
      where event_purchase_id in (
        select event_purchase_id from event_purchase where event_id = v_event_id
      );
      delete from payment_job
      where event_purchase_id in (
        select event_purchase_id from event_purchase where event_id = v_event_id
      );
      delete from event_refund_request
      where event_purchase_id in (
        select event_purchase_id from event_purchase where event_id = v_event_id
      );
      delete from event_purchase where event_id = v_event_id;

      -- Remove queue, offer, request and attendance state.
      delete from event_waitlist where event_id = v_event_id;
      delete from admission_offer where event_id = v_event_id;
      delete from event_invitation_request where event_id = v_event_id;
      delete from event_attendee where event_id = v_event_id;

      -- Restore the seeded organizer seat that keeps the one-seat event full.
      insert into event_attendee (event_id, user_id)
      values (v_event_id, v_organizer_id);

      insert into event_purchase (
        amount_minor,
        currency_code,
        discount_amount_minor,
        event_id,
        event_ticket_type_id,
        status,
        ticket_title,
        user_id
      )
      select
        0,
        null,
        0,
        v_event_id,
        ett.event_ticket_type_id,
        'completed',
        ett.title,
        v_organizer_id
      from event_ticket_type ett
      where ett.event_id = v_event_id
      order by ett."order", ett.event_ticket_type_id
      limit 1;
    end $$;
  `);
};

/**
 * Records a waitlist offer the user declined, made two days ago with a deadline that passed a day
 * ago, for scenarios where a later attendance hides it. Delete it with the event's other offers.
 * @param {{ eventId: string, ticketTypeId: string, userId: string }} options - Offer fields.
 * @returns {void}
 */
export const setupDeclinedWaitlistOffer = ({ eventId, ticketTypeId, userId }) => {
  queryE2eDatabase(`
    insert into admission_offer (
      created_at,
      event_id,
      event_ticket_type_id,
      expires_at,
      source,
      status,
      user_id
    ) values (
      current_timestamp - interval '2 days',
      ${sqlUuid(eventId)},
      ${sqlUuid(ticketTypeId)},
      current_timestamp - interval '1 day',
      'waitlist',
      'declined',
      ${sqlUuid(userId)}
    );
  `);
};

import { randomUUID } from "node:crypto";

import { queryE2eDatabase, sqlString, sqlTextArray, sqlUuid, sqlUuidArray } from "../database.js";
import {
  TEST_EXTERNAL_PAYMENT_EVENTS,
  TEST_GROUP_IDS,
  TEST_REGISTRATION_WINDOW_EVENTS,
  TEST_USER_IDS,
  TEST_WEBHOOK_EVENTS,
} from "../seed.js";

// Default external payment window, in hours, of the e2e server (`config/server.yml`).
const EXTERNAL_PAYMENT_DEFAULT_WINDOW_HOURS = 72;
// Longest external payment window, in hours, of the e2e server (`config/server.yml`).
const EXTERNAL_PAYMENT_MAX_WINDOW_HOURS = 336;
// Seeded offer of the paid offers lab whose checkout hold `resetPaidOfferCheckout` reopens; its
// purchase shares the identifier.
const PAID_OFFER_CHECKOUT_ID = "59555555-5555-5555-5555-555555555916";
const PAYMENT_SELLER_SNAPSHOT =
  '{"connected_account_id":"acct_e2e_alpha","display_name":"E2E Alpha Fiscal Sponsor","provider":"stripe"}';
const PAYMENT_VENUE_SNAPSHOT =
  '{"address":"123 Payment Way","city":"New York","country_code":"US","name":"E2E Admission Hall","state_code":"NY","state_name":"New York","zip_code":"10001"}';
// Seeded checkout hold of member2 that `resetPendingPaymentClosedCheckout` reopens.
const PENDING_PAYMENT_CLOSED_PURCHASE_ID = "59555555-5555-5555-5555-555555555911";

/**
 * Deletes an owned purchase graph in foreign-key order.
 * @param {{ eventId?: string, purchaseId?: string, userId?: string }} ids - Owned payment graph IDs.
 * @returns {void}
 */
export const cleanupOwnedPaymentPurchase = ({ eventId, purchaseId, userId }) => {
  const purchasePredicate = purchaseId
    ? `event_purchase_id = ${sqlString(purchaseId)}::uuid`
    : eventId && userId
      ? `event_id = ${sqlString(eventId)}::uuid and user_id = ${sqlString(userId)}::uuid`
      : "";

  if (!purchasePredicate) {
    return;
  }

  const eventAttendeeDelete =
    eventId && userId
      ? `
    delete from event_attendee
    where event_id = ${sqlString(eventId)}::uuid
    and user_id = ${sqlString(userId)}::uuid;
  `
      : "";

  queryE2eDatabase(`
    delete from event_purchase_credit_note
    where event_purchase_refund_id in (
      select event_purchase_refund_id
      from event_purchase_refund
      where event_purchase_id in (
        select event_purchase_id from event_purchase where ${purchasePredicate}
      )
    );

    delete from event_purchase_application_fee_adjustment
    where event_purchase_id in (
      select event_purchase_id from event_purchase where ${purchasePredicate}
    );

    delete from event_purchase_refund
    where event_purchase_id in (
      select event_purchase_id from event_purchase where ${purchasePredicate}
    );

    delete from payment_job
    where event_purchase_id in (
      select event_purchase_id from event_purchase where ${purchasePredicate}
    );

    delete from event_refund_request
    where event_purchase_id in (
      select event_purchase_id from event_purchase where ${purchasePredicate}
    );

    delete from event_purchase
    where ${purchasePredicate};

    ${eventAttendeeDelete}
  `);
};

/**
 * Restores the external payments configuration, the External Payments Lab group and its seeded
 * external payment events, and deletes their purchases, refunds, refund requests, attendees,
 * offers and invitation requests, so every external payment journey starts from the seed.
 * @returns {void}
 */
export const resetExternalPaymentFixtures = () => {
  const { capacity, invitation, lifecycle } = TEST_EXTERNAL_PAYMENT_EVENTS;
  const eventIds = sqlUuidArray(Object.values(TEST_EXTERNAL_PAYMENT_EVENTS).map(({ id }) => id));

  setExternalPaymentCountries(["US"]);

  queryE2eDatabase(`
    delete from event_purchase_refund
    where event_purchase_id in (
      select event_purchase_id from event_purchase where event_id = any(${eventIds})
    );

    delete from event_refund_request
    where event_purchase_id in (
      select event_purchase_id from event_purchase where event_id = any(${eventIds})
    );

    delete from event_attendee where event_id = any(${eventIds});
    delete from event_purchase where event_id = any(${eventIds});
    delete from admission_offer where event_id = any(${eventIds});
    delete from event_invitation_request where event_id = any(${eventIds});

    update "group"
    set
      active = true,
      city = 'New York',
      country_code = 'US',
      country_name = 'United States',
      external_payments_enabled = true,
      external_payments_seller_display_name = 'E2E External Payee Co',
      payment_recipient = null
    where group_id = ${sqlUuid(TEST_GROUP_IDS.community1.externalPayments)};

    update event
    set
      canceled = false,
      deleted = false,
      published = true
    where event_id = any(${eventIds});

    update event
    set
      external_payment_url = case event_id
        when ${sqlUuid(lifecycle.id)} then 'https://payments.example.com/external-lifecycle'
        when ${sqlUuid(capacity.id)} then 'https://payments.example.com/external-capacity'
        when ${sqlUuid(invitation.id)} then 'https://payments.example.com/external-invitation'
        else null
      end,
      external_payment_instructions = case event_id
        when ${sqlUuid(lifecycle.id)} then 'Include the reservation reference with the bank transfer.'
        when ${sqlUuid(capacity.id)} then 'Complete payment before the reservation expires.'
        when ${sqlUuid(invitation.id)} then 'Use the invitation reference when sending payment.'
        else null
      end,
      external_payment_window_hours = case event_id
        when ${sqlUuid(lifecycle.id)} then 72
        when ${sqlUuid(capacity.id)} then 24
        when ${sqlUuid(invitation.id)} then 48
        else null
      end
    where event_id = any(${eventIds});

    update event_discount_code
    set available = null, available_override_active = false
    where event_id = ${sqlUuid(lifecycle.id)};
  `);
};

/**
 * Reopens the seeded paid offers lab checkout hold after a test canceled it: the offer goes back
 * from pending to checkout pending (a transition the lifecycle trigger allows) and the expired
 * purchase becomes a pending hold for five more days.
 * @returns {void}
 */
export const resetPaidOfferCheckout = () => {
  queryE2eDatabase(`
    update admission_offer
    set status = 'checkout_pending', updated_at = current_timestamp
    where admission_offer_id = ${sqlUuid(PAID_OFFER_CHECKOUT_ID)}
    and status = 'pending';

    update event_purchase
    set
      hold_expires_at = current_timestamp + interval '5 days',
      status = 'pending',
      updated_at = current_timestamp
    where event_purchase_id = ${sqlUuid(PAID_OFFER_CHECKOUT_ID)}
    and status = 'expired';
  `);
};

/**
 * Restores member2's active checkout hold on the seeded event whose registration closed while
 * payment was pending: the attendee waits for registration answers again and the purchase is a
 * pending hold for two more days.
 * @returns {void}
 */
export const resetPendingPaymentClosedCheckout = () => {
  const eventId = TEST_REGISTRATION_WINDOW_EVENTS.pendingPaymentClosed.id;

  queryE2eDatabase(`
    update event_attendee
    set
      registration_answers = null,
      status = 'registration-questions-pending'
    where event_id = ${sqlUuid(eventId)}
    and user_id = ${sqlUuid(TEST_USER_IDS.member2)};

    update event_purchase
    set
      hold_expires_at = current_timestamp + interval '2 days',
      provider_checkout_url = 'https://example.test/checkout/registration-window-pending',
      status = 'pending'
    where event_purchase_id = ${sqlUuid(PENDING_PAYMENT_CLOSED_PURCHASE_ID)};
  `);
};

/**
 * Restores the seeded Stripe webhook purchases: the expire lab checkout is a pending hold for two
 * more days, the invoice lab purchase has no invoice, and the refund lab purchase waits for the
 * provider to confirm an approved refund whose payment job is not claimable for a year, with
 * member2 a confirmed attendee again.
 * @returns {void}
 */
export const resetStripeWebhookFixtures = () => {
  const { expire, invoice, refund } = TEST_WEBHOOK_EVENTS;

  queryE2eDatabase(`
    update event_purchase
    set
      hold_expires_at = current_timestamp + interval '2 days',
      provider_checkout_url = 'https://checkout.stripe.test/cs_e2e_webhook_expire',
      status = 'pending',
      updated_at = current_timestamp
    where event_purchase_id = ${sqlUuid(expire.pendingPurchaseId)};

    update event_purchase
    set
      provider_invoice_hosted_url = null,
      provider_invoice_id = null,
      provider_invoice_pdf_url = null,
      updated_at = current_timestamp
    where event_purchase_id = ${sqlUuid(invoice.purchaseId)};

    update event_purchase
    set
      refunded_at = null,
      status = 'refund-pending',
      updated_at = current_timestamp
    where event_purchase_id = ${sqlUuid(refund.purchaseId)};

    update event_refund_request
    set
      review_note = 'Approved for webhook finalization.',
      reviewed_at = current_timestamp - interval '1 day',
      reviewed_by_user_id = ${sqlUuid(TEST_USER_IDS.organizer1)},
      status = 'approving',
      updated_at = current_timestamp
    where event_refund_request_id = ${sqlUuid(refund.refundRequestId)};

    update payment_job
    set
      attempt_count = 0,
      claim_id = null,
      claimed_at = null,
      completed_at = null,
      failure_message = null,
      next_attempt_at = current_timestamp + interval '1 year',
      status = 'pending',
      updated_at = current_timestamp
    where payment_job_id = ${sqlUuid(refund.paymentJobId)};

    update event_purchase_refund
    set
      finalized_at = null,
      provider_refund_id = ${sqlString(refund.providerRefundId)},
      provider_refunded_at = null,
      review_note = 'Approved for webhook finalization.',
      status = 'provider-pending',
      terminal_failure = false,
      updated_at = current_timestamp
    where event_purchase_refund_id = ${sqlUuid(refund.refundId)};

    insert into event_attendee (
      event_id,
      user_id
    )
    values (
      ${sqlUuid(refund.id)},
      ${sqlUuid(TEST_USER_IDS.member2)}
    )
    on conflict (event_id, user_id) do update
    set
      attendance_canceled_at = null,
      attendance_canceled_by_user_id = null,
      checked_in = false,
      checked_in_at = null,
      status = 'confirmed';
  `);
};

/**
 * Sets the countries whose groups may collect ticket payments outside the platform, as the server
 * syncs its configuration, keeping the e2e payment window limits. `resetExternalPaymentFixtures`
 * restores the seeded `US` allowlist.
 * @param {string[]} countryCodes - ISO country codes, such as `["US", "CA"]`.
 * @returns {void}
 */
export const setExternalPaymentCountries = (countryCodes) => {
  queryE2eDatabase(`
    select sync_external_payments_config(
      ${sqlTextArray(countryCodes)},
      ${EXTERNAL_PAYMENT_DEFAULT_WINDOW_HOURS},
      ${EXTERNAL_PAYMENT_MAX_WINDOW_HOURS}
    );
  `);
};

/**
 * Replaces the external payment instructions of an event, which checkout copies into each new
 * pending purchase. `resetExternalPaymentFixtures` restores the seeded ones.
 * @param {{ eventId: string, instructions: string }} input - Event and instructions text.
 * @returns {void}
 */
export const setExternalPaymentInstructions = ({ eventId, instructions }) => {
  queryE2eDatabase(`
    update event
    set external_payment_instructions = ${sqlString(instructions)}
    where event_id = ${sqlUuid(eventId)};
  `);
};

/**
 * Creates a completed direct-charge purchase ready for an attendee refund request.
 * @param {{ eventId: string, userId: string }} input - Purchase owner.
 * @returns {{ eventId: string, purchaseId: string, userId: string }}
 */
export const setupOwnedCompletedRefundPurchase = ({ eventId, userId }) => {
  const purchaseId = randomUUID();
  const checkoutSessionId = `cs_e2e_owned_refund_request_${shortId(purchaseId)}`;
  const paymentReference = `pi_e2e_owned_refund_request_${shortId(purchaseId)}`;
  const providerChargeId = `ch_e2e_owned_refund_request_${shortId(purchaseId)}`;

  cleanupOwnedPaymentPurchase({ eventId, userId });

  queryE2eDatabase(`
    insert into event_attendee (
      event_id,
      user_id,
      manually_invited,
      status
    ) values (
      ${sqlString(eventId)}::uuid,
      ${sqlString(userId)}::uuid,
      false,
      'confirmed'
    );

    insert into event_purchase (
      event_purchase_id,
      amount_minor,
      completed_at,
      currency_code,
      discount_amount_minor,
      event_id,
      event_ticket_type_id,
      payment_provider_id,
      provider_checkout_session_id,
      provider_checkout_url,
      provider_payment_reference,
      status,
      ticket_title,
      user_id,

      charge_model,
      connected_seller_id,
      provider_object_account_id,
      seller_snapshot,
      tax_behavior,
      tax_calculation_mode,
      tax_classification,
      venue_snapshot,
      final_platform_fee_amount_minor,
      provider_charge_id,
      provider_total_minor,
      subtotal_excluding_tax_minor,
      tax_amount_minor
    ) values (
      ${sqlString(purchaseId)}::uuid,
      5000,
      current_timestamp - interval '1 day',
      'USD',
      0,
      ${sqlString(eventId)}::uuid,
      ${firstTicketTypeSql(eventId)},
      'stripe',
      ${sqlString(checkoutSessionId)},
      ${sqlString(`https://checkout.stripe.test/${checkoutSessionId}`)},
      ${sqlString(paymentReference)},
      'completed',
      'VIP pass',
      ${sqlString(userId)}::uuid,

      'direct-charge',
      'acct_e2e_alpha',
      'acct_e2e_alpha',
      ${sqlString(PAYMENT_SELLER_SNAPSHOT)}::jsonb,
      'inclusive',
      'manual',
      'professional-event-admission',
      ${sqlString(PAYMENT_VENUE_SNAPSHOT)}::jsonb,
      0,
      ${sqlString(providerChargeId)},
      5000,
      5000,
      0
    );
  `);

  return { eventId, purchaseId, userId };
};

/**
 * Creates a percentage discount code on an owned event. It cascades when the event is removed.
 * @param {{ active?: boolean, code: string, eventId: string, percentage?: number, title: string }} input -
 *   Discount code fields; codes are unique per event.
 * @returns {{ code: string, discountCodeId: string }}
 */
export const setupEventDiscountCode = ({ active = true, code, eventId, percentage = 10, title }) => {
  const discountCodeId = randomUUID();

  queryE2eDatabase(`
    insert into event_discount_code (
      event_discount_code_id,
      active,
      code,
      event_id,
      kind,
      percentage,
      title
    ) values (
      ${sqlString(discountCodeId)}::uuid,
      ${active},
      ${sqlString(code)},
      ${sqlString(eventId)}::uuid,
      'percentage',
      ${Number(percentage)},
      ${sqlString(title)}
    );
  `);

  return { code, discountCodeId };
};

/**
 * Creates exhausted credit-note work on a finalized refund that an organizer can complete
 * outside OCG.
 * @param {{ eventId: string, userId: string }} input - Financial work owner.
 * @returns {{
 *   attendeeName: string,
 *   creditNoteId: string,
 *   eventId: string,
 *   paymentJobId: string,
 *   purchaseId: string,
 *   refundId: string,
 *   refundPaymentJobId: string,
 *   userId: string
 * }}
 */
export const setupExhaustedFinancialWorkGraph = ({ eventId, userId }) => {
  const graph = {
    ...baseDirectRefundGraph({ eventId, userId }),
    creditNoteId: randomUUID(),
    refundPaymentJobId: randomUUID(),
  };

  // Match by event/user so stale purchases from interrupted runs are removed.
  cleanupOwnedPaymentPurchase({ eventId, userId });

  // One transaction: the completed refund job's deferred outcome check needs the finalized refund.
  queryE2eDatabase(`
    ${insertConfirmedAttendeeSql(graph)}
    ${insertDirectRefundPurchaseSql(graph, {
      checkoutLabel: "exhausted_financial_work",
      purchaseStatus: "refunded",
      refunded: true,
    })}

    insert into payment_job (
      attempt_count,
      completed_at,
      event_purchase_id,
      failure_message,
      idempotency_key,
      kind,
      next_attempt_at,
      payment_job_id,
      payment_provider_id,
      status
    ) values (
      1,
      current_timestamp - interval '1 day',
      ${sqlString(graph.purchaseId)}::uuid,
      null,
      ${sqlString(`event-purchase-refund-${graph.purchaseId}`)},
      'event-purchase-refund',
      current_timestamp + interval '100 years',
      ${sqlString(graph.refundPaymentJobId)}::uuid,
      'stripe',
      'completed'
    ), (
      10,
      null,
      ${sqlString(graph.purchaseId)}::uuid,
      'Credit note attempts exhausted',
      ${sqlString(`event-purchase-credit-note-${graph.refundId}`)},
      'event-purchase-credit-note',
      current_timestamp + interval '100 years',
      ${sqlString(graph.paymentJobId)}::uuid,
      'stripe',
      'failed'
    );

    insert into event_purchase_refund (
      amount_minor,
      currency_code,
      event_purchase_id,
      event_purchase_refund_id,
      kind,
      payment_job_id,
      payment_provider_id,
      status,
      terminal_failure,

      event_refund_request_id,
      finalized_at,
      provider_refund_id
    ) values (
      5000,
      'USD',
      ${sqlString(graph.purchaseId)}::uuid,
      ${sqlString(graph.refundId)}::uuid,
      'event-cancellation',
      ${sqlString(graph.refundPaymentJobId)}::uuid,
      'stripe',
      'finalized',
      false,

      null,
      current_timestamp - interval '1 day',
      ${sqlString(`re_e2e_exhausted_financial_work_${shortId(graph.refundId)}`)}
    );

    insert into event_purchase_credit_note (
      amount_minor,
      currency_code,
      event_purchase_credit_note_id,
      event_purchase_refund_id,
      payment_job_id,
      payment_provider_id,
      provider_object_account_id,
      tax_amount_minor,

      provider_credit_note_id,
      provider_hosted_url,
      provider_pdf_url
    ) values (
      5000,
      'USD',
      ${sqlString(graph.creditNoteId)}::uuid,
      ${sqlString(graph.refundId)}::uuid,
      ${sqlString(graph.paymentJobId)}::uuid,
      'stripe',
      'acct_e2e_alpha',
      0,

      null,
      null,
      null
    );
  `);

  return graph;
};

/**
 * Creates an exhausted provider refund graph that is eligible for an organizer retry.
 * @param {{ eventId: string, userId: string }} input - Refund graph owner.
 * @returns {{
 *   attendeeName: string,
 *   eventId: string,
 *   paymentJobId: string,
 *   purchaseId: string,
 *   refundId: string,
 *   userId: string
 * }}
 */
export const setupExhaustedRefundGraph = ({ eventId, userId }) => {
  const graph = baseDirectRefundGraph({ eventId, userId });

  // Match by event/user so stale purchases from interrupted runs are removed.
  cleanupOwnedPaymentPurchase({ eventId, userId });

  queryE2eDatabase(`
    ${insertConfirmedAttendeeSql(graph)}
    ${insertDirectRefundPurchaseSql(graph, {
      checkoutLabel: "exhausted_refund",
      purchaseStatus: "refund-pending",
    })}

    insert into payment_job (
      attempt_count,
      completed_at,
      event_purchase_id,
      failure_message,
      idempotency_key,
      kind,
      next_attempt_at,
      payment_job_id,
      payment_provider_id,
      status
    ) values (
      10,
      null,
      ${sqlString(graph.purchaseId)}::uuid,
      'Provider refund attempts exhausted',
      ${sqlString(`event-purchase-refund-${graph.purchaseId}`)},
      'event-purchase-refund',
      current_timestamp - interval '1 minute',
      ${sqlString(graph.paymentJobId)}::uuid,
      'stripe',
      'failed'
    );

    insert into event_purchase_refund (
      amount_minor,
      currency_code,
      event_purchase_id,
      event_purchase_refund_id,
      kind,
      payment_job_id,
      payment_provider_id,
      status,
      terminal_failure,

      event_refund_request_id,
      finalized_at,
      provider_refund_id
    ) values (
      5000,
      'USD',
      ${sqlString(graph.purchaseId)}::uuid,
      ${sqlString(graph.refundId)}::uuid,
      'event-cancellation',
      ${sqlString(graph.paymentJobId)}::uuid,
      'stripe',
      'provider-failed',
      false,

      null,
      null,
      null
    );
  `);

  return graph;
};

/**
 * Creates a pending external refund request that can be approved or rejected locally.
 * @param {{ eventId: string, requestedReason?: string, userId: string }} input - Request owner.
 * @returns {{
 *   attendeeName: string,
 *   eventId: string,
 *   purchaseId: string,
 *   refundRequestId: string,
 *   userId: string
 * }}
 */
export const setupExternalRefundRequestGraph = ({
  eventId,
  requestedReason = "E2E external refund request",
  userId,
}) => {
  const purchaseId = randomUUID();
  const refundRequestId = randomUUID();
  const attendeeName = getUserName(userId);

  cleanupOwnedPaymentPurchase({ eventId, userId });

  queryE2eDatabase(`
    insert into event_attendee (
      event_id,
      user_id,
      manually_invited,
      status
    ) values (
      ${sqlString(eventId)}::uuid,
      ${sqlString(userId)}::uuid,
      false,
      'confirmed'
    );

    insert into event_purchase (
      event_purchase_id,
      amount_minor,
      completed_at,
      currency_code,
      discount_amount_minor,
      event_id,
      event_ticket_type_id,
      provider_payment_reference,
      status,
      ticket_title,
      user_id,

      charge_model,
      external_payment_details,
      external_payment_marked_by_user_id
    ) values (
      ${sqlString(purchaseId)}::uuid,
      1234,
      current_timestamp - interval '1 day',
      'USD',
      0,
      ${sqlString(eventId)}::uuid,
      ${firstTicketTypeSql(eventId)},
      ${sqlString(`external-ref-${shortId(purchaseId)}`)},
      'refund-requested',
      'External admission',
      ${sqlString(userId)}::uuid,

      'external',
      'Bank transfer received',
      ${sqlString(userId)}::uuid
    );

    insert into event_refund_request (
      event_refund_request_id,
      event_purchase_id,
      requested_by_user_id,
      status,

      requested_reason,
      review_note,
      reviewed_at,
      reviewed_by_user_id
    ) values (
      ${sqlString(refundRequestId)}::uuid,
      ${sqlString(purchaseId)}::uuid,
      ${sqlString(userId)}::uuid,
      'pending',

      ${sqlString(requestedReason)},
      null,
      null,
      null
    );
  `);

  return { attendeeName, eventId, purchaseId, refundRequestId, userId };
};

/**
 * Moves the checkout hold of a user's purchase a minute into the past, as if its payment window
 * ran out, so the next availability check expires the purchase and releases its seat.
 * @param {{ eventId: string, userId: string }} input - Purchase event and buyer.
 * @returns {void}
 */
export const setupLapsedCheckoutHold = ({ eventId, userId }) => {
  queryE2eDatabase(`
    update event_purchase
    set hold_expires_at = current_timestamp - interval '1 minute'
    where event_id = ${sqlUuid(eventId)} and user_id = ${sqlUuid(userId)};
  `);
};

/**
 * Creates a terminal provider-refund failure that organizer recovery can complete.
 * @param {{ eventId: string, userId: string }} input - Refund graph owner.
 * @returns {{
 *   attendeeName: string,
 *   eventId: string,
 *   paymentJobId: string,
 *   purchaseId: string,
 *   refundId: string,
 *   refundRequestId: string,
 *   userId: string
 * }}
 */
export const setupRecoverableRefundGraph = ({ eventId, userId }) => {
  const graph = {
    ...baseDirectRefundGraph({ eventId, userId }),
    refundRequestId: randomUUID(),
  };

  // Match by event/user so stale purchases from interrupted runs are removed.
  cleanupOwnedPaymentPurchase({ eventId, userId });

  queryE2eDatabase(`
    ${insertConfirmedAttendeeSql(graph)}
    ${insertDirectRefundPurchaseSql(graph, {
      checkoutLabel: "recoverable_refund",
      purchaseStatus: "refund-requested",
    })}

    insert into event_refund_request (
      event_refund_request_id,
      event_purchase_id,
      requested_by_user_id,
      status,

      requested_reason,
      review_note,
      reviewed_at,
      reviewed_by_user_id
    ) values (
      ${sqlString(graph.refundRequestId)}::uuid,
      ${sqlString(graph.purchaseId)}::uuid,
      ${sqlString(userId)}::uuid,
      'approving',

      'Provider completed the refund outside OCG',
      'Approved by the organizer',
      current_timestamp - interval '10 days',
      ${sqlString(userId)}::uuid
    );

    insert into payment_job (
      attempt_count,
      completed_at,
      event_purchase_id,
      failure_message,
      idempotency_key,
      kind,
      next_attempt_at,
      payment_job_id,
      payment_provider_id,
      status
    ) values (
      10,
      null,
      ${sqlString(graph.purchaseId)}::uuid,
      'Provider refund requires external recovery',
      ${sqlString(`event-purchase-refund-${graph.purchaseId}`)},
      'event-purchase-refund',
      current_timestamp + interval '1 year',
      ${sqlString(graph.paymentJobId)}::uuid,
      'stripe',
      'failed'
    );

    insert into event_purchase_refund (
      amount_minor,
      currency_code,
      event_purchase_id,
      event_purchase_refund_id,
      kind,
      payment_job_id,
      payment_provider_id,
      status,
      terminal_failure,

      event_refund_request_id,
      finalized_at,
      provider_refund_id
    ) values (
      5000,
      'USD',
      ${sqlString(graph.purchaseId)}::uuid,
      ${sqlString(graph.refundId)}::uuid,
      'refund-request-approval',
      ${sqlString(graph.paymentJobId)}::uuid,
      'stripe',
      'provider-failed',
      true,

      ${sqlString(graph.refundRequestId)}::uuid,
      null,
      ${sqlString(`re_e2e_refund_recovery_${shortId(graph.refundId)}`)}
    );
  `);

  return graph;
};

/**
 * Creates a confirmed attendee with a completed external purchase and no refund request.
 * @param {{ eventId: string, userId: string }} input - Purchase owner.
 * @returns {{ attendeeName: string, eventId: string, purchaseId: string, userId: string }}
 */
export const setupOwnedExternalCompletedPurchase = ({ eventId, userId }) => {
  const graph = { attendeeName: getUserName(userId), eventId, purchaseId: randomUUID(), userId };

  cleanupOwnedPaymentPurchase({ eventId, userId });

  queryE2eDatabase(`
    ${insertConfirmedAttendeeSql(graph)}

    insert into event_purchase (
      event_purchase_id,
      amount_minor,
      completed_at,
      currency_code,
      discount_amount_minor,
      event_id,
      event_ticket_type_id,
      provider_payment_reference,
      status,
      ticket_title,
      user_id,

      charge_model,
      external_payment_details,
      external_payment_marked_by_user_id
    ) values (
      ${sqlString(graph.purchaseId)}::uuid,
      5000,
      current_timestamp - interval '1 day',
      'USD',
      0,
      ${sqlString(eventId)}::uuid,
      ${firstTicketTypeSql(eventId)},
      ${sqlString(`external-ref-${shortId(graph.purchaseId)}`)},
      'completed',
      'External admission',
      ${sqlString(userId)}::uuid,

      'external',
      'Bank transfer received',
      ${sqlString(userId)}::uuid
    );
  `);

  return graph;
};

/**
 * Creates a pending external purchase whose payment window is still open, so the organizer
 * attendees list offers to mark it paid, and gives the owned event the payment URL such holds
 * come from. Clean it up with `cleanupOwnedPaymentPurchase` before the event.
 * @param {{ eventId: string, userId: string }} input - Owned paid event and buyer.
 * @returns {{ attendeeName: string, eventId: string, purchaseId: string, userId: string }}
 */
export const setupOwnedExternalPendingPurchase = ({ eventId, userId }) => {
  const graph = { attendeeName: getUserName(userId), eventId, purchaseId: randomUUID(), userId };

  cleanupOwnedPaymentPurchase({ eventId, userId });

  queryE2eDatabase(`
    update event
    set external_payment_url = 'https://payments.example.com/e2e-owned-external'
    where event_id = ${sqlUuid(eventId)};

    insert into event_purchase (
      event_purchase_id,
      amount_minor,
      currency_code,
      discount_amount_minor,
      event_id,
      event_ticket_type_id,
      hold_expires_at,
      status,
      ticket_title,
      user_id,

      charge_model
    ) values (
      ${sqlUuid(graph.purchaseId)},
      5000,
      'USD',
      0,
      ${sqlUuid(eventId)},
      ${firstTicketTypeSql(eventId)},
      current_timestamp + interval '2 days',
      'pending',
      'External admission',
      ${sqlUuid(userId)},

      'external'
    );
  `);

  return graph;
};

/**
 * Creates a pending direct-charge checkout hold for one attendee.
 * @param {{
 *   eventId: string,
 *   providerCheckoutSessionId?: string,
 *   providerCheckoutUrl?: string,
 *   userId: string
 * }} input - Checkout owner and optional provider fields.
 * @returns {{
 *   eventId: string,
 *   providerCheckoutSessionId: string,
 *   providerCheckoutUrl: string,
 *   purchaseId: string,
 *   userId: string
 * }}
 */
export const setupOwnedPendingCheckout = ({
  eventId,
  providerCheckoutSessionId,
  providerCheckoutUrl,
  userId,
}) => {
  const purchaseId = randomUUID();
  const checkoutSessionId = providerCheckoutSessionId ?? `cs_e2e_owned_checkout_${shortId(purchaseId)}`;
  const checkoutUrl = providerCheckoutUrl ?? `https://example.test/checkout/e2e-owned-${shortId(purchaseId)}`;

  cleanupOwnedPaymentPurchase({ eventId, userId });

  queryE2eDatabase(`
    insert into event_purchase (
      event_purchase_id,
      amount_minor,
      currency_code,
      discount_amount_minor,
      event_id,
      event_ticket_type_id,
      hold_expires_at,
      payment_provider_id,
      provider_checkout_session_id,
      provider_checkout_url,
      status,
      ticket_title,
      user_id,

      charge_model,
      connected_seller_id,
      provider_object_account_id,
      seller_snapshot,
      tax_behavior,
      tax_calculation_mode,
      tax_classification,
      venue_snapshot
    ) values (
      ${sqlString(purchaseId)}::uuid,
      2500,
      'USD',
      0,
      ${sqlString(eventId)}::uuid,
      ${firstTicketTypeSql(eventId)},
      current_timestamp + interval '2 days',
      'stripe',
      ${sqlString(checkoutSessionId)},
      ${sqlString(checkoutUrl)},
      'pending',
      'General admission',
      ${sqlString(userId)}::uuid,

      'direct-charge',
      'acct_e2e_alpha',
      'acct_e2e_alpha',
      ${sqlString(PAYMENT_SELLER_SNAPSHOT)}::jsonb,
      'inclusive',
      'manual',
      'professional-event-admission',
      ${sqlString(PAYMENT_VENUE_SNAPSHOT)}::jsonb
    );
  `);

  return {
    eventId,
    providerCheckoutSessionId: checkoutSessionId,
    providerCheckoutUrl: checkoutUrl,
    purchaseId,
    userId,
  };
};

/** Builds the direct-refund fixture graph identifiers for a user and event. */
const baseDirectRefundGraph = ({ eventId, userId }) => ({
  attendeeName: getUserName(userId),
  eventId,
  paymentJobId: randomUUID(),
  purchaseId: randomUUID(),
  refundId: randomUUID(),
  userId,
});

/** Builds an event_ticket_type subquery for the event's first ticket type. */
const firstTicketTypeSql = (eventId) => `(
        select event_ticket_type_id
        from event_ticket_type
        where event_id = ${sqlString(eventId)}::uuid
        order by "order", event_ticket_type_id
        limit 1
      )`;

/** Returns the user's name from the user table. */
const getUserName = (userId) =>
  queryE2eDatabase(`
    select name
    from "user"
    where user_id = ${sqlString(userId)}::uuid;
  `);

/** Builds event_attendee insert SQL for a confirmed attendee. */
const insertConfirmedAttendeeSql = ({ eventId, userId }) => `
    insert into event_attendee (
      event_id,
      user_id,
      manually_invited,
      status
    ) values (
      ${sqlString(eventId)}::uuid,
      ${sqlString(userId)}::uuid,
      false,
      'confirmed'
    );
`;

/** Builds the insert statement for a purchase that a refund can target directly. */
const insertDirectRefundPurchaseSql = (
  { eventId, purchaseId, userId },
  { checkoutLabel, purchaseStatus, refunded = false },
) => `
    insert into event_purchase (
      event_purchase_id,
      amount_minor,
      completed_at,
      currency_code,
      discount_amount_minor,
      event_id,
      event_ticket_type_id,
      payment_provider_id,
      provider_checkout_session_id,
      provider_checkout_url,
      provider_payment_reference,
      refunded_at,
      status,
      ticket_title,
      user_id,

      charge_model,
      connected_seller_id,
      provider_object_account_id,
      seller_snapshot,
      tax_behavior,
      tax_calculation_mode,
      tax_classification,
      venue_snapshot,
      final_platform_fee_amount_minor,
      provider_charge_id,
      provider_invoice_id,
      provider_total_minor,
      subtotal_excluding_tax_minor,
      tax_amount_minor
    ) values (
      ${sqlString(purchaseId)}::uuid,
      5000,
      current_timestamp - interval '7 days',
      'USD',
      0,
      ${sqlString(eventId)}::uuid,
      ${firstTicketTypeSql(eventId)},
      'stripe',
      ${sqlString(`cs_e2e_${checkoutLabel}_${shortId(purchaseId)}`)},
      ${sqlString(`https://checkout.stripe.test/cs_e2e_${checkoutLabel}_${shortId(purchaseId)}`)},
      ${sqlString(`pi_e2e_${checkoutLabel}_${shortId(purchaseId)}`)},
      ${refunded ? "current_timestamp - interval '1 day'" : "null"},
      ${sqlString(purchaseStatus)},
      'VIP pass',
      ${sqlString(userId)}::uuid,

      'direct-charge',
      'acct_e2e_alpha',
      'acct_e2e_alpha',
      ${sqlString(PAYMENT_SELLER_SNAPSHOT)}::jsonb,
      'inclusive',
      'manual',
      'professional-event-admission',
      ${sqlString(PAYMENT_VENUE_SNAPSHOT)}::jsonb,
      0,
      ${sqlString(`ch_e2e_${checkoutLabel}_${shortId(purchaseId)}`)},
      null,
      5000,
      5000,
      0
    );
`;

/** Returns a shortened identifier for readable E2E labels. */
const shortId = (id) => id.replaceAll("-", "").slice(0, 12);

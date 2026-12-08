import { expect, test } from "../../fixtures.js";
import { queryE2eDatabaseRows, sqlUuid } from "../../database.js";
import { cleanupTemporaryUser, setupTemporaryUser } from "../../data-graphs/users.js";
import { TEST_GROUP_IDS, TEST_USER_IDS } from "../../seed.js";
import { navigateToPath } from "../../utils.js";
import { WAITLIST_OFFER_KIND } from "./helpers.js";

// The enrollment worker pauses 15 s after an idle claim (`ClaimLoopConfig::default`), so its next
// pass starts within that pause. 15 s more covers the pass and the poll interval on a loaded stack.
const ENROLLMENT_WORKER_TIMEOUT_MS = 30_000;

test.describe("enrollment worker waitlist promotion", () => {
  test("the worker expires a lapsed offer and offers its seat to the waitlist head", async ({
    member2Page,
    notifications,
    owned,
  }) => {
    // The 30 s worker poll below plus login, setup and the dashboard check exceed the default budget.
    test.setTimeout(60_000);

    // The lapsed offer holder and the second waiter never log in, so temporary users stand in.
    const holder = owned.track(setupTemporaryUser({ label: "lapsed-offer-holder" }), ({ userId }) =>
      cleanupTemporaryUser(userId),
    );
    const secondWaiter = owned.track(setupTemporaryUser({ label: "second-waiter" }), ({ userId }) =>
      cleanupTemporaryUser(userId),
    );

    // Publish the one-seat event with the lapsed offer and the queue, the member at its head, in one
    // transaction.
    const event = owned.event({
      groupId: TEST_GROUP_IDS.community1.alpha,
      lapsedOfferUserIds: [holder.userId],
      tiers: [{ key: "general", seats: 1, title: "General admission" }],
      waitlist: [TEST_USER_IDS.member2, secondWaiter.userId],
      waitlistEnabled: true,
    });

    // Only the background worker reconciles the event: wait for the expiry and the promotion of the
    // head alone, with the second waiter still queued.
    await expect
      .poll(() => readEnrollmentState(event.eventId), {
        intervals: [1_000],
        message: "enrollment worker promotion; received value lists the event's offers and queue",
        timeout: ENROLLMENT_WORKER_TIMEOUT_MS,
      })
      .toMatchObject({
        offers: [
          { source: "waitlist", status: "expired", userId: holder.userId },
          { source: "waitlist", status: "pending", userId: TEST_USER_IDS.member2 },
        ],
        waitlist: [secondWaiter.userId],
      });
    const offerId = readEnrollmentState(event.eventId).offers[1].offerId;

    // The promotion notifies only the queue head, once, linking the new offer in the dashboard.
    const dashboardUrl = `/dashboard/user?tab=invitations#event-offer-${offerId}`;
    notifications.expectNew([
      {
        kind: WAITLIST_OFFER_KIND,
        templateDataContains: {
          admission_offer_id: offerId,
          dashboard_url: dashboardUrl,
          event_id: event.eventId,
          event_name: event.name,
        },
        userIds: [TEST_USER_IDS.member2],
      },
    ]);

    // Follow the notification link and verify the promoted member sees the waitlist offer.
    await navigateToPath(member2Page, dashboardUrl);
    const offerRow = member2Page.locator("#dashboard-content tr", { hasText: event.name });
    await expect(offerRow).toHaveAttribute("id", `event-offer-${offerId}`);
    await expect(offerRow).toContainText("Waiting list offer");
  });
});

/**
 * Reads the admission offers, oldest first, and the waitlist of an event.
 * @param {string} eventId - Event identifier.
 * @returns {{
 *   offers: { offerId: string, source: string, status: string, userId: string }[],
 *   waitlist: string[]
 * }}
 */
const readEnrollmentState = (eventId) => ({
  offers: queryE2eDatabaseRows(`
    select admission_offer_id, source, status, user_id
    from admission_offer
    where event_id = ${sqlUuid(eventId)}
    order by created_at, admission_offer_id
  `).map(([offerId, source, status, userId]) => ({ offerId, source, status, userId })),
  waitlist: queryE2eDatabaseRows(`
    select user_id
    from event_waitlist
    where event_id = ${sqlUuid(eventId)}
    order by created_at, user_id
  `).map(([userId]) => userId),
});

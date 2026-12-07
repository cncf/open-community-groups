import { expect } from "../../fixtures.js";

import { openAttendeesTab } from "../../dashboard/group/events/attendees-helpers.js";
import { TEST_COMMUNITY_NAME, TEST_GROUP_SLUGS } from "../../seed.js";
import {
  getAttendButton,
  getCheckoutButton,
  getTicketModal,
  waitForAttendanceState,
} from "../../site/event/helpers.js";
import { navigateToEvent, waitForActionResponse, waitForActionResponses } from "../../utils.js";

/** Seeded external-payment group id. */
export const EXTERNAL_GROUP_ID = "44444444-4444-4444-4444-444444444448";
/** Seeded external-payment group slug. */
export const EXTERNAL_GROUP_SLUG = TEST_GROUP_SLUGS.community1.externalPayments;

/** Completes an external purchase from the organizer attendee table. */
export const markExternalPurchasePaid = async (page, event, attendeeName, note) => {
  const attendeesContent = await openExternalAttendeesTab(page, event);
  const { dialog } = await openMarkPaidDialog(page, attendeesContent, attendeeName);
  await dialog.getByLabel("Payment details").fill(note);
  await waitForActionResponses(page, () => dialog.getByRole("button", { name: "Mark paid" }).click(), [
    {
      method: "POST",
      pathname: new RegExp(`^/dashboard/group/events/${event.id}/purchases/[^/]+/external-payment$`, "u"),
      status: 204,
    },
    { method: "GET", pathname: `/dashboard/group/events/${event.id}/attendees`, status: 200 },
  ]);
  await expect(dialog).toBeHidden();
};

/** Opens the mark-paid dialog for one attendee row. */
export const openMarkPaidDialog = async (page, attendeesContent, attendeeName) => {
  const attendeeRow = attendeesContent.locator("tbody tr", {
    hasText: attendeeName,
  });
  const actionsMenu = attendeeRow.locator("[data-actions-menu]");
  await actionsMenu.locator("summary").click();
  await actionsMenu.getByRole("menuitem", { name: "Mark payment received" }).click();

  const dialog = page.getByRole("dialog", { name: "Mark payment received" });
  await expect(dialog).toBeVisible();
  return { attendeeRow, dialog };
};

/** Reserves a ticket through external checkout and returns the server response. */
export const startExternalCheckout = async (page, event, discountCode = "") => {
  await openExternalEvent(page, event);
  await expect(getAttendButton(page)).toContainText("Get ticket");
  await getAttendButton(page).click();

  const ticketModal = getTicketModal(page);
  await expect(ticketModal).toBeVisible();
  const ticketOptionSelector = `[data-attendance-role="ticket-type-option"][value="${event.ticketTypeId}"]`;
  await ticketModal.locator(ticketOptionSelector).locator("..").click();
  await expect(ticketModal.locator(ticketOptionSelector)).toBeChecked();

  if (discountCode) {
    await ticketModal.locator('[data-attendance-role="discount-code-input"]').fill(discountCode);
  }

  const response = await waitForActionResponse(page, () => getCheckoutButton(page).click(), {
    method: "POST",
    urlIncludes: `/event/${event.id}/checkout`,
  });
  await expect(ticketModal).toBeHidden();

  return response;
};

/** Opens an event's attendees section from the group dashboard. */
export const openExternalAttendeesTab = (page, event) => openAttendeesTab(page, event.name, event.id);

/** Opens a seeded external-payment event and waits for its attendance controls. */
export const openExternalEvent = async (page, event) => {
  await navigateToEvent(page, TEST_COMMUNITY_NAME, EXTERNAL_GROUP_SLUG, event.slug);
  await waitForAttendanceState(page);
};

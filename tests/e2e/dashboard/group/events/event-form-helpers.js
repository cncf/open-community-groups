import { expect } from "../../../fixtures.js";

import { TEST_EVENT_CATEGORY_IDS } from "../../../seed.js";
import {
  buildE2eUrl,
  confirmAlert,
  futureDate,
  navigateToPath,
  SAME_ORIGIN_HEADERS,
  selectTimezone,
  setToggleChecked,
  waitForActionResponse,
} from "../../../utils.js";
import { fillMarkdownEditor } from "../../form-helpers.js";
import { openGroupEventsTabWithEvent, openPaymentsSection, waitForEventEditorAfterSave } from "./helpers.js";

/**
 * Adds a session through the session modal and assigns the given event labels.
 * @param {import("@playwright/test").Page} page - Playwright page.
 * @param {{
 *   endTime?: string,
 *   kind?: string,
 *   labels?: string[],
 *   name: string,
 *   startTime: string
 * }} values - Session values; times use the `HH:MM` format of the event day.
 */
export const addSession = async (page, values) => {
  await openSessionsSection(page);
  await page.locator("sessions-section").getByRole("button", { name: "Add session" }).first().click();

  const sessionModal = page.locator("session-form-modal");
  const sessionDialog = sessionModal.getByRole("dialog", { name: "Add session" });
  await expect(sessionDialog).toBeVisible();
  await sessionModal.locator('input[data-name="name"]').fill(values.name);
  await sessionModal.locator('select[data-name="kind"]').selectOption(values.kind ?? "virtual");
  await sessionModal.locator('input[type="time"]').nth(0).fill(values.startTime);
  if (values.endTime) {
    await sessionModal.locator('input[type="time"]').nth(1).fill(values.endTime);
  }
  await selectLabels(sessionModal.locator("label-selector"), values.labels ?? []);

  await sessionModal.getByRole("button", { name: "Add session" }).click();
  await expect(sessionDialog).toHaveCount(0);
};

/** Adds a ticket type through the ticketing modal and saves it. */
export const addTicketType = async (page, values) => {
  await page.locator("#add-ticket-type-button").click();

  const modal = page.locator('[data-ticketing-role="ticket-modal"]');
  await expect(modal).toBeVisible();
  await modal.locator("#ticket-title-draft").fill(values.title);
  await modal.locator("#ticket-seats-draft").fill(values.seatsTotal);
  await modal.locator("#ticket-description-draft").fill(values.description);

  await setToggleChecked(modal.locator('[data-ticket-field="active"]'), true);

  for (let index = 0; index < values.priceWindows.length; index += 1) {
    const priceWindow = values.priceWindows[index];

    if (index > 0) {
      await modal.locator('[data-ticketing-action="add-price-window"]').click();
    }

    const amountField = modal.locator('[data-ticket-window-field="amount"]').nth(index);
    await amountField.fill(priceWindow.amount);

    if (priceWindow.startsAt) {
      await modal.locator('[data-ticket-window-field="starts_at"]').nth(index).fill(priceWindow.startsAt);
    }

    if (priceWindow.endsAt) {
      await modal.locator('[data-ticket-window-field="ends_at"]').nth(index).fill(priceWindow.endsAt);
    }
  }

  await modal.locator('[data-ticketing-action="save-ticket"]').click();
  await expect(modal).toBeHidden();
};

/**
 * Creates a published event with one free ticket type that requires organizer approval for
 * attendees through the editor and reopens it from the events list. Specs that do not cover
 * event creation should use `setupApprovalRequiredEvent` from `data-graphs/events.js` instead.
 * @param {import("@playwright/test").Page} page - Organizer page with the owning group selected.
 * @param {string} eventName - Name of the new event.
 * @returns {Promise<{ eventId: string }>} Created event identifier.
 */
export const createApprovalRequiredEvent = async (page, eventName) => {
  await navigateToPath(page, "/dashboard/group?tab=events");

  const dashboardContent = page.locator("#dashboard-content");
  await expect(dashboardContent.getByText("Events", { exact: true })).toBeVisible();
  await dashboardContent.getByRole("button", { name: "Add Event" }).click();
  await expect(page.locator("#name")).toBeVisible();

  await page.locator("#name").fill(eventName);
  await page.locator("#kind_id").selectOption("virtual");
  await page.locator("#category_id").selectOption(TEST_EVENT_CATEGORY_IDS.general);
  await page.locator("#description_short").fill("A temporary approval-required event from the e2e suite.");
  await fillMarkdownEditor(
    page,
    "description",
    "A temporary approval-required event for invitation request coverage.",
  );
  await setToggleChecked(page.locator("#toggle_attendee_approval_required"), true);

  await page.locator('button[data-section="date-venue"]').click();
  await expect(page.locator('button[data-section="date-venue"]')).toHaveAttribute("data-active", "true");
  await selectTimezone(page, "UTC");
  await page.locator("#starts_at").fill(futureDate({ days: 220, hour: 10 }));
  await page.locator("#ends_at").fill(futureDate({ days: 220, hour: 12 }));
  await page.locator("#meeting_join_url").fill("https://meet.example.com/e2e-invitation-requests");

  // New events start without ticket types, and attendees can only request a spot once one exists.
  await openPaymentsSection(page);
  await addTicketType(page, {
    description: "Free admission tier.",
    priceWindows: [{ amount: "0" }],
    seatsTotal: "50",
    title: "General Admission",
  });

  const visibleAddEventButton = page.locator("#pending-changes-alert:not(.hidden) #add-event-button");
  await expect(visibleAddEventButton).toBeVisible();

  await waitForActionResponse(page, () => visibleAddEventButton.click(), {
    method: "POST",
    urlIncludes: "/dashboard/group/events/add",
    status: 201,
  });
  const eventId = await waitForEventEditorAfterSave(page);

  const publishResponse = await page.request.put(buildE2eUrl(`/dashboard/group/events/${eventId}/publish`), {
    headers: SAME_ORIGIN_HEADERS,
  });
  expect(publishResponse.ok()).toBeTruthy();

  const eventRow = await openGroupEventsTabWithEvent(page, eventName);

  await waitForActionResponse(page, () => eventRow.locator('td button[aria-label^="Edit event:"]').click(), {
    method: "GET",
    urlIncludes: `/dashboard/group/events/${eventId}/update`,
  });

  return { eventId: eventId ?? "" };
};

/** Edits an existing ticket type through the ticketing modal and saves it. */
export const editTicketType = async (page, currentTitle, values) => {
  const ticketRow = page
    .locator('#ticket-types-ui [data-ticketing-role="table-body"] tr')
    .filter({ hasText: currentTitle });
  await ticketRow.locator('[data-ticketing-action="edit-ticket"]').click();

  const modal = page.locator('[data-ticketing-role="ticket-modal"]');
  await expect(modal).toBeVisible();
  await modal.locator("#ticket-title-draft").fill(values.title);
  await modal.locator("#ticket-seats-draft").fill(values.seatsTotal);
  await modal.locator("#ticket-description-draft").fill(values.description);
  await modal.locator('[data-ticketing-action="save-ticket"]').click();
  await expect(modal).toBeHidden();
};

/** Selects automatic meeting creation and asserts the hidden request value. */
export const enableAutomaticMeetingCreation = async (page) => {
  const onlineEventDetails = page.locator("online-event-details");
  const automaticModeInput = onlineEventDetails.locator('input[type="radio"][value="automatic"]');
  const automaticModeCard = onlineEventDetails.locator('input[type="radio"][value="automatic"] + div');

  await expectAutomaticMeetingControls(page);
  await expect(automaticModeInput).toBeEnabled();

  // Click the visible mode card; the sr-only radio sits outside its label's hit area.
  await automaticModeCard.click();
  await expect(automaticModeInput).toBeChecked();

  await expect(onlineEventDetails.locator('input[type="hidden"][name="meeting_requested"]')).toHaveValue(
    "true",
  );
};

/** Verifies automatic meeting controls are visible in the online details form. */
export const expectAutomaticMeetingControls = async (page) => {
  const onlineEventDetails = page.locator("online-event-details");
  const automaticModeCard = onlineEventDetails.locator('input[type="radio"][value="automatic"] + div');

  await expect(onlineEventDetails).toBeVisible();
  await expect(automaticModeCard).toBeVisible();
  await expect(
    automaticModeCard.getByText("Create meeting automatically", {
      exact: true,
    }),
  ).toBeVisible();
};

/** Verifies manual meeting URL fields are visible in the event form. */
export const expectManualMeetingFields = async (page) => {
  await expect(page.locator("#meeting_join_url")).toBeVisible();
  await expect(page.locator("#meeting_recording_url")).toBeVisible();
};

/**
 * Verifies the label chips rendered on a session card in the sessions section.
 * @param {import("@playwright/test").Page} page - Playwright page.
 * @param {string} sessionName - Session name shown on the card.
 * @param {string[]} labelNames - Expected label names, in display order.
 */
export const expectSessionCardLabels = async (page, sessionName, labelNames) => {
  const sessionCard = page.locator("sessions-section session-card").filter({ hasText: sessionName });

  await expect(sessionCard).toHaveCount(1);
  // Overflowing chips collapse behind a counter whose tooltip lists every label.
  const labelNamesLocator = sessionCard.locator(
    "[data-session-labels-more] [data-session-label-name], [data-session-labels]:not(:has([data-session-labels-more])) [data-session-label]",
  );

  await expect(labelNamesLocator).toHaveText(labelNames);
};

/**
 * Fills the minimum add-event fields required to create a future virtual draft.
 * @param {import("@playwright/test").Page} page - Playwright page with the add-event form open.
 * @param {string} eventName - Event name.
 * @param {{ additionalOccurrences?: number, days: number, meetingUrl?: string }} options - Start
 *   offset, weekly repeats and meeting link.
 * @returns {Promise<void>}
 */
export const fillVirtualEventDraft = async (
  page,
  eventName,
  { additionalOccurrences = 0, days, meetingUrl = "https://meet.example.com/e2e-virtual-event" },
) => {
  // Fill the event details.
  await page.locator("#name").fill(eventName);
  await page.locator("#kind_id").selectOption("virtual");
  await page.locator("#category_id").selectOption(TEST_EVENT_CATEGORY_IDS.general);
  await page.locator("#description_short").fill("A temporary virtual event from the e2e suite.");
  await fillMarkdownEditor(page, "description", "A temporary virtual event created by the e2e suite.");

  // Fill the schedule and virtual meeting link.
  await page.locator('button[data-section="date-venue"]').click();
  await expect(page.locator('button[data-section="date-venue"]')).toHaveAttribute("data-active", "true");
  await selectTimezone(page, "UTC");
  await page.locator("#starts_at").fill(futureDate({ days, hour: 10 }));
  await page.locator("#ends_at").fill(futureDate({ days, hour: 12 }));
  await page.locator("#meeting_join_url").fill(meetingUrl);

  // Repeat the event weekly when a series is requested.
  if (additionalOccurrences > 0) {
    await page.locator("#recurrence_pattern").selectOption("weekly");
    await expect(page.locator("#recurrence-additional-occurrences-container")).toBeVisible();
    await page.locator("#recurrence_additional_occurrences").fill(String(additionalOccurrences));
  }
};

/**
 * Opens the add-event form from the group events dashboard.
 * @param {import("@playwright/test").Page} page - Playwright page with a selected group.
 * @returns {Promise<void>}
 */
export const openAddEventForm = async (page) => {
  await navigateToPath(page, "/dashboard/group?tab=events");
  await page.locator("#dashboard-content").getByRole("button", { name: "Add Event" }).click();
  await expect(page.locator("#name")).toBeVisible();
};

/** Opens the event details section and waits until it is active. */
export const openDetailsSection = async (page) => {
  const detailsSectionButton = page.locator('button[data-section="details"]');

  await scrollSectionButtonIntoView(detailsSectionButton);
  await detailsSectionButton.click();
  await expect(detailsSectionButton).toHaveAttribute("data-active", "true");
};

/** Opens the event labels section and waits until it is active. */
export const openLabelsSection = async (page) => {
  const labelsSectionButton = page.locator('button[data-section="labels"]');

  await scrollSectionButtonIntoView(labelsSectionButton);
  await labelsSectionButton.click();
  await expect(labelsSectionButton).toHaveAttribute("data-active", "true");
};

/** Opens the event sessions section and waits until it is active. */
export const openSessionsSection = async (page) => {
  const sessionsSectionButton = page.locator('button[data-section="sessions"]');

  await scrollSectionButtonIntoView(sessionsSectionButton);
  await sessionsSectionButton.click();
  await expect(sessionsSectionButton).toHaveAttribute("data-active", "true");
};

/**
 * Publishes the current event and waits for the reloaded editor.
 * @param {import("@playwright/test").Page} page - Playwright page with the event editor open.
 * @param {string} eventId - Event id to publish.
 * @returns {Promise<void>}
 */
export const publishCurrentEvent = async (page, eventId) => {
  await page.locator("#publish-event-button").click();
  await waitForEventEditorAfterSave(
    page,
    () => confirmAlert(page, { message: "Are you sure you wish to publish this event?" }),
    {
      eventId,
      method: "PUT",
      pathname: `/dashboard/group/events/${eventId}/publish`,
    },
  );
};

/** Removes a discount code from the ticketing summary. */
export const removeDiscountCode = async (page, code) => {
  const discountRow = page
    .locator('#discount-codes-ui [data-ticketing-role="table-body"] tr')
    .filter({ hasText: code });
  await discountRow.getByTitle("Delete").click();
  await expect(discountRow).toHaveCount(0);
};

/**
 * Selects labels by name in a label selector and waits for their chips.
 * @param {import("@playwright/test").Locator} labelSelector - `label-selector` element.
 * @param {string[]} labelNames - Label names to select.
 */
export const selectLabels = async (labelSelector, labelNames) => {
  for (const labelName of labelNames) {
    await labelSelector.getByRole("combobox").fill(labelName);
    await labelSelector.getByRole("option", { name: labelName, exact: true }).click();
    await expect(
      labelSelector.getByRole("button", { name: `Remove ${labelName}`, exact: true }),
    ).toBeVisible();
  }
};

/** Keeps automatic meeting coverage within the configured provider capacity. */
export const setAutomaticMeetingCapacity = async (page) => {
  await openPaymentsSection(page);
  await addTicketType(page, {
    description: "Default free admission tier.",
    priceWindows: [{ amount: "0" }],
    seatsTotal: "50",
    title: "General Admission",
  });
  await openDetailsSection(page);
};

/** Sets event hosts and speakers through selector APIs and asserts submitted inputs. */
export const setEventPeople = async (page, values) => {
  await page.locator('user-search-selector[field-name="hosts"]').evaluate(async (element, hosts) => {
    const hostSelector = element;

    hostSelector.selectedUsers = hosts;
    await hostSelector.updateComplete;
  }, values.hosts);
  await page
    .locator('speakers-selector[field-name-prefix="speakers"]')
    .evaluate(async (element, speakers) => {
      const speakersSelector = element;

      speakersSelector.selectedSpeakers = speakers;
      await speakersSelector.updateComplete;
    }, values.speakers);

  await expect(page.locator('user-search-selector[field-name="hosts"] input[name="hosts[]"]')).toHaveCount(
    values.hosts.length,
  );
  await expect(
    page.locator(
      'speakers-selector[field-name-prefix="speakers"] input[name^="speakers"][name$="[user_id]"]',
    ),
  ).toHaveCount(values.speakers.length);
};

/** Opens the Labels tab and sets event label names through the editor component API. */
export const setLabels = async (page, labels) => {
  await openLabelsSection(page);

  const editor = page.locator("labels-editor");
  await editor.evaluate(async (element, nextLabels) => {
    const labelsEditor = element;

    labelsEditor.setLabels?.(
      nextLabels.map((name) => ({
        color: "",
        name,
      })),
    );
    await labelsEditor.updateComplete;
  }, labels);

  // Verify the editor rendered one submitted input for each label.
  await expect(editor.locator('input[name^="labels"][name$="[name]"]')).toHaveCount(labels.length);
};

/** Sets registration questions through the editor API and asserts submitted inputs. */
export const setRegistrationQuestions = async (page, questions) => {
  const editor = page.locator("questions-editor");

  await editor.evaluate(async (element, nextQuestions) => {
    const questionsEditor = element;

    questionsEditor.questions = nextQuestions;
    await questionsEditor.updateComplete;
  }, questions);

  await expect(editor.locator('input[name^="registration_questions"][name$="[prompt]"]')).toHaveCount(
    questions.length,
  );
};

/**
 * Centers an editor section tab so the sticky site header cannot cover it.
 * @param {import("@playwright/test").Locator} sectionButton - Section tab button.
 */
const scrollSectionButtonIntoView = async (sectionButton) => {
  await sectionButton.evaluate((button) => button.scrollIntoView({ block: "center" }));
};

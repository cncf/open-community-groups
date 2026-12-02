import { expect, test } from "../../../fixtures.js";
import { queryE2eDatabase, restoreRow, snapshotRow } from "../../../database.js";
import { cleanupEventsByIds } from "../../../data-graphs/events.js";
import { TEST_EVENT_CATEGORY_IDS, TEST_MEETING_EVENTS, TEST_MEETINGS } from "../../../seed.js";
import {
  futureDate,
  navigateToPath,
  selectTimezone,
  uniqueName,
  waitForActionResponse,
} from "../../../utils.js";
import { fillMarkdownEditor } from "../../form-helpers.js";
import { setAutomaticMeetingCapacity } from "./event-form-helpers.js";
import { openEventUpdateFormByName, waitForEventEditorAfterSave } from "./helpers.js";

const MEETING_STATE_CASES = [
  {
    event: TEST_MEETING_EVENTS.error,
    expectedText: TEST_MEETINGS.errorMessage,
    name: "error",
    statusText: "Meeting not synced",
  },
  {
    event: TEST_MEETING_EVENTS.pending,
    expectedText: "We've requested a meeting for this event.",
    freshClaim: true,
    name: "in-flight",
    statusText: "Meeting not synced yet",
  },
  {
    event: TEST_MEETING_EVENTS.live,
    expectedText: TEST_MEETINGS.live.joinUrl,
    name: "synced",
    statusText: "Meeting synced",
  },
];

test.describe("group dashboard event meetings", () => {
  test("organizer can override recording urls for automatic event and session meetings", async ({
    organizerGroupPage,
  }) => {
    const eventName = uniqueName("automatic recording override");
    const sessionName = uniqueName("automatic recording session");
    const urlToken = eventName
      .replace(/[^a-z0-9]+/giu, "-")
      .replace(/^-|-$/gu, "")
      .toLowerCase();
    const eventRecordingUrl = `https://youtube.com/watch?v=event-${urlToken}`;
    const sessionRecordingUrl = `https://youtube.com/watch?v=session-${urlToken}`;
    let eventId = "";

    try {
      // Load the events list before configuring recording overrides.
      await navigateToPath(organizerGroupPage, "/dashboard/group?tab=events");

      // Target dashboard content after the events tab loads.
      const dashboardContent = organizerGroupPage.locator("#dashboard-content");
      await expect(dashboardContent.getByText("Events", { exact: true })).toBeVisible();

      // Open the event form from the dashboard list.
      await dashboardContent.getByRole("button", { name: "Add Event" }).click();
      await expect(organizerGroupPage.locator("#name")).toBeVisible();

      // Fill the core event details for the automatic meeting flow.
      await organizerGroupPage.locator("#name").fill(eventName);
      await organizerGroupPage.locator("#kind_id").selectOption("virtual");
      await organizerGroupPage.locator("#category_id").selectOption(TEST_EVENT_CATEGORY_IDS.general);
      await organizerGroupPage.locator("#description_short").fill("Automatic recording override coverage.");
      await fillMarkdownEditor(
        organizerGroupPage,
        "description",
        "Coverage for automatic event and session recording overrides.",
      );
      // Configure a meeting-safe capacity before selecting automatic recording.
      await setAutomaticMeetingCapacity(organizerGroupPage);

      // Fill the event schedule before configuring online recording.
      await organizerGroupPage.locator('button[data-section="date-venue"]').click();
      await selectTimezone(organizerGroupPage, "UTC");
      await organizerGroupPage.locator("#starts_at").fill(futureDate({ days: 300, hour: 10 }));
      await organizerGroupPage.locator("#ends_at").fill(futureDate({ days: 300, hour: 12 }));

      // Configure automatic meeting recording for the event.
      const eventOnlineDetails = organizerGroupPage.locator("#online-event-details");
      await eventOnlineDetails.locator('input[type="radio"][value="automatic"]').check({
        force: true,
      });
      const recordMeetingLabel = eventOnlineDetails.getByText("Record meeting", {
        exact: true,
      });
      const publishRecordingLabel = eventOnlineDetails.getByText("Publish recording publicly", {
        exact: true,
      });
      await expect(recordMeetingLabel).toBeVisible();
      await expect(publishRecordingLabel).toBeVisible();
      const [recordMeetingLabelBox, publishRecordingLabelBox] = await Promise.all([
        recordMeetingLabel.boundingBox(),
        publishRecordingLabel.boundingBox(),
      ]);
      if (!recordMeetingLabelBox || !publishRecordingLabelBox) {
        throw new Error("Recording visibility controls should be visible.");
      }
      expect(publishRecordingLabelBox.y).toBeGreaterThan(recordMeetingLabelBox.y);

      // Toggle public recording publication for the event.
      const eventRecordingPublishedInput = eventOnlineDetails.locator(
        'input[type="hidden"][name="meeting_recording_published"]',
      );
      const eventRecordingPublishedControl = eventOnlineDetails.locator("label", {
        hasText: "Publish recording publicly",
      });
      const eventRecordingPublishedToggle = eventOnlineDetails.getByLabel("Publish recording publicly");
      await expect(eventRecordingPublishedInput).toHaveValue("false");
      await expect(eventRecordingPublishedToggle).not.toBeChecked();
      await eventRecordingPublishedControl.click();
      await expect(eventRecordingPublishedToggle).toBeChecked();
      await expect(eventRecordingPublishedInput).toHaveValue("true");

      // Fill the event recording override URL.
      await eventOnlineDetails
        .locator('input[type="url"][placeholder="https://youtube.com/watch?v=..."]')
        .fill(eventRecordingUrl);

      // Add a session with its own automatic recording override.
      await organizerGroupPage.locator('button[data-section="sessions"]').click();
      const sessionsSection = organizerGroupPage.locator("sessions-section");
      const addSessionButton = sessionsSection.getByRole("button", {
        name: "Add session",
      });
      await expect(addSessionButton).toBeVisible();
      await addSessionButton.click();

      // Fill the session details inside the session modal.
      const sessionModal = organizerGroupPage.locator("session-form-modal");
      const sessionDialog = sessionModal.locator('[role="dialog"]');
      await expect(sessionDialog).toBeVisible();
      await sessionModal.locator('input[data-name="name"]').fill(sessionName);
      await sessionModal.locator('select[data-name="kind"]').selectOption("virtual");
      await sessionModal.locator('input[type="time"]').nth(0).fill("10:30");
      await sessionModal.locator('input[type="time"]').nth(1).fill("11:30");

      // Configure automatic meeting recording for the session.
      const sessionOnlineDetails = sessionModal.locator("online-event-details");
      await expect(sessionOnlineDetails).toHaveAttribute("kind", "virtual");
      await expect(sessionOnlineDetails).toHaveAttribute(
        "starts-at",
        `${futureDate({ days: 300, hour: 10 }).slice(0, 11)}10:30`,
      );
      await expect(sessionOnlineDetails).toHaveAttribute(
        "ends-at",
        `${futureDate({ days: 300, hour: 12 }).slice(0, 11)}11:30`,
      );
      await sessionOnlineDetails.getByText("Create meeting automatically", { exact: true }).click();
      await expect(sessionOnlineDetails.getByText("Meeting provider", { exact: true })).toBeVisible();
      const sessionRecordingPublishedInput = sessionOnlineDetails.locator(
        'input[type="hidden"][name="sessions[0][meeting_recording_published]"]',
      );
      const sessionRecordingPublishedControl = sessionOnlineDetails.locator("label", {
        hasText: "Publish recording publicly",
      });
      const sessionRecordingPublishedToggle = sessionOnlineDetails.getByLabel("Publish recording publicly");
      await expect(sessionRecordingPublishedInput).toHaveValue("false");
      await expect(sessionRecordingPublishedToggle).not.toBeChecked();
      await sessionRecordingPublishedControl.click();
      await expect(sessionRecordingPublishedToggle).toBeChecked();
      await expect(sessionRecordingPublishedInput).toHaveValue("true");

      // Fill the session recording override and save the session.
      await sessionOnlineDetails
        .locator('input[type="url"][placeholder="https://youtube.com/watch?v=..."]')
        .fill(sessionRecordingUrl);
      await sessionModal.getByRole("button", { name: "Add session" }).click();
      await expect(sessionDialog).toBeHidden();
      await expect(
        sessionsSection.locator('input[name="sessions[0][meeting_recording_published]"]'),
      ).toHaveValue("true");

      // Target the visible submit button after pending changes appear.
      const visibleAddEventButton = organizerGroupPage.locator(
        "#pending-changes-alert:not(.hidden) #add-event-button",
      );
      await expect(visibleAddEventButton).toBeVisible();

      // Create the event and wait for the POST response.
      await waitForActionResponse(organizerGroupPage, () => visibleAddEventButton.click(), {
        method: "POST",
        urlIncludes: "/dashboard/group/events/add",
        status: 201,
      });

      // Verify event recording values persisted on the update page.
      eventId = await waitForEventEditorAfterSave(organizerGroupPage);

      // Open date and venue details before checking event recording fields.
      await organizerGroupPage.locator('button[data-section="date-venue"]').click();
      await expect(
        eventOnlineDetails.locator('input[type="url"][placeholder="https://youtube.com/watch?v=..."]'),
      ).toHaveValue(eventRecordingUrl);
      await expect(eventOnlineDetails.getByLabel("Publish recording publicly")).toBeChecked();
      await expect(eventRecordingPublishedInput).toHaveValue("true");

      // Reopen the session and verify session recording values persisted.
      await organizerGroupPage.locator('button[data-section="sessions"]').click();
      const sessionCard = organizerGroupPage.locator("session-card").filter({
        hasText: sessionName,
      });
      await expect(sessionCard).toBeVisible();
      await sessionCard.getByRole("button", { name: "Edit", exact: true }).click();

      // Verify the reopened session keeps recording override values.
      await expect(sessionDialog).toBeVisible();
      const reopenedSessionOnlineDetails = sessionModal.locator("online-event-details");
      await expect(
        reopenedSessionOnlineDetails.locator(
          'input[type="url"][placeholder="https://youtube.com/watch?v=..."]',
        ),
      ).toHaveValue(sessionRecordingUrl);
      await expect(reopenedSessionOnlineDetails.getByLabel("Publish recording publicly")).toBeChecked();
      await expect(
        reopenedSessionOnlineDetails.locator(
          'input[type="hidden"][name="sessions[0][meeting_recording_published]"]',
        ),
      ).toHaveValue("true");
      await sessionModal.getByRole("button", { name: "Cancel" }).click();
      await expect(sessionDialog).toBeHidden();
    } finally {
      // Delete the temporary meeting event if it was created.
      if (eventId) {
        cleanupEventsByIds([eventId]);
      }
    }
  });

  test("organizer keeps a synced automatic meeting while the schedule exceeds meeting limits", async ({
    organizerGroupPage,
  }) => {
    const event = TEST_MEETING_EVENTS.error;

    // Record update requests so blocked saves can be verified.
    const updateRequests = [];
    organizerGroupPage.on("request", (request) => {
      if (
        request.method() === "PUT" &&
        request.url().includes(`/dashboard/group/events/${event.id}/update`)
      ) {
        updateRequests.push(request.url());
      }
    });

    // Open the synced automatic meeting event on its date and venue section.
    const onlineEventDetails = await openMeetingEventEditor(organizerGroupPage, event);
    const automaticModeInput = onlineEventDetails.locator('input[type="radio"][value="automatic"]');
    const endsAtInput = organizerGroupPage.locator("#ends_at");
    const alertDialog = organizerGroupPage.locator(".swal2-popup");
    const initialEndsAt = await endsAtInput.inputValue();
    const overLimitEndsAt = shiftDateTimeValue(initialEndsAt, { days: 3 });

    // An over-limit schedule keeps automatic mode and explains the requirement.
    await endsAtInput.fill(overLimitEndsAt);
    await endsAtInput.blur();
    await expect(onlineEventDetails).toContainText("Duration must be 5-720 minutes.");
    await expect(automaticModeInput).toBeChecked();
    await expect(automaticModeInput).toBeDisabled();
    await expect(alertDialog).toBeHidden();

    // Saving is blocked before any update request is sent.
    await organizerGroupPage.locator("#pending-changes-alert:not(.hidden) #update-event-button").click();
    await expect(alertDialog).toContainText("Automatic meetings must last between 5 and 720 minutes");
    await alertDialog.getByRole("button", { name: "OK" }).click();
    await expect(alertDialog).toBeHidden();
    expect(updateRequests).toEqual([]);

    // Restoring a valid schedule makes automatic mode available again.
    await endsAtInput.fill(initialEndsAt);
    await endsAtInput.blur();
    await expect(onlineEventDetails).not.toContainText("Duration must be 5-720 minutes.");
    await expect(automaticModeInput).toBeEnabled();
    await expect(automaticModeInput).toBeChecked();
  });

  for (const meetingState of MEETING_STATE_CASES) {
    test(`organizer sees ${meetingState.name} automatic meeting state`, async ({
      organizerGroupPage,
      owned,
    }) => {
      // The meetings worker marks claims older than 15 minutes as unknown, so restart the claim.
      if (meetingState.freshClaim) {
        owned.track(snapshotRow({ key: { event_id: meetingState.event.id }, table: "event" }), restoreRow);
        restartMeetingSyncClaim(meetingState.event.id);
      }

      // Open the seeded event editor on the section that owns online meeting state.
      const onlineEventDetails = await openMeetingEventEditor(organizerGroupPage, meetingState.event);

      // Verify the automatic meeting status and details match the persisted sync state.
      await expect(onlineEventDetails.getByText(meetingState.statusText, { exact: true })).toBeVisible();
      await expect(
        onlineEventDetails.getByText(meetingState.expectedText, {
          exact: false,
        }),
      ).toBeVisible();

      // Verify live meetings expose their join link.
      if (meetingState.event === TEST_MEETING_EVENTS.live) {
        await expect(
          onlineEventDetails.getByRole("link", {
            name: TEST_MEETINGS.live.joinUrl,
          }),
        ).toHaveAttribute("href", TEST_MEETINGS.live.joinUrl);
      }
    });
  }

  test("organizer can retry a failed automatic event meeting sync", async ({ organizerGroupPage, owned }) => {
    const event = TEST_MEETING_EVENTS.error;
    owned.track(snapshotRow({ key: { event_id: event.id }, table: "event" }), restoreRow);

    // Open the failed automatic meeting event and trigger a manual retry.
    const onlineEventDetails = await openMeetingEventEditor(organizerGroupPage, event);
    const retryButton = onlineEventDetails.getByRole("button", { name: "Retry sync" });
    await expect(retryButton).toBeVisible();

    await waitForActionResponse(organizerGroupPage, () => retryButton.click(), {
      method: "PUT",
      status: 204,
      urlIncludes: `/dashboard/group/events/${event.id}/meeting/retry`,
    });

    // Verify the status transitions to pending without marking the event form dirty.
    await expect(onlineEventDetails.getByText("Meeting not synced yet", { exact: true })).toBeVisible();
    await expect(retryButton).toBeHidden();
    await expect(organizerGroupPage.locator("#pending-changes-alert")).toBeHidden();
  });

  test("organizer can retry a failed automatic session meeting sync", async ({
    organizerGroupPage,
    owned,
  }) => {
    const event = TEST_MEETING_EVENTS.error;
    const sessionId = "55555555-5555-5555-5555-555555559946";
    const sessionName = uniqueName("failed session meeting");

    // Seed an upcoming session with a terminal meeting sync error on the event.
    insertFailedSessionMeeting(event.id, sessionId, sessionName);
    owned.track(sessionId, (id) => {
      queryE2eDatabase(`delete from session where session_id = '${id}';`);
    });

    // Open the event editor on the sessions tab and edit the failed session.
    await openMeetingEventEditor(organizerGroupPage, event);
    await organizerGroupPage.locator('button[data-section="sessions"]').click();
    const sessionCard = organizerGroupPage.locator("session-card").filter({ hasText: sessionName });
    await expect(sessionCard).toBeVisible();
    await sessionCard.getByRole("button", { name: "Edit", exact: true }).click();

    // Retry the failed session meeting sync inside the modal.
    const sessionModal = organizerGroupPage.locator("session-form-modal");
    const sessionOnlineDetails = sessionModal.locator("online-event-details");
    const retryButton = sessionOnlineDetails.getByRole("button", { name: "Retry sync" });
    await expect(retryButton).toBeVisible();

    await waitForActionResponse(organizerGroupPage, () => retryButton.click(), {
      method: "PUT",
      status: 204,
      urlIncludes: `/dashboard/group/events/${event.id}/sessions/${sessionId}/meeting/retry`,
    });

    // Verify the modal status updates and stays pending when reopened without saving.
    await expect(sessionOnlineDetails.getByText("Meeting not synced yet", { exact: true })).toBeVisible();
    await expect(retryButton).toBeHidden();
    await sessionModal.getByRole("button", { name: "Cancel" }).click();
    await expect(organizerGroupPage.locator("#pending-changes-alert")).toBeHidden();

    await sessionCard.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(sessionOnlineDetails.getByText("Meeting not synced yet", { exact: true })).toBeVisible();
    await expect(sessionOnlineDetails.getByRole("button", { name: "Retry sync" })).toBeHidden();
  });
});

/** Inserts an upcoming virtual session with a failed automatic meeting sync. */
const insertFailedSessionMeeting = (eventId, sessionId, sessionName) => {
  queryE2eDatabase(`
    insert into session (
      session_id,
      event_id,
      name,
      session_kind_id,
      starts_at,
      ends_at,
      meeting_provider_id,
      meeting_requested,
      meeting_in_sync,
      meeting_error
    )
    select
      '${sessionId}',
      e.event_id,
      '${sessionName}',
      'virtual',
      e.starts_at + interval '15 minutes',
      e.starts_at + interval '45 minutes',
      'zoom',
      true,
      true,
      'The meeting provider is currently unavailable.'
    from event e
    where e.event_id = '${eventId}';
  `);
};

/** Shifts a UTC datetime-local input value by whole days. */
const shiftDateTimeValue = (value, { days }) => {
  const date = new Date(`${value}:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 16);
};

/** Opens the meeting event editor and returns the online details section. */
const openMeetingEventEditor = async (page, event) => {
  await navigateToPath(page, "/dashboard/group?tab=events&events_tab=upcoming&limit=100");
  await expect(page.locator("#upcoming-content")).toBeVisible();
  await openEventUpdateFormByName(page, event.name, event.id);

  const dateVenueSectionButton = page.locator('button[data-section="date-venue"]');
  await dateVenueSectionButton.click();
  await expect(dateVenueSectionButton).toHaveAttribute("data-active", "true");

  const onlineEventDetails = page.locator("#online-event-details");
  await expect(onlineEventDetails).toBeVisible();
  await expect(onlineEventDetails.locator('input[type="radio"][value="automatic"]')).toBeChecked();
  return onlineEventDetails;
};

/**
 * Puts a seeded automatic meeting event back into a just-claimed, in-flight sync state.
 * @param {string} eventId - Seeded event with an automatic meeting.
 */
const restartMeetingSyncClaim = (eventId) => {
  queryE2eDatabase(`
    update event
    set
      meeting_error = null,
      meeting_in_sync = false,
      meeting_provider_host_user = null,
      meeting_sync_claimed_at = current_timestamp
    where event_id = '${eventId}';
  `);
};

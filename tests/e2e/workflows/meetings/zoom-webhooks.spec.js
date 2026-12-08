import { expect, test } from "../../fixtures.js";
import { restoreMeetingRecordings, snapshotMeetingRecordings } from "../../data-graphs/events.js";
import { queryE2eDatabaseRows, restoreRow, snapshotRow } from "../../database.js";
import { TEST_COMMUNITY_NAME, TEST_GROUP_SLUG, TEST_MEETING_EVENTS, TEST_MEETINGS } from "../../seed.js";
import { navigateToEvent } from "../../utils.js";
import { postZoom, WEBHOOK_SECRETS } from "../../webhooks.js";
import {
  openEventUpdateFormByName,
  waitForEventEditorAfterSave,
} from "../../dashboard/group/events/helpers.js";

const ZOOM_RECORDING_EVENT = TEST_MEETING_EVENTS.recording;

const ZOOM_RECORDING_MEETING = TEST_MEETINGS.recording;

test.describe("Zoom meeting webhooks", () => {
  test("stores recording URLs once and exposes the reviewed public recording", async ({
    organizerGroupPage,
    page,
    request,
  }) => {
    const recordingBody = {
      event: "recording.completed",
      payload: {
        object: {
          id: Number(ZOOM_RECORDING_MEETING.providerMeetingId),
          share_url: ZOOM_RECORDING_MEETING.webhookRecordingUrl,
        },
      },
    };

    // Snapshot the seeded meeting and event rows the webhooks and the editor save change.
    const eventSnapshot = snapshotRow({ key: { event_id: ZOOM_RECORDING_EVENT.id }, table: "event" });
    const meetingSnapshot = snapshotMeetingRecordings({ meetingId: ZOOM_RECORDING_MEETING.id });

    try {
      // Deliver the signed recording webhook and verify the raw provider URL is persisted.
      const firstResponse = await postZoom(request, {
        body: recordingBody,
        secret: WEBHOOK_SECRETS.zoom,
      });
      expect(firstResponse.status()).toBe(200);
      await expect(firstResponse).toBeOK();
      expect(readRecordingUrls()).toEqual([ZOOM_RECORDING_MEETING.webhookRecordingUrl]);

      // Re-deliver the same webhook and verify the database function deduplicates the URL.
      const duplicateResponse = await postZoom(request, {
        body: recordingBody,
        secret: WEBHOOK_SECRETS.zoom,
      });
      expect(duplicateResponse.status()).toBe(200);
      await expect(duplicateResponse).toBeOK();
      expect(readRecordingUrls()).toEqual([ZOOM_RECORDING_MEETING.webhookRecordingUrl]);

      // Open the organizer editor for the past event and verify the raw URL is listed.
      await openPastMeetingEventEditor(organizerGroupPage, ZOOM_RECORDING_EVENT);
      const onlineEventDetails = organizerGroupPage.locator("#online-event-details");
      await expect(
        onlineEventDetails.locator('input[aria-label="Original provider recording 1"]'),
      ).toHaveValue(ZOOM_RECORDING_MEETING.webhookRecordingUrl);

      // Review the raw URL into the final public recording field and publish it.
      await onlineEventDetails
        .locator('input[type="url"][placeholder="https://youtube.com/watch?v=..."]')
        .fill(ZOOM_RECORDING_MEETING.webhookRecordingUrl);
      const publishRecordingToggle = onlineEventDetails.getByLabel("Publish recording publicly");
      await expect(publishRecordingToggle).not.toBeChecked();
      await onlineEventDetails.locator("label", { hasText: "Publish recording publicly" }).click();
      await expect(publishRecordingToggle).toBeChecked();
      await waitForEventEditorAfterSave(
        organizerGroupPage,
        () => organizerGroupPage.locator("#update-event-button").click(),
        {
          eventId: ZOOM_RECORDING_EVENT.id,
          method: "PUT",
          urlIncludes: `/dashboard/group/events/${ZOOM_RECORDING_EVENT.id}/update`,
        },
      );

      // Verify the public event page exposes only the reviewed final recording link.
      await navigateToEvent(page, TEST_COMMUNITY_NAME, TEST_GROUP_SLUG, ZOOM_RECORDING_EVENT.slug);
      await expect(page.getByRole("link", { name: "View recording" })).toHaveAttribute(
        "href",
        ZOOM_RECORDING_MEETING.webhookRecordingUrl,
      );
    } finally {
      // Restore the seeded recording fixture.
      restoreMeetingRecordings(meetingSnapshot);
      restoreRow(eventSnapshot);
    }
  });
});

/** Opens the past meeting event editor and its date-venue section. */
const openPastMeetingEventEditor = async (page, event) => {
  await openEventUpdateFormByName(page, event.name, event.id, { eventsTab: "past" });

  const dateVenueSectionButton = page.locator('button[data-section="date-venue"]');
  await dateVenueSectionButton.click();
  await expect(dateVenueSectionButton).toHaveAttribute("data-active", "true");
};

/** Returns recording URLs from the meeting table for the Zoom fixture. */
const readRecordingUrls = () => {
  const rows = queryE2eDatabaseRows(`
    select unnest(recording_urls)
    from meeting
    where meeting_id = '${ZOOM_RECORDING_MEETING.id}'
    order by 1;
  `);

  return rows.map(([recordingUrl]) => recordingUrl);
};

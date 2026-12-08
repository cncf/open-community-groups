import { expect, test } from "../../fixtures.js";
import { installFakeQrScanner } from "../../dashboard/group/check-in/helpers.js";
import { cleanupEventEnrollment } from "../../data-graphs/invitations.js";
import {
  TEST_COMMUNITY_NAME,
  TEST_EVENT_IDS,
  TEST_EVENT_SLUGS,
  TEST_GROUP_IDS,
  TEST_GROUP_SLUGS,
  TEST_USER_IDS,
} from "../../seed.js";
import {
  dismissProfileCompletionPrompt,
  getAttendButton,
  getLeaveButton,
  waitForAttendanceState,
} from "../../site/event/helpers.js";
import { navigateToEvent, navigateToPath, waitForActionResponse } from "../../utils.js";

const USER_CHECK_IN_PATH = "/dashboard/user?tab=check-in";

test.describe("event attendance workflow", () => {
  test("organizer can check in an attendee from the attendees tab @smoke", async ({
    member2Page,
    notifications,
    organizerGroupPage,
    owned,
  }) => {
    // Remove the attendance the member creates.
    owned.defer(() =>
      cleanupEventEnrollment({ eventId: TEST_EVENT_IDS.alpha.one, userId: TEST_USER_IDS.member2 }),
    );

    // Load the public event page before creating attendance.
    await navigateToEvent(
      member2Page,
      TEST_COMMUNITY_NAME,
      TEST_GROUP_SLUGS.community1.alpha,
      TEST_EVENT_SLUGS.alpha[0],
    );

    // Find the attend button.
    const attendButton = getAttendButton(member2Page);
    const leaveButton = getLeaveButton(member2Page);

    // Attend the event as a member.
    await expect(attendButton).toContainText("Attend event");

    // Attend and verify only the welcome notification is enqueued.
    const attendCheckpoint = notifications.checkpoint();
    await waitForActionResponse(member2Page, () => attendButton.click(), {
      method: "POST",
      urlIncludes: `/event/${TEST_EVENT_IDS.alpha.one}/attend`,
    });
    notifications.expectNew([{ kind: "event-welcome", userIds: [TEST_USER_IDS.member2] }], {
      since: attendCheckpoint,
    });

    // Assert the expected text is rendered.
    await expect(leaveButton).toContainText("Cancel attendance");

    // Load the group events dashboard as the organizer.
    await navigateToPath(organizerGroupPage, "/dashboard/group?tab=events");

    // Find the event row.
    const eventRow = organizerGroupPage.locator("tr", {
      hasText: "Upcoming In-Person Event",
    });
    await expect(eventRow).toBeVisible();

    // Open the event update form before switching to attendees.
    await waitForActionResponse(
      organizerGroupPage,
      () => eventRow.locator('td button[aria-label="Edit event: Upcoming In-Person Event"]').click(),
      {
        method: "GET",
        urlIncludes: `/dashboard/group/events/${TEST_EVENT_IDS.alpha.one}/update`,
      },
    );

    // Load the attendees tab for the event.
    await waitForActionResponse(
      organizerGroupPage,
      () => organizerGroupPage.locator('button[data-section="attendees"]').click(),
      {
        method: "GET",
        urlIncludes: `/dashboard/group/events/${TEST_EVENT_IDS.alpha.one}/attendees`,
      },
    );

    // Target the attendee check-in toggle.
    const attendeesContent = organizerGroupPage.locator("#attendees-content");
    const attendeeRow = attendeesContent.locator("tr", {
      hasText: "E2E Member Two",
    });
    const checkInToggle = attendeeRow.locator(".check-in-toggle");

    // Assert the attendees table lists the public attendee.
    await expect(attendeesContent.getByRole("table", { name: "Attendees list" })).toBeVisible();
    await expect(attendeeRow).toBeVisible();
    await expect(checkInToggle).toBeEnabled();

    // Check in the attendee from the attendees tab.
    await waitForActionResponse(organizerGroupPage, () => attendeeRow.locator("label").click(), {
      method: "POST",
      urlIncludes: `/dashboard/group/events/${TEST_EVENT_IDS.alpha.one}/attendees/${TEST_USER_IDS.member2}/check-in`,
    });

    // The attendee row reflects the saved interaction and check-in sends no notification.
    await expect(checkInToggle).toBeChecked();
    await expect(checkInToggle).toBeDisabled();
    notifications.expectNew([{ kind: "event-welcome", userIds: [TEST_USER_IDS.member2] }], {
      since: attendCheckpoint,
    });

    // Verify the attendee dashboard removes the event from pending check-in.
    await navigateToPath(member2Page, USER_CHECK_IN_PATH);
    const attendeeEvent = member2Page.locator("[data-user-check-in-open]", {
      hasText: "Upcoming In-Person Event",
    });
    await expect(attendeeEvent).toHaveCount(0);
  });

  test("attendee RSVPs and is scanned in from phones @mobile", async ({
    checkInManagerGroupPage,
    member2Page,
    notifications,
    owned,
  }) => {
    // Own an upcoming free event; its cleanup removes the attendance the member creates.
    const event = owned.event({ groupId: TEST_GROUP_IDS.community1.alpha });

    // Attend from the phone action bar.
    await navigateToEvent(member2Page, TEST_COMMUNITY_NAME, TEST_GROUP_SLUGS.community1.alpha, event.slug);
    await waitForAttendanceState(member2Page);
    const attendButton = getAttendButton(member2Page);
    await expect(attendButton).toContainText("Attend event");
    await expect(attendButton).toBeInViewport({ ratio: 1 });
    await waitForActionResponse(member2Page, () => attendButton.click(), {
      method: "POST",
      pathname: `/${TEST_COMMUNITY_NAME}/event/${event.eventId}/attend`,
      status: 200,
    });
    notifications.expectNew([{ kind: "event-welcome", userIds: [TEST_USER_IDS.member2] }]);
    await dismissProfileCompletionPrompt(member2Page);
    await expect(getLeaveButton(member2Page)).toContainText("Cancel attendance");

    // Open the new credential from the attendee's phone check-in view.
    await navigateToPath(member2Page, USER_CHECK_IN_PATH);
    const credentialCard = member2Page.locator("[data-user-check-in-open]", { hasText: event.name });
    await credentialCard.click();
    const credentialSheet = member2Page.locator("#user-check-in-modal");
    await expect(credentialSheet.getByRole("heading", { name: event.name })).toBeVisible();
    await expect(credentialSheet.locator("#user-check-in-qr-image")).toHaveAttribute(
      "src",
      `/dashboard/user/check-in/${event.eventId}/qr-code`,
    );
    await expect(credentialSheet.locator("#user-check-in-qr-image")).toBeVisible();

    // Open the organizer's phone scanner for the event, with a fake camera.
    await installFakeQrScanner(checkInManagerGroupPage);
    await navigateToPath(checkInManagerGroupPage, "/dashboard/group?tab=check-in");
    await checkInManagerGroupPage.locator("[data-group-check-in-open]", { hasText: event.name }).click();
    const scanner = checkInManagerGroupPage.locator("#group-check-in-scanner-modal");
    await expect(scanner.getByText("Hold an attendee QR code inside the frame.")).toBeVisible();

    // Decode the QR code the attendee's sheet shows with the app's own QR library, and scan it. The
    // library finds no code in the SVG image itself, so it reads the image drawn on a canvas.
    const scannedCode = await credentialSheet.locator("#user-check-in-qr-image").evaluate(async (image) => {
      const { default: QrScanner } = await import("/static/vendor/js/qr-scanner.min.js");
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext("2d").drawImage(image, 0, 0);
      const { data } = await QrScanner.scanImage(canvas, { returnDetailedScanResult: true });
      return data;
    });
    await waitForActionResponse(
      checkInManagerGroupPage,
      () =>
        checkInManagerGroupPage.evaluate(
          (data) => window.__OCG_E2E_QR_SCANNER__.last.onDecode({ data }),
          scannedCode,
        ),
      {
        method: "POST",
        pathname: `/dashboard/group/events/${event.eventId}/check-ins/scan`,
        status: 200,
      },
    );
    await expect(scanner.getByText("Checked in", { exact: true })).toBeVisible();
    await expect(scanner.getByText(/E2E Member Two/u)).toBeVisible();

    // Verify the attendee's check-in view drops the used credential.
    await member2Page.reload();
    await expect(member2Page.getByRole("heading", { name: "Check-In" })).toBeVisible();
    await expect(credentialCard).toHaveCount(0);
  });
});

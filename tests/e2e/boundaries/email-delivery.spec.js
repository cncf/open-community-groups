import {
  cleanupTemporaryUser,
  deleteUserByUsername,
  setupTemporaryUser,
  TEMP_PASSWORD,
} from "../data-graphs/users.js";
import { countTemplateDataWithLink } from "../notifications.js";
import { TEST_COMMUNITY_NAME, TEST_GROUP_IDS, TEST_GROUP_NAMES, TEST_GROUP_SLUGS } from "../seed.js";
import {
  dismissProfileCompletionPrompt,
  getAttendButton,
  getLeaveButton,
  waitForAttendanceState,
} from "../site/event/helpers.js";
import {
  buildAuthUser,
  buildE2eUrl,
  logInWithSeededUser,
  navigateToEvent,
  navigateToPath,
  waitForActionResponse,
} from "../utils.js";
import { logInWithEmail, signUpWithEmail } from "../workflows/auth/helpers.js";
import { expect, test } from "./fixtures.js";
import { readEmails } from "./mailbox.js";

// Emails the server really delivers. The default stack points SMTP at a closed port, and its
// specs read links and codes from the database; here the server delivers over STARTTLS to the
// SMTP capture server of the stack (smtp-capture.js), and each test follows what its recipient
// gets: the link in the email, or its calendar attachment. Every recipient is an account the
// test owns, so an email belongs to one test and one repetition.

// The delivery workers look for new notifications every 15 seconds (PAUSE_ON_DELIVERY_NONE in
// ocg-server/src/services/notifications.rs), so an email can take that long to arrive.
const DELIVERY_TIMEOUT_MS = 25_000;
// Sender of config/server-boundaries.yml.
const FROM_ADDRESS = "noreply@test.com";
// Style sheets of an email, whose braces are not template syntax.
const STYLE_BLOCK_PATTERN = /<style[\s\S]*?<\/style>/gu;
// Template syntax that would reach the recipient if a placeholder was not rendered.
const TEMPLATE_SYNTAX_PATTERN = /\{\{|\}\}|\{%|%\}|\{#|#\}/u;

/**
 * Reads the first link of an email that leads to a path of the server.
 * @param {import("./mailbox.js").Email} email - Delivered email.
 * @param {string} pathPrefix - Start of the path, such as `/reset-password/`.
 * @returns {URL} Link, which the server built from its base URL.
 */
const readServerLink = (email, pathPrefix) => {
  // Only absolute links can lead to the server; anything else in an `href` is skipped.
  const links = [...email.html.matchAll(/\shref="([^"]+)"/gu)]
    .filter(([, href]) => URL.canParse(href))
    .map(([, href]) => new URL(href));
  const link = links.find(({ pathname }) => pathname.startsWith(pathPrefix));

  expect(link, `a link to ${pathPrefix} in the email`).toBeDefined();
  expect(link.origin).toBe(new URL(buildE2eUrl("/")).origin);

  return link;
};

/**
 * Waits until the only notification of the test is recorded as delivered, so nothing is in flight
 * when the fixtures remove its row, then reads the email its recipient got and verifies its
 * sender, subject and rendered body. The SMTP server stores a message before it accepts it, so
 * the email is there once the delivery is recorded.
 * @param {{ list: () => Array<{ deliveryStatus: string, kind: string }> }} notifications -
 *   Notifications fixture.
 * @param {{ kind: string, subject: string, to: string }} expected - Notification kind, subject
 *   and recipient address.
 * @returns {Promise<import("./mailbox.js").Email>} Delivered email, the only one to that address.
 */
const waitForEmail = async (notifications, { kind, subject, to }) => {
  await expect
    .poll(() => notifications.list().map((row) => `${row.kind}: ${row.deliveryStatus}`), {
      message: `Timed out waiting for the delivery of the ${kind} notification`,
      timeout: DELIVERY_TIMEOUT_MS,
    })
    .toEqual([`${kind}: processed`]);

  const emails = readEmails(to);
  expect(emails).toHaveLength(1);
  const [email] = emails;
  expect(email.from).toBe(FROM_ADDRESS);
  expect(email.recipients).toEqual([to]);
  expect(email.subject).toBe(subject);
  expect(email.html).toContain("</html>");
  expect(email.html.replace(STYLE_BLOCK_PATTERN, "")).not.toMatch(TEMPLATE_SYNTAX_PATTERN);

  return email;
};

test.describe("email delivery", () => {
  // Each test waits for one delivery, which alone can take half of the default budget.
  test.describe.configure({ timeout: 60_000 });

  test("an attendance confirmation carries the event and its calendar entry", async ({
    notifications,
    owned,
    page,
  }) => {
    // Own the attendee and an upcoming free event, whose cleanup removes the attendance.
    const user = owned.track(setupTemporaryUser({ label: "attendee" }), ({ userId }) =>
      cleanupTemporaryUser(userId),
    );
    const event = owned.event({ groupId: TEST_GROUP_IDS.community1.alpha });
    const groupSlug = TEST_GROUP_SLUGS.community1.alpha;
    const eventPath = `/${TEST_COMMUNITY_NAME}/group/${groupSlug}/event/${event.slug}`;

    // Attend the event from its page.
    await logInWithSeededUser(page, { password: TEMP_PASSWORD, username: user.username });
    await navigateToEvent(page, TEST_COMMUNITY_NAME, groupSlug, event.slug);
    await waitForAttendanceState(page);
    await waitForActionResponse(page, () => getAttendButton(page).click(), {
      method: "POST",
      pathname: `/${TEST_COMMUNITY_NAME}/event/${event.eventId}/attend`,
      status: 200,
    });
    await dismissProfileCompletionPrompt(page);
    await expect(getLeaveButton(page)).toContainText("Cancel attendance");

    // Verify the confirmation names the event and links to its page.
    const email = await waitForEmail(notifications, {
      kind: "event-welcome",
      subject: `[${TEST_GROUP_NAMES.alpha}] Welcome to the event`,
      to: user.email,
    });
    expect(email.html).toContain(event.name);
    expect(readServerLink(email, eventPath).pathname).toBe(eventPath);

    // Verify the attached calendar entry describes the same event.
    expect(email.attachments).toHaveLength(1);
    const [calendar] = email.attachments;
    expect(calendar.contentType).toBe("text/calendar");
    expect(calendar.filename).toBe(`event-${event.slug}.ics`);
    // A long line continues on the next one after a line break and a space or tab (RFC 5545, 3.1).
    const lines = calendar.content
      .replace(/\r\n[ \t]/gu, "")
      .trimEnd()
      .split("\r\n");
    expect(lines.at(0)).toBe("BEGIN:VCALENDAR");
    expect(lines.at(-1)).toBe("END:VCALENDAR");
    expect(lines).toEqual(
      expect.arrayContaining([
        "BEGIN:VEVENT",
        "STATUS:CONFIRMED",
        `SUMMARY:${event.name}`,
        `UID:${event.eventId}`,
        `URL:${buildE2eUrl(eventPath)}`,
        "END:VEVENT",
      ]),
    );
    expect(lines.filter((line) => /^DT(?:START|END)[;:]/u.test(line))).toHaveLength(2);
  });

  test("a password reset email carries the link that sets a new password", async ({
    notifications,
    owned,
    page,
  }) => {
    // Own a verified account that forgot its password.
    const user = owned.track(setupTemporaryUser({ label: "reset" }), ({ userId }) =>
      cleanupTemporaryUser(userId),
    );
    const newPassword = "ResetPassword456!";

    // Ask for a reset link.
    await navigateToPath(page, "/forgot-password");
    await page.getByLabel("Email Address").fill(user.email);
    await page.getByRole("button", { name: "Send Reset Link" }).click();
    await expect(page).toHaveURL(/\/log-in$/);

    // Read the link from the email, and verify the delivery removed its token from the queue.
    const email = await waitForEmail(notifications, {
      kind: "password-reset",
      subject: "Reset your password",
      to: user.email,
    });
    const link = readServerLink(email, "/reset-password/");
    expect(notifications.list().map(({ templateData }) => templateData)).toEqual([null]);
    expect(countTemplateDataWithLink(link.href)).toBe(0);

    // Set a new password through the link.
    await navigateToPath(page, link.pathname);
    await expect(page.getByRole("heading", { name: "Reset Password" })).toBeVisible();
    await page.getByLabel("New Password").fill(newPassword);
    await page.getByLabel("Confirm Password").fill(newPassword);
    await waitForActionResponse(page, () => page.getByRole("button", { name: "Reset Password" }).click(), {
      method: "POST",
      pathname: link.pathname,
      settle: false,
      status: 303,
    });
    await expect(
      page.getByText("Your password has been reset. You can now log in with your new password.", {
        exact: true,
      }),
    ).toBeVisible();

    // Verify the new password logs in.
    await logInWithSeededUser(page, { password: newPassword, username: user.username });
    await expect(page.locator('#user-dropdown-button[data-logged-in="true"]')).toBeVisible();
  });

  test("a sign-up email carries the link that verifies the account", async ({
    notifications,
    owned,
    page,
  }) => {
    // Sign up with an account the test removes.
    const user = buildAuthUser();
    owned.defer(() => deleteUserByUsername(user.username));
    await signUpWithEmail(page, user);

    // Read the link from the email.
    const email = await waitForEmail(notifications, {
      kind: "email-verification",
      subject: "Verify your email address",
      to: user.email,
    });
    const link = readServerLink(email, "/verify-email/");

    // Verify the account through the link.
    await navigateToPath(page, link.pathname);
    await expect(page).toHaveURL(/\/log-in/);
    await expect(
      page.getByText("Email verified successfully. You can now log in using your credentials."),
    ).toBeVisible();

    // Verify the verified account logs in.
    await Promise.all([page.waitForURL((url) => url.pathname === "/"), logInWithEmail(page, user)]);
    await expect(page.locator('#user-dropdown-button[data-logged-in="true"]')).toBeVisible();
  });
});

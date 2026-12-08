import { expect, test } from "../../fixtures.js";
import {
  cleanupInboxConversations,
  cleanupUserInboxConversations,
  insertClosedUserConversations,
} from "../../data-graphs/inbox.js";
import {
  TEST_COMMUNITY_NAME,
  TEST_EVENT_IDS,
  TEST_EVENT_SLUG,
  TEST_GROUP_IDS,
  TEST_GROUP_NAME,
  TEST_GROUP_SLUG,
  TEST_USER_IDS,
} from "../../seed.js";
import { expectDialogClosed, navigateToEvent, uniqueName, waitForActionResponse } from "../../utils.js";

test.describe("event page contact organizers modal", () => {
  test("organizer contact modal links to the group inbox", async ({ organizerGroupPage }) => {
    // Open the contact modal of an event of the organized group
    const modal = await openContactModal(organizerGroupPage);

    // Verify the organizer note links to the group inbox instead of the form
    await expect(modal.locator("[data-contact-organizer-note]")).toContainText(
      `You're an organizer of the ${TEST_GROUP_NAME} group.`,
    );
    await expect(modal.getByRole("link", { name: "Open group Inbox" })).toHaveAttribute(
      "href",
      "/dashboard/group?tab=inbox",
    );
    await expect(modal.locator("#contact-form")).toHaveCount(0);
  });

  test("group viewer contact modal has no inbox link", async ({ groupViewerPage }) => {
    // Open the contact modal of an event of the viewed group
    const modal = await openContactModal(groupViewerPage);

    // Verify the team note replaces the form without linking to the inbox
    await expect(modal.locator("[data-contact-organizer-note]")).toContainText(
      `You're a team member of the ${TEST_GROUP_NAME} group.`,
    );
    await expect(modal.getByRole("link", { name: "Open group Inbox" })).toHaveCount(0);
    await expect(modal.locator("#contact-form")).toHaveCount(0);
  });

  test("logged-out visitor gets a sign-in prompt", async ({ page }) => {
    // Open the contact modal without a session
    const modal = await openContactModal(page);

    // Verify the modal asks the visitor to sign in and returns to the event page
    await expect(modal.locator("[data-contact-sign-in]")).toBeVisible();
    await expect(modal.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      `/log-in?next_url=/${TEST_COMMUNITY_NAME}/group/${TEST_GROUP_SLUG}/event/${TEST_EVENT_SLUG}`,
    );

    // Verify Escape closes the modal and focus returns to the opener
    await page.keyboard.press("Escape");
    await expectDialogClosed(page, modal, {
      opener: page.getByRole("button", { name: "Contact organizers" }),
    });
  });

  test("user over the daily conversation limit gets the limit notice", async ({ member1Page }) => {
    let conversationIds = [];

    try {
      // Start today's maximum number of conversations for the first member
      conversationIds = insertClosedUserConversations({
        count: 3,
        groupId: TEST_GROUP_IDS.community1.alpha,
        userId: TEST_USER_IDS.member1,
      });

      // Open the contact modal from the public event page
      const modal = await openContactModal(member1Page);

      // Verify the modal shows the limit notice instead of the contact form
      await expect(modal.locator("[data-contact-limit-reached]")).toBeVisible();
      await expect(modal.getByLabel("Message")).toHaveCount(0);
    } finally {
      // Remove the owned conversations
      cleanupInboxConversations(conversationIds);
    }
  });

  test("member sends a message from the contact sheet @mobile", async ({
    member1Page,
    notifications,
    owned,
  }) => {
    // Remove the conversation the message starts
    owned.defer(() => cleanupUserInboxConversations(TEST_USER_IDS.member1));
    const message = uniqueName("phone contact question");

    // Open the contact sheet and verify the message field is focused inside the viewport
    const modal = await openContactModal(member1Page);
    const opener = member1Page.getByRole("button", { name: "Contact organizers" });
    const messageField = modal.getByLabel("Message");
    await expect(modal.locator(".sheet-panel")).toHaveAttribute("data-sheet-drag", "");
    await expect(messageField).toBeFocused();
    await expect(messageField).toBeInViewport({ ratio: 1 });

    // Send the message from the sheet's own action; the click scrolls the sheet body and fails
    // if the action is clipped or covered
    await messageField.fill(message);
    const sendButton = modal.getByRole("button", { name: "Send" });
    await waitForActionResponse(member1Page, () => sendButton.click(), {
      method: "POST",
      pathname: `/${TEST_COMMUNITY_NAME}/event/${TEST_EVENT_IDS.alpha.one}/contact`,
      status: 200,
    });

    // Verify the sent notice replaces the form in the open sheet and the organizers are told
    const sentNotice = modal.locator("[data-contact-sent-notice]");
    await expect(sentNotice).toBeFocused();
    await expect(sentNotice).toBeInViewport({ ratio: 1 });
    notifications.expectNew([
      {
        kind: "inbox-message-received",
        templateDataContains: { body: message, group_name: TEST_GROUP_NAME },
        userIds: [TEST_USER_IDS.eventsManager1, TEST_USER_IDS.organizer1],
      },
    ]);

    // Close the sheet and verify focus returns to the page action
    await modal.getByRole("button", { name: "Close modal", exact: true }).click();
    await expectDialogClosed(member1Page, modal, { opener });

    // Reopen the sheet and verify it now points to the open conversation
    await opener.click();
    await expect(modal.locator("[data-contact-open-conversation]")).toBeVisible();
    await expect(modal.locator("#contact-form")).toHaveCount(0);
  });
});

// Helpers.

/**
 * Opens the contact organizers modal of the primary seeded event.
 * @param {import("@playwright/test").Page} page - Page to open the modal on
 * @returns {Promise<import("@playwright/test").Locator>} Visible contact modal
 */
const openContactModal = async (page) => {
  await navigateToEvent(page, TEST_COMMUNITY_NAME, TEST_GROUP_SLUG, TEST_EVENT_SLUG);
  await page.getByRole("button", { name: "Contact organizers" }).click();
  const modal = page.getByRole("dialog", { name: "Contact organizers" });
  await expect(modal).toBeVisible();

  return modal;
};

import { expect, test } from "../../fixtures.js";

import { TEST_COMMUNITY_NAME, TEST_GROUP_SLUG, TEST_REGISTRATION_QUESTIONS_EVENT } from "../../seed.js";
import { expectDialogClosed, navigateToEvent, navigateToSiteHome } from "../../utils.js";
import { getAttendButton, waitForAttendanceState } from "../event/helpers.js";

test.describe("site keyboard accessibility", () => {
  test("skip link and guest header menu are keyboard operable", async ({ page }) => {
    // Load the home page and wait for the guest menu to replace its loading state.
    await navigateToSiteHome(page);
    const userMenuButton = page.locator('#user-dropdown-button[data-logged-in="false"]');
    await expect(userMenuButton).toBeVisible();

    // Verify the first tab stop exposes the skip link.
    await page.keyboard.press("Tab");
    const skipLink = page.getByRole("link", { name: "Skip to main content" });
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toHaveAttribute("href", "#main-content");

    // Tab through the desktop navigation into the user menu and activate it with Enter.
    for (let tabIndex = 0; tabIndex < 5; tabIndex += 1) {
      await page.keyboard.press("Tab");
    }
    await expect(userMenuButton).toBeFocused();
    await page.keyboard.press("Enter");
    const userMenu = page.locator("#user-dropdown");
    await expect(userMenu).toBeVisible();
    await expect(userMenu.getByRole("menuitem", { name: "Log in" })).toBeVisible();
  });

  test("registration questions dialog is named, modal, and traps focus", async ({ emptyUserPage }) => {
    // Open a seeded public event whose attendance action shows a registration dialog.
    await navigateToEvent(
      emptyUserPage,
      TEST_COMMUNITY_NAME,
      TEST_GROUP_SLUG,
      TEST_REGISTRATION_QUESTIONS_EVENT.slug,
    );
    await waitForAttendanceState(emptyUserPage);

    // Open the dialog from the keyboard so focus restoration has a real origin.
    const attendButton = getAttendButton(emptyUserPage);
    await expect(attendButton).toBeVisible();
    await attendButton.focus();
    await attendButton.press("Enter");

    // Verify the dialog exposes modal semantics and wraps keyboard focus.
    const dialog = emptyUserPage.getByRole("dialog", { name: "Registration questions" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    const closeButton = dialog.getByRole("button", { name: "Close modal" });
    await expect(closeButton).toBeFocused();
    await closeButton.press("Shift+Tab");
    await expect(dialog.getByRole("button", { name: "Continue" })).toBeFocused();

    // Verify Escape closes the dialog and restores focus to the opener.
    await emptyUserPage.keyboard.press("Escape");
    await expectDialogClosed(emptyUserPage, dialog, { opener: attendButton });
  });
});

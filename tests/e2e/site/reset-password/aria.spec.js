import { expect, test, testAtBothWidths } from "../../fixtures.js";

import { expectAriaSnapshot, expectPageLayout } from "../../snapshots.js";
import { navigateToPath } from "../../utils.js";
import { setupResetPasswordPage } from "./helpers.js";

test.describe("reset password page ARIA snapshots", () => {
  testAtBothWidths("matches the reset password form", async ({ owned, page }) => {
    // Load the reset password page of an owned token and check its layout.
    const main = await openResetPassword(page, owned);

    // Capture the form and the log in link; only the form action holds the token, and the tree
    // leaves it out.
    await expectAriaSnapshot(page, main, "reset-password-main");
  });
});

/** Opens the reset password page of an owned token, checks its layout and returns the main content. */
const openResetPassword = async (page, owned) => {
  const resetPasswordPage = setupResetPasswordPage(owned);
  const main = page.locator("#main-content");
  await navigateToPath(page, resetPasswordPage.path);
  await expect(resetPasswordPage.ready(page)).toBeVisible();
  await expectPageLayout(page, { regions: [page.getByRole("form", { name: "Reset Password" })] });
  return main;
};

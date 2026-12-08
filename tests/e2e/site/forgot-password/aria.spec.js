import { expect, test, testAtBothWidths } from "../../fixtures.js";

import { expectAriaSnapshot, expectPageLayout } from "../../snapshots.js";
import { navigateToPath } from "../../utils.js";

test.describe("forgot password page ARIA snapshots", () => {
  testAtBothWidths("matches the forgot password form", async ({ page }) => {
    // Load the forgot password page and check its layout.
    const main = await openForgotPassword(page);

    // Capture the form and the log in link.
    await expectAriaSnapshot(page, main, "forgot-password-main");
  });
});

/** Opens the forgot password page, checks its layout and returns the main content. */
const openForgotPassword = async (page) => {
  const main = page.locator("#main-content");
  await navigateToPath(page, "/forgot-password");
  await expect(page.getByRole("heading", { name: "Forgot Password" })).toBeVisible();
  await expectPageLayout(page, { regions: [page.getByRole("form", { name: "Forgot Password" })] });
  return main;
};

import { expect, test } from "../../../fixtures.js";

import { expectAriaSnapshot } from "../../../snapshots.js";
import { getInnermostBlock, openCommunityDashboardView, setupAriaCommunity } from "../aria-helpers.js";

test.describe("community dashboard settings ARIA snapshots", () => {
  test("matches the desktop views", async ({ adminCommunityPage: page, owned }) => {
    await test.step("settings form", async () => {
      // Load the settings of a temporary community and check the layout.
      const { displayName } = await setupAriaCommunity({ owned, page });
      const form = page.locator("#settings-form");
      await openCommunityDashboardView(page, "tab=settings", { regions: [form] });
      await expect(form.getByRole("textbox", { name: "Display Name *" })).toHaveValue(displayName);

      // Capture the page title, the general settings, the branding images and the form action. The
      // social links, advertisement and additional content sections are checked field by field by
      // the settings form test. The general settings hold the markdown editor, whose vendored toolbar
      // the user session proposal dialog pins once, so their file matches the editor's children in
      // contain mode, listing only the loaded description.
      const title = getInnermostBlock(form, [
        page.getByText("General Settings", { exact: true }),
        page.getByText("Configure core community information and basic settings.", { exact: true }),
      ]);
      const general = getInnermostBlock(form, [
        page.getByRole("textbox", { name: "Display Name *" }),
        page.getByRole("checkbox", {
          name: "Restrict group team management to community admins and groups managers",
        }),
      ]);
      const branding = getInnermostBlock(form, [
        page.getByText("Branding", { exact: true }),
        page.getByRole("button", { name: "Upload image for Open Graph Image" }),
      ]);
      const actions = getInnermostBlock(form, [page.getByRole("button", { name: "Update Settings" })]);
      await expectAriaSnapshot(page, title, "settings-form-title");
      await expectAriaSnapshot(page, general, "settings-form-general");
      await expectAriaSnapshot(page, branding, "settings-form-branding");
      await expectAriaSnapshot(page, actions, "settings-form-actions");
    });
  });
});

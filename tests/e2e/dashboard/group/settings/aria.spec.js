import { expect, test } from "../../../fixtures.js";

import { expectAriaSnapshot } from "../../../snapshots.js";
import { getInnermostBlock, openGroupDashboardView, setupAriaGroup } from "../aria-helpers.js";

test.describe("group dashboard settings ARIA snapshots", () => {
  test("matches the desktop views", async ({ organizerGroupPage: page, owned }) => {
    await test.step("settings form", async () => {
      // Load the settings of a temporary group and check the layout.
      await setupAriaGroup({ owned, page });
      const form = page.locator("#groups-form");
      await openGroupDashboardView(page, "tab=settings", { regions: [form] });
      await expect(form.getByRole("textbox", { name: "Name *" })).toHaveValue(/E2E temporary group/);

      // The social links, additional content and parent group sections are checked control by
      // control in settings.spec.js.

      // Capture the page title with its documentation link and the group ID.
      const title = getInnermostBlock(form, [
        page.getByText("Group Details", { exact: true }),
        page.getByText("Information about the group.", { exact: true }),
      ]);
      await expectAriaSnapshot(page, title, "settings-form-title");

      // Capture the group details fields. The file leaves partial (`/children: contain`) only the
      // markdown editor, whose vendored toolbar the user session proposal dialog pins once, and the
      // category and region selects, whose seeded community options other tests add and remove.
      const details = getInnermostBlock(form, [
        page.getByRole("textbox", { name: "Name *" }),
        page.getByRole("textbox", { name: "Short Description" }),
      ]);
      await expectAriaSnapshot(page, details, "settings-form-details");

      // Capture the location section with its empty search, the disabled Search button and the
      // named location fields.
      const location = getInnermostBlock(form, [
        page.getByText("Location", { exact: true }),
        page.getByRole("spinbutton", { name: "Longitude" }),
      ]);
      await expectAriaSnapshot(page, location, "settings-form-location");

      // Capture the fiscal sponsor section, the legal seller of the group's paid events.
      const fiscalSponsor = getInnermostBlock(form, [
        page.getByText("Fiscal Sponsor", { exact: true }),
        page.getByRole("textbox", { name: "Fiscal Sponsor Legal Name" }),
      ]);
      await expectAriaSnapshot(page, fiscalSponsor, "settings-form-fiscal-sponsor");

      // Capture the external payments section, with both controls disabled and the note asking for
      // the group's location. The section renders for every group while the deployment configures
      // external payments, a row no test removes, and a group without a location is never eligible,
      // so the country allowlist other tests change does not affect it.
      const externalPayments = getInnermostBlock(form, [
        page.getByText("External payments", { exact: true }),
        page.getByRole("checkbox", { name: "Collect ticket payments outside this platform" }),
      ]);
      await expectAriaSnapshot(page, externalPayments, "settings-form-external-payments");

      // Capture the UTM tracking section with its sources, campaigns and mediums fieldsets.
      const utm = getInnermostBlock(form, [
        page.getByText("UTM tracking", { exact: true }),
        page.getByRole("group", { name: "Sources" }),
      ]);
      await expectAriaSnapshot(page, utm, "settings-form-utm");

      // Capture the form action.
      const actions = getInnermostBlock(form, [page.getByRole("button", { name: "Update Group" })]);
      await expectAriaSnapshot(page, actions, "settings-form-actions");
    });
  });
});

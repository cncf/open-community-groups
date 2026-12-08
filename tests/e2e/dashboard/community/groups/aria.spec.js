import { expect, test } from "../../../fixtures.js";

import { setupCommunityTaxonomyItem } from "../../../data-graphs/communities.js";
import { setupTemporaryGroup } from "../../../data-graphs/groups.js";
import { expectAriaSnapshot, expectPageLayout } from "../../../snapshots.js";
import {
  getInnermostBlock,
  openActionsMenu,
  openCommunityDashboardView,
  setupAriaCommunity,
} from "../aria-helpers.js";

test.describe("community dashboard groups ARIA snapshots", () => {
  test("matches the desktop views", async ({ adminCommunityPage: page, owned }) => {
    const { communityId, groupCategoryId } = await setupAriaCommunity({ owned, page });

    await test.step("empty state", async () => {
      // Load the groups of a temporary community without groups and check the layout.
      const content = await openCommunityDashboardView(page, "tab=groups");

      // Capture the title, the search, the add button, the column headers and the empty state.
      await expectAriaSnapshot(page, content, "groups-empty");
    });

    await test.step("search without results", async () => {
      // Load a search that matches no group and check the layout.
      const content = await openCommunityDashboardView(page, "tab=groups&ts_query=nothing");
      await expect(page.getByRole("textbox", { name: "Search groups" })).toHaveValue("nothing");

      // Capture the search with its clear button and the no results state.
      await expectAriaSnapshot(page, content, "groups-no-results");
    });

    // Give the community a region, offered by the group forms and shown by the active group.
    const regionId = setupCommunityTaxonomyItem({ communityId, kind: "region", name: "E2E ARIA region" });

    await test.step("add group form", async () => {
      // Open the add form and check the layout.
      const form = page.locator("#groups-form");
      await openCommunityDashboardView(page, "tab=groups");
      await page.getByRole("button", { name: "Add Group" }).click();
      await expect(form.getByRole("button", { name: "Create Group" })).toBeVisible();
      await expectPageLayout(page, { regions: [form] });

      // Capture the title, the empty group details, the parent group section and the form actions.
      await expectGroupFormSections(page, form, "groups-add-form", "Create Group");

      // Capture the location section with its empty search, the disabled Search button and the
      // named location fields. The update form renders the same section, with a longer search
      // placeholder.
      const location = getInnermostBlock(form, [
        page.getByText("Location", { exact: true }),
        page.getByRole("spinbutton", { name: "Longitude" }),
      ]);
      await expectAriaSnapshot(page, location, "groups-add-form-location");
    });

    // Add an active group in the region and an inactive group, both in the community category.
    const active = setupTemporaryGroup({ communityId, groupCategoryId, regionId });
    const inactive = setupTemporaryGroup({ active: false, communityId, groupCategoryId });

    await test.step("group rows", async () => {
      // Load both groups and check the layout.
      const table = page.getByRole("table");
      await openCommunityDashboardView(page, "tab=groups", { regions: [table] });

      // Capture each row, as their order follows the random group names.
      await expectAriaSnapshot(
        page,
        table.getByRole("row").filter({ hasText: active.groupName }),
        "groups-active-row",
      );
      await expectAriaSnapshot(
        page,
        table.getByRole("row").filter({ hasText: inactive.groupName }),
        "groups-inactive-row",
      );
    });

    await test.step("row actions menus", async () => {
      // Open the actions of the active group, then of the inactive group, and check the layout.
      const activeMenu = await openActionsMenu(page, `Open actions menu for group ${active.groupName}`);
      await expectAriaSnapshot(page, activeMenu, "groups-active-actions");
      await openCommunityDashboardView(page, "tab=groups");
      const inactiveMenu = await openActionsMenu(page, `Open actions menu for group ${inactive.groupName}`);
      await expectAriaSnapshot(page, inactiveMenu, "groups-inactive-actions");
    });

    await test.step("update group form", async () => {
      // Open the update form of the active group and check the layout.
      const form = page.locator("#groups-form");
      await openCommunityDashboardView(page, "tab=groups");
      await page.getByRole("button", { name: `Edit group: ${active.groupName}` }).click();
      await expect(form.getByRole("button", { name: "Update Group" })).toBeVisible();
      await expectPageLayout(page, { regions: [form] });

      // Capture the title with the group ID, the details filled with the group, its slug and its
      // region, the parent group section and the form actions.
      await expectGroupFormSections(page, form, "groups-update-form", "Update Group");
    });
  });
});

/**
 * Captures the parts of the add or update group form that are specific to groups: the title, the
 * group details, the parent group section and the form actions. The social links and additional
 * content sections render shared form macros the group form test fills field by field; the add
 * form step also captures the location section.
 * The details hold the markdown editor, whose vendored toolbar the user session proposal dialog
 * pins once, so their files match the editor's children in contain mode, listing at most the
 * loaded description.
 * @param {import("@playwright/test").Page} page - Page showing the form.
 * @param {import("@playwright/test").Locator} form - Groups form.
 * @param {string} prefix - Snapshot name prefix, such as `groups-add-form`.
 * @param {string} submitLabel - Name of the submit button.
 */
const expectGroupFormSections = async (page, form, prefix, submitLabel) => {
  const title = getInnermostBlock(form, [
    page.getByText("Group Details", { exact: true }),
    page.getByText(/^Please (add|update) as many details about this group as possible\.$/),
  ]);
  const details = getInnermostBlock(form, [
    page.getByRole("textbox", { name: "Name *" }),
    page.getByRole("button", { name: "Upload image for Open Graph Image" }),
  ]);
  const parent = getInnermostBlock(form, [
    page.getByText("Optional single-level relationship to another group.", { exact: true }),
    page.getByRole("combobox", { name: "Parent group" }),
  ]);
  const actions = getInnermostBlock(form, [
    page.getByRole("button", { name: "Cancel" }),
    page.getByRole("button", { name: submitLabel }),
  ]);

  await expectAriaSnapshot(page, title, `${prefix}-title`);
  await expectAriaSnapshot(page, details, `${prefix}-details`);
  await expectAriaSnapshot(page, parent, `${prefix}-parent`);
  await expectAriaSnapshot(page, actions, `${prefix}-actions`);
};

import { expect, test } from "../fixtures.js";
import { enableDesktopVersion, expectPageLayout } from "../snapshots.js";
import { navigateToPath } from "../utils.js";

// Shown instead of the dashboard content on mobile, except on Check-In and user Invitations.
export const MOBILE_NOTICE = "This dashboard is not optimized yet for mobile devices";

/**
 * Loads every tab of a dashboard in the desktop version, one step per tab, and checks that each
 * renders its own content instead of the mobile notice, with the header, the menu and the main
 * content area inside the viewport. Meant for mobile tests: the page's context keeps the desktop
 * version afterwards.
 * @param {import("@playwright/test").Page} page - Page of the user who sees the tabs.
 * @param {{
 *   path: string,
 *   tabs: {
 *     ready: (content: import("@playwright/test").Locator) => import("@playwright/test").Locator,
 *     tab: string
 *   }[]
 * }} options - Dashboard path, such as `/dashboard/group`, and its tabs, each with a locator in
 *   the dashboard content that only that tab renders.
 */
export const expectTabsLoadInDesktopVersion = async (page, { path, tabs }) => {
  const notice = getMobileNotice(page);
  await enableDesktopVersion(page);

  for (const { ready, tab } of tabs) {
    await test.step(tab, async () => {
      // Load the tab and check the layout at desktop width.
      const content = await openDashboardView(page, `${path}?tab=${tab}`);

      // Verify the requested tab rendered its content instead of the mobile notice.
      await expect(ready(content)).toBeVisible();
      await expect(notice).toBeHidden();
    });
  }
};

/**
 * Returns the dashboard menu, a navigation landmark on every viewport.
 * @param {import("@playwright/test").Page} page - Dashboard page.
 * @returns {import("@playwright/test").Locator}
 */
export const getDashboardMenu = (page) => page.getByRole("navigation", { name: "Dashboard navigation" });

/**
 * Returns the innermost block of a container holding every given part, such as a form section
 * from its title and one of its fields. Dashboard form sections have no landmark of their own.
 * @param {import("@playwright/test").Locator} container - Container to search.
 * @param {import("@playwright/test").Locator[]} parts - Page-level locators of the parts.
 * @returns {import("@playwright/test").Locator}
 */
export const getInnermostBlock = (container, parts) =>
  parts.reduce((block, part) => block.filter({ has: part }), container.locator("div")).last();

/**
 * Returns the box of the mobile notice that replaces the dashboard content.
 * @param {import("@playwright/test").Page} page - Dashboard page.
 * @returns {import("@playwright/test").Locator}
 */
export const getMobileNotice = (page) => page.getByText(MOBILE_NOTICE, { exact: true }).locator("..");

/**
 * Opens the row actions dropdown whose trigger has the given accessible name, checks the layout
 * with the dropdown as a key region and returns it.
 * @param {import("@playwright/test").Page} page - Page showing the row.
 * @param {string} label - Accessible name of the trigger, unique on the page, such as
 *   `Open actions for <event>`.
 * @returns {Promise<import("@playwright/test").Locator>}
 */
export const openActionsMenu = async (page, label) => {
  const trigger = page.locator(`[aria-label="${label}"]`);
  const dropdown = trigger.locator("xpath=..").locator(".dropdown");
  await trigger.click();
  await expect(dropdown).toBeVisible();
  await expectPageLayout(page, { regions: [dropdown] });
  return dropdown;
};

/**
 * Opens a dashboard view, checks its layout with the header, the menu, the main content area and
 * the given regions as key regions, and returns the dashboard content. The main area is checked
 * instead of the content, which the group and community dashboards lay out with `display: contents`.
 * @param {import("@playwright/test").Page} page - Page of the user who sees the view.
 * @param {string} path - Dashboard path with its query, such as `/dashboard/user?tab=events`.
 * @param {{ menu?: boolean, regions?: import("@playwright/test").Locator[] }} [options] - Extra key
 *   regions; `menu: false` leaves out the menu, which is a closed drawer in the mobile layout.
 * @returns {Promise<import("@playwright/test").Locator>}
 */
export const openDashboardView = async (page, path, { menu = true, regions = [] } = {}) => {
  const content = page.locator("#dashboard-content");
  await navigateToPath(page, path);
  await expect(content).toBeVisible();
  await expectPageLayout(page, {
    regions: [
      page.locator("#dashboard-header"),
      ...(menu ? [getDashboardMenu(page)] : []),
      page.locator("#dashboard-main-content"),
      ...regions,
    ],
  });
  return content;
};

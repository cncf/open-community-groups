import { expect, test } from "../../../fixtures.js";

import { navigateToPath, waitForActionResponse } from "../../../utils.js";
import { USER_TABS } from "../aria-helpers.js";

// Desktop menu tabs; Check-In is mobile only, so the desktop menu has no link to it.
const MENU_TABS = USER_TABS.filter(({ tab }) => tab !== "check-in");

test.describe("user dashboard navigation", () => {
  test("menu links open each tab and mark only it as current", async ({ member1Page }) => {
    // Load the last tab of the walk, so that every menu link opens another tab.
    await navigateToPath(member1Page, `/dashboard/user?tab=${MENU_TABS.at(-1).tab}`);
    const content = member1Page.locator("#dashboard-content");
    const menu = member1Page.locator("#dashboard-menu");

    for (const { ready, tab } of MENU_TABS) {
      // Open the tab from its menu link with HTMX (Purchases is matched by href, its label is compact).
      const href = `/dashboard/user?tab=${tab}`;
      const link = menu.locator(`a[href="${href}"]`);
      await expect(link, tab).toHaveAttribute("hx-get", href);
      await waitForActionResponse(member1Page, () => link.click(), {
        method: "GET",
        params: { tab },
        pathname: "/dashboard/user",
        status: 200,
      });

      // Verify the URL, the rendered tab content and the single current menu link.
      await expect(member1Page, tab).toHaveURL(new RegExp(`\\?tab=${tab}$`));
      await expect(ready(content), tab).toBeVisible();
      await expect(link, tab).toHaveAttribute("aria-current", "page");
      await expect(menu.locator('[aria-current="page"]'), tab).toHaveCount(1);
    }
  });
});

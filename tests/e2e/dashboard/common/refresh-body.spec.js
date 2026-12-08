import { expect, test } from "../../fixtures.js";

import { dismissAlert, holdRequests, navigateToPath, waitForActionResponse } from "../../utils.js";
import { getDashboardMenu } from "../aria-helpers.js";
import { setupAriaGroup } from "../group/aria-helpers.js";
import { GROUP_DASHBOARD_PATH, groupTabResponse } from "../group/helpers.js";

// Success alert the group settings form shows once its save settles.
const GROUP_SAVED_MESSAGE = "You have successfully updated the group.";

test.describe("dashboard body refresh", () => {
  test("a tab change aborts a save's pending body refresh and still shows the save alert", async ({
    organizerGroupPage: page,
    owned,
  }) => {
    // Open the settings of a temporary group.
    await setupAriaGroup({ owned, page });
    await navigateToPath(page, `${GROUP_DASHBOARD_PATH}?tab=settings`);
    await expect(page.locator("#groups-form")).toBeVisible();

    // Hold the body refresh a save triggers: an HTMX GET of the current Settings URL.
    const heldRefresh = await holdRequests(
      page,
      (url) => url.pathname === GROUP_DASHBOARD_PATH && url.searchParams.get("tab") === "settings",
      { when: (request) => request.headers()["hx-request"] === "true" },
    );

    // Save the settings and wait until their body refresh is on hold.
    await waitForActionResponse(page, () => page.getByRole("button", { name: "Update Group" }).click(), {
      method: "PUT",
      pathname: "/dashboard/group/settings/update",
      settle: false,
      status: 204,
    });
    const refreshRequest = await heldRefresh.intercepted;

    // Open Team while the refresh is held, which aborts it.
    const teamLink = getDashboardMenu(page).getByRole("link", { name: "Team", exact: true });
    await waitForActionResponse(page, () => teamLink.click(), groupTabResponse("team"));
    await expect.poll(() => refreshRequest.failure()?.errorText).toBe("net::ERR_ABORTED");

    // The abort above proves the stale refresh never swaps: an aborted request gets no late
    // response. Release the hold and verify what the user sees: Team, with the save alert over it.
    await heldRefresh.release();
    await expect(page).toHaveURL(new RegExp(`${GROUP_DASHBOARD_PATH}\\?tab=team$`, "u"));
    await expect(teamLink).toHaveAttribute("aria-current", "page");
    await expect(page.locator("#dashboard-content").getByText("Group Team", { exact: true })).toBeVisible();
    await dismissAlert(page, { message: GROUP_SAVED_MESSAGE });
  });
});

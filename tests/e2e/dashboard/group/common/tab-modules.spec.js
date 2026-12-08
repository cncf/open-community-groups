import { expect, test } from "../../../fixtures.js";

import {
  dismissAlert,
  hashedModulePath,
  holdRequests,
  navigateToPath,
  SCRIPT_LOAD_ERROR_MESSAGE,
  waitForActionResponse,
  waitForActionResponses,
  waitForHtmxSettle,
  waitForModuleEvaluation,
} from "../../../utils.js";
import { getDashboardMenu } from "../../aria-helpers.js";
import { ARIA_EVENT, setupAriaEvent, setupAriaGroup } from "../aria-helpers.js";
import { GROUP_DASHBOARD_PATH, groupTabResponse } from "../helpers.js";

// Source modules the lazy group dashboard module groups import (`static/js/dashboard/group/tab-modules.js`).
const TAB_MODULES = {
  badges: "/static/js/dashboard/group/badges.js",
  eventsList: "/static/js/dashboard/group/events-list.js",
  formPageElements: "/static/js/dashboard/form-page-elements.js",
  imageField: "/static/js/common/media/image-field.js",
  locationClear: "/static/js/dashboard/location-clear.js",
  settingsForm: "/static/js/dashboard/group/settings-form.js",
};

test.describe("group dashboard lazy tab modules", () => {
  test("each tab loads its module group through hashed imports and wires the swapped view @smoke", async ({
    organizerGroupPage: page,
    owned,
  }) => {
    // Open Members in a fresh document, so none of the module groups below has loaded; the owned
    // group's single event makes the Events row deterministic.
    const { groupId } = await setupAriaGroup({ owned, page });
    setupAriaEvent({ groupId, owned });
    await navigateToPath(page, `${GROUP_DASHBOARD_PATH}?tab=members`);
    await expectSelectedTab(page, "Members", "members");
    const requestOrder = recordRequestOrder(page);

    await test.step("events-list", async () => {
      // Open Events and wait for its hashed module and its view.
      await waitForActionResponses(page, () => getTabLink(page, "Events").click(), [
        moduleResponse(TAB_MODULES.eventsList),
        groupTabResponse("events"),
      ]);
      expectModulesPreloadedBeforeTab(requestOrder, "events", [TAB_MODULES.eventsList]);
      await expectSelectedTab(page, "Events", "events");

      // Verify the swapped row actions respond.
      await expectEventActionsWired(
        page,
        page.getByRole("button", { name: `Open actions for ${ARIA_EVENT.name}`, exact: true }),
      );
    });

    await test.step("badges", async () => {
      // Open Badges and wait for its hashed module and its view.
      await waitForActionResponses(page, () => getTabLink(page, "Badges").click(), [
        moduleResponse(TAB_MODULES.badges),
        groupTabResponse("badges"),
      ]);
      expectModulesPreloadedBeforeTab(requestOrder, "badges", [TAB_MODULES.badges]);
      await expectSelectedTab(page, "Badges", "badges");

      // Verify the swapped Add badge button opens its dialog.
      await expectAddBadgeDialogWired(page);
    });

    await test.step("badges-artwork", async () => {
      // Open Artwork and wait for the image field module, the one its group adds to badges.js.
      await waitForActionResponses(page, () => getTabLink(page, "Artwork").click(), [
        moduleResponse(TAB_MODULES.imageField),
        groupTabResponse("artwork"),
      ]);
      expectModulesPreloadedBeforeTab(requestOrder, "artwork", [TAB_MODULES.imageField]);
      await expectSelectedTab(page, "Artwork", "artwork");

      // Verify the upload field rendered its controls, with saving disabled until an upload.
      await expect(
        page.locator("#dashboard-content").getByRole("button", { name: "Save to library" }),
      ).toBeDisabled();
    });

    await test.step("settings", async () => {
      // Open Settings and wait for its hashed modules and its view.
      await waitForActionResponses(page, () => getTabLink(page, "Settings").click(), [
        moduleResponse(TAB_MODULES.formPageElements),
        moduleResponse(TAB_MODULES.locationClear),
        moduleResponse(TAB_MODULES.settingsForm),
        groupTabResponse("settings"),
      ]);
      expectModulesPreloadedBeforeTab(requestOrder, "settings", [
        TAB_MODULES.formPageElements,
        TAB_MODULES.locationClear,
        TAB_MODULES.settingsForm,
      ]);
      await expectSelectedTab(page, "Settings", "settings");

      // Verify the swapped form requires the fiscal sponsor account once its legal name is typed.
      const account = page.getByRole("textbox", { name: "Fiscal Sponsor Stripe Account" });
      await expect(account).toHaveJSProperty("required", false);
      await page.getByRole("textbox", { name: "Fiscal Sponsor Legal Name" }).fill("E2E Fiscal Sponsor");
      await expect(account).toHaveJSProperty("required", true);
    });
  });

  test("a newer tab wins while an older tab's module is still loading", async ({
    organizerGroupPage: page,
  }) => {
    // Open Members and hold the hashed module of the Events tab.
    await navigateToPath(page, `${GROUP_DASHBOARD_PATH}?tab=members`);
    const heldModule = await holdRequests(page, (url) =>
      hashedModulePath(TAB_MODULES.eventsList).test(url.pathname),
    );
    const eventsTabRequests = [];
    page.on("request", (request) => {
      if (new URL(request.url()).searchParams.get("tab") === "events") {
        eventsTabRequests.push(request.url());
      }
    });

    // Open Events and verify its view waits for the module, with the spinner showing the preload.
    await getTabLink(page, "Events").click();
    const moduleRequest = await heldModule.intercepted;
    await expect(page.locator("#dashboard-spinner")).toHaveAttribute("data-ocg-preloading", "true");
    expect(eventsTabRequests).toEqual([]);

    // Open Badges while the Events module is still held.
    await waitForActionResponses(page, () => getTabLink(page, "Badges").click(), [
      moduleResponse(TAB_MODULES.badges),
      groupTabResponse("badges"),
    ]);
    await expectSelectedTab(page, "Badges", "badges");

    // Release the Events module and wait until this document has evaluated it.
    await heldModule.release();
    await waitForModuleEvaluation(page, moduleRequest.url());
    await waitForHtmxSettle(page);

    // Verify the superseded Events navigation never sent its request and Badges stays usable.
    expect(eventsTabRequests).toEqual([]);
    await expectSelectedTab(page, "Badges", "badges");
    await expect(page.getByRole("heading", { level: 1, name: "Badges" })).toBeVisible();
    await expect(page.locator("#dashboard-spinner")).not.toHaveAttribute("data-ocg-preloading", /.*/u);
    await expectAddBadgeDialogWired(page);
    expect(eventsTabRequests).toEqual([]);
  });

  test("a newer tab aborts an older tab's pending request when its preload starts", async ({
    organizerGroupPage: page,
  }) => {
    // Open Members and hold the HTMX response of the Events tab.
    await navigateToPath(page, `${GROUP_DASHBOARD_PATH}?tab=members`);
    const heldView = await holdRequests(
      page,
      (url) => url.pathname === GROUP_DASHBOARD_PATH && url.searchParams.get("tab") === "events",
    );

    // Open Events and wait until its module has loaded and its request is on hold.
    await waitForActionResponse(page, () => getTabLink(page, "Events").click(), {
      ...moduleResponse(TAB_MODULES.eventsList),
      settle: false,
    });
    const viewRequest = await heldView.intercepted;

    // Open Badges with its module held: starting its preload aborts the older Events request.
    const heldBadgesModule = await holdRequests(page, (url) =>
      hashedModulePath(TAB_MODULES.badges).test(url.pathname),
    );
    await getTabLink(page, "Badges").click();
    await heldBadgesModule.intercepted;
    await expect.poll(() => viewRequest.failure()?.errorText).toBe("net::ERR_ABORTED");

    // The abort above is the proof: an aborted request gets no late response to swap in. Releasing
    // both holds only checks that the newer navigation then completes.
    await heldView.release();
    await waitForActionResponses(page, () => heldBadgesModule.release(), [
      moduleResponse(TAB_MODULES.badges),
      groupTabResponse("badges"),
    ]);
    await expectSelectedTab(page, "Badges", "badges");
  });

  test("a failed tab module shows the reload alert and recovers on another tab and after a reload", async ({
    organizerGroupPage: page,
  }) => {
    // Open Members and fail every request for the hashed Badges module. Every lazy module also has
    // a script tag in its swapped view, and a failed tag raises the same alert through
    // script-errors.js, so this covers the user-visible outcome whichever path raises it.
    await navigateToPath(page, `${GROUP_DASHBOARD_PATH}?tab=members`);
    const failedModuleUrls = [];
    const failBadgesModule = (route) => {
      failedModuleUrls.push(route.request().url());
      return route.abort();
    };
    const matchesBadgesModule = (url) => hashedModulePath(TAB_MODULES.badges).test(url.pathname);
    await page.route(matchesBadgesModule, failBadgesModule);

    // Open Badges: the view still swaps in, and the failed module raises the reload alert.
    await waitForActionResponse(page, () => getTabLink(page, "Badges").click(), groupTabResponse("badges"));
    expect(failedModuleUrls.length).toBeGreaterThan(0);
    await expectSelectedTab(page, "Badges", "badges");
    await dismissAlert(page, { message: SCRIPT_LOAD_ERROR_MESSAGE });

    // Verify Add badge does nothing without its module (the click handler would open the dialog
    // synchronously).
    await page.locator("#dashboard-content").getByRole("button", { name: "Add badge" }).click();
    await expect(page.getByRole("dialog", { name: "Add badge" })).toBeHidden();

    // Open Events and verify its module group still loads and wires the view without an alert.
    await waitForActionResponses(page, () => getTabLink(page, "Events").click(), [
      moduleResponse(TAB_MODULES.eventsList),
      groupTabResponse("events"),
    ]);
    await expectSelectedTab(page, "Events", "events");
    await expectEventActionsWired(page, page.getByRole("button", { name: /^Open actions for / }).first());
    await expect(page.locator(".swal2-popup")).toBeHidden();

    // Reload with the module served again: the failed import stays cached only in the old document.
    await page.unroute(matchesBadgesModule, failBadgesModule);
    await page.reload();
    await expectSelectedTab(page, "Events", "events");
    await waitForActionResponses(page, () => getTabLink(page, "Badges").click(), [
      moduleResponse(TAB_MODULES.badges),
      groupTabResponse("badges"),
    ]);
    await expectSelectedTab(page, "Badges", "badges");
    await expect(page.locator(".swal2-popup")).toBeHidden();
    await expectAddBadgeDialogWired(page);
  });
});

// Helpers.

/**
 * Opens the Add badge dialog, which `badges.js` wires, and closes it again.
 * @param {import("@playwright/test").Page} page - Group dashboard page showing Badges.
 * @returns {Promise<void>}
 */
const expectAddBadgeDialogWired = async (page) => {
  const dialog = page.getByRole("dialog", { name: "Add badge" });
  await page.locator("#dashboard-content").getByRole("button", { name: "Add badge" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close modal" }).click();
  await expect(dialog).toBeHidden();
};

/**
 * Opens an event row's actions dropdown, which `events-list.js` wires, and closes it again.
 * @param {import("@playwright/test").Page} page - Group dashboard page showing Events.
 * @param {import("@playwright/test").Locator} trigger - Actions button of the row.
 * @returns {Promise<void>}
 */
const expectEventActionsWired = async (page, trigger) => {
  const dropdown = page.locator(`#${await trigger.getAttribute("aria-controls")}`);
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(dropdown).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dropdown).toBeHidden();
};

/**
 * Checks that each module was requested before the tab's view request was sent, which only the
 * preload of `tab-modules.js` does: the script tags of the swapped view fetch them afterwards.
 * @param {string[]} requestOrder - Requests recorded by `recordRequestOrder`.
 * @param {string} tab - Value of the `tab` query parameter.
 * @param {string[]} sourcePaths - Source paths of the tab's modules.
 * @returns {void}
 */
const expectModulesPreloadedBeforeTab = (requestOrder, tab, sourcePaths) => {
  const tabIndex = requestOrder.indexOf(`tab:${tab}`);
  expect(tabIndex, `${tab} tab request`).toBeGreaterThan(-1);
  for (const sourcePath of sourcePaths) {
    const moduleIndex = requestOrder.findIndex((entry) => hashedModulePath(sourcePath).test(entry));
    expect(moduleIndex, `${sourcePath} request`).toBeGreaterThan(-1);
    expect(moduleIndex, `${sourcePath} requested before the ${tab} tab`).toBeLessThan(tabIndex);
  }
};

/**
 * Checks that a tab is the selected one: the URL names it and its menu link alone is current.
 * @param {import("@playwright/test").Page} page - Group dashboard page.
 * @param {string} name - Accessible name of the tab's menu link.
 * @param {string} tab - Value of the `tab` query parameter.
 * @returns {Promise<void>}
 */
const expectSelectedTab = async (page, name, tab) => {
  const menu = getDashboardMenu(page);
  await expect(page).toHaveURL(new RegExp(`${GROUP_DASHBOARD_PATH}\\?tab=${tab}$`, "u"));
  await expect(menu.getByRole("link", { name, exact: true })).toHaveAttribute("aria-current", "page");
  await expect(menu.locator('[aria-current="page"]')).toHaveCount(1);
};

/**
 * Selects a tab's link in the dashboard menu.
 * @param {import("@playwright/test").Page} page - Group dashboard page.
 * @param {string} name - Accessible name of the tab's menu link.
 * @returns {import("@playwright/test").Locator}
 */
const getTabLink = (page, name) => getDashboardMenu(page).getByRole("link", { name, exact: true });

/**
 * Returns the response matcher of a static module's hashed URL.
 * @param {string} sourcePath - Source path of the module.
 * @returns {{ method: string, pathname: RegExp, status: number }}
 */
const moduleResponse = (sourcePath) => ({
  method: "GET",
  pathname: hashedModulePath(sourcePath),
  status: 200,
});

/**
 * Records, in the order the page sends them, its static module requests (by pathname) and its group
 * dashboard tab requests (as `tab:<tab>`).
 * @param {import("@playwright/test").Page} page - Group dashboard page.
 * @returns {string[]} Live list of recorded requests.
 */
const recordRequestOrder = (page) => {
  const requestOrder = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === GROUP_DASHBOARD_PATH && url.searchParams.has("tab")) {
      requestOrder.push(`tab:${url.searchParams.get("tab")}`);
    } else if (url.pathname.startsWith("/static/js/")) {
      requestOrder.push(url.pathname);
    }
  });
  return requestOrder;
};

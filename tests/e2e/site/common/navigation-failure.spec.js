import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "../../fixtures.js";

import { TEST_SITE_TITLE } from "../../seed.js";
import {
  buildE2eUrl,
  dismissAlert,
  expectDialogClosed,
  fulfillRateLimited,
  getHeaderNavLink,
  hashedModulePath,
  navigateToSiteHome,
  RATE_LIMIT_MESSAGE,
  SCRIPT_LOAD_ERROR_MESSAGE,
  waitForActionResponse,
  waitForResponseMatching,
} from "../../utils.js";
import { getAccountSheet } from "./helpers.js";

// Failed boosted navigations that show the generic message, with the answer each one gets.
const GENERIC_FAILURES = [
  { answer: (route) => route.abort(), name: "a network error", status: null },
  { answer: (route) => route.fulfill({ body: "", status: 500 }), name: "a server error", status: 500 },
];

// Hashed served path of an Explore page script that Home never loads.
const EXPLORE_PAGE_SCRIPT_PATH = hashedModulePath("/static/js/community/explore/collapsible-filter.js");

// Alert shown when a navigation fails without the server's wait message.
const NAVIGATION_ERROR_MESSAGE = "Something went wrong loading the page. Please try again later.";

// Standalone history reload script embedded in templates/site/too_many_requests/page.html.
const STANDALONE_HISTORY_RELOAD_SCRIPT = readFileSync(
  resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../../../../ocg-server/templates/common/scripts/standalone_history_reload.js",
  ),
  "utf8",
);

/**
 * Answers a document navigation with a standalone 429 page embedding the real history reload
 * script, matching templates/site/too_many_requests/page.html without HTMX.
 * @param {import("@playwright/test").Route} route - Intercepted document request.
 * @returns {Promise<void>} Resolves once the response is fulfilled.
 */
const fulfillStandaloneRateLimitPage = (route) =>
  route.fulfill({
    body: `<!DOCTYPE html><html lang="en"><head><title>Too many requests</title><script>${STANDALONE_HISTORY_RELOAD_SCRIPT}</script></head><body><main><h1>Please wait a moment</h1><p>${RATE_LIMIT_MESSAGE}</p></main></body></html>`,
    contentType: "text/html; charset=utf-8",
    headers: { "cache-control": "no-store", "retry-after": "120" },
    status: 429,
  });

/**
 * Routes a page's requests so HTMX requests get the given answer while document loads reach the
 * server, as a rate limit only some requests hit would.
 * @param {import("@playwright/test").Page} page - Page under test.
 * @param {string} pathname - Path of the routed requests.
 * @param {(route: import("@playwright/test").Route) => Promise<void>} answer - Answer to HTMX requests.
 * @param {string} [header] - Request header that marks the HTMX requests to answer.
 * @returns {Promise<void>} Resolves once the route is registered.
 */
const routeHtmxRequests = (page, pathname, answer, header = "hx-request") =>
  page.route(
    (url) => url.pathname === pathname,
    (route) => (route.request().headers()[header] === "true" ? answer(route) : route.continue()),
  );

test.describe("failed boosted navigation", () => {
  test("keeps the page and shows the wait message when a navigation is rate-limited", async ({ page }) => {
    // Load the home page and hold the boosted Explore request until its pending state shows.
    await navigateToSiteHome(page);
    let releaseResponse;
    const responseReleased = new Promise((resolve) => {
      releaseResponse = resolve;
    });
    await routeHtmxRequests(page, "/explore", async (route) => {
      await responseReleased;
      await fulfillRateLimited(route);
    });

    // Follow the header link and verify it reports the pending navigation.
    const exploreLink = getHeaderNavLink(page, "Explore");
    const rejection = waitForResponseMatching(page, { method: "GET", pathname: "/explore", status: 429 });
    await exploreLink.click();
    await expect(exploreLink).toHaveAttribute("aria-busy", "true");
    releaseResponse();
    await rejection;

    // Verify the server's message, then the same page with the link no longer pending.
    await dismissAlert(page, { message: RATE_LIMIT_MESSAGE });
    await expect(page).toHaveURL(buildE2eUrl("/"));
    await expect(page).toHaveTitle(TEST_SITE_TITLE);
    await expect(exploreLink).not.toHaveAttribute("aria-busy", /.*/);
  });

  for (const { answer, name, status } of GENERIC_FAILURES) {
    test(`keeps the page and shows the generic message after ${name}`, async ({ page }) => {
      // Load the home page and fail the boosted Explore request.
      await navigateToSiteHome(page);
      await routeHtmxRequests(page, "/explore", answer);

      // Follow the header link, waiting for the failed response when one arrives.
      const exploreLink = getHeaderNavLink(page, "Explore");
      if (status) {
        await waitForActionResponse(page, () => exploreLink.click(), {
          method: "GET",
          pathname: "/explore",
          status,
        });
      } else {
        await exploreLink.click();
      }

      // Verify the generic message and the same page.
      await dismissAlert(page, { message: NAVIGATION_ERROR_MESSAGE });
      await expect(page).toHaveURL(buildE2eUrl("/"));
      await expect(page).toHaveTitle(TEST_SITE_TITLE);
    });
  }

  test("shows the reload alert when a script of the new page fails to load", async ({ page }) => {
    // Load the home page and fail the hashed module of an Explore page script.
    await navigateToSiteHome(page);
    const failedScriptUrls = [];
    await page.route(
      (url) => EXPLORE_PAGE_SCRIPT_PATH.test(url.pathname),
      (route) => {
        failedScriptUrls.push(route.request().url());
        return route.fulfill({ body: "Not Found", contentType: "text/plain", status: 404 });
      },
    );

    // Follow the header link to Explore.
    await waitForActionResponse(page, () => getHeaderNavLink(page, "Explore").click(), {
      method: "GET",
      pathname: "/explore",
      status: 200,
    });

    // Verify the reload alert over the new page, raised by the failed script request.
    await dismissAlert(page, { message: SCRIPT_LOAD_ERROR_MESSAGE });
    expect(failedScriptUrls).toHaveLength(1);
    await expect(page).toHaveURL(/\/explore/);
  });

  test("closes the account sheet before showing the wait message @mobile", async ({ page }) => {
    // Load the home page, reject the boosted Explore request and open the account sheet.
    await navigateToSiteHome(page);
    await routeHtmxRequests(page, "/explore", (route) => fulfillRateLimited(route));
    const { userButton, userMenu } = getAccountSheet(page);
    await userButton.click();
    await expect(userMenu).toBeVisible();

    // Follow the Explore row of the sheet.
    await waitForActionResponse(page, () => userMenu.getByRole("menuitem", { name: "Explore" }).click(), {
      method: "GET",
      pathname: "/explore",
      status: 429,
    });

    // Verify the sheet released the page before the alert, and focus returns to the trigger.
    await expectDialogClosed(page, userMenu);
    await dismissAlert(page, { message: RATE_LIMIT_MESSAGE });
    await expect(userButton).toBeFocused();
    await expect(page).toHaveURL(buildE2eUrl("/"));
  });

  test("reloads the page when Back finds no cached copy and its refetch is rate-limited", async ({
    page,
  }) => {
    // Reach Explore through the boosted header link, so HTMX owns the history entry of Home.
    await navigateToSiteHome(page);
    await waitForActionResponse(page, () => getHeaderNavLink(page, "Explore").click(), {
      method: "GET",
      pathname: "/explore",
      status: 200,
    });
    await expect(page).toHaveURL(/\/explore/);

    // Drop the cached copy of Home, mark this document, and reject the history refetch.
    await page.evaluate(() => {
      sessionStorage.removeItem("htmx-history-cache");
      window.__ocgBeforeReload = true;
    });
    await routeHtmxRequests(page, "/", (route) => fulfillRateLimited(route), "hx-history-restore-request");

    // Go back and wait for the rejected refetch and the reload that follows it.
    const rejection = waitForResponseMatching(page, { method: "GET", pathname: "/", status: 429 });
    const reloaded = page.waitForEvent("load");
    await page.goBack();
    await rejection;
    await reloaded;

    // Verify a new document shows Home.
    await expect(page).toHaveURL(buildE2eUrl("/"));
    await expect(page).toHaveTitle(TEST_SITE_TITLE);
    expect(await page.evaluate(() => window.__ocgBeforeReload)).toBeUndefined();
  });

  test("reloads Home when Back leaves a rate-limited standalone reload of a boosted page @smoke", async ({
    page,
  }) => {
    // Reach Explore through the boosted header link so Home and Explore share one history document.
    await navigateToSiteHome(page);
    const exploreResponse = await waitForActionResponse(
      page,
      () => getHeaderNavLink(page, "Explore").click(),
      {
        method: "GET",
        pathname: "/explore",
        status: 200,
      },
    );
    expect(exploreResponse.request().headers()["hx-boosted"]).toBe("true");
    await expect(page).toHaveURL(/\/explore/);

    // Serve the standalone 429 page on a full reload of Explore, then refresh the page.
    await page.route(
      (url) => url.pathname === "/explore",
      (route) =>
        route.request().headers()["hx-request"] === "true"
          ? route.continue()
          : fulfillStandaloneRateLimitPage(route),
    );
    await waitForActionResponse(page, () => page.reload(), {
      method: "GET",
      pathname: "/explore",
      status: 429,
    });
    await expect(page.getByRole("heading", { name: "Please wait a moment" })).toBeVisible();

    // Go back to Home and verify the standalone page reloads Home instead of staying stuck on 429.
    const homeLoaded = waitForResponseMatching(page, { method: "GET", pathname: "/", status: 200 });
    const reloaded = page.waitForEvent("load");
    await page.goBack();
    await homeLoaded;
    await reloaded;

    await expect(page).toHaveURL(buildE2eUrl("/"));
    await expect(page).toHaveTitle(TEST_SITE_TITLE);
    await expect(page.getByRole("heading", { name: "Please wait a moment" })).toBeHidden();
    await expect(getHeaderNavLink(page, "Explore")).toBeVisible();
  });
});

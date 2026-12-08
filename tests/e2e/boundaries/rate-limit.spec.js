import {
  selectImageFieldFile,
  TEST_UPLOAD_ASSET_PATHS,
  uploadImageField,
} from "../dashboard/form-helpers.js";
import { cleanupImagesCreatedBy } from "../data-graphs/images.js";
import { cleanupTemporaryUser, setupTemporaryUser, TEMP_PASSWORD } from "../data-graphs/users.js";
import { TEST_SITE_TITLE } from "../seed.js";
import {
  buildE2eUrl,
  dismissAlert,
  getHeaderNavLink,
  installCspViolationCollector,
  logInWithSeededUser,
  navigateToPath,
  navigateToSiteHome,
  waitForActionResponse,
  waitForResponseMatching,
} from "../utils.js";
import { expect, test } from "./fixtures.js";

// Real rejections of the rate limiter, which the default stack leaves off and its specs mock.
// The budgets are the ones of config/server-boundaries.yml; every test is a client of its own
// (see fixtures.js), so a budget spent here is not missing anywhere else.

const ACCOUNT_PATH = "/dashboard/user?tab=account";
// Budget of the explore routes per client address, and the seconds after which a spent request
// comes back. The first comes back that long after it was spent, so the test must spend the rest
// and reload within that time: more than twice the time an assertion is given to pass.
const EXPLORE_BURST = 5;
const EXPLORE_REFILL_SECS = 12;
// Seconds the only image upload of an account takes to come back.
const IMAGE_UPLOAD_REFILL_SECS = 600;
// Wait messages in the server's wording (handlers/rate_limit.rs), with the waits of those budgets.
const ACCOUNT_WAIT_MESSAGE = "Too many requests from your account. Please wait 10 minutes and try again.";
const NETWORK_WAIT_MESSAGE = "Too many requests from your network. Please wait 1 minute and try again.";

/**
 * Verifies the wait a rejection announces: between a second and the time one request takes to
 * come back.
 * @param {import("@playwright/test").APIResponse|import("@playwright/test").Response} response -
 *   Rejected response.
 * @param {number} refillSecs - Seconds one request of the budget takes to come back.
 * @returns {void}
 */
const expectRetryAfter = (response, refillSecs) => {
  const retryAfter = Number(response.headers()["retry-after"]);

  expect(retryAfter).toBeGreaterThanOrEqual(1);
  expect(retryAfter).toBeLessThanOrEqual(refillSecs);
};

test.describe("enforced rate limits", () => {
  test("a client over the explore budget gets the wait page, leaves it with Back and is served again", async ({
    page,
    request,
  }) => {
    const csp = await installCspViolationCollector(page);

    // Reach Explore through the boosted header link, so Home and Explore share one document.
    await navigateToSiteHome(page);
    const exploreResponse = await waitForActionResponse(
      page,
      () => getHeaderNavLink(page, "Explore").click(),
      { method: "GET", pathname: "/explore", status: 200 },
    );
    expect(exploreResponse.request().headers()["hx-boosted"]).toBe("true");
    await expect(page).toHaveURL(/\/explore/);

    // Spend what is left of the budget with script requests, until one is refused. The page
    // spent one request, so a whole budget of them is one more than it takes.
    let rejection;
    for (let spent = 0; spent < EXPLORE_BURST && rejection?.status() !== 429; spent += 1) {
      rejection = await request.get(buildE2eUrl("/explore"));
    }
    expect(rejection.status()).toBe(429);

    // Verify a script gets the wait message as marked plain text.
    expect(rejection.headers()["content-type"]).toBe("text/plain; charset=utf-8");
    expect(rejection.headers()["x-ocg-rate-limited"]).toBe("true");
    expectRetryAfter(rejection, EXPLORE_REFILL_SECS);
    await expect(rejection.text()).resolves.toBe(NETWORK_WAIT_MESSAGE);

    // Reload Explore and verify the document gets the standalone wait page, styled and with no
    // script or style refused by the content security policy.
    const waitPage = await waitForActionResponse(page, () => page.reload(), {
      method: "GET",
      pathname: "/explore",
      settle: false,
      status: 429,
    });
    expectRetryAfter(waitPage, EXPLORE_REFILL_SECS);
    expect(waitPage.headers()["content-security-policy"]).toMatch(/script-src 'self' 'sha256-/);
    const heading = page.getByRole("heading", { name: "Please wait a moment" });
    await expect(heading).toBeVisible();
    await expect(page).toHaveTitle("Too many requests");
    await expect(page.getByText(NETWORK_WAIT_MESSAGE)).toBeVisible();
    await expect(page.locator("#main-content")).toHaveCSS("display", "flex");
    expect(await csp.read()).toEqual([]);

    // Go back to Home, an entry of the same document, and verify the page's own script reloads
    // it instead of leaving the wait page under the Home address.
    const homeLoaded = waitForResponseMatching(page, { method: "GET", pathname: "/", status: 200 });
    const reloaded = page.waitForEvent("load");
    await page.goBack();
    await homeLoaded;
    await reloaded;
    await expect(page).toHaveURL(buildE2eUrl("/"));
    await expect(page).toHaveTitle(TEST_SITE_TITLE);
    await expect(heading).toBeHidden();
    expect(await csp.read()).toEqual([]);

    // Verify Explore is served again once a request has come back.
    await expect
      .poll(async () => (await request.get(buildE2eUrl("/explore"))).status(), {
        timeout: (EXPLORE_REFILL_SECS + 4) * 1000,
      })
      .toBe(200);
  });

  test("an account over its image upload budget sees the wait message in the photo field", async ({
    owned,
    page,
  }) => {
    // Own the account: the budget is per user, and a seeded one would stay spent for later tests.
    const user = owned.track(setupTemporaryUser({ label: "uploader" }), ({ userId }) => {
      cleanupImagesCreatedBy(userId);
      cleanupTemporaryUser(userId);
    });
    await logInWithSeededUser(page, { password: TEMP_PASSWORD, username: user.username });
    await navigateToPath(page, ACCOUNT_PATH);
    const photoField = page.locator('image-field[name="photo_url"]');
    const photoValue = photoField.locator('input[name="photo_url"]');

    // Upload a photo, which spends the budget of one upload.
    await uploadImageField(page, "photo_url", TEST_UPLOAD_ASSET_PATHS.logo);
    const storedPhotoUrl = await photoValue.inputValue();

    // Choose another photo and verify the upload is refused with the wait of that budget.
    const rejection = await selectImageFieldFile(page, "photo_url", TEST_UPLOAD_ASSET_PATHS.alternateLogo, {
      status: 429,
    });
    expectRetryAfter(rejection, IMAGE_UPLOAD_REFILL_SECS);

    // Verify the field shows the server's wait message, keeps the stored photo and offers a retry.
    await dismissAlert(page, { message: ACCOUNT_WAIT_MESSAGE });
    await expect(photoValue).toHaveValue(storedPhotoUrl);
    await expect(photoField.getByRole("button", { name: "Retry upload for Photo" })).toBeVisible();
  });
});

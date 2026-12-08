import { TEST_COMMUNITY_NAME, TEST_COMMUNITY_NAME_2, TEST_EVENT_SLUG, TEST_GROUP_SLUG } from "../seed.js";
import { expect, test } from "./fixtures.js";
import { REDIRECT_BASE_URL, REDIRECT_HOST_SUFFIX, REDIRECTOR_URL } from "./stack.js";

// The redirector reads its mappings from the database once, when it starts, so these tests only
// use seeded rows: the legacy URLs of the alpha group and its first event (20_groups.sql and
// 30_events.sql) and the legacy site of the first community (e2e-boundaries.sql). The second
// community has no legacy site.

// Legacy site unknown paths of the first community go to.
const LEGACY_BASE_URL = "https://legacy.example.com";
// Seeded legacy paths, as the redirector keys them, with the pages that replace them.
const LEGACY_EVENT_PATH = "/events/alpha-event-1";
const LEGACY_GROUP_PATH = "/groups/platform-ops-meetup";
const GROUP_PAGE_PATH = `/${TEST_COMMUNITY_NAME}/group/${TEST_GROUP_SLUG}`;
const EVENT_PAGE_PATH = `${GROUP_PAGE_PATH}/event/${TEST_EVENT_SLUG}`;

/**
 * Asks the redirector for a legacy path of a community, which it reads from the request host.
 * @param {import("@playwright/test").APIRequestContext} request - Request fixture.
 * @param {string} path - Legacy path, with its query.
 * @param {{ host?: string }} [options] - Request host, the first community's unless set.
 * @returns {Promise<import("@playwright/test").APIResponse>} Answer, without following it.
 */
const requestLegacyPath = (request, path, { host = `${TEST_COMMUNITY_NAME}.${REDIRECT_HOST_SUFFIX}` } = {}) =>
  request.get(`${REDIRECTOR_URL}${path}`, { headers: { host }, maxRedirects: 0 });

/**
 * Verifies a permanent redirect to a page of the server, and that the server serves that very
 * address, without sending the visitor on.
 * @param {import("@playwright/test").APIRequestContext} request - Request fixture.
 * @param {import("@playwright/test").APIResponse} response - Redirector answer.
 * @param {string} pagePath - Expected path on the server.
 * @returns {Promise<void>}
 */
const expectRedirectToServedPage = async (request, response, pagePath) => {
  const { location } = response.headers();
  expect(response.status()).toBe(308);
  expect(location).toBe(`${REDIRECT_BASE_URL}${pagePath}`);

  const page = await request.get(location, { maxRedirects: 0 });
  expect(page.status(), location).toBe(200);
};

test.describe("redirector", () => {
  test("legacy group and event paths redirect to pages the server serves", async ({ request }) => {
    await expectRedirectToServedPage(
      request,
      await requestLegacyPath(request, LEGACY_GROUP_PATH),
      GROUP_PAGE_PATH,
    );
    await expectRedirectToServedPage(
      request,
      await requestLegacyPath(request, LEGACY_EVENT_PATH),
      EVENT_PAGE_PATH,
    );
  });

  test("a known legacy path matches with a trailing slash and loses its query", async ({ request }) => {
    for (const [legacyPath, pagePath] of [
      [`${LEGACY_GROUP_PATH}/?utm_source=legacy`, GROUP_PAGE_PATH],
      [`${LEGACY_EVENT_PATH}/?ref=e2e&page=2`, EVENT_PAGE_PATH],
    ]) {
      const response = await requestLegacyPath(request, legacyPath);

      expect(response.status(), legacyPath).toBe(308);
      expect(response.headers().location, legacyPath).toBe(`${REDIRECT_BASE_URL}${pagePath}`);
    }
  });

  test("an unknown path goes to the legacy site with its query, or to the community page", async ({
    request,
  }) => {
    // The first community has a legacy site, which gets the request as it came. The location is
    // only read: the legacy host does not exist.
    const legacyPath = "/archive/2019/?page=2";
    const fallback = await requestLegacyPath(request, legacyPath);
    expect(fallback.status()).toBe(308);
    expect(fallback.headers().location).toBe(`${LEGACY_BASE_URL}${legacyPath}`);

    // The root is the community itself, legacy site or not.
    await expectRedirectToServedPage(
      request,
      await requestLegacyPath(request, "/"),
      `/${TEST_COMMUNITY_NAME}`,
    );

    // The second community has no legacy site, so every unknown path leads to its page.
    await expectRedirectToServedPage(
      request,
      await requestLegacyPath(request, legacyPath, {
        host: `${TEST_COMMUNITY_NAME_2}.${REDIRECT_HOST_SUFFIX}`,
      }),
      `/${TEST_COMMUNITY_NAME_2}`,
    );
  });

  test("hosts of no community are not found, while the health check answers on any host", async ({
    request,
  }) => {
    for (const host of [
      // A community that does not exist.
      `e2e-unknown-community.${REDIRECT_HOST_SUFFIX}`,
      // The redirect host itself, without a community.
      REDIRECT_HOST_SUFFIX,
      // A community under another domain.
      `${TEST_COMMUNITY_NAME}.redirects.example.com`,
    ]) {
      const response = await requestLegacyPath(request, LEGACY_GROUP_PATH, { host });
      expect(response.status(), host).toBe(404);

      const healthCheck = await requestLegacyPath(request, "/health-check", { host });
      expect(healthCheck.status(), host).toBe(200);
    }
  });
});

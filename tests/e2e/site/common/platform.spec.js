import { expect, test } from "../../fixtures.js";

import { TEST_UPLOAD_ASSET_PATHS } from "../../dashboard/form-helpers.js";
import { deleteAuthSession } from "../../data-graphs/auth-sessions.js";
import { cleanupTemporaryGroup, setupTemporaryGroup } from "../../data-graphs/groups.js";
import { cleanupStoredImage, setupStoredImage } from "../../data-graphs/images.js";
import { queryE2eDatabaseRows } from "../../database.js";
import {
  TEST_COMMUNITY_NAME,
  TEST_EVENT_IDS,
  TEST_EVENT_SLUGS,
  TEST_GROUP_SLUGS,
  TEST_OPEN_CHECK_IN_EVENT,
  TEST_SPEAKER_IMAGE_FILE_NAME,
  TEST_STORED_IMAGE_FILE_NAME,
  TEST_USER_CREDENTIALS,
} from "../../seed.js";
import {
  buildE2eUrl,
  logInWithSeededUser,
  navigateToPath,
  waitForActionResponse,
  waitForResponseMatching,
} from "../../utils.js";

const FAVICON_CACHE_CONTROL = "public, max-age=604800";
const SITE_FAVICON_URL = "https://static.example.com/e2e/favicon.ico";

const E2E_STORED_IMAGE_PATH = `/images/${TEST_STORED_IMAGE_FILE_NAME}`;
const FOREIGN_ORIGIN = "https://attacker.example";
const IMAGE_CACHE_CONTROL = "public, max-age=31536000, immutable";
const CROSS_ORIGIN_RESOURCE_POLICY = "cross-origin";
const SAME_ORIGIN_RESOURCE_POLICY = "same-origin";

// The seeded image on each serving route, embedded by a page fulfilled at EMBED_PAGE_PATH.
const EMBED_PAGE_PATH = "/e2e-image-embed";
const EMBEDDED_IMAGE_WIDTH = 512;
const EMBEDDED_IMAGES = [
  { key: "stored", path: E2E_STORED_IMAGE_PATH },
  { key: "open-graph", path: `/images/og/${TEST_STORED_IMAGE_FILE_NAME}` },
  { key: "badge", path: `/images/badges/${TEST_STORED_IMAGE_FILE_NAME}` },
];

const APPLE_TOUCH_ICON_PATHS = ["/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"];
const DISABLED_IDENTITY_PROVIDER_PATHS = [
  "/log-in/oauth2/github",
  "/log-in/oauth2/github/callback",
  "/log-in/oidc/linuxfoundation",
  "/log-in/oidc/linuxfoundation/callback",
];

// Public shared-cache pages; the event is TEST_EVENT_IDS.alpha.one.
const PUBLIC_PAGE_PATHS = [
  "/",
  `/${TEST_COMMUNITY_NAME}`,
  `/${TEST_COMMUNITY_NAME}/group/${TEST_GROUP_SLUGS.community1.alpha}`,
  `/${TEST_COMMUNITY_NAME}/group/${TEST_GROUP_SLUGS.community1.alpha}/event/${TEST_EVENT_SLUGS.alpha[0]}`,
];

// Vary of public shared-cache pages (PUBLIC_SHARED_CACHE_VARY in router.rs).
const PUBLIC_SHARED_CACHE_VARY = "x-ocg-commit-sha, hx-request, x-ocg-fetch";
// Credential pages also vary by Accept (CREDENTIAL_CACHE_VARY in handlers/badges.rs).
const CREDENTIAL_CACHE_VARY = `${PUBLIC_SHARED_CACHE_VARY}, accept`;
// The <html> start tag every viewer gets; the color theme and desktop version never reach it.
const HTML_START_TAG = '<html lang="en" class="h-full min-h-screen">';

// Seeded badge credential (public-pages.js) and a path no route serves.
const BADGE_CREDENTIAL_PATH = "/badges/credentials/dadadada-dada-dada-dada-dadadadada02";
const NOT_FOUND_PATH = "/missing-public-page";

// Public shared-cache pages checked against viewer preference signals.
const PREFERENCE_PAGE_PATHS = [...PUBLIC_PAGE_PATHS, "/explore", "/stats", "/docs"];
// Presentation-only viewer preferences a browser could send; the server must ignore them.
const VIEWER_PREFERENCE_HEADERS = {
  Cookie: "ocg_theme=dark; ocg_viewport_mode=desktop",
  "Sec-CH-Prefers-Color-Scheme": "dark",
};

// Redirector mappings seeded as legacy URLs in 20_groups.sql and 30_events.sql.
const SEEDED_REDIRECTS = [
  {
    legacyPath: "/events/alpha-event-1",
    newPath: `/${TEST_COMMUNITY_NAME}/group/${TEST_GROUP_SLUGS.community1.alpha}/event/${TEST_EVENT_SLUGS.alpha[0]}`,
  },
  {
    legacyPath: "/groups/platform-ops-meetup",
    newPath: `/${TEST_COMMUNITY_NAME}/group/${TEST_GROUP_SLUGS.community1.alpha}`,
  },
];

// Cookie holding the tower-sessions id, which is also the `auth_session` primary key.
const SESSION_COOKIE_NAME = "id";

// Logged-in and anonymous markers; public pages only render the placeholder that loads the user menu.
const LOGGED_IN_MARKER = 'data-logged-in="true"';
const LOGGED_OUT_MARKER = 'data-logged-in="false"';
const USER_MENU_PLACEHOLDER = 'hx-get="/section/user-menu"';

const CROSS_SITE_MUTATION_CASES = [
  {
    headers: { "Sec-Fetch-Site": "cross-site" },
    name: "Fetch Metadata cross-site signal",
  },
  {
    headers: { Origin: FOREIGN_ORIGIN },
    name: "foreign Origin",
  },
  {
    headers: {},
    name: "missing browser origin signals",
  },
];

// Global security headers emitted on every server response.
const EXPECTED_SECURITY_HEADERS = {
  "permissions-policy": "camera=(self), microphone=(), geolocation=(), payment=(), usb=()",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

// Required directives in the enforced global Content-Security-Policy header.
const EXPECTED_CSP_DIRECTIVES = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://tiles.openfreemap.org https://nominatim.openstreetmap.org",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
];

/**
 * Installs CSP violation collectors across both document events and Playwright-level console
 * and requestfailed hooks so violations inside dedicated blob workers are also captured.
 * @param {import("@playwright/test").Page} page Playwright page.
 * @returns {Promise<{read: () => Promise<Array<object>>}>} Collector handle.
 */
const installCspViolationCollector = async (page) => {
  const externalViolations = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /content security policy/i.test(message.text())) {
      externalViolations.push({ source: "console", text: message.text() });
    }
  });
  page.on("requestfailed", (request) => {
    const errorText = request.failure()?.errorText || "";
    if (/ERR_BLOCKED_BY_CSP/i.test(errorText)) {
      externalViolations.push({ errorText, source: "requestfailed", url: request.url() });
    }
  });
  await page.addInitScript(() => {
    window.__OCG_CSP_VIOLATIONS__ = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__OCG_CSP_VIOLATIONS__.push({
        blockedURI: event.blockedURI,
        effectiveDirective: event.effectiveDirective,
        pageUrl: window.location.href,
        violatedDirective: event.violatedDirective,
      });
    });
  });

  return {
    read: async () => {
      const domViolations = await page.evaluate(() => window.__OCG_CSP_VIOLATIONS__ ?? []);
      return [...domViolations, ...externalViolations];
    },
  };
};

test.describe("site platform request contracts", () => {
  test("health check is readiness-only", async ({ request }) => {
    // router.rs::health_check returns only StatusCode::OK.
    const response = await request.get(buildE2eUrl("/health-check"));

    // Verify the readiness probe stays empty and successful.
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBeUndefined();
    await expect(response.text()).resolves.toBe("");
  });

  test("livez is process liveness-only", async ({ request }) => {
    // router.rs::livez returns only StatusCode::OK without touching the database.
    const response = await request.get(buildE2eUrl("/livez"));

    // Verify the liveness probe stays empty and successful.
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBeUndefined();
    await expect(response.text()).resolves.toBe("");
  });

  test("responses carry global security headers, CSP, and conditional HSTS", async ({ request }) => {
    const isHttps = new URL(buildE2eUrl("/")).protocol === "https:";

    // Request a rendered page and the readiness probe.
    for (const path of ["/", "/health-check"]) {
      await test.step(path, async () => {
        const response = await request.get(buildE2eUrl(path));
        const headers = response.headers();

        // Verify the universal security headers, CSP directives, and HSTS scheme behavior.
        expect(response.status()).toBe(200);
        for (const [name, value] of Object.entries(EXPECTED_SECURITY_HEADERS)) {
          expect(headers[name], `${path} ${name}`).toBe(value);
        }
        const csp = headers["content-security-policy"] || "";
        expect(csp, `${path} script-src hashes`).toMatch(/script-src 'self'(?: 'sha256-[A-Za-z0-9+/=]+'){3}/);
        for (const directive of EXPECTED_CSP_DIRECTIVES) {
          expect(csp, `${path} ${directive}`).toContain(directive);
        }
        expect(headers["content-security-policy-report-only"]).toBeUndefined();
        if (isHttps) {
          expect(headers["strict-transport-security"]).toBe("max-age=31536000");
        } else {
          expect(headers["strict-transport-security"]).toBeUndefined();
        }
      });
    }
  });

  test("enforced CSP emits zero securitypolicyviolation events across site and dashboard widgets", async ({
    checkInManagerGroupPage,
    organizerGroupPage,
    page,
  }) => {
    // Install violation collectors before navigating any page.
    const pageCsp = await installCspViolationCollector(page);
    const organizerCsp = await installCspViolationCollector(organizerGroupPage);
    const checkInCsp = await installCspViolationCollector(checkInManagerGroupPage);

    // Visit public pages, stats, and badge verification.
    for (const path of [...PUBLIC_PAGE_PATHS, "/stats", "/badges/verify"]) {
      await test.step(`public page ${path}`, async () => {
        await navigateToPath(page, path);
        expect(await pageCsp.read(), path).toEqual([]);
      });
    }

    // Visit the standalone docs index (no app shell / HTMX) to verify its linked stylesheets stay CSP-clean.
    await test.step("standalone docs index", async () => {
      await page.goto(buildE2eUrl("/static/docs/index.html"), { waitUntil: "load" });
      await expect(page.locator("#app")).toBeVisible();
      expect(await pageCsp.read(), "/static/docs/index.html").toEqual([]);
    });

    // Visit /explore map view with a deterministic basemap whose GeoJSON source URL lives on
    // tiles.openfreemap.org so MapLibre's blob worker actually fetches under connect-src.
    await test.step("/explore map view", async () => {
      const probeSourceUrl = "https://tiles.openfreemap.org/csp-probe.geojson";
      await page.route(/^https:\/\/tiles\.openfreemap\.org\/styles\/(?:bright|fiord)$/, (route) =>
        route.fulfill({
          headers: { "access-control-allow-origin": "*" },
          json: {
            layers: [{ id: "csp-probe", source: "csp-probe", type: "circle" }],
            sources: {
              "csp-probe": {
                attribution: "OpenFreeMap",
                data: probeSourceUrl,
                type: "geojson",
              },
            },
            version: 8,
          },
        }),
      );
      await page.route(probeSourceUrl, (route) =>
        route.fulfill({
          headers: { "access-control-allow-origin": "*" },
          json: { features: [], type: "FeatureCollection" },
        }),
      );
      const styleResponse = waitForResponseMatching(page, {
        method: "GET",
        pathname: /^\/styles\/(?:bright|fiord)$/,
        status: 200,
        urlIncludes: "https://tiles.openfreemap.org/",
      });
      const workerSourceResponse = waitForResponseMatching(page, {
        method: "GET",
        status: 200,
        urlEndsWith: probeSourceUrl,
      });
      await navigateToPath(page, "/explore?entity=events&view_mode=map");
      await styleResponse;
      await workerSourceResponse;
      await expect(page.locator("#map-box canvas")).toBeVisible({ timeout: 15000 });
      await expect(page.locator("#map-box").getByText("OpenFreeMap")).toBeVisible({ timeout: 15000 });
      await page.unroute(/^https:\/\/tiles\.openfreemap\.org\/styles\/(?:bright|fiord)$/);
      await page.unroute(probeSourceUrl);
      expect(await pageCsp.read(), "/explore map").toEqual([]);
    });

    // Visit /explore calendar view and open a "+N more" popover so FullCalendar loads its
    // embedded fcicons data: font under font-src 'self' data:.
    await test.step("/explore calendar popover", async () => {
      const now = new Date();
      const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 15, 10, 0, 0));
      const baseTs = Math.floor(nextMonth.getTime() / 1000);
      const crowdedEvents = Array.from({ length: 5 }, (_, index) => ({
        community_name: TEST_COMMUNITY_NAME,
        ends_at: baseTs + (index + 1) * 3600,
        event_id: `00000000-0000-4000-8000-00000000010${index}`,
        group_name: "CSP Calendar Group",
        group_slug: TEST_GROUP_SLUGS.community1.alpha,
        kind: "virtual",
        name: `CSP Calendar Event ${index + 1}`,
        slug: `csp-calendar-event-${index + 1}`,
        starts_at: baseTs + index * 3600,
        timezone: "UTC",
      }));
      await page.route(/\/explore\/events\/search\?/, (route) =>
        route.fulfill({ json: { events: crowdedEvents, total: crowdedEvents.length, truncated: false } }),
      );
      await navigateToPath(page, "/explore?entity=events&view_mode=calendar");
      await waitForActionResponse(page, () => page.getByRole("button", { name: "Next month" }).click(), {
        method: "GET",
        pathname: "/explore/events/search",
        status: 200,
      });
      await page.locator(".fc-daygrid-more-link").first().click();
      const popover = page.locator(".fc-popover");
      await expect(popover).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await popover.locator(".fc-popover-close").click();
      await expect(popover).toHaveCount(0);
      await page.unroute(/\/explore\/events\/search\?/);
      expect(await pageCsp.read(), "/explore calendar popover").toEqual([]);
    });

    // Visit /docs so Docsify and scoped styles render under CSP.
    await test.step("/docs shell", async () => {
      await navigateToPath(page, "/docs");
      await expect(page.locator(".ocg-docs-root .sidebar-nav")).toBeVisible({ timeout: 15000 });
      await expect(page.locator(".ocg-docs-root .content")).toBeVisible({ timeout: 15000 });
      expect(await pageCsp.read(), "/docs").toEqual([]);
    });

    // Visit EasyMDE form and wait for the image cropper to decode and render its blob URL image under CSP.
    await test.step("EasyMDE form and image cropper", async () => {
      await navigateToPath(organizerGroupPage, "/dashboard/group?tab=settings");
      await expect(organizerGroupPage.locator("markdown-editor#description .editor-toolbar")).toBeVisible();
      const logoField = organizerGroupPage.locator('image-field[name="logo_url"]');
      await logoField.locator('input[type="file"]').setInputFiles(TEST_UPLOAD_ASSET_PATHS.webpLogoSource);
      const cropperDialog = logoField.locator("image-cropper").getByRole("dialog");
      await expect(cropperDialog).toBeVisible();
      await expect(cropperDialog.getByRole("button", { name: "Apply crop" })).toBeEnabled();
      await cropperDialog.getByRole("button", { name: "Cancel" }).click();
      await expect(cropperDialog).toBeHidden();
      expect(await organizerCsp.read(), "EasyMDE and image cropper").toEqual([]);
    });

    // Open the real QR check-in scanner modal and verify the real QrScanner blob worker runs
    // and answers a scan request under worker-src 'self' blob:.
    await test.step("QR check-in scanner", async () => {
      await navigateToPath(checkInManagerGroupPage, "/dashboard/group?tab=check-in");
      await checkInManagerGroupPage
        .locator("[data-group-check-in-open]", { hasText: TEST_OPEN_CHECK_IN_EVENT.name })
        .click();
      const scannerModal = checkInManagerGroupPage.locator("#group-check-in-scanner-modal");
      await expect(scannerModal).toBeVisible();
      const workerResult = await checkInManagerGroupPage.evaluate(async () => {
        const { default: QrScanner } = await import("/static/vendor/js/qr-scanner.min.js");
        const hadDetector = "BarcodeDetector" in window;
        const originalDetector = window.BarcodeDetector;
        let engine;
        try {
          // Force the blob Worker fallback even on Chromium builds with native BarcodeDetector.
          delete window.BarcodeDetector;
          engine = await QrScanner.createQrEngine();
          if (!(engine instanceof Worker)) {
            return { isWorker: false, responded: false };
          }
          const canvas = document.createElement("canvas");
          canvas.width = 64;
          canvas.height = 64;
          try {
            await QrScanner.scanImage(canvas, { qrEngine: engine });
            return { isWorker: true, responded: true };
          } catch (error) {
            return { isWorker: true, responded: /no qr code found/i.test(String(error)) };
          }
        } finally {
          if (hadDetector) {
            window.BarcodeDetector = originalDetector;
          }
          if (engine && typeof engine.terminate === "function") {
            engine.terminate();
          }
        }
      });
      expect(workerResult).toEqual({ isWorker: true, responded: true });
      await scannerModal.getByRole("button", { name: "Close", exact: true }).click();
      await expect(scannerModal).toBeHidden();
      expect(await checkInCsp.read(), "QR check-in scanner").toEqual([]);
    });
  });

  test("favicon redirects to the configured site favicon with a cacheable response", async ({ request }) => {
    // router.rs::favicon redirects to site.favicon_url seeded in 00_site.sql.
    const response = await request.get(buildE2eUrl("/favicon.ico"), { maxRedirects: 0 });

    // Verify the redirect target and the week-long cache directive.
    expect(response.status()).toBe(303);
    expect(response.headers().location).toBe(SITE_FAVICON_URL);
    expect(response.headers()["cache-control"]).toBe(FAVICON_CACHE_CONTROL);
  });

  test("apple touch icon probes return not found", async ({ request }) => {
    for (const path of APPLE_TOUCH_ICON_PATHS) {
      await test.step(path, async () => {
        // The router registers both apple-touch-icon paths as explicit 404s.
        const response = await request.get(buildE2eUrl(path));

        // Verify mobile icon probes do not fall through to another route.
        expect(response.status()).toBe(404);
      });
    }
  });

  test("disabled OAuth and OIDC routes return not found", async ({ request }) => {
    for (const path of DISABLED_IDENTITY_PROVIDER_PATHS) {
      await test.step(path, async () => {
        // router.rs registers these identity routes only when their login flags are enabled.
        const response = await request.get(buildE2eUrl(path), { maxRedirects: 0 });

        // Verify the e2e config keeps disabled providers unreachable.
        expect(response.status()).toBe(404);
        expect(response.headers().location).toBeUndefined();
      });
    }
  });

  test("login page omits disabled OAuth and OIDC provider links", async ({ page }) => {
    // Load the login page rendered with tests/e2e/config/server.yml provider flags.
    await navigateToPath(page, "/log-in");
    const main = page.getByRole("main");

    // Verify template branches for GitHub OAuth and Linux Foundation OIDC stay absent.
    await expect(main.getByRole("heading", { name: "Log In" })).toBeVisible();
    await expect(main.locator('a[href^="/log-in/oauth2/"]')).toHaveCount(0);
    await expect(main.locator('a[href^="/log-in/oidc/"]')).toHaveCount(0);
    await expect(main.getByRole("link", { name: "GitHub", exact: true })).toHaveCount(0);
    await expect(main.getByRole("link", { name: "Linux Foundation SSO", exact: true })).toHaveCount(0);
  });

  test("stored images use immutable same-origin response headers", async ({ request }) => {
    // handlers/images.rs allows /images/{file} only with same-origin Origin/Referer evidence.
    const response = await request.get(buildE2eUrl(E2E_STORED_IMAGE_PATH), {
      headers: { Referer: buildE2eUrl(`/${TEST_COMMUNITY_NAME}`) },
    });
    const headers = response.headers();

    // Verify the stored image response matches serve_image headers.
    expect(response.status()).toBe(200);
    expect(headers["cache-control"]).toBe(IMAGE_CACHE_CONTROL);
    expect(headers["content-type"]).toBe("image/png");
    expect(headers["cross-origin-resource-policy"]).toBe(SAME_ORIGIN_RESOURCE_POLICY);
    expect(headers["x-content-type-options"]).toBe("nosniff");
  });

  test("stored images reject foreign hotlinking evidence", async ({ request }) => {
    // handlers/images.rs rejects before storage lookup when Origin/Referer is off-site.
    const response = await request.get(buildE2eUrl(E2E_STORED_IMAGE_PATH), {
      headers: { Referer: `${FOREIGN_ORIGIN}/article` },
    });

    // Verify the hotlinking guard returns the real handler status.
    expect(response.status()).toBe(403);
  });

  test("Open Graph and badge image routes serve a stored image only while it is referenced", async ({
    owned,
    request,
  }) => {
    // Store two images with different bytes that no community, group or badge references yet.
    const openGraphImage = owned.track(setupStoredImage(), cleanupStoredImage);
    const artworkImage = owned.track(
      setupStoredImage({ sourceFileName: TEST_SPEAKER_IMAGE_FILE_NAME }),
      cleanupStoredImage,
    );

    // Read both from the plain route, so the public routes' 404s come from the missing reference
    // and each public response can be compared with its own image.
    const storedBytes = {};
    for (const { fileName } of [openGraphImage, artworkImage]) {
      const response = await request.get(buildE2eUrl(`/images/${fileName}`), {
        headers: { Referer: buildE2eUrl(`/${TEST_COMMUNITY_NAME}`) },
      });
      expect(response.status(), fileName).toBe(200);
      storedBytes[fileName] = await response.body();
    }
    expect(storedBytes[openGraphImage.fileName]).not.toEqual(storedBytes[artworkImage.fileName]);
    await expectPublicImagesNotFound(request, [openGraphImage, artworkImage]);

    // Reference one as the Open Graph image and the other as badge artwork of an active group.
    const { groupId } = owned.track(
      setupTemporaryGroup({
        artworkFileName: artworkImage.fileName,
        ogImageUrl: `/images/${openGraphImage.fileName}`,
        withArtwork: true,
      }),
      ({ groupId: trackedGroupId }) => cleanupTemporaryGroup(trackedGroupId),
    );

    // Verify each public route serves only the image referenced for it, for embedding anywhere.
    for (const { referenced, unreferenced, route } of [
      { referenced: openGraphImage, route: "og", unreferenced: artworkImage },
      { referenced: artworkImage, route: "badges", unreferenced: openGraphImage },
    ]) {
      const url = buildE2eUrl(`/images/${route}/${referenced.fileName}`);
      const response = await request.get(url);
      expect(response.status(), url).toBe(200);
      expect(response.headers()["cross-origin-resource-policy"], url).toBe(CROSS_ORIGIN_RESOURCE_POLICY);
      expect(await response.body(), url).toEqual(storedBytes[referenced.fileName]);

      const otherUrl = buildE2eUrl(`/images/${route}/${unreferenced.fileName}`);
      expect((await request.get(otherUrl)).status(), otherUrl).toBe(404);
    }

    // Remove the group, and with it both references: both public routes refuse the images again.
    cleanupTemporaryGroup(groupId);
    await expectPublicImagesNotFound(request, [openGraphImage, artworkImage]);
  });

  test("browsers embed Open Graph and badge images across origins but not stored images", async ({
    page,
  }) => {
    // The embedder page is fulfilled by the route below and never reaches the stack, so its origin
    // only needs to be another site: the other loopback hostname.
    const siteOrigin = new URL(buildE2eUrl("/")).origin;
    const crossOriginUrl = new URL(buildE2eUrl(EMBED_PAGE_PATH));
    crossOriginUrl.hostname = crossOriginUrl.hostname === "localhost" ? "127.0.0.1" : "localhost";
    expect(crossOriginUrl.origin).not.toBe(siteOrigin);

    // A fulfilled page sits in Chromium's public address space, whose Local Network Access check
    // would refuse the loopback server before it answers; a public embedder never meets that check.
    await page.context().grantPermissions(["local-network-access"], { origin: crossOriginUrl.origin });

    await test.step("a same-origin page renders the image from every route", async () => {
      await loadImageEmbedPage(page, buildE2eUrl(EMBED_PAGE_PATH), {
        badge: 200,
        "open-graph": 200,
        stored: 200,
      });

      for (const { key } of EMBEDDED_IMAGES) {
        await expect.poll(() => readImageWidth(page, key), { message: key }).toBe(EMBEDDED_IMAGE_WIDTH);
      }
    });

    await test.step("a cross-origin page renders only the Open Graph and badge images", async () => {
      const responses = await loadImageEmbedPage(page, crossOriginUrl.href, {
        badge: 200,
        "open-graph": 200,
        stored: 403,
      });

      for (const { key } of EMBEDDED_IMAGES) {
        // Verify the browser sent the evidence the server reads: only the embedder's origin as Referer.
        const requestHeaders = await responses[key].request().allHeaders();
        expect(requestHeaders.origin, key).toBeUndefined();
        expect(requestHeaders.referer, key).toBe(`${crossOriginUrl.origin}/`);

        // Verify the refused stored image stays empty while the public ones render.
        await expect
          .poll(() => readImageWidth(page, key), { message: key })
          .toBe(key === "stored" ? 0 : EMBEDDED_IMAGE_WIDTH);
      }
    });
  });

  for (const crossSiteCase of CROSS_SITE_MUTATION_CASES) {
    test(`cross-site POST is rejected for ${crossSiteCase.name}`, async ({ request }) => {
      // router.rs::enforce_browser_same_origin rejects unsafe browser signals before handlers run.
      const response = await request.post(buildE2eUrl("/log-in"), {
        form: { password: "wrong-password", username: "wrong-user" },
        headers: crossSiteCase.headers,
        maxRedirects: 0,
      });

      // Verify the login mutation is blocked before it can create a session or redirect.
      expect(response.status()).toBe(403);
      expect(response.headers()["set-cookie"]).toBeUndefined();
      expect(response.headers().location).toBeUndefined();
    });
  }

  test("every redirector target path resolves to a page", async ({ request }) => {
    // The redirector sends legacy URLs to list_redirects() new_path values on this server.
    const redirects = queryE2eDatabaseRows(
      "select community_name, legacy_path, new_path from list_redirects()",
    ).map(([communityName, legacyPath, newPath]) => ({ communityName, legacyPath, newPath }));

    // Verify the seeded mappings are listed with normalized legacy paths.
    expect(redirects).toEqual(
      expect.arrayContaining(
        SEEDED_REDIRECTS.map((redirect) => ({ communityName: TEST_COMMUNITY_NAME, ...redirect })),
      ),
    );

    for (const { newPath } of redirects) {
      await test.step(newPath, async () => {
        // Verify the target answers 200, or 307 to a page that answers 200.
        const response = await request.get(buildE2eUrl(newPath), { maxRedirects: 0 });
        if (response.status() === 307) {
          const location = new URL(response.headers().location, buildE2eUrl(newPath));
          const redirected = await request.get(location.href, { maxRedirects: 0 });
          expect(redirected.status()).toBe(200);
        } else {
          expect(response.status()).toBe(200);
        }
      });
    }
  });

  test("stateless badge verification accepts headerless POSTs and rejects cross-site POSTs", async ({
    request,
  }) => {
    const credential = BADGE_CREDENTIAL_PATH.split("/").pop();

    // Headerless CLI/API requests succeed without Sec-Fetch-Site, Origin, or Referer headers.
    const response = await request.post(buildE2eUrl("/badges/verify"), {
      multipart: { credential },
    });
    expect(response.status()).toBe(200);
    await expect(response.text()).resolves.toContain("Valid and active");

    // Explicit cross-site browser requests are still rejected with 403.
    const crossSiteResponse = await request.post(buildE2eUrl("/badges/verify"), {
      headers: { "Sec-Fetch-Site": "cross-site" },
      multipart: { credential },
    });
    expect(crossSiteResponse.status()).toBe(403);
  });

  test("cross-site page view POST is rejected before analytics are accepted", async ({ request }) => {
    // event::track_view also requires same-origin evidence, but the router middleware rejects first.
    const response = await request.post(buildE2eUrl(`/events/${TEST_EVENT_IDS.alpha.one}/views`), {
      headers: { "Sec-Fetch-Site": "cross-site" },
    });

    // Verify public analytics mutations are covered by the same browser-origin contract.
    expect(response.status()).toBe(403);
  });
});

test.describe("public pages with a session cookie", () => {
  test("a valid session gets the anonymous shared-cache page", async ({ member1Page }) => {
    // Positive control: the same request context is logged in on the private user menu section.
    const userMenu = await member1Page.request.get(buildE2eUrl("/section/user-menu"));
    expect(userMenu.status()).toBe(200);
    await expect(userMenu.text()).resolves.toContain(LOGGED_IN_MARKER);

    for (const path of PUBLIC_PAGE_PATHS) {
      await test.step(path, async () => {
        // Verify the cookie neither personalizes nor reaches the shared-cache response.
        await expectAnonymousPublicPage(member1Page.request, path);
      });
    }
  });

  test("a stale session cookie is not removed by shared-cache pages", async ({ browser, browserHealth }) => {
    // Create an isolated browser context and page.
    const context = await browser.newContext();
    browserHealth.track(context);
    const page = await context.newPage();

    try {
      // Log in with a dedicated context, then delete its session so the cookie becomes stale.
      await logInWithSeededUser(page, TEST_USER_CREDENTIALS.empty);
      const sessionCookie = await getSessionCookie(context);
      deleteAuthSession({ authSessionId: sessionCookie.value });

      for (const path of PUBLIC_PAGE_PATHS) {
        await test.step(path, async () => {
          // Verify the public response carries no removal cookie (BUG-10).
          await expectAnonymousPublicPage(page.request, path);
        });
      }

      // Verify the stale cookie is still sent, so the private user menu sees it and removes it.
      const keptCookie = await getSessionCookie(context);
      expect(keptCookie.value).toBe(sessionCookie.value);
      const userMenu = await page.request.get(buildE2eUrl("/section/user-menu"));
      expect(userMenu.status()).toBe(200);
      await expect(userMenu.text()).resolves.toContain(LOGGED_OUT_MARKER);
      expect(userMenu.headers()["set-cookie"]).toMatch(new RegExp(`^${SESSION_COOKIE_NAME}=;`));
    } finally {
      // Close the isolated browser context.
      await context.close();
    }
  });
});

test.describe("viewer preference signals do not reach shared-cache pages", () => {
  test("public pages ignore the color theme and desktop version signals", async ({ request }) => {
    for (const path of PREFERENCE_PAGE_PATHS) {
      await test.step(path, async () => {
        // Send the preference cookies and the color scheme client hint.
        const headers = await expectAnonymousPublicPage(request, path, VIEWER_PREFERENCE_HEADERS);

        // Verify the server does not ask for client hints either.
        expect(headers["accept-ch"]).toBeUndefined();
        expect(headers["critical-ch"]).toBeUndefined();
      });
    }
  });

  test("the not found page ignores viewer preference signals", async ({ request }) => {
    // Request a missing page with the preference signals.
    const response = await request.get(buildE2eUrl(NOT_FOUND_PATH), {
      headers: VIEWER_PREFERENCE_HEADERS,
      maxRedirects: 0,
    });
    const headers = response.headers();

    // Verify the shared-cache 404 stays the same for every viewer.
    expect(response.status()).toBe(404);
    expect(headers["cache-control"]).toMatch(/^public\b/);
    expect(headers.vary).toBe(PUBLIC_SHARED_CACHE_VARY);
    expect(headers["set-cookie"]).toBeUndefined();
    expect(getHtmlStartTag(await response.text())).toBe(HTML_START_TAG);
  });

  test("badge pages ignore viewer preference signals", async ({ request }) => {
    // Request the shared-cache credential page with the preference signals.
    const credential = await request.get(buildE2eUrl(BADGE_CREDENTIAL_PATH), {
      headers: VIEWER_PREFERENCE_HEADERS,
      maxRedirects: 0,
    });
    const credentialHeaders = credential.headers();

    // Verify it keeps its own Vary, sets no cookie and renders the shared start tag.
    expect(credential.status()).toBe(200);
    expect(credentialHeaders["cache-control"]).toMatch(/^public\b/);
    expect(credentialHeaders.vary).toBe(CREDENTIAL_CACHE_VARY);
    expect(credentialHeaders["set-cookie"]).toBeUndefined();
    expect(getHtmlStartTag(await credential.text())).toBe(HTML_START_TAG);

    // Verify the no-store verification form renders the shared start tag too.
    const verify = await request.get(buildE2eUrl("/badges/verify"), {
      headers: VIEWER_PREFERENCE_HEADERS,
      maxRedirects: 0,
    });
    expect(verify.status()).toBe(200);
    expect(getHtmlStartTag(await verify.text())).toBe(HTML_START_TAG);
  });
});

/**
 * Asserts a public page answers with an anonymous, cookie-free shared-cache response whose
 * `<html>` start tag is the same for every viewer.
 * @param {import("@playwright/test").APIRequestContext} request - Request context to send with.
 * @param {string} path - Public page path.
 * @param {Record<string, string>} [headers] - Extra request headers.
 * @returns {Promise<Record<string, string>>} Response headers.
 */
const expectAnonymousPublicPage = async (request, path, headers = {}) => {
  const response = await request.get(buildE2eUrl(path), { headers, maxRedirects: 0 });
  const responseHeaders = response.headers();
  const body = await response.text();

  expect(response.status()).toBe(200);
  expect(responseHeaders["cache-control"]).toMatch(/^public\b/);
  expect(responseHeaders.vary).toBe(PUBLIC_SHARED_CACHE_VARY);
  expect(responseHeaders["set-cookie"]).toBeUndefined();
  expect(getHtmlStartTag(body)).toBe(HTML_START_TAG);
  expect(body).toContain(USER_MENU_PLACEHOLDER);
  expect(body).not.toContain(LOGGED_IN_MARKER);

  return responseHeaders;
};

/**
 * Checks that the Open Graph and badge image routes both answer 404 for each stored image.
 * @param {import("@playwright/test").APIRequestContext} request - Request context.
 * @param {{ fileName: string }[]} images - Images created by `setupStoredImage`.
 * @returns {Promise<void>}
 */
const expectPublicImagesNotFound = async (request, images) => {
  for (const { fileName } of images) {
    for (const route of ["og", "badges"]) {
      const url = buildE2eUrl(`/images/${route}/${fileName}`);
      expect((await request.get(url)).status(), url).toBe(404);
    }
  }
};

/**
 * Returns the `<html>` start tag of a page. Only the tag is inspected: the critical style holds
 * `data-theme` and the user menu buttons carry `data-viewport-mode`.
 * @param {string} body - Response body.
 * @returns {string|undefined} Start tag, or undefined when the body has none.
 */
const getHtmlStartTag = (body) => body.match(/<html\b[^>]*>/u)?.[0];

/** Returns the session cookie of a browser context, failing when it is missing. */
const getSessionCookie = async (context) => {
  const sessionCookie = (await context.cookies()).find((cookie) => cookie.name === SESSION_COOKIE_NAME);

  expect(sessionCookie, "authenticated context should carry a session cookie").toBeDefined();

  return sessionCookie;
};

/**
 * Opens a bare HTML page, fulfilled at a URL without the site's CSP, that embeds every
 * `EMBEDDED_IMAGES` route of the site origin with its key as alt text, and waits for each image
 * response with the expected status.
 * @param {import("@playwright/test").Page} page - Page to load the embed page in.
 * @param {string} url - Absolute URL of the embed page, on any origin.
 * @param {Record<string, number>} statuses - Expected response status by `EMBEDDED_IMAGES` key.
 * @returns {Promise<Record<string, import("@playwright/test").Response>>} Image responses by key.
 */
const loadImageEmbedPage = async (page, url, statuses) => {
  const siteOrigin = new URL(buildE2eUrl("/")).origin;
  const images = EMBEDDED_IMAGES.map(({ key, path }) => `<img alt="${key}" src="${siteOrigin}${path}">`);
  await page.route(url, (route) =>
    route.fulfill({
      body: `<!doctype html><html lang="en"><title>Embed</title><main>${images.join("")}</main></html>`,
      contentType: "text/html",
    }),
  );

  // Wait for every image route while the page loads.
  const [responses] = await Promise.all([
    Promise.all(
      EMBEDDED_IMAGES.map(({ key, path }) =>
        waitForResponseMatching(page, { method: "GET", status: statuses[key], urlEndsWith: path }),
      ),
    ),
    page.goto(url),
  ]);

  return Object.fromEntries(EMBEDDED_IMAGES.map(({ key }, index) => [key, responses[index]]));
};

/**
 * Returns the rendered width of an embedded image once the browser has finished loading it, 0
 * when it was refused, or -1 while it is still loading.
 * @param {import("@playwright/test").Page} page - Page showing the embed page.
 * @param {string} key - `EMBEDDED_IMAGES` key, the image's alt text.
 * @returns {Promise<number>} Natural width of the image.
 */
const readImageWidth = (page, key) =>
  page
    .getByRole("img", { exact: true, name: key })
    .evaluate((image) => (image.complete ? image.naturalWidth : -1));

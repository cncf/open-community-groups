import { expect, test, testAtBothWidths } from "../../fixtures.js";

import { TEST_COMMUNITY_NAME, TEST_GROUP_NAMES, TEST_GROUP_SLUGS } from "../../seed.js";
import {
  BASEMAP_STYLE_URLS,
  expectDarkTheme,
  expectNoDuplicateIds,
  expectPaginationNavigation,
  navigateToPath,
  pickThemeFromAccountMenu,
  routeEmptyBasemap,
  trackBasemapStyleRequests,
  useTheme,
  waitForActionResponse,
} from "../../utils.js";

// Path of the explore group card requested when a map marker opens its tooltip.
const GROUP_CARD_PATHNAME = /^\/explore\/groups\/[0-9a-f-]+\/card$/;

test.describe("site explore groups page", () => {
  testAtBothWidths("bare landing lists groups from every community", async ({ page }) => {
    // Load Explore with no community selected.
    await navigateToPath(page, "/explore?entity=groups");

    // Verify groups from both seeded communities are listed.
    const groupCards = page.locator("#cards-list article");
    await expect(groupCards.filter({ hasText: TEST_GROUP_NAMES.alpha })).toHaveCount(1);
    await expect(groupCards.filter({ hasText: TEST_GROUP_NAMES.delta })).toHaveCount(1);
  });

  test("renders no duplicate ids", async ({ page }) => {
    // Load groups for one community, so the community-dependent filters render too.
    await navigateToPath(page, `/explore?entity=groups&community[0]=${TEST_COMMUNITY_NAME}`);

    // Wait for the Lit filters of the sidebar and the phone sheet to render.
    await expect(page.locator("#groups-form collapsible-filter ul").first()).toBeAttached();
    await expect(page.locator("#groups-form-mobile collapsible-filter ul").first()).toBeAttached();

    // Verify the duplicated filter markup keeps every id unique.
    await expectNoDuplicateIds(page);
  });

  test("moves between group result pages and restores the first card", async ({ page }) => {
    // Paginate seeded group cards with one result per page.
    await expectPaginationNavigation(
      page,
      `/explore?entity=groups&community[0]=${TEST_COMMUNITY_NAME}&limit=1&offset=0`,
      "#cards-list article",
    );
  });

  test("restores every group filter and sort option from the URL", async ({ page }) => {
    // Build a URL containing every supported group filter and sort option.
    const filters = new URLSearchParams({
      entity: "groups",
      "community[0]": TEST_COMMUNITY_NAME,
      "group_category[0]": "e2e-category-one",
      "region[0]": "north-america",
      sort_by: "name",
    });

    // Load the filtered groups page.
    await navigateToPath(page, `/explore?${filters.toString()}`);

    // Find the desktop form and verify every control restores its URL value.
    const desktopForm = page.locator("#groups-form");
    await expect(desktopForm).toBeAttached();
    await expect(desktopForm.locator('collapsible-filter[name="community"]')).toHaveAttribute(
      "selected",
      JSON.stringify([TEST_COMMUNITY_NAME]),
    );
    await expect(desktopForm.locator('collapsible-filter[name="group_category"]')).toHaveAttribute(
      "selected",
      JSON.stringify(["e2e-category-one"]),
    );
    await expect(desktopForm.locator('collapsible-filter[name="region"]')).toHaveAttribute(
      "selected",
      JSON.stringify(["north-america"]),
    );
    await expect(page.locator("#sort_selector")).toHaveValue("name");
    await expect(page.getByText(TEST_GROUP_NAMES.alpha, { exact: true })).toBeVisible();
  });

  test("switches sort options and entity while preserving the search", async ({ page }) => {
    // Load a filtered group search before changing its sort and entity.
    await navigateToPath(
      page,
      `/explore?entity=groups&community[0]=${TEST_COMMUNITY_NAME}&ts_query=Observability`,
    );

    // Switch to date sorting and wait for the group list to refresh.
    await expect(page.locator("#sort_selector")).toHaveValue("name");
    await waitForActionResponse(page, () => page.locator("#sort_selector").selectOption("date"), {
      method: "GET",
      params: { sort_by: "date" },
      pathname: "/explore/groups-section",
      status: 200,
    });
    await expect(page.locator("#sort_selector")).toHaveValue("date");
    await expect(page).toHaveURL(/[?&]sort_by=date(&|$)/);

    // Switch to events from the sidebar and verify the existing search value is preserved.
    const eventsButton = page
      .locator("#explore-filters")
      .getByRole("button", { name: "Events", exact: true });
    await waitForActionResponse(page, () => eventsButton.click(), {
      method: "GET",
      params: { ts_query: "Observability" },
      pathname: "/explore/events-section",
      status: 200,
    });
    await expect(page.getByPlaceholder("Search events")).toHaveValue("Observability");
    await expect(page.locator("#events-form")).toBeAttached();
  });

  test("opens and dismisses group filters from the mobile backdrop @mobile", async ({ page }) => {
    // Load community groups using the mobile project viewport.
    await navigateToPath(page, `/explore?entity=groups&community[0]=${TEST_COMMUNITY_NAME}`);

    // Open the filter drawer and verify its mobile form is available.
    const drawer = page.locator("#drawer-filters");
    const backdrop = page.locator("#drawer-backdrop");
    await page.getByRole("button", { name: "Open filters" }).click();
    await expect(drawer).toBeVisible();
    await expect(backdrop).toBeVisible();
    await expect(page.locator("#groups-form-mobile")).toBeAttached();

    // Dismiss the drawer through its backdrop and verify both become hidden.
    await backdrop.click({ position: { x: 350, y: 50 } });
    await expect(drawer).toBeHidden();
    await expect(backdrop).toBeHidden();
  });

  test("offers Reset filters from the empty state @mobile", async ({ page }) => {
    // Load a search with no matches.
    await navigateToPath(page, "/explore?entity=groups&ts_query=No%20matching%20group");
    const resetButton = page.getByRole("button", { name: "Reset filters", exact: true });
    await expect(resetButton).toBeVisible();

    // Reset from the empty state.
    await waitForActionResponse(page, () => resetButton.click(), {
      method: "GET",
      pathname: "/explore/groups-section",
      status: 200,
    });

    // Verify the search cleared and results came back.
    await expect(page.getByPlaceholder("Search groups")).toHaveValue("");
    await expect(page.locator("#cards-list article").first()).toBeVisible();
  });

  test("filters move between the drawer and the sidebar at the lg breakpoint", async ({ page }) => {
    // Load community groups right below the lg breakpoint.
    await page.setViewportSize({ width: 1023, height: 900 });
    await navigateToPath(page, `/explore?entity=groups&community[0]=${TEST_COMMUNITY_NAME}`);

    // Find the layout pieces that swap with the viewport width.
    const desktopFilters = page.locator("#explore-filters");
    const openFiltersButton = page.locator("#open-filters");
    const viewModeControls = page.locator("#view-mode-controls");

    // Verify the drawer trigger replaces the desktop sidebar below lg.
    await expect(openFiltersButton).toBeVisible();
    await expect(desktopFilters).toBeHidden();
    await expect(viewModeControls).toBeVisible();

    // Verify the desktop sidebar replaces the drawer trigger from lg up.
    await page.setViewportSize({ width: 1024, height: 900 });
    await expect(desktopFilters).toBeVisible();
    await expect(openFiltersButton).toBeHidden();

    // Verify the view mode controls only disappear below the md breakpoint.
    await page.setViewportSize({ width: 767, height: 900 });
    await expect(viewModeControls).toBeHidden();
    await expect(page.getByPlaceholder("Search groups")).toBeVisible();
  });

  test("supports searching groups and switching to map view", async ({ page }) => {
    // Keep the real map runtime while removing external basemap dependencies.
    await routeEmptyBasemap(page);

    // Load the groups explore page with the community filter applied.
    await navigateToPath(page, `/explore?entity=groups&community[0]=${TEST_COMMUNITY_NAME}`);

    // Find the Search groups control.
    const searchInput = page.getByPlaceholder("Search groups");

    // Verify groups render before applying search.
    await expect(searchInput).toBeVisible();
    await expect(page.getByText(TEST_GROUP_NAMES.alpha, { exact: true })).toBeVisible();
    await expect(page.getByText(TEST_GROUP_NAMES.gamma, { exact: true })).toBeVisible();

    // Submit a group search and wait for the results to refresh.
    await waitForActionResponse(
      page,
      () => searchInput.fill("Observability").then(() => searchInput.press("Enter")),
      {
        method: "GET",
        params: { ts_query: "Observability" },
        pathname: "/explore/groups-section",
        status: 200,
      },
    );

    // Verify the search narrows the list to the matching group.
    await expect(page.getByText(TEST_GROUP_NAMES.gamma, { exact: true })).toBeVisible();
    await expect(page.getByText(TEST_GROUP_NAMES.alpha, { exact: true })).toHaveCount(0);

    // Switch to the map view and wait for list controls to refresh.
    await waitForActionResponse(
      page,
      () => page.getByRole("radiogroup", { name: "View" }).getByText("Map", { exact: true }).click(),
      {
        method: "GET",
        params: { view_mode: "map" },
        pathname: "/explore/groups-section",
        status: 200,
      },
    );

    // Verify map mode renders the map and hides sorting controls.
    await expect(page.locator("#map-box")).toBeVisible();
    await expect(page.locator("#map-box.maplibregl-map")).toBeVisible();
    await expect(page.locator("#sort_selector")).toHaveCount(0);

    // Verify hovering the filtered group marker loads its card on demand.
    const groupMarker = page.locator(`.maplibregl-marker.marker-${TEST_GROUP_SLUGS.community1.gamma}`);
    await expect(groupMarker).toBeVisible();
    await waitForActionResponse(page, () => groupMarker.hover(), {
      method: "GET",
      pathname: GROUP_CARD_PATHNAME,
      status: 200,
    });
    const tooltip = page.locator(".maplibregl-popup.explore-map-tooltip");
    await expect(tooltip).toHaveAttribute("role", "tooltip");
    await expect(tooltip).toContainText(TEST_GROUP_NAMES.gamma);
    await expect(tooltip).toHaveAttribute("aria-busy", "false");

    // Verify the marker navigates to the group's public destination.
    await Promise.all([
      page.waitForURL(new RegExp(`/${TEST_COMMUNITY_NAME}/group/${TEST_GROUP_SLUGS.community1.gamma}$`)),
      groupMarker.click(),
    ]);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: TEST_GROUP_NAMES.gamma,
      }),
    ).toBeVisible();
  });

  test("keeps every map location when zooming from a paginated URL", async ({ page }) => {
    // Keep the real map runtime while removing external basemap dependencies.
    await routeEmptyBasemap(page);

    // Load the map with list pagination that would hide one seeded location.
    await navigateToPath(
      page,
      `/explore?entity=groups&community[0]=${TEST_COMMUNITY_NAME}&view_mode=map&limit=1&offset=1`,
    );

    // Verify the initial map renders both located groups.
    const externalPaymentsMarker = page.locator(
      `.maplibregl-marker.marker-${TEST_GROUP_SLUGS.community1.externalPayments}`,
    );
    const gammaMarker = page.locator(`.maplibregl-marker.marker-${TEST_GROUP_SLUGS.community1.gamma}`);
    await expect(externalPaymentsMarker).toBeVisible();
    await expect(gammaMarker).toBeVisible();

    // Zoom out and wait for the viewport search to refresh the locations.
    const searchResponse = await waitForActionResponse(
      page,
      () => page.getByRole("button", { name: "Zoom out" }).click(),
      { method: "GET", pathname: "/explore/groups/search", status: 200 },
    );

    // Verify the refresh uses map mode and keeps both located groups.
    const searchUrl = new URL(searchResponse.url());
    expect(searchUrl.searchParams.getAll("view_mode")).toEqual(["map"]);
    expect(searchUrl.searchParams.get("bbox_sw_lat")).not.toBeNull();
    const searchData = await searchResponse.json();
    expect(searchData.groups.map((group) => group.slug).sort()).toEqual(
      [TEST_GROUP_SLUGS.community1.externalPayments, TEST_GROUP_SLUGS.community1.gamma].sort(),
    );
    expect(searchData.truncated).toBe(false);
    await expect(externalPaymentsMarker).toBeVisible();
    await expect(gammaMarker).toBeVisible();
  });

  test("swaps the basemap with the color theme and keeps every map location", async ({ page }) => {
    // Store Dark and record basemap style requests while keeping the real map runtime offline.
    await useTheme(page, { stored: "dark" });
    await routeEmptyBasemap(page);
    const styleRequests = trackBasemapStyleRequests(page);

    // Load the map and verify it draws both located groups on the dark style only.
    await navigateToPath(page, `/explore?entity=groups&community[0]=${TEST_COMMUNITY_NAME}&view_mode=map`);
    await expectDarkTheme(page);
    const markers = page.locator("#map-box .maplibregl-marker");
    const externalPaymentsMarker = page.locator(
      `.maplibregl-marker.marker-${TEST_GROUP_SLUGS.community1.externalPayments}`,
    );
    const gammaMarker = page.locator(`.maplibregl-marker.marker-${TEST_GROUP_SLUGS.community1.gamma}`);
    await expect(externalPaymentsMarker).toBeVisible();
    await expect(gammaMarker).toBeVisible();
    const markerCount = await markers.count();
    expect(styleRequests).toEqual([BASEMAP_STYLE_URLS.dark]);

    // Switch to Light and verify the map requests the bright style and keeps its pins.
    await waitForActionResponse(page, () => pickThemeFromAccountMenu(page, "light"), {
      method: "GET",
      status: 200,
      urlEndsWith: BASEMAP_STYLE_URLS.light,
    });
    expect(styleRequests).toEqual([BASEMAP_STYLE_URLS.dark, BASEMAP_STYLE_URLS.light]);
    await expect(markers).toHaveCount(markerCount);
    await expect(externalPaymentsMarker).toBeVisible();
    await expect(gammaMarker).toBeVisible();

    // Zoom out and verify the carried locations source redraws every pin from the new results.
    await markers.evaluateAll((elements) =>
      elements.forEach((element) => {
        element.dataset.e2eBeforeSwitch = "true";
      }),
    );
    await waitForActionResponse(page, () => page.getByRole("button", { name: "Zoom out" }).click(), {
      method: "GET",
      pathname: "/explore/groups/search",
      status: 200,
    });
    await expect(
      page.locator('#map-box .maplibregl-marker:not([data-e2e-before-switch="true"])'),
    ).toHaveCount(markerCount);
    await expect(markers).toHaveCount(markerCount);
    await expect(externalPaymentsMarker).toBeVisible();
    await expect(gammaMarker).toBeVisible();
  });

  test("shows the group name when a map card cannot be loaded", async ({ page }) => {
    // Keep the real map runtime and make every group card unavailable.
    await routeEmptyBasemap(page);
    await page.route(
      (url) => GROUP_CARD_PATHNAME.test(url.pathname),
      (route) => route.fulfill({ status: 404, body: "" }),
    );

    // Load the map with the seeded community groups.
    await navigateToPath(page, `/explore?entity=groups&community[0]=${TEST_COMMUNITY_NAME}&view_mode=map`);

    // Hover a group marker and verify the fallback card names the group.
    const groupMarker = page.locator(`.maplibregl-marker.marker-${TEST_GROUP_SLUGS.community1.gamma}`);
    await expect(groupMarker).toBeVisible();
    await groupMarker.hover();
    const tooltip = page.locator(".maplibregl-popup.explore-map-tooltip");
    await expect(tooltip).toContainText(TEST_GROUP_NAMES.gamma);
    await expect(tooltip).toContainText("Details are not available right now.");
  });

  test("shows how many groups the map draws when the results are capped", async ({ page }) => {
    // Keep the real map runtime while removing external basemap dependencies.
    await routeEmptyBasemap(page);

    // Load the map and verify the notice starts hidden for uncapped results.
    await navigateToPath(page, `/explore?entity=groups&community[0]=${TEST_COMMUNITY_NAME}&view_mode=map`);
    const notice = page.locator("[data-explore-truncation-notice]");
    await expect(notice).toBeHidden();
    await expect(
      page.locator(`.maplibregl-marker.marker-${TEST_GROUP_SLUGS.community1.gamma}`),
    ).toBeVisible();

    // Answer the next viewport refresh with capped results.
    await page.route(
      (url) => url.pathname === "/explore/groups/search",
      async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        await route.fulfill({ response, json: { ...data, total: 1284, truncated: true } });
      },
    );
    await waitForActionResponse(page, () => page.getByRole("button", { name: "Zoom out" }).click(), {
      method: "GET",
      pathname: "/explore/groups/search",
      status: 200,
    });

    // Verify the notice reports the drawn and matching counts.
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("Showing 2 of 1284 groups.");
    await expect(notice).toContainText("Zoom in or refine your filters to see them all.");
  });

  test("shows an empty state when no groups match the search", async ({ page }) => {
    // Load the groups explore page with the community filter applied.
    await navigateToPath(page, `/explore?entity=groups&community[0]=${TEST_COMMUNITY_NAME}`);

    // Submit a group search that has no matches.
    const searchInput = page.getByPlaceholder("Search groups");
    await expect(searchInput).toBeVisible();

    // Submit the unmatched search query and wait for filtered results.
    await waitForActionResponse(
      page,
      () => searchInput.fill("No matching group").then(() => searchInput.press("Enter")),
      {
        method: "GET",
        params: { ts_query: "No matching group" },
        pathname: "/explore/groups-section",
        status: 200,
      },
    );

    // Verify the filtered empty state explains the missing matches.
    await expect(page.getByText("We're sorry!", { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        "We can't seem to find any groups that match your search criteria. You can reset your filters or try a different search.",
      ),
    ).toBeVisible();
  });
});

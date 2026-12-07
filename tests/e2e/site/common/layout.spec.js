import { expect, test } from "../../fixtures.js";

import {
  TEST_COMMUNITY_NAME,
  TEST_COMMUNITY_TITLE,
  TEST_EVENT_NAME,
  TEST_EVENT_SLUG,
  TEST_GROUP_NAME,
  TEST_GROUP_SLUG,
  TEST_SITE_TITLE,
} from "../../seed.js";
import { getCommunityBanner, getGridColumnCount, navigateToPath } from "../../utils.js";

const GRID_CASES = [
  {
    name: "site communities",
    path: "/",
    ready: (page) => page.getByRole("heading", { level: 1, name: TEST_SITE_TITLE }),
    // The strip title is a direct child of the section, and only the grid holds the banner links.
    grid: (page) =>
      page.getByText("Communities", { exact: true }).locator("xpath=..").locator(":scope > div:has(a)"),
    widths: [
      { name: "below sm", width: 639, columns: 1 },
      { name: "sm", width: 640, columns: 2 },
      { name: "lg", width: 1024, columns: 3 },
    ],
  },
  {
    name: "site latest groups",
    path: "/",
    ready: (page) => page.getByText("Latest groups added", { exact: true }),
    grid: (page) => getSectionCardGrid(page, "Latest groups added"),
    widths: [
      { name: "below md", width: 767, columns: 1 },
      { name: "md", width: 768, columns: 2 },
    ],
  },
  {
    name: "community latest groups",
    path: `/${TEST_COMMUNITY_NAME}`,
    ready: (page) => page.getByText("About this community", { exact: true }),
    grid: (page) => getSectionCardGrid(page, "Latest groups added"),
    widths: [
      { name: "below md", width: 767, columns: 1 },
      { name: "md", width: 768, columns: 2 },
    ],
  },
  {
    name: "group upcoming events",
    path: `/${TEST_COMMUNITY_NAME}/group/${TEST_GROUP_SLUG}`,
    ready: (page) => page.getByRole("heading", { level: 1, name: TEST_GROUP_NAME }),
    grid: (page) => getSectionCardGrid(page, "Upcoming Events"),
    widths: [
      { name: "below lg", width: 1023, columns: 1 },
      { name: "lg", width: 1024, columns: 2 },
    ],
  },
  {
    name: "event speaker",
    path: `/${TEST_COMMUNITY_NAME}/group/${TEST_GROUP_SLUG}/event/${TEST_EVENT_SLUG}`,
    ready: (page) => page.getByRole("heading", { level: 1, name: TEST_EVENT_NAME }),
    grid: (page) => page.locator(".regular-speakers-grid"),
    widths: [
      { name: "below md", width: 767, columns: 1 },
      { name: "md", width: 768, columns: 2 },
      { name: "lg", width: 1024, columns: 3 },
    ],
  },
];

test.describe("site layout", () => {
  for (const gridCase of GRID_CASES) {
    test(`${gridCase.name} grid changes columns at declared breakpoints`, async ({ page }) => {
      // Load the page at the first asserted breakpoint and resolve the one grid it measures.
      await page.setViewportSize({ width: gridCase.widths[0].width, height: 900 });
      await navigateToPath(page, gridCase.path);
      await expect(gridCase.ready(page)).toBeVisible();
      const grid = gridCase.grid(page);
      await expect(grid).toHaveCount(1);

      // Verify each breakpoint keeps a CSS grid with the declared column count.
      for (const widthCase of gridCase.widths) {
        await test.step(`${widthCase.name}: ${widthCase.width}px`, async () => {
          await page.setViewportSize({ width: widthCase.width, height: 900 });
          await expect(grid).toBeVisible();
          await expect(grid).toHaveCSS("display", "grid");
          await expect.poll(() => getGridColumnCount(grid)).toBe(widthCase.columns);
        });
      }
    });
  }

  test("community cards show a darker inset shadow on hover", async ({ page }) => {
    // Load the public home page and target a seeded community card.
    await navigateToPath(page, "/");
    const communityCard = getCommunityCard(page);

    // Verify hovering enables the pseudo-element inset shadow.
    await expect(communityCard).toBeVisible();
    await expect
      .poll(() => communityCard.evaluate((element) => window.getComputedStyle(element, "::after").boxShadow))
      .toBe("none");
    await communityCard.hover();
    await expect
      .poll(() => communityCard.evaluate((element) => window.getComputedStyle(element, "::after").boxShadow))
      .not.toBe("none");
  });
});

/**
 * Returns the home page banner link of the seeded community.
 * @param {import("@playwright/test").Page} page - Home page.
 * @returns {import("@playwright/test").Locator} Community card link.
 */
const getCommunityCard = (page) =>
  page
    .getByRole("link")
    .filter({ has: getCommunityBanner(page, TEST_COMMUNITY_TITLE) })
    .first();

/**
 * Returns the card grid of a public page section. The section strip title sits in the strip, inside
 * the section, and each card is a link wrapping an article, so the grid is the one element of the
 * section whose children are those links.
 * @param {import("@playwright/test").Page} page - Public page.
 * @param {string} title - Section strip title.
 * @returns {import("@playwright/test").Locator} Card grid.
 */
const getSectionCardGrid = (page, title) =>
  page.getByText(title, { exact: true }).locator("xpath=../..").locator("div:has(> a > article)");

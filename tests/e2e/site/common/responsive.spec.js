import { expect, test } from "../../fixtures.js";

import { getPageOverflow } from "../../utils.js";
import { setupResetPasswordPage } from "../reset-password/helpers.js";
import { loadPublicPage, PUBLIC_PAGES } from "./public-pages.js";

const BREAKPOINTS = [
  { name: "mobile", width: 390 },
  { name: "sm", width: 640 },
  { name: "md", width: 768 },
  { name: "lg", width: 1024 },
  { name: "xl", width: 1280 },
  { name: "2xl", width: 1536 },
];
// Pages whose content runs down to the footer on phones.
const PAGE_END_NAMES = ["home", "community", "group", "event"];
// Narrow, common and large phones, at their own heights.
const PHONE_SIZES = [
  { height: 568, width: 320 },
  { height: 640, width: 360 },
  { height: 874, width: 402 },
];
// Public pages and the reset password page, whose path carries a token each test owns; `setup`
// returns the `loadPublicPage` row.
const RESPONSIVE_PAGES = [
  ...PUBLIC_PAGES.map((publicPage) => ({ name: publicPage.name, setup: () => publicPage })),
  { name: "reset password", setup: setupResetPasswordPage },
];

test.describe("public responsive layouts", () => {
  // Verify the ready state and layout bounds at every supported breakpoint.
  const expectResponsiveLayout = async (page, responsivePage) => {
    // Load the representative page at the narrowest supported breakpoint.
    await page.setViewportSize({ width: BREAKPOINTS[0].width, height: 900 });
    await loadPublicPage(page, responsivePage);

    for (const breakpoint of BREAKPOINTS) {
      await test.step(`${breakpoint.name}: ${breakpoint.width}px`, async () => {
        await page.setViewportSize({ width: breakpoint.width, height: 900 });
        await expect(responsivePage.ready(page)).toBeVisible();

        const layoutBounds = await page.evaluate(() => ({
          clientWidth: document.documentElement.clientWidth,
          mainVisible: document.querySelector("#main-content")?.getClientRects().length > 0,
          scrollWidth: document.documentElement.scrollWidth,
        }));

        expect(layoutBounds.mainVisible).toBe(true);
        expect(layoutBounds.scrollWidth).toBeLessThanOrEqual(layoutBounds.clientWidth + 2);
      });
    }
  };

  for (const { name, setup } of RESPONSIVE_PAGES) {
    test(`${name} fits every supported breakpoint`, async ({ owned, page }) => {
      await expectResponsiveLayout(page, setup(owned));
    });
  }
});

test.describe("phone sizes", () => {
  for (const { name, setup } of RESPONSIVE_PAGES) {
    test(`${name} fits every phone size @mobile`, async ({ owned, page }) => {
      // Load the public page at the narrowest phone's own size.
      await page.setViewportSize(PHONE_SIZES[0]);
      await loadPublicPage(page, setup(owned));

      for (const size of PHONE_SIZES) {
        await test.step(`${size.width}x${size.height}`, async () => {
          // Resize to the phone's own size; the narrowest is already loaded at it. Charts follow
          // a resize after a delay, so wait for them before measuring.
          await page.setViewportSize(size);
          await expect.poll(() => page.evaluate(listChartsNotFillingContainer)).toEqual([]);

          // Verify the page holds its width.
          await expect.poll(() => getPageOverflow(page)).toBeLessThanOrEqual(0);
          await expect(page.locator("#main-content")).toBeVisible();

          // Verify nothing is cut at the edge by a clipping ancestor, once the resize has settled.
          await expect.poll(() => page.evaluate(listElementsPastViewport)).toEqual([]);

          // Verify the header, a pinned heading and the bar leave most of the screen.
          await expect
            .poll(() => page.evaluate(measureContentHeight))
            .toBeGreaterThanOrEqual(size.height / 2);
        });
      }
    });
  }
});

test.describe("phone page end", () => {
  for (const publicPage of PUBLIC_PAGES.filter(({ name }) => PAGE_END_NAMES.includes(name))) {
    test(`${publicPage.name} ends as far above the footer as the footer pads its logo @mobile`, async ({
      page,
    }) => {
      // Load the seeded public page.
      await loadPublicPage(page, publicPage);

      // Verify the last section sits the footer's own top padding above it.
      const { contentGap, footerPadding } = await page.evaluate(measurePageEnd);
      expect(footerPadding).toBeGreaterThan(0);
      expect(Math.round(contentGap)).toBe(footerPadding);
    });
  }
});

test.describe("phone sm flip", () => {
  for (const { name, setup } of RESPONSIVE_PAGES) {
    test(`${name} keeps its elements across the sm flip @mobile`, async ({ owned, page }) => {
      // Load the public page just below sm.
      await page.setViewportSize({ height: 360, width: 639 });
      await loadPublicPage(page, setup(owned));
      const belowSm = await waitForStableElements(page);

      // Verify the first sm width holds its width.
      await page.setViewportSize({ height: 360, width: 640 });
      await expect.poll(() => getPageOverflow(page)).toBeLessThanOrEqual(0);

      // Verify sm's flips show and hide nothing on phones.
      expect(await waitForStableElements(page)).toEqual(belowSm);
    });
  }
});

/**
 * Lists the charts whose canvas has not taken its container's width yet, runs in the page.
 * @returns {string[]} Container ids.
 */
const listChartsNotFillingContainer = () =>
  [...document.querySelectorAll("[_echarts_instance_]")]
    .filter((container) => {
      const canvas = container.querySelector("canvas");
      return canvas && Math.abs(canvas.getBoundingClientRect().width - container.clientWidth) > 1;
    })
    .map((container) => container.id);

/**
 * Lists rendered text that ends past the viewport outside a scroller, runs in the page.
 * Screen reader only text is clipped to a pixel on purpose, so it is left out.
 * @returns {string[]} Element signatures.
 */
const listElementsPastViewport = () => {
  const viewportWidth = document.documentElement.clientWidth;
  const isScrolled = (element) => {
    for (let node = element.parentElement; node; node = node.parentElement) {
      if (["auto", "scroll"].includes(getComputedStyle(node).overflowX)) {
        return true;
      }
    }
    return false;
  };

  return [...document.querySelectorAll("#main-content *")]
    .filter((element) => {
      const hasText = [...element.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
      );
      const { right, width } = element.getBoundingClientRect();
      return (
        hasText &&
        width > 0 &&
        right > viewportWidth + 1 &&
        !element.closest(".sr-only") &&
        !isScrolled(element)
      );
    })
    .map((element) => `${element.tagName.toLowerCase()}.${[...element.classList].join(".")}`);
};

/**
 * Measures the screen left once the header, the tallest strip and the bar are pinned, runs in the page.
 * @returns {number} Height in pixels.
 */
const measureContentHeight = () => {
  const getHeights = (selector) =>
    [...document.querySelectorAll(selector)].map((element) => element.getBoundingClientRect().height);

  return (
    window.innerHeight -
    Math.max(0, ...getHeights("header[role=banner]")) -
    Math.max(0, ...getHeights(".section-strip")) -
    Math.max(0, ...getHeights(".cta-bar"))
  );
};

/**
 * Measures the space under the last content section and the footer's top padding, runs in the page.
 * @returns {{contentGap: number, footerPadding: number}} Sizes in pixels.
 */
const measurePageEnd = () => {
  const footer = document.querySelector("footer[role=contentinfo]");
  const sectionBottoms = [...document.querySelectorAll("#main-content .section-strip")]
    .map((strip) => strip.parentElement)
    .filter((section) => section.getClientRects().length > 0)
    .map((section) => section.getBoundingClientRect().bottom);

  return {
    contentGap: footer.getBoundingClientRect().top - Math.max(...sectionBottoms),
    footerPadding: Number.parseFloat(getComputedStyle(footer.firstElementChild).paddingTop),
  };
};

/**
 * Lists the rendered elements, leaving out drawn content, runs in the page.
 * @returns {string[]} Sorted element signatures.
 */
const listVisibleElements = () =>
  [...document.body.querySelectorAll("*")]
    .filter(
      (element) =>
        element.getClientRects().length > 0 &&
        !element.closest("canvas, svg, .maplibregl-map, [_echarts_instance_]"),
    )
    .map((element) => `${element.tagName.toLowerCase()}#${element.id}.${element.classList.value}`)
    .sort();

/**
 * Waits until two reads of the rendered elements match.
 * @param {import("@playwright/test").Page} page - Page under test.
 * @returns {Promise<string[]>} Settled element signatures.
 */
const waitForStableElements = async (page) => {
  let elements = [];
  await expect
    .poll(async () => {
      const previous = elements;
      elements = await page.evaluate(listVisibleElements);

      return elements.join() === previous.join();
    })
    .toBe(true);

  return elements;
};

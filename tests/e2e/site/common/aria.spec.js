import { expect, test, testAtBothWidths } from "../../fixtures.js";

import { expectAriaSnapshot, expectPageLayout } from "../../snapshots.js";
import { setupResetPasswordPage } from "../reset-password/helpers.js";
import { openAccountMenuOnStats } from "./helpers.js";
import { loadPublicPage, PUBLIC_PAGES } from "./public-pages.js";

// Badge pages replace the site header with the badge header, the same at every viewport.
const BADGE_PAGES = new Set(["badge credential", "badge verification"]);

// These pages load no user menu, so the phone header has no menu button.
const NO_USER_MENU_PAGES = new Set(["login", "sign-up"]);

// Pages the shell checks cover: every `PUBLIC_PAGES` row, plus the reset password page built from
// an owned token.
const SHELL_PAGES = [
  ...PUBLIC_PAGES.map((publicPage) => ({ name: publicPage.name, setup: () => publicPage })),
  { name: "reset password", setup: setupResetPasswordPage },
];

test.describe("public page layout, landmarks and shell ARIA snapshots", () => {
  for (const { name, setup } of SHELL_PAGES) {
    testAtBothWidths(`${name} keeps its layout and shell`, async ({ isMobile, owned, page }) => {
      const publicPage = setup(owned);
      const hasFooter = (publicPage.landmarks?.siteFooter ?? 1) > 0;
      const header = page.getByRole("banner");
      const footer = page.getByRole("contentinfo", { name: "Site footer" });

      // Load the public page.
      await loadPublicPage(page, publicPage);

      // Verify the stylesheet applies and the shell fits the viewport.
      await expectPageLayout(page, {
        regions: [header, page.locator("#main-content"), ...(hasFooter ? [footer] : [])],
      });

      // Verify the landmark counts and that every image has alt text or is hidden.
      await expectShellLandmarks(page, publicPage.landmarks);
      expect(await listImagesWithoutAlt(page)).toEqual([]);

      // Capture the header, whose navigation links collapse on mobile.
      await expectAriaSnapshot(
        page,
        header,
        getHeaderSnapshotName(publicPage.name, isMobile ? "mobile" : "desktop"),
      );

      // Capture the footer shared by every page that renders it.
      if (hasFooter) {
        await expectAriaSnapshot(page, footer, "site-footer");
      }

      // Capture the main content of a page without a folder of its own, such as not found.
      if (publicPage.mainSnapshot) {
        await expectAriaSnapshot(page, page.locator("#main-content"), publicPage.mainSnapshot);
      }
    });
  }
});

test.describe("account menu ARIA snapshots", () => {
  testAtBothWidths("guest account menu matches its rows", async ({ isMobile, page }) => {
    // Open the guest menu, the account sheet on phones.
    const userMenu = await openAccountMenuOnStats(page);

    // Capture the rows, with the Theme group and System checked.
    await expectAriaSnapshot(page, userMenu, `account-menu-guest-${isMobile ? "mobile" : "desktop"}`);
  });

  testAtBothWidths("member account menu matches its rows", async ({ isMobile, member1Page }) => {
    // Open the member menu, the account sheet on phones.
    const userMenu = await openAccountMenuOnStats(member1Page);

    // Capture the rows, with the Theme group and System checked.
    await expectAriaSnapshot(member1Page, userMenu, `account-menu-member-${isMobile ? "mobile" : "desktop"}`);
  });
});

/**
 * Verifies the shell landmark counts the snapshotted regions leave open. The strict header and
 * footer locators already prove one banner and, where the page renders it, one site footer.
 * @param {import("@playwright/test").Page} page - Page already loaded.
 * @param {{ main?: number, mainNavigation?: number, siteFooter?: number }} [landmarks] - Count
 *   overrides of the page's `PUBLIC_PAGES` row.
 */
const expectShellLandmarks = async (page, { main = 1, mainNavigation = 1, siteFooter = 1 } = {}) => {
  await expect(page.getByRole("main")).toHaveCount(main);
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toHaveCount(mainNavigation);
  if (siteFooter === 0) {
    await expect(page.getByRole("contentinfo", { name: "Site footer" })).toHaveCount(0);
  }
};

/**
 * Names the header snapshot of a page. The site header collapses its navigation links on mobile,
 * and the home header also drops the logo link.
 */
const getHeaderSnapshotName = (pageName, viewport) => {
  if (BADGE_PAGES.has(pageName)) {
    return "badge-header";
  }
  if (viewport === "mobile" && NO_USER_MENU_PAGES.has(pageName)) {
    return "auth-header-mobile";
  }
  return `${pageName === "home" ? "home" : "site"}-header-${viewport}`;
};

/**
 * Lists the images, rendered or not, that neither carry an `alt` attribute nor are hidden with
 * `aria-hidden="true"`. Stricter than axe `image-alt`, which also accepts `aria-label`, `title`
 * and a presentation role.
 * @param {import("@playwright/test").Page} page - Page already loaded.
 * @returns {Promise<string[]>} Sources of the images without alt text.
 */
const listImagesWithoutAlt = (page) =>
  page
    .locator("img")
    .evaluateAll((images) =>
      images
        .filter(
          (image) =>
            !image.hasAttribute("alt") && image.getAttribute("aria-hidden")?.toLowerCase() !== "true",
        )
        .map((image) => image.currentSrc || image.getAttribute("src") || image.outerHTML),
    );

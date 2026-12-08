import { expect, test, testAtBothWidths } from "../../fixtures.js";

import { enableDesktopVersion } from "../../snapshots.js";
import {
  expectDarkTheme,
  expectDialogClosed,
  navigateToPath,
  pickThemeFromAccountMenu,
  resolveCssColor,
  useTheme,
  waitForActionResponse,
  waitForHtmxSettle,
  waitForResponseMatching,
} from "../../utils.js";
import { openContents } from "./helpers.js";

// Docsify's anchor scroll takes 500ms, and no event marks its start or end.
const ANCHOR_SCROLL_END_MS = 700;
// Docs elements whose backgrounds must never flash white while the docs stylesheets load.
const DOCS_BACKGROUND_SELECTORS = [".ocg-docs-root", ".ocg-docs-root .content", ".ocg-docs-root .sidebar"];
// Docs stylesheet path once `build.rs` hashes it; the group is the stylesheet name.
const HASHED_DOCS_STYLESHEET_PATTERN = /^\/static\/css\/docs\/(theme|shell)\.[0-9a-f]{8}\.css$/;
// Folder the docs stylesheets were served from before they joined the hashed tree.
const LEGACY_DOCS_ASSETS_PATH = "/static/docs/assets/";
// Header 64 and a gap of 8 (`static/js/site/docs/interactions.js`).
const PHONE_ANCHOR_OFFSET_PX = 72;
// Scoped docs `<style>` tags (`static/js/site/docs/styles.js`), set only together with the shell.
const SCOPED_DOCS_STYLE_SELECTOR = "#ocg-docsify-vue-scoped-style, #ocg-docs-theme-scoped-style";
// Shell stylesheet, held back to reproduce a slow docs stylesheet load.
const SHELL_STYLESHEET_ROUTE = "**/static/css/docs/shell.*.css";
// User menu section response, held back by `holdUserMenu` until Docsify has mounted.
const USER_MENU_RESPONSE = { method: "GET", pathname: "/section/user-menu", status: 200 };
// Computed white background, which no docs surface paints in dark.
const WHITE_BACKGROUND = "rgb(255, 255, 255)";

test.describe("site docs page", () => {
  test("loads the docs shell and documentation navigation", async ({ page }) => {
    // Load the docs page before checking the embedded docs shell.
    await navigateToPath(page, "/docs");

    // Find the docs root.
    const docsRoot = page.locator(".ocg-docs-root");

    // Verify loads the docs shell and documentation navigation.
    await expect(docsRoot).toHaveAttribute("data-ocg-docs", "/static/docs/index.html#/");
    await expect(docsRoot).toBeVisible();

    // Assert the expected content is visible.
    await expect(page.locator(".ocg-docs-root .sidebar-nav")).toBeVisible({
      timeout: 15000,
    });
    await expect(page.locator(".ocg-docs-root .content")).toBeVisible({
      timeout: 15000,
    });
  });

  test("sidebar navigation updates content, title, hash, and browser history", async ({ page }) => {
    // Load documentation before following a sidebar destination.
    await navigateToPath(page, "/docs");

    // Find the Quickstart link and verify its hash destination.
    const docsRoot = page.locator(".ocg-docs-root");
    const quickstartLink = docsRoot
      .locator(".sidebar-nav")
      .getByRole("link", { name: "Quickstart", exact: true })
      .first();
    await expect(quickstartLink).toHaveAttribute("href", "#/getting-started/quickstart");
    await quickstartLink.click();

    // Verify navigation updates the URL, title, and rendered document.
    await expect(page).toHaveURL(/\/docs#\/getting-started\/quickstart$/);
    await expect(page).toHaveTitle("Quickstart");
    await expect(docsRoot.getByRole("heading", { name: "Quickstart", level: 1 })).toBeVisible();

    // Return through browser history and verify the overview is restored.
    await page.goBack();
    await expect(page).toHaveURL(/\/docs#\/$/);
    await expect(page).toHaveTitle("Overview");
  });

  test("deep links open the requested document on initial load", async ({ page }) => {
    // Load documentation directly through a non-root hash destination.
    await navigateToPath(page, "/docs#/getting-started/quickstart");

    // Verify the requested document renders without extra navigation.
    const docsRoot = page.locator(".ocg-docs-root");
    await expect(page).toHaveTitle("Quickstart");
    await expect(docsRoot.getByRole("heading", { name: "Quickstart", level: 1 })).toBeVisible({
      timeout: 15000,
    });

    // Verify the sidebar highlights the deep-linked destination.
    const quickstartItem = docsRoot
      .locator(".sidebar-nav li.active")
      .getByRole("link", { name: "Quickstart", exact: true });
    await expect(quickstartItem).toBeVisible();
  });

  test("tables on a later page stay enhanced after the user menu lands late", async ({ page }) => {
    // Hold the user menu until Docsify has replaced the app node.
    const releaseUserMenu = await holdUserMenu(page);
    await navigateToPath(page, "/docs#/getting-started/quickstart");
    await expect(page.getByRole("heading", { name: "Quickstart", level: 1 })).toBeVisible({
      timeout: 15000,
    });

    // Land the user menu, whose swap must leave the mount alone.
    await waitForActionResponse(page, releaseUserMenu, USER_MENU_RESPONSE);

    // Verify the mount still enhances the tables of the next page.
    await page
      .locator(".ocg-docs-root .sidebar-nav")
      .getByRole("link", { name: "Overview", exact: true })
      .click();
    await expect(page).toHaveURL(/\/docs#\/$/);
    await expect(page.locator(".markdown-section table.ocg-mobile-card-table").first()).toBeVisible();
  });

  test("the docs still navigate after Back from a boosted page", async ({ page }) => {
    // Leave the docs through a boosted link, so Back restores an HTMX snapshot.
    await navigateToPath(page, "/docs#/getting-started/quickstart");
    await expect(page.getByRole("heading", { name: "Quickstart", level: 1 })).toBeVisible({
      timeout: 15000,
    });
    await waitForHtmxSettle(page);
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Explore" })
      .click();
    await expect(page).toHaveURL(/\/explore/);

    // Wait for the reload that replaces the snapshot's dead markup.
    const reloaded = page.waitForEvent("load");
    await page.goBack();
    await reloaded;
    await expect(page).toHaveURL(/\/docs#\/getting-started\/quickstart$/);

    // Verify the sidebar renders the next page.
    await page
      .locator(".ocg-docs-root .sidebar-nav")
      .getByRole("link", { name: "Badges", exact: true })
      .click();
    await expect(page).toHaveURL(/\/docs#\/guides\/badges$/);
    await expect(page.getByRole("heading", { name: "Badges Guide", level: 1 })).toBeVisible();
  });

  test("the docs render after Back on an HTMX cache miss", async ({ page }) => {
    // Leave the docs, then empty the cache, as ten later pages would evict their entry.
    await navigateToPath(page, "/docs#/getting-started/quickstart");
    await expect(page.getByRole("heading", { name: "Quickstart", level: 1 })).toBeVisible({
      timeout: 15000,
    });
    await leaveThroughBoostedLink(page);
    await page.evaluate(() => window.sessionStorage.removeItem("htmx-history-cache"));

    // Wait for the reload that replaces the server's markup, which Docsify would never fill.
    const reloaded = page.waitForEvent("load");
    await page.goBack();
    await reloaded;
    await expect(page).toHaveURL(/\/docs#\/getting-started\/quickstart$/);
    await expect(page.getByRole("heading", { name: "Quickstart", level: 1 })).toBeVisible({
      timeout: 15000,
    });

    // Verify the sidebar renders the next page.
    await sidebarGuideLink(page, "badges").click();
    await expect(page.getByRole("heading", { name: "Badges Guide", level: 1 })).toBeVisible();
  });

  test("Back from a boosted page returns to the reader's place", async ({ page }) => {
    // Read part of a guide, then leave through a boosted link.
    await openGroupDashboardGuide(page);
    await scrollPageTo(page, 1500);
    await leaveThroughBoostedLink(page);

    // Verify Back lands where the reader was.
    await goBackWithReload(page);
    await expect(page).toHaveURL(/\/docs#\/guides\/group-dashboard$/);
    await expectPageScroll(page, 1500);
  });

  test("Back onto a saved docs entry returns to the reader's place", async ({ page }) => {
    // Give the guide's entry HTMX state, so Back onto it restores and reloads.
    await openGroupDashboardGuide(page);
    await leaveThroughBoostedLink(page);
    await goBackWithReload(page);

    // Read part of the guide, then move to another page and scroll that one too.
    await expect(page.getByRole("heading", { name: "Group Dashboard Guide", level: 1 })).toBeVisible({
      timeout: 15000,
    });
    await scrollPageTo(page, 1200);
    await sidebarGuideLink(page, "badges").click();
    await expect(page.getByRole("heading", { name: "Badges Guide", level: 1 })).toBeVisible();
    await scrollPageTo(page, 300);

    // Verify the guide gets its own place back, not the page just left.
    await goBackWithReload(page);
    await expect(page).toHaveURL(/\/docs#\/guides\/group-dashboard$/);
    await expectPageScroll(page, 1200);
  });

  test("a fresh visit to a page left further down starts at the top", async ({ page }) => {
    // Leave a position behind.
    await openGroupDashboardGuide(page);
    await scrollPageTo(page, 1500);
    await leaveThroughBoostedLink(page);

    // Verify a new visit to the same URL ignores it.
    await openGroupDashboardGuide(page);
    await expectPageScroll(page, 0);
  });

  test("a deep link keeps its anchor and Back keeps the reader's place over it", async ({ page }) => {
    // Load a section directly and verify Docsify scrolls to it.
    await navigateToPath(page, "/docs#/guides/group-dashboard?id=utm-tracking");
    const section = page.locator("#utm-tracking");
    await expect(section).toBeVisible({ timeout: 15000 });
    await expect.poll(readSettledScroll(page)).toBeGreaterThan(1000);

    // Scroll away from the section, then leave and come Back.
    await scrollPageTo(page, 700);
    await leaveThroughBoostedLink(page);
    await goBackWithReload(page);
    await expect(section).toBeVisible({ timeout: 15000 });
    await expectPageScroll(page, 700);

    // Verify the position outlasts the anchor scroll Docsify starts on load.
    // e2e-timeout-wait-allow: proves Docsify's 500 ms anchor scroll never starts, which no event marks.
    await page.waitForTimeout(ANCHOR_SCROLL_END_MS);
    await expectPageScroll(page, 700);
  });

  test("the toggle keeps Docsify's name at 375px with a fine pointer", async ({ page }) => {
    // Load the docs below the phone width on a device the phone query leaves out.
    await page.setViewportSize({ height: 667, width: 375 });
    await navigateToPath(page, "/docs");
    const toggle = page.locator(".ocg-docs-root").getByRole("button", { name: "Menu" });
    await expect(toggle).toBeVisible({ timeout: 15000 });

    // Verify the phone state stays off the toggle and the page, open or closed.
    await expect(toggle).not.toHaveAttribute("aria-expanded");
    await toggle.click();
    // The body close class is Docsify's sidebar state contract.
    await expect(page.locator("body")).toHaveClass(/\bclose\b/);
    await expect(toggle).not.toHaveAttribute("aria-expanded");
    await expect(page.locator(".ocg-docs-root .content")).not.toHaveAttribute("inert");
  });

  test("documentation remains navigable on mobile @mobile @smoke", async ({ page }) => {
    // Load documentation using the mobile project viewport.
    await navigateToPath(page, "/docs");

    // Verify the mobile menu and overview content remain available.
    const docsRoot = page.locator(".ocg-docs-root");
    const contentsButton = docsRoot.getByRole("button", { name: "Contents", exact: true });
    const overviewHeading = docsRoot.getByRole("heading", {
      name: "Open Community Groups Documentation",
      level: 1,
    });
    await expect(contentsButton).toBeVisible();
    await expect(overviewHeading).toBeVisible({ timeout: 15000 });

    // Open the sidebar and verify mirrored shell state and destinations.
    await contentsButton.click();
    await expect(page.locator("body")).toHaveClass(/\bclose\b/);
    await expect(docsRoot).toHaveClass(/\bclose\b/);
    const troubleshootingLink = docsRoot.getByRole("link", { name: "Troubleshooting", exact: true }).first();
    await expect(troubleshootingLink).toBeVisible();
    await expect(troubleshootingLink).toHaveAttribute("href", "#/support/troubleshooting");

    // Dismiss the sidebar through the bar, the root's only part left above the scrim.
    await docsRoot.locator("[data-docs-bar]").click({ position: { x: 16, y: 22 } });
    await expect(page.locator("body")).not.toHaveClass(/\bclose\b/);
    await expect(docsRoot).not.toHaveClass(/\bclose\b/);

    // Reopen the sidebar and navigate to a documentation page.
    await contentsButton.click();
    const quickstartLink = docsRoot
      .locator(".sidebar-nav")
      .getByRole("link", { name: "Quickstart", exact: true })
      .first();
    await quickstartLink.click();

    // Verify mobile navigation updates the route and rendered document.
    await expect(page).toHaveURL(/\/docs#\/getting-started\/quickstart$/);
    await expect(page).toHaveTitle("Quickstart");
    await expect(docsRoot.getByRole("heading", { name: "Quickstart", level: 1 })).toBeVisible();
  });

  test("a page reached with the sheet closed keeps its title @mobile", async ({ page }) => {
    // Load a guide directly, so Docsify renders behind the hidden sheet.
    await navigateToPath(page, "/docs#/getting-started/quickstart");
    await expect(page.getByRole("heading", { name: "Quickstart", level: 1 })).toBeVisible({
      timeout: 15000,
    });
    await expect(page).toHaveTitle("Quickstart");

    // Verify a section deep link takes its page's title and the overview its own.
    await page.goto("about:blank");
    await navigateToPath(page, "/docs#/guides/public-site?id=join-groups");
    await expect(page.getByRole("heading", { name: "Join Groups", level: 2 })).toBeVisible({
      timeout: 15000,
    });
    await expect(page).toHaveTitle("Public Site");
    await page.goto("about:blank");
    await navigateToPath(page, "/docs");
    await expect(page).toHaveTitle("Overview");
  });

  test("page content ends above the Contents bar @mobile", async ({ page }) => {
    // Open a docs page and scroll to its end.
    await navigateToPath(page, "/docs");
    const article = page.locator(".ocg-docs-root .markdown-section");
    await expect(article.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 15000 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));

    // Verify the last block of the page clears the fixed bar.
    const barBox = await page.locator("[data-docs-bar]").boundingBox();
    await expect
      .poll(async () => {
        const lastBlockBox = await article.locator("> *").last().boundingBox();
        return lastBlockBox.y + lastBlockBox.height;
      })
      .toBeLessThanOrEqual(barBox.y);
  });

  test("Contents stays usable when the user menu lands late @mobile", async ({ page }) => {
    // Hold the user menu, whose swap must leave the mount alone.
    const releaseUserMenu = await holdUserMenu(page);

    // Open a guide, the only kind of page with sub-rows, and then its Contents.
    await navigateToPath(page, "/docs#/guides/public-site");
    const { contentsButton, sheet } = await openContents(page);

    // Verify the sheet rises from the bar and stops under the header.
    const viewport = page.viewportSize();
    const sheetBox = await sheet.boundingBox();
    const barBox = await page.locator("[data-docs-bar]").boundingBox();
    const headerBox = await page.locator("#header").boundingBox();
    expect(sheetBox.x).toBe(0);
    expect(sheetBox.width).toBe(viewport.width);
    expect(barBox.y + barBox.height).toBeCloseTo(viewport.height, 0);
    // The bar draws above the sheet, whose last pixel tucks under the bar's top hairline.
    expect(sheetBox.y + sheetBox.height).toBeGreaterThanOrEqual(barBox.y);
    expect(sheetBox.y + sheetBox.height).toBeLessThanOrEqual(barBox.y + 1);
    expect(sheetBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height);

    // Verify the toggle stays on the bar's end, below the sheet.
    const toggleBox = await contentsButton.boundingBox();
    expect(toggleBox.height).toBe(44);
    expect(toggleBox.y).toBeGreaterThanOrEqual(sheetBox.y + sheetBox.height);
    expect(toggleBox.x + toggleBox.width).toBeCloseTo(viewport.width - 12, 0);

    // Verify sub-rows sit past their parent and reach 44px.
    const parentRow = sheet.getByRole("link", { name: "Public Site", exact: true });
    const subRow = sheet.getByRole("link", { name: "Join Groups", exact: true });
    await expect(subRow).toBeVisible();
    const [parentPadding, subPadding] = await Promise.all(
      [parentRow, subRow].map((row) =>
        row.evaluate((link) => parseFloat(getComputedStyle(link).paddingLeft)),
      ),
    );
    expect(subPadding).toBeGreaterThan(parentPadding);
    expect((await subRow.boundingBox()).height).toBeGreaterThanOrEqual(44);

    // Land the user menu with the sheet still open.
    await waitForActionResponse(page, releaseUserMenu, USER_MENU_RESPONSE);
    await expect(page.locator("body")).toHaveClass(/\bclose\b/);

    // Verify the toggle closes the sheet and a close request still works afterwards.
    await contentsButton.click();
    await expect(sheet).toBeHidden();
    await contentsButton.click();
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();

    // Verify the tables of a page reached after the swap still stack.
    await contentsButton.click();
    await sheet.getByRole("link", { name: "Overview", exact: true }).click();
    await expect(page).toHaveURL(/\/docs#\/$/);
    await expect(page.locator(".markdown-section table.ocg-mobile-card-table").first()).toBeVisible();
  });

  test("a close request closes Contents and leaves the page and history alone @mobile", async ({ page }) => {
    // Open Contents on a guide.
    await navigateToPath(page, "/docs#/getting-started/quickstart");
    const { contentsButton, sheet } = await openContents(page);
    const historyLength = await page.evaluate(() => window.history.length);

    // Verify a tap on a section label leaves the sheet open.
    await sheet.getByText("Getting Started", { exact: true }).click();
    await expect(sheet).toBeVisible();

    // Verify Escape, which drives CloseWatcher in Chromium, closes the sheet in place, returns
    // focus to the toggle and lets the page scroll again.
    await page.keyboard.press("Escape");
    await expectDialogClosed(page, sheet, { opener: contentsButton });
    await expect(page).toHaveURL(/\/docs#\/getting-started\/quickstart$/);
    expect(await page.evaluate(() => window.history.length)).toBe(historyLength);
  });

  test("Escape closes Contents where CloseWatcher is missing @mobile", async ({ page }) => {
    // Take the API away, so only the key handler can close the sheet.
    await page.addInitScript(() => {
      delete window.CloseWatcher;
    });

    // Open Contents on a guide.
    await navigateToPath(page, "/docs#/getting-started/quickstart");
    const { contentsButton, sheet } = await openContents(page);

    // Verify the key closes the sheet and focus returns to the toggle.
    await page.keyboard.press("Escape");
    await expectDialogClosed(page, sheet, { opener: contentsButton });
  });

  test("Back behind Contents closes it where CloseWatcher is missing @mobile @smoke", async ({ page }) => {
    // Take the API away, so Back goes to the page behind the sheet.
    await page.addInitScript(() => {
      delete window.CloseWatcher;
    });

    // Reach a second guide, so Back has a Docs page to go to, and open Contents over it.
    await navigateToPath(page, "/docs#/getting-started/quickstart");
    const first = await openContents(page);
    await first.sheet.getByRole("link", { name: "Badges", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Badges Guide", level: 1 })).toBeVisible();
    const { contentsButton, sheet } = await openContents(page);

    // Verify the page changes and the sheet leaves with its state.
    await page.goBack();
    await expect(page).toHaveURL(/\/docs#\/getting-started\/quickstart$/);
    await expect(page.getByRole("heading", { name: "Quickstart", level: 1 })).toBeVisible();
    await expect(sheet).toBeHidden();
    await expect(contentsButton).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".ocg-docs-root .content")).not.toHaveAttribute("inert", "");
  });

  test("Contents exposes its state and shuts off the page behind it @mobile", async ({ page }) => {
    // Load a guide with the sheet closed.
    await navigateToPath(page, "/docs#/getting-started/quickstart");
    const docsRoot = page.locator(".ocg-docs-root");
    const content = docsRoot.locator(".content");
    await expect(docsRoot.getByRole("button", { name: "Contents", exact: true })).toHaveAttribute(
      "aria-expanded",
      "false",
      { timeout: 15000 },
    );
    await expect(content).not.toHaveAttribute("inert");

    // Verify an open sheet reports its state and leaves the page out of reach.
    const { contentsButton, sheet } = await openContents(page);
    await expect(contentsButton).toHaveAttribute("aria-expanded", "true");
    await expect(content).toHaveAttribute("inert", "");

    // Verify a tap outside the sheet undoes both and returns focus to the toggle.
    await docsRoot.locator("[data-docs-bar]").click({ position: { x: 16, y: 22 } });
    await expectDialogClosed(page, sheet, { opener: contentsButton });
    await expect(contentsButton).toHaveAttribute("aria-expanded", "false");
    await expect(content).not.toHaveAttribute("inert");
  });

  test("the toggle follows the phone query @mobile", async ({ page }) => {
    // Load a guide in portrait with Contents open.
    await navigateToPath(page, "/docs#/getting-started/quickstart");
    const { contentsButton } = await openContents(page);
    const content = page.locator(".ocg-docs-root .content");

    // Verify a rotation out of the phone query takes the phone state off the toggle and the page.
    await page.setViewportSize({ height: 390, width: 844 });
    const landscapeToggle = page.locator(".ocg-docs-root").getByRole("button", { name: "Menu" });
    await expect(landscapeToggle).toBeVisible();
    await expect(landscapeToggle).not.toHaveAttribute("aria-expanded");
    await expect(content).not.toHaveAttribute("inert");

    // Verify rotating back adopts the sheet, still open.
    await page.setViewportSize({ height: 844, width: 390 });
    await expect(contentsButton).toHaveAttribute("aria-expanded", "true");
    await expect(content).toHaveAttribute("inert", "");
  });

  test("Back returns to the previous guide after a Contents link @mobile", async ({ page }) => {
    // Move between two guides through Contents.
    await navigateToPath(page, "/docs#/getting-started/quickstart");
    const { sheet } = await openContents(page);
    await sheet.getByRole("link", { name: "Badges", exact: true }).click();
    await expect(page).toHaveURL(/\/docs#\/guides\/badges$/);
    await expect(sheet).toBeHidden();

    // Verify Back returns to the previous guide.
    await page.goBack();
    await expect(page).toHaveURL(/\/docs#\/getting-started\/quickstart$/);
  });

  test("Contents still works after Back from a boosted page @mobile", async ({ page }) => {
    // Leave the docs through a boosted link, so Back restores an HTMX snapshot.
    await navigateToPath(page, "/docs#/getting-started/quickstart");
    await expect(page.getByRole("heading", { name: "Quickstart", level: 1 })).toBeVisible({
      timeout: 15000,
    });
    await page.locator('#user-dropdown-button[data-logged-in="false"]').click();
    await page.locator("#user-dropdown").getByRole("menuitem", { name: "Explore" }).click();
    await expect(page).toHaveURL(/\/explore/);

    // Wait for the reload that replaces the snapshot's dead toggle.
    const reloaded = page.waitForEvent("load");
    await page.goBack();
    await reloaded;
    await expect(page).toHaveURL(/\/docs#\/getting-started\/quickstart$/);

    // Verify the sheet opens and navigates.
    const { sheet } = await openContents(page);
    await sheet.getByRole("link", { name: "Badges", exact: true }).click();
    await expect(page).toHaveURL(/\/docs#\/guides\/badges$/);
  });

  for (const { name, heldUserMenu } of [
    { heldUserMenu: true, name: "the user menu swap" },
    { heldUserMenu: false, name: "the first pageshow" },
  ]) {
    test(`a page loaded in landscape gets the phone shell after ${name} @mobile`, async ({ page }) => {
      // Hold the user menu until Docsify has replaced the app node.
      const releaseUserMenu = heldUserMenu ? await holdUserMenu(page) : null;

      // Load a guide above the phone query.
      await page.setViewportSize({ height: 390, width: 844 });
      await navigateToPath(page, "/docs#/getting-started/quickstart");
      await expect(page.getByRole("heading", { name: "Quickstart", level: 1 })).toBeVisible({
        timeout: 15000,
      });
      if (releaseUserMenu) {
        await waitForActionResponse(page, releaseUserMenu, USER_MENU_RESPONSE);
      } else {
        await waitForHtmxSettle(page);
      }

      // Mark the document, so the rotation below can show it needed no reload.
      await page.evaluate(() => {
        window.docsLoadedInLandscape = true;
      });

      // Rotate and wait for the offset, which only the surviving mount can write.
      await page.setViewportSize({ height: 844, width: 390 });
      await page.waitForFunction((offset) => window.$docsify?.topMargin === offset, PHONE_ANCHOR_OFFSET_PX);
      expect(await page.evaluate(() => window.docsLoadedInLandscape)).toBe(true);

      // Verify a close request closes Contents.
      const { contentsButton, sheet } = await openContents(page);
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();

      // Verify a link closes it too, and the page it reaches keeps its title and stacked tables.
      await contentsButton.click();
      await sheet.getByRole("link", { name: "Overview", exact: true }).click();
      await expect(sheet).toBeHidden();
      await expect(page).toHaveURL(/\/docs#\/$/);
      await expect(page).toHaveTitle("Overview");
      await expect(page.locator(".markdown-section table.ocg-mobile-card-table").first()).toBeVisible();
    });
  }

  test("anchors land below the header @mobile", async ({ page }) => {
    // Follow a sub-row on a guide once its screenshots stop moving the page.
    await navigateToPath(page, "/docs#/guides/public-site");
    const { sheet } = await openContents(page);
    await page.waitForFunction(() => [...document.images].every((image) => image.complete));
    await sheet.getByRole("link", { name: "Join Groups", exact: true }).click();

    // Verify the heading lands at the offset, clear of the sticky header.
    const heading = page.getByRole("heading", { name: "Join Groups", level: 2 });
    await expect(page).toHaveURL(/id=join-groups$/);
    await expect.poll(async () => Math.round((await heading.boundingBox()).y)).toBe(PHONE_ANCHOR_OFFSET_PX);
    const headerBox = await page.locator("#header").boundingBox();
    expect((await heading.boundingBox()).y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height);

    // Verify a deep link clears it too; images loading later may push the heading further down.
    await page.goto("about:blank");
    await navigateToPath(page, "/docs#/guides/public-site?id=join-groups");
    await expect(heading).toBeVisible({ timeout: 15000 });
    await expect
      .poll(async () => (await heading.boundingBox()).y)
      .toBeGreaterThanOrEqual(headerBox.y + headerBox.height);
  });

  test("the bar names the page and keeps Contents level while reading @mobile", async ({ page }) => {
    // Read down a guide.
    await navigateToPath(page, "/docs#/guides/public-site");
    const toggle = page.locator(".ocg-docs-root").getByRole("button", { name: "Contents", exact: true });
    await expect(toggle).toBeVisible();
    await page.evaluate(() => window.scrollTo({ behavior: "instant", top: 600 }));

    // Verify the bar names the section and page.
    await expect(page.locator("[data-docs-bar-section]")).toHaveText("Guides");
    await expect(page.locator("[data-docs-bar-page]")).toHaveText("Public Site");

    // Verify the labels and the fixed toggle share a centre line.
    const labels = page.locator("[data-docs-bar] > div");
    const [labelsBox, toggleBox] = await Promise.all([labels.boundingBox(), toggle.boundingBox()]);
    expect(labelsBox.y + labelsBox.height / 2).toBe(toggleBox.y + toggleBox.height / 2);
  });

  test("Contents opens on the current page on a short screen @mobile", async ({ page }) => {
    // Open a page low in the list on a screen too short to show it.
    await page.setViewportSize({ height: 568, width: 320 });
    await navigateToPath(page, "/docs#/support/troubleshooting");
    const { sheet } = await openContents(page);

    // Verify the current row is on screen without scrolling the sheet by hand.
    await expect(sheet.getByRole("link", { name: "Troubleshooting", exact: true })).toBeInViewport();
  });

  test("tables stack full bleed at 320px @mobile", async ({ page }) => {
    // Load the overview, which carries a table, at the narrowest phone.
    await page.setViewportSize({ width: 320, height: 568 });
    await navigateToPath(page, "/docs");
    const table = page.locator(".markdown-section table.ocg-mobile-card-table").first();
    await expect(table).toBeVisible({ timeout: 15000 });

    // Verify the table reaches both edges and the page does not scroll sideways.
    const box = await table.boundingBox();
    expect(box.x).toBe(0);
    expect(box.width).toBe(320);
    // Mobile emulation grows innerWidth with the content, so only clientWidth can show overflow.
    const { clientWidth, scrollWidth } = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  });

  test("long inline code wraps inside the page at 320px @mobile", async ({ page }) => {
    // Load a deployment guide with long URLs at the narrowest phone.
    await page.setViewportSize({ width: 320, height: 568 });
    await navigateToPath(page, "/docs#/zoom-deployment");
    const code = page
      .locator(".markdown-section :not(pre) > code")
      .filter({ hasText: "YOUR_OCG_BASE_URL" })
      .first();
    await expect(code).toBeVisible({ timeout: 15000 });

    // Verify the code ends before the page edge, where it would be clipped.
    const box = await code.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  });

  test("the desktop version keeps the desktop docs on a phone @mobile", async ({ page }) => {
    // Load the docs in the desktop version.
    await enableDesktopVersion(page);
    await navigateToPath(page, "/docs");

    // Verify the sidebar stays beside the content, with no bar or toggle.
    await expect(page.locator(".ocg-docs-root .sidebar-nav")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("[data-docs-bar]")).toBeHidden();
    await expect(page.locator(".ocg-docs-root .sidebar-toggle")).toBeHidden();
  });
});

test.describe("site docs page in dark", () => {
  test("stored dark paints the docs content, sidebar and code", async ({ page }) => {
    // Load a guide the sidebar highlights, in stored dark.
    await useTheme(page, { stored: "dark" });
    await navigateToPath(page, "/docs#/getting-started/quickstart");
    const docsRoot = page.locator(".ocg-docs-root");
    await expect(docsRoot.getByRole("heading", { name: "Quickstart", level: 1 })).toBeVisible({
      timeout: 15000,
    });
    await expectDarkTheme(page);

    // Verify the content paints the surface and the active link the strong primary text.
    const content = docsRoot.locator(".content");
    const activeLink = docsRoot
      .locator(".sidebar-nav li.active")
      .getByRole("link", { name: "Quickstart", exact: true });
    const surface = await resolveCssColor(content, "var(--color-surface)");
    expect(surface).not.toBe(WHITE_BACKGROUND);
    await expect(content).toHaveCSS("background-color", surface);
    await expect(activeLink).toHaveCSS(
      "color",
      await resolveCssColor(activeLink, "var(--color-primary-fg-strong)"),
    );

    // Load a deployment guide with fenced code.
    await page.goto("about:blank");
    await navigateToPath(page, "/docs#/zoom-deployment");
    await expect(
      docsRoot.getByRole("heading", { name: "Zoom Meetings Deployment Guide", level: 1 }),
    ).toBeVisible({ timeout: 15000 });

    // Verify the code block paints the stone well and its code the subtle stone text.
    const codeBlock = docsRoot.locator(".markdown-section pre").first();
    const code = docsRoot.locator(".markdown-section pre > code").first();
    await expect(codeBlock).toHaveCSS(
      "background-color",
      await resolveCssColor(codeBlock, "var(--color-stone-100)"),
    );
    await expect(code).toHaveCSS("color", await resolveCssColor(code, "var(--color-stone-700)"));
  });

  test("stored dark paints the phone bar and the Contents sheet @mobile", async ({ page }) => {
    // Load the overview in stored dark.
    await useTheme(page, { stored: "dark" });
    await navigateToPath(page, "/docs");
    const docsRoot = page.locator(".ocg-docs-root");
    await expect(docsRoot.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 15000 });
    await expectDarkTheme(page);

    // Verify the phone root and the Contents bar paint the surface.
    const surface = await resolveCssColor(docsRoot, "var(--color-surface)");
    expect(surface).not.toBe(WHITE_BACKGROUND);
    await expect(docsRoot).toHaveCSS("background-color", surface);
    await expect(docsRoot.locator("[data-docs-bar]")).toHaveCSS("background-color", surface);

    // Open Contents and verify the sheet and its head paint the raised surface, inside the thin
    // edge every sheet draws in dark.
    const { sheet } = await openContents(page);
    const raised = await resolveCssColor(sheet, "var(--color-raised)");
    expect(raised).not.toBe(WHITE_BACKGROUND);
    await expect(sheet).toHaveCSS("background-color", raised);
    await expect(sheet.locator(".docs-sheet-head")).toHaveCSS("background-color", raised);
    const edge = `${await resolveCssColor(sheet, "var(--color-stone-200)")} 0px 0px 0px 1px`;
    expect(await sheet.evaluate((element) => getComputedStyle(element).boxShadow)).toContain(edge);
  });

  test("the docs switch the color theme live", async ({ page }) => {
    // Load the overview in light and mark the document, so the switch can show it needed no reload.
    await navigateToPath(page, "/docs");
    const content = page.locator(".ocg-docs-root .content");
    await expect(content).toBeVisible({ timeout: 15000 });
    await expect(content).toHaveCSS("background-color", WHITE_BACKGROUND);
    await page.evaluate(() => {
      window.ocgDocsThemeDocument = true;
    });

    // Pick Dark and verify the content turns to the dark surface.
    await pickThemeFromAccountMenu(page, "dark");
    const surface = await resolveCssColor(content, "var(--color-surface)");
    expect(surface).not.toBe(WHITE_BACKGROUND);
    await expect(content).toHaveCSS("background-color", surface);

    // Pick Light and verify the content is white again, in the same document.
    await pickThemeFromAccountMenu(page, "light");
    await expect(content).toHaveCSS("background-color", WHITE_BACKGROUND);
    expect(await page.evaluate(() => window.ocgDocsThemeDocument)).toBe(true);
  });

  test("the docs load their stylesheets from hashed URLs", async ({ page }) => {
    // Record the docs stylesheet requests from the first one on.
    const requestedPaths = [];
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith("/static/css/docs/") || pathname.startsWith(LEGACY_DOCS_ASSETS_PATH)) {
        requestedPaths.push(pathname);
      }
    });

    // Load the overview.
    await navigateToPath(page, "/docs");
    await expect(page.locator(".markdown-section h1").first()).toBeVisible({ timeout: 15000 });

    // Verify both stylesheets come from hashed URLs and nothing asks the old folder.
    expect(requestedPaths.filter((path) => path.startsWith(LEGACY_DOCS_ASSETS_PATH))).toEqual([]);
    expect(requestedPaths.filter((path) => !HASHED_DOCS_STYLESHEET_PATTERN.test(path))).toEqual([]);
    expect(
      [...new Set(requestedPaths.map((path) => HASHED_DOCS_STYLESHEET_PATTERN.exec(path)[1]))].toSorted(),
    ).toEqual(["shell", "theme"]);
  });

  testAtBothWidths("stored dark paints no white while the docs stylesheets load", async ({ page }) => {
    // Sample the docs backgrounds on every frame, hold the shell stylesheet and load the docs in
    // stored dark.
    await useTheme(page, { stored: "dark" });
    await recordWhiteDocsBackgrounds(page);
    const { promise: heldShell, resolve: holdShell } = Promise.withResolvers();
    await page.route(SHELL_STYLESHEET_ROUTE, holdShell, { times: 1 });
    const scopedSources = waitForScopedDocsSources(page);
    // Awaited below; a failure before then must not surface as an unhandled rejection too.
    scopedSources.catch(() => {});
    await navigateToPath(page, "/docs");
    const shell = await heldShell;

    try {
      // Verify the scoped styles wait for the shell, past the loader's turn after their sources
      // arrive, and the docs root is not white meanwhile.
      await scopedSources;
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      expect(await page.locator(SCOPED_DOCS_STYLE_SELECTOR).count()).toBe(0);
      expect(
        await page
          .locator(".ocg-docs-root")
          .evaluate((docsRoot) => getComputedStyle(docsRoot).backgroundColor),
      ).not.toBe(WHITE_BACKGROUND);
    } finally {
      // Release the shell; after a failure the page may already be closing.
      await shell.continue().catch(() => {});
    }

    // Verify no frame painted a docs background white before the first heading rendered.
    await expect(page.locator(".markdown-section h1").first()).toBeVisible({ timeout: 15000 });
    await page.waitForFunction(() => window.ocgDocsBackgrounds.done);
    const { frames, white } = await page.evaluate(() => window.ocgDocsBackgrounds);
    expect(frames).toBeGreaterThan(0);
    expect(white).toEqual([]);
  });
});

/**
 * Holds the user menu response until the returned callback runs.
 * @param {import("@playwright/test").Page} page - Page about to load the docs.
 * @returns {Promise<() => void>} Releases the response.
 */
const holdUserMenu = async (page) => {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  await page.route("**/section/user-menu", async (route) => {
    await held;
    await route.continue();
  });
  return release;
};

/**
 * Asserts the page scroll position.
 * @param {import("@playwright/test").Page} page - Page showing the docs.
 * @param {number} scrollY - Expected position.
 */
const expectPageScroll = async (page, scrollY) => {
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(scrollY);
};

/**
 * Goes Back onto a docs entry and waits for the reload that replaces HTMX's restore.
 * @param {import("@playwright/test").Page} page - Page showing another page.
 */
const goBackWithReload = async (page) => {
  const reloaded = page.waitForEvent("load");
  await page.goBack();
  await reloaded;
};

/**
 * Leaves the docs through a boosted link, without the scroll a real click would make to reach it.
 * @param {import("@playwright/test").Page} page - Page showing the docs.
 */
const leaveThroughBoostedLink = async (page) => {
  await waitForHtmxSettle(page);
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Explore" })
    .dispatchEvent("click");
  await expect(page).toHaveURL(/\/explore/);
};

/**
 * Opens the Group Dashboard guide, which is long enough to scroll.
 * @param {import("@playwright/test").Page} page - Playwright page.
 */
const openGroupDashboardGuide = async (page) => {
  await navigateToPath(page, "/docs#/guides/group-dashboard");
  await expect(page.getByRole("heading", { name: "Group Dashboard Guide", level: 1 })).toBeVisible({
    timeout: 15000,
  });
};

/**
 * Builds an `expect.poll` callback that reads the page scroll position once it stopped moving
 * between two polls, such as after Docsify's anchor scroll, and -1 while it still moves.
 * @param {import("@playwright/test").Page} page - Page showing the docs.
 * @returns {() => Promise<number>} Poll callback.
 */
const readSettledScroll = (page) => {
  let previous = null;

  return async () => {
    const current = await page.evaluate(() => Math.round(window.scrollY));
    const settled = current === previous;
    previous = current;

    return settled ? current : -1;
  };
};

/**
 * Records, on every animation frame from the first script on until the first docs heading
 * renders, which docs elements paint a white background. The result is
 * `window.ocgDocsBackgrounds`: `{ done, frames, white }`, where `white` lists the selectors of
 * the white samples.
 * @param {import("@playwright/test").Page} page - Page about to load the docs.
 * @returns {Promise<void>}
 */
const recordWhiteDocsBackgrounds = (page) =>
  page.addInitScript(
    ({ selectors, white }) => {
      const record = { done: false, frames: 0, white: [] };
      window.ocgDocsBackgrounds = record;
      const sample = () => {
        record.frames += 1;
        for (const selector of selectors) {
          const element = document.querySelector(selector);
          if (element && getComputedStyle(element).backgroundColor === white) {
            record.white.push(selector);
          }
        }
        if (document.querySelector(".ocg-docs-root .markdown-section h1")) {
          record.done = true;
          return;
        }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    },
    { selectors: DOCS_BACKGROUND_SELECTORS, white: WHITE_BACKGROUND },
  );

/**
 * Scrolls the page and waits for the position to take.
 * @param {import("@playwright/test").Page} page - Page showing the docs.
 * @param {number} scrollY - Target position.
 */
const scrollPageTo = async (page, scrollY) => {
  await page.evaluate((top) => window.scrollTo(0, top), scrollY);
  await expectPageScroll(page, scrollY);
};

/**
 * Finds a guide's link in the sidebar. The name alone can also match a section of the open guide.
 * @param {import("@playwright/test").Page} page - Page showing the docs.
 * @param {string} slug - Guide slug.
 * @returns {import("@playwright/test").Locator} Sidebar link.
 */
const sidebarGuideLink = (page, slug) =>
  page.locator(`.ocg-docs-root .sidebar-nav a[href="#/guides/${slug}"]`);

/**
 * Waits until the vendor and theme docs stylesheets, which the loader scopes, have fully arrived.
 * @param {import("@playwright/test").Page} page - Page about to load the docs.
 * @returns {Promise<void>}
 */
const waitForScopedDocsSources = async (page) => {
  const responses = await Promise.all(
    [/^\/static\/vendor\/css\/docsify-vue\./, /^\/static\/css\/docs\/theme\./].map((pattern) =>
      waitForResponseMatching(page, { method: "GET", pathname: pattern, status: 200 }),
    ),
  );
  await Promise.all(responses.map((response) => response.finished()));
};

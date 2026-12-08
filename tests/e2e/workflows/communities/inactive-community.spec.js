import { randomUUID } from "node:crypto";

import { expect, test } from "../../fixtures.js";

import { getDashboardMenu } from "../../dashboard/aria-helpers.js";
import {
  openEventUpdateFormByName,
  openGroupEventsTabWithEvent,
} from "../../dashboard/group/events/helpers.js";
import { cleanupTemporaryCommunity, setupCommunityContentGraph } from "../../data-graphs/communities.js";
import { TEST_USER_IDS } from "../../seed.js";
import {
  buildE2eUrl,
  futureDate,
  getSectionByHeading,
  navigateToPath,
  navigateToSiteHome,
  selectCommunityContext,
  selectGroupContext,
  shortId,
  waitForActionResponse,
} from "../../utils.js";

// Group dashboard menu warning shown while the selected group's community is deactivated.
const COMMUNITY_DEACTIVATED_WARNING =
  "This group's community has been deactivated. Please contact the site administrators.";

// Reason a disabled public page control gives while the community is deactivated.
const COMMUNITY_INACTIVE_REASON = "Community must be active";

test.describe("inactive community visibility", () => {
  test("public pages of an inactive community return not found", async ({ owned, page }) => {
    const { active, inactive } = setupCommunityPair(owned);

    for (const [graph, status] of [
      [active, 200],
      [inactive, 404],
    ]) {
      // The active control proves the paths are right, so the 404s come from the inactive community.
      for (const path of [`/${graph.communityName}`, graph.groupPath, graph.eventPath]) {
        const response = await navigateToPath(page, path);
        expect(response.status(), path).toBe(status);
      }
    }
  });

  test("home and explore leave out the content of an inactive community", async ({ owned, page }) => {
    const { active, inactive, token } = setupCommunityPair(owned);

    await test.step("home lists only the active group and event", async () => {
      // The events start in two days, before every seeded one, and the groups are the newest. The
      // community cards are left out: the server caches that list for five minutes.
      await navigateToSiteHome(page);
      const latestGroups = getSectionByHeading(page, "Latest groups added");
      const virtualEvents = getSectionByHeading(page, "upcoming virtual events");

      await expect(latestGroups.getByText(active.groupName, { exact: true })).toBeVisible();
      await expect(virtualEvents.getByText(active.eventName, { exact: true })).toBeVisible();
      await expect(latestGroups.getByText(inactive.groupName, { exact: true })).toHaveCount(0);
      await expect(virtualEvents.getByText(inactive.eventName, { exact: true })).toHaveCount(0);
    });

    await test.step("explore lists only the active group and event", async () => {
      for (const [entity, activeName, inactiveName] of [
        ["events", active.eventName, inactive.eventName],
        ["groups", active.groupName, inactive.groupName],
      ]) {
        await navigateToPath(page, `/explore?entity=${entity}&ts_query=${token}`);
        const cards = page.locator("#cards-list article");

        await expect(cards.filter({ hasText: activeName })).toHaveCount(1);
        await expect(cards.filter({ hasText: inactiveName })).toHaveCount(0);
      }
    });

    await test.step("explore calendar and map searches return only the active group and event", async () => {
      const eventNames = await searchExploreNames(page, "events", {
        date_from: active.eventDate,
        date_to: active.eventDate,
        ts_query: token,
        view_mode: "calendar",
      });
      const groupNames = await searchExploreNames(page, "groups", { ts_query: token });

      expect(eventNames).toEqual([active.eventName]);
      expect(groupNames).toEqual([active.groupName]);
    });
  });

  test("organizers keep the group dashboard of an inactive community but not its public links or My Groups row", async ({
    organizerGroupPage,
    owned,
  }) => {
    const { active, inactive } = setupCommunityPair(owned);
    const menu = getDashboardMenu(organizerGroupPage);

    await test.step("group dashboard of the active control links to its public pages", async () => {
      // The control proves the links and their locators, so their absence below is meaningful.
      await selectGroupContext(organizerGroupPage, active.communityId, active.groupId);
      await expectEventPageControls(organizerGroupPage, active, true);
      await expect(menu.getByRole("link", { name: "Group public site" })).toHaveAttribute(
        "href",
        active.groupPath,
      );
      await expect(menu.getByText(COMMUNITY_DEACTIVATED_WARNING)).toHaveCount(0);
    });

    await test.step("group dashboard selects the inactive community group and lists its event", async () => {
      // list_user_groups() keeps accepted team groups whatever the community status.
      await navigateToPath(organizerGroupPage, "/dashboard/group?tab=events");
      await organizerGroupPage.locator("#community-selector-button").click();
      const inactiveCommunity = organizerGroupPage.locator(`#community-option-${inactive.communityId}`);
      await expect(inactiveCommunity).toContainText(inactive.displayName);
      await waitForActionResponse(organizerGroupPage, () => inactiveCommunity.click(), {
        method: "PUT",
        pathname: `/dashboard/group/community/${inactive.communityId}/select`,
        status: 204,
      });

      // Verify the first group of the community is selected and its events tab lists the event.
      await expect(organizerGroupPage.locator("#group-selector-button")).toContainText(inactive.groupName);
      const dashboardContent = organizerGroupPage.locator("#dashboard-content");
      await expect(dashboardContent).toHaveAttribute("data-group-slug", inactive.groupSlug);
      await expect(dashboardContent.getByText(inactive.eventName, { exact: true })).toBeVisible();

      // Verify the menu warns about the community instead of linking to the group page.
      await expect(menu.getByText(COMMUNITY_DEACTIVATED_WARNING)).toBeVisible();
      await expect(menu.getByRole("link", { name: "Group public site" })).toHaveCount(0);
    });

    await test.step("events list and editor of the inactive community do not link to the event page", async () => {
      await expectEventPageControls(organizerGroupPage, inactive, false);
    });

    await test.step("My Groups lists only the active community group", async () => {
      // list_user_dashboard_groups() keeps only groups of active communities.
      await navigateToPath(organizerGroupPage, "/dashboard/user?tab=groups");
      const groupRows = organizerGroupPage.locator("#dashboard-content tbody tr");

      await expect(groupRows.filter({ hasText: active.groupName })).toHaveCount(1);
      await expect(groupRows.filter({ hasText: inactive.groupName })).toHaveCount(0);
    });
  });

  test("community admins keep the groups list of an inactive community without group page links", async ({
    adminCommunityPage,
    owned,
  }) => {
    const { active, inactive } = setupCommunityPair(owned);

    for (const [graph, communityActive] of [
      [active, true],
      [inactive, false],
    ]) {
      // The active control proves the link and its locator, so its absence is meaningful.
      await selectCommunityContext(adminCommunityPage, graph.communityId);
      await navigateToPath(adminCommunityPage, "/dashboard/community?tab=groups");
      const groupRow = adminCommunityPage.locator("#dashboard-content tbody tr", {
        hasText: graph.groupName,
      });
      await expect(groupRow).toHaveCount(1);

      // Verify the row links to the group page, or disables the control with the community reason.
      const controlName = `View group page: ${graph.groupName}`;
      if (communityActive) {
        await expect(groupRow.getByRole("link", { name: controlName })).toHaveAttribute(
          "href",
          graph.groupPath,
        );
      } else {
        const groupButton = groupRow.getByRole("button", { name: controlName });
        await expect(groupButton).toBeDisabled();
        await expect(groupButton).toHaveAttribute("title", COMMUNITY_INACTIVE_REASON);
        await expect(groupRow.getByRole("link", { name: controlName })).toHaveCount(0);
      }
    }
  });
});

// Helpers.

/**
 * Checks the event page controls of the group dashboard for a graph: the events list row and the
 * event editor link to the public event page while its community is active, and are disabled with
 * the community reason otherwise.
 * @param {import("@playwright/test").Page} page - Group dashboard page with the graph's group
 *   selected.
 * @param {object} graph - Graph returned by `setupCommunityContentGraph`.
 * @param {boolean} communityActive - Whether the graph's community is active.
 */
const expectEventPageControls = async (page, graph, communityActive) => {
  // The events list row links to the event page, or disables the control with the reason.
  const eventRow = await openGroupEventsTabWithEvent(page, graph.eventName);
  const rowControlName = `View event page: ${graph.eventName}`;
  if (communityActive) {
    await expect(eventRow.getByRole("link", { name: rowControlName })).toHaveAttribute(
      "href",
      graph.eventPath,
    );
  } else {
    const rowButton = eventRow.getByRole("button", { name: rowControlName });
    await expect(rowButton).toBeDisabled();
    await expect(rowButton).toHaveAttribute("title", COMMUNITY_INACTIVE_REASON);
    await expect(eventRow.getByRole("link", { name: rowControlName })).toHaveCount(0);
  }

  // The event editor header does the same with its public page control.
  await openEventUpdateFormByName(page, graph.eventName, graph.eventId);
  const editorLink = page.getByRole("link", { exact: true, name: "Public page" });
  if (communityActive) {
    await expect(editorLink).toHaveAttribute("href", graph.eventPath);
  } else {
    const editorButton = page.getByRole("button", { exact: true, name: "Public page" });
    await expect(editorButton).toBeDisabled();
    await expect(editorButton).toHaveAttribute("title", `${COMMUNITY_INACTIVE_REASON}.`);
    await expect(editorLink).toHaveCount(0);
  }
};

/**
 * Reads the names an explore search endpoint returns for a query.
 * @param {import("@playwright/test").Page} page - Page whose request context sends the search.
 * @param {"events" | "groups"} entity - Searched entity.
 * @param {Record<string, string>} params - Search query parameters.
 * @returns {Promise<string[]>} Names of the returned events or groups.
 */
const searchExploreNames = async (page, entity, params) => {
  const response = await page.request.get(
    buildE2eUrl(`/explore/${entity}/search?${new URLSearchParams(params)}`),
  );
  expect(response.status(), await response.text()).toBe(200);
  const body = await response.json();

  return body[entity].map(({ name }) => name);
};

/**
 * Creates an inactive community and an active control community, each with a public group and a
 * published event organized by organizer1, all owned by the test. Both events share one start, so
 * a date window that finds the control finds the inactive event too. Every group and event name
 * starts with the returned search token, so a search for it lists only these rows.
 * @param {object} owned - Owned data fixture.
 * @returns {{ active: object, inactive: object, token: string }} Both graphs, as returned by
 *   `setupCommunityContentGraph`, and their shared search token.
 */
const setupCommunityPair = (owned) => {
  const token = `visibility${shortId(randomUUID())}`;
  const startsAt = futureDate({ days: 2 });
  const setupGraph = (active) =>
    owned.track(
      setupCommunityContentGraph({
        active,
        label: `${token} ${active ? "control" : "inactive"}`,
        organizerUserId: TEST_USER_IDS.organizer1,
        startsAt,
      }),
      ({ communityId }) => cleanupTemporaryCommunity(communityId),
    );

  return { active: setupGraph(true), inactive: setupGraph(false), token };
};

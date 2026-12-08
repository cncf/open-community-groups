import { randomUUID } from "node:crypto";

import {
  queryE2eDatabase,
  queryE2eDatabaseRows,
  sqlNullableString,
  sqlString,
  sqlTextArray,
  sqlUuid,
} from "../database.js";
import {
  TEST_COMMUNITY_BANNER_MOBILE_URL,
  TEST_COMMUNITY_BANNER_URL,
  TEST_COMMUNITY_LOGO_URL,
  TEST_USER_IDS,
} from "../seed.js";
import { futureDate, shortId, uniqueName } from "../utils.js";
import { insertOwnedEvent } from "./events.js";
import { cleanupTemporaryGroup, setupTemporaryGroup } from "./groups.js";

// Location of the group `setupCommunityContentGraph` creates, so the explore map search lists it.
const GROUP_LOCATION = { latitude: 40.7128, longitude: -74.006 };

// Taxonomy tables `setupCommunityTaxonomyItem` and `cleanupCommunityTaxonomyItem` use, keyed by kind.
const TAXONOMY_TABLES = {
  eventCategory: "event_category",
  groupCategory: "group_category",
  region: "region",
};

/**
 * Deletes an unused event category, group category or region of a community, for an item a
 * view must not list.
 * @param {{ itemId: string, kind: "eventCategory" | "groupCategory" | "region" }} options -
 *   Taxonomy kind and item identifier.
 */
export const cleanupCommunityTaxonomyItem = ({ itemId, kind }) => {
  const table = TAXONOMY_TABLES[kind];

  queryE2eDatabase(`delete from ${table} where ${table}_id = ${sqlUuid(itemId)};`);
};

/**
 * Deletes event categories, group categories or regions with any of the given names in any
 * community, for items a test named.
 * @param {{ kind: "eventCategory" | "groupCategory" | "region", names: string[] }} options -
 *   Taxonomy kind and the unique names used by the test.
 */
export const cleanupCommunityTaxonomyItemsByName = ({ kind, names }) => {
  const table = TAXONOMY_TABLES[kind];

  queryE2eDatabase(`delete from ${table} where name = any(${sqlTextArray(names)});`);
};

/**
 * Deletes a temporary community, its groups and its team, event category, region and group
 * category rows.
 * @param {string} communityId - Community created by `setupTemporaryCommunity`.
 */
export const cleanupTemporaryCommunity = (communityId) => {
  for (const groupId of groupIdsByCommunity(communityId)) {
    cleanupTemporaryGroup(groupId);
  }

  queryE2eDatabase(`
    delete from community_team where community_id = ${sqlUuid(communityId)};
    delete from event_category where community_id = ${sqlUuid(communityId)};
    delete from region where community_id = ${sqlUuid(communityId)};
    delete from group_category where community_id = ${sqlUuid(communityId)};
    delete from community where community_id = ${sqlUuid(communityId)};
  `);
};

/**
 * Returns the IDs of every group, deleted or not, that belongs to a community.
 * @param {string} communityId - Community identifier.
 * @returns {string[]}
 */
export const groupIdsByCommunity = (communityId) =>
  queryE2eDatabaseRows(`select group_id from "group" where community_id = ${sqlUuid(communityId)};`).map(
    ([groupId]) => groupId,
  );

/**
 * Creates a temporary community, active or not, holding public content: an active located group
 * with an accepted team member and a published free virtual event of that group, two days ahead
 * unless `startsAt` says otherwise, which the user organizes. admin1 is the community admin. The
 * group and event names start with `label`, so a search for one of its words finds them. Release
 * it with `cleanupTemporaryCommunity`.
 * @param {{ active: boolean, label: string, organizerUserId: string, startsAt?: string }} options -
 *   Community status, label used in every name (letters, digits and spaces), the user added to the
 *   group team as admin and to the event organizers, and the event start (`futureDate` format),
 *   so several graphs can share one.
 * @returns {{
 *   communityId: string,
 *   communityName: string,
 *   displayName: string,
 *   eventDate: string,
 *   eventId: string,
 *   eventName: string,
 *   eventPath: string,
 *   groupId: string,
 *   groupName: string,
 *   groupPath: string,
 *   groupSlug: string
 * }} Identifiers, names and public paths; `eventDate` is the event's UTC start date
 *   (`YYYY-MM-DD`).
 */
export const setupCommunityContentGraph = ({
  active,
  label,
  organizerUserId,
  startsAt = futureDate({ days: 2 }),
}) => {
  const { communityId, displayName, groupCategoryId, name } = setupTemporaryCommunity({
    active,
    label,
    teamRole: "admin",
    userId: TEST_USER_IDS.admin1,
  });

  // The caller cannot register cleanup before this returns, so a failed step removes the community.
  try {
    const { groupId, groupName, slug } = setupTemporaryGroup({
      communityId,
      groupCategoryId,
      location: GROUP_LOCATION,
      name: `${label} group`,
      teamRole: "admin",
      teamUserId: organizerUserId,
    });
    // Events need a category of their own community.
    const categoryId = setupCommunityTaxonomyItem({
      communityId,
      kind: "eventCategory",
      name: uniqueName("content graph category"),
    });
    const event = insertOwnedEvent({
      categoryId,
      groupId,
      name: `${label} event`,
      organizerUserIds: [organizerUserId],
      startsAt,
    });
    const groupPath = `/${name}/group/${slug}`;

    return {
      communityId,
      communityName: name,
      displayName,
      eventDate: startsAt.slice(0, 10),
      eventId: event.eventId,
      eventName: event.name,
      eventPath: `${groupPath}/event/${event.slug}`,
      groupId,
      groupName,
      groupPath,
      groupSlug: slug,
    };
  } catch (error) {
    cleanupTemporaryCommunity(communityId);
    throw error;
  }
};

/**
 * Adds an event category, group category or region to a community. `cleanupTemporaryCommunity`
 * removes it with the community.
 * @param {{ communityId: string, kind: "eventCategory" | "groupCategory" | "region", name: string }}
 *   options - Community, taxonomy kind and item name.
 * @returns {string} Identifier of the new item.
 */
export const setupCommunityTaxonomyItem = ({ communityId, kind, name }) => {
  const table = TAXONOMY_TABLES[kind];
  const itemId = randomUUID();

  queryE2eDatabase(`
    insert into ${table} (${table}_id, community_id, name)
    values (${sqlUuid(itemId)}, ${sqlUuid(communityId)}, ${sqlString(name)});
  `);

  return itemId;
};

/**
 * Creates a temporary community, active unless told otherwise, with the seeded light logo and
 * banners, one group category and an accepted team member. Release it with
 * `cleanupTemporaryCommunity`.
 * @param {{
 *   active?: boolean,
 *   bannerDarkUrl?: string | null,
 *   bannerMobileDarkUrl?: string | null,
 *   label: string,
 *   logoDarkUrl?: string | null,
 *   teamRole: string,
 *   userId: string
 * }} options - Status, label used in the names, the community team role granted to the user and
 *   the optional dark mode variants of the logo and banners.
 * @returns {{ communityId: string, displayName: string, groupCategoryId: string, name: string }}
 *   Identifiers, with `name` as the community URL segment.
 */
export const setupTemporaryCommunity = ({
  active = true,
  bannerDarkUrl = null,
  bannerMobileDarkUrl = null,
  label,
  logoDarkUrl = null,
  teamRole,
  userId,
}) => {
  const communityId = randomUUID();
  const groupCategoryId = randomUUID();
  const communityName = `e2e-${label.replace(/\s+/gu, "-")}-${shortId(communityId)}`;
  const displayName = uniqueName(label);

  queryE2eDatabase(`
    insert into community (
      community_id,
      name,
      display_name,
      description,
      active,
      banner_url,
      banner_dark_url,
      banner_mobile_url,
      banner_mobile_dark_url,
      logo_url,
      logo_dark_url
    ) values (
      ${sqlUuid(communityId)},
      ${sqlString(communityName)},
      ${sqlString(displayName)},
      'Temporary community owned by E2E coverage.',
      ${active},
      ${sqlString(TEST_COMMUNITY_BANNER_URL)},
      ${sqlNullableString(bannerDarkUrl)},
      ${sqlString(TEST_COMMUNITY_BANNER_MOBILE_URL)},
      ${sqlNullableString(bannerMobileDarkUrl)},
      ${sqlString(TEST_COMMUNITY_LOGO_URL)},
      ${sqlNullableString(logoDarkUrl)}
    );

    insert into group_category (group_category_id, name, community_id)
    values (${sqlUuid(groupCategoryId)}, ${sqlString(uniqueName("temporary group category"))}, ${sqlUuid(communityId)});

    insert into community_team (community_id, user_id, accepted, role)
    values (${sqlUuid(communityId)}, ${sqlUuid(userId)}, true, ${sqlString(teamRole)});
  `);

  return { communityId, displayName, groupCategoryId, name: communityName };
};

import { appendFileSync } from "node:fs";

import { readEventViews, setGroupUtmAllowlist } from "../data-graphs/analytics.js";
import { insertOwnedEvent } from "../data-graphs/events.js";
import { cleanupTemporaryGroup, setupTemporaryGroup } from "../data-graphs/groups.js";
import { TEST_COMMUNITY_NAME } from "../seed.js";
import { navigateToPath, waitForResponseMatching } from "../utils.js";
import { expect, test } from "./fixtures.js";
import { ACTIVITY_PROBES_FILE } from "./stack.js";

// The activity tracker keeps page views in memory and writes them every five minutes and when
// the server stops, so no test can wait for them. This spec views an owned event and leaves it,
// with the views it expects, to activity-probe.js: the launcher runs that script once the server
// has stopped, and it checks the stored counters and removes the event.

// Campaign the owned group accepts, and one it does not.
const ACCEPTED_CAMPAIGN = "e2e-spring-launch";
const UNLISTED_CAMPAIGN = "e2e-unlisted";

test.describe("activity tracker", () => {
  test("an event page reports its views, with and without an accepted campaign", async ({ owned, page }) => {
    // Own a group that accepts one campaign and a published event. The test removes them only
    // when it fails; otherwise the probe does, after reading their counters. Views of a removed
    // event are not stored.
    const { groupId, slug: groupSlug } = setupTemporaryGroup();
    let handedOver = false;
    owned.defer(() => {
      if (!handedOver) {
        cleanupTemporaryGroup(groupId);
      }
    });
    setGroupUtmAllowlist({ campaigns: [ACCEPTED_CAMPAIGN], groupId });
    const { eventId, slug: eventSlug } = insertOwnedEvent({ groupId });
    const eventPath = `/${TEST_COMMUNITY_NAME}/group/${groupSlug}/event/${eventSlug}`;

    // View the event from a link of each campaign. One request cannot carry both: an unaccepted
    // value drops the whole attribution of its view.
    for (const campaign of [ACCEPTED_CAMPAIGN, UNLISTED_CAMPAIGN]) {
      const view = waitForResponseMatching(page, {
        method: "POST",
        params: { utm_campaign: campaign },
        pathname: `/events/${eventId}/views`,
        status: 204,
      });
      await navigateToPath(page, `${eventPath}?utm_campaign=${campaign}`);
      await view;
    }

    // Verify the views are not stored yet, so the counters the probe finds were written after
    // this point, when the server stopped unless the run outlasts the periodic write.
    expect(readEventViews(eventId)).toEqual({ total: 0, utm: [] });

    // Hand the event over to the probe with the counters the two views must leave.
    appendFileSync(
      ACTIVITY_PROBES_FILE,
      `${JSON.stringify({
        eventId,
        groupId,
        views: { total: 2, utm: [{ campaign: ACCEPTED_CAMPAIGN, medium: "", source: "", total: 1 }] },
      })}\n`,
    );
    handedOver = true;
  });
});

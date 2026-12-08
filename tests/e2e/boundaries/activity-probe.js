#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { getE2eStacks } from "../stacks.js";
import { ACTIVITY_PROBES_FILE, RUN_DIR } from "./stack.js";

// Post-stop script of the boundary run (OCG_E2E_POST_STOP_SCRIPT of parallel.sh): checks the page
// views the activity tracker wrote when the server stopped. The tracker keeps views in memory and
// writes them every FLUSH_FREQUENCY (ocg-server/src/activity_tracker.rs) and on shutdown, so only
// a stopped server has stored the views of a short run.
//
// boundaries/activity-tracker.spec.js appends one line per viewed event to activity-probes.jsonl
// in the run folder: `{ eventId, groupId, views }`, with the counters `readEventViews` must
// return. Every event whose counters match is removed with its group; the others are kept for
// inspection. Exits with status 1 when any event does not match.
//
// A run limited to other specs hands no event over, and a run longer than FLUSH_FREQUENCY may
// have stored the views before the server stopped: neither proves the write on shutdown. Both
// pass with a message, unless OCG_E2E_ACTIVITY_PROBE_REQUIRED is 1, which CI sets since it runs
// the whole suite.

// Periodic write interval of the tracker; keep in sync with FLUSH_FREQUENCY.
const FLUSH_FREQUENCY_MS = 5 * 60 * 1000;
// Whether a run that does not prove the write on shutdown fails.
const PROOF_REQUIRED = process.env.OCG_E2E_ACTIVITY_PROBE_REQUIRED === "1";

/**
 * Reports a run that does not prove the write on shutdown, and fails it when the proof is required.
 * @param {string} reason - What the run lacks.
 * @returns {void}
 */
const reportUnproven = (reason) => {
  if (PROOF_REQUIRED) {
    console.error(`error: ${reason}`);
    process.exitCode = 1;
  } else {
    console.log(`note: ${reason}`);
  }
};

const [stack] = getE2eStacks();
if (!stack || !RUN_DIR) {
  console.error("error: activity-probe.js runs as the post-stop script of just e2e-tests-boundaries");
  process.exit(1);
}

if (!existsSync(ACTIVITY_PROBES_FILE)) {
  reportUnproven(
    "no page views to check: the activity tracker spec did not run or failed before handing its event over",
  );
  process.exit();
}

// The data graphs read the database of the E2E contract when they load, so bind it first.
process.env.OCG_E2E_DB_NAME = stack.dbName;
const { cleanupEventViews, readEventViews } = await import("../data-graphs/analytics.js");
const { cleanupTemporaryGroup } = await import("../data-graphs/groups.js");

const probes = readFileSync(ACTIVITY_PROBES_FILE, "utf8")
  .split("\n")
  .filter((line) => line !== "")
  .map((line) => JSON.parse(line));
let failures = 0;

for (const { eventId, groupId, views } of probes) {
  const stored = readEventViews(eventId);

  if (isDeepStrictEqual(stored, views)) {
    cleanupEventViews(eventId);
    cleanupTemporaryGroup(groupId);
    continue;
  }

  failures += 1;
  console.error(
    [
      `error: the stored page views of event ${eventId} (group ${groupId}, kept) do not match`,
      `  expected: ${JSON.stringify(views)}`,
      `  stored:   ${JSON.stringify(stored)}`,
    ].join("\n"),
  );
}

console.log(`Checked the stored page views of ${probes.length} event(s): ${failures} mismatch(es)`);

// A run longer than the periodic interval may have stored the views before the server stopped.
const startedAt = Date.parse(readFileSync(join(RUN_DIR, "run-started-at"), "utf8").trim());
if (Date.now() - startedAt >= FLUSH_FREQUENCY_MS) {
  reportUnproven(
    "the run outlasted the tracker's periodic write, so this check does not prove the write on shutdown",
  );
}

if (failures > 0) {
  process.exitCode = 1;
}

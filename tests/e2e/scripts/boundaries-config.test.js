import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// The boundary suite runs the server with config/server-boundaries.yml, a copy of
// config/server.yml with a rate limit block appended. Nothing else may differ, or the suite
// would test a server configured unlike the one of the default suite without anyone noticing.

/**
 * Reads a server configuration of the suite without its leading comment.
 * @param {string} name - File name in tests/e2e/config.
 * @returns {string} Configuration text, from its first key on.
 */
const readConfig = (name) =>
  readFileSync(fileURLToPath(new URL(`../config/${name}`, import.meta.url)), "utf8").replace(
    /^(?:#.*\n)+/u,
    "",
  );

test("server-boundaries.yml is server.yml plus a rate limit block", () => {
  const base = readConfig("server.yml");
  const boundaries = readConfig("server-boundaries.yml");

  assert.ok(
    boundaries.startsWith(base),
    "config/server-boundaries.yml must repeat config/server.yml before its rate limit block",
  );

  // The block ends the `server` section: its key comes first, comments aside, and every line
  // after it sits inside the block
  const [key, ...block] = boundaries
    .slice(base.length)
    .split("\n")
    .filter((line) => line !== "" && !line.trimStart().startsWith("#"));
  assert.equal(key, "  rate_limit:");
  assert.deepEqual(
    block.filter((line) => !/^ {4,}\S/u.test(line)),
    [],
    "config/server-boundaries.yml may only add the server.rate_limit block",
  );
});

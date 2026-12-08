import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { fingerprintSources, TEMPLATE_SOURCES } from "./template-fingerprint.js";

const SCRIPT_PATH = fileURLToPath(new URL("./template-fingerprint.js", import.meta.url));
// The script's own source list, so the cases below also hold for the real template database.
const SOURCES = TEMPLATE_SOURCES;
const TEMP_DIRS = [];

/**
 * Creates a repository fixture with migrations, a tern configuration and a seed.
 * @param {Record<string, string>} [files] - Files replacing or extending the defaults.
 * @returns {string} Absolute path of the fixture.
 */
const createRepo = (files = {}) => {
  const root = mkdtempSync(join(tmpdir(), "ocg-template-fingerprint-"));
  const all = {
    "database/migrations/functions/events/add_event.sql": "create function add_event() ...",
    "database/migrations/migrate.sh": "tern migrate",
    "database/migrations/schema/0001_initial.sql": "create table event ();",
    "database/tests/data/e2e.sql": "insert into event ...",
    "tests/e2e/config/tern.conf": "[database]",
    ...files,
  };

  TEMP_DIRS.push(root);
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  return root;
};

after(() => {
  // Remove the repository fixtures
  for (const root of TEMP_DIRS) {
    rmSync(root, { force: true, recursive: true });
  }
});

describe("fingerprintSources", () => {
  test("gives the same fingerprint for the same files, whatever the source order", () => {
    const fingerprint = fingerprintSources(createRepo(), SOURCES);

    assert.match(fingerprint, /^[0-9a-f]{64}$/u);
    assert.equal(fingerprintSources(createRepo(), SOURCES), fingerprint);
    assert.equal(fingerprintSources(createRepo(), SOURCES.toReversed()), fingerprint);
  });

  test("changes when a migration or the tern configuration is edited", () => {
    const fingerprint = fingerprintSources(createRepo(), SOURCES);

    for (const path of [
      "database/migrations/functions/events/add_event.sql",
      "database/migrations/migrate.sh",
      "database/migrations/schema/0001_initial.sql",
      "tests/e2e/config/tern.conf",
    ]) {
      assert.notEqual(fingerprintSources(createRepo({ [path]: "edited" }), SOURCES), fingerprint, path);
    }
  });

  test("changes when a migration is added, removed or renamed", () => {
    const fingerprint = fingerprintSources(createRepo(), SOURCES);
    const added = createRepo({ "database/migrations/schema/0002_next.sql": "" });
    const removed = createRepo();
    const renamed = createRepo();

    rmSync(join(removed, "database/migrations/schema/0001_initial.sql"));
    renameSync(
      join(renamed, "database/migrations/schema/0001_initial.sql"),
      join(renamed, "database/migrations/schema/0001_first.sql"),
    );

    assert.notEqual(fingerprintSources(added, SOURCES), fingerprint);
    assert.notEqual(fingerprintSources(removed, SOURCES), fingerprint);
    assert.notEqual(fingerprintSources(renamed, SOURCES), fingerprint);
  });

  test("does not confuse content moved between neighbouring files", () => {
    const first = createRepo({
      "database/migrations/schema/0001_initial.sql": "ab",
      "database/migrations/schema/0002_next.sql": "c",
    });
    const second = createRepo({
      "database/migrations/schema/0001_initial.sql": "a",
      "database/migrations/schema/0002_next.sql": "bc",
    });

    assert.notEqual(fingerprintSources(first, SOURCES), fingerprintSources(second, SOURCES));
  });

  test("ignores the seed, which every stack database loads itself", () => {
    const fingerprint = fingerprintSources(createRepo(), SOURCES);
    const reseeded = createRepo({ "database/tests/data/e2e.sql": "insert into event ... -- edited" });

    assert.equal(fingerprintSources(reseeded, SOURCES), fingerprint);
  });
});

describe("command line", () => {
  test("prints one fingerprint for the repository sources", () => {
    const result = spawnSync(process.execPath, [SCRIPT_PATH], { encoding: "utf8" });

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^[0-9a-f]{64}\n$/u);
  });
});

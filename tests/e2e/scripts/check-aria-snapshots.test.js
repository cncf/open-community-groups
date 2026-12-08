import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  findProblems,
  formatSummary,
  listSnapshotFiles,
  parseAllowlist,
  readDirective,
  readSeedIds,
} from "./check-aria-snapshots.js";

const ALLOWLIST_PATH = fileURLToPath(new URL("../aria-snapshot-allowlist.json", import.meta.url));
// Snapshot texts by mode: deep-equal, equal and partial (contain mode).
const DEEP_EQUAL = '- /children: deep-equal\n- heading "Groups" [level=2]\n';
const E2E_DIR = fileURLToPath(new URL("..", import.meta.url));
const EQUAL = '- /children: equal\n- link "Explore":\n  - /url: /explore\n';
const FIXTURES_DIR = mkdtempSync(join(tmpdir(), "ocg-check-aria-snapshots-"));
const PARTIAL = '- complementary:\n  - heading "Documentation" [level=1]\n';
const SCRIPT_PATH = fileURLToPath(new URL("./check-aria-snapshots.js", import.meta.url));
const SEEDED_ID = "dadadada-dada-dada-dada-dadadadada06";
// Seed fixture: an entry file including a part, as e2e.sql does.
const SEED_FILES = {
  "e2e.sql": "begin;\n\\ir e2e/40_users_badges.sql\ncommit;\n",
  "e2e/40_users_badges.sql": `insert into user_badge (user_badge_id) values ('${SEEDED_ID.toUpperCase()}');\n`,
};
const SEED_PATH = join(FIXTURES_DIR, "seed/e2e.sql");
const UNSEEDED_ID = "0b7c4a52-6f1e-4c39-9d2a-7a1e5b3c9f10";

for (const [path, text] of Object.entries(SEED_FILES)) {
  mkdirSync(dirname(join(FIXTURES_DIR, "seed", path)), { recursive: true });
  writeFileSync(join(FIXTURES_DIR, "seed", path), text);
}

after(() => {
  // Remove the fixtures
  rmSync(FIXTURES_DIR, { force: true, recursive: true });
});

/**
 * Writes files under a fixture folder.
 * @param {string} name - Fixture folder name.
 * @param {Record<string, string>} files - File texts by path relative to the folder.
 * @returns {string} Absolute fixture folder path.
 */
const writeFixture = (name, files) => {
  const root = join(FIXTURES_DIR, name);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
};

/**
 * Checks snapshots against an allowlist with the fixture seed.
 * @param {Record<string, string>} snapshots - Snapshot texts by path relative to the e2e folder.
 * @param {{file: unknown, reason?: unknown}[]} [entries] - Allowlist entries.
 * @returns {object} Result of findProblems, with the problem messages only.
 */
const check = (snapshots, entries = []) => {
  const { counts, problems } = findProblems({
    allowlist: entries.map((entry, index) => ({ line: index + 2, ...entry })),
    seedIds: readSeedIds(SEED_PATH),
    snapshots: new Map(Object.entries(snapshots)),
  });
  return { counts, messages: problems.map(({ line, message }) => `${line}: ${message}`) };
};

/**
 * Runs the command line on a snapshot fixture.
 * @param {string} name - Fixture folder name.
 * @param {Record<string, string>} snapshots - Snapshot texts by path relative to the folder.
 * @param {{file: string, reason: string}[]} entries - Allowlist entries.
 * @param {string[]} [args] - Extra arguments.
 * @returns {import("node:child_process").SpawnSyncReturns<string>} Command result.
 */
const runOnFixture = (name, snapshots, entries, args = []) => {
  const root = writeFixture(name, { ...snapshots, "allowlist.json": JSON.stringify(entries, null, 2) });
  return spawnSync(
    process.execPath,
    [SCRIPT_PATH, "--root", root, "--allowlist", join(root, "allowlist.json"), "--seed", SEED_PATH, ...args],
    { encoding: "utf8" },
  );
};

describe("readDirective", () => {
  test("reads the deep-equal and equal directives of the first line", () => {
    assert.equal(readDirective(DEEP_EQUAL), "deep-equal");
    assert.equal(readDirective(EQUAL), "equal");
    assert.equal(readDirective("- /children: deep-equal\r\n- list\r\n"), "deep-equal");
  });

  test("finds no directive in a partial file or below the first line", () => {
    assert.equal(readDirective(PARTIAL), undefined);
    assert.equal(readDirective('- heading "Groups"\n- /children: deep-equal\n'), undefined);
    assert.equal(readDirective("- /children: contain\n- list\n"), undefined);
  });
});

describe("findProblems", () => {
  test("accepts deep-equal and equal files and an allowlisted partial, and counts them", () => {
    const result = check({ "a.aria.yml": DEEP_EQUAL, "b.aria.yml": EQUAL, "c.aria.yml": PARTIAL }, [
      { file: "c.aria.yml", reason: "Docsify builds the list from the docs." },
    ]);

    assert.deepEqual(result, {
      counts: { deepEqual: 1, equal: 1, missing: 0, nestedFiles: 0, nestedLines: 0, partial: 1 },
      messages: [],
    });
  });

  test("reports a partial file that is not allowlisted", () => {
    const { counts, messages } = check({ "site/home/aria.spec.js-snapshots/home.aria.yml": PARTIAL });

    assert.equal(counts.missing, 1);
    assert.equal(messages.length, 1);
    assert.match(messages[0], /^1: missing "- \/children: deep-equal" \(or "equal"\) first line; restore/u);
  });

  test("reports a file whose update dropped the directive", () => {
    const updated = DEEP_EQUAL.split("\n").slice(1).join("\n");

    assert.match(check({ "a.aria.yml": updated }).messages[0], /^1: missing "- \/children: deep-equal"/u);
  });

  test("reports a stale entry, whose file starts with a directive again", () => {
    const { counts, messages } = check({ "a.aria.yml": DEEP_EQUAL }, [
      { file: "a.aria.yml", reason: "Was partial." },
    ]);

    assert.equal(counts.deepEqual, 1);
    assert.deepEqual(messages, [
      '2: entry for a.aria.yml is stale: the file starts with "- /children: deep-equal"; remove it',
    ]);
  });

  test("reports entries naming a missing file, a folder or a glob", () => {
    const { messages } = check({ "site/docs/a.aria.yml": DEEP_EQUAL }, [
      { file: "site/docs", reason: "Partial." },
      { file: "site/docs/*.aria.yml", reason: "Partial." },
      { file: "site/docs/missing.aria.yml", reason: "Partial." },
    ]);

    assert.equal(messages.length, 3);
    assert.match(messages[0], /^2: entry for "site\/docs" names no snapshot file/u);
    assert.match(messages[1], /^3: entry for "site\/docs\/\*\.aria\.yml" names no snapshot file/u);
    assert.match(messages[2], /^4: entry for "site\/docs\/missing\.aria\.yml" names no snapshot file/u);
  });

  test("reports a duplicated entry and an entry without a reason", () => {
    const { messages } = check({ "a.aria.yml": PARTIAL, "b.aria.yml": PARTIAL }, [
      { file: "a.aria.yml", reason: "Partial." },
      { file: "a.aria.yml", reason: "Partial again." },
      { file: "b.aria.yml", reason: "  " },
    ]);

    assert.deepEqual(messages, [
      "3: entry for a.aria.yml repeats the entry on line 2",
      "4: entry for b.aria.yml needs a non-empty reason saying why the snapshot is partial",
    ]);
  });

  test("reports an allowlist entry out of order", () => {
    const { messages } = check({ "a.aria.yml": PARTIAL, "b.aria.yml": PARTIAL, "c.aria.yml": PARTIAL }, [
      { file: "b.aria.yml", reason: "Partial." },
      { file: "a.aria.yml", reason: "Partial." },
      { file: "c.aria.yml", reason: "Partial." },
    ]);

    assert.deepEqual(messages, ["3: entry for a.aria.yml is out of order; keep the entries sorted by file"]);
  });

  test("reports a second root-level /children line and counts the nested ones", () => {
    const snapshot = [
      "- /children: deep-equal",
      '- list "Events":',
      "  - /children: contain",
      "  - listitem",
      '- navigation "Pages":',
      "    - /children: equal",
      "- /children: contain",
    ].join("\n");
    const { counts, messages } = check({ "a.aria.yml": snapshot, "b.aria.yml": DEEP_EQUAL });

    assert.equal(counts.deepEqual, 2);
    assert.equal(counts.nestedFiles, 1);
    assert.equal(counts.nestedLines, 2);
    assert.deepEqual(messages, [
      "7: root-level /children line below the first line; Playwright applies the last one, so keep only the " +
        "first-line directive",
    ]);
  });

  test("recognises quoted /children keys and modes and trailing comments", () => {
    const quotedFirst = ['- "/children": "deep-equal" # strict', "- list"].join("\n");
    const quotedExtra = [
      "- /children: deep-equal",
      "- list:",
      "  - '/children': contain",
      '- "/children": contain',
    ].join("\n");
    const { counts, messages } = check({ "a.aria.yml": quotedFirst, "b.aria.yml": quotedExtra });

    assert.equal(readDirective(quotedFirst), "deep-equal");
    assert.equal(counts.deepEqual, 2);
    assert.equal(counts.nestedLines, 1);
    assert.deepEqual(messages, [
      "4: root-level /children line below the first line; Playwright applies the last one, so keep only the " +
        "first-line directive",
    ]);
  });

  test("reports a duplicate located without a file line by its entry number", () => {
    const { problems } = findProblems({
      allowlist: [
        { file: "a.aria.yml", line: "entry 1", reason: "Partial." },
        { file: "a.aria.yml", line: 4, reason: "Partial." },
      ],
      seedIds: new Set(),
      snapshots: new Map([["a.aria.yml", PARTIAL]]),
    });

    assert.deepEqual(problems, [
      { line: 4, message: "entry for a.aria.yml repeats the entry on entry 1", source: "allowlist" },
    ]);
  });

  test("accepts a seeded UUID in any case and reports one that is not seeded", () => {
    const snapshot = [
      "- /children: deep-equal",
      `- link "Badge": /url: /badges/${SEEDED_ID}`,
      `- link "Share": /url: /badges/${SEEDED_ID.toUpperCase()}`,
      `- link "Event": /url: /events/${UNSEEDED_ID}`,
      "- link /Group/: /url: /[0-9a-f-]{36}/",
    ].join("\n");

    assert.deepEqual(check({ "a.aria.yml": snapshot }).messages, [
      `4: literal UUID ${UNSEEDED_ID} is not a seeded ID; match it with a regex`,
    ]);
  });

  test("reports empty-string values in any file, allowlisted or not", () => {
    const pinned = [
      "- /children: deep-equal",
      '- link "Docs":',
      '  - text: ""',
      "  - text: ''",
      '- paragraph: ""',
      '- link "Docs": ""',
      '- textbox "Name": ""',
      '  - /placeholder: ""',
    ].join("\n");
    const partial = ["- complementary:", '    - text: "" # repeats the name'].join("\n");
    const message = (line) =>
      `${line}: empty-string value (: ""), which Playwright matches against anything, even under deep-equal; ` +
      "restore the literal text or value, or a regex for a dynamic one";

    assert.deepEqual(
      check({ "a.aria.yml": pinned, "b.aria.yml": partial }, [{ file: "b.aria.yml", reason: "Partial." }])
        .messages,
      [3, 4, 5, 6, 7, 8, 2].map(message),
    );
  });

  test("reports an empty accessible name, which matches any name", () => {
    const snapshot = ["- /children: deep-equal", '- link "":', "  - /url: /groups", "- button ''"].join("\n");
    const message = (line) =>
      `${line}: empty accessible name (""), which Playwright matches against any name; write the name, or a ` +
      "regex for a dynamic one";

    assert.deepEqual(check({ "a.aria.yml": snapshot }).messages, [2, 4].map(message));
  });

  test("accepts pinned texts, names, regexes and values that are not empty", () => {
    const snapshot = [
      "- /children: deep-equal",
      '- text: "Upcoming events"',
      "- text: /\\d+ members?/",
      "- text: Organized by",
      '- textbox "Name": Ada',
      '- paragraph: "\\"\\""',
      '- link "Docs ""quoted""":',
      '  - /url: ""/docs',
      '  - /placeholder: "Search"',
      "- button /Save|Update/",
    ].join("\n");

    assert.deepEqual(check({ "a.aria.yml": snapshot }).messages, []);
  });
});

describe("formatSummary", () => {
  test("prints the counts and the deep-equal share", () => {
    assert.equal(
      formatSummary({ deepEqual: 2, equal: 1, missing: 0, nestedFiles: 1, nestedLines: 2, partial: 0 }),
      "ARIA snapshots: 3 files, 2 deep-equal, 1 equal, 0 allowlisted partial, 0 without a directive " +
        "(66.7% deep-equal); 2 nested /children lines in 1 files",
    );
    assert.match(
      formatSummary({ deepEqual: 0, equal: 0, missing: 0, nestedFiles: 0, nestedLines: 0, partial: 0 }),
      /\(0% deep-equal\); 0 nested/u,
    );
  });
});

describe("parseAllowlist", () => {
  test("locates each entry by the line of its file value", () => {
    const text = JSON.stringify(
      [
        { file: "a.aria.yml", reason: "One." },
        { file: "b.aria.yml", reason: "Two." },
      ],
      null,
      2,
    );

    assert.deepEqual(parseAllowlist(text), [
      { file: "a.aria.yml", line: 3, reason: "One." },
      { file: "b.aria.yml", line: 7, reason: "Two." },
    ]);
  });

  test("locates entries that share a line or repeat a file, and numbers those without a file", () => {
    const text = [
      '[{ "file": "a.aria.yml", "reason": "One." }, { "reason": "No file." },',
      '  { "reason": "Two.", "file": "a.aria.yml" }]',
    ].join("\n");

    assert.deepEqual(parseAllowlist(text), [
      { file: "a.aria.yml", line: 1, reason: "One." },
      { file: undefined, line: "entry 2", reason: "No file." },
      { file: "a.aria.yml", line: 2, reason: "Two." },
    ]);
  });

  test("rejects entries that are not objects", () => {
    assert.throws(
      () => parseAllowlist('[{ "file": "a.aria.yml", "reason": "One." }, "b.aria.yml"]'),
      /entry 2 is not/u,
    );
    assert.throws(() => parseAllowlist("[null]"), /entry 1 is not/u);
    assert.throws(() => parseAllowlist('[["a.aria.yml"]]'), /entry 1 is not/u);
  });

  test("accepts an empty allowlist", () => {
    assert.deepEqual(parseAllowlist("[]\n"), []);
  });

  test("rejects an allowlist that is not an array", () => {
    assert.throws(() => parseAllowlist('{ "file": "a.aria.yml" }'), /must be a JSON array/u);
  });
});

describe("readSeedIds", () => {
  test("reads the UUIDs of the entry file and the files it includes, in lowercase", () => {
    assert.deepEqual(readSeedIds(SEED_PATH), new Set([SEEDED_ID]));
  });

  test("rejects a \\i include, which psql resolves from its working directory", () => {
    const seed = join(
      writeFixture("seed-i", { "e2e.sql": "\\i e2e/parts.sql\n", "e2e/parts.sql": "" }),
      "e2e.sql",
    );

    assert.throws(
      () => readSeedIds(seed),
      /\\i e2e\/parts\.sql resolves from the psql working directory; use \\ir/u,
    );
  });
});

describe("listSnapshotFiles", () => {
  test("lists snapshot files outside hidden, dependency and generated folders", () => {
    const root = writeFixture("listing", {
      ".cache/a.aria.yml": "",
      "node_modules/pkg/b.aria.yml": "",
      "site/home/aria.spec.js": "",
      "site/home/aria.spec.js-snapshots/home.aria.yml": "",
      "test-results-check/c.aria.yml": "",
    });

    assert.deepEqual(listSnapshotFiles(root), ["site/home/aria.spec.js-snapshots/home.aria.yml"]);
  });
});

describe("committed allowlist", () => {
  test("loads, possibly empty, sorted by file, naming existing snapshot files with a reason", () => {
    const entries = parseAllowlist(readFileSync(ALLOWLIST_PATH, "utf8"));
    const files = entries.map(({ file }) => file);

    assert.deepEqual(files, files.toSorted());
    for (const { file, reason } of entries) {
      assert.ok(file.endsWith(".aria.yml") && existsSync(join(E2E_DIR, file)), `${file} not found`);
      assert.ok(reason.trim() !== "", `${file} has no reason`);
    }
  });
});

describe("command line", () => {
  test("passes on clean snapshots and prints the summary", () => {
    const result = runOnFixture("clean", { "site/a.aria.yml": DEEP_EQUAL, "site/b.aria.yml": PARTIAL }, [
      { file: "site/b.aria.yml", reason: "Docsify content." },
    ]);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.match(
      result.stdout,
      /2 files, 1 deep-equal, 0 equal, 1 allowlisted partial, 0 without a directive \(50% deep-equal\); 0 nested/u,
    );
  });

  test("fails in strict mode with one line per problem", () => {
    const result = runOnFixture("strict", { "site/a.aria.yml": PARTIAL }, []);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /^\S*site\/a\.aria\.yml:1: missing "- \/children: deep-equal"/mu);
    assert.doesNotMatch(result.stderr, /need attention/u);
  });

  test("reports under a banner listing the files and passes in advisory mode", () => {
    const result = runOnFixture("advisory", { "site/a.aria.yml": PARTIAL }, [], ["--advisory"]);

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stderr,
      /^ARIA snapshots need attention after the update: restore the `- \/children: \.\.\.`/u,
    );
    assert.match(result.stderr, /^ {2}\S*site\/a\.aria\.yml$/mu);
    assert.match(result.stderr, /site\/a\.aria\.yml:1: missing/u);
  });

  test("fails on an empty-string value in strict mode and lists it in advisory mode", () => {
    const snapshots = { "site/a.aria.yml": `${DEEP_EQUAL}- text: ""\n` };
    const strict = runOnFixture("empty-text-strict", snapshots, []);
    const advisory = runOnFixture("empty-text-advisory", snapshots, [], ["--advisory"]);

    assert.equal(strict.status, 1);
    assert.match(strict.stderr, /^\S*site\/a\.aria\.yml:3: empty-string value/mu);
    assert.equal(advisory.status, 0, advisory.stderr);
    assert.match(advisory.stderr, /^ {2}\S*site\/a\.aria\.yml$/mu);
    assert.match(advisory.stderr, /site\/a\.aria\.yml:3: empty-string value/u);
  });
});

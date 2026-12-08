import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { estimateTestCount, selectSpecs, splitIntoChunks } from "./changed-specs.js";
import { listModules } from "./suite-modules.js";

// Suite fixture: specs importing spec-local helpers, shared modules and root modules.
const E2E_FILES = {
  "boundaries/helpers.js": 'import "../data-graphs/users.js";',
  "boundaries/redirector.spec.js": 'import "./helpers.js";\nimport "../site/common/public-pages.js";',
  "dashboard/group/events/aria.spec.js": 'import "./helpers.js";',
  "dashboard/group/events/aria.spec.js-snapshots/form.aria.yml": "- form",
  "dashboard/group/events/events.spec.js": 'import { open } from "./helpers.js";',
  "dashboard/group/events/helpers.js":
    'import "../../form-helpers.js";\nimport "../../../data-graphs/events.js";',
  "dashboard/form-helpers.js": 'import "../utils.js";',
  "dashboard/group/members/members.spec.js":
    'import "../../form-helpers.js";\nimport "../../../fixtures.js";',
  "data-graphs/events.js": 'import "./users.js";\nimport "../database.js";',
  "data-graphs/sessions.js": 'import "./events.js";',
  "data-graphs/users.js": 'import "../database.js";',
  "database.js": "",
  "fixtures.js": 'import "./data-graphs/users.js";\nimport "./utils.js";',
  "node_modules/pkg/index.spec.js": 'import "../../site/common/public-pages.js";',
  "site/common/aria.spec.js": 'import { PUBLIC_PAGES } from "./public-pages.js";',
  "site/common/helpers.js": 'import { PUBLIC_PAGES } from "./public-pages.js";',
  "site/common/public-pages.js": 'import "../../utils.js";',
  "site/home/home.spec.js": 'import "../common/helpers.js";\nimport "../../fixtures.js";',
  "utils.js": "",
  // Imports a helper that no longer exists
  "workflows/auth/auth.spec.js":
    'import "./helpers.js";\nconst users = await import("../../data-graphs/users.js");',
};
const REPO_DIR = mkdtempSync(join(tmpdir(), "ocg-changed-specs-"));
const E2E_DIR = join(REPO_DIR, "tests/e2e");
const SCRIPT_PATH = fileURLToPath(new URL("./changed-specs.js", import.meta.url));
const SUITE_DIR = fileURLToPath(new URL("..", import.meta.url));

for (const [path, text] of Object.entries(E2E_FILES)) {
  mkdirSync(dirname(join(E2E_DIR, path)), { recursive: true });
  writeFileSync(join(E2E_DIR, path), text);
}

/**
 * Selects the specs of changed suite fixture paths.
 * @param {string[]} paths - Changed paths relative to the e2e folder.
 * @param {number} [fanOutCap] - Most specs a changed shared module may select.
 * @returns {{skipped: {module: string, specCount: number}[], specs: string[]}} Selection.
 */
const select = (paths, fanOutCap = 20) =>
  selectSpecs(
    paths.map((path) => `tests/e2e/${path}`),
    { e2eDir: E2E_DIR, fanOutCap, repoDir: REPO_DIR },
  );

after(() => {
  // Remove the suite fixture
  rmSync(REPO_DIR, { force: true, recursive: true });
});

describe("selectSpecs", () => {
  test("keeps changed specs that exist and drops removed ones", () => {
    assert.deepEqual(select(["site/home/home.spec.js", "site/home/removed.spec.js"]), {
      skipped: [],
      specs: ["site/home/home.spec.js"],
    });
  });

  test("selects the spec that owns a changed ARIA snapshot", () => {
    assert.deepEqual(select(["dashboard/group/events/aria.spec.js-snapshots/form.aria.yml"]).specs, [
      "dashboard/group/events/aria.spec.js",
    ]);
  });

  test("expands a spec-local helper through the helpers importing it", () => {
    assert.deepEqual(select(["dashboard/form-helpers.js"]).specs, [
      "dashboard/group/events/aria.spec.js",
      "dashboard/group/events/events.spec.js",
      "dashboard/group/members/members.spec.js",
    ]);
  });

  test("expands a removed helper through the importers still pointing at it", () => {
    assert.deepEqual(select(["workflows/auth/helpers.js"]).specs, ["workflows/auth/auth.spec.js"]);
  });

  test("expands public-pages.js to its direct and transitive importers", () => {
    assert.deepEqual(select(["site/common/public-pages.js"]), {
      skipped: [],
      specs: ["site/common/aria.spec.js", "site/home/home.spec.js"],
    });
  });

  test("expands a data graph through data graphs and helpers, static and dynamic imports", () => {
    assert.deepEqual(select(["data-graphs/users.js"]).specs, [
      "dashboard/group/events/aria.spec.js",
      "dashboard/group/events/events.spec.js",
      "workflows/auth/auth.spec.js",
    ]);
    assert.deepEqual(select(["data-graphs/sessions.js"]).specs, []);
  });

  test("never expands or traverses root modules", () => {
    // fixtures.js imports users.js and is imported by members.spec.js and home.spec.js
    assert.deepEqual(select(["fixtures.js", "utils.js", "database.js"]).specs, []);
    assert.ok(!select(["data-graphs/users.js"]).specs.includes("dashboard/group/members/members.spec.js"));
  });

  test("skips a shared module over the fan-out cap and reports it", () => {
    assert.deepEqual(select(["data-graphs/users.js", "data-graphs/events.js"], 2), {
      skipped: [{ module: "data-graphs/users.js", specCount: 3 }],
      specs: ["dashboard/group/events/aria.spec.js", "dashboard/group/events/events.spec.js"],
    });
  });

  test("never caps changed specs, snapshot owners or spec-local helpers", () => {
    const changed = [
      "dashboard/form-helpers.js",
      "dashboard/group/events/aria.spec.js-snapshots/form.aria.yml",
      "data-graphs/users.js",
      "site/home/home.spec.js",
      "workflows/auth/auth.spec.js",
    ];

    assert.deepEqual(select(changed, 0), {
      skipped: [{ module: "data-graphs/users.js", specCount: 3 }],
      specs: [
        "dashboard/group/events/aria.spec.js",
        "dashboard/group/events/events.spec.js",
        "dashboard/group/members/members.spec.js",
        "site/home/home.spec.js",
        "workflows/auth/auth.spec.js",
      ],
    });
  });

  test("leaves the boundary suite out, changed or importing a changed module", () => {
    assert.deepEqual(select(["boundaries/redirector.spec.js", "boundaries/helpers.js"]), {
      skipped: [],
      specs: [],
    });
    assert.deepEqual(select(["site/common/public-pages.js"]).specs, [
      "site/common/aria.spec.js",
      "site/home/home.spec.js",
    ]);
    // The boundary spec importing the data graph does not count towards the cap either
    assert.deepEqual(select(["data-graphs/users.js"], 3), {
      skipped: [],
      specs: [
        "dashboard/group/events/aria.spec.js",
        "dashboard/group/events/events.spec.js",
        "workflows/auth/auth.spec.js",
      ],
    });
  });

  test("ignores paths outside the suite and files that are not modules", () => {
    const selection = selectSpecs(
      ["ocg-server/src/router.rs", "tests/e2e/README.md", "tests/unit/a.spec.js"],
      {
        e2eDir: E2E_DIR,
        repoDir: REPO_DIR,
      },
    );

    assert.deepEqual(selection, { skipped: [], specs: [] });
  });
});

describe("estimateTestCount", () => {
  test("counts tests once and both-width tests twice", () => {
    const source = [
      'test.describe("page", () => {',
      '  test("loads", async ({ page }) => {});',
      '  test.only("saves", async ({ page }) => {});',
      '  testAtBothWidths("matches the snapshot", async ({ page }) => {});',
      "});",
    ].join("\n");

    assert.equal(estimateTestCount(source), 4);
  });

  test("multiplies the tests inside a loop by the rows of its table", () => {
    const source = [
      "const CASES = [",
      "  // Organizer rows",
      '  { name: "a", widths: [1, 2] },',
      "  {",
      '    name: "b",',
      "  },",
      '  { name: "c" },',
      "];",
      'const ROLES = { admin: "a", viewer: "b" };',
      "",
      "for (const { name } of CASES) {",
      "  test(`opens ${name}`, async () => {",
      "    for (const width of [1, 2, 3, 4, 5]) {",
      "      await check(width);",
      "    }",
      "  });",
      "  for (const [role] of Object.entries(ROLES)) {",
      "    test(`${role} opens ${name}`, async () => {});",
      "  }",
      "}",
      "for (const width of [320, 360, 402]) {",
      '  testAtBothWidths("fits", async () => {});',
      "}",
      'test("after the loops", async () => {});',
    ].join("\n");

    // 3 + 3 * 2 + 3 * 2 + 1
    assert.equal(estimateTestCount(source), 16);
  });

  test("adds the rows of spread tables and reads tables named with a dollar sign", () => {
    const source = [
      'const LIGHT = ["a", "b", "c"];',
      "const $DARK = [",
      '  "d",',
      '  "e",',
      "];",
      "for (const tab of [...LIGHT, ...$DARK, extra, ...IMPORTED]) {",
      '  test("scans", async () => {});',
      "}",
      "for (const tab of $DARK) {",
      '  test("opens", async () => {});',
      "}",
    ].join("\n");

    // (3 + 2 + 1 + 4) + 2
    assert.equal(estimateTestCount(source), 12);
  });

  test("assumes a default size for imported and computed tables", () => {
    const source = [
      'import { PUBLIC_PAGES } from "./public-pages.js";',
      "for (const publicPage of PUBLIC_PAGES) {",
      '  test("loads", async () => {});',
      "}",
      "for (const publicPage of PUBLIC_PAGES.filter(({ name }) => MOBILE.has(name))) {",
      '  test("scans", async () => {});',
      "}",
    ].join("\n");

    assert.equal(estimateTestCount(source), 8);
  });

  test("returns at least one test for a spec it cannot read", () => {
    assert.equal(estimateTestCount("defineTests(test);"), 1);
    assert.equal(estimateTestCount(""), 1);
  });
});

describe("splitIntoChunks", () => {
  test("balances chunks by weight, heaviest spec first", () => {
    const specs = [
      { spec: "a.spec.js", weight: 1 },
      { spec: "b.spec.js", weight: 9 },
      { spec: "c.spec.js", weight: 4 },
      { spec: "d.spec.js", weight: 4 },
      { spec: "e.spec.js", weight: 2 },
    ];

    assert.deepEqual(splitIntoChunks(specs, 2), [
      ["a.spec.js", "b.spec.js"],
      ["c.spec.js", "d.spec.js", "e.spec.js"],
    ]);
  });

  test("never creates more chunks than specs or empty chunks", () => {
    const specs = [
      { spec: "b.spec.js", weight: 1 },
      { spec: "a.spec.js", weight: 1 },
    ];

    assert.deepEqual(splitIntoChunks(specs, 8), [["a.spec.js"], ["b.spec.js"]]);
    assert.deepEqual(splitIntoChunks([], 8), []);
  });
});

describe("command line", () => {
  test("prints the chunk matrix and the spec count for the suite", () => {
    // Change two specs of the suite, whichever they are outside the boundary suite, and a root
    // module that never expands
    const suiteSpecs = listModules(SUITE_DIR)
      .map((path) => relative(SUITE_DIR, path).split(sep).join("/"))
      .filter((path) => path.endsWith(".spec.js") && !path.startsWith("boundaries/"))
      .sort()
      .slice(0, 2);
    const changed = JSON.stringify([
      ...suiteSpecs.map((spec) => `tests/e2e/${spec}`),
      "tests/e2e/fixtures.js",
    ]);
    const result = spawnSync(process.execPath, [SCRIPT_PATH, "--max-chunks", "1", changed], {
      encoding: "utf8",
    });

    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      result.stdout,
      `repeat_matrix=${JSON.stringify([{ chunk: 1, specs: suiteSpecs.join(" ") }])}\nrepeat_count=2\n`,
    );
  });

  test("prints an empty matrix when no spec is selected", () => {
    const result = spawnSync(process.execPath, [SCRIPT_PATH, '["justfile"]'], { encoding: "utf8" });

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "repeat_matrix=[]\nrepeat_count=0\n");
  });

  test("fails on arguments that are not a JSON array of paths", () => {
    for (const args of [[], ['{"a":1}'], ["--max-chunks", "0", "[]"]]) {
      const result = spawnSync(process.execPath, [SCRIPT_PATH, ...args], { encoding: "utf8" });

      assert.equal(result.status, 1, args.join(" "));
      assert.match(result.stderr, /^error: /u);
    }
  });
});

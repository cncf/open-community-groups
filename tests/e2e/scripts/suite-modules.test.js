import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { after, describe, test } from "node:test";

import { listFiles, listModules } from "./suite-modules.js";

// Suite fixture: modules, snapshots and docs next to hidden, dependency and generated folders.
const SUITE_FILES = [
  ".cache/hidden.js",
  "blob-report/report.js",
  "coverage-reports/js-coverage/index.js",
  "dashboard/group/events/events.spec.js",
  "dashboard/group/events/events.spec.js-snapshots/form.aria.yml",
  "fixtures.js",
  "merged-report/html/trace/index.js",
  "node_modules/pkg/fixture.aria.yml",
  "node_modules/pkg/index.js",
  "playwright-report-check/trace/sw.js",
  "playwright-report/trace/sw.js",
  "README.md",
  "runs/functional-1/blob/report.js",
  "scripts/changed-specs.js",
  "site/home/home.spec.js",
  "test-results-check/artifacts/page.js",
  "test-results/artifacts/home.aria.yml",
  "test-results/artifacts/page.js",
];
const SUITE_DIR = mkdtempSync(join(tmpdir(), "ocg-suite-modules-"));

for (const path of SUITE_FILES) {
  mkdirSync(dirname(join(SUITE_DIR, path)), { recursive: true });
  writeFileSync(join(SUITE_DIR, path), "");
}

after(() => {
  // Remove the suite fixture
  rmSync(SUITE_DIR, { force: true, recursive: true });
});

/**
 * Lists the files of the suite fixture with a suffix.
 * @param {string} suffix - File name suffix.
 * @returns {string[]} Sorted paths relative to the fixture, with `/` separators.
 */
const listFixtureFiles = (suffix) =>
  listFiles(SUITE_DIR, suffix)
    .map((path) => relative(SUITE_DIR, path).split(sep).join("/"))
    .sort();

describe("listFiles", () => {
  test("lists the files with a suffix outside hidden, dependency and generated folders", () => {
    assert.deepEqual(listFixtureFiles(".aria.yml"), [
      "dashboard/group/events/events.spec.js-snapshots/form.aria.yml",
    ]);
    assert.deepEqual(listFixtureFiles(".md"), ["README.md"]);
  });
});

describe("listModules", () => {
  test("lists the JavaScript modules outside hidden, dependency and generated folders", () => {
    const modules = listModules(SUITE_DIR).map((path) => relative(SUITE_DIR, path).split(sep).join("/"));

    assert.deepEqual(modules.sort(), [
      "dashboard/group/events/events.spec.js",
      "fixtures.js",
      "scripts/changed-specs.js",
      "site/home/home.spec.js",
    ]);
  });
});

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { after, describe, test } from "node:test";

import { listModules } from "./suite-modules.js";

// Suite fixture: modules next to hidden, dependency and generated folders.
const SUITE_FILES = [
  ".cache/hidden.js",
  "blob-report/report.js",
  "coverage-reports/js-coverage/index.js",
  "dashboard/group/events/events.spec.js",
  "dashboard/group/events/events.spec.js-snapshots/form.aria.yml",
  "fixtures.js",
  "merged-report/html/trace/index.js",
  "node_modules/pkg/index.js",
  "playwright-report-check/trace/sw.js",
  "playwright-report/trace/sw.js",
  "README.md",
  "runs/functional-1/blob/report.js",
  "scripts/changed-specs.js",
  "site/home/home.spec.js",
  "test-results-check/artifacts/page.js",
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

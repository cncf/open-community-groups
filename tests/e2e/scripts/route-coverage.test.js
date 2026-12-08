import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildReport } from "./route-coverage.js";
import { listModules } from "./suite-modules.js";

const SCRIPT_PATH = fileURLToPath(new URL("./route-coverage.js", import.meta.url));
const SUITE_DIR = fileURLToPath(new URL("..", import.meta.url));
const TEMP_DIR = mkdtempSync(join(tmpdir(), "ocg-route-coverage-"));
// A reference that resolves whatever the suite holds: its first spec.
const VALID_COVERED_BY = `e2e:${listModules(SUITE_DIR)
  .map((path) => relative(SUITE_DIR, path).split(sep).join("/"))
  .filter((path) => path.endsWith(".spec.js"))
  .sort()
  .at(0)}`;

/**
 * Builds an allowlist entry.
 * @param {string} method - HTTP method.
 * @param {string} path - Route template.
 * @param {string} [reason] - Allowlist reason.
 * @returns {{coveredBy: string, method: string, note: string, path: string, reason: string}} Entry.
 */
const entry = (method, path, reason = "rust-only") => ({
  coveredBy: VALID_COVERED_BY,
  method,
  note: "note",
  path,
  reason,
});

/**
 * Builds a hit route.
 * @param {string} method - HTTP method.
 * @param {string} path - Route template.
 * @param {Record<string, number>} buckets - Hit counts keyed by bucket name.
 * @returns {{buckets: Record<string, number>, method: string, path: string}} Hit route.
 */
const hit = (method, path, buckets) => ({ buckets, method, path });

/**
 * Runs the check on a manifest of three routes, two of them allowlisted, with the given hit
 * routes.
 * @param {{buckets: Record<string, number>, method: string, path: string}[]} routes - Hit routes.
 * @param {string[]} [args] - Extra command-line arguments.
 * @param {object[]} [allowlist] - Allowlist entries replacing the default ones.
 * @returns {{status: number, stderr: string, stdout: string}} Process result.
 */
const runCheck = (routes, args = [], allowlist = CLI_ALLOWLIST) => {
  const paths = {
    allowlist: join(TEMP_DIR, "allowlist.json"),
    manifest: join(TEMP_DIR, "manifest.json"),
    "route-hits": join(TEMP_DIR, "route-hits.json"),
  };
  writeFileSync(paths.allowlist, JSON.stringify(allowlist));
  writeFileSync(paths.manifest, JSON.stringify(CLI_MANIFEST));
  writeFileSync(paths["route-hits"], JSON.stringify({ routes }));
  const options = Object.entries(paths).flatMap(([name, path]) => [`--${name}`, path]);

  return spawnSync(process.execPath, [SCRIPT_PATH, ...options, "--summary", ...args], { encoding: "utf8" });
};

// Command-line fixtures: one covered route, one provider route and one webhook that answers 5xx
// by design. Declared after the builders they use.
const CLI_ALLOWLIST = [
  entry("GET", "/provider", "provider-only"),
  entry("POST", "/webhooks", "non-2xx-by-design"),
];
const CLI_COMPLETE_HITS = [hit("GET", "/", { "2xx": 4 }), hit("POST", "/webhooks", { "2xx": 2, "5xx": 1 })];
const CLI_MANIFEST = [
  { method: "GET", path: "/" },
  { method: "GET", path: "/provider" },
  { method: "POST", path: "/webhooks" },
];
const CLI_STALE_HIT = hit("GET", "/provider", { "2xx": 1 });

after(() => {
  // Remove the route hits fixtures
  rmSync(TEMP_DIR, { force: true, recursive: true });
});

describe("buildReport", () => {
  test("classifies routes as covered, allowlisted or uncovered", () => {
    const manifest = [
      { method: "GET", path: "/" },
      { method: "GET", path: "/log-in" },
      { method: "GET", path: "/provider" },
      { method: "POST", path: "/items" },
      { method: "POST", path: "/missing" },
    ];
    const hits = [
      hit("GET", "/", { "2xx": 3 }),
      hit("GET", "/log-in", { "3xx": 1 }),
      hit("GET", "/provider", { "4xx": 2 }),
      hit("POST", "/items", { "3xx-log-in": 4, "4xx": 1 }),
    ];
    const report = buildReport(manifest, hits, [entry("GET", "/provider", "provider-only")]);

    assert.deepEqual(
      report.covered.map(({ method, path }) => `${method} ${path}`),
      ["GET /", "GET /log-in"],
    );
    assert.deepEqual(report.allowlisted, [
      {
        buckets: { "4xx": 2 },
        coveredBy: VALID_COVERED_BY,
        method: "GET",
        path: "/provider",
        reason: "provider-only",
      },
    ]);
    assert.deepEqual(
      report.uncovered.map(({ method, path }) => `${method} ${path}`),
      ["POST /items", "POST /missing"],
    );
    assert.deepEqual(report.totals, {
      allowlistErrors: 0,
      allowlisted: 1,
      covered: 2,
      routes: 5,
      serverErrors: 0,
      staleEntries: 0,
      uncovered: 2,
      unmanifested: 0,
    });
  });

  test("reports an allowlisted route the run covered as a stale entry", () => {
    const manifest = [{ method: "GET", path: "/stale" }];
    const report = buildReport(manifest, [hit("GET", "/stale", { "2xx": 1 })], [entry("GET", "/stale")]);

    assert.deepEqual(report.staleEntries, [
      "GET /stale: allowlisted (rust-only) but covered in this run; remove the entry",
    ]);
    assert.deepEqual(report.serverErrors, []);
    assert.deepEqual(report.unmanifested, []);
  });

  test("keeps a non-2xx-by-design entry that explains the 5xx responses of a covered route", () => {
    const manifest = [{ method: "POST", path: "/webhooks" }];
    const allowlist = [entry("POST", "/webhooks", "non-2xx-by-design")];
    const explained = buildReport(manifest, [hit("POST", "/webhooks", { "2xx": 5, "5xx": 2 })], allowlist);
    const unexplained = buildReport(manifest, [hit("POST", "/webhooks", { "2xx": 5 })], allowlist);

    assert.deepEqual(explained.staleEntries, []);
    assert.deepEqual(explained.serverErrors, []);
    assert.equal(explained.totals.covered, 1);
    assert.deepEqual(unexplained.staleEntries, [
      "POST /webhooks: allowlisted (non-2xx-by-design) but covered with no 5xx response in this run; " +
        "remove the entry",
    ]);
  });

  test("keeps unexpected 5xx responses and unmanifested hits apart from stale entries", () => {
    const manifest = [
      { method: "GET", path: "/" },
      { method: "GET", path: "/broken" },
    ];
    const hits = [
      hit("GET", "/", { "2xx": 1, "5xx": 2 }),
      hit("GET", "/broken", { "5xx": 1 }),
      hit("GET", "/new", { "2xx": 1 }),
      hit("GET", "fallback", { "4xx": 9 }),
    ];
    const report = buildReport(manifest, hits, [entry("GET", "/broken", "provider-only")]);

    assert.deepEqual(report.staleEntries, []);
    assert.deepEqual(report.serverErrors, [
      "GET /: 2 5xx responses (see the route hits report for request IDs)",
      "GET /broken: 1 5xx responses (see the route hits report for request IDs)",
    ]);
    assert.deepEqual(report.unmanifested, [
      "GET /new: hit but not in the route manifest; run just e2e-route-manifest",
    ]);
  });

  test("reports duplicated, unmanifested and unresolvable entries as allowlist errors", () => {
    const manifest = [{ method: "GET", path: "/provider" }];
    const allowlist = [
      entry("GET", "/provider"),
      entry("GET", "/provider"),
      entry("GET", "/removed"),
      { ...entry("GET", "/provider"), coveredBy: "rust:test_that_does_not_exist" },
    ];
    const report = buildReport(manifest, [], allowlist);

    assert.deepEqual(report.allowlistErrors, [
      "GET /provider: duplicate entry",
      "GET /removed: not in the route manifest",
      "GET /provider: duplicate entry",
      "GET /provider: Rust test test_that_does_not_exist not found",
    ]);
  });
});

describe("command line", () => {
  test("passes a blocking check on a complete run", () => {
    const result = runCheck(CLI_COMPLETE_HITS, ["--blocking"]);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Covered \(.*\): 2\n/u);
    assert.match(result.stdout, /Stale allowlist entries: 0\n/u);
  });

  test("fails a blocking check on a stale allowlist entry", () => {
    const result = runCheck([...CLI_COMPLETE_HITS, CLI_STALE_HIT], ["--blocking"]);

    assert.equal(result.status, 1);
    assert.match(result.stdout, /Stale allowlist entries: 1\n {4}- GET \/provider: /u);
    assert.match(result.stderr, /0 uncovered routes .*, 0 allowlist errors, 1 stale allowlist entries/u);
  });

  test("only reports a stale allowlist entry without --blocking", () => {
    const result = runCheck([...CLI_COMPLETE_HITS, CLI_STALE_HIT]);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Stale allowlist entries: 1\n/u);
  });

  test("does not fail a blocking check on unexpected 5xx responses or unmanifested hits", () => {
    const routes = [
      hit("GET", "/", { "2xx": 4, "5xx": 1 }),
      hit("POST", "/webhooks", { "2xx": 2, "5xx": 1 }),
      hit("GET", "/not-in-the-manifest", { "2xx": 1 }),
    ];
    const result = runCheck(routes, ["--blocking"]);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Warnings \(unexpected 5xx responses\): 1\n {4}- GET \/: /u);
    assert.match(result.stdout, /Warnings \(hit routes missing from the manifest\): 1\n/u);
  });

  test("fails a blocking check on uncovered routes and allowlist errors", () => {
    const uncovered = runCheck([hit("POST", "/webhooks", { "2xx": 2, "5xx": 1 })], ["--blocking"]);
    const unresolved = runCheck(
      CLI_COMPLETE_HITS,
      ["--blocking"],
      [...CLI_ALLOWLIST.slice(1), { ...CLI_ALLOWLIST[0], coveredBy: "rust:test_that_does_not_exist" }],
    );

    assert.equal(uncovered.status, 1);
    assert.match(uncovered.stderr, /1 uncovered routes without an allowlist entry/u);
    assert.equal(unresolved.status, 1);
    assert.match(unresolved.stderr, /0 uncovered routes .*, 1 allowlist errors/u);
  });

  test("rejects an allowlist entry with an unknown reason", () => {
    const result = runCheck(CLI_COMPLETE_HITS, [], [{ ...CLI_ALLOWLIST[0], reason: "because" }]);

    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /^error: .*allowlist\.json must be an array of .* \(got \{.*"because".*\}\)/u,
    );
  });

  test("accepts the committed manifest and allowlist", () => {
    // Without hits every route is uncovered or allowlisted, so only allowlist errors could show
    const routeHits = join(TEMP_DIR, "no-hits.json");
    writeFileSync(routeHits, JSON.stringify({ routes: [] }));
    const result = spawnSync(process.execPath, [SCRIPT_PATH, "--route-hits", routeHits, "--summary"], {
      encoding: "utf8",
    });

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Allowlist errors: 0\n/u);
  });
});

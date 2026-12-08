import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildFunctionReport, parseFunctionCalls } from "./db-coverage.js";

const PGTAP_DIR = "database/tests/functions";
const REPO_DIR = fileURLToPath(new URL("../../..", import.meta.url));
const SCRIPT_PATH = fileURLToPath(new URL("./db-coverage.js", import.meta.url));
const TEMP_DIR = mkdtempSync(join(tmpdir(), "ocg-db-coverage-"));
// A reference that resolves whatever the pgTAP suite holds: its first function test.
const VALID_COVERED_BY = `pgtap:${PGTAP_DIR}/${readdirSync(join(REPO_DIR, PGTAP_DIR), { recursive: true })
  .map((path) => path.split(sep).join("/"))
  .filter((path) => path.endsWith(".sql"))
  .sort()
  .at(0)}`;

/**
 * Builds an allowlist entry.
 * @param {string} name - Function name.
 * @param {object} [fields] - Fields replacing the defaults, such as `intermittent`.
 * @returns {{coveredBy: string, function: string, intermittent?: boolean, reason: string}} Entry.
 */
const entry = (name, fields = {}) => ({
  coveredBy: VALID_COVERED_BY,
  function: name,
  reason: "reason",
  ...fields,
});

/**
 * Runs the check on a merged report of one called function and two allowlisted ones, `steady`
 * and the intermittent `raced`, which the run called or not.
 * @param {string[]} called - Allowlisted functions the run called.
 * @param {string[]} [args] - Extra command-line arguments.
 * @returns {{status: number, stderr: string, stdout: string}} Process result.
 */
const runCheck = (called, args = []) => {
  const allowlistPath = join(TEMP_DIR, "allowlist.json");
  const reportPath = join(TEMP_DIR, "db-coverage.json");
  const all = [
    { calls: 7, function: "called", kind: "plpgsql" },
    ...["raced", "steady"].map((name) => ({
      calls: called.includes(name) ? 1 : 0,
      function: name,
      kind: "plpgsql",
    })),
  ];
  const report = {
    auditActions: { emitted: [] },
    databases: ["fixture_e2e"],
    functions: { all },
    since: null,
  };
  writeFileSync(allowlistPath, JSON.stringify([entry("raced", { intermittent: true }), entry("steady")]));
  writeFileSync(reportPath, JSON.stringify(report));

  return spawnSync(
    process.execPath,
    [SCRIPT_PATH, "--merge", reportPath, "--allowlist", allowlistPath, "--summary", ...args],
    { encoding: "utf8" },
  );
};

after(() => {
  // Remove the report fixtures
  rmSync(TEMP_DIR, { force: true, recursive: true });
});

describe("parseFunctionCalls", () => {
  test("reads the calls and kind of every function", () => {
    const functions = parseFunctionCalls("add_event|plpgsql|12\nget_event|sql|0\ntouch_event|trigger|3");

    assert.deepEqual(
      [...functions],
      [
        ["add_event", { calls: 12, kind: "plpgsql" }],
        ["get_event", { calls: 0, kind: "sql" }],
        ["touch_event", { calls: 3, kind: "trigger" }],
      ],
    );
    assert.equal(parseFunctionCalls("").size, 0);
  });

  test("refuses overloaded functions, which a name cannot tell apart", () => {
    assert.throws(
      () => parseFunctionCalls("add_event|plpgsql|12\nadd_event|plpgsql|0"),
      /several public functions are named add_event.*schema-qualified identity signatures/u,
    );
  });
});

describe("buildFunctionReport", () => {
  test("classifies uncalled functions by kind and allowlist entry", () => {
    const functions = new Map([
      ["called", { calls: 4, kind: "plpgsql" }],
      ["explained", { calls: 0, kind: "plpgsql" }],
      ["inlined", { calls: 0, kind: "sql" }],
      ["unexplained", { calls: 0, kind: "plpgsql" }],
      ["unexplained_trigger", { calls: 0, kind: "trigger" }],
    ]);
    const report = buildFunctionReport(functions, [entry("explained")]);

    assert.equal(report.calledCount, 1);
    assert.deepEqual(report.uncalledAllowlisted, ["explained"]);
    assert.deepEqual(report.uncalledInformational, ["inlined"]);
    assert.deepEqual(report.unexplained, ["unexplained", "unexplained_trigger"]);
    assert.deepEqual(report.allowlistErrors, []);
    assert.deepEqual(report.staleEntries, []);
  });

  test("reports an allowlisted function the run called as a stale entry", () => {
    const functions = new Map([["called", { calls: 4, kind: "trigger" }]]);
    const report = buildFunctionReport(functions, [entry("called")]);

    assert.deepEqual(report.staleEntries, ["called: called 4 times in this run; remove the entry"]);
    assert.deepEqual(report.allowlistErrors, []);
  });

  test("never reports an intermittent entry as stale, called or not", () => {
    const allowlist = [entry("raced", { intermittent: true }), entry("idle", { intermittent: true })];
    const functions = new Map([
      ["idle", { calls: 0, kind: "plpgsql" }],
      ["raced", { calls: 2, kind: "plpgsql" }],
    ]);
    const report = buildFunctionReport(functions, allowlist);

    assert.deepEqual(report.staleEntries, []);
    assert.deepEqual(report.uncalledAllowlisted, ["idle"]);
    assert.deepEqual(report.unexplained, []);
  });

  test("reports duplicated, unknown, sql and unresolvable entries as allowlist errors", () => {
    const allowlist = [
      entry("explained"),
      entry("explained"),
      entry("removed"),
      entry("inlined"),
      entry("unresolved", { coveredBy: "pgtap:database/tests/functions/missing.sql" }),
      entry("wrong_scheme", { coveredBy: "e2e:site/home/home.spec.js" }),
    ];
    const functions = new Map([
      ["explained", { calls: 0, kind: "plpgsql" }],
      ["inlined", { calls: 0, kind: "sql" }],
      ["unresolved", { calls: 0, kind: "plpgsql" }],
      ["wrong_scheme", { calls: 0, kind: "plpgsql" }],
    ]);
    const report = buildFunctionReport(functions, allowlist);

    assert.deepEqual(report.allowlistErrors, [
      "explained: duplicate entry",
      "removed: not a public database function",
      "inlined: sql functions need no entry",
      "unresolved: pgTAP file database/tests/functions/missing.sql not found",
      'wrong_scheme: coveredBy must be pgtap:<path> or rust:<test> (got "e2e:site/home/home.spec.js")',
    ]);
    assert.deepEqual(report.staleEntries, []);
  });
});

describe("command line", () => {
  test("passes a blocking check when no allowlisted function was called", () => {
    const result = runCheck([], ["--blocking"]);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Uncalled plpgsql and trigger functions allowlisted: 2\n/u);
    assert.match(result.stdout, /Stale allowlist entries: 0\n/u);
  });

  test("fails a blocking check on a stale allowlist entry", () => {
    const result = runCheck(["steady"], ["--blocking"]);

    assert.equal(result.status, 1);
    assert.match(result.stdout, /Stale allowlist entries: 1\n {4}- steady: called 1 times/u);
    assert.match(result.stderr, /0 uncalled .*, 0 allowlist errors, 1 stale allowlist entries/u);
  });

  test("only reports a stale allowlist entry without --blocking", () => {
    const result = runCheck(["steady"]);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Stale allowlist entries: 1\n/u);
  });

  test("passes a blocking check when a run called an intermittent function", () => {
    const result = runCheck(["raced"], ["--blocking"]);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Stale allowlist entries: 0\n/u);
  });
});

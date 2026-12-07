import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { findHits } from "./check-locators.js";

// Suite fixtures: a clean suite whose rejected constructs sit where no rule checks them, and the
// same suite with rejected constructs in a spec.
const CLEAN_SUITE_FILES = {
  "data-graphs/events.js":
    "export const reset = () => queryE2eDatabase(`delete from event where event_id = $1`);\n",
  "reporters/diagnostics.js": "await page.waitForTimeout(100);\n",
  "scripts/fixture.test.js": 'page.locator("[title=Close]").click({ force: true });\n',
  "site/home/home.spec.js": 'await page.getByRole("button", { name: "Join" }).click();\n',
  "utils.js": "const response = page.waitForResponse(matcher);\nawait page.waitForTimeout(100);\n",
};
const DIRTY_SUITE_FILES = {
  ...CLEAN_SUITE_FILES,
  "site/home/home.spec.js": [
    'await page.getByRole("button", { name: "Join" }).click({ force: true });',
    "await page.waitForTimeout(100);",
    "",
  ].join("\n"),
};
const SCRIPT_PATH = fileURLToPath(new URL("./check-locators.js", import.meta.url));
const TEMP_DIR = mkdtempSync(join(tmpdir(), "ocg-check-locators-"));

after(() => {
  // Remove the suite fixtures
  rmSync(TEMP_DIR, { force: true, recursive: true });
});

/**
 * Runs the command line on a suite fixture.
 * @param {string} name - Fixture folder name.
 * @param {Record<string, string>} files - Module sources by path relative to the suite.
 * @returns {import("node:child_process").SpawnSyncReturns<string>} Command result.
 */
const runOnSuite = (name, files) => {
  const root = join(TEMP_DIR, name);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return spawnSync(process.execPath, [SCRIPT_PATH, "--root", root], { encoding: "utf8" });
};

describe("findHits locator rules", () => {
  test("reports each rejected locator with its line", () => {
    const source = [
      'page.locator(".md\\\\:hidden");',
      'page.getByRole("button");',
      "page.locator(\"//div[contains(@class, 'card')]\");",
      'page.locator("[title=Close]");',
    ].join("\n");

    assert.deepEqual(findHits(source), [
      { line: 1, name: "escaped Tailwind variant" },
      { line: 3, name: "class-predicate XPath" },
      { line: 4, name: "title attribute" },
    ]);
  });

  test("reports every rule a single line breaks", () => {
    const source = 'page.locator("//a[contains(@class, \'x\')]").locator("[title^=Edit]");';

    assert.deepEqual(findHits(source), [
      { line: 1, name: "class-predicate XPath" },
      { line: 1, name: "title attribute" },
    ]);
  });

  test("accepts locators by role, label, text and hooks", () => {
    const source = [
      'page.getByRole("link", { name: "Title" });',
      'page.getByLabel("Title");',
      'page.locator("[data-title]");',
      'page.locator(".md:hidden");',
    ].join("\n");

    assert.deepEqual(findHits(source), []);
  });

  test("skips a line that carries an allow comment or follows one", () => {
    const source = [
      'page.locator("[title=Close]"); // e2e-locator-allow: third-party widget without a label',
      "// e2e-locator-allow: class state contract of the vendor calendar",
      "page.locator(\"//td[contains(@class, 'fc-day')]\");",
    ].join("\n");

    assert.deepEqual(findHits(source), []);
  });

  test("ignores an allow comment without a reason or two lines above", () => {
    const source = [
      "// e2e-locator-allow: vendor markup",
      "",
      'page.locator("[title=Close]");',
      'page.locator("[title=Open]"); // e2e-locator-allow:',
    ].join("\n");

    assert.deepEqual(findHits(source), [
      { line: 3, name: "title attribute" },
      { line: 4, name: "title attribute" },
    ]);
  });

  test("applies to root modules", () => {
    assert.deepEqual(findHits('page.locator("[title=Close]");', { path: "utils.js" }), [
      { line: 1, name: "title attribute" },
    ]);
  });
});

describe("findHits forced action rule", () => {
  test("reports a force option of a Playwright action, on one or several lines", () => {
    const source = [
      "await toggle.check({ force: true });",
      "await toggle.setChecked(active, {",
      "  force: true,",
      "});",
      "const options = { force: true };",
    ].join("\n");

    assert.deepEqual(findHits(source), [
      { line: 1, name: "forced action" },
      { line: 3, name: "forced action" },
      { line: 5, name: "forced action" },
    ]);
  });

  test("reports the force shorthand in an action's options", () => {
    const source = [
      "const force = true;",
      "await toggle.check({ force });",
      "await toggle.click({ position, force, timeout: 1_000 });",
      "rmSync(folder, { force, recursive: true });",
    ].join("\n");

    assert.deepEqual(findHits(source), [
      { line: 2, name: "forced action" },
      { line: 3, name: "forced action" },
    ]);
  });

  test("accepts Node fs calls and actions without force", () => {
    const source = [
      "rmSync(folder, { force: true, recursive: true });",
      "await rm(join(folder, name), {",
      "  force: true,",
      "});",
      "await toggle.check({ force: false });",
      "await toggle.check();",
    ].join("\n");

    assert.deepEqual(findHits(source), []);
  });

  test("skips a force option under its allow tag", () => {
    const source = [
      "await toggle.check({ force: true }); // e2e-force-allow: the vendor switch covers its input",
      "// e2e-force-allow: the vendor switch covers its input",
      "await toggle.uncheck({ force: true });",
    ].join("\n");

    assert.deepEqual(findHits(source), []);
  });
});

describe("findHits raw response wait rule", () => {
  test("reports waitForResponse on any page, also wrapped onto its own line", () => {
    const source = [
      'const response = page.waitForResponse("**/section/user-menu");',
      "const other = organizerGroupPage",
      "  .waitForResponse((candidate) => candidate.ok());",
      "const spaced = member2Page.waitForResponse (matcher);",
    ].join("\n");

    assert.deepEqual(findHits(source), [
      { line: 1, name: "raw response wait" },
      { line: 3, name: "raw response wait" },
      { line: 4, name: "raw response wait" },
    ]);
  });

  test('reports waitForEvent("response") in any quote style', () => {
    const source = [
      'const response = page.waitForEvent("response");',
      "const other = page.waitForEvent('response', (candidate) => candidate.ok());",
      "const wrapped = page",
      "  .waitForEvent(`response`);",
    ].join("\n");

    assert.deepEqual(findHits(source), [
      { line: 1, name: "raw response wait" },
      { line: 2, name: "raw response wait" },
      { line: 4, name: "raw response wait" },
    ]);
  });

  test("accepts waits for other events", () => {
    const source = [
      'await Promise.all([page.waitForEvent("load"), link.click()]);',
      'const failed = page.waitForEvent("requestfailed", isSectionRequest);',
      'const popup = page.context().waitForEvent("page");',
    ].join("\n");

    assert.deepEqual(findHits(source), []);
  });

  test("accepts the utils.js matchers", () => {
    const source = [
      'await waitForActionResponse(page, { method: "POST", pathname: "/x", status: 200 }, act);',
      'const pending = waitForResponseMatching(page, { method: "GET", pathname: "/x", status: 200 });',
    ].join("\n");

    assert.deepEqual(findHits(source), []);
  });

  test("skips a response wait under its allow tag", () => {
    const source = [
      "// e2e-response-wait-allow: the basemap style is an asset, not an action response",
      "const style = page.waitForResponse(BASEMAP_STYLE_URL);",
    ].join("\n");

    assert.deepEqual(findHits(source), []);
  });
});

describe("findHits fixed wait rule", () => {
  test("reports waitForTimeout", () => {
    assert.deepEqual(findHits("await page.waitForTimeout(100);"), [{ line: 1, name: "fixed wait" }]);
  });

  test("reports a promise sleep", () => {
    const source = [
      "await new Promise((resolve) => setTimeout(resolve, 100));",
      "const sleep = (ms) =>",
      "  new Promise((resolve) => {",
      "    setTimeout(resolve, ms);",
      "  });",
    ].join("\n");

    assert.deepEqual(findHits(source), [
      { line: 1, name: "fixed wait" },
      { line: 4, name: "fixed wait" },
    ]);
  });

  test("reports promise sleeps on window and globalThis, in page.evaluate and from timers/promises", () => {
    const source = [
      "await new Promise((resolve) => window.setTimeout(resolve, 100));",
      "await new Promise((resolve) => globalThis.setTimeout(resolve, 100));",
      "await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 10)));",
      'import { setTimeout as sleep } from "node:timers/promises";',
      "import { setInterval, setTimeout } from 'timers/promises';",
    ].join("\n");

    assert.deepEqual(
      findHits(source),
      [1, 2, 3, 4, 5].map((line) => ({ line, name: "fixed wait" })),
    );
  });

  test("accepts timers that are not waits, addInitScript page code and timeout setters", () => {
    const source = [
      "const timer = setTimeout(() => controller.abort(), 5000);",
      "window.setTimeout(() => dialog.close(), 0);",
      "await page.addInitScript(() => {",
      "  window.ready = new Promise((resolve) => setTimeout(resolve, 0));",
      "});",
      "await page.waitForFunction(() => { setTimeout(() => {}, 0); return true; });",
      'import { setInterval } from "node:timers/promises";',
      'const note = "new Promise((resolve) => setTimeout(resolve, 100))";',
      "// The worker poll allows up to 45s.",
      "test.setTimeout(60_000);",
    ].join("\n");

    assert.deepEqual(findHits(source), []);
  });

  test("skips a fixed wait under its allow tag", () => {
    const source = [
      "// e2e-timeout-wait-allow: smooth scrolling exposes no end event",
      "await page.waitForTimeout(ANCHOR_SCROLL_END_MS);",
    ].join("\n");

    assert.deepEqual(findHits(source), []);
  });
});

describe("findHits timeout override rule", () => {
  test("reports overrides without a reason comment", () => {
    const source = [
      "test.setTimeout(60_000);",
      "test.describe.configure({",
      '  mode: "serial",',
      "  timeout: 90_000,",
      "});",
      "const value = 1; // unrelated note",
      "test.setTimeout(60_000);",
      "//",
      "test.setTimeout(60_000);",
    ].join("\n");

    assert.deepEqual(findHits(source), [
      { line: 1, name: "timeout override without reason" },
      { line: 2, name: "timeout override without reason" },
      { line: 7, name: "timeout override without reason" },
      { line: 9, name: "timeout override without reason" },
    ]);
  });

  test("accepts overrides with a reason comment above or at the end of the line", () => {
    const source = [
      "// The payment job poll allows up to 45s, beyond the default budget.",
      "test.setTimeout(60_000);",
      "test.describe.configure({ timeout: 90_000 }); // Each test polls the badges worker.",
      "// The uploads take up to 29s.",
      "test.describe.configure({",
      "  timeout: 90_000,",
      "});",
    ].join("\n");

    assert.deepEqual(findHits(source), []);
  });

  test("reports the shorthand timeout key, slow tests and test info overrides without a reason", () => {
    const source = [
      "test.describe.configure({ timeout });",
      'test.describe.configure({ mode: "serial", timeout });',
      "test.slow();",
      "test.info().setTimeout(60_000);",
      "testInfo.setTimeout(60_000);",
    ].join("\n");

    assert.deepEqual(
      findHits(source),
      [1, 2, 3, 4, 5].map((line) => ({ line, name: "timeout override without reason" })),
    );
  });

  test("accepts the shorthand timeout key, slow tests and test info overrides with a reason", () => {
    const source = [
      "// Each test polls the badges worker for up to 45s.",
      "test.describe.configure({ timeout });",
      "test.slow(); // The import runs the whole catalog.",
      "// The payment job poll allows up to 45s.",
      "test.info().setTimeout(60_000);",
      "testInfo.setTimeout(60_000); // The upload takes up to 29s.",
    ].join("\n");

    assert.deepEqual(findHits(source), []);
  });

  test("accepts configure calls that do not set a timeout", () => {
    const source = [
      'test.describe.configure({ mode: "default" });',
      "await expect(row).toBeVisible({ timeout: 15_000 });",
    ];

    assert.deepEqual(findHits(source.join("\n")), []);
  });
});

describe("findHits SQL DML rule", () => {
  test("reports insert, update and delete statements, also spread over lines or aliased", () => {
    const source = [
      "queryE2eDatabase(`delete from auth_session where auth_session_id = ${sqlString(id)}`);",
      "queryE2eDatabase(`",
      "  update attendee",
      "  set checked_in = true;",
      '  update "group"',
      "  set active = false;",
      "`);",
      "const statement = 'insert into group_member (group_id, user_id) values ($1, $2)';",
      "queryE2eDatabase(`",
      "  update meeting m",
      "  set recording_url = null;",
      "  update event as e set canceled = true;",
      "`);",
    ].join("\n");

    assert.deepEqual(findHits(source), [
      { line: 1, name: "SQL DML outside data graphs" },
      { line: 3, name: "SQL DML outside data graphs" },
      { line: 5, name: "SQL DML outside data graphs" },
      { line: 8, name: "SQL DML outside data graphs" },
      { line: 10, name: "SQL DML outside data graphs" },
      { line: 12, name: "SQL DML outside data graphs" },
    ]);
  });

  test("reports statements in any letter case", () => {
    const source = [
      "queryE2eDatabase(`UPDATE event SET canceled = true WHERE event_id = ${sqlUuid(id)}`);",
      'queryE2eDatabase("DELETE FROM event_attendee WHERE event_id = $1");',
      "queryE2eDatabase(`Insert Into group_member (group_id, user_id) Values ($1, $2)`);",
    ].join("\n");

    assert.deepEqual(
      findHits(source),
      [1, 2, 3].map((line) => ({ line, name: "SQL DML outside data graphs" })),
    );
  });

  test("reports a statement without other SQL tokens when its literal spans several lines", () => {
    const source = ["queryE2eDatabase(`", "  delete from user_badge", "`);"].join("\n");

    assert.deepEqual(findHits(source), [{ line: 2, name: "SQL DML outside data graphs" }]);
  });

  test("reports a table given by an expression and bare statements passed to database helpers", () => {
    const source = [
      "queryE2eDatabase(`update ${table} set active = false where group_id = ${sqlUuid(id)}`);",
      "queryE2eDatabase(`delete from ${table} where id = 1`);",
      'queryE2eDatabase("delete from auth_session");',
      "const rows = queryE2eDatabaseRows(`delete from user_badge returning user_badge_id`);",
      'const count = queryCount("delete from event_attendee");',
      'queryScalar(`insert into "group" default values`);',
    ].join("\n");

    assert.deepEqual(
      findHits(source),
      [1, 2, 3, 4, 5, 6].map((line) => ({ line, name: "SQL DML outside data graphs" })),
    );
  });

  test("ignores single-line prose that reads like a statement", () => {
    const source = [
      'test("users can delete from the list", async () => {});',
      'test("organizers insert into the agenda", async () => {});',
      'test("organizers can update events and set a venue", async () => {});',
      'const sql = "delete from auth_session";',
      'await page.getByRole("button", { name: "Delete from list" }).click();',
      "const note = `Members can DELETE FROM their profile`;",
    ].join("\n");

    assert.deepEqual(findHits(source), []);
  });

  test("ignores comments, prose, regexes, upserts and read-only queries", () => {
    const source = [
      "// Reset the row: delete from event_attendee and insert into admission_offer.",
      "/* update event set canceled = true */",
      'test("admin can update community settings", async () => {});',
      'await expect(page.getByText("Your role cannot update group settings.")).toBeVisible();',
      "const pattern = /delete from event/u;",
      "queryE2eDatabase(`select count(*) from event where event_id = ${sqlUuid(id)}`);",
      "const upsert = `on conflict (user_id) do update set name = excluded.name`;",
      "const multiline = `on conflict (user_id) do update\n  set name = excluded.name, set_at = now()`;",
    ].join("\n");

    assert.deepEqual(findHits(source), []);
  });

  test("skips statements under an allow tag above the line where their literal starts", () => {
    const source = [
      "// e2e-sql-allow: the probe resets a row the spec owns",
      "queryE2eDatabase(`",
      "  delete from event_purchase where event_id = $1;",
      "  delete from event_attendee where event_id = $1;",
      "`);",
      "queryE2eDatabase(`delete from user_badge where user_id = $1`); // e2e-sql-allow: the spec owns the badges",
    ].join("\n");

    assert.deepEqual(findHits(source), []);
  });

  test("ignores an allow tag inside the literal", () => {
    const source = [
      "queryE2eDatabase(`",
      "  // e2e-sql-allow: tags inside a literal are SQL text",
      "  delete from event_purchase;",
      "`);",
    ].join("\n");

    assert.deepEqual(findHits(source), [{ line: 3, name: "SQL DML outside data graphs" }]);
  });
});

describe("findHits allow tags and scope", () => {
  test("does not let one rule's tag allow another rule", () => {
    const source = [
      "// e2e-locator-allow: vendor markup",
      "await page.waitForTimeout(100);",
      "await toggle.check({ force: true }); // e2e-timeout-wait-allow: smooth scrolling",
      "// e2e-force-allow: vendor switch",
      'queryE2eDatabase("delete from event where event_id = $1");',
    ].join("\n");

    assert.deepEqual(findHits(source), [
      { line: 2, name: "fixed wait" },
      { line: 3, name: "forced action" },
      { line: 5, name: "SQL DML outside data graphs" },
    ]);
  });

  test("ignores the hygiene rules in prose and test titles", () => {
    const source = [
      "// Never use page.waitForTimeout or click({ force: true }) here.",
      'test("opens without page.waitForResponse( or force: true", async () => {});',
      'const note = "test.setTimeout(60_000) needs a reason";',
    ].join("\n");

    assert.deepEqual(findHits(source), []);
  });

  test("keeps matching after regex literals and divisions holding quotes or slashes", () => {
    const source = [
      "const apostrophe = /don't|`|\\/\\//u;",
      "const half = total / 2; const ratio = (a / b) / c;",
      "await page.waitForTimeout(100);",
    ].join("\n");

    assert.deepEqual(findHits(source), [{ line: 3, name: "fixed wait" }]);
  });

  test("checks the code of template expressions", () => {
    const source = [
      "const label = `${await toggle.check({ force: true })} done`;",
      "const page2 = `before ${await page.waitForTimeout(100)} after ${`nested ${page.waitForResponse(url)}`}`;",
      "const text = `force: true and page.waitForTimeout(100) as template text`;",
    ].join("\n");

    assert.deepEqual(findHits(source), [
      { line: 1, name: "forced action" },
      { line: 2, name: "raw response wait" },
      { line: 2, name: "fixed wait" },
    ]);
  });

  test("lets a trailing allow comment cover its own line only", () => {
    const source = [
      "await first.check({ force: true }); // e2e-force-allow: the vendor switch covers its input",
      "await second.check({ force: true });",
      "  // e2e-force-allow: the vendor switch covers its input",
      "await third.check({ force: true });",
    ].join("\n");

    assert.deepEqual(findHits(source), [{ line: 2, name: "forced action" }]);
  });

  test("reads allow tags from comments only, not from strings", () => {
    const source = [
      'const note = "// e2e-force-allow: written in a string";',
      "await toggle.check({ force: true });",
      'const hint = "// e2e-locator-allow: written in a string";',
      'page.locator("[title=Close]");',
      "const url = `https://example.com/ // e2e-timeout-wait-allow: template text`;",
      "await page.waitForTimeout(100);",
    ].join("\n");

    assert.deepEqual(findHits(source), [
      { line: 2, name: "forced action" },
      { line: 4, name: "title attribute" },
      { line: 6, name: "fixed wait" },
    ]);
  });

  test("applies the hygiene rules to specs and folder helpers only", () => {
    const source = [
      "await page.waitForTimeout(100);",
      'queryE2eDatabase("delete from event where event_id = $1");',
    ].join("\n");
    const allRules = [
      { line: 1, name: "fixed wait" },
      { line: 2, name: "SQL DML outside data graphs" },
    ];

    assert.deepEqual(findHits(source, { path: "site/home/home.spec.js" }), allRules);
    assert.deepEqual(findHits(source, { path: "dashboard/group/events/helpers.js" }), allRules);
    assert.deepEqual(findHits(source, { path: "data-graphs/events.js" }), [{ line: 1, name: "fixed wait" }]);
    assert.deepEqual(findHits(source, { path: "utils.js" }), []);
    assert.deepEqual(findHits(source, { path: "reporters/diagnostics.js" }), []);
  });
});

describe("command line", () => {
  test("passes on a suite whose rejected constructs sit in exempt modules", () => {
    const result = runOnSuite("clean", CLEAN_SUITE_FILES);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
  });

  test("prints one line per hit with what to use instead, and fails", () => {
    const result = runOnSuite("dirty", DIRTY_SUITE_FILES);
    const lines = result.stderr.trim().split("\n");

    assert.equal(result.status, 1);
    assert.equal(lines.length, 2, result.stderr);
    assert.match(
      lines[0],
      /site\/home\/home\.spec\.js:1: forced action \(force: true\); act on the visible control/u,
    );
    assert.match(
      lines[1],
      /site\/home\/home\.spec\.js:2: fixed wait \(waitForTimeout or setTimeout\); wait for the expected state/u,
    );
  });
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { findHits } from "./check-locators.js";

const SCRIPT_PATH = fileURLToPath(new URL("./check-locators.js", import.meta.url));

describe("findHits", () => {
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
});

describe("command line", () => {
  test("passes on the suite, whose scripts folder holds these rejected fixtures", () => {
    const result = spawnSync(process.execPath, [SCRIPT_PATH], { encoding: "utf8" });

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
  });
});

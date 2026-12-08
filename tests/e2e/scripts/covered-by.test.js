import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";

import { findCoveredByProblem, listRustTestNames } from "./covered-by.js";

// The committed allowlists only hold references the blocking coverage checks resolved.
const ALLOWLIST_URLS = [
  new URL("../coverage/db-function-allowlist.json", import.meta.url),
  new URL("../coverage/route-coverage-allowlist.json", import.meta.url),
];
// Repository fixture: an e2e spec and root module, a pgTAP file and the three workspace crates.
const REPO_FILES = {
  "database/tests/functions/add_event.sql": "select plan(1);",
  "ocg-common/src/worker.rs": "#[tokio::test(start_paused = true)]\nasync fn test_worker_retries() {}\n",
  "ocg-redirector/src/main.rs": "fn main() {}\n",
  "ocg-server/src/handlers.rs": "pub async fn handler() {}\n",
  "ocg-server/src/handlers/tests.rs": [
    "fn sample_request() {}",
    "",
    "#[tokio::test]",
    "async fn test_handler_returns_ok() {}",
    "",
  ].join("\n"),
  "tests/e2e/fixtures.js": "",
  "tests/e2e/site/home/home.spec.js": "",
};
const REPO_ROOT = mkdtempSync(join(tmpdir(), "ocg-covered-by-"));
const ROOTS = { e2eRoot: join(REPO_ROOT, "tests/e2e"), repoRoot: REPO_ROOT };
const SCHEMES = ["e2e", "pgtap", "rust"];

for (const [path, text] of Object.entries(REPO_FILES)) {
  mkdirSync(dirname(join(REPO_ROOT, path)), { recursive: true });
  writeFileSync(join(REPO_ROOT, path), text);
}

after(() => {
  // Remove the repository fixture
  rmSync(REPO_ROOT, { force: true, recursive: true });
});

describe("listRustTestNames", () => {
  test("lists sync and async test functions, with or without attribute arguments", () => {
    const source = `
      #[test]
      fn test_sync() {}

      #[tokio::test]
      async fn test_async() {}

      #[tokio::test(start_paused = true)]
      async fn test_paused() {}

      #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
      pub(crate) async fn test_visible() {}
    `;

    assert.deepEqual(
      [...listRustTestNames(source)],
      ["test_sync", "test_async", "test_paused", "test_visible"],
    );
  });

  test("looks past the attributes and comments between the test attribute and its function", () => {
    const source = `
      #[tokio::test]
      #[ignore = "requires the contract test database [see docs]"]
      /// Runs against https://example.test only.
      // Kept for the contract suite
      #[allow(clippy::too_many_lines)]
      async fn db_contracts_event() {}
    `;

    assert.deepEqual([...listRustTestNames(source)], ["db_contracts_event"]);
  });

  test("leaves out production functions, helpers and names in comments", () => {
    const source = `
      /// Calls fn test_in_doc_comment() from the docs.
      pub async fn test_named_handler() {}

      // #[test]
      // fn test_commented_out() {}
      fn helper() {}

      #[cfg(test)]
      fn test_only_helper() {}

      #[test]
      fn test_real() { fn nested_helper() {} }
    `;

    assert.deepEqual([...listRustTestNames(source)], ["test_real"]);
  });
});

describe("findCoveredByProblem", () => {
  test("resolves every reference of the committed allowlists", () => {
    const references = ALLOWLIST_URLS.flatMap((url) => JSON.parse(readFileSync(url, "utf8"))).map(
      (entry) => entry.coveredBy,
    );

    assert.deepEqual(
      references.map((reference) => findCoveredByProblem(reference, SCHEMES)).filter(Boolean),
      [],
    );
  });

  test("resolves e2e specs, pgTAP files and Rust tests", () => {
    for (const reference of [
      "e2e:site/home/home.spec.js",
      "pgtap:database/tests/functions/add_event.sql",
      "rust:test_handler_returns_ok",
      "rust:test_worker_retries",
      "rust:ocg-server/src/handlers/tests.rs::test_handler_returns_ok",
    ]) {
      assert.equal(findCoveredByProblem(reference, SCHEMES, ROOTS), undefined, reference);
    }
  });

  test("resolves a file-qualified Rust test only in the file that declares it", () => {
    assert.equal(
      findCoveredByProblem("rust:ocg-common/src/worker.rs::test_handler_returns_ok", SCHEMES, ROOTS),
      "Rust test ocg-common/src/worker.rs::test_handler_returns_ok not found",
    );
    assert.equal(
      findCoveredByProblem("rust:ocg-server/src/missing.rs::test_handler_returns_ok", SCHEMES, ROOTS),
      "Rust test ocg-server/src/missing.rs::test_handler_returns_ok not found",
    );
  });

  test("rejects a Rust function that is not a test", () => {
    assert.equal(findCoveredByProblem("rust:handler", SCHEMES, ROOTS), "Rust test handler not found");
    assert.equal(
      findCoveredByProblem("rust:ocg-server/src/handlers/tests.rs::sample_request", SCHEMES, ROOTS),
      "Rust test ocg-server/src/handlers/tests.rs::sample_request not found",
    );
  });

  test("rejects missing files, non-spec modules and unknown tests", () => {
    assert.equal(
      findCoveredByProblem("e2e:site/missing.spec.js", SCHEMES, ROOTS),
      "e2e spec site/missing.spec.js not found",
    );
    assert.equal(findCoveredByProblem("e2e:fixtures.js", SCHEMES, ROOTS), "e2e spec fixtures.js not found");
    assert.equal(
      findCoveredByProblem("pgtap:database/tests/functions/missing.sql", SCHEMES, ROOTS),
      "pgTAP file database/tests/functions/missing.sql not found",
    );
    assert.equal(
      findCoveredByProblem("rust:test_unknown", SCHEMES, ROOTS),
      "Rust test test_unknown not found",
    );
  });

  test("rejects schemes the allowlist does not accept and empty targets", () => {
    assert.equal(
      findCoveredByProblem("e2e:site/home/home.spec.js", ["pgtap", "rust"], ROOTS),
      'coveredBy must be pgtap:<path> or rust:<test> (got "e2e:site/home/home.spec.js")',
    );
    assert.match(findCoveredByProblem("rust:", SCHEMES, ROOTS), /^coveredBy must be /u);
    assert.match(findCoveredByProblem("test_without_scheme", SCHEMES, ROOTS), /^coveredBy must be /u);
  });
});

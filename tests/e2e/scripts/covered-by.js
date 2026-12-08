import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Resolves the `coveredBy` references of the coverage allowlists to the tests they name:
//   e2e:<spec>          - Spec file relative to tests/e2e
//   pgtap:<path>        - pgTAP file relative to the repository root
//   rust:<test>         - Test function declared in a workspace crate
//   rust:<file>::<test> - Test function declared in a Rust file relative to the repository root,
//                         for test names shared by several modules
// A Rust test function is one annotated with `#[test]` or `#[tokio::test]`, so a reference never
// resolves to a production function or to a name that only appears in a comment.

const E2E_ROOT = fileURLToPath(new URL("..", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
// A Rust attribute, whose string arguments may hold a closing bracket.
const RUST_ATTRIBUTE_BODY = String.raw`(?:[^\]"]|"(?:[^"\\]|\\.)*")*`;
const RUST_SOURCE_DIRS = ["ocg-common/src", "ocg-redirector/src", "ocg-server/src"];
// A test attribute starting its line (so not one inside a comment), the attributes and comment
// lines after it (`#[ignore = "..."]`, doc comments) and the function it annotates.
const RUST_TEST_PATTERN = new RegExp(
  String.raw`(?<=^[ \t]*)#\[(?:tokio::)?test(?:\(${RUST_ATTRIBUTE_BODY}\))?\]\s*` +
    String.raw`(?:(?:#\[${RUST_ATTRIBUTE_BODY}\]|//[^\n]*)\s*)*` +
    String.raw`(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)`,
  "gmu",
);
const SCHEME_FORMATS = { e2e: "e2e:<spec>", pgtap: "pgtap:<path>", rust: "rust:<test>" };

// Test function names of the workspace crates by repository root, read on first use.
const workspaceRustTestNames = new Map();

/**
 * Checks that a `coveredBy` reference uses an accepted scheme and names an existing test.
 * @param {string} coveredBy - Reference such as `pgtap:<path>` or `rust:<test>`.
 * @param {string[]} schemes - Accepted schemes, among `e2e`, `pgtap` and `rust`.
 * @param {object} [roots] - Folders the references resolve in, replaced in tests.
 * @param {string} [roots.e2eRoot] - Absolute path of the e2e folder.
 * @param {string} [roots.repoRoot] - Absolute path of the repository root.
 * @returns {string|undefined} Problem description, or undefined when the test exists.
 */
export const findCoveredByProblem = (
  coveredBy,
  schemes,
  { e2eRoot = E2E_ROOT, repoRoot = REPO_ROOT } = {},
) => {
  const [scheme, target] = splitCoveredBy(coveredBy);

  if (!schemes.includes(scheme) || target === "") {
    const formats = new Intl.ListFormat("en", { type: "disjunction" }).format(
      schemes.map((name) => SCHEME_FORMATS[name]),
    );
    return `coveredBy must be ${formats} (got "${coveredBy}")`;
  }
  if (scheme === "e2e" && !(target.endsWith(".spec.js") && existsSync(join(e2eRoot, target)))) {
    return `e2e spec ${target} not found`;
  }
  if (scheme === "pgtap" && !(target.endsWith(".sql") && existsSync(join(repoRoot, target)))) {
    return `pgTAP file ${target} not found`;
  }
  if (scheme === "rust" && !rustTestExists(target, repoRoot)) {
    return `Rust test ${target} not found`;
  }

  return undefined;
};

/**
 * Lists the test functions a Rust source declares: those annotated with `#[test]` or
 * `#[tokio::test]`, with or without arguments, whatever attributes and comments sit between the
 * test attribute and the function.
 * @param {string} source - Rust source.
 * @returns {Set<string>} Test function names.
 */
export const listRustTestNames = (source) =>
  new Set([...source.matchAll(RUST_TEST_PATTERN)].map((match) => match[1]));

/**
 * Lists the Rust test function names declared in the workspace crates.
 * @param {string} repoRoot - Absolute path of the repository root.
 * @returns {Set<string>} Test function names.
 */
const listWorkspaceRustTestNames = (repoRoot) => {
  const names = new Set();

  for (const dir of RUST_SOURCE_DIRS) {
    const files = readdirSync(join(repoRoot, dir), { recursive: true, withFileTypes: true }).filter(
      (entry) => entry.isFile() && entry.name.endsWith(".rs"),
    );
    for (const file of files) {
      for (const name of listRustTestNames(readFileSync(join(file.parentPath, file.name), "utf8"))) {
        names.add(name);
      }
    }
  }

  return names;
};

/**
 * Checks that a Rust test exists, in the given file when the target is file-qualified.
 * @param {string} target - `<test>` or `<file>::<test>`.
 * @param {string} repoRoot - Absolute path of the repository root.
 * @returns {boolean} Whether a test function with that name is declared.
 */
const rustTestExists = (target, repoRoot) => {
  const separator = target.lastIndexOf("::");
  const name = separator === -1 ? target : target.slice(separator + 2);

  if (separator === -1) {
    if (!workspaceRustTestNames.has(repoRoot)) {
      workspaceRustTestNames.set(repoRoot, listWorkspaceRustTestNames(repoRoot));
    }
    return workspaceRustTestNames.get(repoRoot).has(name);
  }
  const file = join(repoRoot, target.slice(0, separator));
  if (!file.endsWith(".rs") || !existsSync(file)) {
    return false;
  }

  return listRustTestNames(readFileSync(file, "utf8")).has(name);
};

/**
 * Splits a `coveredBy` value into its scheme and target.
 * @param {string} coveredBy - `<scheme>:<target>`.
 * @returns {[string, string]} Scheme and target.
 */
const splitCoveredBy = (coveredBy) => {
  const separator = coveredBy.indexOf(":");

  return separator === -1 ? ["", coveredBy] : [coveredBy.slice(0, separator), coveredBy.slice(separator + 1)];
};

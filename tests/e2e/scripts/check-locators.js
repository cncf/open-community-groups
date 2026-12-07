import { readFileSync, realpathSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { listModules } from "./suite-modules.js";

// Rejects e2e locators that break on any restyle: escaped Tailwind variants (`.md\\:hidden`),
// class-predicate XPath (`contains(@class, ...)`) and `title` attribute selectors. Locate
// elements by role, label or text, then by an existing hook or component class (see the
// README, 'Pages, Waits and Timeouts'). A line passes when it, or the line just above it,
// carries `// e2e-locator-allow: <reason>` with a non-empty reason. The `scripts/` folder is
// not checked: it holds tooling and its test fixtures, not locators.
//
// Prints one `path:line: <pattern> locator; ...` line per hit, so a line breaking several rules
// is listed once per rule, and exits with status 1 when there is any. Run by
// `just frontend-fmt-and-lint` and the CI JavaScript format job.
//
// Usage: check-locators.js

const ALLOW_COMMENT_PATTERN = /\/\/\s*e2e-locator-allow:\s*\S/u;
const E2E_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LOCATOR_PATTERNS = [
  { name: "escaped Tailwind variant", pattern: /\\\\:/u },
  { name: "class-predicate XPath", pattern: /contains\(\s*@class/u },
  { name: "title attribute", pattern: /\[title\s*[~|^$*]?=/u },
];
const REPO_DIR = resolve(E2E_DIR, "../..");
const SCRIPT_PATH = fileURLToPath(import.meta.url);
const SCRIPTS_DIR = dirname(SCRIPT_PATH);

/**
 * Checks every e2e module outside the scripts folder and prints the rejected locators.
 */
const main = () => {
  const hits = listModules(E2E_DIR)
    .filter((path) => !path.startsWith(`${SCRIPTS_DIR}${sep}`))
    .toSorted()
    .flatMap((path) => findHits(readFileSync(path, "utf8")).map((hit) => ({ ...hit, path })));

  for (const { line, name, path } of hits) {
    console.error(
      `${relative(REPO_DIR, path)}:${line}: ${name} locator; use role, label, text or a data-* hook`,
    );
  }
  if (hits.length > 0) {
    process.exitCode = 1;
  }
};

/**
 * Finds the rejected locators of a module source, skipping lines covered by an allow comment.
 * @param {string} source - Module source.
 * @returns {{line: number, name: string}[]} One hit per rule a line breaks, with its 1-based line.
 */
export const findHits = (source) => {
  const lines = source.split("\n");

  return lines.flatMap((text, index) => {
    if (ALLOW_COMMENT_PATTERN.test(text) || ALLOW_COMMENT_PATTERN.test(lines[index - 1] ?? "")) {
      return [];
    }
    return LOCATOR_PATTERNS.filter(({ pattern }) => pattern.test(text)).map(({ name }) => ({
      line: index + 1,
      name,
    }));
  });
};

// Node resolves symlinks in the module URL, so the invoked path is resolved the same way.
if (process.argv[1] && realpathSync(process.argv[1]) === SCRIPT_PATH) {
  try {
    main();
  } catch (error) {
    console.error(`error: ${error.message}`);
    process.exitCode = 1;
  }
}

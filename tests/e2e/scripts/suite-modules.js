import { readdirSync } from "node:fs";
import { join } from "node:path";

// Lists the JavaScript modules, and other files by suffix, of the e2e suite for the scripts that
// scan it. Dependency and generated folders are never entered: they hold other people's code, and
// a run in flight may be emptying its results folder, so a walk through it can fail on a folder
// that just vanished.

// Folders tests/e2e/.gitignore lists, plus node_modules; isolated runs add a suffix to the
// Playwright ones.
const SKIPPED_FOLDER_PATTERN =
  /^(?:blob-report|coverage-reports|merged-report|node_modules|runs|(?:playwright-report|test-results)(?:-.+)?)$/u;

/**
 * Lists the files of a folder whose name ends with a suffix, recursively, skipping hidden,
 * dependency and generated folders.
 * @param {string} folder - Absolute folder path.
 * @param {string} suffix - File name suffix, such as `.js` or `.aria.yml`.
 * @returns {string[]} Absolute file paths.
 */
export const listFiles = (folder, suffix) =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      return SKIPPED_FOLDER_PATTERN.test(entry.name) || entry.name.startsWith(".")
        ? []
        : listFiles(path, suffix);
    }
    return entry.isFile() && entry.name.endsWith(suffix) ? [path] : [];
  });

/**
 * Lists the JavaScript modules of a folder recursively, skipping hidden, dependency and generated
 * folders.
 * @param {string} folder - Absolute folder path.
 * @returns {string[]} Absolute module paths.
 */
export const listModules = (folder) => listFiles(folder, ".js");

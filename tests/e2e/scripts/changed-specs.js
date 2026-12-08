import { readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { listModules } from "./suite-modules.js";

// Lists the e2e specs a change touches and splits them into chunks for the CI job that repeats
// them (`--repeat-each=3 --retries=0`, one worker per chunk). Changed specs that still exist are
// kept, and changed ARIA snapshot files (`<spec>-snapshots/*.aria.yml`) select their spec.
//
// Changed modules expand to the specs importing them, directly or through other expandable
// modules:
//   - Spec-local helpers (`helpers.js`, `*-helpers.js` outside the e2e root folder).
//   - Shared modules: the data graphs (`data-graphs/*.js`) and `site/common/public-pages.js`. A
//     shared module imported by more than FAN_OUT_CAP specs is not expanded, with a warning on
//     stderr, since repeating most of the suite is the job of the functional shards.
// Root modules (`utils.js`, `fixtures.js`, `seed.js`, ...) and other files never expand and are
// never traversed, since they would select most of the suite.
//
// The boundary suite (`boundaries/`) is left out: its specs need a stack of their own, so the
// CI job that runs them repeats them.
//
// Chunks are balanced by the number of tests each spec is estimated to register.
//
// Prints two lines in the GitHub Actions output format, so CI can append them to
// $GITHUB_OUTPUT: `repeat_matrix` (JSON array of {chunk, specs}, specs space-separated and
// relative to tests/e2e) and `repeat_count` (number of specs). The specs of each chunk are also
// listed on stderr. It only uses Node built-ins and sibling scripts, so CI runs it without
// installing dependencies.
//
// Usage: changed-specs.js [--max-chunks N] CHANGED_PATHS_JSON
//   CHANGED_PATHS_JSON - JSON array of changed paths relative to the repository root
//   --max-chunks       - Maximum number of chunks (default: 8)

// Folder of the boundary suite, relative to the e2e folder, with the separator that ends it.
const BOUNDARIES_PREFIX = "boundaries/";
const DEFAULT_MAX_CHUNKS = 8;
const E2E_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Most specs a changed shared module may select; beyond it the module is not expanded.
const FAN_OUT_CAP = 20;
const HELPER_FILE_PATTERN = /^(?:.+-)?helpers\.js$/u;
const IMPORT_PATTERN = /(?:\bfrom|\bimport)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/gu;
// A `for (const ... of TABLE) {` line, as Prettier prints it, with its indentation and table.
const LOOP_PATTERN = /^(\s*)for \(const .+? of (.+)\) \{$/u;
const REPO_DIR = resolve(E2E_DIR, "../..");
const SCRIPT_PATH = fileURLToPath(import.meta.url);
// Shared modules that expand to their importing specs, relative to the e2e folder.
const SHARED_MODULE_PATTERN = /^(?:data-graphs\/[^/]+\.js|site\/common\/public-pages\.js)$/u;
const SPEC_FILE_PATTERN = /\.spec\.js$/u;
const SPEC_SNAPSHOT_PATTERN = /^(.+\.spec\.js)-snapshots\/[^/]+\.aria\.yml$/u;
// A test registration line with its indentation; `testAtBothWidths` registers two tests.
const TEST_PATTERN = /^(\s*)(test|testAtBothWidths)(?:\.only)?\(/u;
// Rows assumed for a loop table the spec does not declare as a literal (imported or computed).
const UNKNOWN_TABLE_SIZE = 4;

/**
 * Selects the specs of the changed paths and prints the chunk matrix and the spec count.
 */
const main = () => {
  const { changedPaths, maxChunks } = readOptions();
  const { skipped, specs } = selectSpecs(changedPaths);
  const weighted = specs.map((spec) => ({
    spec,
    weight: estimateTestCount(readFileSync(join(E2E_DIR, spec), "utf8")),
  }));
  const chunks = splitIntoChunks(weighted, maxChunks);

  for (const { module, specCount } of skipped) {
    console.error(
      `warning: ${module} is imported by ${specCount} specs (more than ${FAN_OUT_CAP}), so its ` +
        "importing specs are not repeated; the functional shards still run them once",
    );
  }
  const matrix = chunks.map((chunk, index) => ({ chunk: index + 1, specs: chunk.join(" ") }));
  for (const { chunk, specs: chunkSpecs } of matrix) {
    console.error(`chunk ${chunk}/${matrix.length}: ${chunkSpecs}`);
  }
  console.log(`repeat_matrix=${JSON.stringify(matrix)}`);
  console.log(`repeat_count=${specs.length}`);
};

/**
 * Estimates how many tests a spec registers from its source, without loading it: every `test(`
 * line counts once and every `testAtBothWidths(` line twice, multiplied by the size of each
 * `for (const ... of TABLE)` loop around it. A table counts its rows when it is an array literal
 * on the loop line (a spread table adds its own rows) or an array or object literal declared in
 * the spec, and UNKNOWN_TABLE_SIZE rows otherwise. The parsing relies on the indentation
 * Prettier gives the suite.
 * @param {string} source - Spec source.
 * @returns {number} Estimated number of tests, at least 1.
 */
export const estimateTestCount = (source) => {
  const lines = source.split("\n");
  const loops = [];
  let count = 0;

  for (const line of lines) {
    if (line.trim() === "") {
      continue;
    }
    // Leave the loops that ended at or above this line's indentation
    const indent = indentOf(line);
    while (loops.length > 0 && indent <= loops.at(-1).indent) {
      loops.pop();
    }

    const loop = LOOP_PATTERN.exec(line);
    const test = TEST_PATTERN.exec(line);
    if (loop) {
      loops.push({ indent, size: findTableSize(loop[2], lines) });
    } else if (test) {
      count += loops.reduce((total, { size }) => total * size, test[2] === "test" ? 1 : 2);
    }
  }

  return Math.max(count, 1);
};

/**
 * Selects the existing specs that changed, own a changed ARIA snapshot or import a changed
 * spec-local helper or shared module, outside the boundary suite.
 * @param {string[]} changedPaths - Changed paths relative to the repository root.
 * @param {object} [options] - Folders to read and the cap, replaced in tests.
 * @param {string} [options.e2eDir] - Absolute path of the e2e folder.
 * @param {number} [options.fanOutCap] - Most specs a changed shared module may select.
 * @param {string} [options.repoDir] - Absolute path of the repository root.
 * @returns {{skipped: {module: string, specCount: number}[], specs: string[]}} Spec paths
 * relative to the e2e folder, sorted, and the shared modules left unexpanded with the number
 * of specs importing them.
 */
export const selectSpecs = (
  changedPaths,
  { e2eDir = E2E_DIR, fanOutCap = FAN_OUT_CAP, repoDir = REPO_DIR } = {},
) => {
  const toRelative = (path) => relative(e2eDir, path).split(sep).join("/");
  const isBoundaryModule = (path) => toRelative(path).startsWith(BOUNDARIES_PREFIX);
  // Without the modules of the boundary suite, none of its specs is ever an importer
  const importers = buildImporters(listModules(e2eDir).filter((module) => !isBoundaryModule(module)));
  const changedModules = new Set();
  const skipped = [];
  const specs = new Set();

  // Keep the changed specs and snapshot owners, and collect the changed modules that expand
  for (const changedPath of changedPaths) {
    const path = resolve(repoDir, changedPath);
    if (!path.startsWith(`${e2eDir}${sep}`) || isBoundaryModule(path)) {
      continue;
    }
    const snapshotSpec = toRelative(path).match(SPEC_SNAPSHOT_PATTERN)?.[1];
    const module = snapshotSpec ? join(e2eDir, snapshotSpec) : path;
    if (SPEC_FILE_PATTERN.test(module)) {
      if (isFile(module)) {
        specs.add(module);
      }
    } else if (isExpandable(module, e2eDir)) {
      changedModules.add(module);
    }
  }

  // Add the specs importing each changed module; removed modules expand too, through the
  // importers still pointing at them
  for (const module of [...changedModules].sort(compareStrings)) {
    const importingSpecs = findImportingSpecs(module, importers, e2eDir);
    if (isSharedModule(module, e2eDir) && importingSpecs.size > fanOutCap) {
      skipped.push({ module: toRelative(module), specCount: importingSpecs.size });
      continue;
    }
    for (const spec of importingSpecs) {
      specs.add(spec);
    }
  }

  return { skipped, specs: [...specs].map(toRelative).sort(compareStrings) };
};

/**
 * Splits specs into at most maxChunks chunks of similar total weight.
 * @param {{spec: string, weight: number}[]} specs - Spec paths relative to the e2e folder with
 * their weight, such as their estimated test count.
 * @param {number} maxChunks - Maximum number of chunks.
 * @returns {string[][]} Non-empty chunks, each sorted.
 */
export const splitIntoChunks = (specs, maxChunks) => {
  const chunks = Array.from({ length: Math.min(specs.length, maxChunks) }, () => ({ specs: [], weight: 0 }));
  const heaviestFirst = specs.toSorted((a, b) => b.weight - a.weight || compareStrings(a.spec, b.spec));

  // Give each spec, heaviest first, to the chunk with the smallest total so far
  for (const { spec, weight } of heaviestFirst) {
    const lightest = chunks.reduce((min, chunk) => (chunk.weight < min.weight ? chunk : min));
    lightest.weight += weight;
    lightest.specs.push(spec);
  }

  return chunks.map((chunk) => chunk.specs.sort(compareStrings));
};

/**
 * Maps every module to the modules that import it through a relative specifier.
 * @param {string[]} modules - Absolute paths of the e2e modules.
 * @returns {Map<string, Set<string>>} Importers by imported module, as absolute paths.
 */
const buildImporters = (modules) => {
  const importers = new Map();
  for (const module of modules) {
    for (const [, specifier] of readFileSync(module, "utf8").matchAll(IMPORT_PATTERN)) {
      const imported = resolve(dirname(module), specifier);
      if (!importers.has(imported)) {
        importers.set(imported, new Set());
      }
      importers.get(imported).add(module);
    }
  }

  return importers;
};

/**
 * Compares two strings by code point, independent of the locale.
 * @param {string} a - First string.
 * @param {string} b - Second string.
 * @returns {number} Negative, zero or positive, as expected by Array.prototype.sort.
 */
const compareStrings = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Finds the specs importing a module, directly or through other expandable modules.
 * @param {string} module - Absolute path of the changed module.
 * @param {Map<string, Set<string>>} importers - Importers by imported module.
 * @param {string} e2eDir - Absolute path of the e2e folder.
 * @returns {Set<string>} Absolute paths of the importing specs.
 */
const findImportingSpecs = (module, importers, e2eDir) => {
  const pending = [module];
  const specs = new Set();
  const visited = new Set(pending);

  while (pending.length > 0) {
    for (const importer of importers.get(pending.pop()) ?? []) {
      if (SPEC_FILE_PATTERN.test(importer)) {
        specs.add(importer);
      } else if (isExpandable(importer, e2eDir) && !visited.has(importer)) {
        visited.add(importer);
        pending.push(importer);
      }
    }
  }

  return specs;
};

/**
 * Finds the number of rows a loop iterates from the table expression of its `for ... of` line.
 * @param {string} expression - Table expression, such as `[320, 360]`, `[...CASES, extra]`,
 * `CASES` or `Object.entries(ROLES)`.
 * @param {string[]} lines - Lines of the spec declaring the table.
 * @returns {number} Rows of an inline array or of a literal the spec declares, or
 * UNKNOWN_TABLE_SIZE.
 */
const findTableSize = (expression, lines) => {
  // An inline array lists its rows; a spread row stands for the rows of its own table
  if (expression.startsWith("[") && expression.endsWith("]")) {
    return splitTopLevelItems(expression.slice(1, -1)).reduce(
      (total, item) => total + (item.startsWith("...") ? findTableSize(item.slice(3), lines) : 1),
      0,
    );
  }
  const name = /^(?:Object\.(?:entries|keys|values)\()?([A-Za-z_$][\w$]*)\)?$/u.exec(expression)?.[1];
  const openers = name ? [`const ${name} = [`, `const ${name} = {`] : [];
  const start = lines.findIndex((line) => openers.some((opener) => line.trimStart().startsWith(opener)));
  if (start === -1) {
    return UNKNOWN_TABLE_SIZE;
  }

  // A literal on one line lists its rows there; otherwise each row starts one level deeper
  const inline = /= [[{](.*)[\]}];$/u.exec(lines[start]);
  if (inline) {
    return splitTopLevelItems(inline[1]).length;
  }
  const rowIndent = indentOf(lines[start]) + 2;
  const end = lines.findIndex(
    (line, index) => index > start && /^\s*[\]}]/u.test(line) && indentOf(line) < rowIndent,
  );
  const rows = lines
    .slice(start + 1, end === -1 ? lines.length : end)
    .filter((line) => indentOf(line) === rowIndent && !/^\s*(?:[)\]}]|\/\/)/u.test(line));

  return Math.max(rows.length, 1);
};

/**
 * Returns the indentation of a line.
 * @param {string} line - Source line.
 * @returns {number} Number of leading whitespace characters.
 */
const indentOf = (line) => line.length - line.trimStart().length;

/**
 * Checks whether a changed module expands to the specs importing it.
 * @param {string} path - Absolute module path.
 * @param {string} e2eDir - Absolute path of the e2e folder.
 * @returns {boolean} True for spec-local helpers and shared modules.
 */
const isExpandable = (path, e2eDir) => isSpecLocalHelper(path, e2eDir) || isSharedModule(path, e2eDir);

/**
 * Checks whether a path is an existing file.
 * @param {string} path - Absolute path.
 * @returns {boolean} True when the path exists and is a regular file.
 */
const isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

/**
 * Checks whether a module is a shared module that expands under the fan-out cap.
 * @param {string} path - Absolute module path.
 * @param {string} e2eDir - Absolute path of the e2e folder.
 * @returns {boolean} True for the data graphs and `site/common/public-pages.js`.
 */
const isSharedModule = (path, e2eDir) =>
  SHARED_MODULE_PATTERN.test(relative(e2eDir, path).split(sep).join("/"));

/**
 * Checks whether a module is a spec-local helper.
 * @param {string} path - Absolute module path.
 * @param {string} e2eDir - Absolute path of the e2e folder.
 * @returns {boolean} True for `helpers.js` and `*-helpers.js` outside the e2e root folder.
 */
const isSpecLocalHelper = (path, e2eDir) =>
  dirname(path) !== e2eDir && HELPER_FILE_PATTERN.test(basename(path));

/**
 * Reads the command line options.
 * @returns {{changedPaths: string[], maxChunks: number}} Changed paths and maximum chunk count.
 */
const readOptions = () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      "max-chunks": { default: String(DEFAULT_MAX_CHUNKS), type: "string" },
    },
  });
  if (positionals.length !== 1) {
    throw new Error("expected one argument: a JSON array of changed paths");
  }
  const changedPaths = JSON.parse(positionals[0]);
  if (!Array.isArray(changedPaths) || changedPaths.some((path) => typeof path !== "string")) {
    throw new Error("changed paths must be a JSON array of strings");
  }
  const maxChunks = Number(values["max-chunks"]);
  if (!Number.isInteger(maxChunks) || maxChunks < 1) {
    throw new Error(`--max-chunks must be a positive integer (got '${values["max-chunks"]}')`);
  }

  return { changedPaths, maxChunks };
};

/**
 * Splits a comma-separated list into its top-level items, ignoring the commas inside nested
 * brackets and a trailing comma.
 * @param {string} list - List without its enclosing brackets.
 * @returns {string[]} Trimmed items.
 */
const splitTopLevelItems = (list) => {
  const items = [];
  let depth = 0;
  let item = "";

  for (const char of list) {
    if ("([{".includes(char)) {
      depth += 1;
    } else if (")]}".includes(char)) {
      depth -= 1;
    }
    if (char === "," && depth === 0) {
      items.push(item.trim());
      item = "";
    } else {
      item += char;
    }
  }
  items.push(item.trim());

  return items.filter((entry) => entry !== "");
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

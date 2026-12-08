import { readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { listModules } from "./suite-modules.js";

// Checks the e2e suite against locator rules and hygiene rules: rejects locators that break on
// any restyle, and test code that hides timing or data problems. A hit passes when a `//` comment
// at the end of its line, or a comment line just above it, carries the rule's allow tag with a
// non-empty reason (`// <tag>: <reason>`). A trailing comment only covers its own line, and a tag
// inside a string does not count.
//
// Locator rules, for every module (see the README, 'Pages, Waits and Timeouts'):
//   - Escaped Tailwind variants (`.md\\:hidden`), class-predicate XPath (`contains(@class, ...)`)
//     and `title` attribute selectors. Tag: `e2e-locator-allow`.
// Hygiene rules, for specs and folder helpers (modules in a subfolder other than `reporters/`):
//   - Forced action: a `force: true` option or the `{ force }` shorthand, except in a Node `fs`
//     call such as `rmSync(path, { force: true })`. Tag: `e2e-force-allow`.
//   - Raw response wait: `.waitForResponse(` or `.waitForEvent("response"` on any page, also when
//     wrapped onto its own line. Use the utils.js matchers instead.
//     Tag: `e2e-response-wait-allow`.
//   - Fixed wait: `waitForTimeout`; a promise sleep, i.e. a `setTimeout(`, `window.setTimeout(`
//     or `globalThis.setTimeout(` call inside a `new Promise(...)` executor (also inside
//     `page.evaluate`, since the test still waits), except in an `addInitScript` callback, which is
//     page code; and an import of `setTimeout` from `node:timers/promises`. A `setTimeout` outside
//     a `new Promise(...)` executor, such as an abort timer, does not count.
//     Tag: `e2e-timeout-wait-allow`.
//   - Timeout override without reason: `test.setTimeout(`, `test.slow(`,
//     `test.info().setTimeout(`, `testInfo.setTimeout(` or a `test.describe.configure(` that sets
//     `timeout` (`timeout: n` or the `{ timeout }` shorthand), without a `//` comment on the line
//     just above it or at the end of its line. Any comment giving the reason passes; there is no
//     tag.
//   - SQL DML outside `data-graphs/`: `insert into`, `delete from` or `update <table> [alias]
//     set` (the table may be a `${...}` expression), in any letter case, in a string or template
//     literal that reads as a statement: an argument of a database helper (`queryE2eDatabase`,
//     `queryE2eDatabaseRows`, `queryScalar`, `queryCount`), a literal spanning several lines, or
//     one that also holds `where`, `values`, `select`, `set`, `returning`, `;` or `=` besides the
//     matched words. A single-line title such as "users can delete from the list" or "organizers
//     can update events and set a venue" does not count. Tag: `e2e-sql-allow`, on the line where
//     the literal holding the statement starts or on the line above it, since a comment cannot
//     sit inside the literal.
// The locator rules read whole lines, literals and comments included, since locators live in
// strings. The other rules read code only: comments, strings, regexes and the text of template
// literals are left out (the SQL rule reads the literals instead), while the code of template
// `${...}` expressions is read like any other code. Root modules (`utils.js`, `database.js`,
// ...) are shared infrastructure and only get the locator rules. The `scripts/` folder is not
// checked: it holds tooling and its test fixtures.
//
// Prints one `path:line: <message>` line per hit, so a line breaking several rules is listed
// once per rule, and exits with status 1 when there is any. Run by `just frontend-fmt-and-lint`
// and the CI JavaScript format job.
//
// Usage: check-locators.js [--root DIR]
//   --root - e2e folder to check (default: tests/e2e)

// Database helpers of database.js whose literal arguments are statements, not prose.
const DATABASE_HELPERS = new Set(["queryCount", "queryE2eDatabase", "queryE2eDatabaseRows", "queryScalar"]);
const E2E_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIXED_WAIT_PATTERN = /\bwaitForTimeout\b|(?<![\w$.])(?:(?:globalThis|window)\.)?setTimeout\s*\(/gu;
// A `force: true` option, or the `{ force }` shorthand.
const FORCE_OPTION_PATTERN = /\bforce\s*:\s*true\b|(?<=[{,]\s*)force(?=\s*[,}])/gu;
// Node `fs` calls whose `force: true` option is not a Playwright action option.
const FS_FORCE_FUNCTIONS = new Set(["cp", "cpSync", "rm", "rmSync"]);
// Rule messages tell the author what to use instead.
const LOCATOR_MESSAGE = "locator; use role, label, text or a data-* hook";
// Words after which a slash starts a regex literal rather than a division.
const REGEX_KEYWORDS = new Set([
  "await",
  "case",
  "delete",
  "do",
  "else",
  "in",
  "instanceof",
  "new",
  "of",
  "return",
  "throw",
  "typeof",
  "void",
  "yield",
]);
// Punctuators after which a slash starts a regex literal rather than a division.
const REGEX_PUNCTUATORS = "!%&(*+,-:;<=>?[^{|}~";
const REPO_DIR = resolve(E2E_DIR, "../..");
const RESPONSE_EVENT_ARGUMENT_PATTERN = /^\s*["'`]response["'`]/u;
const RESPONSE_WAIT_PATTERN = /\.waitForResponse\s*\(|\.waitForEvent\s*\(/gu;
// Rejected constructs, reported in this order on each line. `find` returns the line of each hit,
// plus the line its allow tag is read from when that differs; `scope` selects the modules the
// rule checks: `all`, `suite` (specs and folder helpers) or `suite-outside-data-graphs`.
const RULES = [
  {
    allowTag: "e2e-locator-allow",
    find: (module) => findLinePattern(module, /\\\\:/u),
    message: `escaped Tailwind variant ${LOCATOR_MESSAGE}`,
    name: "escaped Tailwind variant",
    scope: "all",
  },
  {
    allowTag: "e2e-locator-allow",
    find: (module) => findLinePattern(module, /contains\(\s*@class/u),
    message: `class-predicate XPath ${LOCATOR_MESSAGE}`,
    name: "class-predicate XPath",
    scope: "all",
  },
  {
    allowTag: "e2e-locator-allow",
    find: (module) => findLinePattern(module, /\[title\s*[~|^$*]?=/u),
    message: `title attribute ${LOCATOR_MESSAGE}`,
    name: "title attribute",
    scope: "all",
  },
  {
    allowTag: "e2e-force-allow",
    find: (module) => findForcedActions(module),
    message: "forced action (force: true); act on the visible control a user would use, without force",
    name: "forced action",
    scope: "suite",
  },
  {
    allowTag: "e2e-response-wait-allow",
    find: (module) => findResponseWaits(module),
    message: "raw response wait; use waitForActionResponse or waitForResponseMatching (utils.js)",
    name: "raw response wait",
    scope: "suite",
  },
  {
    allowTag: "e2e-timeout-wait-allow",
    find: (module) => findFixedWaits(module),
    message:
      "fixed wait (waitForTimeout or setTimeout); wait for the expected state with expect or expect.poll",
    name: "fixed wait",
    scope: "suite",
  },
  {
    find: (module) => findUnexplainedTimeouts(module),
    message: "timeout override without a reason; say why in a comment on the line above",
    name: "timeout override without reason",
    scope: "suite",
  },
  {
    allowTag: "e2e-sql-allow",
    find: (module) => findSqlStatements(module),
    message: "SQL DML outside data-graphs/; build it in a data-graphs/ module",
    name: "SQL DML outside data graphs",
    scope: "suite-outside-data-graphs",
  },
];
const SCRIPT_PATH = fileURLToPath(import.meta.url);
// An import of the promise-based `setTimeout` (a sleep), matched on the source and kept when its
// `import` keyword is code.
const SLEEP_IMPORT_PATTERN =
  /\bimport\s*\{[^}]*\bsetTimeout\b[^}]*\}\s*from\s*["'](?:node:)?timers\/promises["']/gu;
// Statements in any letter case, possibly spread over several lines, with an optional table
// alias (`update meeting m set`) and a table that may be a `${...}` expression. An
// `on conflict ... do update set` names no table, so it never matches.
const SQL_DML_PATTERN =
  /\b(?:delete\s+from|insert\s+into|update\s+(?:only\s+)?(?:"[^"]+"|\$\{[^}]*\}|[a-z_][\w.]*)(?:\s+(?:as\s+)?[a-z_]\w*)?\s+set)\b/giu;
// Tokens that make a single-line literal read as a statement rather than prose, besides the
// matched words.
const SQL_STATEMENT_TOKEN_PATTERN = /\b(?:returning|select|set|values|where)\b|[;=]/iu;
// A `timeout` key or `{ timeout }` shorthand in an options object.
const TIMEOUT_KEY_PATTERN = /\btimeout\b(?=\s*[:,}])/u;
const TIMEOUT_OVERRIDE_PATTERN =
  /\b(?:test\.(?:describe\.configure|info\(\s*\)\.setTimeout|setTimeout|slow)|testInfo\.setTimeout)\s*\(/gu;

/**
 * Checks every e2e module outside the scripts folder and prints the hits.
 */
const main = () => {
  const { root } = readOptions();
  const messages = new Map(RULES.map(({ message, name }) => [name, message]));
  const scriptsDir = join(root, "scripts");
  const hits = listModules(root)
    .filter((path) => !path.startsWith(`${scriptsDir}${sep}`))
    .toSorted()
    .flatMap((path) =>
      findHits(readFileSync(path, "utf8"), { path: relative(root, path).split(sep).join("/") }).map(
        (hit) => ({ ...hit, path }),
      ),
    );

  for (const { line, name, path } of hits) {
    console.error(`${relative(REPO_DIR, path)}:${line}: ${messages.get(name)}`);
  }
  if (hits.length > 0) {
    process.exitCode = 1;
  }
};

/**
 * Finds the rejected constructs of a module source, skipping hits covered by an allow comment.
 * @param {string} source - Module source.
 * @param {object} [options] - Module details.
 * @param {string} [options.path] - Module path relative to the e2e folder, with `/` separators,
 * which selects the rules that apply. Omitted, the module is checked as a spec.
 * @returns {{line: number, name: string}[]} One hit per rule a line breaks, with its 1-based
 * line, ordered by line and then by rule.
 */
export const findHits = (source, { path } = {}) => {
  const module = parseModule(source);
  const hits = new Map();

  RULES.forEach((rule, order) => {
    if (path !== undefined && !isInScope(path, rule.scope)) {
      return;
    }
    for (const { allowLine, line } of rule.find(module)) {
      if (!isAllowed(module, allowLine ?? line, rule.allowTag)) {
        hits.set(`${line}:${order}`, { line, name: rule.name, order });
      }
    }
  });

  return [...hits.values()]
    .toSorted((a, b) => a.line - b.line || a.order - b.order)
    .map(({ line, name }) => ({ line, name }));
};

/**
 * Replaces the characters of some ranges with spaces, keeping line breaks.
 * @param {string} source - Module source.
 * @param {{end: number, start: number}[]} ranges - Ranges to blank out.
 * @returns {string} Source of the same length, with the same line numbers.
 */
const blankRanges = (source, ranges) => {
  const chars = source.split("");
  for (const { end, start } of ranges) {
    for (let index = start; index < end; index += 1) {
      if (chars[index] !== "\n") {
        chars[index] = " ";
      }
    }
  }
  return chars.join("");
};

/**
 * Finds the index of the bracket closing an opening one, in code without literals or comments.
 * @param {string} code - Blanked module source.
 * @param {number} open - Index of the opening bracket.
 * @returns {number} Index of the closing bracket, or the code length when unbalanced.
 */
const closingIndex = (code, open) => {
  let depth = 0;
  for (let index = open; index < code.length; index += 1) {
    if ("([{".includes(code[index])) {
      depth += 1;
    } else if (")]}".includes(code[index])) {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return code.length;
};

/**
 * Returns the calls whose arguments hold an offset, innermost first, such as `check` then `step`
 * for an option of `check({ force: true })` inside `test.step(...)`.
 * @param {string} code - Blanked module source.
 * @param {number} offset - Offset inside the call arguments.
 * @returns {{name: string|undefined, open: number}[]} Function or method name of each call
 * (undefined for a parenthesis that follows no name) and the offset of its opening parenthesis.
 */
const enclosingCallees = (code, offset) => {
  const callees = [];
  let depth = 0;
  for (let index = offset - 1; index >= 0; index -= 1) {
    if (")]}".includes(code[index])) {
      depth += 1;
    } else if ("([{".includes(code[index])) {
      if (depth > 0) {
        depth -= 1;
      } else if (code[index] === "(") {
        callees.push({ name: /([\w$]+)\s*$/u.exec(code.slice(0, index))?.[1], open: index });
      }
    }
  }
  return callees;
};

/**
 * Finds the fixed waits: `waitForTimeout`, promise sleeps outside `addInitScript` callbacks and
 * imports of the promise-based `setTimeout`.
 * @param {object} module - Module parsed by parseModule.
 * @returns {{line: number}[]} Line of each fixed wait.
 */
const findFixedWaits = ({ code, lineOf, source }) => {
  const isPromiseSleep = (offset) => {
    const callees = enclosingCallees(code, offset);
    return (
      callees.some(
        ({ name, open }) => name === "Promise" && /\bnew\s+Promise\s*$/u.test(code.slice(0, open)),
      ) && !callees.some(({ name }) => name === "addInitScript")
    );
  };
  return [
    ...[...code.matchAll(FIXED_WAIT_PATTERN)].filter(
      (match) => match[0] === "waitForTimeout" || isPromiseSleep(match.index),
    ),
    ...[...source.matchAll(SLEEP_IMPORT_PATTERN)].filter((match) => code.startsWith("import", match.index)),
  ].map((match) => ({ line: lineOf(match.index) }));
};

/**
 * Finds the `force: true` options and `{ force }` shorthands outside Node `fs` calls.
 * @param {object} module - Module parsed by parseModule.
 * @returns {{line: number}[]} Line of each forced action.
 */
const findForcedActions = ({ code, lineOf }) =>
  [...code.matchAll(FORCE_OPTION_PATTERN)]
    .filter((match) => !FS_FORCE_FUNCTIONS.has(enclosingCallees(code, match.index)[0]?.name))
    .map((match) => ({ line: lineOf(match.index) }));

/**
 * Finds the source lines matching a pattern, comments and literals included.
 * @param {object} module - Module parsed by parseModule.
 * @param {RegExp} pattern - Pattern without the global flag.
 * @returns {{line: number}[]} Matching lines.
 */
const findLinePattern = ({ lines }, pattern) =>
  lines.flatMap((text, index) => (pattern.test(text) ? [{ line: index + 1 }] : []));

/**
 * Finds the raw response waits: `waitForResponse` calls and `waitForEvent("response")` calls.
 * @param {object} module - Module parsed by parseModule.
 * @returns {{line: number}[]} Line of each raw response wait.
 */
const findResponseWaits = ({ code, lineOf, source }) =>
  [...code.matchAll(RESPONSE_WAIT_PATTERN)]
    .filter(
      (match) =>
        match[0].startsWith(".waitForResponse") ||
        RESPONSE_EVENT_ARGUMENT_PATTERN.test(source.slice(match.index + match[0].length)),
    )
    .map((match) => ({ line: lineOf(match.index) }));

/**
 * Finds the SQL DML statements in the string and template literals that read as statements: the
 * arguments of database helpers, literals spanning several lines and literals holding another SQL
 * token besides the matched words. Each hit is allowed from the line where its literal starts.
 * @param {object} module - Module parsed by parseModule.
 * @returns {{allowLine: number, line: number}[]} Line of each statement and of its literal.
 */
const findSqlStatements = ({ code, lineOf, literals, source }) =>
  literals
    .filter(({ kind }) => kind !== "regex")
    .flatMap(({ end, start }) => {
      const text = source.slice(start, end);
      const isStatement = text.includes("\n") || DATABASE_HELPERS.has(enclosingCallees(code, start)[0]?.name);
      return [...text.matchAll(SQL_DML_PATTERN)]
        .filter(
          (match) =>
            isStatement ||
            SQL_STATEMENT_TOKEN_PATTERN.test(
              text.slice(0, match.index) + text.slice(match.index + match[0].length),
            ),
        )
        .map((match) => ({ allowLine: lineOf(start), line: lineOf(start + match.index) }));
    });

/**
 * Finds the test timeout overrides without a reason comment on the line above or at the end of
 * their line. A `test.describe.configure` call counts only when it sets `timeout`.
 * @param {object} module - Module parsed by parseModule.
 * @returns {{line: number}[]} Line of each unexplained override.
 */
const findUnexplainedTimeouts = ({ code, lineComments, lineOf, lines }) =>
  [...code.matchAll(TIMEOUT_OVERRIDE_PATTERN)]
    .filter((match) => {
      const open = match.index + match[0].length - 1;
      return (
        !match[0].includes("configure") ||
        TIMEOUT_KEY_PATTERN.test(code.slice(open, closingIndex(code, open)))
      );
    })
    .map((match) => ({ line: lineOf(match.index) }))
    .filter(({ line }) => {
      const hasReason = (commentLine) =>
        (lineComments.get(commentLine) ?? []).some((text) => /\S/u.test(text));
      const aboveIsComment = hasReason(line - 1) && lines[line - 2].trimStart().startsWith("//");
      return !aboveIsComment && !hasReason(line);
    });

/**
 * Finds a substring, defaulting to the source length.
 * @param {string} source - Module source.
 * @param {string} search - Substring to find.
 * @param {number} from - Offset to search from.
 * @returns {number} Offset of the substring, or the source length.
 */
const indexOrEnd = (source, search, from) => {
  const index = source.indexOf(search, from);
  return index === -1 ? source.length : index;
};

/**
 * Tells whether a `//` comment at the end of a line, or a comment line just above it, carries an
 * allow tag with a reason. A comment trailing code on the line above does not count.
 * @param {object} module - Module parsed by parseModule.
 * @param {number} line - 1-based line of the hit.
 * @param {string|undefined} tag - Allow tag of the rule, if it has one.
 * @returns {boolean} True when the hit is allowed.
 */
const isAllowed = ({ lineComments, lines }, line, tag) => {
  if (tag === undefined) {
    return false;
  }
  const pattern = new RegExp(String.raw`^\s*${tag}:\s*\S`, "u");
  const hasTag = (commentLine) => (lineComments.get(commentLine) ?? []).some((text) => pattern.test(text));
  return hasTag(line) || (hasTag(line - 1) && lines[line - 2].trimStart().startsWith("//"));
};

/**
 * Tells whether a rule scope covers a module.
 * @param {string} path - Module path relative to the e2e folder.
 * @param {string} scope - Rule scope: `all`, `suite` or `suite-outside-data-graphs`.
 * @returns {boolean} True when the rule checks the module. Specs and folder helpers are the
 * modules outside the root folder and the reporters folder.
 */
const isInScope = (path, scope) => {
  const inSuite = path.includes("/") && !path.startsWith("reporters/");
  return (
    scope === "all" ||
    (scope === "suite" && inSuite) ||
    (scope === "suite-outside-data-graphs" && inSuite && !path.startsWith("data-graphs/"))
  );
};

/**
 * Parses a module source into the views the rules match on.
 * @param {string} source - Module source.
 * @returns {{code: string, lineComments: Map<number, string[]>, lineOf: (offset: number) =>
 * number, lines: string[], literals: {end: number, kind: string, start: number}[], source:
 * string}} Parsed module: `code` is the source with comments, strings, regexes and template text
 * blanked out, `lineComments` the text after `//` of the line comments starting on each line,
 * and `literals` the outermost string, template and regex literals.
 */
const parseModule = (source) => {
  const found = { blanks: [], comments: [], literals: [] };
  scanCode(source, 0, found);

  const lineStarts = [0, ...[...source.matchAll(/\n/gu)].map((match) => match.index + 1)];
  const lineOf = (offset) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (lineStarts[middle] <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return low + 1;
  };

  const lineComments = new Map();
  for (const { end, kind, start } of found.comments) {
    if (kind === "line") {
      const line = lineOf(start);
      lineComments.set(line, [...(lineComments.get(line) ?? []), source.slice(start + 2, end)]);
    }
  }

  return {
    code: blankRanges(source, [...found.comments, ...found.blanks]),
    lineComments,
    lineOf,
    lines: source.split("\n"),
    literals: found.literals,
    source,
  };
};

/**
 * Parses the command-line options.
 * @returns {{root: string}} Options, with an absolute root.
 */
const readOptions = () => {
  const { values } = parseArgs({ options: { root: { default: E2E_DIR, type: "string" } } });
  return { root: resolve(values.root) };
};

/**
 * Scans code, recording its comments, the ranges to blank out (strings, regexes and template
 * text) and its outermost literals. Inside a template expression it stops after the closing
 * brace and records no literal, since the enclosing template already holds its text.
 * @param {string} source - Module source.
 * @param {number} start - Offset to start at.
 * @param {{blanks: object[], comments: object[], literals: object[]}} found - Lists to record
 * into.
 * @param {boolean} [nested] - Whether the code is a template expression.
 * @returns {number} Offset after the scanned code.
 */
const scanCode = (source, start, found, nested = false) => {
  let depth = 0;
  let index = start;
  // Last token, a punctuator or a word, to tell a regex literal from a division.
  let previous = "";

  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];

    if (char === "/" && (next === "/" || next === "*")) {
      const kind = next === "/" ? "line" : "block";
      const end = kind === "line" ? indexOrEnd(source, "\n", index) : indexOrEnd(source, "*/", index + 2) + 2;
      found.comments.push({ end: Math.min(end, source.length), kind, start: index });
      index = end;
      continue;
    }

    let end;
    let kind;
    if (char === '"' || char === "'") {
      [end, kind] = [skipString(source, index), "string"];
      found.blanks.push({ end, start: index });
    } else if (char === "`") {
      [end, kind] = [scanTemplate(source, index, found), "template"];
    } else if (
      char === "/" &&
      (REGEX_KEYWORDS.has(previous) || REGEX_PUNCTUATORS.includes(previous || "("))
    ) {
      [end, kind] = [skipRegex(source, index), "regex"];
      if (end !== undefined) {
        found.blanks.push({ end, start: index });
      }
    }
    if (end !== undefined) {
      if (!nested) {
        found.literals.push({ end, kind, start: index });
      }
      previous = "literal";
      index = end;
      continue;
    }

    if (nested && char === "{") {
      depth += 1;
    } else if (nested && char === "}") {
      if (depth === 0) {
        return index + 1;
      }
      depth -= 1;
    }

    const word = /^[\w$]+/u.exec(source.slice(index, index + 64))?.[0];
    if (word !== undefined) {
      previous = word;
      index += word.length;
      continue;
    }
    if (!/\s/u.test(char)) {
      previous = char;
    }
    index += 1;
  }
  return index;
};

/**
 * Scans a template literal: records its text, delimiters included, as ranges to blank out and
 * scans the code of its `${...}` expressions.
 * @param {string} source - Module source.
 * @param {number} start - Offset of the opening backtick.
 * @param {{blanks: object[], comments: object[], literals: object[]}} found - Lists to record
 * into.
 * @returns {number} Offset after the template.
 */
const scanTemplate = (source, start, found) => {
  let index = start + 1;
  let textStart = start;
  while (index < source.length) {
    if (source[index] === "\\") {
      index += 2;
    } else if (source[index] === "`") {
      found.blanks.push({ end: index + 1, start: textStart });
      return index + 1;
    } else if (source[index] === "$" && source[index + 1] === "{") {
      found.blanks.push({ end: index + 2, start: textStart });
      index = scanCode(source, index + 2, found, true);
      // The closing brace of the expression is template text again.
      textStart = index - 1;
    } else {
      index += 1;
    }
  }
  found.blanks.push({ end: source.length, start: textStart });
  return source.length;
};

/**
 * Skips a regex literal.
 * @param {string} source - Module source.
 * @param {number} start - Offset of the opening slash.
 * @returns {number|undefined} Offset after the flags, or undefined when the line ends first,
 * so the slash is a division.
 */
const skipRegex = (source, start) => {
  let inClass = false;
  for (let index = start + 1; index < source.length; index += 1) {
    const char = source[index];
    if (char === "\\") {
      index += 1;
    } else if (char === "\n") {
      return undefined;
    } else if (char === "[") {
      inClass = true;
    } else if (char === "]") {
      inClass = false;
    } else if (char === "/" && !inClass) {
      return index + 1 + (/^[a-z]*/u.exec(source.slice(index + 1))?.[0].length ?? 0);
    }
  }
  return undefined;
};

/**
 * Skips a quoted string, which ends at its closing quote or at the end of its line.
 * @param {string} source - Module source.
 * @param {number} start - Offset of the opening quote.
 * @returns {number} Offset after the string.
 */
const skipString = (source, start) => {
  for (let index = start + 1; index < source.length; index += 1) {
    if (source[index] === "\\") {
      index += 1;
    } else if (source[index] === source[start]) {
      return index + 1;
    } else if (source[index] === "\n") {
      return index;
    }
  }
  return source.length;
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

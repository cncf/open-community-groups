import { createHash } from "node:crypto";
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

// Prints a fingerprint of everything that shapes a migrated e2e template database: the files
// under database/migrations (schema, functions and the migration script) and the e2e tern
// configuration. parallel.sh stores it in the comment of the template database it keeps between
// runs (OCG_E2E_REUSE_TEMPLATE=1) and migrates the template again when it changes. The seed is
// left out on purpose: it is loaded into every stack database, never into the template.
//
// It only uses Node built-ins, so it gives the same value on every OS without `sha256sum`.
//
// Usage: template-fingerprint.js

const REPO_DIR = fileURLToPath(new URL("../../..", import.meta.url));
const SCRIPT_PATH = fileURLToPath(import.meta.url);
// Files and folders that shape the template database, relative to the repository root.
export const TEMPLATE_SOURCES = ["database/migrations", "tests/e2e/config/tern.conf"];

/**
 * Prints the fingerprint of the template database sources.
 */
const main = () => {
  console.log(fingerprintSources(REPO_DIR, TEMPLATE_SOURCES));
};

/**
 * Hashes the path and content of every file under the given sources, so adding, removing,
 * renaming or editing a file changes the fingerprint and the order they are read in does not.
 * @param {string} root - Absolute folder the sources are relative to.
 * @param {string[]} sources - Files and folders relative to the root; folders are read
 * recursively.
 * @returns {string} SHA-256 digest in hexadecimal.
 */
export const fingerprintSources = (root, sources) => {
  const hash = createHash("sha256");
  const files = sources
    .flatMap((source) => listFiles(join(root, source)))
    .map((path) => ({ name: relative(root, path).split(sep).join("/"), path }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  // Length-prefix each field so two file lists never produce the same byte stream
  for (const { name, path } of files) {
    const content = readFileSync(path);
    hash.update(`${Buffer.byteLength(name)}:${name}:${content.length}:`);
    hash.update(content);
  }

  return hash.digest("hex");
};

/**
 * Lists a file, or the files of a folder recursively.
 * @param {string} path - Absolute file or folder path.
 * @returns {string[]} Absolute file paths.
 */
const listFiles = (path) => {
  if (statSync(path).isFile()) {
    return [path];
  }
  const entries = readdirSync(path, { recursive: true, withFileTypes: true });

  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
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

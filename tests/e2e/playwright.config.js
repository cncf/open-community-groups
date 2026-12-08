import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

import { bindWorkerToStack, getE2eStacks } from "./stacks.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Isolated stacks for parallel runs; must be bound before the contract below is read.
const stacks = getE2eStacks();
bindWorkerToStack(stacks);

// Base URL used by browser contexts and the optional web server health check.
const baseURL = process.env.OCG_E2E_BASE_URL || "http://127.0.0.1:9001";
// Whether Playwright starts the application server itself.
const shouldStartServer = process.env.OCG_E2E_START_SERVER === "true";
// Whether an already running server is reused instead of booting a new one.
const shouldReuseExistingServer = process.env.OCG_E2E_REUSE_SERVER === "true";
// Command used to start the application server before the suite begins.
const webServerCommand = process.env.OCG_E2E_SERVER_CMD;
// Maximum time to wait for the application server to become reachable.
const webServerTimeout = Number(process.env.OCG_E2E_SERVER_TIMEOUT || 300_000);
// Repository root used as the working directory for the server command.
const webServerCwd = path.resolve(__dirname, "../..");
// Absolute paths under the folder of the boundary suite. A glob such as `boundaries/**` would
// match a folder of that name anywhere in the path, the checkout's included.
const boundariesPattern = new RegExp(
  `^${path.join(__dirname, "boundaries", path.sep).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}`,
  "u",
);
// Reporter summarizing browser-health and navigation-retry annotations; never changes the exit status.
const diagnosticsReporterPath = path.resolve(__dirname, "reporters/diagnostics.js");
// Preflight script that aborts the run unless the server and psql target the same database.
const preflightPath = path.resolve(__dirname, "preflight.js");
// Deterministic browser environment for stable ARIA snapshots, shared by every project.
export const deepUseOverrides = {
  colorScheme: "light",
  locale: "en-US",
  reducedMotion: "reduce",
  timezoneId: "UTC",
};
// Tag that restricts a test to the mobile projects.
const mobileTestPattern = /@mobile/;
// Tag that adds a desktop test to the Firefox and WebKit smoke projects, or a mobile test to the WebKit mobile smoke project.
const smokeTestPattern = /@smoke/;
// Tags that put a phone test on the WebKit mobile smoke project.
const mobileSmokeTestPattern = /(?=.*@mobile)(?=.*@smoke)/;

/**
 * Builds the output folders and reporters of a suite. The default suite keeps Playwright's usual
 * folder names; any other suite adds a suffix to them, so it never empties the folders of a run
 * of the default suite in flight.
 * @param {{ blob?: boolean, suffix?: string }} [options] - Folder name suffix, such as
 *   `-boundaries`, and whether the run writes a blob report instead of the HTML one: CI runs of
 *   the default suite do, since `merge.config.js` merges their shards into one report
 *   (parallel.sh moves the blobs into the run archive with OCG_E2E_RUN_ARCHIVE).
 * @returns {{ outputDir: string, reporter: import("@playwright/test").ReporterDescription[] }}
 *   Folder for artifacts such as traces and screenshots, and the reporters.
 */
export const suiteOutput = ({ blob = Boolean(process.env.CI), suffix = "" } = {}) => ({
  outputDir: path.resolve(__dirname, `test-results${suffix}`),
  reporter: [
    blob
      ? ["blob", { outputDir: path.resolve(__dirname, "blob-report") }]
      : ["html", { open: "never", outputFolder: path.resolve(__dirname, `playwright-report${suffix}`) }],
    ["list"],
    [diagnosticsReporterPath],
  ],
});

const webServer =
  shouldStartServer && webServerCommand
    ? {
        command: webServerCommand,
        cwd: webServerCwd,
        url: baseURL,
        reuseExistingServer: shouldReuseExistingServer,
        timeout: webServerTimeout,
      }
    : undefined;

export default defineConfig({
  testDir: __dirname,
  // Only specs are tests; the `*.test.js` files under scripts/ are `node --test` suites.
  testMatch: ["**/*.spec.js"],
  // The boundary suite has a configuration and a stack of its own (playwright.boundaries.config.js).
  testIgnore: [boundariesPattern],
  // Skip the folders tests/e2e/.gitignore lists while looking for specs: another run may be
  // writing to and emptying its results folder, and a folder that vanishes mid-walk fails the run.
  respectGitIgnore: true,
  globalSetup: preflightPath,
  // Each worker owns a stack and every test owns the rows it changes, so the tests of one file can
  // run on different stacks.
  fullyParallel: true,
  // Tests share their stack's database, so each worker needs a stack of its own.
  workers: Math.max(stacks.length, 1),
  // Fail CI runs that would silently skip tests because of a stray test.only.
  forbidOnly: !!process.env.CI,
  retries: 0,
  expect: {
    // ARIA snapshot files (`toMatchAriaSnapshot({ name })`) sit next to their spec and are shared
    // by every project, so a desktop and a mobile test can match the same file.
    toMatchAriaSnapshot: { pathTemplate: "{testFileDir}/{testFileName}-snapshots/{arg}{ext}" },
  },
  ...suiteOutput(),
  use: {
    baseURL,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    // Failure traces already hold the page snapshots; videos only slow the runs down.
    video: "off",
  },
  projects: [
    {
      name: "firefox-smoke",
      grep: smokeTestPattern,
      grepInvert: mobileTestPattern,
      use: { ...devices["Desktop Firefox"], ...deepUseOverrides },
    },
    {
      name: "webkit-smoke",
      grep: smokeTestPattern,
      grepInvert: mobileTestPattern,
      use: { ...devices["Desktop Safari"], ...deepUseOverrides },
    },
    {
      name: "webkit-mobile-smoke",
      grep: mobileSmokeTestPattern,
      use: { ...devices["iPhone 12"], ...deepUseOverrides },
    },
    {
      name: "chromium-deep",
      grepInvert: mobileTestPattern,
      use: { ...devices["Desktop Chrome"], ...deepUseOverrides },
    },
    {
      name: "chromium-mobile-deep",
      grep: mobileTestPattern,
      // The iPhone device descriptor defaults to WebKit; keep the deep suite on Chromium.
      use: { ...devices["iPhone 12"], browserName: "chromium", ...deepUseOverrides },
    },
  ],
  webServer,
});

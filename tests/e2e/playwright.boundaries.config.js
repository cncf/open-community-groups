import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

import baseConfig, { deepUseOverrides, suiteOutput } from "./playwright.config.js";

// Configuration of the boundary suite (./boundaries): specs that need a stack shaped differently
// from the default one, with enforced rate limits, and the redirector and an SMTP capture server
// next to the server. `just e2e-tests-boundaries` starts that stack and runs this configuration;
// the suite's preflight refuses to run without it. Everything not set here comes from
// playwright.config.js, which also binds the worker to the stack.

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  ...baseConfig,
  testDir: path.resolve(__dirname, "boundaries"),
  testIgnore: [],
  globalSetup: path.resolve(__dirname, "boundaries/preflight.js"),
  // The specs exhaust rate limits and read the redirector, both shared by the whole stack, and
  // the fixtures clean up on the assumption that no other test uses the database.
  fullyParallel: false,
  workers: 1,
  // One run that nothing merges, so CI keeps the HTML report too.
  ...suiteOutput({ blob: false, suffix: "-boundaries" }),
  projects: [
    {
      name: "chromium-boundaries",
      use: { ...devices["Desktop Chrome"], ...deepUseOverrides },
    },
  ],
});

import preflight, { waitForServerReadiness } from "../preflight.js";
import { getE2eStacks } from "../stacks.js";
import { REDIRECTOR_URL, RUN_DIR } from "./stack.js";

// Global setup of the boundary suite: the checks of the default preflight, plus the stack only
// `just e2e-tests-boundaries` starts. The launcher does not wait for the redirector, so its
// readiness is checked here.

/**
 * Verifies the boundary stack before any test runs.
 * @param {import("@playwright/test").FullConfig} config - Resolved config, including `--workers`.
 * @returns {Promise<void>} Resolves when the stack passes; throws with diagnostics otherwise.
 */
const boundariesPreflight = async (config) => {
  if (getE2eStacks().length !== 1 || !REDIRECTOR_URL || !RUN_DIR) {
    throw new Error(
      "E2E preflight failed: the boundary suite needs a stack of its own. Run it with `just e2e-tests-boundaries`.",
    );
  }

  await preflight(config);

  try {
    await waitForServerReadiness(REDIRECTOR_URL, "redirector");
  } catch (error) {
    throw new Error(`${error.message}; see ${RUN_DIR}/services.log`, { cause: error });
  }
};

export default boundariesPreflight;

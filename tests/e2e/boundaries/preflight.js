import { connect } from "node:net";

import preflight, { waitForServerReadiness, waitUntilReady } from "../preflight.js";
import { getE2eStacks } from "../stacks.js";
import { REDIRECTOR_URL, RUN_DIR, SMTP_ADDR } from "./stack.js";

// Global setup of the boundary suite: the checks of the default preflight, plus the stack only
// `just e2e-tests-boundaries` starts. The launcher does not wait for the redirector or the SMTP
// capture server, so their readiness is checked here.

// Time a listener on the SMTP port gets to greet a client before the attempt fails.
const SMTP_GREETING_TIMEOUT_MS = 2_000;

/**
 * Verifies the boundary stack before any test runs.
 * @param {import("@playwright/test").FullConfig} config - Resolved config, including `--workers`.
 * @returns {Promise<void>} Resolves when the stack passes; throws with diagnostics otherwise.
 */
const boundariesPreflight = async (config) => {
  if (getE2eStacks().length !== 1 || !REDIRECTOR_URL || !RUN_DIR || !SMTP_ADDR) {
    throw new Error(
      "E2E preflight failed: the boundary suite needs a stack of its own. Run it with `just e2e-tests-boundaries`.",
    );
  }

  await preflight(config);

  try {
    await waitForServerReadiness(REDIRECTOR_URL, "redirector");
    await waitUntilReady(`SMTP capture server at ${SMTP_ADDR}`, checkSmtpGreeting);
  } catch (error) {
    throw new Error(`${error.message}; see ${RUN_DIR}/services.log`, { cause: error });
  }
};

/**
 * Connects to the SMTP capture server and checks the greeting it sends.
 * @returns {Promise<void>} Resolves on a `220` greeting; rejects when the connection fails,
 *   closes first, stays silent or the server says anything else.
 */
const checkSmtpGreeting = () =>
  new Promise((resolve, reject) => {
    const { hostname, port } = new URL(`smtp://${SMTP_ADDR}`);
    const socket = connect({ host: hostname, port: Number(port) });
    let greeting = "";

    socket.setEncoding("latin1");
    socket.setTimeout(SMTP_GREETING_TIMEOUT_MS, () => {
      socket.destroy(new Error("no greeting in time"));
    });
    socket.on("data", (chunk) => {
      // The line may arrive in pieces.
      greeting += chunk;
      if (!greeting.includes("\r\n")) {
        return;
      }
      socket.destroy();
      if (greeting.startsWith("220 ")) {
        resolve();
      } else {
        reject(new Error(`unexpected greeting: ${greeting.trim()}`));
      }
    });
    socket.once("error", reject);
    socket.once("close", () => reject(new Error("connection closed before the greeting")));
  });

export default boundariesPreflight;

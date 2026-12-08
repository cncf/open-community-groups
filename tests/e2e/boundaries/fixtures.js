import { randomBytes } from "node:crypto";

import { test as base, expect } from "../fixtures.js";

// Fixtures of the boundary suite: the shared ones, with every test acting as a client of its own.

/**
 * Builds an address no other test uses: a random /64, the size of the network the rate limiter
 * keys IPv6 clients by, of the IPv6 documentation range. The server warns about clients with
 * internal addresses, which that range is not.
 * @returns {string} IPv6 address.
 */
const uniqueClientAddress = () => {
  const network = randomBytes(4).toString("hex");

  return `2001:db8:${network.slice(0, 4)}:${network.slice(4)}::1`;
};

export const test = base.extend({
  // The boundary server limits requests per client address and reads it from X-Forwarded-For
  // (config/server-boundaries.yml). Every browser context of a test, the ones `browser.newContext()`
  // opens included (Playwright gives them the test's options), and its `request` fixture send
  // the same new address, so a test shares its budgets with no other test or repetition, while
  // its own requests add up.
  extraHTTPHeaders: async ({}, use) => {
    await use({ "x-forwarded-for": uniqueClientAddress() });
  },
});

export { expect };

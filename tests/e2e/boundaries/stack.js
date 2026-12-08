import { join } from "node:path";

// What `just e2e-tests-boundaries` (scripts/boundaries.sh and parallel.sh) starts besides the
// server, as told to the suite through its environment. The values are empty when the suite is
// started any other way, which its preflight refuses.

/** Folder of the run, which the launcher keeps until the next one. */
export const RUN_DIR = process.env.OCG_E2E_RUN_DIR ?? "";

/** Events whose page views boundaries/activity-probe.js checks once the server has stopped. */
export const ACTIVITY_PROBES_FILE = join(RUN_DIR, "activity-probes.jsonl");

/** Base URL the redirector sends known legacy paths to; its host sets the redirector hosts. */
export const REDIRECT_BASE_URL = process.env.OCG_E2E_REDIRECT_BASE_URL ?? "";

/** Host suffix of the redirector: a community answers on `<name>.<suffix>`. */
export const REDIRECT_HOST_SUFFIX = REDIRECT_BASE_URL
  ? `redirects.${new URL(REDIRECT_BASE_URL).hostname}`
  : "";

/** URL the redirector listens on. */
export const REDIRECTOR_URL = process.env.OCG_E2E_REDIRECTOR_ADDR
  ? `http://${process.env.OCG_E2E_REDIRECTOR_ADDR}`
  : "";

/** Address (`host:port`) of the SMTP capture server the server delivers its emails to. */
export const SMTP_ADDR = process.env.OCG_E2E_SMTP_ADDR ?? "";

/** Messages boundaries/smtp-capture.js accepted, which boundaries/mailbox.js reads. */
export const SMTP_MESSAGES_FILE = join(RUN_DIR, "smtp-messages.jsonl");

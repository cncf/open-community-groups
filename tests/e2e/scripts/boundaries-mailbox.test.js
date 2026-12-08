import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { parseMessage, readEmails } from "../boundaries/mailbox.js";

// The boundary suite reads the emails the server delivered with boundaries/mailbox.js, which
// parses them as sent. These cases build messages the way the server's mailer encodes them.

/**
 * Joins the lines of a message the way SMTP carries them.
 * @param {string[]} lines - Header and body lines.
 * @returns {string} Message text.
 */
const message = (lines) => lines.join("\r\n");

test("parseMessage reads the subject and the quoted-printable body of a single-part message", () => {
  const raw = message([
    "From: Test <noreply@test.com>",
    "Subject: Reset your password",
    "Content-Type: text/html; charset=utf-8",
    "Content-Transfer-Encoding: quoted-printable",
    "",
    '<a href=3D"http://127.0.0.1:9301/reset-password/abc">Caf=C3=A9, a long l=',
    "ine</a>",
  ]);

  assert.deepEqual(parseMessage(raw), {
    attachments: [],
    html: '<a href="http://127.0.0.1:9301/reset-password/abc">Café, a long line</a>',
    subject: "Reset your password",
  });
});

test("parseMessage reads the body and the attachments of a multipart message", () => {
  const calendar = "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n";
  const raw = message([
    "Subject: [Group] Welcome to the event",
    "Content-Type: multipart/mixed;",
    ' boundary="edge"',
    "",
    "--edge",
    "Content-Type: text/html; charset=utf-8",
    "Content-Transfer-Encoding: 7bit",
    "",
    "<p>Welcome</p>",
    "--edge",
    "Content-Type: text/calendar; charset=utf-8",
    "Content-Disposition: Attachment;",
    ' filename*0="event-a-long-";',
    ' filename*1="slug.ics"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(calendar).toString("base64"),
    "--edge--",
    "",
  ]);

  assert.deepEqual(parseMessage(raw), {
    attachments: [{ content: calendar, contentType: "text/calendar", filename: "event-a-long-slug.ics" }],
    html: "<p>Welcome</p>",
    subject: "[Group] Welcome to the event",
  });
});

test("parseMessage decodes a subject with encoded words", () => {
  const raw = message([
    "Subject: =?utf-8?b?W0NhZsOpXQ==?=",
    " =?utf-8?q?_Welcome_to_the_=C3=A9vent?=",
    "Content-Type: text/plain",
    "",
    "Hello",
  ]);

  assert.deepEqual(parseMessage(raw), {
    attachments: [],
    html: "",
    subject: "[Café] Welcome to the évent",
  });
});

test("readEmails lists the emails of a recipient from the complete lines of the messages file", () => {
  const folder = mkdtempSync(join(tmpdir(), "ocg-mailbox-test-"));
  const file = join(folder, "smtp-messages.jsonl");
  const stored = {
    from: "noreply@test.com",
    raw: message(["Subject: Hello", "Content-Type: text/html", "", "<p>Hi</p>"]),
    recipients: ["user@example.com"],
  };

  // A message for someone else, which is not even parsed, and a line still being written.
  const other = { from: "noreply@test.com", raw: "", recipients: ["other@example.com"] };
  const partial = '{"from":"noreply@test.com","raw":"Subj';

  try {
    writeFileSync(file, `${JSON.stringify(other)}\n${JSON.stringify(stored)}\n${partial}`);

    assert.deepEqual(readEmails("user@example.com", file), [
      {
        attachments: [],
        from: "noreply@test.com",
        html: "<p>Hi</p>",
        recipients: ["user@example.com"],
        subject: "Hello",
      },
    ]);
    assert.deepEqual(readEmails("user@example.com", join(folder, "missing.jsonl")), []);
  } finally {
    rmSync(folder, { force: true, recursive: true });
  }
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { connect as connectTls } from "node:tls";

import { createCaptureServer } from "../boundaries/smtp-capture.js";

// The boundary suite takes a captured email as proof that the server sent it, with its
// credentials, over TLS. These cases hold the SMTP capture server (boundaries/smtp-capture.js) to
// that: what it refuses before STARTTLS and before authentication, and that it stores a message
// as sent however the bytes arrive. They need `openssl` for a throwaway certificate, like the
// suite itself.

// Credentials of AUTH PLAIN: an empty identity, a username and a password.
const CREDENTIALS = Buffer.from("\0user\0password").toString("base64");

let certificate;
let folder;

/**
 * Wraps a connection to send commands and read the replies to them.
 * @param {import("node:net").Socket} socket - Connection, plaintext or encrypted.
 * @returns {{
 *   read: () => Promise<string>,
 *   send: (text: string) => Promise<string>,
 *   write: (text: string) => void
 * }} `read` resolves with the next complete reply (every line of it), one reader at a time;
 *   `write` sends text, and `send` writes text and reads the reply to it.
 */
const converse = (socket) => {
  let buffered = "";
  let waiting = null;

  // A reply ends with the first line whose code is followed by a space.
  const deliver = () => {
    const reply = buffered.match(/^(?:\d{3}-.*\r\n)*\d{3} .*\r\n/u)?.[0];
    if (reply && waiting) {
      buffered = buffered.slice(reply.length);
      const resolve = waiting;
      waiting = null;
      resolve(reply);
    }
  };
  const read = () =>
    new Promise((resolve) => {
      waiting = resolve;
      deliver();
    });

  socket.setEncoding("latin1");
  socket.on("data", (chunk) => {
    buffered += chunk;
    deliver();
  });

  return {
    read,
    send: (text) => {
      socket.write(text);

      return read();
    },
    write: (text) => {
      socket.write(text);
    },
  };
};

/**
 * Starts a capture server and connects to it, up to its greeting.
 * @param {import("node:test").TestContext} t - Test, which closes both when it ends.
 * @returns {Promise<{
 *   client: ReturnType<typeof converse>,
 *   messagesFile: string,
 *   socket: import("node:net").Socket
 * }>} Session in plaintext, and the file the server stores messages in.
 */
const openSession = async (t) => {
  const messagesFile = join(folder, `${t.name.replaceAll(/\W+/gu, "-")}.jsonl`);
  const server = createCaptureServer({ ...certificate, messagesFile });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const socket = connect(server.address().port, "127.0.0.1");
  t.after(() => {
    socket.destroy();
    server.close();
  });

  const client = converse(socket);
  assert.match(await client.read(), /^220 /u);

  return { client, messagesFile, socket };
};

/**
 * Upgrades a session with STARTTLS.
 * @param {{ client: ReturnType<typeof converse>, socket: import("node:net").Socket }} session -
 *   Session in plaintext.
 * @returns {Promise<ReturnType<typeof converse>>} The session over TLS.
 */
const startTls = async ({ client, socket }) => {
  assert.match(await client.send("STARTTLS\r\n"), /^220 /u);
  socket.removeAllListeners("data");

  // The certificate is signed by no authority; these cases are about what follows the upgrade.
  const encrypted = connectTls({ rejectUnauthorized: false, socket });
  await new Promise((resolve, reject) => {
    encrypted.once("secureConnect", resolve);
    encrypted.once("error", reject);
  });

  return converse(encrypted);
};

before(() => {
  folder = mkdtempSync(join(tmpdir(), "ocg-smtp-capture-test-"));
  const paths = { cert: join(folder, "server.crt"), key: join(folder, "server.key") };
  const options = "req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost";
  execFileSync("openssl", [...options.split(" "), "-keyout", paths.key, "-out", paths.cert], {
    stdio: "pipe",
  });
  certificate = { cert: readFileSync(paths.cert, "utf8"), key: readFileSync(paths.key, "utf8") };
});

after(() => {
  rmSync(folder, { force: true, recursive: true });
});

test("the capture server accepts nothing but STARTTLS before the connection is encrypted", async (t) => {
  const { client, messagesFile } = await openSession(t);

  assert.equal(await client.send("EHLO client\r\n"), "250-localhost\r\n250 STARTTLS\r\n");
  assert.match(await client.send(`AUTH PLAIN ${CREDENTIALS}\r\n`), /^530 .*STARTTLS/u);
  assert.match(await client.send("MAIL FROM:<sender@example.com>\r\n"), /^530 .*STARTTLS/u);
  assert.match(await client.send("RCPT TO:<user@example.com>\r\n"), /^530 .*STARTTLS/u);
  assert.match(await client.send("DATA\r\n"), /^530 .*STARTTLS/u);
  assert.equal(existsSync(messagesFile), false);
});

test("the capture server accepts no message before the client has authenticated", async (t) => {
  const session = await openSession(t);
  const client = await startTls(session);

  assert.equal(await client.send("EHLO client\r\n"), "250-localhost\r\n250 AUTH PLAIN\r\n");
  assert.match(await client.send("MAIL FROM:<sender@example.com>\r\n"), /^530 .*Authentication/u);
  assert.match(await client.send("DATA\r\n"), /^530 .*Authentication/u);
  assert.match(await client.send("AUTH LOGIN\r\n"), /^504 /u);
  assert.match(await client.send("AUTH PLAIN\r\n"), /^504 /u);
  assert.match(await client.send("MAIL FROM:<sender@example.com>\r\n"), /^530 .*Authentication/u);

  // Authenticated, a message still needs a recipient.
  assert.match(await client.send(`AUTH PLAIN ${CREDENTIALS}\r\n`), /^235 /u);
  assert.match(await client.send("MAIL FROM:<sender@example.com>\r\n"), /^250 /u);
  assert.match(await client.send("DATA\r\n"), /^503 /u);
  assert.equal(existsSync(session.messagesFile), false);
});

test("the capture server stores each message as sent, with its envelope", async (t) => {
  const session = await openSession(t);
  const client = await startTls(session);
  await client.send("EHLO client\r\n");
  await client.send(`AUTH PLAIN ${CREDENTIALS}\r\n`);

  // Send a message whose end arrives in two pieces, with the next command right behind it. A
  // line of a message that starts with a dot is sent with one more.
  assert.match(await client.send("MAIL FROM:<sender@example.com>\r\n"), /^250 /u);
  assert.match(await client.send("RCPT TO:<first@example.com>\r\n"), /^250 /u);
  assert.match(await client.send("RCPT TO:<second@example.com>\r\n"), /^250 /u);
  assert.match(await client.send("DATA\r\n"), /^354 /u);
  client.write("Subject: Hello\r\n\r\n..hidden\r\nlast line\r\n.");
  client.write("\r\nNOOP\r\n");
  assert.match(await client.read(), /^250 .*accepted/u);
  assert.match(await client.read(), /^250 /u);

  // Send an empty message to another recipient in the same session.
  assert.match(await client.send("MAIL FROM:<other@example.com>\r\n"), /^250 /u);
  assert.match(await client.send("RCPT TO:<third@example.com>\r\n"), /^250 /u);
  assert.match(await client.send("DATA\r\n"), /^354 /u);
  assert.match(await client.send(".\r\n"), /^250 .*accepted/u);

  const stored = readFileSync(session.messagesFile, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(stored, [
    {
      from: "sender@example.com",
      raw: "Subject: Hello\r\n\r\n.hidden\r\nlast line\r\n",
      recipients: ["first@example.com", "second@example.com"],
    },
    { from: "other@example.com", raw: "", recipients: ["third@example.com"] },
  ]);
});

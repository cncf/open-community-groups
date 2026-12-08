#!/usr/bin/env node
import { appendFileSync, realpathSync } from "node:fs";
import { createServer } from "node:net";
import { createSecureContext, TLSSocket } from "node:tls";
import { fileURLToPath } from "node:url";

import { RUN_DIR, SMTP_ADDR, SMTP_MESSAGES_FILE } from "./stack.js";

// SMTP server of the boundary stack: it accepts every message the server delivers and appends
// it to smtp-messages.jsonl in the run folder, where boundaries/mailbox.js reads it.
// boundaries/services.sh starts it, and scripts/boundaries.sh creates its certificate and makes
// the server trust the authority that signed it (email.smtp.ca_cert).
//
// Before the connection is encrypted it accepts nothing but STARTTLS, and before the client has
// authenticated it accepts no message, so a captured message was sent, with the credentials,
// over a TLS session the client accepted. Any credentials are accepted. What a client refuses
// (an untrusted certificate, another host name, no STARTTLS) is covered by the sender's own tests
// (ocg-server/src/services/notifications/tests.rs).
//
// Each line of the file is `{ from, raw, recipients }`: the envelope addresses and the message
// as sent, one character per byte.

const { OCG_E2E_SMTP_TLS_CERT: TLS_CERT, OCG_E2E_SMTP_TLS_KEY: TLS_KEY } = process.env;
const LINE_END = "\r\n";
// What ends a message after DATA: a line holding one dot.
const MESSAGE_END = `${LINE_END}.${LINE_END}`;

/**
 * Creates the SMTP capture server, which is not listening yet.
 * @param {{ cert: string, key: string, messagesFile: string }} options - Certificate and key
 *   offered on STARTTLS, in PEM, and the file accepted messages are appended to.
 * @returns {import("node:net").Server} Server.
 */
export const createCaptureServer = ({ cert, key, messagesFile }) => {
  const secureContext = createSecureContext({ cert, key });

  return createServer((socket) => serve(socket, { messagesFile, secureContext }));
};

/**
 * Reads the address of a `MAIL FROM:<address>` or `RCPT TO:<address>` argument.
 * @param {string} argument - Command argument, with any parameters after the address.
 * @returns {string} Address, empty when the argument has none.
 */
const readAddress = (argument) => argument.match(/<([^>]*)>/u)?.[1] ?? "";

/**
 * Serves one client until it quits or disconnects.
 * @param {import("node:net").Socket} socket - Accepted connection.
 * @param {{ messagesFile: string, secureContext: import("node:tls").SecureContext }} options -
 *   File accepted messages are appended to, and the certificate offered on STARTTLS.
 * @returns {void}
 */
const serve = (socket, { messagesFile, secureContext }) => {
  // What the session reads and writes: the socket, then its TLS wrapper.
  let connection = socket;
  let authenticated = false;
  let encrypted = false;
  let buffered = "";
  let envelope = { from: "", recipients: [] };
  let readingMessage = false;

  const reply = (line) => connection.write(`${line}${LINE_END}`);

  const authenticate = (argument) => {
    // The mechanism the server's mailer uses, with the credentials in the command itself.
    const [mechanism = "", credentials] = argument.split(" ");

    if (mechanism.toUpperCase() === "PLAIN" && credentials) {
      authenticated = true;
      reply("235 2.7.0 Authentication successful");
    } else {
      reply("504 5.5.4 Only AUTH PLAIN with an initial response is supported");
    }
  };

  const greet = () => {
    reply("250-localhost");
    reply(encrypted ? "250 AUTH PLAIN" : "250 STARTTLS");
  };

  const startTls = () => {
    if (encrypted) {
      reply("503 5.5.1 TLS already active");
      return;
    }

    // Answer in plaintext, then hand the socket over to TLS with nothing left to read.
    reply("220 2.0.0 Ready to start TLS");
    socket.removeAllListeners("data");
    connection = new TLSSocket(socket, { isServer: true, secureContext });
    encrypted = true;
    buffered = "";
    listen();
  };

  const storeMessage = (data) => {
    // A line of the message that starts with a dot arrives with one more (RFC 5321, 4.5.2).
    const raw = data.replace(/^\./gmu, "");
    appendFileSync(messagesFile, `${JSON.stringify({ ...envelope, raw })}\n`);
    console.log(`captured a message for ${envelope.recipients.join(", ")}`);
    envelope = { from: "", recipients: [] };
    reply("250 2.0.0 Message accepted");
  };

  // Commands by verb, with what the session must have done before each is accepted.
  const commands = new Map([
    ["AUTH", { run: authenticate, needsTls: true }],
    [
      "DATA",
      {
        needsAuthentication: true,
        run: () => {
          if (envelope.recipients.length === 0) {
            reply("503 5.5.1 RCPT first");
            return;
          }
          readingMessage = true;
          reply("354 End data with <CR><LF>.<CR><LF>");
        },
      },
    ],
    ["EHLO", { run: greet }],
    ["HELO", { run: greet }],
    [
      "MAIL",
      {
        needsAuthentication: true,
        run: (argument) => {
          envelope = { from: readAddress(argument), recipients: [] };
          reply("250 2.1.0 OK");
        },
      },
    ],
    ["NOOP", { run: () => reply("250 2.0.0 OK") }],
    [
      "QUIT",
      {
        run: () => {
          reply("221 2.0.0 Bye");
          connection.end();
        },
      },
    ],
    [
      "RCPT",
      {
        needsAuthentication: true,
        run: (argument) => {
          envelope.recipients.push(readAddress(argument));
          reply("250 2.1.5 OK");
        },
      },
    ],
    [
      "RSET",
      {
        run: () => {
          envelope = { from: "", recipients: [] };
          reply("250 2.0.0 OK");
        },
      },
    ],
    ["STARTTLS", { run: startTls }],
  ]);

  const handleCommand = (line) => {
    const [verb, ...argument] = line.split(" ");
    const command = commands.get(verb.toUpperCase());

    if (!command) {
      reply("502 5.5.2 Command not recognized");
    } else if ((command.needsTls || command.needsAuthentication) && !encrypted) {
      reply("530 5.7.0 Must issue a STARTTLS command first");
    } else if (command.needsAuthentication && !authenticated) {
      reply("530 5.7.0 Authentication required");
    } else {
      command.run(argument.join(" "));
    }
  };

  const handleData = (chunk) => {
    buffered += chunk;

    for (;;) {
      if (readingMessage) {
        // An empty message is its end alone, so the end is looked for from the line before.
        const end = `${LINE_END}${buffered}`.indexOf(MESSAGE_END);
        if (end === -1) {
          return;
        }
        const data = buffered.slice(0, end);
        buffered = buffered.slice(end + MESSAGE_END.length - LINE_END.length);
        readingMessage = false;
        storeMessage(data);
        continue;
      }

      const end = buffered.indexOf(LINE_END);
      if (end === -1) {
        return;
      }
      const line = buffered.slice(0, end);
      buffered = buffered.slice(end + LINE_END.length);
      handleCommand(line);
    }
  };

  const listen = () => {
    // One character per byte, so a message is stored as sent whatever its encoding.
    connection.setEncoding("latin1");
    connection.on("data", handleData);
    // A client that rejects the certificate or drops the connection ends its own session only.
    connection.on("error", () => connection.destroy());
  };

  listen();
  reply("220 localhost ESMTP OCG e2e capture");
};

// Run the server when executed, not when a test imports the module.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!RUN_DIR || !SMTP_ADDR || !TLS_CERT || !TLS_KEY) {
    console.error("error: smtp-capture.js runs as a service of just e2e-tests-boundaries");
    process.exit(1);
  }

  // The launcher stops the services with SIGINT, and open connections would keep the process
  // alive.
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => process.exit(0));
  }

  const { hostname, port } = new URL(`smtp://${SMTP_ADDR}`);
  createCaptureServer({ cert: TLS_CERT, key: TLS_KEY, messagesFile: SMTP_MESSAGES_FILE }).listen(
    Number(port),
    hostname,
    () => {
      console.log(`SMTP capture server listening on ${SMTP_ADDR}`);
    },
  );
}

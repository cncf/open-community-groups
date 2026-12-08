import { existsSync, readFileSync } from "node:fs";

import { SMTP_MESSAGES_FILE } from "./stack.js";

// Reads the emails the boundary server delivered. boundaries/smtp-capture.js appends every
// message it accepts to smtp-messages.jsonl in the run folder, as sent; this module parses them
// into what a mail client would show: the subject, the HTML body and the attachments.

/**
 * @typedef {object} Email
 * @property {Array<{ content: string, contentType: string, filename: string }>} attachments -
 *   Attached files, decoded as text.
 * @property {string} from - Envelope sender.
 * @property {string} html - HTML body, empty when the message has none.
 * @property {string[]} recipients - Envelope recipients.
 * @property {string} subject - Decoded subject.
 */

/**
 * Lists the emails delivered to an address so far, oldest first. The other messages are not
 * parsed, so one this module cannot read only fails the test it belongs to.
 * @param {string} to - Recipient address.
 * @param {string} [file] - Messages file of the capture server.
 * @returns {Email[]} Parsed emails.
 */
export const readEmails = (to, file = SMTP_MESSAGES_FILE) => {
  if (!existsSync(file)) {
    return [];
  }

  // The capture server may be writing the last line, which then has no line end yet.
  return readFileSync(file, "utf8")
    .split("\n")
    .slice(0, -1)
    .map((line) => JSON.parse(line))
    .filter(({ recipients }) => recipients.includes(to))
    .map(({ from, raw, recipients }) => ({ from, recipients, ...parseMessage(raw) }));
};

/**
 * Parses a message into its subject, HTML body and attachments.
 * @param {string} raw - Message as sent, one character per byte.
 * @returns {Pick<Email, "attachments" | "html" | "subject">} Parsed content.
 */
export const parseMessage = (raw) => {
  const message = parseEntity(raw);
  const leaves = listLeaves(message);
  const isAttachment = ({ headers }) => readHeaderValue(headers.get("content-disposition")) === "attachment";
  const body = leaves.find(
    (leaf) => !isAttachment(leaf) && readHeaderValue(leaf.headers.get("content-type")) === "text/html",
  );

  return {
    attachments: leaves.filter(isAttachment).map((leaf) => ({
      content: decodeBody(leaf).toString("utf8"),
      contentType: readHeaderValue(leaf.headers.get("content-type")),
      filename: readHeaderParameter(leaf.headers.get("content-disposition"), "filename"),
    })),
    html: body ? decodeBody(body).toString("utf8") : "",
    subject: decodeEncodedWords(message.headers.get("subject") ?? ""),
  };
};

/**
 * Decodes the body of an entity from its transfer encoding.
 * @param {{ body: string, headers: Map<string, string> }} entity - Entity without parts.
 * @returns {Buffer} Decoded bytes.
 */
const decodeBody = ({ body, headers }) => {
  switch ((headers.get("content-transfer-encoding") ?? "").toLowerCase()) {
    case "base64":
      return Buffer.from(body, "base64");
    case "quoted-printable":
      return decodeQuotedPrintable(body);
    default:
      return Buffer.from(body, "latin1");
  }
};

/**
 * Decodes the encoded words of a header (RFC 2047), such as a subject with non-ASCII characters.
 * @param {string} value - Header value.
 * @returns {string} Value with every encoded word replaced by its text.
 */
const decodeEncodedWords = (value) =>
  value
    // White space between two encoded words only separates them.
    .replace(/(\?=)\s+(?==\?)/gu, "$1")
    .replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/giu, (_word, charset, encoding, text) => {
      const bytes =
        encoding.toLowerCase() === "b"
          ? Buffer.from(text, "base64")
          : decodeQuotedPrintable(text.replaceAll("_", " "));

      return new TextDecoder(charset).decode(bytes);
    });

/**
 * Decodes quoted-printable text: `=XX` is a byte and `=` at the end of a line joins it to the next.
 * @param {string} text - Encoded text.
 * @returns {Buffer} Decoded bytes.
 */
const decodeQuotedPrintable = (text) =>
  Buffer.from(
    text
      .replace(/=\r?\n/gu, "")
      .replace(/=([0-9a-f]{2})/giu, (_match, hex) => String.fromCharCode(Number.parseInt(hex, 16))),
    "latin1",
  );

/**
 * Lists the entities of a message that hold content, in order: the message itself, or the
 * parts of its multipart entities.
 * @param {{ body: string, headers: Map<string, string>, parts: object[] }} entity - Entity.
 * @returns {Array<{ body: string, headers: Map<string, string> }>} Entities without parts.
 */
const listLeaves = (entity) => (entity.parts.length > 0 ? entity.parts.flatMap(listLeaves) : [entity]);

/**
 * Parses an entity: a message or one part of a multipart entity.
 * @param {string} raw - Headers, an empty line and the body.
 * @returns {{ body: string, headers: Map<string, string>, parts: object[] }} Headers by
 *   lowercase name (the first of each), the body, and the parts of a multipart entity.
 */
const parseEntity = (raw) => {
  const separator = raw.indexOf("\r\n\r\n");
  const head = separator === -1 ? raw : raw.slice(0, separator);
  const body = separator === -1 ? "" : raw.slice(separator + 4);
  const headers = new Map();

  // A line that starts with white space continues the header before it.
  for (const line of head.replace(/\r\n(?=[ \t])/gu, "").split("\r\n")) {
    const colon = line.indexOf(":");
    const name = line.slice(0, colon).toLowerCase();
    if (colon > 0 && !headers.has(name)) {
      headers.set(name, line.slice(colon + 1).trim());
    }
  }

  const contentType = headers.get("content-type");
  const boundary = readHeaderParameter(contentType, "boundary");
  if (!readHeaderValue(contentType).startsWith("multipart/") || !boundary) {
    return { body, headers, parts: [] };
  }

  // The parts sit between the boundary lines; what precedes the first and follows the closing
  // one is not content.
  const parts = `\r\n${body}`
    .split(`\r\n--${boundary}--`)[0]
    .split(`\r\n--${boundary}\r\n`)
    .slice(1)
    .map(parseEntity);

  return { body, headers, parts };
};

/**
 * Reads a parameter of a structured header, such as the `boundary` of a content type. A long
 * value may come in numbered sections (`name*0`, `name*1`, ..., RFC 2231), which are joined.
 * The encoded form of those sections (`name*0*`, for text outside ASCII) is not read: the
 * parameters the suite reads, boundaries and file names built from slugs, are ASCII.
 * @param {string|undefined} header - Header value.
 * @param {string} name - Parameter name, in lowercase.
 * @returns {string} Parameter value without quotes, empty when missing.
 */
const readHeaderParameter = (header, name) => {
  const parameters = new Map(
    [...(header ?? "").matchAll(/;\s*([^=;\s]+)=(?:"([^"]*)"|([^;\s]*))/gu)].map(([, key, quoted, plain]) => [
      key.toLowerCase(),
      quoted ?? plain,
    ]),
  );
  if (parameters.has(name)) {
    return parameters.get(name);
  }

  let value = "";
  for (let section = 0; parameters.has(`${name}*${section}`); section += 1) {
    value += parameters.get(`${name}*${section}`);
  }

  return value;
};

/**
 * Reads the value of a structured header without its parameters, in lowercase.
 * @param {string|undefined} header - Header value.
 * @returns {string} Value, such as `text/html`; empty when the header is missing.
 */
const readHeaderValue = (header) => (header ?? "").split(";")[0].trim().toLowerCase();

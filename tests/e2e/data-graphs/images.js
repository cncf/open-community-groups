import { randomUUID } from "node:crypto";

import { queryE2eDatabase, queryE2eDatabaseRows, sqlString, sqlUuid } from "../database.js";
import { TEST_STORED_IMAGE_FILE_NAME } from "../seed.js";
import { shortId } from "../utils.js";

/**
 * Deletes the images a user uploaded, which keep the user from being deleted. Run it before
 * `cleanupTemporaryUser` for a temporary user that uploaded through the browser.
 * @param {string} userId - Owned user.
 * @returns {void}
 */
export const cleanupImagesCreatedBy = (userId) => {
  queryE2eDatabase(`delete from images where created_by = ${sqlUuid(userId)};`);
};

/**
 * Deletes a stored image. Delete the rows that reference it first.
 * @param {{ fileName: string }} image - Image created by `setupStoredImage`.
 */
export const cleanupStoredImage = ({ fileName }) => {
  queryE2eDatabase(`delete from images where file_name = ${sqlString(fileName)};`);
};

/**
 * Stores a PNG under a new file name in the database image provider, with the bytes of a seeded
 * image and nothing referencing it. Throws when the seeded image is missing. Release it with
 * `cleanupStoredImage`.
 * @param {{ sourceFileName?: string }} [options] - Seeded image whose bytes are copied, the host
 *   badge image (`TEST_STORED_IMAGE_FILE_NAME`) by default.
 * @returns {{ fileName: string }} Stored file name, served at `/images/{fileName}`.
 */
export const setupStoredImage = ({ sourceFileName = TEST_STORED_IMAGE_FILE_NAME } = {}) => {
  const fileName = `e2e-stored-${shortId(randomUUID())}.png`;

  const rows = queryE2eDatabaseRows(`
    insert into images (file_name, content_type, created_by, data)
    select ${sqlString(fileName)}, content_type, created_by, data
    from images
    where file_name = ${sqlString(sourceFileName)}
    returning file_name;
  `);
  if (rows.length !== 1) {
    throw new Error(`setupStoredImage: seeded image ${sourceFileName} was not found`);
  }

  return { fileName };
};

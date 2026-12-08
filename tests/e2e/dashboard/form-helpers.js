import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { waitForActionResponse, waitForResponseMatching } from "../utils.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Response matcher for a stored image upload.
const IMAGE_UPLOAD_RESPONSE = { method: "POST", pathname: "/images", status: 201 };

export const TEST_UPLOAD_ASSET_PATHS = {
  animatedGifLogo: path.resolve(
    __dirname,
    "../../../ocg-server/static/images/e2e/community-logo-animated.gif",
  ),
  advertisementBanner: path.resolve(
    __dirname,
    "../../../ocg-server/static/images/e2e/community-secondary-ad-banner.svg",
  ),
  alternateBannerMobile: path.resolve(
    __dirname,
    "../../../ocg-server/static/images/e2e/community-secondary-banner-mobile.svg",
  ),
  alternateLogo: path.resolve(
    __dirname,
    "../../../ocg-server/static/images/e2e/community-secondary-logo.svg",
  ),
  badgeArtwork: path.resolve(__dirname, "../../../ocg-server/static/images/e2e/badges/host.png"),
  badgeArtworkSource: path.resolve(
    __dirname,
    "../../../ocg-server/static/images/e2e/badges/artwork-source.webp",
  ),
  banner: path.resolve(__dirname, "../../../ocg-server/static/images/e2e/community-primary-banner.svg"),
  bannerMobile: path.resolve(
    __dirname,
    "../../../ocg-server/static/images/e2e/community-primary-banner-mobile.svg",
  ),
  darkBanner: path.resolve(__dirname, "../../../ocg-server/static/images/e2e/entity-banner-dark.svg"),
  darkBannerMobile: path.resolve(
    __dirname,
    "../../../ocg-server/static/images/e2e/entity-banner-mobile-dark.svg",
  ),
  darkLogo: path.resolve(__dirname, "../../../ocg-server/static/images/e2e/entity-logo-dark.svg"),
  galleryOne: path.resolve(__dirname, "../../../ocg-server/static/images/e2e/event-photo-1.svg"),
  galleryTwo: path.resolve(__dirname, "../../../ocg-server/static/images/e2e/event-photo-2.svg"),
  logo: path.resolve(__dirname, "../../../ocg-server/static/images/e2e/community-primary-logo.svg"),
  sponsorLogo: path.resolve(__dirname, "../../../ocg-server/static/images/e2e/sponsor-logo.svg"),
  staticGifLogo: path.resolve(__dirname, "../../../ocg-server/static/images/e2e/community-logo-static.gif"),
  staticGifLogoSource: path.resolve(
    __dirname,
    "../../../ocg-server/static/images/e2e/community-logo-static-source.gif",
  ),
  webpLogoSource: path.resolve(
    __dirname,
    "../../../ocg-server/static/images/e2e/community-secondary-logo-source.webp",
  ),
};

/** Sets a markdown editor value and syncs its backing field. */
export const fillMarkdownEditor = async (page, editorId, value) => {
  await page.locator(`markdown-editor#${editorId} .CodeMirror`).evaluate((element, nextValue) => {
    const codeMirror = element.CodeMirror;

    codeMirror?.focus();
    codeMirror?.setValue(nextValue);
    codeMirror?.save();
  }, value);
};

/**
 * Selects a file in an image field, applies the crop when the editor opens, and waits for the
 * answer to the upload.
 * @param {import("@playwright/test").Page} page - Page with the image field.
 * @param {string} fieldName - Name of the image field.
 * @param {string} filePath - Image file to select.
 * @param {{ status?: number }} [options] - Expected upload status, a stored image (201) unless
 *   the test expects the server to refuse the upload.
 * @returns {Promise<import("@playwright/test").Response>} Upload response.
 */
export const selectImageFieldFile = async (page, fieldName, filePath, { status = 201 } = {}) => {
  const imageField = page.locator(`image-field[name="${fieldName}"]`);
  const cropper = imageField.locator("image-cropper");
  const fileInput = imageField.locator('input[type="file"]');
  const uploadResponse = { ...IMAGE_UPLOAD_RESPONSE, status };
  if ((await cropper.count()) === 0) {
    return waitForActionResponse(page, () => fileInput.setInputFiles(filePath), uploadResponse);
  }

  const dialog = cropper.getByRole("dialog");
  const uploadResponsePromise = waitForResponseMatching(page, uploadResponse);
  await fileInput.setInputFiles(filePath);
  const preparationResult = await Promise.race([
    dialog.waitFor({ state: "visible" }).then(() => "crop"),
    uploadResponsePromise.then(() => "uploaded"),
  ]);
  if (preparationResult === "crop") {
    await cropper.getByRole("button", { name: "Apply crop" }).click();
  }

  return uploadResponsePromise;
};

/** Uploads an image field file and waits for the stored image URL. */
export const uploadImageField = async (page, fieldName, filePath) => {
  await selectImageFieldFile(page, fieldName, filePath);

  await expect(
    page.locator(`image-field[name="${fieldName}"]`).locator(`input[name="${fieldName}"]`),
  ).toHaveValue(/\/images\//);
};

/** Sets an image field value and dispatches its change events. */
export const setImageFieldValue = async (page, fieldName, value) => {
  const imageField = page.locator(`image-field[name="${fieldName}"]`);

  await imageField.evaluate((element, nextValue) => {
    const field = element;
    const name = field.getAttribute("name");

    field.setAttribute("value", nextValue);
    field.value = nextValue;

    if (name) {
      const input = field.querySelector(`input[name="${name}"]`);

      if (input) {
        input.value = nextValue;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }

    field.dispatchEvent(
      new CustomEvent("image-change", {
        detail: { value: nextValue },
        bubbles: true,
        composed: true,
      }),
    );
  }, value);

  await expect(imageField.locator(`input[name="${fieldName}"]`)).toHaveValue(value);
};

/** Uploads gallery image files and waits for their hidden inputs. */
export const uploadGalleryImages = async (page, fieldName, filePaths) => {
  const galleryField = page.locator(`gallery-field[field-name="${fieldName}"]`);
  const fileInput = galleryField.locator('input[type="file"]');
  const initialImageCount = await galleryField.locator(`input[name="${fieldName}[]"]`).count();

  for (const filePath of filePaths) {
    await waitForActionResponse(page, () => fileInput.setInputFiles(filePath), IMAGE_UPLOAD_RESPONSE);
  }

  await expect(galleryField.locator(`input[name="${fieldName}[]"]`)).toHaveCount(
    initialImageCount + filePaths.length,
  );
};

/** Fills a repeated input component with the supplied values. */
export const fillMultipleInputs = async (component, values, label = "Tag") => {
  const addButton = component.getByRole("button", { name: `Add ${label}` });

  for (let index = 1; index < values.length; index += 1) {
    await addButton.click();
  }

  const inputs = component.locator("input.input-primary");
  for (const [index, value] of values.entries()) {
    await inputs.nth(index).fill(value);
  }
};

/** Fills a key-value input component with the supplied items. */
export const fillKeyValueInputs = async (component, items) => {
  const addButton = component.getByRole("button", { name: "Add Link" });

  for (let index = 1; index < items.length; index += 1) {
    await addButton.click();
  }

  const inputs = component.locator("input.input-primary");
  for (const [index, item] of items.entries()) {
    await inputs.nth(index * 2).fill(item.key);
    await inputs.nth(index * 2 + 1).fill(item.value);
  }
};

/** Fills the event venue fields with deterministic values. */
export const fillEventVenue = async (page, values) => {
  await page.locator("#location-search-venue_name").fill(values.name);
  await page.locator("#location-search-venue_address").fill(values.address);
  await page.locator("#location-search-venue_city").fill(values.city);
  await page.locator("#location-search-venue_zip_code").fill(values.zipCode);
  await page.locator("#location-search-venue_state_name").fill(values.state);
  await page.locator("#location-search-venue_country_name").fill(values.countryName);
  await page.locator("#location-search-venue_state_code").fill(values.stateCode);
  await page.locator("#location-search-venue_country_code").fill(values.countryCode);
  await page.locator("#location-search-latitude").fill(values.latitude);
  await page.locator("#location-search-longitude").fill(values.longitude);
};

/**
 * Arms a wait for the next stored image upload.
 * @param {import("@playwright/test").Page} page - Page with an image field.
 * @returns {Promise<import("@playwright/test").Response>} Upload response.
 */
export const waitForImageUpload = (page) => waitForResponseMatching(page, IMAGE_UPLOAD_RESPONSE);

const ARTWORK_CONTAINER_SELECTOR = "[data-badge-artwork]";
const ARTWORK_IMAGE_SELECTOR = "[data-badge-artwork-image]";
const ARTWORK_PLACEHOLDER_SELECTOR = "[data-badge-artwork-placeholder]";

// Tracks image nodes with an attached load listener in the current runtime only,
// so HTMX history restores re-bind restored images that were still pending.
const boundImages = new WeakSet();

/**
 * Keeps badge artwork placeholders visible until their images finish loading.
 * @param {Document|Element} [root=document] - Container to scan for badge artwork images.
 * @param {{ removePlaceholder?: boolean }} [options] - Whether to remove or hide placeholders on load.
 * @returns {void}
 */
export const initializeBadgeArtwork = (root = document, { removePlaceholder = true } = {}) => {
  if (!root || typeof root.querySelectorAll !== "function") {
    return;
  }

  const images = [];
  if (root instanceof Element && root.matches(ARTWORK_IMAGE_SELECTOR)) {
    images.push(root);
  }
  images.push(...root.querySelectorAll(ARTWORK_IMAGE_SELECTOR));

  images.forEach((image) => {
    if (image.complete && image.naturalWidth > 0) {
      revealBadgeArtwork(image, { removePlaceholder });
      return;
    }

    if (boundImages.has(image)) {
      return;
    }

    boundImages.add(image);
    image.addEventListener("load", () => revealBadgeArtwork(image, { removePlaceholder }), { once: true });
  });
};

/**
 * Reveals a loaded badge artwork image and clears its loading placeholder.
 * @param {HTMLImageElement|null|undefined} image - Loaded badge artwork image element.
 * @param {{ removePlaceholder?: boolean }} [options] - Whether to remove or hide the placeholder.
 * @returns {void}
 */
export const revealBadgeArtwork = (image, { removePlaceholder = true } = {}) => {
  if (!(image instanceof HTMLImageElement)) {
    return;
  }

  if (image.dataset.ocgBrokenImagePlaceholder === "true" || image.naturalWidth === 0) {
    return;
  }

  const placeholder = image.closest(ARTWORK_CONTAINER_SELECTOR)?.querySelector(ARTWORK_PLACEHOLDER_SELECTOR);
  if (placeholder) {
    if (removePlaceholder) {
      placeholder.remove();
    } else {
      placeholder.classList.add("hidden");
    }
  }

  image.classList.remove("invisible");
};

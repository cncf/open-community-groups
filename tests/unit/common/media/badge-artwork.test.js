import { expect } from "@open-wc/testing";

import { initializeBadgeArtwork, revealBadgeArtwork } from "/static/js/common/media/badge-artwork.js";
import { resetDom } from "/tests/unit/test-utils/dom.js";

/** Creates a badge artwork fixture with placeholder and pending image. */
const createArtworkFixture = () => {
  const container = document.createElement("div");
  container.innerHTML = `
    <span class="relative block size-20 overflow-hidden rounded-md" data-badge-artwork>
      <span class="absolute inset-0" data-badge-artwork-placeholder aria-hidden="true"></span>
      <img class="invisible relative size-20" data-badge-artwork-image alt="Contributor badge artwork">
    </span>`;
  document.body.append(container);
  return {
    container,
    image: container.querySelector("[data-badge-artwork-image]"),
    placeholder: container.querySelector("[data-badge-artwork-placeholder]"),
  };
};

describe("badge artwork progressive reveal", () => {
  afterEach(() => {
    resetDom();
  });

  it("keeps the placeholder visible until the image loads, then removes it", () => {
    // Render a pending badge image.
    const { container, image } = createArtworkFixture();
    Object.defineProperty(image, "complete", { configurable: true, value: false });
    Object.defineProperty(image, "naturalWidth", { configurable: true, value: 0 });

    initializeBadgeArtwork(container);
    expect(container.querySelector("[data-badge-artwork-placeholder]")).to.not.equal(null);
    expect(image.classList.contains("invisible")).to.equal(true);

    // Finish loading the image and verify the artwork replaces the placeholder.
    Object.defineProperty(image, "naturalWidth", { configurable: true, value: 80 });
    image.dispatchEvent(new Event("load"));

    expect(container.querySelector("[data-badge-artwork-placeholder]")).to.equal(null);
    expect(image.classList.contains("invisible")).to.equal(false);
  });

  it("hides instead of removing placeholders when requested for Lit-managed DOM", () => {
    // Render a synchronously loaded image managed by a Lit component.
    const { container, image, placeholder } = createArtworkFixture();
    Object.defineProperty(image, "complete", { configurable: true, value: true });
    Object.defineProperty(image, "naturalWidth", { configurable: true, value: 80 });

    initializeBadgeArtwork(container, { removePlaceholder: false });

    expect(placeholder.isConnected).to.equal(true);
    expect(placeholder.classList.contains("hidden")).to.equal(true);
    expect(image.classList.contains("invisible")).to.equal(false);
  });

  it("re-binds pending images restored from an HTML snapshot", () => {
    // Initialize a pending image, serialize its markup as HTMX history does, then restore it.
    const { container, image } = createArtworkFixture();
    Object.defineProperty(image, "complete", { configurable: true, value: false });
    Object.defineProperty(image, "naturalWidth", { configurable: true, value: 0 });
    initializeBadgeArtwork(container);

    const snapshot = container.innerHTML;
    container.innerHTML = snapshot;
    const restoredImage = container.querySelector("[data-badge-artwork-image]");
    Object.defineProperty(restoredImage, "complete", { configurable: true, value: false });
    Object.defineProperty(restoredImage, "naturalWidth", { configurable: true, value: 0 });

    // Re-initializing restored markup attaches a fresh load listener and reveals on load.
    initializeBadgeArtwork(container);
    Object.defineProperty(restoredImage, "naturalWidth", { configurable: true, value: 80 });
    restoredImage.dispatchEvent(new Event("load"));

    expect(container.querySelector("[data-badge-artwork-placeholder]")).to.equal(null);
    expect(restoredImage.classList.contains("invisible")).to.equal(false);
  });

  it("keeps broken images hidden behind their placeholder", () => {
    // Mark the image as broken so reveal leaves it hidden.
    const { image, placeholder } = createArtworkFixture();
    image.dataset.ocgBrokenImagePlaceholder = "true";
    Object.defineProperty(image, "naturalWidth", { configurable: true, value: 32 });

    revealBadgeArtwork(image);

    expect(placeholder.isConnected).to.equal(true);
    expect(image.classList.contains("invisible")).to.equal(true);
  });
});

import { expect } from "@open-wc/testing";

import {
  COMMIT_SHA_HEADER,
  reloadIfDeploymentChanged,
  resetDeploymentReloadState,
  setDeploymentReloadHandler,
} from "/static/js/common/deployment-version.js";
import { SCRIPT_HANDLES_ERROR_DATASET_KEY } from "/static/js/common/dom.js";
import "/static/js/common/form-validation.js";
import {
  initializeScriptErrorHandling,
  reportScriptLoadError,
  SCRIPT_LOAD_ERROR_EVENT,
  SCRIPT_LOAD_ERROR_MESSAGE,
} from "/static/js/common/script-errors.js";
import { resetDom } from "/tests/unit/test-utils/dom.js";
import { keepAlertsVisible, mockSwal } from "/tests/unit/test-utils/globals.js";

describe("script load error handling", () => {
  let cleanup;
  let swal;

  beforeEach(() => {
    resetDom();
    document.head.innerHTML = "";
    swal = mockSwal();
    cleanup = null;
  });

  afterEach(() => {
    cleanup?.();
    swal.restore();
    resetDeploymentReloadState();
    document.head.innerHTML = "";
    resetDom();
  });

  it("alerts once when script elements fail to load and ignores non-script errors", () => {
    // Wire capture-phase script error handling on an isolated container.
    const container = document.createElement("div");
    const firstScript = document.createElement("script");
    const secondScript = document.createElement("script");
    const image = document.createElement("img");
    container.append(firstScript, secondScript, image);
    document.body.append(container);
    keepAlertsVisible(swal);
    cleanup = initializeScriptErrorHandling(container);

    // Non-script errors and scripts that handle their own errors are ignored.
    const selfHandledScript = document.createElement("script");
    selfHandledScript.dataset[SCRIPT_HANDLES_ERROR_DATASET_KEY] = "true";
    container.append(selfHandledScript);
    image.dispatchEvent(new Event("error"));
    selfHandledScript.dispatchEvent(new Event("error"));
    expect(swal.calls).to.have.length(0);

    // The first script load error alerts the user; a duplicate while open is suppressed.
    firstScript.dispatchEvent(new Event("error"));
    secondScript.dispatchEvent(new Event("error"));
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      icon: "error",
      text: SCRIPT_LOAD_ERROR_MESSAGE,
    });

    // Cleanup removes the capture listener.
    cleanup();
    cleanup = null;
    swal.calls.length = 0;
    firstScript.dispatchEvent(new Event("error"));
    expect(swal.calls).to.have.length(0);
  });

  it("suppresses script load alerts while a deployment reload is already underway", () => {
    // Trigger a pending deployment reload before a script failure arrives.
    document.head.innerHTML = '<meta name="ocg-commit-sha" content="old">';
    setDeploymentReloadHandler(() => {});
    reloadIfDeploymentChanged(new Headers({ [COMMIT_SHA_HEADER]: "new" }));

    expect(reportScriptLoadError()).to.equal(false);
    expect(swal.calls).to.have.length(0);
  });

  it("handles decoupled script-load error events and marks them handled", () => {
    // Wire listeners on an isolated container and dispatch the decoupled event.
    const container = document.createElement("div");
    document.body.append(container);
    cleanup = initializeScriptErrorHandling(container);

    const event = new CustomEvent(SCRIPT_LOAD_ERROR_EVENT, { cancelable: true });
    container.dispatchEvent(event);

    expect(event.defaultPrevented).to.equal(true);
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      icon: "error",
      text: SCRIPT_LOAD_ERROR_MESSAGE,
    });
  });

  it("aligns form-validation's unloaded-component event and fallback copy with script-errors", () => {
    // Render and wire a form with an unloaded OCG component as HTMX does in production.
    document.body.innerHTML = `
      <form id="settings-form">
        <location-search-field></location-search-field>
      </form>
    `;
    const form = document.getElementById("settings-form");
    form.dispatchEvent(new CustomEvent("htmx:load", { bubbles: true }));

    // Without script-errors initialized, form-validation's fallback fires once with the same message.
    const fallbackRequest = new CustomEvent("htmx:configRequest", {
      bubbles: true,
      cancelable: true,
      detail: { elt: form },
    });
    form.dispatchEvent(fallbackRequest);
    expect(fallbackRequest.defaultPrevented).to.equal(true);
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      icon: "error",
      text: SCRIPT_LOAD_ERROR_MESSAGE,
    });

    // With script-errors initialized on document, it intercepts the event and alerts once.
    swal.calls.length = 0;
    cleanup = initializeScriptErrorHandling(document);
    const wiredRequest = new CustomEvent("htmx:configRequest", {
      bubbles: true,
      cancelable: true,
      detail: { elt: form },
    });
    form.dispatchEvent(wiredRequest);
    expect(wiredRequest.defaultPrevented).to.equal(true);
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      icon: "error",
      text: SCRIPT_LOAD_ERROR_MESSAGE,
    });

    // When a deployment reload is already underway, script-errors suppresses the alert.
    swal.calls.length = 0;
    document.head.innerHTML = '<meta name="ocg-commit-sha" content="old">';
    setDeploymentReloadHandler(() => {});
    reloadIfDeploymentChanged(new Headers({ [COMMIT_SHA_HEADER]: "new" }));

    const reloadingRequest = new CustomEvent("htmx:configRequest", {
      bubbles: true,
      cancelable: true,
      detail: { elt: form },
    });
    form.dispatchEvent(reloadingRequest);
    expect(reloadingRequest.defaultPrevented).to.equal(true);
    expect(swal.calls).to.have.length(0);
  });
});

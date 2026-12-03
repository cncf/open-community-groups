import { isErrorAlertShown, showErrorAlert } from "/static/js/common/alerts.js";
import { isDeploymentReloadRequested } from "/static/js/common/deployment-version.js";
import { SCRIPT_HANDLES_ERROR_DATASET_KEY } from "/static/js/common/dom.js";

// Custom event dispatched by decoupled modules (such as form-validation.js) to surface a script-load error.
export const SCRIPT_LOAD_ERROR_EVENT = "ocg:script-load-error";
// Error copy shown when a page or tab script fails to load.
export const SCRIPT_LOAD_ERROR_MESSAGE = "Part of this page didn't load. Please reload.";

// Tracks roots that already have script-error listeners wired.
const initializedRoots = new WeakSet();

/**
 * Listens for failed script element loads and decoupled script-error events,
 * alerting the user once per error.
 * @param {EventTarget} [root=document] - Event target receiving capture-phase error events.
 * @returns {() => void} Cleanup callback removing the listeners.
 */
export const initializeScriptErrorHandling = (root = document) => {
  if (!root || typeof root.addEventListener !== "function" || initializedRoots.has(root)) {
    return () => {};
  }

  initializedRoots.add(root);
  root.addEventListener("error", handleScriptLoadError, true);
  root.addEventListener(SCRIPT_LOAD_ERROR_EVENT, handleScriptLoadErrorEvent);

  return () => {
    root.removeEventListener("error", handleScriptLoadError, true);
    root.removeEventListener(SCRIPT_LOAD_ERROR_EVENT, handleScriptLoadErrorEvent);
    initializedRoots.delete(root);
  };
};

/**
 * Displays the shared script-load error alert unless a reload is already underway
 * or the same alert is already visible.
 * @returns {boolean} True when the error alert was shown.
 */
export const reportScriptLoadError = () => {
  if (
    isDeploymentReloadRequested() ||
    !globalThis.Swal?.fire ||
    isErrorAlertShown(SCRIPT_LOAD_ERROR_MESSAGE)
  ) {
    return false;
  }

  showErrorAlert(SCRIPT_LOAD_ERROR_MESSAGE);
  return true;
};

/**
 * Surfaces failed script element loads captured before bubbling.
 * @param {Event} event - Capture-phase error event.
 * @returns {void}
 */
const handleScriptLoadError = (event) => {
  if (
    !(event.target instanceof HTMLScriptElement) ||
    event.target.dataset[SCRIPT_HANDLES_ERROR_DATASET_KEY] === "true"
  ) {
    return;
  }

  reportScriptLoadError();
};

/**
 * Handles decoupled script-load error requests dispatched on the document.
 * @param {CustomEvent} event - Cancelable script-load error event.
 * @returns {void}
 */
const handleScriptLoadErrorEvent = (event) => {
  event.preventDefault();
  reportScriptLoadError();
};

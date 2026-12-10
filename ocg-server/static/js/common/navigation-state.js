import { closeActionsMenus } from "/static/js/common/actions-menu.js";
import { initializeMatchingRoots, stripMirroredDatasetAttributesForSnapshot } from "/static/js/common/dom.js";
import { resetRestoredModalState } from "/static/js/common/modals/modal-lifecycle.js";

// Layout refreshers that redraw the current view after an action and keep its alert open.
const KEEPS_ALERTS_SELECTOR = "[data-keeps-alerts]";
const NAVIGATION_TARGET_ID = "dashboard-layout";
const REQUEST_CLASS = "htmx-request";
// Root classes SweetAlert2 adds to <html> and <body> while a dialog is open or hiding.
const SWAL_ROOT_CLASSES = ["swal2-shown", "swal2-height-auto", "swal2-no-backdrop", "swal2-toast-shown"];

/**
 * Returns whether an HTMX swap replaces the page or dashboard view.
 * @param {Event} event HTMX before-swap event.
 * @returns {boolean} Whether the swap is a navigation transition.
 */
export const isNavigationSwap = (event) => {
  const swapTarget = event?.detail?.target || event?.target;
  return (
    swapTarget === document.body || (swapTarget instanceof Element && swapTarget.id === NAVIGATION_TARGET_ID)
  );
};

/**
 * Closes transient dialogs and menus before the current view is replaced.
 * @param {{refreshedView?: Element}} [options] View a refresher redraws after
 * an action; the alert reporting that action stays open outside it.
 */
export const dismissNavigationOverlays = ({ refreshedView } = {}) => {
  // Navigation closes the alert, while a refresh only resets the modals it replaces
  if (!refreshedView) {
    closeSweetAlertImmediately();
  }
  closeActionsMenus();
  resetRestoredModalState(refreshedView ?? document);
};

/**
 * Clears request classes that can be retained in an HTMX history snapshot.
 * @param {Document|Element} root Restored document or fragment.
 */
export const clearRestoredLoadingState = (root = document) => {
  initializeMatchingRoots(root, `.${REQUEST_CLASS}`, (element) => {
    element.classList.remove(REQUEST_CLASS);
  });
};

/** Restores transient UI after browser or HTMX history navigation. */
export const restoreNavigationState = () => {
  dismissNavigationOverlays();
  clearRestoredLoadingState(document);
};

/**
 * Registers shared cleanup for dashboard and full-page navigation. A Back or Forward to a page
 * missing from the HTMX history cache whose refetch fails, with an error status or a network
 * error, reloads that page from the server.
 * @param {{reloadPage?: () => void}} [options] Page reload, replaceable in tests.
 */
export const initializeNavigationState = ({ reloadPage = () => window.location.reload() } = {}) => {
  // Tracks a synchronous non-navigation or keeps-alerts swap so the immediate
  // beforeHistorySave for its HX-Push-Url / HX-Replace-Url does not close a live alert
  // (relies on HTMX v2.0.10 firing beforeSwap and beforeHistorySave in the same task).
  let keepAlertsOnNextHistorySave = false;

  document.addEventListener("htmx:beforeSwap", (event) => {
    // A failed navigation keeps the page, so its alert, menus, dialogs and scroll lock stay too
    if (event.detail?.isError && !event.detail.shouldSwap) {
      return;
    }
    const requester = event.detail?.requestConfig?.elt;
    const isRefresh = requester instanceof Element && requester.matches(KEEPS_ALERTS_SELECTOR);
    if (!isNavigationSwap(event)) {
      keepAlertsOnNextHistorySave = true;
      queueMicrotask(() => {
        keepAlertsOnNextHistorySave = false;
      });
      return;
    }
    keepAlertsOnNextHistorySave = isRefresh;
    if (isRefresh) {
      queueMicrotask(() => {
        keepAlertsOnNextHistorySave = false;
      });
    }
    // A swap requested by a marked refresher keeps the alert
    dismissNavigationOverlays({ refreshedView: isRefresh ? event.detail?.target : undefined });
  });
  document.addEventListener("htmx:beforeHistorySave", (event) => {
    const keepAlerts = keepAlertsOnNextHistorySave;
    keepAlertsOnNextHistorySave = false;
    if (keepAlerts) {
      finishHidingSweetAlert();
    } else {
      closeSweetAlertImmediately();
    }
    stripMirroredDatasetAttributesForSnapshot(event.detail?.historyElt);
  });
  document.addEventListener("htmx:historyCacheHit", closeSweetAlertImmediately);
  document.addEventListener("htmx:historyCacheMissLoad", closeSweetAlertImmediately);
  // HTMX reports only a refetch error status, so a network failure is caught on the refetch itself
  document.addEventListener("htmx:historyCacheMiss", (event) => {
    event.detail?.xhr?.addEventListener("error", () => reloadPage(), { once: true });
  });
  document.addEventListener("htmx:historyCacheMissLoadError", () => reloadPage());
  document.addEventListener("htmx:historyRestore", restoreNavigationState);
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      restoreNavigationState();
    }
  });
};

/**
 * Closes any active SweetAlert2 dialog and finishes its hide cleanup synchronously so a
 * body swap or history snapshot cannot outlive the popup's animationend teardown.
 */
const closeSweetAlertImmediately = () => {
  globalThis.Swal?.close?.();
  // SweetAlert2 v11 removes its container, aria-hidden attributes and root classes on animationend.
  globalThis.Swal?.getPopup?.()?.dispatchEvent(new Event("animationend"));
  // Fallback that clears root scroll-lock classes if the popup was already detached.
  document.documentElement.classList.remove(...SWAL_ROOT_CLASSES);
  document.body.classList.remove(...SWAL_ROOT_CLASSES);
};

/**
 * Finishes teardown for a SweetAlert2 popup already mid-hide animation so a snapshot
 * cannot capture a half-removed container while leaving live alerts open.
 */
const finishHidingSweetAlert = () => {
  const popup = globalThis.Swal?.getPopup?.();
  if (popup?.classList?.contains("swal2-hide")) {
    popup.dispatchEvent(new Event("animationend"));
  }
};

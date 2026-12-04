import { scrollToDashboardTop } from "/static/js/common/dashboard-path.js";
import { initializeMatchingRoots, initializeOnReadyAndHtmxLoad } from "/static/js/common/dom.js";
import { getHtmxTriggerNames } from "/static/js/common/htmx-triggers.js";
import { loadPage } from "/static/js/common/page-loading.js";
import { isPhoneViewport } from "/static/js/common/phone-viewport.js";
import {
  getCurrentPageUrl,
  getRequestStartUrl,
  hasPendingNavigation,
  isSamePage,
} from "/static/js/common/refresh-body.js";
import { THEME_CHANGE_EVENT } from "/static/js/common/theme.js";
import { escapeHtml } from "/static/js/common/trusted-html.js";
import { isInterceptedXHR } from "/static/js/common/utils.js";

const PAGE_ALERT_SELECTOR = "[data-page-alert]";
const BACKEND_FLASH_REFRESH_TRIGGERS = new Set(["refresh-user-dashboard-content"]);
const REFRESH_BODY_EVENT = "refresh-body";
// Header marking a plain-text rate limit rejection whose body is safe to show.
export const RATE_LIMITED_HEADER = "X-OCG-Rate-Limited";
// Success icon parts SweetAlert2 paints with the popup background to mask the ring.
const SUCCESS_ICON_MASK_SELECTOR = "[class^=swal2-success-circular-line], .swal2-success-fix";
const SWAL_CONTAINER_SELECTOR = ".swal2-container";

// Element focused before the current alert opened, restored on close unless focus moved.
let alertReturnFocusTarget = null;
// Monotonic token distinguishing the active alert from an earlier one finishing teardown.
let alertFocusToken = 0;

/**
 * Returns common configuration options for all alert dialogs.
 * Includes positioning, styling, and custom CSS classes.
 * While a modal dialog is open the rest of the page is inert, so alerts render
 * inside the topmost one; callers that close or replace that dialog must do it
 * before alerting.
 * @returns {Object} Alert configuration options for SweetAlert2
 */
export const getCommonAlertOptions = () => {
  const openModalDialog = getOpenModalDialog();
  return {
    position: isPhoneViewport() ? "bottom" : "top-end",
    topLayer: true,
    ...(openModalDialog ? { target: openModalDialog } : {}),
    ...createAlertFocusHooks(openModalDialog),
    buttonsStyling: false,
    // Pinned to the vendor default, so an upgrade cannot switch popups to its own dark palette.
    theme: "light",
    iconColor: "var(--color-primary-fg)",
    backdrop: false,
    customClass: {
      popup: "ocg-swal-popup",
      title: "text-md",
      htmlContainer: "text-base/6!",
      icon: "text-[0.4rem]! md:text-[0.5rem]!",
      actions: "ocg-swal-actions",
      confirmButton: "btn-primary ocg-swal-button",
      denyButton: "btn-primary-outline ocg-swal-button",
      cancelButton: "btn-primary-outline ocg-swal-button",
    },
  };
};

/**
 * Returns the wait message of a plain-text rate limit rejection sent by this server. A 429
 * without the server's marker (an HTML page, a proxy or a CDN) never has its body shown.
 * @param {XMLHttpRequest|{status?: number, responseText?: string, getResponseHeader?: Function}|null|undefined} xhr - Failed request
 * @returns {string} Server message, or an empty string
 */
export const getRateLimitMessage = (xhr) => {
  if (xhr?.status !== 429 || typeof xhr.getResponseHeader !== "function") {
    return "";
  }
  if (xhr.getResponseHeader(RATE_LIMITED_HEADER) !== "true") {
    return "";
  }
  return xhr.responseText?.trim() ?? "";
};

/**
 * Returns whether an error alert with this exact text is already on screen.
 * @param {string} message - Alert text
 * @returns {boolean} Whether the same alert is visible
 */
export const isErrorAlertShown = (message) =>
  Boolean(globalThis.Swal?.isVisible?.() && globalThis.Swal.getHtmlContainer?.()?.textContent === message);

/**
 * Displays a success alert with the given message.
 * Auto-dismisses after 5 seconds.
 * @param {string} message - The success message to display
 */
export const showSuccessAlert = (message) => {
  Swal.fire({
    text: message,
    icon: "success",
    showConfirmButton: true,
    timer: 5000,
    ...getCommonAlertOptions(),
  });
};

/**
 * Displays declarative page alerts rendered by the server.
 * @param {Document|Element} root - Root element containing alert markers
 */
export const initializePageAlerts = (root = document) => {
  initializeMatchingRoots(root, PAGE_ALERT_SELECTOR, (alertMarker) => {
    const alreadyShown = alertMarker.dataset.pageAlertReady === "true";
    const level = alertMarker.dataset.alertLevel;
    const message = alertMarker.dataset.alertMessage || "";
    // Remove the marker so HTMX history snapshots do not replay consumed flashes.
    alertMarker.remove();
    if (alreadyShown) {
      return;
    }
    if (level === "success") {
      showSuccessAlert(message);
    } else if (level === "error") {
      showErrorAlert(message);
    }
  });
};

/**
 * Displays an error alert with the given message.
 * Auto-dismisses after 30 seconds to ensure user sees errors.
 * @param {string} message - The error message to display
 * @param {boolean} withHtml - Whether to display the message as HTML content
 * @param {boolean} persist - Whether the alert should stay open until dismissed
 */
export const showErrorAlert = (message, withHtml = false, persist = false) => {
  const alertOptions = {
    text: message,
    icon: "error",
    showConfirmButton: true,
    ...getCommonAlertOptions(),
  };
  if (!persist) {
    alertOptions.timer = 30000;
  }
  if (withHtml) {
    alertOptions.html = message; // Use HTML content if specified
  }

  Swal.fire(alertOptions);
};

/**
 * Offers a manual reload when an automatic deployment reload loaded the same version.
 * The alert does not block the page and stays open until dismissed.
 * @param {{icon?: string, text?: string}} options Optional icon and message overrides.
 * @returns {Promise<"reload"|"dismiss"|"replaced">} User choice, or "replaced"
 * when another alert replaced the prompt before the user answered it.
 */
export const showDeploymentReloadPrompt = async ({
  icon = "info",
  text = "A new version is available, but this page couldn't load it automatically. Reload to try again.",
} = {}) => {
  if (!globalThis.Swal?.fire) {
    return "dismiss";
  }

  const pendingResult = Swal.fire({
    text,
    icon,
    showConfirmButton: true,
    showCancelButton: true,
    confirmButtonText: "Reload",
    cancelButtonText: "Dismiss",
    focusCancel: true,
    ...getCommonAlertOptions(),
  });
  const popup = Swal.getPopup?.();
  const result = await pendingResult;
  if (result?.isConfirmed) {
    return "reload";
  }
  if (!result?.isDismissed || result.dismiss) {
    return "dismiss";
  }

  // A replacing alert dismisses this one without a reason and renders its own popup,
  // while a programmatically closed popup stays visible as it animates out
  const currentPopup = globalThis.Swal?.getPopup?.();
  const replaced = Boolean(popup && currentPopup && currentPopup !== popup && Swal.isVisible?.());
  return replaced ? "replaced" : "dismiss";
};

/**
 * Displays a server error with a warning box when available (e.g., 422 errors).
 * @param {string} baseMessage - Fallback human message.
 * @param {string} serverError - Raw server response text (optional).
 */
export const showServerErrorAlert = (baseMessage, serverError) => {
  const warningBox = serverError
    ? `<div class="mt-4 mb-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 text-left">
      ${escapeHtml(serverError)}
      </div>`
    : "";
  showErrorAlert(`${escapeHtml(baseMessage)}${warningBox}`, true, true);
};

/**
 * Removes retry guidance suffixes from error messages.
 * @param {string} message
 * @returns {string}
 */
const stripRetryMessage = (message) => {
  if (!message) {
    return message;
  }
  return message.replace(/\s*Please try again later\.?/i, "").trim();
};

/**
 * Returns true when the message is only a generic forbidden status text.
 * @param {string} message
 * @returns {boolean}
 */
const isGenericForbiddenMessage = (message) => {
  if (!message) {
    return false;
  }
  return /^(403\s*)?forbidden$/i.test(message.trim());
};

/**
 * Builds the message shown for forbidden (403) responses.
 * Preserves the action-specific context from the original message.
 * @param {string} message
 * @returns {string}
 */
const buildForbiddenMessage = (message) => {
  const baseMessage = stripRetryMessage(message);
  const permissionMessage = "It looks like you don't have permission to perform this operation.";
  if (!baseMessage || isGenericForbiddenMessage(baseMessage)) {
    return `Something went wrong. ${permissionMessage}`;
  }
  return `${baseMessage} ${permissionMessage}`;
};

/**
 * Checks whether a successful response should fetch server-rendered flash alerts.
 * @param {XMLHttpRequest} xhr HTMX response XHR.
 * @param {string} successMessage Frontend success message.
 * @returns {boolean} True when a backend flash refresh should run.
 */
export const shouldRefreshBodyForBackendFlash = (xhr, successMessage = "") => {
  if (
    successMessage ||
    !xhr ||
    xhr.status < 200 ||
    xhr.status >= 300 ||
    typeof xhr.getResponseHeader !== "function"
  ) {
    return false;
  }

  return getHtmxTriggerNames(xhr).some((trigger) => BACKEND_FLASH_REFRESH_TRIGGERS.has(trigger));
};

/**
 * Triggers a body refresh after the current HTMX response settles, unless the user
 * already navigated away from the tab where the request started.
 * @param {XMLHttpRequest|object} [xhr] - Originating HTMX response XHR.
 * @returns {void}
 */
const refreshBodyAfterHtmxSettle = (xhr) => {
  const startUrl = getRequestStartUrl(xhr) ?? getCurrentPageUrl();
  if (!isSamePage(startUrl, getCurrentPageUrl()) || hasPendingNavigation()) {
    return;
  }

  document.addEventListener(
    "htmx:afterSettle",
    () => {
      if (!isSamePage(startUrl, getCurrentPageUrl()) || hasPendingNavigation()) {
        return;
      }
      document.body?.dispatchEvent(new Event(REFRESH_BODY_EVENT, { bubbles: true }));
    },
    { once: true },
  );
};

/**
 * Handles common HTMX response patterns and displays alerts.
 * Returns true on success (2xx), false otherwise.
 * Forced-refresh intercepts are 2xx but are not successful mutations.
 * A 429 carrying the server's marker shows the server's wait message instead of `errorMessage`.
 * @param {Object} params
 * @param {XMLHttpRequest} params.xhr
 * @param {string} params.successMessage
 * @param {string} params.errorMessage
 */
export const handleHtmxResponse = ({ xhr, successMessage, errorMessage }) => {
  if (!xhr) {
    scrollToDashboardTop();
    showErrorAlert(errorMessage);
    return false;
  }

  if (xhr.status >= 200 && xhr.status < 300) {
    if (isInterceptedXHR(xhr)) {
      return false;
    }

    if (successMessage) {
      showSuccessAlert(successMessage);
    } else if (shouldRefreshBodyForBackendFlash(xhr, successMessage)) {
      refreshBodyAfterHtmxSettle(xhr);
    }
    return true;
  }

  if (xhr.status === 422) {
    const cleanedErrorMessage = stripRetryMessage(errorMessage);
    scrollToDashboardTop();
    showServerErrorAlert(cleanedErrorMessage, xhr.responseText?.trim());
    return false;
  }

  if (xhr.status === 403) {
    scrollToDashboardTop();
    showErrorAlert(buildForbiddenMessage(errorMessage));
    return false;
  }

  const rateLimitMessage = getRateLimitMessage(xhr);
  if (rateLimitMessage) {
    // Repeated rejections (map pans, double reports) keep one alert on screen
    if (!isErrorAlertShown(rateLimitMessage)) {
      scrollToDashboardTop();
      showErrorAlert(rateLimitMessage);
    }
    return false;
  }

  scrollToDashboardTop();
  showErrorAlert(errorMessage);
  return false;
};

/**
 * Binds a standard HTMX response alert handler to an element.
 * @param {Element|null|undefined} element - Element receiving htmx:afterRequest
 * @param {Object} messages - Alert messages for the response
 * @param {string} messages.successMessage - Success alert copy
 * @param {string} messages.errorMessage - Error alert copy
 * @returns {void}
 */
export const bindHtmxResponseAlert = (element, { successMessage = "", errorMessage }) => {
  element?.addEventListener("htmx:afterRequest", (event) => {
    handleHtmxResponse({
      xhr: event.detail?.xhr,
      successMessage,
      errorMessage,
    });
  });
};

/**
 * Displays an informational alert with plain text message.
 * Auto-dismisses after 10 seconds.
 * @param {string} message - The info message to display
 * @param {boolean} withHtml - Whether to display the message as HTML content
 */
export const showInfoAlert = (message, withHtml = false) => {
  const alertOptions = {
    text: message,
    icon: "info",
    showConfirmButton: true,
    timer: 10000,
    ...getCommonAlertOptions(),
  };
  if (withHtml) {
    alertOptions.html = message; // Use HTML content if specified
  }
  Swal.fire(alertOptions);
};

/**
 * Tells a signed-out user that an action needs a login. Phones get a real Log in
 * button and no timer, because the inline link is a small target on a timed alert.
 * @param {string} actionText - What the user was trying to do, such as "join this group"
 * @param {string} path - Path to return to after logging in
 * @returns {Promise<void>} Resolved once a phone prompt is answered
 */
export const showSigninPrompt = async (actionText, path) => {
  const loginUrl = `/log-in?next_url=${encodeURIComponent(path)}`;
  if (!isPhoneViewport()) {
    showInfoAlert(
      `You need to be <a href='${loginUrl}' class='underline font-medium' hx-boost='true'>logged in</a> to ${actionText}.`,
      true,
    );
    return;
  }

  const result = await Swal.fire({
    text: `You need to be logged in to ${actionText}.`,
    icon: "info",
    showCancelButton: true,
    confirmButtonText: "Log in",
    cancelButtonText: "Dismiss",
    ...getCommonAlertOptions(),
  });
  if (result?.isConfirmed) {
    loadPage(loginUrl);
  }
};

/**
 * Displays an awaitable confirmation dialog with Yes/No options.
 * @param {Object} options - Dialog options
 * @param {string} options.message - The confirmation message to display
 * @param {string} options.confirmText - Text for the confirm button
 * @param {string} [options.cancelText] - Text for the cancel button
 * @param {boolean} [options.withHtml] - Whether to display HTML content
 * @returns {Promise<boolean>} True when the user confirms the action
 */
export const confirmAction = async ({ message, confirmText, cancelText = "No", withHtml = false }) => {
  const alertOptions = {
    text: message,
    icon: "warning",
    showCancelButton: true,
    confirmButtonText: confirmText,
    cancelButtonText: cancelText,
    ...getCommonAlertOptions(),
    position: "center",
    backdrop: true,
  };
  if (withHtml) {
    alertOptions.html = message;
  }

  const result = await Swal.fire(alertOptions);
  return result.isConfirmed;
};

/**
 * Displays an awaitable confirmation dialog with single-event and series options.
 * @param {Object} options - Dialog options
 * @param {string} options.message - The confirmation message to display
 * @param {string} options.confirmText - Text for the single-event button
 * @param {string} options.denyText - Text for the series button
 * @param {string} [options.cancelText] - Text for the cancel button
 * @param {boolean} [options.withHtml] - Whether to display HTML content
 * @returns {Promise<"this"|"series"|null>} Selected action scope
 */
export const confirmSeriesAction = async ({
  message,
  confirmText,
  denyText,
  cancelText = "Cancel",
  withHtml = false,
}) => {
  const alertOptions = {
    text: message,
    icon: "warning",
    showCancelButton: true,
    showDenyButton: true,
    confirmButtonText: confirmText,
    denyButtonText: denyText,
    cancelButtonText: cancelText,
    ...getCommonAlertOptions(),
    position: "center",
    backdrop: true,
  };
  if (withHtml) {
    alertOptions.html = message;
  }

  const result = await Swal.fire(alertOptions);
  if (result.isConfirmed) {
    return "this";
  }
  if (result.isDenied) {
    return "series";
  }
  return null;
};

/**
 * Displays a confirmation dialog with Yes/No options.
 * Triggers an HTMX 'confirmed' event on the specified button if confirmed.
 * @param {string} message - The confirmation message to display
 * @param {string} buttonId - ID of the button to trigger on confirmation
 * @param {string} confirmText - Text for the confirm button
 * @param {string} cancelText - Text for the cancel button
 * @param {boolean} withHtml - Whether to display the message as HTML content
 */
export const showConfirmAlert = (message, buttonId, confirmText, cancelText = "No", withHtml = false) => {
  confirmAction({
    message,
    confirmText,
    cancelText,
    withHtml,
  }).then((confirmed) => {
    if (confirmed) {
      htmx.trigger(`#${buttonId}`, "confirmed");
    }
  });
};

/**
 * Waits until no alert is visible.
 * SweetAlert2 removes or empties its container on close, so watching body
 * subtree changes observes every close without polling.
 * @param {Document} root Document that hosts the alert container.
 * @returns {Promise<void>} Promise resolved once the open alert closes.
 */
export const waitForAlertToClose = (root = document) =>
  new Promise((resolve) => {
    if (!globalThis.Swal?.isVisible?.() || !root?.body) {
      resolve();
      return;
    }

    const observer = new MutationObserver(() => {
      if (!Swal.isVisible()) {
        observer.disconnect();
        resolve();
      }
    });
    observer.observe(root.body, { childList: true, subtree: true });
  });

/**
 * Builds SweetAlert2 lifecycle hooks that return focus immediately on close
 * instead of using SweetAlert2's delayed unconditional focus timer, leaving
 * focus alone when the user or page already moved it elsewhere.
 * @param {HTMLDialogElement|null} openModalDialog - Topmost open modal dialog, if any
 * @returns {{didClose: () => void, returnFocus: boolean, willOpen: () => void}} Alert focus options
 */
const createAlertFocusHooks = (openModalDialog) => {
  const active = document.activeElement;
  const isReplacing = Boolean(globalThis.Swal?.isVisible?.());
  const opener =
    active instanceof HTMLElement &&
    active !== document.body &&
    active !== document.documentElement &&
    !active.closest(SWAL_CONTAINER_SELECTOR)
      ? active
      : null;
  let token = 0;

  return {
    returnFocus: false,
    willOpen: () => {
      alertFocusToken += 1;
      token = alertFocusToken;
      if (opener) {
        alertReturnFocusTarget = opener;
      } else if (!isReplacing || !alertReturnFocusTarget?.isConnected) {
        alertReturnFocusTarget = null;
      }
    },
    didClose: () => {
      if (token !== alertFocusToken || globalThis.Swal?.isVisible?.()) {
        return;
      }

      const target = alertReturnFocusTarget;
      alertReturnFocusTarget = null;
      const current = document.activeElement;
      const focusLost =
        !current ||
        current === document.body ||
        current === document.documentElement ||
        (openModalDialog && current === openModalDialog && target !== openModalDialog);
      if (focusLost && target?.isConnected) {
        target.focus({ preventScroll: true });
      }
    },
  };
};

/** Returns the topmost open modal dialog, if any. */
const getOpenModalDialog = () => [...document.querySelectorAll("dialog:modal")].at(-1) ?? null;

/**
 * Re-copies the popup background onto the success icon masks after a color theme change.
 * SweetAlert2 copies it only when it renders, so an open success alert would keep the old
 * theme's mask color.
 */
const syncSuccessIconMasks = () => {
  if (!globalThis.Swal?.isVisible?.()) {
    return;
  }

  const popup = Swal.getPopup?.();
  if (!popup) {
    return;
  }

  const background = window.getComputedStyle(popup).getPropertyValue("background-color");
  popup.querySelectorAll(SUCCESS_ICON_MASK_SELECTOR).forEach((mask) => {
    mask.style.backgroundColor = background;
  });
};

initializeOnReadyAndHtmxLoad(initializePageAlerts);
document.addEventListener(THEME_CHANGE_EVENT, syncSuccessIconMasks);

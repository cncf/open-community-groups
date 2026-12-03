import { hasHtmxTrigger } from "/static/js/common/htmx-triggers.js";
import { isNavigationSwap } from "/static/js/common/navigation-state.js";

const BODY_REFRESH_SUCCESS_TIMEOUT_MS = 10000;
const HTMX_PUSH_URL_SELECTOR = "[hx-push-url], [data-hx-push-url]";
// Dashboard query parameters that paginate or filter a view without changing which page
// is open; omitting a parameter is fail-safe (the URLs simply count as different pages).
const IGNORED_DASHBOARD_PAGE_PARAMS = new Set([
  "action",
  "actor",
  "awards_offset",
  "awards_query",
  "badges_offset",
  "badges_query",
  "date_from",
  "date_to",
  "events_tab",
  "limit",
  "offset",
  "past_offset",
  "sort",
  "status",
  "ts_query",
  "upcoming_offset",
]);
const PENDING_ALERT_MODE = Object.freeze({ BODY_REFRESH: "body-refresh", NAVIGATION: "navigation" });
const REFRESH_BODY_TRIGGER = "refresh-body";

// Active navigation XHRs targeting a different page URL from the one they started on.
const inFlightNavigationXhrs = new Set();
// Tracks XHRs classified as full-page or dashboard navigations so settle handlers recognize them.
const navigationXhrs = new WeakSet();
// Tracks the page URL each HTMX XHR started on so stale body refreshes can be detected.
const requestStartUrls = new WeakMap();

// Currently active refresh-body XHR, or null when idle.
let activeBodyRefreshXhr = null;
// Active HTMX history cache-miss fetch XHR, or null when idle.
let activeHistoryXhr = null;
// Active outer-navigation module preloads holding navigation intent before htmx:beforeRequest.
let pendingPreloadCount = 0;
// Pending save success alert waiting for a body refresh, navigation, or history restore.
let pendingSaveSuccessAlert = null;
// Cleanup callback for a selector-driven body refresh waiting for navigation to settle.
let pendingSelectorRefreshCleanup = null;
// Suppresses the next synchronous refresh-body trigger when its originating request is stale.
let skipNextRefreshBody = false;

/**
 * Registers an outer-navigation module preload before HTMX sends its XHR, aborting
 * superseded requests it replaces. Returns an idempotent release callback.
 * @param {string|null|undefined} path - Destination request path.
 * @param {Element|null|undefined} target - HTMX swap target element.
 * @returns {() => void} Idempotent release callback.
 */
export const beginPendingNavigation = (path, target) => {
  const targetUrl = resolvePageUrl(path);
  const tracking = isNavigationSwap({ detail: { target } })
    ? classifyNavigation(targetUrl, getCurrentPageUrl())
    : null;
  if (!tracking) {
    return () => {};
  }

  let released = false;
  pendingPreloadCount += 1;
  abortActiveHistoryXhr();
  abortInFlightNavigations();
  if (!tracking.samePage) {
    abortActiveBodyRefresh();
    transitionAlertToNavigation();
  }

  return () => {
    if (released) {
      return;
    }
    released = true;
    pendingPreloadCount = Math.max(0, pendingPreloadCount - 1);
    scheduleIdleNavigationFallback();
  };
};

/** Returns the current page pathname and query string, ignoring hash fragments. */
export const getCurrentPageUrl = () => `${window.location.pathname}${window.location.search}`;

/**
 * Returns the page URL recorded when the given XHR started, if tracked.
 * @param {XMLHttpRequest|object|null|undefined} xhr - HTMX request XHR.
 * @returns {string|undefined} Recorded start URL, or undefined when unknown.
 */
export const getRequestStartUrl = (xhr) => (xhr ? requestStartUrls.get(xhr) : undefined);

/**
 * Cleans up finished body refresh and navigation tracking, and flushes pending save
 * alerts when a body refresh or superseding navigation ends without settling.
 * @param {CustomEvent} event - HTMX afterRequest event.
 * @returns {void}
 */
export const handleRefreshBodyAfterRequest = (event) => {
  const xhr = event.detail?.xhr;
  if (!xhr) {
    return;
  }

  if (activeBodyRefreshXhr === xhr) {
    activeBodyRefreshXhr = null;
    if (
      event.detail?.successful !== true &&
      !hasPendingNavigation() &&
      pendingSaveSuccessAlert?.mode === PENDING_ALERT_MODE.BODY_REFRESH
    ) {
      showPendingSaveSuccessAlert();
    }
    return;
  }

  if (inFlightNavigationXhrs.delete(xhr) && event.detail?.successful !== true) {
    scheduleIdleNavigationFallback();
  }
};

/**
 * Suppresses stale refresh-body triggers and cancels stale in-flight body refreshes
 * before HTMX processes or swaps their responses.
 * @param {CustomEvent} event - HTMX beforeOnLoad event.
 * @param {Document} [root=document] - Document owning the body element.
 * @returns {void}
 */
export const handleRefreshBodyBeforeOnLoad = (event, root = document) => {
  const xhr = event.detail?.xhr;
  if (event.defaultPrevented || !xhr) {
    return;
  }

  if (isRefreshBodyEvent(event, root)) {
    const startUrl = requestStartUrls.get(xhr);
    // An already-issued refresh-body GET must match the exact URL (including pagination params).
    if (!startUrl || (startUrl === getCurrentPageUrl() && !hasPendingNavigation())) {
      return;
    }

    event.preventDefault();
    if (activeBodyRefreshXhr !== xhr) {
      return;
    }

    activeBodyRefreshXhr = null;
    if (hasPendingNavigation()) {
      transitionAlertToNavigation();
    } else {
      showPendingSaveSuccessAlert();
    }
    return;
  }

  if (!isSuccessfulRefreshBodyResponse(xhr)) {
    return;
  }

  const fromBody = (event.detail?.elt ?? event.detail?.requestConfig?.elt) === root.body;
  const startUrl = requestStartUrls.get(xhr);
  // Shell-scoped triggers (document.body, such as selectors) queue one follow-up refresh
  // when blocked by an in-flight navigation; tab-scoped saves skip once the page has changed.
  if (fromBody) {
    if (hasPendingNavigation()) {
      schedulePendingSelectorRefresh();
    }
    return;
  }

  if (startUrl && !isSamePage(startUrl, getCurrentPageUrl())) {
    skipNextRefreshBodyTrigger();
  }
};

/**
 * Records request start URLs and tracks in-flight body refreshes and page navigations
 * once HTMX has committed to sending the XHR.
 * @param {CustomEvent} event - HTMX beforeSend event.
 * @param {Document} [root=document] - Document owning the request elements.
 * @returns {void}
 */
export const handleRefreshBodyBeforeSend = (event, root = document) => {
  const detail = event.detail;
  const xhr = detail?.xhr;
  if (!xhr) {
    return;
  }

  const startUrl = getCurrentPageUrl();
  requestStartUrls.set(xhr, startUrl);

  if (isRefreshBodyEvent(event, root)) {
    abortActiveBodyRefresh();
    activeBodyRefreshXhr = xhr;
    return;
  }

  const tracking = classifyNavigation(getNavigationTargetUrl(detail), startUrl);
  if (!tracking) {
    return;
  }

  // Any newer tracked navigation supersedes older in-flight navigations and history refetches.
  abortActiveHistoryXhr();
  abortInFlightNavigations();

  navigationXhrs.add(xhr);
  inFlightNavigationXhrs.add(xhr);
  xhr.addEventListener?.(
    "loadend",
    () => {
      if (inFlightNavigationXhrs.delete(xhr)) {
        scheduleIdleNavigationFallback();
      }
    },
    { once: true },
  );
  if (!tracking.samePage) {
    abortActiveBodyRefresh();
    transitionAlertToNavigation();
  }
};

/**
 * Cancels a body refresh before HTMX sends it when its source request became stale
 * or a page navigation is already in flight.
 * @param {CustomEvent} event - HTMX confirm event.
 * @param {Document} [root=document] - Document owning the body element.
 * @returns {void}
 */
export const handleRefreshBodyConfirm = (event, root = document) => {
  if (!isRefreshBodyEvent(event, root)) {
    return;
  }

  const shouldSkip = skipNextRefreshBody || hasPendingNavigation();
  skipNextRefreshBody = false;
  if (shouldSkip) {
    event.preventDefault();
  }
};

/** Aborts superseded requests and holds any pending alert until history restore finishes. */
export const handleRefreshBodyHistoryCacheHit = () => {
  supersedeForHistoryRestore();
};

/**
 * Tracks an async HTMX history cache-miss fetch as an in-flight navigation so stale
 * requests are aborted and save alerts wait until history restoration finishes.
 * @param {CustomEvent} event - HTMX historyCacheMiss event.
 * @returns {void}
 */
export const handleRefreshBodyHistoryCacheMiss = (event) => {
  supersedeForHistoryRestore();

  const xhr = event.detail?.xhr;
  if (xhr) {
    activeHistoryXhr = xhr;
    xhr.addEventListener?.(
      "loadend",
      () => {
        if (activeHistoryXhr === xhr) {
          activeHistoryXhr = null;
          scheduleIdleNavigationFallback();
        }
      },
      { once: true },
    );
  }
};

/**
 * Flushes any pending save alert after HTMX finishes restoring a history snapshot
 * and navigation overlay cleanup has run.
 * @param {CustomEvent} [event] - HTMX historyRestore event.
 * @returns {void}
 */
export const handleRefreshBodyHistoryRestore = (event) => {
  if (event?.detail?.cacheMiss) {
    activeHistoryXhr = null;
  }
  abortActiveBodyRefresh();
  if (
    pendingSaveSuccessAlert?.mode === PENDING_ALERT_MODE.NAVIGATION &&
    !hasPendingNavigation() &&
    !pendingSelectorRefreshCleanup
  ) {
    const pending = clearPendingSaveSuccessAlert();
    // Defer past synchronous htmx:historyRestore overlay cleanup so the alert stays visible.
    window.setTimeout(() => pending.showAlert(pending.message), 0);
  }
  if (pendingSelectorRefreshCleanup) {
    window.setTimeout(flushPendingSelectorRefresh, 0);
  }
};

/** Checks whether a navigation, outer-tab preload, or history fetch is currently in flight. */
export const hasPendingNavigation = () =>
  inFlightNavigationXhrs.size > 0 || pendingPreloadCount > 0 || Boolean(activeHistoryXhr);

/**
 * Checks whether an HTMX request or lifecycle event targets a full-page or dashboard
 * navigation rather than an inner partial fragment.
 * @param {object} detail - HTMX event detail.
 * @param {Element} requestElement - Element initiating the request.
 * @returns {boolean} True when the request navigates the page or dashboard layout.
 */
export const isFullPageNavigationRequest = (detail, requestElement) => {
  if (
    detail.boosted === true ||
    detail.requestConfig?.boosted === true ||
    isNavigationSwap({ detail: { target: detail.target } })
  ) {
    return true;
  }

  const pushUrlOwner = requestElement.closest(HTMX_PUSH_URL_SELECTOR);
  const pushUrl = (pushUrlOwner?.getAttribute("hx-push-url") ?? pushUrlOwner?.dataset.hxPushUrl ?? "")
    .trim()
    .toLowerCase();
  return Boolean(pushUrl && pushUrl !== "false");
};

/**
 * Checks whether an HTMX lifecycle event belongs to the document body's refresh-body trigger.
 * @param {CustomEvent} event - HTMX lifecycle event.
 * @param {Document} [root=document] - Document owning the body element.
 * @returns {boolean} True when the event belongs to a refresh-body request on document.body.
 */
export const isRefreshBodyEvent = (event, root = document) => {
  const detail = event.detail;
  const requestElement = detail?.elt ?? detail?.requestConfig?.elt;
  const triggeringEvent = detail?.triggeringEvent ?? detail?.requestConfig?.triggeringEvent;
  return requestElement === root.body && triggeringEvent?.type === REFRESH_BODY_TRIGGER;
};

/**
 * Checks whether two page URLs represent the same page, ignoring dashboard pagination
 * and filter parameters in IGNORED_DASHBOARD_PAGE_PARAMS.
 * @param {string} leftUrl - First pathname and search string.
 * @param {string} rightUrl - Second pathname and search string.
 * @returns {boolean} True when both URLs point to the same page.
 */
export const isSamePage = (leftUrl, rightUrl) => {
  if (leftUrl === rightUrl) {
    return true;
  }

  try {
    const left = new URL(leftUrl, window.location.origin);
    const right = new URL(rightUrl, window.location.origin);
    if (left.pathname !== right.pathname) {
      return false;
    }

    const ignoredParams = left.pathname.startsWith("/dashboard") ? IGNORED_DASHBOARD_PAGE_PARAMS : null;
    return (
      getPageIdentityParams(left.searchParams, ignoredParams) ===
      getPageIdentityParams(right.searchParams, ignoredParams)
    );
  } catch {
    return false;
  }
};

/**
 * Checks whether a successful HTMX response triggers a body refresh.
 * @param {XMLHttpRequest|undefined|null} xhr - HTMX response XHR.
 * @returns {boolean} True when the response triggers a body refresh.
 */
export const isSuccessfulRefreshBodyResponse = (xhr) => {
  if (!xhr || xhr.status < 200 || xhr.status >= 300 || typeof xhr.getResponseHeader !== "function") {
    return false;
  }

  return hasHtmxTrigger(xhr, REFRESH_BODY_TRIGGER);
};

/** Resets module-level refresh-body and navigation coordination state for isolated tests. */
export const resetRefreshBodyState = () => {
  activeBodyRefreshXhr = null;
  activeHistoryXhr = null;
  inFlightNavigationXhrs.clear();
  pendingPreloadCount = 0;
  skipNextRefreshBody = false;
  clearPendingSaveSuccessAlert();
  clearPendingSelectorRefresh();
};

/**
 * Coordinates showing a declarative save success alert across body refresh, in-flight
 * navigation, and detached-form completion paths.
 * @param {{
 *   message: string,
 *   responseElement: Element,
 *   showAlert: (message: string) => void,
 *   xhr: XMLHttpRequest|object|undefined|null
 * }} options - Save alert coordination options.
 * @returns {void}
 */
export const scheduleSaveSuccessAlert = ({ message, responseElement, showAlert, xhr }) => {
  const startUrl = getRequestStartUrl(xhr);
  if (startUrl && hasPendingNavigation()) {
    setPendingSaveSuccessAlert({ message, mode: PENDING_ALERT_MODE.NAVIGATION, showAlert });
    return;
  }

  if (startUrl && (!isSamePage(startUrl, getCurrentPageUrl()) || !responseElement.isConnected)) {
    showAlert(message);
    return;
  }

  setPendingSaveSuccessAlert({ message, mode: PENDING_ALERT_MODE.BODY_REFRESH, showAlert });
};

/** Aborts the currently active body refresh request when present. */
const abortActiveBodyRefresh = () => {
  if (!activeBodyRefreshXhr) {
    return;
  }

  const staleXhr = activeBodyRefreshXhr;
  activeBodyRefreshXhr = null;
  staleXhr.abort?.();
};

/** Aborts the currently active HTMX history cache-miss fetch when present. */
const abortActiveHistoryXhr = () => {
  if (!activeHistoryXhr) {
    return;
  }

  const staleXhr = activeHistoryXhr;
  activeHistoryXhr = null;
  staleXhr.abort?.();
};

/** Aborts any older tracked navigation XHRs superseded by a newer navigation or history restore. */
const abortInFlightNavigations = () => {
  for (const previousXhr of Array.from(inFlightNavigationXhrs)) {
    inFlightNavigationXhrs.delete(previousXhr);
    previousXhr.abort?.();
  }
};

/**
 * Classifies whether a navigation target URL should be tracked and whether it
 * stays on the current page.
 * @param {string|null} targetUrl - Normalized destination URL.
 * @param {string} fromUrl - Current page URL when the navigation starts.
 * @returns {{ samePage: boolean }|null} Tracking metadata, or null when untracked.
 */
const classifyNavigation = (targetUrl, fromUrl) => {
  if (!targetUrl) {
    return null;
  }

  const samePage = isSamePage(targetUrl, fromUrl);
  const trackSamePage =
    samePage &&
    (hasPendingNavigation() ||
      Boolean(pendingSelectorRefreshCleanup) ||
      pendingSaveSuccessAlert?.mode === PENDING_ALERT_MODE.NAVIGATION);
  if (samePage && !trackSamePage) {
    return null;
  }

  return { samePage };
};

/** Clears any pending save success alert and returns the cleared entry, if any. */
const clearPendingSaveSuccessAlert = () => {
  const pending = pendingSaveSuccessAlert;
  if (!pending) {
    return null;
  }

  pendingSaveSuccessAlert = null;
  pending.cleanup();
  return pending;
};

/** Clears any queued selector-driven body refresh and removes its settle listener. */
const clearPendingSelectorRefresh = () => {
  if (!pendingSelectorRefreshCleanup) {
    return;
  }

  const cleanup = pendingSelectorRefreshCleanup;
  pendingSelectorRefreshCleanup = null;
  cleanup();
};

/** Dispatches a queued selector-driven body refresh once no navigation remains in flight. */
const flushPendingSelectorRefresh = () => {
  if (!pendingSelectorRefreshCleanup || hasPendingNavigation()) {
    return;
  }

  clearPendingSelectorRefresh();
  // Keep any pending save confirmation alive past the selector's follow-up body swap.
  if (pendingSaveSuccessAlert?.mode === PENDING_ALERT_MODE.NAVIGATION) {
    const { message, showAlert } = pendingSaveSuccessAlert;
    setPendingSaveSuccessAlert({ message, mode: PENDING_ALERT_MODE.BODY_REFRESH, showAlert });
  }
  document.body?.dispatchEvent(new Event(REFRESH_BODY_TRIGGER, { bubbles: true }));
};

/**
 * Returns the normalized destination URL when an HTMX request is a GET page or
 * dashboard navigation, or null for non-navigation requests.
 * @param {object} detail - HTMX beforeSend event detail.
 * @returns {string|null} Destination pathname and search string, or null.
 */
const getNavigationTargetUrl = (detail) => {
  const requestConfig = detail?.requestConfig;
  const requestElement = detail.elt ?? requestConfig?.elt;
  if (
    requestConfig?.verb?.toLowerCase() !== "get" ||
    !(requestElement instanceof Element) ||
    requestElement.matches("[data-keeps-alerts]") ||
    !isFullPageNavigationRequest(detail, requestElement)
  ) {
    return null;
  }

  return resolvePageUrl(detail.pathInfo?.finalRequestPath || requestConfig.path);
};

/**
 * Serializes the page-identifying query parameters in sorted order, excluding
 * any ignored pagination and filter parameters.
 * @param {URLSearchParams} searchParams - Parsed URL query parameters.
 * @param {Set<string>|null} ignoredParams - Parameter names to ignore, or null to keep all.
 * @returns {string} Canonical identity query string.
 */
const getPageIdentityParams = (searchParams, ignoredParams) =>
  Array.from(searchParams.entries())
    .filter(([name]) => !ignoredParams?.has(name))
    .sort(([leftName, leftValue], [rightName, rightValue]) =>
      leftName === rightName ? leftValue.localeCompare(rightValue) : leftName.localeCompare(rightName),
    )
    .map(([name, value]) => `${name}=${value}`)
    .join("&");

/**
 * Checks whether any navigation other than the currently settling XHR is still pending.
 * Covers swaps using `settle:0`, where htmx:afterSettle fires before htmx:afterRequest removes the XHR.
 * @param {XMLHttpRequest|object|null|undefined} settlingXhr - XHR belonging to the settling swap.
 * @returns {boolean} True when another navigation, preload, or history fetch is pending.
 */
const hasOtherPendingNavigation = (settlingXhr) => {
  if (pendingPreloadCount > 0 || activeHistoryXhr) {
    return true;
  }

  for (const xhr of inFlightNavigationXhrs) {
    if (xhr !== settlingXhr) {
      return true;
    }
  }

  return false;
};

/**
 * Checks whether an htmx:afterSettle event finishes the last pending navigation swap.
 * History swaps omit xhr and are flushed on htmx:historyRestore after overlay cleanup.
 * @param {CustomEvent} event - HTMX afterSettle event.
 * @returns {boolean} True when the event completes the final pending navigation.
 */
const isCompletedNavigationSettle = (event) => {
  const xhr = event.detail?.xhr;
  if (!xhr || hasOtherPendingNavigation(xhr)) {
    return false;
  }

  return isNavigationSwap({ detail: { target: event.target } }) || navigationXhrs.has(xhr);
};

/**
 * Resolves a request path into a pathname and query string relative to the current location.
 * @param {string|undefined|null} rawPath - Request path or URL.
 * @returns {string|null} Normalized pathname and search string, or null when invalid.
 */
const resolvePageUrl = (rawPath) => {
  if (!rawPath) {
    return null;
  }

  try {
    const resolved = new URL(rawPath, window.location.href);
    return `${resolved.pathname}${resolved.search}`;
  } catch {
    return null;
  }
};

/** Flushes a pending navigation alert or selector refresh if all navigations ended without settling. */
const scheduleIdleNavigationFallback = () => {
  if (
    hasPendingNavigation() ||
    (!pendingSelectorRefreshCleanup && pendingSaveSuccessAlert?.mode !== PENDING_ALERT_MODE.NAVIGATION)
  ) {
    return;
  }

  const pending = pendingSaveSuccessAlert;
  // Defer one macrotask so a replacement click (hx-sync:replace) or boosted error alert runs first.
  window.setTimeout(() => {
    if (hasPendingNavigation()) {
      return;
    }

    if (pendingSelectorRefreshCleanup) {
      flushPendingSelectorRefresh();
    }

    if (pendingSaveSuccessAlert === pending && pending?.mode === PENDING_ALERT_MODE.NAVIGATION) {
      clearPendingSaveSuccessAlert();
      if (!globalThis.Swal?.isVisible?.()) {
        pending.showAlert(pending.message);
      }
    }
  }, 0);
};

/** Queues one selector-driven body refresh to run once the active navigation settles. */
const schedulePendingSelectorRefresh = () => {
  if (pendingSelectorRefreshCleanup) {
    return;
  }

  const handleSettle = (event) => {
    if (!isCompletedNavigationSettle(event)) {
      return;
    }

    inFlightNavigationXhrs.delete(event.detail.xhr);
    flushPendingSelectorRefresh();
  };
  document.addEventListener("htmx:afterSettle", handleSettle);
  pendingSelectorRefreshCleanup = () => document.removeEventListener("htmx:afterSettle", handleSettle);
};

/**
 * Replaces the active pending save alert with a body-refresh or navigation settle lifecycle.
 * @param {{
 *   message: string,
 *   mode: string,
 *   showAlert: (message: string) => void
 * }} config - Pending alert configuration.
 * @returns {void}
 */
const setPendingSaveSuccessAlert = ({ message, mode, showAlert }) => {
  clearPendingSaveSuccessAlert();

  if (mode === PENDING_ALERT_MODE.NAVIGATION) {
    const handleNavigationSettle = (event) => {
      if (!isCompletedNavigationSettle(event)) {
        return;
      }

      if (pendingSelectorRefreshCleanup) {
        return;
      }

      showPendingSaveSuccessAlert();
    };
    document.addEventListener("htmx:afterSettle", handleNavigationSettle);
    pendingSaveSuccessAlert = {
      cleanup: () => document.removeEventListener("htmx:afterSettle", handleNavigationSettle),
      message,
      mode,
      showAlert,
    };
    return;
  }

  let timeoutId;
  let listenerAttached = false;
  const handleBodyRefreshSettle = (event) => {
    if (event.target === document.body) {
      showPendingSaveSuccessAlert();
    }
  };

  let startTimerId = window.setTimeout(() => {
    startTimerId = undefined;
    if (pendingSaveSuccessAlert?.mode !== PENDING_ALERT_MODE.BODY_REFRESH) {
      return;
    }

    timeoutId = window.setTimeout(() => {
      timeoutId = undefined;
      if (!activeBodyRefreshXhr) {
        clearPendingSaveSuccessAlert();
      }
    }, BODY_REFRESH_SUCCESS_TIMEOUT_MS);
    listenerAttached = true;
    document.addEventListener("htmx:afterSettle", handleBodyRefreshSettle);
  }, 0);

  pendingSaveSuccessAlert = {
    cleanup: () => {
      if (startTimerId !== undefined) {
        window.clearTimeout(startTimerId);
      }
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
      }
      if (listenerAttached) {
        document.removeEventListener("htmx:afterSettle", handleBodyRefreshSettle);
      }
    },
    message,
    mode,
    showAlert,
  };
};

/** Clears and displays the currently pending save success alert, if any. */
const showPendingSaveSuccessAlert = () => {
  const pending = clearPendingSaveSuccessAlert();
  pending?.showAlert(pending.message);
};

/** Suppresses the synchronous refresh-body trigger about to be dispatched by HTMX. */
const skipNextRefreshBodyTrigger = () => {
  skipNextRefreshBody = true;
  queueMicrotask(() => {
    skipNextRefreshBody = false;
  });
};

/** Aborts superseded requests and moves any body-refresh alert to wait for history restore. */
const supersedeForHistoryRestore = () => {
  abortActiveHistoryXhr();
  abortInFlightNavigations();
  abortActiveBodyRefresh();
  transitionAlertToNavigation();
};

/** Moves a pending body-refresh alert into navigation mode so it survives a swap or restore. */
const transitionAlertToNavigation = () => {
  if (pendingSaveSuccessAlert?.mode !== PENDING_ALERT_MODE.BODY_REFRESH) {
    return;
  }

  const { message, showAlert } = pendingSaveSuccessAlert;
  setPendingSaveSuccessAlert({ message, mode: PENDING_ALERT_MODE.NAVIGATION, showAlert });
};

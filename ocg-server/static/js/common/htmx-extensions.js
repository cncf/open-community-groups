import {
  getRateLimitMessage,
  handleHtmxResponse,
  isErrorAlertShown,
  showErrorAlert,
  showSuccessAlert,
} from "/static/js/common/alerts.js";
import {
  addLoadedDashboardContextHeaders,
  isDashboardContextReloadRequested,
  reloadIfDashboardContextStale,
} from "/static/js/common/dashboard-context.js";
import {
  addLoadedCommitShaHeader,
  isDeploymentReloadRequested,
  reloadIfDeploymentChanged,
} from "/static/js/common/deployment-version.js";
import {
  handleRefreshBodyAfterRequest,
  handleRefreshBodyBeforeOnLoad,
  handleRefreshBodyBeforeSend,
  handleRefreshBodyConfirm,
  handleRefreshBodyHistoryCacheHit,
  handleRefreshBodyHistoryCacheMiss,
  handleRefreshBodyHistoryRestore,
  isFullPageNavigationRequest,
  isRefreshBodyEvent,
  isSuccessfulRefreshBodyResponse,
  scheduleSaveSuccessAlert,
} from "/static/js/common/refresh-body.js";
import { resolveUserLoggedIn } from "/static/js/common/user-session.js";

// Tracks event roots already wired so repeated initialization stays idempotent.
const responseHandlerRoots = new WeakSet();
// Tracks XHRs whose declarative response message was already displayed.
const handledDeclarativeResponseXhrs = new WeakSet();
const htmxResponseSelector = "[data-htmx-response]";
const HTMX_EXCLUDE_SELECTOR = "[hx-exclude], [data-hx-exclude]";
const HTMX_KEEP_EMPTY_SELECTOR = "[data-hx-keep-empty]";
// Matches the hx-preserve attribute in response markup, with or without a value.
const HTMX_PRESERVE_ATTRIBUTE_PATTERN =
  /\s+(?:data-)?hx-preserve(?:=(?:"[^"]*"|'[^']*'|[^\s>]*))?(?=[\s/>])/gi;
const HTMX_SWAP_SELECTOR = "[hx-swap], [data-hx-swap]";
// Requests that only serve logged-in users, such as enrollment and membership checks.
const LOGIN_REQUIRED_SELECTOR = "[data-ocg-requires-login]";
// Alert text for a boosted navigation that failed without a server message to show.
const NAVIGATION_ERROR_MESSAGE = "Something went wrong loading the page. Please try again later.";

/**
 * Finds the closest response owner from whichever element HTMX exposes.
 *
 * Different HTMX lifecycle events point at the swapped element, the request
 * element, or the original trigger, so all three are checked for nested controls.
 * @param {CustomEvent} event HTMX lifecycle event.
 * @returns {Element|null} Declarative response element when present.
 */
export const getDeclarativeHtmxResponseElement = (event) => {
  if (isRefreshBodyEvent(event)) {
    return null;
  }

  const candidates = [
    event.detail?.elt,
    event.detail?.requestConfig?.elt,
    event.detail?.requestConfig?.triggeringEvent?.target,
  ];

  for (const candidate of candidates) {
    if (!(candidate instanceof Element)) {
      continue;
    }

    const responseElement = candidate.closest(htmxResponseSelector);
    if (responseElement) {
      return responseElement;
    }
  }

  return null;
};

/**
 * Filters HTMX parameters by trimming strings and dropping selected empty values.
 * @param {FormData|URLSearchParams} source Source entries collection.
 * @param {boolean} dropZero Whether the string "0" should be treated as empty.
 * @param {Set<string>} keepEmptyNames Parameter names whose empty values must remain.
 * @returns {Array<[string, FormDataEntryValue|string]>} Filtered entries.
 */
const filterHtmxEntries = (source, dropZero, keepEmptyNames = new Set()) => {
  const filteredEntries = [];

  for (const [key, rawValue] of source.entries()) {
    const normalizedValue = typeof rawValue === "string" ? rawValue.trim() : String(rawValue);
    const isEmptyValue = normalizedValue === "" || (dropZero && normalizedValue === "0");

    if (isEmptyValue && !keepEmptyNames.has(key)) {
      continue;
    }

    filteredEntries.push([key, typeof rawValue === "string" ? normalizedValue : rawValue]);
  }

  return filteredEntries;
};

/**
 * Reads parameter names exempted from empty-value filtering for a request.
 * @param {Element|undefined|null} requestElement HTMX request element.
 * @returns {Set<string>} Parameter names whose empty values must remain.
 */
const getHtmxKeepEmptyNames = (requestElement) => {
  if (!(requestElement instanceof Element)) {
    return new Set();
  }

  const keepEmptyOwner = requestElement.closest(HTMX_KEEP_EMPTY_SELECTOR);
  return new Set((keepEmptyOwner?.dataset.hxKeepEmpty || "").split(/\s+/).filter(Boolean));
};

/**
 * Replaces the contents of a mutable HTMX parameters collection.
 * @param {FormData|URLSearchParams} parameters Mutable parameters collection.
 * @param {Array<[string, FormDataEntryValue|string]>} entries Filtered entries.
 * @returns {void}
 */
const replaceHtmxEntries = (parameters, entries) => {
  // Snapshot keys before deleting so live FormData/URLSearchParams iterators do not skip entries.
  for (const key of Array.from(parameters.keys())) {
    parameters.delete(key);
  }

  for (const [key, value] of entries) {
    parameters.append(key, value);
  }
};

/**
 * Deletes a submitted parameter from any mutable HTMX parameters shape.
 * @param {FormData|URLSearchParams|Object} parameters HTMX parameters collection.
 * @param {string} name Parameter name.
 * @returns {void}
 */
const deleteHtmxParameter = (parameters, name) => {
  if (typeof parameters.delete === "function") {
    parameters.delete(name);
    return;
  }

  delete parameters[name];
};

/**
 * Builds an HTMX extension that removes empty values before request encoding.
 * @param {boolean} dropZero Whether the string "0" should be treated as empty.
 * @returns {object} HTMX extension definition.
 */
export const createNoEmptyValuesExtension = (dropZero) => ({
  onEvent: (name, event) => {
    if (name !== "htmx:configRequest") {
      return true;
    }

    const request = event.detail;
    if (request.verb !== "get" || !request.useUrlParams) {
      return true;
    }

    const keepEmptyNames = getHtmxKeepEmptyNames(request.elt);
    const filteredParameters = new FormData();
    for (const [key, value] of filterHtmxEntries(request.formData, dropZero, keepEmptyNames)) {
      filteredParameters.append(key, value);
    }

    request.formData = filteredParameters;
    request.parameters = filteredParameters;

    return true;
  },
  encodeParameters: (_xhr, parameters, requestElement) => {
    const keepEmptyNames = getHtmxKeepEmptyNames(requestElement);
    replaceHtmxEntries(parameters, filterHtmxEntries(parameters, dropZero, keepEmptyNames));
    return null;
  },
});

/**
 * Reports a boosted navigation that ended without a page: an error status, a network error or a
 * timeout. The current page stays, and a rate limit rejection shows the server's wait message.
 * @param {CustomEvent} event HTMX responseError, sendError or timeout event.
 * @returns {void}
 */
export const handleBoostedNavigationError = (event) => {
  const xhr = event.detail?.xhr;
  if (event.detail?.boosted !== true || isDeploymentReloadRequested()) {
    return;
  }

  // A declarative owner already reported this response
  if (xhr && handledDeclarativeResponseXhrs.has(xhr)) {
    return;
  }

  const message = getRateLimitMessage(xhr) || NAVIGATION_ERROR_MESSAGE;
  // A replayed double click fails the same way, so one alert stays on screen
  if (!isErrorAlertShown(message)) {
    showErrorAlert(message);
  }
};

/**
 * Allows the shared HTML not found page to replace the current body on boosted requests.
 * @param {CustomEvent} event HTMX beforeSwap event.
 * @returns {void}
 */
export const handleNotFoundBeforeSwap = (event) => {
  if (isDeploymentReloadRequested()) {
    return;
  }

  const xhr = event.detail?.xhr;
  if (!xhr || xhr.status !== 404 || typeof xhr.getResponseHeader !== "function") {
    return;
  }

  if (xhr.getResponseHeader("X-OCG-Not-Found") !== "true") {
    return;
  }

  event.detail.shouldSwap = true;
  event.detail.isError = false;
};

/**
 * Keeps hx-preserve for whole-body swaps only. HTMX pulls a preserved element
 * out of the page before it knows whether the response will be inserted, so a
 * full page answering a fragment or a discarded request, such as a log-in
 * redirect or an error page, would take the header logo with it.
 * @param {CustomEvent} event HTMX beforeSwap event.
 * @param {Document} root Document whose body is the whole-page swap target.
 * @returns {void}
 */
export const handlePreserveBeforeSwap = (event, root = document) => {
  const detail = event.detail;
  if (typeof detail?.serverResponse !== "string" || !detail.serverResponse.includes("hx-preserve")) {
    return;
  }

  if (detail.target === root.body && !isDiscardedSwap(detail)) {
    return;
  }

  detail.serverResponse = detail.serverResponse.replace(HTMX_PRESERVE_ATTRIBUTE_PATTERN, "");
};

/**
 * Holds requests that only serve logged-in users until the login state is
 * known, and drops them for logged-out visitors. The server would answer those
 * with a redirect to the log-in page, which the page cannot use.
 * @param {CustomEvent} event HTMX confirm event.
 * @returns {void}
 */
export const handleLoginRequiredConfirm = (event) => {
  const requestElement = event.detail?.elt;
  if (!(requestElement instanceof Element) || !requestElement.matches(LOGIN_REQUIRED_SELECTOR)) {
    return;
  }

  event.preventDefault();
  resolveUserLoggedIn().then((loggedIn) => {
    if (loggedIn !== false && requestElement.isConnected) {
      event.detail.issueRequest();
    }
  });
};

/**
 * Adds the loaded page commit SHA to HTMX requests.
 * @param {CustomEvent} event HTMX configRequest event.
 * @param {Document} root Document used to read the loaded commit SHA.
 * @returns {void}
 */
export const handleCommitShaConfigRequest = (event, root = document) => {
  if (!event.detail) {
    return;
  }

  event.detail.headers = event.detail.headers || {};
  addLoadedCommitShaHeader(event.detail.headers, root);
};

/**
 * Reloads the page before HTMX processes a stale dashboard context intercept.
 * Cancelling the event stops HTMX response handling; stopping propagation keeps
 * later declarative response handlers from reading the 204 as a success.
 * @param {CustomEvent} event HTMX beforeOnLoad event.
 * @returns {void}
 */
export const handleDashboardContextBeforeOnLoad = (event) => {
  if (!event.detail) {
    return;
  }

  if (reloadIfDashboardContextStale(event.detail.xhr)) {
    event.preventDefault();
    event.stopImmediatePropagation?.();
  }
};

/**
 * Prevents fragments from a stale dashboard context from being swapped into the page.
 * @param {CustomEvent} event HTMX beforeSwap event.
 * @returns {void}
 */
export const handleDashboardContextBeforeSwap = (event) => {
  if (!event.detail) {
    return;
  }

  if (isDashboardContextReloadRequested() || reloadIfDashboardContextStale(event.detail.xhr)) {
    event.detail.shouldSwap = false;
  }
};

/**
 * Adds the loaded dashboard context to HTMX requests.
 * Body-level swaps adopt the server-side selection, so they declare no context.
 * @param {CustomEvent} event HTMX configRequest event.
 * @param {Document} root Document used to read the loaded dashboard context.
 * @returns {void}
 */
export const handleDashboardContextConfigRequest = (event, root = document) => {
  if (!event.detail || event.detail.target === root.body) {
    return;
  }

  event.detail.headers = event.detail.headers || {};
  addLoadedDashboardContextHeaders(event.detail.headers, root);
};

/**
 * Applies OCG's selector-based custom hx-exclude request parameter filtering.
 * @param {CustomEvent} event HTMX configRequest event.
 * @returns {void}
 */
export const handleHtmxExcludeConfigRequest = (event) => {
  const triggerElement = event.detail?.elt;
  const parameters = event.detail?.parameters;
  if (!(triggerElement instanceof Element) || !parameters) {
    return;
  }

  const excludeElement = triggerElement.closest(HTMX_EXCLUDE_SELECTOR);
  const excludeSelector = excludeElement?.getAttribute("hx-exclude") || excludeElement?.dataset.hxExclude;
  if (!excludeSelector) {
    return;
  }

  let excludedControls;
  try {
    excludedControls = triggerElement.ownerDocument.querySelectorAll(excludeSelector);
  } catch (error) {
    console.warn("Invalid hx-exclude selector ignored.", { selector: excludeSelector, error });
    return;
  }

  excludedControls.forEach((control) => {
    const controlName = control.getAttribute("name");
    if (controlName) {
      deleteHtmxParameter(parameters, controlName);
    }
  });
};

/**
 * Records deployment refreshes before HTMX consumes native refresh headers.
 * This keeps the one-shot post-refresh alert in deployment state and cancels
 * HX-Refresh so a dirty form is not discarded by an intercepted save.
 * @param {CustomEvent} event HTMX beforeOnLoad event.
 * @param {Document} root Document used to read the loaded commit SHA.
 * @returns {void}
 */
export const handleCommitShaBeforeOnLoad = (event, root = document) => {
  if (!event.detail) {
    return;
  }

  if (reloadIfDeploymentChanged(event.detail.xhr, root, getDeploymentRefreshOptions(event))) {
    event.preventDefault();
  }
};

/**
 * Prevents stale deployment fragments from being swapped into the loaded page.
 * @param {CustomEvent} event HTMX beforeSwap event.
 * @param {Document} root Document used to read the loaded commit SHA.
 * @returns {void}
 */
export const handleCommitShaBeforeSwap = (event, root = document) => {
  if (!event.detail) {
    return;
  }

  if (
    isDeploymentReloadRequested() ||
    reloadIfDeploymentChanged(event.detail.xhr, root, getDeploymentRefreshOptions(event))
  ) {
    event.detail.shouldSwap = false;
  }
};

/**
 * Tracks declarative request elements so responses still surface their alerts when
 * navigation detaches the element before the request completes.
 * @param {CustomEvent} event - HTMX beforeSend event.
 * @returns {void}
 */
export const handleDeclarativeBeforeSend = (event) => {
  const detail = event.detail;
  const xhr = detail?.xhr;
  const requestElement = detail?.elt ?? detail?.requestConfig?.elt;
  if (!xhr || !(requestElement instanceof Element) || !getDeclarativeHtmxResponseElement(event)) {
    return;
  }

  watchDetachedDeclarativeRequest(requestElement, xhr);
};

/**
 * Shows configured success or error alerts for declarative HTMX response elements.
 * @param {CustomEvent} event HTMX afterRequest event.
 * @returns {void}
 */
export const handleDeclarativeHtmxResponse = (event) => {
  const responseElement = getDeclarativeHtmxResponseElement(event);
  if (!responseElement) {
    return;
  }

  const xhr = event.detail?.xhr;
  if (xhr && handledDeclarativeResponseXhrs.has(xhr)) {
    return;
  }

  const successMessage = responseElement.dataset.successMessage || "";
  if (isSuccessfulRefreshBodyResponse(xhr) && successMessage) {
    if (xhr) {
      handledDeclarativeResponseXhrs.add(xhr);
    }

    scheduleSaveSuccessAlert({
      message: successMessage,
      responseElement,
      showAlert: showSuccessAlert,
      xhr,
    });
    return;
  }

  if (xhr) {
    handledDeclarativeResponseXhrs.add(xhr);
  }
  handleHtmxResponse({
    xhr,
    successMessage,
    errorMessage: responseElement.dataset.errorMessage || "Something went wrong. Please try again later.",
  });
};

/**
 * Registers the shared HTMX parameter filtering extensions.
 * @param {{defineExtension?: Function}|undefined|null} htmxInstance Global HTMX instance.
 * @returns {void}
 */
export const registerHtmxNoEmptyValuesExtensions = (htmxInstance) => {
  if (!htmxInstance || typeof htmxInstance.defineExtension !== "function") {
    return;
  }

  htmxInstance.defineExtension("no-empty-vals", createNoEmptyValuesExtension(true));
  htmxInstance.defineExtension("no-empty-vals-keep-zero", createNoEmptyValuesExtension(false));
};

/**
 * Registers shared HTMX request and response handling hooks.
 * @param {Document|undefined|null} root Event listener root.
 * @returns {void}
 */
export const registerHtmxResponseHandlers = (root = document) => {
  const eventRoot = root;
  if (!eventRoot || typeof eventRoot.addEventListener !== "function" || responseHandlerRoots.has(eventRoot)) {
    return;
  }

  eventRoot.addEventListener("htmx:confirm", handleLoginRequiredConfirm);
  eventRoot.addEventListener("htmx:confirm", handleRefreshBodyConfirm);
  eventRoot.addEventListener("htmx:configRequest", handleCommitShaConfigRequest);
  eventRoot.addEventListener("htmx:configRequest", handleDashboardContextConfigRequest);
  eventRoot.addEventListener("htmx:configRequest", handleHtmxExcludeConfigRequest);
  eventRoot.addEventListener("htmx:beforeSend", handleRefreshBodyBeforeSend);
  eventRoot.addEventListener("htmx:beforeSend", handleDeclarativeBeforeSend);
  eventRoot.addEventListener("htmx:beforeOnLoad", handleCommitShaBeforeOnLoad);
  eventRoot.addEventListener("htmx:beforeOnLoad", handleDashboardContextBeforeOnLoad);
  eventRoot.addEventListener("htmx:beforeOnLoad", handleRefreshBodyBeforeOnLoad);
  eventRoot.addEventListener("htmx:beforeOnLoad", handleDeclarativeHtmxResponse);
  eventRoot.addEventListener("htmx:beforeSwap", handleCommitShaBeforeSwap);
  eventRoot.addEventListener("htmx:beforeSwap", handleDashboardContextBeforeSwap);
  eventRoot.addEventListener("htmx:beforeSwap", handleNotFoundBeforeSwap);
  eventRoot.addEventListener("htmx:beforeSwap", handlePreserveBeforeSwap);
  eventRoot.addEventListener("htmx:beforeSwap", handleDeclarativeHtmxResponse);
  eventRoot.addEventListener("htmx:afterRequest", handleRefreshBodyAfterRequest);
  eventRoot.addEventListener("htmx:afterRequest", handleDeclarativeHtmxResponse);
  eventRoot.addEventListener("htmx:historyCacheHit", handleRefreshBodyHistoryCacheHit);
  eventRoot.addEventListener("htmx:historyCacheMiss", handleRefreshBodyHistoryCacheMiss);
  eventRoot.addEventListener("htmx:historyRestore", handleRefreshBodyHistoryRestore);
  eventRoot.addEventListener("htmx:responseError", handleBoostedNavigationError);
  eventRoot.addEventListener("htmx:sendError", handleBoostedNavigationError);
  eventRoot.addEventListener("htmx:timeout", handleBoostedNavigationError);
  responseHandlerRoots.add(eventRoot);
};

/**
 * Resolves a plain GET link navigation's destination URL for deployment reloads.
 * Only genuine full-page or dashboard-layout navigations (boosted links, links
 * pushing a browser URL, or links swapping body / #dashboard-layout) qualify;
 * partial-fragment links (such as sub-tab pagination), form submissions,
 * mutations, and background requests return null so the current page reloads safely.
 * Origin and protocol validation happens centrally in deployment-version.js.
 * @param {CustomEvent} event - HTMX beforeOnLoad or beforeSwap event.
 * @returns {string|null} Raw destination href, or null when the current page should reload.
 */
const getDeploymentRefreshNavigationUrl = (event) => {
  const detail = event.detail;
  const requestConfig = detail?.requestConfig;
  if (!requestConfig?.triggeringEvent || requestConfig.verb?.toLowerCase() !== "get") {
    return null;
  }

  const requestElement = requestConfig.elt;
  if (
    !(requestElement instanceof HTMLAnchorElement) ||
    requestElement.hasAttribute("download") ||
    (requestElement.target && requestElement.target !== "_self")
  ) {
    return null;
  }

  if (!isFullPageNavigationRequest(detail, requestElement)) {
    return null;
  }

  const rawHref = requestElement.getAttribute("href")?.trim();
  if (!rawHref || rawHref.startsWith("#")) {
    return null;
  }

  return rawHref;
};

/**
 * Builds deployment refresh options for an HTMX response event.
 * HTMX issues load-triggered and polling requests without a triggering event,
 * so those count as background requests the user did not start.
 * @param {CustomEvent} event - HTMX beforeOnLoad or beforeSwap event.
 * @returns {{ background: boolean, targetUrl: string|null }} Deployment refresh options.
 */
const getDeploymentRefreshOptions = (event) => ({
  background: !event.detail?.requestConfig?.triggeringEvent,
  targetUrl: getDeploymentRefreshNavigationUrl(event),
});

/**
 * Checks whether HTMX discards a response instead of inserting it: a response
 * override or the hx-swap the request element inherits asks for no swap.
 * @param {object} detail HTMX beforeSwap event detail.
 * @returns {boolean} True when the swap style is none.
 */
const isDiscardedSwap = (detail) => {
  const requestElement = detail.requestConfig?.elt;
  const swapOwner = requestElement instanceof Element ? requestElement.closest(HTMX_SWAP_SELECTOR) : null;
  const inheritedSwap = swapOwner?.getAttribute("hx-swap") ?? swapOwner?.dataset.hxSwap;
  const swap = detail.swapOverride || inheritedSwap || "";

  return swap.trim().split(/\s+/)[0] === "none";
};

/**
 * Forwards a declarative response when navigation detaches its element before completion.
 * @param {Element} requestElement - Element that started the HTMX request.
 * @param {XMLHttpRequest|object} xhr - In-flight XHR belonging to the request.
 * @returns {void}
 */
const watchDetachedDeclarativeRequest = (requestElement, xhr) => {
  let aborted = false;
  const handleSendAbort = (abortEvent) => {
    if (abortEvent.detail?.xhr === xhr) {
      aborted = true;
    }
  };
  const handleAfterRequest = (afterEvent) => {
    if (afterEvent.detail?.xhr !== xhr) {
      return;
    }

    requestElement.removeEventListener("htmx:afterRequest", handleAfterRequest);
    if (requestElement.isConnected) {
      requestElement.removeEventListener("htmx:sendAbort", handleSendAbort);
      return;
    }

    // Wait a microtask on status 0 so HTMX's synchronous htmx:sendAbort can flag aborts.
    if (xhr.status === 0) {
      queueMicrotask(() => {
        requestElement.removeEventListener("htmx:sendAbort", handleSendAbort);
        if (!aborted) {
          handleDeclarativeHtmxResponse(afterEvent);
        }
      });
      return;
    }

    requestElement.removeEventListener("htmx:sendAbort", handleSendAbort);
    handleDeclarativeHtmxResponse(afterEvent);
  };

  requestElement.addEventListener("htmx:sendAbort", handleSendAbort);
  requestElement.addEventListener("htmx:afterRequest", handleAfterRequest);
};

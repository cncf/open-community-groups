import { VENDOR_BUNDLES } from "/__ocg__/vendor-bundles.js";

/** Session storage key HTMX records the path of the current history entry under. */
export const HTMX_HISTORY_PATH_STORAGE_KEY = "htmx-current-path-for-history";

/** Wait message of a plain-text rate limit rejection, as the server words it. */
export const RATE_LIMIT_MESSAGE = "Too many requests from your network. Please wait 2 minutes and try again.";

/**
 * Creates an XHR fixture whose header lookup ignores case, as XMLHttpRequest does.
 * @param {object} [options] - XHR fixture options.
 * @param {number} [options.status] - Response status.
 * @param {string} [options.responseText] - Response body.
 * @param {Record<string, string>} [options.headers] - Response headers.
 * @returns {{getResponseHeader: (name: string) => string|null, responseText: string, status: number}} XHR fixture.
 */
export const createXhr = ({ status = 200, responseText = "", headers = {} } = {}) => {
  const headerValues = new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
  return {
    getResponseHeader: (name) => headerValues.get(String(name).toLowerCase()) ?? null,
    responseText,
    status,
  };
};

/**
 * Creates the XHR fixture of a plain-text rate limit rejection sent by the server.
 * @param {string} [message] - Wait message in the response body.
 * @returns {ReturnType<typeof createXhr>} XHR fixture.
 */
export const createRateLimitedXhr = (message = RATE_LIMIT_MESSAGE) =>
  createXhr({
    status: 429,
    responseText: message,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/plain; charset=utf-8",
      "Retry-After": "120",
      "X-OCG-Rate-Limited": "true",
    },
  });

/**
 * Dispatches a failed HTMX request event shaped like the ones htmx sends.
 * @param {Element} element - Request element that emits the event.
 * @param {string} [type] - Event type: htmx:responseError, htmx:sendError or htmx:timeout.
 * @param {object} [detail] - Event detail options.
 * @param {boolean} [detail.boosted] - Whether hx-boost issued the request.
 * @param {Element} [detail.target] - Resolved swap target.
 * @param {object} [detail.xhr] - Failed request.
 * @returns {CustomEvent} The dispatched event.
 */
export const dispatchHtmxRequestError = (
  element,
  type = "htmx:responseError",
  { boosted, target, xhr } = {},
) => {
  const event = new CustomEvent(type, {
    bubbles: true,
    detail: {
      boosted,
      elt: element,
      requestConfig: { boosted, elt: element },
      target,
      xhr,
    },
  });

  element.dispatchEvent(event);
  return event;
};

/**
 * Dispatches an HTMX before-request event from the provided target.
 * @param {EventTarget} target - Target that emits the event.
 * @param {object} detail - Event detail payload.
 * @param {object} options - Event options.
 * @param {boolean} options.cancelable - Whether the event can be canceled.
 * @returns {CustomEvent} The dispatched event.
 */
export const dispatchHtmxBeforeRequest = (target, detail = {}, { cancelable = false } = {}) => {
  const event = new CustomEvent("htmx:beforeRequest", {
    bubbles: true,
    cancelable,
    detail,
  });

  target.dispatchEvent(event);
  return event;
};

/**
 * Dispatches an HTMX before-on-load event with a configurable xhr payload.
 * @param {Element} target - Request element that emits the event.
 * @param {object} options - Event detail and XHR fixture options.
 * @param {number} options.status - Mock XHR status.
 * @param {string} options.responseText - Mock XHR response text.
 */
export const dispatchHtmxBeforeOnLoad = (target, { status = 200, responseText = "", ...detail } = {}) => {
  target.dispatchEvent(
    new CustomEvent("htmx:beforeOnLoad", {
      bubbles: true,
      detail: {
        elt: target,
        ...detail,
        xhr: {
          status,
          responseText,
        },
      },
    }),
  );
};

/**
 * Dispatches an HTMX after-request event with a configurable xhr payload.
 * @param {EventTarget} target - Target that emits the event.
 * @param {object} options - Event detail and XHR fixture options.
 * @param {number} options.status - Mock XHR status.
 * @param {string} options.responseText - Mock XHR response text.
 */
export const dispatchHtmxAfterRequest = (target, { status = 200, responseText = "", ...detail } = {}) => {
  target.dispatchEvent(
    new CustomEvent("htmx:afterRequest", {
      bubbles: true,
      detail: {
        ...detail,
        xhr: {
          status,
          responseText,
        },
      },
    }),
  );
};

/**
 * Dispatches an HTMX load event from the provided target.
 * @param {EventTarget} target - Target that emits the event.
 */
export const dispatchHtmxLoad = (target = document.body) => {
  target.dispatchEvent(
    new CustomEvent("htmx:load", {
      bubbles: true,
    }),
  );
};

/**
 * Dispatches an HTMX after-swap event from the provided target.
 * @param {EventTarget|null} target - Target that emits the event.
 * @param {object} detail - Event detail payload.
 */
export const dispatchHtmxAfterSwap = (target = document, detail = {}) => {
  (target ?? document).dispatchEvent(
    new CustomEvent("htmx:afterSwap", {
      bubbles: true,
      detail,
    }),
  );
};

/**
 * Loads the vendored HTMX script once into the test document.
 * @returns {Promise<object>} Global HTMX instance.
 */
export const loadBundledHtmx = async () => {
  if (!window.htmx) {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.addEventListener("load", resolve, { once: true });
      script.addEventListener("error", reject, { once: true });
      script.src = `/ocg-server${VENDOR_BUNDLES.htmx}`;
      document.head.append(script);
    });
  }
  return window.htmx;
};

/**
 * Installs a controllable XMLHttpRequest mock for real-HTMX tests.
 * @returns {{ instances: Array<object>, restore: () => void }} Captured XHR instances and restore callback.
 */
export const installMockXhr = () => {
  const OriginalXhr = window.XMLHttpRequest;
  const instances = [];

  class MockXhr {
    constructor() {
      this.headers = {};
      this.listeners = {};
      this.readyState = 0;
      this.responseHeaders = new Map([["content-type", "text/html"]]);
      this.sent = false;
      this.status = 0;
      this.response = "";
      this.responseText = "";
      this.upload = { addEventListener() {} };
      instances.push(this);
    }

    open(method, url) {
      this.method = method;
      this.url = url;
    }

    overrideMimeType() {}

    setRequestHeader(name, value) {
      this.headers[name] = value;
    }

    getAllResponseHeaders() {
      return Array.from(this.responseHeaders.entries())
        .map(([name, value]) => `${name}: ${value}`)
        .join("\r\n");
    }

    getResponseHeader(name) {
      return this.responseHeaders.get(String(name).toLowerCase()) ?? null;
    }

    addEventListener(type, listener) {
      this.listeners[type] ||= [];
      this.listeners[type].push(listener);
    }

    send() {
      this.sent = true;
    }

    abort() {
      this.aborted = true;
      const event = new ProgressEvent("abort");
      this.onabort?.(event);
      this.listeners.abort?.forEach((listener) => listener(event));
      this.listeners.loadend?.forEach((listener) => listener(new ProgressEvent("loadend")));
    }

    complete(response = "<p>Swapped</p>") {
      const {
        headers = {},
        html = "",
        status = 200,
      } = typeof response === "string" ? { html: response } : response;
      this.responseHeaders = new Map([["content-type", "text/html"]]);
      for (const [name, value] of Object.entries(headers)) {
        this.responseHeaders.set(name.toLowerCase(), value);
      }
      this.readyState = 4;
      this.status = status;
      this.response = html;
      this.responseText = html;
      this.onload?.();
      this.listeners.load?.forEach((listener) => listener());
      this.listeners.loadend?.forEach((listener) => listener(new ProgressEvent("loadend")));
    }

    fail() {
      this.readyState = 4;
      this.status = 0;
      this.onerror?.(new ProgressEvent("error"));
      this.listeners.error?.forEach((listener) => listener(new ProgressEvent("error")));
      this.listeners.loadend?.forEach((listener) => listener(new ProgressEvent("loadend")));
    }
  }

  window.XMLHttpRequest = MockXhr;
  return {
    instances,
    restore() {
      window.XMLHttpRequest = OriginalXhr;
    },
  };
};

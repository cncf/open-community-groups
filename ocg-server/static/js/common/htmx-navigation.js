// Session storage key HTMX records the path of the current history entry under.
const HTMX_HISTORY_PATH_STORAGE_KEY = "htmx-current-path-for-history";
// Class HTMX keeps on an element while its request runs (the default `requestClass`).
const REQUEST_CLASS = "htmx-request";

/**
 * Navigates to a URL using HTMX by creating a temporary boosted anchor. The anchor stays
 * while its request runs, because the page loading bar follows its request class.
 * @param {string} url URL to navigate to.
 * @returns {void}
 */
export const navigateWithHtmx = (url) => {
  const anchor = document.createElement("a");
  const listeners = new AbortController();
  const { signal } = listeners;
  const removeAnchor = () => {
    listeners.abort();
    anchor.remove();
  };

  anchor.href = url;
  anchor.setAttribute("hx-boost", "true");
  anchor.style.display = "none";
  // A body swap removes the anchor with the old page; this covers requests that fail. Removal
  // waits for the events HTMX sends right after this one, so they still reach the document.
  anchor.addEventListener("htmx:afterRequest", () => queueMicrotask(removeAnchor), { signal });
  // A snapshot saved while the request runs would bring the anchor back once restored.
  document.addEventListener("htmx:beforeHistorySave", removeAnchor, { signal });

  document.body.appendChild(anchor);
  htmx.process(anchor);
  anchor.click();

  // Remove the anchor when HTMX started no request for it.
  if (!anchor.classList.contains(REQUEST_CLASS)) {
    removeAnchor();
  }
};

/**
 * Points the path HTMX recorded for the current history entry to its URL.
 * HTMX saves the page snapshot under that path when navigating away and looks
 * it up by the entry URL on back navigation, so both must stay in sync after
 * `history.replaceState` changes the entry URL. HTMX only records the path
 * when session storage works. The storage key is an HTMX internal, so unit
 * tests check the loaded bundle still uses it.
 * @param {string} path Current history entry path and query, without the hash.
 * @returns {void}
 */
export const syncHtmxHistoryPath = (path) => {
  try {
    if (sessionStorage.getItem(HTMX_HISTORY_PATH_STORAGE_KEY) !== null) {
      sessionStorage.setItem(HTMX_HISTORY_PATH_STORAGE_KEY, path);
    }
  } catch {
    // Without session storage HTMX keeps no history snapshots to sync
  }
};

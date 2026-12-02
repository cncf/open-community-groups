import { expect, waitUntil } from "@open-wc/testing";

import { Calendar } from "/static/js/community/explore/calendar.js";
import {
  createLatestRequest,
  ExploreFetchError,
  fetchWidgetData,
  isAbortError,
  reportFetchError,
  reportRequestError,
  updateResults,
  updateResultsFromSummary,
} from "/static/js/community/explore/results.js";
import { Map as ExploreMap } from "/static/js/community/explore/map.js";
import {
  initializeExploreWidgets,
  syncNoResultsPlaceholders,
} from "/static/js/community/explore/page-controls.js";
import { waitForMicrotask } from "/tests/unit/test-utils/async.js";
import { resetDom } from "/tests/unit/test-utils/dom.js";
import { mockHtmx, mockSwal } from "/tests/unit/test-utils/globals.js";
import { createRateLimitedXhr, createXhr, RATE_LIMIT_MESSAGE } from "/tests/unit/test-utils/htmx.js";
import { mockMapLibre } from "/tests/unit/test-utils/maps.js";
import { mockFetch } from "/tests/unit/test-utils/network.js";

const RESULTS_ERROR_MESSAGE = "Something went wrong loading results. Please try again later.";
const CALENDAR_VIEW_HTML = `
  <div id="main-loading-calendar" class="hidden"></div>
  <div id="loading-calendar" class="hidden"></div>
  <div>
    <div id="calendar-box"></div>
    <div class="no-results-default hidden"></div>
    <div class="no-results-filtered hidden"></div>
  </div>
  <div id="calendar-date"></div>
  <form id="events-form" class="filters-form">
    <input name="date_from" value="2026-04-01" />
    <input name="date_to" value="2026-04-30" />
  </form>
  <input name="ts_query" value="" />
  <button id="current-month-btn"></button>
  <button id="prev-month-btn"></button>
  <button id="next-month-btn"></button>
  <script type="application/json" data-explore-calendar-data>
    { "events": [{ "event_id": "event-1", "name": "Meetup", "slug": "meetup", "starts_at": 1712000000 }] }
  </script>
`;

/**
 * Mocks FullCalendar so declarative initializers create inspectable calendars.
 * @returns {object[]} Created calendar instances.
 */
const mockFullCalendar = () => {
  const instances = [];
  globalThis.FullCalendar = {
    Calendar: class {
      constructor(element) {
        this.element = element;
        this.currentData = { viewTitle: "April 2026" };
        this.destroyCalls = 0;
        this.events = [];
        this.todayCalls = 0;
        this.nextCalls = 0;
        this.previousCalls = 0;
        this.viewDate = new Date("2026-04-01T00:00:00Z");
        instances.push(this);
      }

      // Render is a no-op because the tests inspect the captured API directly.
      render() {}
      destroy() {
        this.destroyCalls += 1;
      }
      getDate() {
        return this.viewDate;
      }
      removeAllEvents() {
        this.events = [];
      }
      addEventSource(events) {
        this.events = events.filter(Boolean);
      }
      today() {
        this.todayCalls += 1;
      }
      next() {
        this.nextCalls += 1;
      }
      prev() {
        this.previousCalls += 1;
      }
    },
  };
  return instances;
};

describe("explore helpers", () => {
  const originalFullCalendar = globalThis.FullCalendar;
  let mapLibre;
  let fetchMock;
  let htmx;
  let swal;

  beforeEach(() => {
    resetDom();
    htmx = mockHtmx();
    swal = mockSwal();
    fetchMock = mockFetch();
  });

  afterEach(() => {
    mapLibre?.restore();
    mapLibre = null;
    resetDom();
    Calendar._instance = null;
    ExploreMap._instance = null;
    fetchMock.restore();
    htmx.restore();
    swal.restore();
    if (originalFullCalendar) {
      globalThis.FullCalendar = originalFullCalendar;
    } else {
      delete globalThis.FullCalendar;
    }
  });

  it("updates the results container text", () => {
    // Build the DOM fixture with results.
    document.body.innerHTML = `<div id="results"></div>`;

    // Replace the results markup with the fetched response.
    updateResults("<p>Updated</p>");

    // The results container receives text, not trusted markup.
    expect(document.getElementById("results")?.textContent).to.equal("<p>Updated</p>");
    expect(document.getElementById("results")?.innerHTML).to.equal(
      "&lt;p&gt;Updated&lt;/p&gt;",
    );
  });

  it("updates the results container from a declarative summary marker", () => {
    // Build the DOM fixture with results and swapped summary content.
    document.body.innerHTML = `
      <div id="results"></div>
      <div id="cards-list">
        <span data-results-summary class="hidden">1-10 of 20</span>
      </div>
    `;

    // Read the summary marker from the swapped content.
    updateResultsFromSummary(document.getElementById("cards-list"));

    // The results container receives the summary marker text.
    expect(document.getElementById("results")?.textContent).to.equal("1-10 of 20");
  });

  it("updates the results container after an HTMX swap", () => {
    // Build the DOM fixture with results and swapped summary content.
    document.body.innerHTML = `
      <div id="results"></div>
      <div id="cards-list">
        <span data-results-summary class="hidden">11-20 of 20</span>
      </div>
    `;

    // Dispatch the HTMX swap event from the swapped content root.
    document.getElementById("cards-list").dispatchEvent(
      new CustomEvent("htmx:afterSwap", { bubbles: true }),
    );

    // The initialized explore module syncs the summary after swaps.
    expect(document.getElementById("results")?.textContent).to.equal("11-20 of 20");
  });

  it("shows the default no-results placeholder without active filters", () => {
    // Build the DOM fixture with an empty results state and inactive filters.
    document.body.innerHTML = `
      <div id="explore-filters">
        <form id="events-form" class="filters-form"></form>
      </div>
      <div id="cards-list">
        <div class="no-results-default hidden"></div>
        <div class="no-results-filtered hidden"></div>
      </div>
    `;

    // Sync the empty state with the current filters.
    syncNoResultsPlaceholders(document.getElementById("cards-list"));

    // The default placeholder is shown when the empty state is unfiltered.
    expect(document.querySelector(".no-results-default")?.classList.contains("hidden")).to.equal(
      false,
    );
    expect(document.querySelector(".no-results-filtered")?.classList.contains("hidden")).to.equal(
      true,
    );
  });

  it("shows the filtered no-results placeholder with active filters", () => {
    // Build the DOM fixture with an empty results state and active search.
    document.body.innerHTML = `
      <div id="entity-section">
        <div id="explore-filters">
          <form id="events-form" class="filters-form"></form>
        </div>
        <input name="ts_query" value="conference" />
      </div>
      <div id="cards-list">
        <div class="no-results-default hidden"></div>
        <div class="no-results-filtered hidden"></div>
      </div>
    `;

    // Sync the empty state with the current filters.
    syncNoResultsPlaceholders(document.getElementById("cards-list"));

    // The filtered placeholder is shown when the empty state has active filters.
    expect(document.querySelector(".no-results-default")?.classList.contains("hidden")).to.equal(
      true,
    );
    expect(document.querySelector(".no-results-filtered")?.classList.contains("hidden")).to.equal(
      false,
    );
  });

  it("leaves calendar no-results placeholders hidden for the calendar renderer", () => {
    // Build the calendar results fixture with inactive filters and hidden placeholders.
    document.body.innerHTML = `
      <div id="explore-filters">
        <form id="events-form" class="filters-form"></form>
      </div>
      <div id="calendar-results">
        <div id="calendar-box"></div>
        <div class="no-results-default hidden"></div>
        <div class="no-results-filtered hidden"></div>
      </div>
    `;

    // Sync the swapped results root before FullCalendar has finished rendering.
    syncNoResultsPlaceholders(document.getElementById("calendar-results"));

    // Calendar placeholders remain owned by the async calendar renderer.
    expect(document.querySelector(".no-results-default")?.classList.contains("hidden")).to.equal(
      true,
    );
    expect(document.querySelector(".no-results-filtered")?.classList.contains("hidden")).to.equal(
      true,
    );
  });

  it("initializes calendar widgets from declarative payloads", async () => {
    // Mock FullCalendar and render the calendar view payload.
    const calendars = mockFullCalendar();
    document.body.innerHTML = CALENDAR_VIEW_HTML;

    // Initialize the calendar from the JSON marker and use delegated controls.
    await initializeExploreWidgets(document);
    await waitForMicrotask();
    document.getElementById("current-month-btn").click();
    document.getElementById("prev-month-btn").click();
    document.getElementById("next-month-btn").click();

    // The payload initializes the calendar and the buttons call its public API.
    const [calendarApi] = calendars;
    expect(calendarApi.events).to.have.length(1);
    expect(calendarApi.todayCalls).to.equal(1);
    expect(calendarApi.previousCalls).to.equal(1);
    expect(calendarApi.nextCalls).to.equal(1);
  });

  it("binds restored calendar buttons once across afterSwap and historyRestore", async () => {
    // Render a restored calendar snapshot and trigger HTMX's restore lifecycle order.
    const calendars = mockFullCalendar();
    document.body.innerHTML = CALENDAR_VIEW_HTML;
    document.body.dispatchEvent(new CustomEvent("htmx:afterSwap", { bubbles: true }));
    document.body.dispatchEvent(new CustomEvent("htmx:historyRestore", { bubbles: true }));
    await waitUntil(() => calendars.length > 0);
    await waitForMicrotask();

    // Click each month control once.
    document.getElementById("current-month-btn").click();
    document.getElementById("prev-month-btn").click();
    document.getElementById("next-month-btn").click();

    // Each button fires its calendar action once.
    expect(calendars).to.have.length(1);
    const [calendarApi] = calendars;
    expect(calendarApi.todayCalls).to.equal(1);
    expect(calendarApi.previousCalls).to.equal(1);
    expect(calendarApi.nextCalls).to.equal(1);
  });

  it("destroys the calendar after a swap removes the calendar view", async () => {
    // Initialize the calendar inside the swappable explore view.
    const calendars = mockFullCalendar();
    document.body.innerHTML = `<div id="explore-view">${CALENDAR_VIEW_HTML}</div>`;
    await initializeExploreWidgets(document);
    await waitForMicrotask();
    const [calendarApi] = calendars;

    // A swap that keeps the calendar view leaves the calendar alive.
    document
      .getElementById("calendar-date")
      .dispatchEvent(new CustomEvent("htmx:afterSwap", { bubbles: true }));
    expect(calendarApi.destroyCalls).to.equal(0);
    expect(Calendar._instance.fullCalendar).to.equal(calendarApi);

    // Swapping in the list view destroys the calendar.
    const view = document.getElementById("explore-view");
    view.innerHTML = '<div id="cards-list"></div>';
    view.dispatchEvent(new CustomEvent("htmx:afterSwap", { bubbles: true }));
    expect(calendarApi.destroyCalls).to.equal(1);
    expect(Calendar._instance.fullCalendar).to.equal(null);
  });

  it("initializes map widgets from declarative payloads", async () => {
    mapLibre = mockMapLibre();
    document.body.innerHTML = `
      <div id="main-loading-map" class="hidden"></div>
      <div id="loading-map" class="hidden"></div>
      <div id="map-box"></div>
      <script type="application/json" data-explore-map-data data-entity="groups">
        {
          "groups": [
            {
              "slug": "malaga-js",
              "community_name": "spain",
              "latitude": 36.7213,
              "longitude": -4.4214
            }
          ],
          "bbox": { "sw_lat": 1, "sw_lon": 2, "ne_lat": 3, "ne_lon": 4 }
        }
      </script>
    `;

    // Initialize the map from the JSON marker and trigger the first load.
    await initializeExploreWidgets(document);
    await waitForMicrotask();
    await waitForMicrotask();
    await ExploreMap._instance.setupPromise;
    mapLibre.maps[0].emit("load").emit("render");

    // The map receives the declarative payload and adds valid markers.
    expect(ExploreMap._instance.entity).to.equal("groups");
    expect(document.querySelector(".marker-malaga-js")).not.to.equal(null);
    expect(mapLibre.maps[0].getSource("explore-locations").cluster).to.equal(
      true,
    );
    expect(ExploreMap._instance.state.status).to.equal("ready");
  });

  it("delegates search and clear actions to the active explore form", () => {
    // Build the DOM fixture with an explore form and search controls.
    document.body.innerHTML = `
      <div id="explore-filters">
        <form id="events-form" class="filters-form"></form>
      </div>
      <input id="ts_query" value="cloud native" />
      <button id="search-btn"></button>
      <button id="clean-search"></button>
    `;

    // Click the delegated search and clear controls.
    document.getElementById("search-btn").click();
    document.getElementById("clean-search").click();

    // The active form is triggered and the search input is cleared.
    expect(document.getElementById("ts_query")?.value).to.equal("");
    expect(htmx.triggerCalls).to.deep.equal([
      [document.getElementById("events-form"), "change"],
      [document.getElementById("events-form"), "change"],
    ]);
  });

  it("delegates sort changes and syncs event sort inputs", () => {
    // Build the DOM fixture with event sort controls.
    document.body.innerHTML = `
      <div id="explore-filters">
        <form id="events-form" class="filters-form"></form>
      </div>
      <input id="sort_by" value="date" />
      <input id="sort_direction" value="asc" />
      <select id="sort_selector">
        <option value="date-desc" selected>Date descending</option>
      </select>
    `;

    // Change the delegated sort selector.
    document.getElementById("sort_selector").dispatchEvent(new Event("change", { bubbles: true }));

    // The hidden sort inputs are synced before the form is triggered.
    expect(document.getElementById("sort_by")?.value).to.equal("date");
    expect(document.getElementById("sort_direction")?.value).to.equal("desc");
    expect(htmx.triggerCalls).to.deep.equal([[document.getElementById("events-form"), "change"]]);
  });

  it("delegates view mode changes and resets kind filters", () => {
    // Build the DOM fixture with view mode and kind controls.
    document.body.innerHTML = `
      <div id="explore-filters">
        <form id="events-form" class="filters-form">
          <input type="checkbox" name="kind[]" checked />
          <input type="hidden" name="date_from" value="2026-01-01" />
          <input type="hidden" name="date_to" value="2026-01-31" />
        </form>
      </div>
      <input type="radio" name="view_mode" value="map" checked />
    `;

    // Change the delegated view mode selector.
    document
      .querySelector('input[name="view_mode"]')
      .dispatchEvent(new Event("change", { bubbles: true }));

    // View mode changes clear kind and date filters before triggering the form.
    expect(document.querySelector('input[name="kind[]"]')?.checked).to.equal(false);
    expect(document.querySelector('input[name="date_from"]')?.value).to.equal("");
    expect(document.querySelector('input[name="date_to"]')?.value).to.equal("");
    expect(htmx.triggerCalls).to.deep.equal([[document.getElementById("events-form"), "change"]]);
  });

  it("delegates custom filter changes to the originating form", () => {
    // Build desktop and mobile forms to verify the event source owns the trigger.
    document.body.innerHTML = `
      <div id="explore-filters">
        <form id="events-form" class="filters-form"></form>
      </div>
      <form id="events-form-mobile" class="filters-form">
        <div id="mobile-filter"></div>
      </form>
    `;

    // Dispatch the filter event from the mobile form.
    document.getElementById("mobile-filter").dispatchEvent(
      new CustomEvent("filter-change", { bubbles: true }),
    );

    // The mobile form is triggered, even though a desktop form is also present.
    expect(htmx.triggerCalls).to.deep.equal([
      [document.getElementById("events-form-mobile"), "change"],
    ]);
  });

  it("delegates mobile filter drawer actions", () => {
    // Build the DOM fixture with mobile drawer controls.
    document.body.innerHTML = `
      <button id="open-filters"></button>
      <button id="close-filters"></button>
      <div id="drawer-filters" class="-translate-x-full"></div>
      <div id="drawer-backdrop" class="hidden"></div>
    `;

    // Open and close the mobile filters drawer through delegated clicks.
    document.getElementById("open-filters").click();
    expect(document.getElementById("drawer-filters")?.classList.contains("-translate-x-full")).to.equal(false);
    expect(document.getElementById("drawer-backdrop")?.classList.contains("hidden")).to.equal(false);
    document.getElementById("close-filters").click();

    // The drawer and backdrop return to the hidden state.
    expect(document.getElementById("drawer-filters")?.classList.contains("-translate-x-full")).to.equal(true);
    expect(document.getElementById("drawer-backdrop")?.classList.contains("hidden")).to.equal(true);
  });

  it("tracks only the latest widget data request", () => {
    // Start a request and replace it with a newer one.
    const request = createLatestRequest();
    const first = request.start();
    const second = request.start();

    // Starting a request aborts and invalidates the previous one.
    expect(first.signal.aborted).to.equal(true);
    expect(request.isCurrent(first.id)).to.equal(false);
    expect(second.signal.aborted).to.equal(false);
    expect(request.isCurrent(second.id)).to.equal(true);

    // Cancelling aborts and invalidates the latest request too.
    request.cancel();
    expect(second.signal.aborted).to.equal(true);
    expect(request.isCurrent(second.id)).to.equal(false);
  });

  it("fetches minimal explore data as json without alerts", async () => {
    // Mock the minimal response.
    const abortController = new AbortController();
    fetchMock.setImpl(async (url, options) => {
      // The request asks the search endpoint for JSON.
      expect(url).to.equal("/explore/events/search?kind=conference");
      expect(options.headers).to.be.instanceOf(Headers);
      expect(options.headers.get("Accept")).to.equal("application/json");
      expect(options.headers.get("X-OCG-Fetch")).to.equal("true");
      expect(options.signal).to.equal(abortController.signal);

      // Return the minimal envelope.
      return {
        ok: true,
        json: async () => ({ events: [{ event_id: "event-1" }], total: 1, truncated: false }),
      };
    });

    // Capture the async result.
    const result = await fetchWidgetData("events", "kind=conference", { signal: abortController.signal });

    // The parsed envelope is returned without showing an alert.
    expect(result).to.deep.equal({ events: [{ event_id: "event-1" }], total: 1, truncated: false });
    expect(swal.calls).to.have.length(0);
  });

  it("rethrows aborted requests as-is without alerts", async () => {
    // Abort the request.
    const abortError = new DOMException("The operation was aborted.", "AbortError");
    fetchMock.setImpl(async () => {
      throw abortError;
    });

    // Run the fetch call that should reject with the abort error.
    let thrownError = null;
    try {
      await fetchWidgetData("groups", "region=emea");
    } catch (error) {
      thrownError = error;
    }

    // The abort error is not wrapped and reporting it shows no alert.
    expect(thrownError).to.equal(abortError);
    expect(isAbortError(thrownError)).to.equal(true);
    reportFetchError(thrownError);
    expect(swal.calls).to.have.length(0);
  });

  it("wraps network failures without alerts", async () => {
    // Fail the request at the network level.
    const networkError = new TypeError("Failed to fetch");
    fetchMock.setImpl(async () => {
      throw networkError;
    });

    // Run the fetch call that should throw.
    let thrownError = null;
    try {
      await fetchWidgetData("groups", "region=emea");
    } catch (error) {
      thrownError = error;
    }

    // The typed error keeps the cause and no alert is shown.
    expect(thrownError).to.be.instanceOf(ExploreFetchError);
    expect(thrownError.message).to.equal("Failed to fetch groups data");
    expect(thrownError.cause).to.equal(networkError);
    expect(thrownError.status).to.equal(null);
    expect(isAbortError(thrownError)).to.equal(false);
    expect(swal.calls).to.have.length(0);
  });

  it("wraps server error responses without alerts", async () => {
    // Mock the error response.
    const headers = new Headers({ "Content-Type": "text/plain" });
    fetchMock.setImpl(async () => ({
      headers,
      ok: false,
      status: 500,
      text: async () => "Internal error",
    }));

    // Run the fetch call that should reject the error response.
    let thrownError = null;
    try {
      await fetchWidgetData("groups", "region=emea");
    } catch (error) {
      thrownError = error;
    }

    // The typed error keeps the status, headers and body, and no alert is shown.
    expect(thrownError).to.be.instanceOf(ExploreFetchError);
    expect(thrownError.message).to.equal("Failed to fetch groups data (status 500)");
    expect(thrownError.status).to.equal(500);
    expect(thrownError.headers).to.equal(headers);
    expect(thrownError.responseText).to.equal("Internal error");
    expect(swal.calls).to.have.length(0);
  });

  it("reports a rate limited widget request with the server's wait message", async () => {
    // Reject the request the way the server rejects a client over its rate limit.
    fetchMock.setImpl(
      async () =>
        new Response(RATE_LIMIT_MESSAGE, {
          status: 429,
          headers: { "Content-Type": "text/plain; charset=utf-8", "X-OCG-Rate-Limited": "true" },
        }),
    );

    // Run the fetch call and report its failure.
    let thrownError = null;
    try {
      await fetchWidgetData("events", "kind=conference");
    } catch (error) {
      thrownError = error;
    }
    reportFetchError(thrownError);

    // The error carries the response headers and the alert shows the server text.
    expect(thrownError).to.be.instanceOf(ExploreFetchError);
    expect(thrownError.headers.get("X-OCG-Rate-Limited")).to.equal("true");
    expect(swal.calls.map((call) => call.text)).to.deep.equal([RATE_LIMIT_MESSAGE]);
  });

  it("wraps invalid json responses without alerts", async () => {
    // Mock a response whose body is not valid JSON.
    const parseError = new SyntaxError("Unexpected token");
    fetchMock.setImpl(async () => ({
      ok: true,
      json: async () => {
        throw parseError;
      },
    }));

    // Run the fetch call that should reject invalid JSON.
    let thrownError = null;
    try {
      await fetchWidgetData("events", "kind=conference");
    } catch (error) {
      thrownError = error;
    }

    // The typed error keeps the parse cause and no alert is shown.
    expect(thrownError).to.be.instanceOf(ExploreFetchError);
    expect(thrownError.message).to.equal("Failed to parse events data");
    expect(thrownError.cause).to.equal(parseError);
    expect(swal.calls).to.have.length(0);
  });

  it("reports fetch failures through the results alert", () => {
    // Report a network failure and a server failure.
    reportFetchError(
      new ExploreFetchError("Failed to fetch groups data", { cause: new TypeError("Failed to fetch") }),
    );
    reportFetchError(new ExploreFetchError("Failed", { responseText: "Internal error", status: 500 }));

    // Each failure shows the results error alert.
    expect(swal.calls).to.have.length(2);
    expect(swal.calls.map((call) => call.text)).to.deep.equal([RESULTS_ERROR_MESSAGE, RESULTS_ERROR_MESSAGE]);
  });

  it("keeps the response headers of failed widget requests", () => {
    // Build failures with and without response headers.
    const headers = new Headers({ "X-OCG-Rate-Limited": "true" });
    const withHeaders = new ExploreFetchError("Failed", { headers, responseText: "Wait", status: 429 });
    const withoutHeaders = new ExploreFetchError("Failed", { status: 500 });

    // Headers are kept as given and default to null.
    expect(withHeaders.headers).to.equal(headers);
    expect(withoutHeaders.headers).to.equal(null);
  });

  it("reports rate limited fetch failures with the server text only when marked", () => {
    // Report a marked 429, an unmarked 429 and a 429 whose error has no headers.
    reportFetchError(
      new ExploreFetchError("Failed", {
        headers: new Headers({ "X-OCG-Rate-Limited": "true" }),
        responseText: `${RATE_LIMIT_MESSAGE}\n`,
        status: 429,
      }),
    );
    reportFetchError(
      new ExploreFetchError("Failed", {
        headers: new Headers({ "Content-Type": "text/html" }),
        responseText: "<html><body>Rate limited by proxy</body></html>",
        status: 429,
      }),
    );
    reportFetchError({ responseText: RATE_LIMIT_MESSAGE, status: 429 });

    // Only the marked rejection shows the server text.
    expect(swal.calls.map((call) => call.text)).to.deep.equal([
      RATE_LIMIT_MESSAGE,
      RESULTS_ERROR_MESSAGE,
      RESULTS_ERROR_MESSAGE,
    ]);
    expect(swal.calls.some((call) => "html" in call)).to.equal(false);
  });

  it("reports failed explore requests through the results alert", () => {
    // Report a marked 429, a server error, a network error and a request with no xhr.
    reportRequestError(createRateLimitedXhr());
    reportRequestError(createXhr({ status: 500, responseText: "Internal error" }));
    reportRequestError(createXhr({ status: 0 }));
    reportRequestError(null);
    reportRequestError(undefined);

    // Only the rate limit rejection shows the server text.
    expect(swal.calls.map((call) => call.text)).to.deep.equal([
      RATE_LIMIT_MESSAGE,
      RESULTS_ERROR_MESSAGE,
      RESULTS_ERROR_MESSAGE,
      RESULTS_ERROR_MESSAGE,
      RESULTS_ERROR_MESSAGE,
    ]);
  });
});

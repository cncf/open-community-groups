import { expect } from "@open-wc/testing";

import "/static/js/common/location/search-field.js";
import "/static/js/dashboard/event/ticketing/ticket-types-editor.js";
import "/static/js/dashboard/event/ticketing/discount-codes-editor.js";
import "/static/js/dashboard/group/event-selector/selector.js";
import { resetDom, mockScrollTo } from "/tests/unit/test-utils/dom.js";
import { mountLitComponent, useMountedElementsCleanup } from "/tests/unit/test-utils/lit.js";
import { mockSwal } from "/tests/unit/test-utils/globals.js";

describe("event-selector", () => {
  let swal;
  let scrollToMock;

  useMountedElementsCleanup("event-selector");

  beforeEach(() => {
    resetDom();
    swal = mockSwal();
    scrollToMock = mockScrollTo();
  });

  afterEach(() => {
    swal.restore();
    scrollToMock.restore();
  });

  // Render the component fixture.
  const renderSelector = async (properties = {}) => {
    return mountLitComponent("event-selector", {
      groupId: "group-1",
      buttonId: "copy-event-trigger",
      ...properties,
    });
  };

  it("loads primary events from upcoming and past results", async () => {
    // Render the selector fixture.
    const element = await renderSelector();

    // Prepare request calls for loading primary events from upcoming and past.
    const requestCalls = [];
    element._requestEvents = async (config) => {
      requestCalls.push(config);
      if (config.sortDirection === "asc") {
        return [
          { event_id: "future-1", name: "Future 1" },
          { event_id: "today-1", name: "Today 1" },
          { event_id: "future-3", name: "Future 3" },
        ];
      }
      return [
        { event_id: "today-1", name: "Today 1" },
        { event_id: "past-1", name: "Past 1" },
        { event_id: "past-2", name: "Past 2" },
      ];
    };

    // Configure browser state before loading upcoming and past events.
    await element._fetchPrimaryEvents();

    // Verify loads primary events from upcoming and past results.
    expect(requestCalls).to.have.length(2);
    expect(requestCalls[0]).to.include({ sortDirection: "asc", query: "" });
    expect(requestCalls[1]).to.include({ sortDirection: "desc", query: "" });
    expect(element._primaryResults.map((event) => event.event_id)).to.deep.equal([
      "future-3",
      "today-1",
      "future-1",
      "past-1",
      "past-2",
    ]);
    expect(element._results).to.deep.equal(element._primaryResults);
    expect(element._hasFetched).to.equal(true);
  });

  it("deduplicates searched events by id", async () => {
    // Render the selector fixture.
    const element = await renderSelector();
    element._query = "today";
    element._requestEvents = async () => [
      { event_id: "event-1", name: "Event 1" },
      { event_id: "event-1", name: "Event 1 duplicate" },
      { event_id: "event-2", name: "Event 2" },
    ];

    // Configure browser state before asserting it deduplicates searched events by id.
    await element._fetchEvents();

    // Search results are deduplicated by event id.
    expect(element._results.map((event) => event.event_id)).to.deep.equal(["event-1", "event-2"]);
  });

  it("keeps search results when the primary events resolve later", async () => {
    // Render the selector with a primary request that resolves on demand.
    const element = await renderSelector();
    let resolvePrimary;
    const primaryRequest = new Promise((resolve) => {
      resolvePrimary = resolve;
    });
    element._requestEvents = async (config) =>
      config.query ? [{ event_id: "match-1", name: "Match 1" }] : primaryRequest;

    // Start the primary load, then search before it resolves.
    const primaryFetch = element._fetchEvents();
    element._query = "match";
    await element._fetchEvents();
    resolvePrimary([{ event_id: "primary-1", name: "Primary 1" }]);
    await primaryFetch;

    // The late primary events are cached without replacing the search results.
    expect(element._results.map((event) => event.event_id)).to.deep.equal(["match-1"]);
    expect(element._primaryResults.map((event) => event.event_id)).to.deep.equal(["primary-1"]);
    expect(element._loading).to.equal(false);
  });

  it("ignores search results for a query that is no longer current", async () => {
    // Render the selector with search requests that resolve on demand.
    const element = await renderSelector();
    const pendingRequests = new Map();
    element._requestEvents = (config) =>
      new Promise((resolve) => {
        pendingRequests.set(config.query, resolve);
      });

    // Search twice, then resolve the newer query before the older one.
    element._query = "ma";
    const staleFetch = element._fetchEvents();
    element._query = "match";
    const currentFetch = element._fetchEvents();
    pendingRequests.get("match")([{ event_id: "match-1", name: "Match 1" }]);
    await currentFetch;
    pendingRequests.get("ma")([{ event_id: "stale-1", name: "Stale 1" }]);
    await staleFetch;

    // Only the current query updates the visible results.
    expect(element._results.map((event) => event.event_id)).to.deep.equal(["match-1"]);
    expect(element._loading).to.equal(false);
  });

  it("updates active navigation and closes the dropdown on escape", async () => {
    // Render the selector fixture.
    const element = await renderSelector();
    let selectedActiveResult = 0;

    // Open the result list with two keyboard options.
    element._isOpen = true;
    element._results = [{ event_id: "1" }, { event_id: "2" }];
    element._selectActiveResult = () => {
      selectedActiveResult += 1;
    };

    // Prepare event for updating active navigation and closes the dropdown.
    const event = {
      key: "",
      preventDefaultCalls: 0,
      preventDefault() {
        this.preventDefaultCalls += 1;
      },
    };

    // Press ArrowDown.
    event.key = "ArrowDown";
    element._handleInputKeydown(event);
    expect(element._activeIndex).to.equal(0);

    // Press ArrowUp.
    event.key = "ArrowUp";
    element._handleInputKeydown(event);
    expect(element._activeIndex).to.equal(1);

    // Press Enter.
    event.key = "Enter";
    element._handleInputKeydown(event);
    expect(selectedActiveResult).to.equal(1);

    // Press Escape.
    event.key = "Escape";
    element._handleInputKeydown(event);
    expect(element._isOpen).to.equal(false);
    expect(element._activeIndex).to.equal(-1);
    expect(event.preventDefaultCalls).to.equal(4);
  });

  it("copies event details, updates selection state, and shows success feedback", async () => {
    // Render the selector fixture.
    const element = await renderSelector();
    const appliedDetails = [];

    // Stub event-detail loading and application.
    element._isOpen = true;
    element._applyEventDetails = (details) => {
      appliedDetails.push(details);
    };
    element._fetchEventDetails = async () => ({
      event_id: "event-9",
      name: "Cloud Native Málaga",
      starts_at: 1744466400,
      timezone: "Europe/Madrid",
    });

    // Copied event details update the selection state.
    await element._handleCopyMode({ event_id: "event-9" });

    // Copied event details update selection state and show success.
    expect(appliedDetails).to.deep.equal([
      {
        event_id: "event-9",
        name: "Cloud Native Málaga",
        starts_at: 1744466400,
        timezone: "Europe/Madrid",
      },
    ]);
    expect(element.selectedEventId).to.equal("event-9");
    expect(element.selectedEvent).to.deep.equal({
      event_id: "event-9",
      name: "Cloud Native Málaga",
      starts_at: 1744466400,
      timezone: "Europe/Madrid",
    });
    expect(element._isOpen).to.equal(false);
    expect(element._copyLoading).to.equal(false);
    expect(scrollToMock.calls).to.deep.equal([{ top: 0, behavior: "smooth" }]);
    expect(swal.calls.at(-1)).to.include({
      text: "Event details copied. Update the schedule before publishing.",
      icon: "info",
    });
  });

  it("shows the copy indicator and ignores repeated copies while copying", async () => {
    // Hold the event-detail request of a copy next to the page copy indicator.
    const element = await renderSelector();
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div data-copy-indicator class="hidden"><svg-spinner label="Copying event"></svg-spinner></div>',
    );
    const indicator = document.querySelector("[data-copy-indicator]");
    let fetches = 0;
    let resolveDetails;
    element._applyEventDetails = () => {};
    element._fetchEventDetails = () => {
      fetches += 1;
      return new Promise((resolve) => {
        resolveDetails = resolve;
      });
    };
    const button = element.querySelector("#copy-event-trigger");
    expect(button.hasAttribute("aria-busy")).to.equal(false);

    // The indicator spinner shows, the trigger is busy, and repeated copies are ignored.
    const copy = element._handleCopyMode({ event_id: "event-9" });
    expect(indicator.classList.contains("hidden")).to.equal(false);
    expect(button.getAttribute("aria-busy")).to.equal("true");
    await element._handleCopyMode({ event_id: "event-10" });
    expect(fetches).to.equal(1);

    // Completing the copy hides the indicator and clears the busy state.
    resolveDetails({ event_id: "event-9", name: "Cloud Native Málaga" });
    await copy;
    expect(indicator.classList.contains("hidden")).to.equal(true);
    expect(button.hasAttribute("aria-busy")).to.equal(false);
  });

  it("describes a labelled trigger with the prompt and reports the dropdown state", async () => {
    // Render the selector named by an external label, without a selected event.
    document.body.insertAdjacentHTML(
      "beforeend",
      '<label for="copy-event-trigger">Choose an event to copy from (optional)</label>',
    );
    const element = await renderSelector();
    const button = element.querySelector("#copy-event-trigger");

    // Verify the label keeps naming the trigger and the prompt describes it.
    expect(button.getAttribute("aria-describedby")).to.equal("copy-event-trigger-value");
    expect(
      element.querySelector("#copy-event-trigger-value")?.textContent.replace(/\s+/g, " ").trim(),
    ).to.equal("Select event Choose an event to copy");

    // Verify the trigger reports the dropdown it opens and closes.
    expect(button.getAttribute("aria-expanded")).to.equal("false");
    element._isOpen = true;
    await element.updateComplete;
    expect(button.getAttribute("aria-expanded")).to.equal("true");
  });

  it("describes a labelled trigger with the selected event", async () => {
    // Render the selector named by an external label, with a selected event.
    document.body.insertAdjacentHTML(
      "beforeend",
      '<label for="copy-event-trigger">Choose an event to copy from (optional)</label>',
    );
    const element = await renderSelector({
      selectedEvent: { event_id: "event-9", name: "Cloud Native Málaga" },
      selectedEventId: "event-9",
    });
    const button = element.querySelector("#copy-event-trigger");

    // Verify the selected event preview describes the trigger.
    const preview = element.querySelector("#copy-event-trigger-value");
    expect(button.getAttribute("aria-describedby")).to.equal("copy-event-trigger-value");
    expect(button.contains(preview)).to.equal(true);
    expect(preview.textContent).to.contain("Cloud Native Málaga");
  });

  it("leaves an unlabelled trigger named by its content", async () => {
    // Render one selector without an external label and one without a button id.
    const labelless = await renderSelector();
    const idless = await renderSelector({ buttonId: "" });

    // Verify neither trigger points a description at its own content.
    expect(labelless.querySelector("button").hasAttribute("aria-describedby")).to.equal(false);
    expect(labelless.querySelector("#copy-event-trigger-value")).not.to.equal(null);
    expect(idless.querySelector("button").hasAttribute("aria-describedby")).to.equal(false);
    expect(idless.querySelector('[id$="-value"]')).to.equal(null);
    expect(idless.querySelector("button").getAttribute("aria-expanded")).to.equal("false");
  });

  it("applies copied event details into the form and resets meeting state", async () => {
    // Render the DOM fixture for applying copied event details into the form.
    document.body.innerHTML = `
      <input id="name" />
      <select id="category_id">
        <option value="">Select</option>
        <option value="10">Conference</option>
      </select>
      <select id="kind_id">
        <option value="">Select</option>
        <option value="workshop">Workshop</option>
      </select>
      <image-field name="logo_url"></image-field>
      <image-field name="logo_dark_url"></image-field>
      <image-field name="banner_url"></image-field>
      <image-field name="banner_dark_url"></image-field>
      <image-field name="banner_mobile_url"></image-field>
      <image-field name="banner_mobile_dark_url"></image-field>
      <input id="description_short" />
      <textarea id="description-textarea"></textarea>
      <input id="toggle_event_reminder_enabled" type="checkbox" />
      <input id="event_reminder_enabled" type="hidden" />
      <input id="meetup_url" />
      <input id="luma_url" />
      <select id="payment_currency_code">
        <option value="">Select currency</option>
        <option value="EUR">EUR</option>
      </select>
      <input id="external_payment_url" value="https://stale.example.com/pay" />
      <textarea id="external_payment_instructions">Stale instructions</textarea>
      <input id="external_payment_window_hours" value="24" />
      <select id="tax_behavior">
        <option value="inclusive" selected>Tax included in ticket price</option>
        <option value="exclusive">Tax added at Checkout</option>
      </select>
      <select id="tax_calculation_mode">
        <option value="automatic">Automatic</option>
        <option value="manual">Manual rates</option>
        <option value="none">No tax</option>
      </select>
      <fieldset id="manual-tax-rates-fieldset"></fieldset>
      <location-search-field
        venue-name-field-name="venue_name"
        venue-address-field-name="venue_address"
        venue-city-field-name="venue_city"
        venue-zip-code-field-name="venue_zip_code"
        state-field-name="venue_state_name"
        state-code-field-name="venue_state_code"
        country-name-field-name="venue_country_name"
        country-code-field-name="venue_country_code"
        latitude-field-name="latitude"
        longitude-field-name="longitude"
      ></location-search-field>
      <textarea id="meeting_join_instructions">filled</textarea>
      <input id="meeting_join_url" value="filled" />
      <input id="meeting_recording_url" value="filled" />
      <ticket-types-editor id="ticket-types-ui" ticket-types="[]" data-disabled="false"></ticket-types-editor>
      <discount-codes-editor id="discount-codes-ui" discount-codes="[]" data-disabled="false"></discount-codes-editor>
      <gallery-field field-name="photos_urls"></gallery-field>
      <multiple-inputs field-name="tags"></multiple-inputs>
      <user-search-selector field-name="hosts"></user-search-selector>
      <sponsors-section></sponsors-section>
      <cohosts-selector></cohosts-selector>
      <labels-editor></labels-editor>
      <sessions-section></sessions-section>
      <timezone-selector name="timezone"></timezone-selector>
      <online-event-details></online-event-details>
      <markdown-editor id="description">
        <textarea></textarea>
      </markdown-editor>
    `;

    // Wire the gallery field so copied photos can be observed.
    const gallery = document.querySelector('gallery-field[field-name="photos_urls"]');
    gallery._setImages = (images) => {
      gallery.images = images;
    };

    // Stub tag updates while copied tags are applied.
    const tags = document.querySelector('multiple-inputs[field-name="tags"]');
    tags.requestUpdate = () => {};

    // Stub host updates while copied hosts are applied.
    const hosts = document.querySelector('user-search-selector[field-name="hosts"]');
    hosts.requestUpdate = () => {};

    // Stub sponsor updates while copied sponsors are applied.
    const sponsors = document.querySelector("sponsors-section");
    sponsors.requestUpdate = () => {};

    // Keep existing co-host selection stable while copied details are applied.
    const cohosts = document.querySelector("cohosts-selector");
    cohosts.selectedCohosts = [{ group_id: "existing-cohost", name: "Existing co-host" }];

    // Track session resets while copied details are applied.
    const sessionsSection = document.querySelector("sessions-section");
    sessionsSection.sessions = [{ name: "Stale session" }];
    let sessionResets = 0;
    sessionsSection.reset = () => {
      sessionResets += 1;
      sessionsSection.sessions = [];
    };

    // Track copied labels through the labels editor public API.
    const labelsEditor = document.querySelector("labels-editor");
    const copiedLabels = [];
    labelsEditor.setLabels = (labels) => copiedLabels.push(labels);

    // Keep a reference to the ticket types UI element.
    const ticketTypesEditor = document.getElementById("ticket-types-ui");
    const discountCodesEditor = document.getElementById("discount-codes-ui");

    // Track copied image values through the image field public API.
    const imageFields = document.querySelectorAll("image-field");
    imageFields.forEach((field) => {
      field.setValue = (value) => {
        field.value = value;
      };
    });

    // Stub timezone dispatch while copied timezone data is applied.
    const timezoneSelector = document.querySelector("timezone-selector[name='timezone']");
    timezoneSelector.dispatchEvent = () => true;

    // Track how copied meeting details reset manual fields.
    const meetingDetails = document.querySelector("online-event-details");
    let resetCalls = 0;
    let manualMeetingDetails = null;
    meetingDetails.reset = () => {
      resetCalls += 1;
    };
    meetingDetails.setManualMeetingDetails = (fields) => {
      manualMeetingDetails = fields;
    };

    // Read the markdown editor before copied description data is applied.
    const editor = document.querySelector("markdown-editor#description");
    const editorTextarea = editor.querySelector("textarea");

    // Render the selector that applies the copied event details.
    const element = await renderSelector();
    let copiedRateIds = [];
    document
      .getElementById("manual-tax-rates-fieldset")
      ?.addEventListener("tax-rate-selection-updated", (event) => {
        copiedRateIds = event.detail.rateIds;
      });

    // Copied event details populate the form.
    await element._applyEventDetails({
      labels: [{ color: "#bfdbfe", event_label_id: "label-1", name: "Backend" }],
      name: "Cloud Native Málaga",
      category_name: "Conference",
      kind: "workshop",
      custom_logo_url: "https://example.com/logo.png",
      custom_logo_dark_url: "https://example.com/logo-dark.png",
      logo_url: "https://example.com/logo.png",
      logo_dark_url: "https://example.com/logo-dark.png",
      banner_url: "https://example.com/banner.png",
      banner_dark_url: "https://example.com/banner-dark.png",
      banner_mobile_url: "https://example.com/banner-mobile.png",
      banner_mobile_dark_url: "https://example.com/banner-mobile-dark.png",
      description_short: "Short description",
      description: "Long description",
      event_reminder_enabled: true,
      meetup_url: "https://meetup.com/cloud-native-malaga",
      luma_url: "https://luma.com/cloud-native-malaga",
      meeting_join_instructions: "Use your registration name when joining.",
      meeting_join_url: "https://meet.example.com/cloud-native-malaga",
      meeting_recording_url: "https://video.example.com/old-recording",
      payment_currency_code: "EUR",
      external_payment_url: "https://pay.example.com/cloud-native-malaga",
      external_payment_instructions: "Include your registration reference.",
      external_payment_window_hours: 72,
      manual_tax_rate_ids: ["txr_state", "txr_local"],
      tax_behavior: "exclusive",
      tax_calculation_mode: "manual",
      photos_urls: [" one.png ", "two.png"],
      tags: ["cloud", " malaga "],
      ticket_types: [
        {
          event_ticket_type_id: "ticket-type-1",
          title: "General admission",
          price_windows: [
            {
              amount_minor: 2500,
              event_ticket_price_window_id: "price-window-1",
              starts_at: "2026-04-01T10:00:00Z",
              ends_at: "2026-04-05T10:00:00Z",
            },
          ],
        },
      ],
      discount_codes: [
        {
          available: 12,
          available_override_active: true,
          code: "EARLY20",
          event_discount_code_id: "discount-1",
          ends_at: "2026-04-06T10:00:00Z",
          kind: "percentage",
          percentage: 20,
          starts_at: "2026-04-02T10:00:00Z",
          title: "Early supporter",
        },
      ],
      timezone: "Europe/Madrid",
      venue_address: "Av. de José Ortega y Gasset, 201",
      venue_city: "Málaga",
      venue_country_code: "ES",
      venue_country_name: "Spain",
      venue_name: "FYCMA",
      venue_state_code: "MA",
      venue_state_name: "Andalusia",
      venue_zip_code: "29006",
      latitude: 36.7213,
      longitude: -4.4214,
      hosts: [{ user: { user_id: "1", username: "alice" } }],
      sponsors: [{ name: "ACME", level: 2 }],
      cohosts: [{ group_id: "copied-cohost", name: "Copied co-host" }],
    });

    // Wait for the component to finish rendering.
    const locationSearchField = document.querySelector("location-search-field");
    await locationSearchField.updateComplete;
    await ticketTypesEditor.updateComplete;
    await discountCodesEditor.updateComplete;

    // Copied event details populate the form and reset meeting state.
    expect(document.getElementById("name")?.value).to.equal("Cloud Native Málaga (copy)");
    expect(document.getElementById("category_id")?.value).to.equal("10");
    expect(document.getElementById("kind_id")?.value).to.equal("workshop");
    expect(document.querySelector('image-field[name="logo_url"]')?.value).to.equal(
      "https://example.com/logo.png",
    );
    expect(document.querySelector('image-field[name="banner_url"]')?.value).to.equal(
      "https://example.com/banner.png",
    );
    expect(document.querySelector('image-field[name="banner_mobile_url"]')?.value).to.equal(
      "https://example.com/banner-mobile.png",
    );
    expect(document.querySelector('image-field[name="logo_dark_url"]')?.value).to.equal(
      "https://example.com/logo-dark.png",
    );
    expect(document.querySelector('image-field[name="banner_dark_url"]')?.value).to.equal(
      "https://example.com/banner-dark.png",
    );
    expect(document.querySelector('image-field[name="banner_mobile_dark_url"]')?.value).to.equal(
      "https://example.com/banner-mobile-dark.png",
    );
    expect(document.getElementById("description_short")?.value).to.equal("Short description");
    expect(editorTextarea.value).to.equal("Long description");
    expect(document.getElementById("toggle_event_reminder_enabled")?.checked).to.equal(true);
    expect(document.getElementById("event_reminder_enabled")?.value).to.equal("true");
    expect(document.getElementById("meetup_url")?.value).to.equal("https://meetup.com/cloud-native-malaga");
    expect(document.getElementById("luma_url")?.value).to.equal("https://luma.com/cloud-native-malaga");
    expect(document.getElementById("payment_currency_code")?.value).to.equal("EUR");
    expect(document.getElementById("external_payment_url")?.value).to.equal(
      "https://pay.example.com/cloud-native-malaga",
    );
    expect(document.getElementById("external_payment_instructions")?.value).to.equal(
      "Include your registration reference.",
    );
    expect(document.getElementById("external_payment_window_hours")?.value).to.equal("72");
    expect(document.getElementById("tax_behavior")?.value).to.equal("exclusive");
    expect(document.getElementById("tax_calculation_mode")?.value).to.equal("manual");
    expect(copiedRateIds).to.deep.equal(["txr_state", "txr_local"]);
    expect(document.getElementById("location-search-venue_address")?.value).to.equal(
      "Av. de José Ortega y Gasset, 201",
    );
    expect(document.getElementById("location-search-venue_city")?.value).to.equal("Málaga");
    expect(document.getElementById("location-search-venue_country_code")?.value).to.equal("ES");
    expect(document.getElementById("location-search-venue_country_name")?.value).to.equal("Spain");
    expect(document.getElementById("location-search-venue_name")?.value).to.equal("FYCMA");
    expect(document.getElementById("location-search-venue_state_name")?.value).to.equal("Andalusia");
    expect(document.getElementById("location-search-venue_state_code")?.value).to.equal("MA");
    expect(document.getElementById("location-search-venue_zip_code")?.value).to.equal("29006");
    expect(document.getElementById("meeting_join_instructions")?.value).to.equal(
      "Use your registration name when joining.",
    );
    expect(document.getElementById("meeting_join_url")?.value).to.equal(
      "https://meet.example.com/cloud-native-malaga",
    );
    expect(document.getElementById("meeting_recording_url")?.value).to.equal("");
    expect(manualMeetingDetails).to.deep.equal({
      meeting_join_instructions: "Use your registration name when joining.",
      meeting_join_url: "https://meet.example.com/cloud-native-malaga",
    });
    expect(ticketTypesEditor.querySelector('input[name="ticket_types[0][title]"]')?.value).to.equal(
      "General admission",
    );
    expect(
      ticketTypesEditor.querySelector('input[name="ticket_types[0][price_windows][0][starts_at]"]'),
    ).to.equal(null);
    expect(
      ticketTypesEditor.querySelector('input[name="ticket_types[0][price_windows][0][ends_at]"]'),
    ).to.equal(null);
    expect(ticketTypesEditor.querySelector('input[name="ticket_types[0][event_ticket_type_id]"]')).to.equal(
      null,
    );
    expect(
      ticketTypesEditor.querySelector(
        'input[name="ticket_types[0][price_windows][0][event_ticket_price_window_id]"]',
      ),
    ).to.equal(null);
    expect(discountCodesEditor.querySelector('input[name="discount_codes[0][code]"]')?.value).to.equal(
      "EARLY20",
    );
    expect(discountCodesEditor.querySelector('input[name="discount_codes[0][available]"]')?.value).to.equal(
      "12",
    );
    expect(
      discountCodesEditor.querySelector('input[name="discount_codes[0][available_override_active]"]')?.value,
    ).to.equal("true");
    expect(discountCodesEditor.querySelector('input[name="discount_codes[0][starts_at]"]')).to.equal(null);
    expect(discountCodesEditor.querySelector('input[name="discount_codes[0][ends_at]"]')).to.equal(null);
    expect(
      discountCodesEditor.querySelector('input[name="discount_codes[0][event_discount_code_id]"]'),
    ).to.equal(null);
    expect(gallery.images).to.deep.equal(["one.png", "two.png"]);
    expect(tags.items).to.deep.equal([
      { id: 0, value: "cloud" },
      { id: 1, value: "malaga" },
    ]);
    expect(hosts.selectedUsers).to.deep.equal([{ user_id: "1", username: "alice" }]);
    expect(sponsors.selectedSponsors).to.deep.equal([{ name: "ACME", level: "2" }]);
    expect(cohosts.selectedCohosts).to.deep.equal([
      { group_id: "existing-cohost", name: "Existing co-host" },
    ]);
    expect(sessionsSection.sessions).to.deep.equal([]);
    expect(sessionResets).to.equal(1);
    expect(copiedLabels).to.deep.equal([[{ color: "#bfdbfe", name: "Backend" }]]);
    expect(timezoneSelector.value).to.equal("Europe/Madrid");
    expect(resetCalls).to.equal(1);

    // Update the input before asserting it applies copied event details into the form.
    document.getElementById("meeting_join_instructions").value = "stale instructions";
    document.getElementById("meeting_join_url").value = "https://stale.example.com";
    manualMeetingDetails = null;

    // The copied event details remain in the form.
    await element._applyEventDetails({
      name: "Automatic Meeting Event",
      category_name: "Conference",
      kind: "workshop",
      meeting_requested: true,
      external_payment_instructions: "Must not survive without an external payment URL.",
      external_payment_window_hours: 12,
      ticket_types: [],
      discount_codes: [],
      photos_urls: [],
      tags: [],
      hosts: [],
      sponsors: [],
      timezone: "Europe/Madrid",
    });

    // Reapplying copied details keeps the form and meeting state in sync.
    expect(document.getElementById("meeting_join_instructions")?.value).to.equal("");
    expect(document.getElementById("meeting_join_url")?.value).to.equal("");
    expect(document.getElementById("external_payment_url")?.value).to.equal("");
    expect(document.getElementById("external_payment_instructions")?.value).to.equal("");
    expect(document.getElementById("external_payment_window_hours")?.value).to.equal("");
    expect(manualMeetingDetails).to.equal(null);
    expect(resetCalls).to.equal(2);
  });
});

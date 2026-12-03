import { expect } from "@open-wc/testing";

import {
  createNoEmptyValuesExtension,
  handleBoostedNavigationError,
  handleCommitShaBeforeOnLoad,
  handleCommitShaBeforeSwap,
  handleCommitShaConfigRequest,
  handleDashboardContextBeforeOnLoad,
  handleDashboardContextBeforeSwap,
  handleDashboardContextConfigRequest,
  handleDeclarativeBeforeSend,
  handleDeclarativeHtmxResponse,
  handleHtmxExcludeConfigRequest,
  handleLoginRequiredConfirm,
  handleNotFoundBeforeSwap,
  handlePreserveBeforeSwap,
  getDeclarativeHtmxResponseElement,
  registerHtmxNoEmptyValuesExtensions,
  registerHtmxResponseHandlers,
} from "/static/js/common/htmx-extensions.js";
import {
  handleRefreshBodyAfterRequest,
  handleRefreshBodyBeforeOnLoad,
  handleRefreshBodyBeforeSend,
  handleRefreshBodyConfirm,
  handleRefreshBodyHistoryCacheHit,
  handleRefreshBodyHistoryCacheMiss,
  handleRefreshBodyHistoryRestore,
  resetRefreshBodyState,
} from "/static/js/common/refresh-body.js";
import { keepAlertsVisible, mockSwal } from "/tests/unit/test-utils/globals.js";
import {
  resetDashboardContextReloadState,
  SELECTED_COMMUNITY_ID_HEADER,
  SELECTED_GROUP_ID_HEADER,
  setDashboardContextReloadHandler,
  STALE_DASHBOARD_CONTEXT_HEADER,
} from "/static/js/common/dashboard-context.js";
import {
  COMMIT_SHA_HEADER,
  consumePendingDeploymentRefreshAlert,
  DEPLOYMENT_RELOAD_BLOCKED_MESSAGE,
  DIRTY_DEPLOYMENT_BLOCKED_MESSAGE,
  HTMX_REFRESH_HEADER,
  REFRESH_HEADER,
  resetDeploymentReloadState,
  setDeploymentReloadHandler,
} from "/static/js/common/deployment-version.js";
import {
  createRateLimitedXhr,
  createXhr,
  dispatchHtmxRequestError,
  RATE_LIMIT_MESSAGE,
} from "/tests/unit/test-utils/htmx.js";

// Convert form data into comparable entries.
const formDataToEntries = (formData) => Array.from(formData.entries());
const waitForDelay = (delay = 0) => new Promise((resolve) => setTimeout(resolve, delay));

// Set the loaded commit SHA meta tag for deployment header checks.
const setLoadedCommitSha = (commitSha) => {
  document.head.innerHTML = `<meta name="ocg-commit-sha" content="${commitSha}">`;
};

const NAVIGATION_ERROR_MESSAGE = "Something went wrong loading the page. Please try again later.";

// Dispatch a failed HTMX request from a link wired to the boosted navigation handler. An
// explicit `boosted: undefined` stays undefined, as htmx leaves it on requests it did not boost.
const failNavigation = (type, options = {}) => {
  const { boosted, link, xhr } = { boosted: true, link: document.createElement("a"), ...options };
  link.addEventListener(type, handleBoostedNavigationError);
  dispatchHtmxRequestError(link, type, { boosted, target: document.body, xhr });
  link.removeEventListener(type, handleBoostedNavigationError);
};

describe("htmx extensions", () => {
  let swal;

  beforeEach(() => {
    swal = mockSwal();
  });

  afterEach(() => {
    swal.restore();
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    resetDashboardContextReloadState();
    resetDeploymentReloadState();
    resetRefreshBodyState();
  });

  it('registers both "no-empty-vals" variants', () => {
    // Capture extension registrations through a mock HTMX API.
    const extensions = new Map();
    const htmxMock = {
      defineExtension: (name, extension) => extensions.set(name, extension),
    };

    // Register both no-empty-values extension variants.
    registerHtmxNoEmptyValuesExtensions(htmxMock);

    // The default and keep-zero variants are both available by name.
    expect(Array.from(extensions.keys())).to.deep.equal(["no-empty-vals", "no-empty-vals-keep-zero"]);
  });

  it('drops empty strings and "0" for the default no-empty-vals extension', () => {
    // Build parameters with blank, zero, and trimmed string values.
    const extension = createNoEmptyValuesExtension(true);
    const parameters = new FormData();
    parameters.append("blank", "   ");
    parameters.append("free_ticket_amount", "0");
    parameters.append("name", "  Spring meetup  ");

    // Encode parameters with the default empty-value filtering.
    extension.encodeParameters(null, parameters, null);

    // Blank strings and zero values are removed while text is trimmed.
    expect(formDataToEntries(parameters)).to.deep.equal([["name", "Spring meetup"]]);
  });

  it("keeps empty values explicitly required by a form contract", () => {
    // Build a form that must submit an empty nested field to clear its value.
    document.body.innerHTML = `
      <form data-hx-keep-empty="payment_recipient[recipient_id]">
        <input name="payment_recipient[provider]" value="stripe">
        <input name="payment_recipient[recipient_id]" value="   ">
      </form>
    `;
    const form = document.querySelector("form");
    const parameters = new FormData(form);
    const extension = createNoEmptyValuesExtension(true);

    // Encode parameters through the form's empty-value filtering contract.
    extension.encodeParameters(null, parameters, form);

    // The marked blank remains while normal string normalization still applies.
    expect(formDataToEntries(parameters)).to.deep.equal([
      ["payment_recipient[provider]", "stripe"],
      ["payment_recipient[recipient_id]", ""],
    ]);
  });

  it('keeps "0" while still trimming and removing blank values for the keep-zero extension', () => {
    // Build parameters where zero is meaningful and blanks are not.
    const extension = createNoEmptyValuesExtension(false);
    const parameters = new FormData();
    parameters.append("blank", "   ");
    parameters.append("free_ticket_amount", "0");
    parameters.append("name", "  Spring meetup  ");

    // Encode parameters with keep-zero filtering.
    extension.encodeParameters(null, parameters, null);

    // Zero values are preserved while blank strings are removed.
    expect(formDataToEntries(parameters)).to.deep.equal([
      ["free_ticket_amount", "0"],
      ["name", "Spring meetup"],
    ]);
  });

  it("keeps free ticket amount_minor values during event-style request encoding", () => {
    // Build ticketing parameters with free ticket and discount amounts.
    const extension = createNoEmptyValuesExtension(false);
    const parameters = new FormData();
    parameters.append("ticket_types_present", "true");
    parameters.append("ticket_types[0][title]", "Free entry");
    parameters.append("ticket_types[0][price_windows][0][amount_minor]", "0");
    parameters.append("discount_codes[0][amount_minor]", "0");
    parameters.append("description_short", "   ");

    // Encode event-style parameters without dropping free amounts.
    extension.encodeParameters(null, parameters, null);

    // Free amount_minor values remain while blank description fields are removed.
    expect(formDataToEntries(parameters)).to.deep.equal([
      ["ticket_types_present", "true"],
      ["ticket_types[0][title]", "Free entry"],
      ["ticket_types[0][price_windows][0][amount_minor]", "0"],
      ["discount_codes[0][amount_minor]", "0"],
    ]);
  });

  it("filters GET formData through onEvent with the same keep-zero behavior", () => {
    // Build a GET configRequest event with formData parameters.
    const extension = createNoEmptyValuesExtension(false);
    const formData = new FormData();
    formData.append("blank", " ");
    formData.append("amount_minor", "0");
    formData.append("title", "  Free entry  ");
    const event = {
      detail: {
        formData,
        parameters: formData,
        useUrlParams: true,
        verb: "get",
      },
    };

    // Run the extension through the HTMX configRequest event hook.
    const handled = extension.onEvent("htmx:configRequest", event);

    // GET formData is filtered in place and kept as the request parameters.
    expect(handled).to.equal(true);
    expect(formDataToEntries(event.detail.formData)).to.deep.equal([
      ["amount_minor", "0"],
      ["title", "Free entry"],
    ]);
    expect(event.detail.parameters).to.equal(event.detail.formData);
  });

  it("allows marked not found pages to swap on htmx 404 responses", () => {
    // Build a marked 404 swap event from the server.
    const event = {
      detail: {
        isError: true,
        shouldSwap: false,
        xhr: {
          status: 404,
          getResponseHeader: (name) => (name === "X-OCG-Not-Found" ? "true" : null),
        },
      },
    };

    // Apply the not-found swap policy to the marked response.
    handleNotFoundBeforeSwap(event);

    // Marked not-found responses are allowed to swap without error state.
    expect(event.detail.shouldSwap).to.equal(true);
    expect(event.detail.isError).to.equal(false);
  });

  it("keeps unmarked 404 responses on the default htmx error path", () => {
    // Build an unmarked 404 swap event from the server.
    const event = {
      detail: {
        isError: true,
        shouldSwap: false,
        xhr: {
          status: 404,
          getResponseHeader: () => null,
        },
      },
    };

    // Apply the not-found swap policy to the unmarked response.
    handleNotFoundBeforeSwap(event);

    // Unmarked 404 responses stay on the default HTMX error path.
    expect(event.detail.shouldSwap).to.equal(false);
    expect(event.detail.isError).to.equal(true);
  });

  it("keeps hx-preserve only in responses that replace the whole body", () => {
    // Build a full page whose header logo is preserved across navigations.
    const logo = '<div id="site-logo" class="logo"\n     hx-preserve><img alt="" /></div>';
    const page = `${logo}<p data-hx-preserve="true">Kept</p>`;
    const strippedPage = '<div id="site-logo" class="logo"><img alt="" /></div><p>Kept</p>';
    const checker = document.createElement("div");
    checker.setAttribute("hx-swap", "none ignoreTitle:true");
    document.body.append(checker);

    // Setup swap cases: (label, event detail, preserved)
    const cases = [
      ["body swap", { target: document.body }, true],
      ["fragment swap", { target: checker }, false],
      ["discarded body swap", { requestConfig: { elt: checker }, target: document.body }, false],
      ["body swap discarded by the response", { swapOverride: "none", target: document.body }, false],
    ];

    for (const [label, detail, preserved] of cases) {
      // Apply the preserve policy to the response.
      const event = { detail: { ...detail, serverResponse: page } };
      handlePreserveBeforeSwap(event);

      // Only whole-body swaps keep the marker that lets HTMX move the live logo.
      expect(event.detail.serverResponse, label).to.equal(preserved ? page : strippedPage);
    }
  });

  it("holds login-required requests until the login state is known", async () => {
    // Render a login-required request element and a regular one.
    document.body.innerHTML = `
      <div id="menu"></div>
      <div id="checker" data-ocg-requires-login></div>
      <div id="regular"></div>
    `;
    const menu = document.getElementById("menu");
    const confirmRequest = (elementId) => {
      const request = { issued: 0 };
      const issueRequest = () => {
        request.issued += 1;
      };
      request.event = new CustomEvent("htmx:confirm", {
        cancelable: true,
        detail: { elt: document.getElementById(elementId), issueRequest },
      });
      handleLoginRequiredConfirm(request.event);

      return request;
    };

    // Regular requests are left to HTMX.
    const regular = confirmRequest("regular");
    expect(regular.event.defaultPrevented).to.equal(false);

    // Setup login cases: (menu markup, requests issued)
    const cases = [
      ['<button id="user-dropdown-button" data-logged-in="false"></button>', 0],
      ['<button id="user-dropdown-button" data-logged-in="true"></button>', 1],
      ["", 1],
    ];

    for (const [menuMarkup, issued] of cases) {
      // Hold the request while the login state resolves.
      menu.innerHTML = menuMarkup;
      const request = confirmRequest("checker");
      expect(request.event.defaultPrevented, menuMarkup).to.equal(true);
      expect(request.issued, menuMarkup).to.equal(0);
      await waitForDelay();

      // Only logged-out visitors lose the request.
      expect(request.issued, menuMarkup).to.equal(issued);
    }
  });

  it("adds the loaded commit SHA to htmx request headers", () => {
    // Store the current page commit SHA.
    setLoadedCommitSha("abc123");
    const event = {
      detail: {
        headers: {
          Existing: "value",
        },
      },
    };

    // Attach the loaded commit SHA to outgoing HTMX headers.
    handleCommitShaConfigRequest(event);

    // Existing headers stay intact and the commit SHA header is added.
    expect(event.detail.headers).to.deep.equal({
      Existing: "value",
      [COMMIT_SHA_HEADER]: "abc123",
    });
  });

  it("adds the loaded dashboard context to htmx request headers", () => {
    // Render the group dashboard layout marker.
    document.body.innerHTML =
      '<div id="dashboard-layout" data-ocg-selected-community-id="community-1" data-ocg-selected-group-id="group-1"></div>';
    const event = {
      detail: {
        headers: {
          Existing: "value",
        },
        target: document.getElementById("dashboard-layout"),
      },
    };

    // Attach the loaded context to outgoing HTMX headers.
    handleDashboardContextConfigRequest(event);

    // Existing headers stay intact and both context headers are added.
    expect(event.detail.headers).to.deep.equal({
      Existing: "value",
      [SELECTED_COMMUNITY_ID_HEADER]: "community-1",
      [SELECTED_GROUP_ID_HEADER]: "group-1",
    });
  });

  it("skips dashboard context headers for body-level swaps", () => {
    // Render the group dashboard layout marker and target the body.
    document.body.innerHTML =
      '<div id="dashboard-layout" data-ocg-selected-community-id="community-1" data-ocg-selected-group-id="group-1"></div>';
    const event = {
      detail: {
        headers: {},
        target: document.body,
      },
    };

    // Configure a request that swaps the whole body.
    handleDashboardContextConfigRequest(event);

    // Body swaps adopt the server selection and declare no context.
    expect(event.detail.headers).to.deep.equal({});
  });

  it("cancels the swap and reloads when an htmx response reports a stale dashboard context", () => {
    // Capture reload requests instead of navigating.
    let reloads = 0;
    setDashboardContextReloadHandler(() => {
      reloads += 1;
    });
    const xhr = {
      getResponseHeader: (name) => (name === STALE_DASHBOARD_CONTEXT_HEADER ? "true" : null),
    };
    const beforeOnLoadEvent = {
      detail: { xhr },
      defaultPrevented: false,
      propagationStopped: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopImmediatePropagation() {
        this.propagationStopped = true;
      },
    };
    const beforeSwapEvent = {
      detail: { shouldSwap: true, xhr },
    };

    // Handle the stale intercept through both HTMX lifecycle hooks.
    handleDashboardContextBeforeOnLoad(beforeOnLoadEvent);
    handleDashboardContextBeforeSwap(beforeSwapEvent);

    // HTMX processing and later listeners stop, the swap is cancelled, and a single reload is requested.
    expect(beforeOnLoadEvent.defaultPrevented).to.equal(true);
    expect(beforeOnLoadEvent.propagationStopped).to.equal(true);
    expect(beforeSwapEvent.detail.shouldSwap).to.equal(false);
    expect(reloads).to.equal(1);
  });

  it("keeps swapping regular htmx responses without a stale dashboard context", () => {
    // Capture reload requests instead of navigating.
    let reloads = 0;
    setDashboardContextReloadHandler(() => {
      reloads += 1;
    });
    const event = {
      detail: {
        shouldSwap: true,
        xhr: { getResponseHeader: () => null },
      },
    };

    // Handle a regular beforeSwap response.
    handleDashboardContextBeforeSwap(event);

    // The swap proceeds and no reload is requested.
    expect(event.detail.shouldSwap).to.equal(true);
    expect(reloads).to.equal(0);
  });

  it("excludes named parameters matching a custom hx-exclude selector", () => {
    document.body.innerHTML = `
      <form id="details-form">
        <input type="checkbox" name="toggle_test_event" checked>
        <input type="hidden" name="test_event" value="true">
        <input type="text" name="name" value="Spring meetup">
      </form>
      <button
        id="save-button"
        hx-exclude="input[type='checkbox'][name^='toggle_']"
        type="button"
      >
        Save
      </button>
    `;
    const parameters = {
      toggle_test_event: "enabled",
      test_event: "true",
      name: "Spring meetup",
    };

    handleHtmxExcludeConfigRequest({
      detail: {
        elt: document.getElementById("save-button"),
        parameters,
      },
    });

    expect(parameters).to.deep.equal({
      test_event: "true",
      name: "Spring meetup",
    });
  });

  it("supports inherited data-hx-exclude for FormData parameters", () => {
    document.body.innerHTML = `
      <section data-hx-exclude="input[type='checkbox'][name^='toggle_']">
        <form id="details-form">
          <input type="checkbox" name="toggle_test_event" checked>
          <input type="hidden" name="test_event" value="true">
        </form>
        <button id="save-button" type="button">Save</button>
      </section>
    `;
    const parameters = new FormData();
    parameters.append("toggle_test_event", "enabled");
    parameters.append("test_event", "true");

    handleHtmxExcludeConfigRequest({
      detail: {
        elt: document.getElementById("save-button"),
        parameters,
      },
    });

    expect(formDataToEntries(parameters)).to.deep.equal([["test_event", "true"]]);
  });

  it("warns and ignores invalid custom hx-exclude selectors", () => {
    // Capture warnings while the invalid selector is handled.
    const originalWarn = console.warn;
    const warnCalls = [];
    console.warn = (...args) => warnCalls.push(args);

    // Build the request fixture with an invalid selector.
    document.body.innerHTML = `
      <button id="save-button" hx-exclude="input[" type="button">Save</button>
    `;
    const parameters = {
      name: "Spring meetup",
    };

    // Apply exclude filtering without removing any request parameters.
    handleHtmxExcludeConfigRequest({
      detail: {
        elt: document.getElementById("save-button"),
        parameters,
      },
    });

    // The invalid selector is ignored and surfaced to the console.
    expect(parameters).to.deep.equal({
      name: "Spring meetup",
    });
    expect(warnCalls).to.have.length(1);
    expect(warnCalls[0][0]).to.equal("Invalid hx-exclude selector ignored.");

    // Restore the console warning implementation.
    console.warn = originalWarn;
  });

  it("records and owns htmx refresh headers before htmx handles them", () => {
    // Track reloads and build a beforeOnLoad event with the refresh header.
    setLoadedCommitSha("old");
    let reloads = 0;
    setDeploymentReloadHandler(() => {
      reloads += 1;
    });
    const event = new CustomEvent("htmx:beforeOnLoad", {
      cancelable: true,
      detail: {
        xhr: {
          getResponseHeader: (name) => (name === REFRESH_HEADER ? "true" : null),
        },
      },
    });

    // Handle the refresh header before HTMX processes the response.
    handleCommitShaBeforeOnLoad(event);

    // The refresh response is owned and the reloaded page on the new version gets the notice.
    expect(event.defaultPrevented).to.equal(true);
    expect(reloads).to.equal(1);
    setLoadedCommitSha("new");
    expect(consumePendingDeploymentRefreshAlert()).to.equal(true);
  });

  it("owns htmx refresh headers without reloading again when a reload returned the same version", () => {
    // Reload a stale page and load the same version again.
    setLoadedCommitSha("old");
    swal.setNextResult({ isConfirmed: false, isDismissed: true });
    let reloads = 0;
    setDeploymentReloadHandler(() => {
      reloads += 1;
    });
    const buildOnLoadEvent = () =>
      new CustomEvent("htmx:beforeOnLoad", {
        cancelable: true,
        detail: {
          xhr: {
            getResponseHeader: (name) => (name === REFRESH_HEADER ? "true" : null),
          },
        },
      });
    handleCommitShaBeforeOnLoad(buildOnLoadEvent());
    resetDeploymentReloadState({ clearReloadMarker: false });
    setDeploymentReloadHandler(() => {
      reloads += 1;
    });
    const event = buildOnLoadEvent();

    // Handle the next refresh header on the stale page.
    handleCommitShaBeforeOnLoad(event);

    // The refresh stays owned, no reload loop starts, and no refreshed notice is queued.
    expect(event.defaultPrevented).to.equal(true);
    expect(reloads).to.equal(1);
    expect(consumePendingDeploymentRefreshAlert()).to.equal(false);
  });

  it("keeps swapping dirty forms when an htmx response comes from a newer commit", () => {
    // Store the current page commit SHA and show pending changes.
    setLoadedCommitSha("abc123");
    document.body.innerHTML = '<div id="pending-changes-alert"></div>';
    let reloads = 0;
    setDeploymentReloadHandler(() => {
      reloads += 1;
    });
    const onLoadEvent = new CustomEvent("htmx:beforeOnLoad", {
      cancelable: true,
      detail: {
        xhr: {
          getResponseHeader: (name) => (name === COMMIT_SHA_HEADER ? "def456" : null),
        },
      },
    });
    const swapEvent = {
      detail: {
        shouldSwap: true,
        xhr: {
          getResponseHeader: (name) => (name === COMMIT_SHA_HEADER ? "def456" : null),
        },
      },
    };

    // Handle the newer commit while the dirty form is still open.
    handleCommitShaBeforeOnLoad(onLoadEvent);
    handleCommitShaBeforeSwap(swapEvent);

    // Dirty forms keep the real HTMX response instead of blocking the swap.
    expect(onLoadEvent.defaultPrevented).to.equal(false);
    expect(swapEvent.detail.shouldSwap).to.equal(true);
    expect(reloads).to.equal(0);
  });

  it("cancels htmx refresh headers on a dirty form without reloading", () => {
    // Show pending changes before an intercepted HTMX refresh arrives.
    document.body.innerHTML = '<div id="pending-changes-alert"></div>';
    let reloads = 0;
    setDeploymentReloadHandler(() => {
      reloads += 1;
    });
    const onLoadEvent = new CustomEvent("htmx:beforeOnLoad", {
      cancelable: true,
      detail: {
        xhr: {
          getResponseHeader: (name) => (name === HTMX_REFRESH_HEADER ? "true" : null),
        },
      },
    });
    const swapEvent = {
      detail: {
        shouldSwap: true,
        xhr: {
          getResponseHeader: (name) => (name === HTMX_REFRESH_HEADER ? "true" : null),
        },
      },
    };

    // Own the native refresh header so HTMX does not reload the dirty form.
    handleCommitShaBeforeOnLoad(onLoadEvent);
    handleCommitShaBeforeSwap(swapEvent);

    // Forced intercepts are consumed, not swapped, and warn on every blocked pass.
    expect(onLoadEvent.defaultPrevented).to.equal(true);
    expect(swapEvent.detail.shouldSwap).to.equal(false);
    expect(reloads).to.equal(0);
    expect(swal.calls).to.have.length(2);
    expect(swal.calls[0].text).to.equal(DIRTY_DEPLOYMENT_BLOCKED_MESSAGE);
    expect(swal.calls[1].text).to.equal(DIRTY_DEPLOYMENT_BLOCKED_MESSAGE);
  });

  it("uses passive wording for background htmx refresh intercepts when a reload returned the same version", () => {
    // Load a page whose automatic reload returned the same stale version.
    setLoadedCommitSha("old");
    swal.setNextResult({ isConfirmed: false, isDismissed: true });
    let reloads = 0;
    setDeploymentReloadHandler(() => {
      reloads += 1;
    });
    handleCommitShaBeforeSwap({
      detail: {
        shouldSwap: true,
        xhr: { getResponseHeader: (name) => (name === COMMIT_SHA_HEADER ? "new" : null) },
      },
    });
    resetDeploymentReloadState({ clearReloadMarker: false });
    setDeploymentReloadHandler(() => {
      reloads += 1;
    });
    const buildOnLoadEvent = (triggeringEvent) =>
      new CustomEvent("htmx:beforeOnLoad", {
        cancelable: true,
        detail: {
          requestConfig: { triggeringEvent },
          xhr: {
            getResponseHeader: (name) => (name === HTMX_REFRESH_HEADER ? "true" : null),
          },
        },
      });

    // Intercept a load-triggered request, which HTMX sends without a triggering event.
    const backgroundEvent = buildOnLoadEvent(undefined);
    handleCommitShaBeforeOnLoad(backgroundEvent);

    // The refresh stays owned but only offers a passive reload.
    expect(backgroundEvent.defaultPrevented).to.equal(true);
    expect(reloads).to.equal(1);
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({ confirmButtonText: "Reload", icon: "info" });

    // Intercept a request started by a user event.
    const userEvent = buildOnLoadEvent(new Event("change"));
    handleCommitShaBeforeOnLoad(userEvent);

    // The user is told that their request did not complete.
    expect(userEvent.defaultPrevented).to.equal(true);
    expect(reloads).to.equal(1);
    expect(swal.calls).to.have.length(2);
    expect(swal.calls[1]).to.include({ icon: "warning", text: DEPLOYMENT_RELOAD_BLOCKED_MESSAGE });
  });

  it("reloads into the clicked link target for full-page GET navigations but keeps current page for partial fragments, forms, and mutations", () => {
    // Capture reload URLs across link clicks, tab switches, partial pagination, forms, and mutations.
    const reloadUrls = [];
    const installHandler = () => {
      resetDeploymentReloadState();
      setLoadedCommitSha("abc123");
      setDeploymentReloadHandler((url) => reloadUrls.push(url));
    };

    const tabLink = document.createElement("a");
    tabLink.setAttribute("href", "/dashboard/group?tab=events");
    tabLink.setAttribute("hx-push-url", "true");
    const boostedLink = document.createElement("a");
    boostedLink.setAttribute("href", "/explore?entity=events");
    const paginationFragmentLink = document.createElement("a");
    paginationFragmentLink.setAttribute("href", "/dashboard/group/events/evt-1/attendees?offset=20");
    const hashLink = document.createElement("a");
    hashLink.setAttribute("href", "#section");
    hashLink.setAttribute("hx-push-url", "true");
    const externalLink = document.createElement("a");
    externalLink.setAttribute("href", "https://external.example/page");
    externalLink.setAttribute("hx-push-url", "true");
    const downloadLink = document.createElement("a");
    downloadLink.setAttribute("href", "/dashboard/user/badges/1/export");
    downloadLink.setAttribute("download", "");
    downloadLink.setAttribute("hx-push-url", "true");
    const form = document.createElement("form");
    const attendeesTarget = document.createElement("div");
    attendeesTarget.id = "attendees-content";
    const layoutTarget = document.createElement("div");
    layoutTarget.id = "dashboard-layout";
    const xhr = { getResponseHeader: (name) => (name === COMMIT_SHA_HEADER ? "def456" : null) };

    // Dashboard side-menu tab switch (hx-push-url="true") reloads into the clicked tab URL.
    installHandler();
    handleCommitShaBeforeOnLoad(
      new CustomEvent("htmx:beforeOnLoad", {
        cancelable: true,
        detail: {
          requestConfig: { elt: tabLink, triggeringEvent: new MouseEvent("click"), verb: "get" },
          target: layoutTarget,
          xhr,
        },
      }),
    );
    expect(new URL(reloadUrls.at(-1)).pathname).to.equal("/dashboard/group");
    expect(new URL(reloadUrls.at(-1)).searchParams.get("tab")).to.equal("events");

    // Boosted link click reloads into the link's destination URL.
    installHandler();
    handleCommitShaBeforeOnLoad(
      new CustomEvent("htmx:beforeOnLoad", {
        cancelable: true,
        detail: {
          boosted: true,
          requestConfig: { elt: boostedLink, triggeringEvent: new MouseEvent("click"), verb: "get" },
          target: document.body,
          xhr,
        },
      }),
    );
    expect(new URL(reloadUrls.at(-1)).pathname).to.equal("/explore");
    expect(new URL(reloadUrls.at(-1)).searchParams.get("entity")).to.equal("events");

    // Partial-fragment pagination link (no boost, no hx-push-url, inner target) reloads current page.
    installHandler();
    handleCommitShaBeforeOnLoad(
      new CustomEvent("htmx:beforeOnLoad", {
        cancelable: true,
        detail: {
          requestConfig: {
            elt: paginationFragmentLink,
            triggeringEvent: new MouseEvent("click"),
            verb: "get",
          },
          target: attendeesTarget,
          xhr,
        },
      }),
    );
    expect(new URL(reloadUrls.at(-1)).pathname).to.equal(window.location.pathname);

    // Non-GET mutation on a link reloads the current page instead.
    installHandler();
    handleCommitShaBeforeOnLoad(
      new CustomEvent("htmx:beforeOnLoad", {
        cancelable: true,
        detail: {
          requestConfig: { elt: tabLink, triggeringEvent: new MouseEvent("click"), verb: "post" },
          target: layoutTarget,
          xhr,
        },
      }),
    );
    expect(new URL(reloadUrls.at(-1)).pathname).to.equal(window.location.pathname);

    // Form submission (even GET) reloads the current page.
    installHandler();
    handleCommitShaBeforeOnLoad(
      new CustomEvent("htmx:beforeOnLoad", {
        cancelable: true,
        detail: {
          requestConfig: { elt: form, triggeringEvent: new Event("submit"), verb: "get" },
          target: document.body,
          xhr,
        },
      }),
    );
    expect(new URL(reloadUrls.at(-1)).pathname).to.equal(window.location.pathname);

    // Background requests, download links, hash-only links, and cross-origin links reload the current page.
    for (const [elt, triggeringEvent] of [
      [tabLink, undefined],
      [downloadLink, new MouseEvent("click")],
      [hashLink, new MouseEvent("click")],
      [externalLink, new MouseEvent("click")],
    ]) {
      installHandler();
      handleCommitShaBeforeOnLoad(
        new CustomEvent("htmx:beforeOnLoad", {
          cancelable: true,
          detail: {
            requestConfig: { elt, triggeringEvent, verb: "get" },
            target: document.body,
            xhr,
          },
        }),
      );
      expect(new URL(reloadUrls.at(-1)).pathname).to.equal(window.location.pathname);
    }
  });

  it("cancels the swap and reloads when an htmx response comes from a newer commit", () => {
    // Store the current page commit SHA before a newer response arrives.
    setLoadedCommitSha("abc123");
    let reloads = 0;
    setDeploymentReloadHandler(() => {
      reloads += 1;
    });
    const event = {
      detail: {
        shouldSwap: true,
        xhr: {
          getResponseHeader: (name) => (name === COMMIT_SHA_HEADER ? "def456" : null),
        },
      },
    };

    // Handle a beforeSwap response from a newer commit.
    handleCommitShaBeforeSwap(event);

    // Newer commit responses cancel the swap and request a reload.
    expect(event.detail.shouldSwap).to.equal(false);
    expect(reloads).to.equal(1);
  });

  it("suppresses later swaps while a deployment reload is already pending", () => {
    // Store the current page commit SHA before the first newer response.
    setLoadedCommitSha("abc123");
    let reloads = 0;
    setDeploymentReloadHandler(() => {
      reloads += 1;
    });
    handleCommitShaBeforeSwap({
      detail: {
        shouldSwap: true,
        xhr: {
          getResponseHeader: (name) => (name === COMMIT_SHA_HEADER ? "def456" : null),
        },
      },
    });
    const laterEvent = {
      detail: {
        shouldSwap: true,
        xhr: {
          getResponseHeader: () => null,
        },
      },
    };

    // Handle another swap after a deployment reload is already pending.
    handleCommitShaBeforeSwap(laterEvent);

    // Later swaps are suppressed without requesting another reload.
    expect(laterEvent.detail.shouldSwap).to.equal(false);
    expect(reloads).to.equal(1);
  });

  it("keeps marked not found responses suppressed while a deployment reload is already pending", () => {
    // Deployment reload state is set before processing a marked 404 response.
    setLoadedCommitSha("abc123");
    setDeploymentReloadHandler(() => {});
    handleCommitShaBeforeSwap({
      detail: {
        shouldSwap: true,
        xhr: {
          getResponseHeader: (name) => (name === COMMIT_SHA_HEADER ? "def456" : null),
        },
      },
    });
    const event = {
      detail: {
        isError: true,
        shouldSwap: false,
        xhr: {
          status: 404,
          getResponseHeader: (name) => (name === "X-OCG-Not-Found" ? "true" : null),
        },
      },
    };

    // Apply the not-found policy while deployment reload is pending.
    handleNotFoundBeforeSwap(event);

    // Pending deployment reload keeps marked not-found responses suppressed.
    expect(event.detail.shouldSwap).to.equal(false);
    expect(event.detail.isError).to.equal(true);
  });

  it("handles declarative HTMX response messages", () => {
    // Build a form with declarative response messages.
    const form = document.createElement("form");
    form.dataset.htmxResponse = "";
    form.dataset.successMessage = "Saved successfully.";
    form.dataset.errorMessage = "Save failed.";

    // Dispatch a successful HTMX response from the form.
    handleDeclarativeHtmxResponse({
      detail: {
        elt: form,
        xhr: {
          status: 204,
          responseText: "",
        },
      },
    });

    // The configured success message is shown.
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      text: "Saved successfully.",
      icon: "success",
    });

    // Dispatch a failed HTMX response from the form.
    handleDeclarativeHtmxResponse({
      detail: {
        elt: form,
        xhr: {
          status: 500,
          responseText: "",
        },
      },
    });

    // The configured error message is shown.
    expect(swal.calls).to.have.length(2);
    expect(swal.calls[1]).to.include({
      text: "Save failed.",
      icon: "error",
    });
  });

  it("delays refresh-body success messages until the body refresh settles", async () => {
    // Build a form with declarative response messages.
    const form = document.createElement("form");
    form.dataset.htmxResponse = "";
    form.dataset.successMessage = "Saved after refresh.";

    // Dispatch a successful response that will trigger a body refresh.
    handleDeclarativeHtmxResponse({
      detail: {
        elt: form,
        xhr: {
          status: 204,
          responseText: "",
          getResponseHeader: (name) => (name === "HX-Trigger" ? "refresh-body" : null),
        },
      },
    });

    // The success message waits for the triggered body refresh.
    expect(swal.calls).to.have.length(0);
    await waitForDelay();
    document.body.dispatchEvent(new CustomEvent("htmx:afterSettle", { bubbles: true }));

    // The delayed message is shown after the refresh settles.
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      text: "Saved after refresh.",
      icon: "success",
    });
  });

  it("expires refresh-body success messages that do not see a body settle", () => {
    const originalSetTimeout = window.setTimeout;
    const originalClearTimeout = window.clearTimeout;
    const scheduledTimeouts = [];
    const clearedTimeouts = [];

    window.setTimeout = (callback, delay) => {
      const id = scheduledTimeouts.length + 1;
      scheduledTimeouts.push({ callback, delay, id });
      return id;
    };
    window.clearTimeout = (id) => {
      clearedTimeouts.push(id);
    };

    try {
      // Build a form with declarative response messages.
      const form = document.createElement("form");
      form.dataset.htmxResponse = "";
      form.dataset.successMessage = "Saved after refresh.";

      // Dispatch a successful response that will trigger a body refresh.
      handleDeclarativeHtmxResponse({
        detail: {
          elt: form,
          xhr: {
            status: 204,
            responseText: "",
            getResponseHeader: (name) => (name === "HX-Trigger" ? "refresh-body" : null),
          },
        },
      });
      scheduledTimeouts[0].callback();

      // An unrelated HTMX settle does not consume the pending success message.
      const unrelatedElement = document.createElement("section");
      document.body.append(unrelatedElement);
      unrelatedElement.dispatchEvent(new CustomEvent("htmx:afterSettle", { bubbles: true }));
      expect(swal.calls).to.have.length(0);
      expect(scheduledTimeouts[1]).to.include({ delay: 10000 });

      // Once the pending listener expires, a later body settle does not show it.
      scheduledTimeouts[1].callback();
      document.body.dispatchEvent(new CustomEvent("htmx:afterSettle", { bubbles: true }));
      expect(swal.calls).to.have.length(0);
      expect(clearedTimeouts).to.deep.equal([]);
    } finally {
      window.setTimeout = originalSetTimeout;
      window.clearTimeout = originalClearTimeout;
    }
  });

  it("keeps declarative content-refresh success messages immediate", () => {
    // Build a region/category-style form with declarative response messages.
    const form = document.createElement("form");
    form.dataset.htmxResponse = "";
    form.dataset.successMessage = "You have successfully added the region.";
    form.dataset.errorMessage = "Something went wrong adding the region.";

    // Dispatch a successful response that refreshes dashboard content.
    handleDeclarativeHtmxResponse({
      detail: {
        elt: form,
        xhr: {
          status: 201,
          responseText: "",
          getResponseHeader: (name) => (name === "HX-Trigger" ? "refresh-community-dashboard-table" : null),
        },
      },
    });

    // Explicit frontend messages keep the previous immediate toast behavior.
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      text: "You have successfully added the region.",
      icon: "success",
    });
  });

  it("handles declarative responses before swaps without duplicating after request", () => {
    // Build a form that will be swapped out by a successful HTMX response.
    const form = document.createElement("form");
    form.dataset.htmxResponse = "";
    form.dataset.successMessage = "You have successfully added the group category.";
    const xhr = {
      status: 201,
      responseText: "",
      getResponseHeader: (name) => (name === "HX-Trigger" ? "refresh-community-dashboard-table" : null),
    };

    // Handle the response before HTMX removes the source element.
    handleDeclarativeHtmxResponse({
      detail: {
        elt: form,
        xhr,
      },
    });
    handleDeclarativeHtmxResponse({
      detail: {
        elt: form,
        xhr,
      },
    });

    // The success message is shown once for the response.
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      text: "You have successfully added the group category.",
      icon: "success",
    });
  });

  it("finds declarative response config from htmx request config elements", () => {
    // Build the swap target and original form elements from a beforeSwap event.
    const target = document.createElement("section");
    const form = document.createElement("form");
    form.id = "group-category-form";
    form.dataset.htmxResponse = "";
    const button = document.createElement("button");
    form.append(button);

    // Read the declarative response owner from HTMX request metadata.
    expect(
      getDeclarativeHtmxResponseElement({
        detail: {
          elt: target,
          requestConfig: {
            elt: form,
            triggeringEvent: {
              target: button,
            },
          },
        },
      }),
    ).to.equal(form);
  });

  it("reports a boosted navigation rejected over a rate limit with the server's message", () => {
    // Fail a boosted navigation with a marked rate limit rejection.
    failNavigation("htmx:responseError", { xhr: createRateLimitedXhr() });

    // The server's wait message is shown as plain text.
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({ icon: "error", text: RATE_LIMIT_MESSAGE });
    expect(swal.calls[0]).not.to.have.property("html");
  });

  [
    ["a server error", "htmx:responseError", createXhr({ status: 500, responseText: "Internal error" })],
    ["a forbidden response", "htmx:responseError", createXhr({ status: 403, responseText: "Forbidden" })],
    [
      "a rate limit rejection without the server's marker",
      "htmx:responseError",
      createXhr({
        status: 429,
        responseText: "<html>Slow down</html>",
        headers: { "Content-Type": "text/html" },
      }),
    ],
    ["a network error", "htmx:sendError", createXhr({ status: 0 })],
    ["a timeout", "htmx:timeout", createXhr({ status: 0 })],
  ].forEach(([name, type, xhr]) => {
    it(`reports a boosted navigation that failed with ${name} with the generic message`, () => {
      // Fail a boosted navigation.
      failNavigation(type, { xhr });

      // The generic navigation message is shown once.
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0]).to.include({ icon: "error", text: NAVIGATION_ERROR_MESSAGE });
    });
  });

  ["htmx:responseError", "htmx:sendError", "htmx:timeout"].forEach((type) => {
    it(`ignores ${type} from a request hx-boost did not issue`, () => {
      // Fail an explicit HTMX request.
      failNavigation(type, { boosted: undefined, xhr: createRateLimitedXhr() });

      // The request's own owner reports it, so nothing is shown here.
      expect(swal.calls).to.have.length(0);
    });
  });

  it("leaves a boosted navigation failure a declarative owner reported to that owner", () => {
    // Build a boosted link inside a declarative response owner.
    const form = document.createElement("form");
    form.dataset.htmxResponse = "";
    form.dataset.errorMessage = "Save failed.";
    const link = document.createElement("a");
    form.append(link);
    const xhr = createXhr({ status: 500 });

    // The owner reports the response before HTMX sends the error event.
    handleDeclarativeHtmxResponse({ detail: { elt: link, xhr } });
    failNavigation("htmx:responseError", { link, xhr });

    // Only the owner's alert is shown.
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({ text: "Save failed." });
  });

  it("stays silent on a boosted navigation failure while a deployment reload is pending", () => {
    // Request a deployment reload from a response sent by a newer commit.
    setLoadedCommitSha("abc123");
    setDeploymentReloadHandler(() => {});
    handleCommitShaBeforeSwap({
      detail: {
        shouldSwap: true,
        xhr: {
          getResponseHeader: (name) => (name === COMMIT_SHA_HEADER ? "def456" : null),
        },
      },
    });

    // Fail a boosted navigation while the page reloads.
    failNavigation("htmx:sendError", { xhr: createXhr({ status: 0 }) });

    // The reload replaces the page, so no alert is shown.
    expect(swal.calls).to.have.length(0);
  });

  it("keeps one alert on screen when a replayed boosted navigation fails the same way", () => {
    // Fail a boosted navigation and keep its alert on screen.
    keepAlertsVisible(swal);
    failNavigation("htmx:responseError", { xhr: createRateLimitedXhr() });

    // Fail the replayed click with the same rejection.
    failNavigation("htmx:responseError", { xhr: createRateLimitedXhr() });

    // The visible alert is not fired again.
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({ text: RATE_LIMIT_MESSAGE });
  });

  it("registers the shared htmx response handlers", () => {
    // Capture listeners added to the event root.
    const listeners = [];
    const root = {
      body: {},
      addEventListener: (name, handler) => listeners.push([name, handler]),
    };

    // Register the shared HTMX response handlers.
    registerHtmxResponseHandlers(root);

    // All shared response handlers are registered on the event root.
    expect(listeners).to.deep.equal([
      ["htmx:confirm", handleLoginRequiredConfirm],
      ["htmx:confirm", handleRefreshBodyConfirm],
      ["htmx:configRequest", handleCommitShaConfigRequest],
      ["htmx:configRequest", handleDashboardContextConfigRequest],
      ["htmx:configRequest", handleHtmxExcludeConfigRequest],
      ["htmx:beforeSend", handleRefreshBodyBeforeSend],
      ["htmx:beforeSend", handleDeclarativeBeforeSend],
      ["htmx:beforeOnLoad", handleCommitShaBeforeOnLoad],
      ["htmx:beforeOnLoad", handleDashboardContextBeforeOnLoad],
      ["htmx:beforeOnLoad", handleRefreshBodyBeforeOnLoad],
      ["htmx:beforeOnLoad", handleDeclarativeHtmxResponse],
      ["htmx:beforeSwap", handleCommitShaBeforeSwap],
      ["htmx:beforeSwap", handleDashboardContextBeforeSwap],
      ["htmx:beforeSwap", handleNotFoundBeforeSwap],
      ["htmx:beforeSwap", handlePreserveBeforeSwap],
      ["htmx:beforeSwap", handleDeclarativeHtmxResponse],
      ["htmx:afterRequest", handleRefreshBodyAfterRequest],
      ["htmx:afterRequest", handleDeclarativeHtmxResponse],
      ["htmx:historyCacheHit", handleRefreshBodyHistoryCacheHit],
      ["htmx:historyCacheMiss", handleRefreshBodyHistoryCacheMiss],
      ["htmx:historyRestore", handleRefreshBodyHistoryRestore],
      ["htmx:responseError", handleBoostedNavigationError],
      ["htmx:sendError", handleBoostedNavigationError],
      ["htmx:timeout", handleBoostedNavigationError],
    ]);
  });

  it("registers shared htmx response handlers once per event root", () => {
    // Capture listeners added during repeated registration.
    const listeners = [];
    const root = {
      addEventListener: (name, handler) => listeners.push([name, handler]),
    };

    // Register the shared handlers twice on the same root.
    registerHtmxResponseHandlers(root);
    registerHtmxResponseHandlers(root);

    // The root receives one copy of each shared response handler.
    expect(listeners).to.deep.equal([
      ["htmx:confirm", handleLoginRequiredConfirm],
      ["htmx:confirm", handleRefreshBodyConfirm],
      ["htmx:configRequest", handleCommitShaConfigRequest],
      ["htmx:configRequest", handleDashboardContextConfigRequest],
      ["htmx:configRequest", handleHtmxExcludeConfigRequest],
      ["htmx:beforeSend", handleRefreshBodyBeforeSend],
      ["htmx:beforeSend", handleDeclarativeBeforeSend],
      ["htmx:beforeOnLoad", handleCommitShaBeforeOnLoad],
      ["htmx:beforeOnLoad", handleDashboardContextBeforeOnLoad],
      ["htmx:beforeOnLoad", handleRefreshBodyBeforeOnLoad],
      ["htmx:beforeOnLoad", handleDeclarativeHtmxResponse],
      ["htmx:beforeSwap", handleCommitShaBeforeSwap],
      ["htmx:beforeSwap", handleDashboardContextBeforeSwap],
      ["htmx:beforeSwap", handleNotFoundBeforeSwap],
      ["htmx:beforeSwap", handlePreserveBeforeSwap],
      ["htmx:beforeSwap", handleDeclarativeHtmxResponse],
      ["htmx:afterRequest", handleRefreshBodyAfterRequest],
      ["htmx:afterRequest", handleDeclarativeHtmxResponse],
      ["htmx:historyCacheHit", handleRefreshBodyHistoryCacheHit],
      ["htmx:historyCacheMiss", handleRefreshBodyHistoryCacheMiss],
      ["htmx:historyRestore", handleRefreshBodyHistoryRestore],
      ["htmx:responseError", handleBoostedNavigationError],
      ["htmx:sendError", handleBoostedNavigationError],
      ["htmx:timeout", handleBoostedNavigationError],
    ]);
  });

  it("alerts on detached declarative form errors while staying silent on detached form aborts", async () => {
    // Start a declarative save, detach the form, and fail it with HTTP 500.
    const failingForm = document.createElement("form");
    failingForm.dataset.htmxResponse = "";
    failingForm.dataset.errorMessage = "Save failed.";
    document.body.append(failingForm);
    const failedXhr = { status: 500, responseText: "" };
    handleDeclarativeBeforeSend({
      detail: {
        elt: failingForm,
        requestConfig: { elt: failingForm, path: "/dashboard/group/settings/update", verb: "put" },
        xhr: failedXhr,
      },
    });
    failingForm.remove();
    failingForm.dispatchEvent(
      new CustomEvent("htmx:afterRequest", { detail: { elt: failingForm, xhr: failedXhr } }),
    );

    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({ icon: "error", text: "Save failed." });

    // Start another declarative save, detach the form, and abort it cleanly.
    swal.calls.length = 0;
    const abortedForm = document.createElement("form");
    abortedForm.dataset.htmxResponse = "";
    abortedForm.dataset.errorMessage = "Save failed.";
    document.body.append(abortedForm);
    const abortedXhr = { status: 0, responseText: "" };
    handleDeclarativeBeforeSend({
      detail: {
        elt: abortedForm,
        requestConfig: { elt: abortedForm, path: "/dashboard/group/settings/update", verb: "put" },
        xhr: abortedXhr,
      },
    });
    abortedForm.remove();
    abortedForm.dispatchEvent(
      new CustomEvent("htmx:afterRequest", { detail: { elt: abortedForm, xhr: abortedXhr } }),
    );
    abortedForm.dispatchEvent(
      new CustomEvent("htmx:sendAbort", { detail: { elt: abortedForm, xhr: abortedXhr } }),
    );
    await waitForDelay();

    expect(swal.calls).to.have.length(0);
  });

  it("keeps shared htmx response handlers active after body replacement", () => {
    // Build a form with declarative response messages in the current body.
    document.body.innerHTML = `
      <form data-htmx-response data-success-message="Saved successfully.">
        <button type="submit">Save</button>
      </form>
    `;
    registerHtmxResponseHandlers(document);

    // Replace the body and dispatch a response from a new swapped form.
    const replacementBody = document.createElement("body");
    replacementBody.innerHTML = `
      <form data-htmx-response data-success-message="Saved after swap.">
        <button type="submit">Save</button>
      </form>
    `;
    document.documentElement.replaceChild(replacementBody, document.body);
    const form = document.querySelector("[data-htmx-response]");
    form.dispatchEvent(
      new CustomEvent("htmx:afterRequest", {
        bubbles: true,
        detail: {
          elt: form,
          xhr: {
            status: 204,
            responseText: "",
          },
        },
      }),
    );

    // The document-level listener still handles the swapped form response.
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      text: "Saved after swap.",
      icon: "success",
    });
  });
});

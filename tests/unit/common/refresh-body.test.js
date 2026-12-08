import { expect } from "@open-wc/testing";

import { registerHtmxResponseHandlers } from "/static/js/common/htmx-extensions.js";
import { initializeNavigationState } from "/static/js/common/navigation-state.js";
import {
  handleRefreshBodyBeforeOnLoad,
  handleRefreshBodyBeforeSend,
  isSamePage,
  isSuccessfulRefreshBodyResponse,
  resetRefreshBodyState,
} from "/static/js/common/refresh-body.js";
import { initializeGroupDashboardTabModules } from "/static/js/dashboard/group/tab-modules.js";
import { createDeferred, waitForMicrotask } from "/tests/unit/test-utils/async.js";
import { setLocationPath, trackAddedEventListeners } from "/tests/unit/test-utils/dom.js";
import { mockSwal } from "/tests/unit/test-utils/globals.js";
import {
  HTMX_HISTORY_PATH_STORAGE_KEY,
  installMockXhr,
  loadBundledHtmx,
} from "/tests/unit/test-utils/htmx.js";

/** Renders a group dashboard fixture with a Settings form and Sponsors menu link. */
const renderGroupDashboardFixture = (htmxInstance) => {
  setLocationPath("/dashboard/group?tab=settings");
  sessionStorage.setItem(HTMX_HISTORY_PATH_STORAGE_KEY, "/dashboard/group?tab=settings");
  document.body.setAttribute("hx-get", "");
  document.body.setAttribute("hx-trigger", "refresh-body");
  document.body.innerHTML = `
    <div id="dashboard-layout" data-ocg-selected-group-id="group-1">
      <div id="dashboard-spinner"></div>
      <div id="dashboard-menu"
           hx-target="#dashboard-layout"
           hx-select="#dashboard-layout"
           hx-swap="outerHTML">
        <a id="sponsors-link"
           href="/dashboard/group?tab=sponsors"
           hx-get="/dashboard/group?tab=sponsors"
           hx-push-url="true"
           hx-sync="#dashboard-content:replace">Sponsors</a>
      </div>
      <div id="dashboard-content">
        <form id="groups-form"
              hx-put="/dashboard/group/settings/update"
              hx-target="#dashboard-content"
              data-htmx-response
              data-success-message="You have successfully updated the group.">
          <button type="submit">Update Group</button>
        </form>
      </div>
    </div>
  `;
  htmxInstance.process(document.body);
};

/** Stops synthetic htmx:confirm events from bubbling to tab-modules' auto-initialized window listener. */
const stopConfirmBubblingToWindow = (event) => {
  event.stopPropagation();
};

describe("refresh body coordination", () => {
  let htmxInstance;
  let originalLocation;
  let originalSettleDelay;
  let swal;
  let xhr;

  before(async () => {
    htmxInstance = await loadBundledHtmx();
    registerHtmxResponseHandlers(document);
  });

  beforeEach(() => {
    originalLocation = `${window.location.pathname}${window.location.search}`;
    originalSettleDelay = htmxInstance.config.defaultSettleDelay;
    htmxInstance.config.defaultSettleDelay = 0;
    sessionStorage.removeItem("htmx-history-cache");
    swal = mockSwal();
    xhr = installMockXhr();
    document.addEventListener("htmx:confirm", stopConfirmBubblingToWindow);
  });

  afterEach(() => {
    document.removeEventListener("htmx:confirm", stopConfirmBubblingToWindow);
    xhr.restore();
    swal.restore();
    htmxInstance.config.defaultSettleDelay = originalSettleDelay;
    document.body.removeAttribute("hx-get");
    document.body.removeAttribute("hx-trigger");
    document.body.innerHTML = "";
    htmxInstance.process(document.body);
    sessionStorage.removeItem("htmx-history-cache");
    setLocationPath(originalLocation);
    sessionStorage.setItem(HTMX_HISTORY_PATH_STORAGE_KEY, originalLocation);
    resetRefreshBodyState();
  });

  it("skips refresh-body and keeps the clicked tab when a slow save completes before tab navigation finishes", () => {
    // Render Settings and submit a save, then immediately click Sponsors.
    renderGroupDashboardFixture(htmxInstance);
    document.getElementById("groups-form").requestSubmit();
    document.getElementById("sponsors-link").click();
    expect(xhr.instances).to.have.length(2);

    // Complete the save with refresh-body while Sponsors is still loading.
    xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
    expect(xhr.instances).to.have.length(2);
    expect(swal.calls).to.have.length(0);

    // Complete Sponsors and verify it stays visible with the save success alert shown.
    xhr.instances[1].complete({
      html: '<div id="dashboard-layout"><div id="dashboard-content">Sponsors tab</div></div>',
      status: 200,
    });
    expect(window.location.pathname + window.location.search).to.equal("/dashboard/group?tab=sponsors");
    expect(document.getElementById("dashboard-content").textContent).to.equal("Sponsors tab");
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      icon: "success",
      text: "You have successfully updated the group.",
    });
  });

  it("shows the save success alert when the clicked tab finishes before the slow save completes", () => {
    // Render Settings, submit a save, click Sponsors, and let Sponsors finish first.
    renderGroupDashboardFixture(htmxInstance);
    document.getElementById("groups-form").requestSubmit();
    document.getElementById("sponsors-link").click();
    xhr.instances[1].complete({
      html: '<div id="dashboard-layout"><div id="dashboard-content">Sponsors tab</div></div>',
      status: 200,
    });
    expect(window.location.pathname + window.location.search).to.equal("/dashboard/group?tab=sponsors");

    // Complete the slow save after its form has already been detached by Sponsors.
    xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });

    // No body refresh runs, Sponsors remains visible, and the success alert still appears.
    expect(xhr.instances).to.have.length(2);
    expect(document.getElementById("dashboard-content").textContent).to.equal("Sponsors tab");
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      icon: "success",
      text: "You have successfully updated the group.",
    });
  });

  it("aborts an in-flight body refresh when the user clicks another tab before the refresh responds", () => {
    // Save Settings and let refresh-body start before clicking Sponsors.
    renderGroupDashboardFixture(htmxInstance);
    document.getElementById("groups-form").requestSubmit();
    xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
    expect(xhr.instances).to.have.length(2);
    expect(xhr.instances[1].method).to.equal("GET");

    // Click Sponsors while the body refresh GET is in flight.
    document.getElementById("sponsors-link").click();
    expect(xhr.instances).to.have.length(3);
    expect(xhr.instances[1].aborted).to.equal(true);

    // Complete Sponsors and verify it stays visible with the save alert shown once.
    xhr.instances[2].complete({
      html: '<div id="dashboard-layout"><div id="dashboard-content">Sponsors tab</div></div>',
      status: 200,
    });
    expect(window.location.pathname + window.location.search).to.equal("/dashboard/group?tab=sponsors");
    expect(document.getElementById("dashboard-content").textContent).to.equal("Sponsors tab");
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      icon: "success",
      text: "You have successfully updated the group.",
    });
  });

  it("keeps a cold group tab click alive when a slow save answers during async module preloading", async () => {
    // Wire tab-modules with a held sponsors-list preload and allow htmx:confirm to reach it.
    renderGroupDashboardFixture(htmxInstance);
    document.removeEventListener("htmx:confirm", stopConfirmBubblingToWindow);
    const sponsorsDeferred = createDeferred();
    const cleanupTabModules = initializeGroupDashboardTabModules(document, {
      loaded: new Set(),
      loadGroup: () => sponsorsDeferred.promise,
    });
    document.addEventListener("htmx:confirm", stopConfirmBubblingToWindow);

    try {
      // Submit Settings, click cold Sponsors (held in module preload), then finish the save.
      document.getElementById("groups-form").requestSubmit();
      document.getElementById("sponsors-link").click();
      expect(xhr.instances).to.have.length(1);

      xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
      expect(xhr.instances).to.have.length(1);

      // Finish module preloading and verify the Sponsors GET runs and renders cleanly.
      sponsorsDeferred.resolve();
      await waitForMicrotask();
      await waitForMicrotask();
      await waitForMicrotask();
      expect(xhr.instances).to.have.length(2);
      expect(xhr.instances[1].url).to.equal("/dashboard/group?tab=sponsors");

      xhr.instances[1].complete({
        html: '<div id="dashboard-layout"><div id="dashboard-content">Sponsors tab</div></div>',
        status: 200,
      });
      expect(window.location.pathname + window.location.search).to.equal("/dashboard/group?tab=sponsors");
      expect(document.getElementById("dashboard-content").textContent).to.equal("Sponsors tab");
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0]).to.include({
        icon: "success",
        text: "You have successfully updated the group.",
      });
    } finally {
      cleanupTabModules();
    }
  });

  it("aborts an in-flight body refresh immediately when a cold group tab begins preloading", async () => {
    // Wire tab-modules with a held sponsors-list preload.
    renderGroupDashboardFixture(htmxInstance);
    document.removeEventListener("htmx:confirm", stopConfirmBubblingToWindow);
    const sponsorsDeferred = createDeferred();
    const cleanupTabModules = initializeGroupDashboardTabModules(document, {
      loaded: new Set(),
      loadGroup: () => sponsorsDeferred.promise,
    });
    document.addEventListener("htmx:confirm", stopConfirmBubblingToWindow);

    try {
      // Finish the save so refresh-body starts, then click cold Sponsors while it is in flight.
      document.getElementById("groups-form").requestSubmit();
      xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
      expect(xhr.instances).to.have.length(2);

      document.getElementById("sponsors-link").click();
      expect(xhr.instances[1].aborted).to.equal(true);

      // Resolve the module preload and verify Sponsors loads with the save alert shown.
      sponsorsDeferred.resolve();
      await waitForMicrotask();
      await waitForMicrotask();
      await waitForMicrotask();
      expect(xhr.instances).to.have.length(3);
      expect(xhr.instances[2].url).to.equal("/dashboard/group?tab=sponsors");

      xhr.instances[2].complete({
        html: '<div id="dashboard-layout"><div id="dashboard-content">Sponsors tab</div></div>',
        status: 200,
      });
      expect(document.getElementById("dashboard-content").textContent).to.equal("Sponsors tab");
      expect(swal.calls).to.have.length(1);
    } finally {
      cleanupTabModules();
    }
  });

  it("reloads the destination tab when a body-sourced group selector completes after tab navigation", () => {
    // Render Settings, start a body-sourced group selection PUT, and click Sponsors.
    renderGroupDashboardFixture(htmxInstance);
    htmxInstance.ajax("PUT", "/dashboard/group/group-2/select", { target: "body" });
    document.getElementById("sponsors-link").click();
    expect(xhr.instances).to.have.length(2);

    // Let Sponsors finish first for the old group, then complete the group selection PUT.
    xhr.instances[1].complete({
      html: '<div id="dashboard-layout"><div id="dashboard-content">Sponsors group-1</div></div>',
      status: 200,
    });
    expect(window.location.pathname + window.location.search).to.equal("/dashboard/group?tab=sponsors");

    xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });

    // The selector refreshes the new Sponsors URL so the newly selected group loads.
    expect(xhr.instances).to.have.length(3);
    expect(new URL(xhr.instances[2].url, window.location.href).search).to.equal("?tab=sponsors");
    xhr.instances[2].complete({
      html: '<div id="dashboard-layout"><div id="dashboard-content">Sponsors group-2</div></div>',
      status: 200,
    });
    expect(document.getElementById("dashboard-content").textContent).to.equal("Sponsors group-2");
  });

  it("fires one follow-up refresh after tab settlement when a group selector completes during tab navigation", () => {
    // Start a body-sourced group selection PUT and immediately click Sponsors.
    renderGroupDashboardFixture(htmxInstance);
    htmxInstance.ajax("PUT", "/dashboard/group/group-2/select", { target: "body" });
    document.getElementById("sponsors-link").click();
    expect(xhr.instances).to.have.length(2);

    // Complete the selector PUT while Sponsors is still in flight; no refresh fires yet.
    xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
    expect(xhr.instances).to.have.length(2);

    // Complete Sponsors and verify one follow-up refresh reloads Sponsors for the new group.
    xhr.instances[1].complete({
      html: '<div id="dashboard-layout"><div id="dashboard-content">Sponsors group-1</div></div>',
      status: 200,
    });
    expect(xhr.instances).to.have.length(3);
    expect(new URL(xhr.instances[2].url, window.location.href).search).to.equal("?tab=sponsors");
    xhr.instances[2].complete({
      html: '<div id="dashboard-layout"><div id="dashboard-content">Sponsors group-2</div></div>',
      status: 200,
    });
    expect(document.getElementById("dashboard-content").textContent).to.equal("Sponsors group-2");
  });

  it("keeps the final tab and shows the save alert across body-targeted and chained tab switches", async () => {
    // Render a community-style menu targeting document.body with two synced tabs.
    setLocationPath("/dashboard/community?tab=settings");
    document.body.setAttribute("hx-get", "");
    document.body.setAttribute("hx-trigger", "refresh-body");
    document.body.innerHTML = `
      <div id="dashboard-menu" hx-target="body">
        <a id="team-link"
           href="/dashboard/community?tab=team"
           hx-get="/dashboard/community?tab=team"
           hx-push-url="true"
           hx-sync="#dashboard-content:replace">Team</a>
        <a id="groups-link"
           href="/dashboard/community?tab=groups"
           hx-get="/dashboard/community?tab=groups"
           hx-push-url="true"
           hx-sync="#dashboard-content:replace">Groups</a>
      </div>
      <div id="dashboard-content">
        <form id="settings-form"
              hx-put="/dashboard/community/settings/update"
              hx-target="#dashboard-content"
              data-htmx-response
              data-success-message="You have successfully updated the community settings.">
          <button type="submit">Update Settings</button>
        </form>
      </div>
    `;
    htmxInstance.process(document.body);

    // Save Settings, click Team, finish the save, then click Groups while Team is in flight.
    document.getElementById("settings-form").requestSubmit();
    document.getElementById("team-link").click();
    xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
    document.getElementById("groups-link").click();
    await waitForMicrotask();

    // Team was aborted, no body refresh ran, and the alert still waits for Groups.
    expect(xhr.instances).to.have.length(3);
    expect(xhr.instances[1].aborted).to.equal(true);
    expect(swal.calls).to.have.length(0);

    // Complete Groups and verify the body swap keeps Groups and shows the save alert.
    xhr.instances[2].complete({
      html: '<div id="dashboard-content">Groups tab</div>',
      status: 200,
    });
    expect(window.location.pathname + window.location.search).to.equal("/dashboard/community?tab=groups");
    expect(document.getElementById("dashboard-content").textContent).to.equal("Groups tab");
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      icon: "success",
      text: "You have successfully updated the community settings.",
    });
  });

  it("aborts an older layout tab navigation when a boosted body link supersedes it", async () => {
    // Render Settings with both a layout-targeted tab link and a boosted header Home link.
    setLocationPath("/dashboard/group?tab=settings");
    document.body.setAttribute("hx-get", "");
    document.body.setAttribute("hx-trigger", "refresh-body");
    document.body.innerHTML = `
      <a id="home-link" href="/" hx-boost="true">Home</a>
      <div id="dashboard-layout" data-ocg-selected-group-id="group-1">
        <div id="dashboard-menu"
             hx-target="#dashboard-layout"
             hx-select="#dashboard-layout"
             hx-swap="outerHTML">
          <a id="sponsors-link"
             href="/dashboard/group?tab=sponsors"
             hx-get="/dashboard/group?tab=sponsors"
             hx-push-url="true"
             hx-sync="#dashboard-content:replace">Sponsors</a>
        </div>
        <div id="dashboard-content">
          <form id="groups-form"
                hx-put="/dashboard/group/settings/update"
                hx-target="#dashboard-content"
                data-htmx-response
                data-success-message="You have successfully updated the group.">
            <button type="submit">Update Group</button>
          </form>
        </div>
      </div>
    `;
    htmxInstance.process(document.body);

    // Submit save, click Sponsors (#dashboard-layout), then click Home (boosted body).
    document.getElementById("groups-form").requestSubmit();
    document.getElementById("sponsors-link").click();
    document.getElementById("home-link").click();
    expect(xhr.instances).to.have.length(3);
    expect(xhr.instances[1].aborted).to.equal(true);

    // Complete save and Home; Sponsors cannot rewrite the URL or swallow the alert.
    xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
    xhr.instances[2].complete({ html: "<main>Home page</main>", status: 200 });
    await waitForMicrotask();

    expect(window.location.pathname + window.location.search).to.equal("/");
    expect(document.body.textContent).to.equal("Home page");
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      icon: "success",
      text: "You have successfully updated the group.",
    });
  });

  it("aborts an older boosted body navigation when a dashboard tab click supersedes it", async () => {
    // Render Settings with both a boosted header Home link and a layout-targeted Sponsors link.
    setLocationPath("/dashboard/group?tab=settings");
    document.body.setAttribute("hx-get", "");
    document.body.setAttribute("hx-trigger", "refresh-body");
    document.body.innerHTML = `
      <a id="home-link" href="/" hx-boost="true">Home</a>
      <div id="dashboard-layout" data-ocg-selected-group-id="group-1">
        <div id="dashboard-menu"
             hx-target="#dashboard-layout"
             hx-select="#dashboard-layout"
             hx-swap="outerHTML">
          <a id="sponsors-link"
             href="/dashboard/group?tab=sponsors"
             hx-get="/dashboard/group?tab=sponsors"
             hx-push-url="true"
             hx-sync="#dashboard-content:replace">Sponsors</a>
        </div>
        <div id="dashboard-content">
          <form id="groups-form"
                hx-put="/dashboard/group/settings/update"
                hx-target="#dashboard-content"
                data-htmx-response
                data-success-message="You have successfully updated the group.">
            <button type="submit">Update Group</button>
          </form>
        </div>
      </div>
    `;
    htmxInstance.process(document.body);

    // Click Home (body), then Sponsors (#dashboard-layout) before Home answers.
    document.getElementById("groups-form").requestSubmit();
    document.getElementById("home-link").click();
    document.getElementById("sponsors-link").click();
    expect(xhr.instances).to.have.length(3);
    expect(xhr.instances[1].aborted).to.equal(true);

    xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
    xhr.instances[2].complete({
      html: '<div id="dashboard-layout"><div id="dashboard-content">Sponsors tab</div></div>',
      status: 200,
    });
    await waitForMicrotask();

    expect(window.location.pathname + window.location.search).to.equal("/dashboard/group?tab=sponsors");
    expect(document.getElementById("dashboard-content").textContent).to.equal("Sponsors tab");
    expect(swal.calls).to.have.length(1);
  });

  it("aborts an in-flight history cache miss when a subsequent cache hit restores another entry", async () => {
    const listeners = trackAddedEventListeners();
    initializeNavigationState();

    try {
      renderGroupDashboardFixture(htmxInstance);
      sessionStorage.setItem(
        "htmx-history-cache",
        JSON.stringify([
          {
            content: '<div id="dashboard-layout"><div id="dashboard-content">Cached Members</div></div>',
            scroll: 0,
            title: "Members",
            url: "/dashboard/group?tab=members",
          },
        ]),
      );

      // Save -> cache miss to Events -> cache hit to Members before Events finishes.
      document.getElementById("groups-form").requestSubmit();
      xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
      await waitForMicrotask();

      setLocationPath("/dashboard/group?tab=events");
      window.dispatchEvent(new PopStateEvent("popstate", { state: { htmx: true } }));
      expect(xhr.instances).to.have.length(3);

      setLocationPath("/dashboard/group?tab=members");
      window.dispatchEvent(new PopStateEvent("popstate", { state: { htmx: true } }));
      await waitForMicrotask();

      // The cache-miss Events fetch is aborted, Cached Members stays rendered, and the alert opens.
      expect(xhr.instances[2].aborted).to.equal(true);
      expect(document.getElementById("dashboard-content").textContent).to.equal("Cached Members");
      expect(swal.calls).to.have.length(1);
    } finally {
      listeners.restore();
    }
  });

  it("cancels an in-flight refresh-body response if same-tab pagination changed the query string", () => {
    setLocationPath("/dashboard/user?tab=submissions&offset=0");
    const refreshTriggerEvent = new Event("refresh-body");
    const bodyRefreshXhr = { abort() {} };
    handleRefreshBodyBeforeSend({
      detail: {
        elt: document.body,
        requestConfig: { elt: document.body, triggeringEvent: refreshTriggerEvent, verb: "get" },
        xhr: bodyRefreshXhr,
      },
    });
    setLocationPath("/dashboard/user?tab=submissions&offset=50");

    const beforeOnLoadEvent = new CustomEvent("htmx:beforeOnLoad", {
      cancelable: true,
      detail: {
        elt: document.body,
        requestConfig: { elt: document.body, triggeringEvent: refreshTriggerEvent, verb: "get" },
        xhr: bodyRefreshXhr,
      },
    });
    handleRefreshBodyBeforeOnLoad(beforeOnLoadEvent);

    expect(beforeOnLoadEvent.defaultPrevented).to.equal(true);
  });

  it("aborts an earlier overlapping refresh-body XHR when a newer body refresh starts", () => {
    setLocationPath("/dashboard/group?tab=settings");
    const refreshTriggerEvent = new Event("refresh-body");
    let firstAborted = false;
    const firstXhr = {
      abort: () => {
        firstAborted = true;
      },
    };
    const secondXhr = { abort() {} };

    handleRefreshBodyBeforeSend({
      detail: {
        elt: document.body,
        requestConfig: { elt: document.body, triggeringEvent: refreshTriggerEvent, verb: "get" },
        xhr: firstXhr,
      },
    });
    handleRefreshBodyBeforeSend({
      detail: {
        elt: document.body,
        requestConfig: { elt: document.body, triggeringEvent: refreshTriggerEvent, verb: "get" },
        xhr: secondXhr,
      },
    });

    expect(firstAborted).to.equal(true);
  });

  it("keeps the save alert visible when the user abandons a tab switch by re-clicking the current tab", async () => {
    // Wire navigation-state cleanup to confirm Settings's swap does not close the alert.
    const listeners = trackAddedEventListeners();
    const alertEvents = [];
    const originalFire = globalThis.Swal.fire;
    const originalClose = globalThis.Swal.close;
    globalThis.Swal.fire = (options) => {
      alertEvents.push("open");
      return originalFire(options);
    };
    globalThis.Swal.close = () => {
      alertEvents.push("close");
      originalClose?.();
    };
    initializeNavigationState();

    try {
      setLocationPath("/dashboard/group?tab=settings");
      document.body.setAttribute("hx-get", "");
      document.body.setAttribute("hx-trigger", "refresh-body");
      document.body.innerHTML = `
        <div id="dashboard-layout" data-ocg-selected-group-id="group-1">
          <div id="dashboard-menu"
               hx-target="#dashboard-layout"
               hx-select="#dashboard-layout"
               hx-swap="outerHTML">
            <a id="settings-link"
               href="/dashboard/group?tab=settings"
               hx-get="/dashboard/group?tab=settings"
               hx-push-url="true"
               hx-sync="#dashboard-content:replace">Settings</a>
            <a id="sponsors-link"
               href="/dashboard/group?tab=sponsors"
               hx-get="/dashboard/group?tab=sponsors"
               hx-push-url="true"
               hx-sync="#dashboard-content:replace">Sponsors</a>
          </div>
          <div id="dashboard-content">
            <form id="groups-form"
                  hx-put="/dashboard/group/settings/update"
                  hx-target="#dashboard-content"
                  data-htmx-response
                  data-success-message="You have successfully updated the group.">
              <button type="submit">Update Group</button>
            </form>
          </div>
        </div>
      `;
      htmxInstance.process(document.body);

      // Save -> refresh-body in flight -> click Sponsors -> re-click Settings before Sponsors responds.
      document.getElementById("groups-form").requestSubmit();
      xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
      document.getElementById("sponsors-link").click();
      document.getElementById("settings-link").click();
      await waitForMicrotask();

      // Alert stays pending while Settings is loading, then opens after Settings settles.
      expect(swal.calls).to.have.length(0);
      xhr.instances[3].complete({
        html: '<div id="dashboard-layout"><div id="dashboard-content">Settings reloaded</div></div>',
        status: 200,
      });
      await waitForMicrotask();

      expect(document.getElementById("dashboard-content").textContent).to.equal("Settings reloaded");
      expect(swal.calls).to.have.length(1);
      expect(alertEvents.at(-1)).to.equal("open");
    } finally {
      listeners.restore();
    }
  });

  it("keeps refresh-body working after a navigation request is canceled in htmx:beforeRequest", () => {
    // Cancel Sponsors in htmx:beforeRequest before HTMX sends the XHR.
    renderGroupDashboardFixture(htmxInstance);
    const cancelSponsors = (event) => {
      if (event.detail?.elt?.id === "sponsors-link") {
        event.preventDefault();
      }
    };
    document.addEventListener("htmx:beforeRequest", cancelSponsors);

    try {
      document.getElementById("sponsors-link").click();
      expect(xhr.instances).to.have.length(1);
      expect(xhr.instances[0].sent).to.equal(false);

      // A subsequent save still triggers refresh-body normally.
      document.getElementById("groups-form").requestSubmit();
      xhr.instances[1].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
      expect(xhr.instances).to.have.length(3);
      expect(xhr.instances[2].method).to.equal("GET");
      expect(xhr.instances[2].sent).to.equal(true);
    } finally {
      document.removeEventListener("htmx:beforeRequest", cancelSponsors);
    }
  });

  it("keeps the save success alert visible after a cached HTMX history restore during refresh-body", async () => {
    // Wire navigation-state cleanup to confirm restoreNavigationState does not close the alert.
    const listeners = trackAddedEventListeners();
    let closeCalls = 0;
    const originalClose = globalThis.Swal.close;
    globalThis.Swal.close = () => {
      closeCalls += 1;
      originalClose?.();
    };
    initializeNavigationState();

    try {
      // Save Settings so refresh-body is in flight, then seed a cached history entry for Events.
      renderGroupDashboardFixture(htmxInstance);
      sessionStorage.setItem(
        "htmx-history-cache",
        JSON.stringify([
          {
            content: '<div id="dashboard-layout"><div id="dashboard-content">Cached Events</div></div>',
            scroll: 0,
            title: "Events",
            url: "/dashboard/group?tab=events",
          },
        ]),
      );
      document.getElementById("groups-form").requestSubmit();
      xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
      expect(xhr.instances).to.have.length(2);
      await waitForMicrotask();

      // Simulate browser Back hitting the HTMX history cache.
      setLocationPath("/dashboard/group?tab=events");
      window.dispatchEvent(new PopStateEvent("popstate", { state: { htmx: true } }));
      await waitForMicrotask();

      // The stale body refresh was aborted and the save alert opened after history cleanup.
      expect(xhr.instances[1].aborted).to.equal(true);
      expect(document.getElementById("dashboard-content").textContent).to.equal("Cached Events");
      expect(closeCalls).to.be.greaterThan(0);
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0]).to.include({
        icon: "success",
        text: "You have successfully updated the group.",
      });
    } finally {
      listeners.restore();
    }
  });

  it("aborts an in-flight body refresh on a same-tab paginated Back history restore", async () => {
    // Wire navigation-state cleanup and start on page 2 of a paginated dashboard tab.
    const listeners = trackAddedEventListeners();
    const alertEvents = [];
    const originalFire = globalThis.Swal.fire;
    const originalClose = globalThis.Swal.close;
    globalThis.Swal.fire = (options) => {
      alertEvents.push("open");
      return originalFire(options);
    };
    globalThis.Swal.close = () => {
      alertEvents.push("close");
      originalClose?.();
    };
    initializeNavigationState();

    try {
      renderGroupDashboardFixture(htmxInstance);
      setLocationPath("/dashboard/user?tab=groups&limit=50&offset=50");
      sessionStorage.setItem(HTMX_HISTORY_PATH_STORAGE_KEY, "/dashboard/user?tab=groups&limit=50&offset=50");
      sessionStorage.setItem(
        "htmx-history-cache",
        JSON.stringify([
          {
            content: '<div id="dashboard-layout"><div id="dashboard-content">Page 1</div></div>',
            scroll: 0,
            title: "Groups",
            url: "/dashboard/user?tab=groups",
          },
        ]),
      );

      document.getElementById("groups-form").requestSubmit();
      xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
      expect(xhr.instances).to.have.length(2);
      await waitForMicrotask();

      // Press Back to page 1 on the same tab: refresh-body for page 2 must be aborted.
      setLocationPath("/dashboard/user?tab=groups");
      window.dispatchEvent(new PopStateEvent("popstate", { state: { htmx: true } }));
      await waitForMicrotask();

      expect(xhr.instances[1].aborted).to.equal(true);
      expect(document.getElementById("dashboard-content").textContent).to.equal("Page 1");
      expect(swal.calls).to.have.length(1);
      expect(alertEvents.at(-1)).to.equal("open");
    } finally {
      listeners.restore();
    }
  });

  it("keeps the save success alert visible after an async history cache-miss restore and aborts superseded cache misses", async () => {
    // Wire navigation-state cleanup and track exact open/close sequence to assert final visibility.
    const listeners = trackAddedEventListeners();
    const alertEvents = [];
    const originalFire = globalThis.Swal.fire;
    const originalClose = globalThis.Swal.close;
    globalThis.Swal.fire = (options) => {
      alertEvents.push("open");
      return originalFire(options);
    };
    globalThis.Swal.close = () => {
      alertEvents.push("close");
      originalClose?.();
    };
    initializeNavigationState();

    try {
      // Start a save and refresh-body on Settings with an empty history cache.
      renderGroupDashboardFixture(htmxInstance);
      document.getElementById("groups-form").requestSubmit();
      xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
      expect(xhr.instances).to.have.length(2);
      await waitForMicrotask();

      // Trigger two consecutive Back cache misses; the second aborts the first.
      setLocationPath("/dashboard/group?tab=events");
      window.dispatchEvent(new PopStateEvent("popstate", { state: { htmx: true } }));
      setLocationPath("/dashboard/group?tab=members");
      window.dispatchEvent(new PopStateEvent("popstate", { state: { htmx: true } }));
      await waitForMicrotask();

      expect(xhr.instances).to.have.length(4);
      expect(xhr.instances[1].aborted).to.equal(true);
      expect(xhr.instances[2].aborted).to.equal(true);
      expect(swal.calls).to.have.length(0);

      // Complete the final history refetch and verify the alert opens AFTER restoreNavigationState.
      xhr.instances[3].complete({
        html: '<html><body><div id="dashboard-layout"><div id="dashboard-content">Refetched Members</div></div></body></html>',
        status: 200,
      });
      await waitForMicrotask();

      expect(document.getElementById("dashboard-content").textContent).to.equal("Refetched Members");
      expect(swal.calls).to.have.length(1);
      expect(alertEvents.at(-1)).to.equal("open");
      expect(swal.calls[0]).to.include({
        icon: "success",
        text: "You have successfully updated the group.",
      });
    } finally {
      listeners.restore();
    }
  });

  it("keeps a pending body-refresh save alert alive past ten seconds while the body refresh GET is in flight", () => {
    const originalSetTimeout = window.setTimeout;
    const scheduled = [];
    window.setTimeout = (callback, delay) => {
      scheduled.push({ callback, delay });
      return scheduled.length;
    };

    try {
      // Save Settings so refresh-body GET is actively in flight, then fire the 0ms and 10s timers.
      renderGroupDashboardFixture(htmxInstance);
      document.getElementById("groups-form").requestSubmit();
      xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
      expect(xhr.instances).to.have.length(2);

      // Run the 0ms setup timer and then the 10s expiry timer while refresh-body is still in flight.
      scheduled[0].callback();
      const expiryTimer = scheduled.find((entry) => entry.delay === 10000);
      expect(expiryTimer).to.not.equal(undefined);
      expiryTimer.callback();

      // Click Sponsors after 10s: the alert transfers and still appears when Sponsors settles.
      document.getElementById("sponsors-link").click();
      expect(xhr.instances[1].aborted).to.equal(true);
      xhr.instances[2].complete({
        html: '<div id="dashboard-layout"><div id="dashboard-content">Sponsors tab</div></div>',
        status: 200,
      });
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0]).to.include({
        icon: "success",
        text: "You have successfully updated the group.",
      });
    } finally {
      window.setTimeout = originalSetTimeout;
    }
  });

  it("defers the save alert until history restoration finishes when a save answers during a cache-miss refetch", async () => {
    // Wire navigation-state cleanup so restoreNavigationState runs on htmx:historyRestore.
    const listeners = trackAddedEventListeners();
    let closeCalls = 0;
    const originalClose = globalThis.Swal.close;
    globalThis.Swal.close = () => {
      closeCalls += 1;
      originalClose?.();
    };
    initializeNavigationState();

    try {
      // Submit Settings, then press Back (cache miss) before the save responds.
      renderGroupDashboardFixture(htmxInstance);
      document.getElementById("groups-form").requestSubmit();
      setLocationPath("/dashboard/group?tab=events");
      window.dispatchEvent(new PopStateEvent("popstate", { state: { htmx: true } }));
      expect(xhr.instances).to.have.length(2);

      // Complete the save while the history cache-miss refetch is still in flight.
      xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
      expect(xhr.instances).to.have.length(2);
      expect(swal.calls).to.have.length(0);

      // Complete the history refetch and verify the alert opens after restoreNavigationState.
      xhr.instances[1].complete({
        html: '<html><body><div id="dashboard-layout"><div id="dashboard-content">Refetched Events</div></div></body></html>',
        status: 200,
      });
      await waitForMicrotask();

      expect(closeCalls).to.be.greaterThan(0);
      expect(document.getElementById("dashboard-content").textContent).to.equal("Refetched Events");
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0]).to.include({
        icon: "success",
        text: "You have successfully updated the group.",
      });
    } finally {
      listeners.restore();
    }
  });

  it("cancels a stale refresh-body response when the URL changes directly via history.pushState", () => {
    // Start a body refresh on Settings, then mutate location directly before it answers.
    setLocationPath("/dashboard/group?tab=settings");
    const refreshTriggerEvent = new Event("refresh-body");
    const bodyRefreshXhr = { abort() {} };
    handleRefreshBodyBeforeSend({
      detail: {
        elt: document.body,
        requestConfig: { elt: document.body, triggeringEvent: refreshTriggerEvent, verb: "get" },
        xhr: bodyRefreshXhr,
      },
    });
    setLocationPath("/dashboard/group?tab=sponsors");

    const beforeOnLoadEvent = new CustomEvent("htmx:beforeOnLoad", {
      cancelable: true,
      detail: {
        elt: document.body,
        requestConfig: { elt: document.body, triggeringEvent: refreshTriggerEvent, verb: "get" },
        xhr: bodyRefreshXhr,
      },
    });
    handleRefreshBodyBeforeOnLoad(beforeOnLoadEvent);

    // The stale body refresh is cancelled before HTMX can swap the body.
    expect(beforeOnLoadEvent.defaultPrevented).to.equal(true);
  });

  it("still shows the save success alert if the follow-up body refresh fails", () => {
    // Save Settings and fail the follow-up refresh-body GET with HTTP 500.
    renderGroupDashboardFixture(htmxInstance);
    document.getElementById("groups-form").requestSubmit();
    xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
    expect(xhr.instances).to.have.length(2);

    xhr.instances[1].complete({ html: "Server error", status: 500 });

    // The save itself succeeded, so the confirmation alert still appears once.
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      icon: "success",
      text: "You have successfully updated the group.",
    });
  });

  it("shows the save success alert when a superseding navigation fails without opening an error alert", async () => {
    // Save Settings and click Sponsors, complete the save, then fail the Sponsors request.
    renderGroupDashboardFixture(htmxInstance);
    document.getElementById("groups-form").requestSubmit();
    document.getElementById("sponsors-link").click();
    xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
    xhr.instances[1].complete({ html: "Error", status: 500 });
    await waitForMicrotask();

    // The fallback surfaces the save confirmation once navigation fails quietly.
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      icon: "success",
      text: "You have successfully updated the group.",
    });
  });

  it("keeps a pending save alert alive across slow navigations exceeding ten seconds", () => {
    const originalSetTimeout = window.setTimeout;
    const scheduled = [];
    window.setTimeout = (callback, delay) => {
      scheduled.push({ callback, delay });
      return scheduled.length;
    };

    try {
      // Save Settings while Sponsors is in flight; no 10s expiration timer is scheduled.
      renderGroupDashboardFixture(htmxInstance);
      document.getElementById("groups-form").requestSubmit();
      document.getElementById("sponsors-link").click();
      xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
      expect(scheduled.filter((entry) => entry.delay === 10000)).to.have.length(0);

      // Complete the slow navigation and verify the alert still shows.
      xhr.instances[1].complete({
        html: '<div id="dashboard-layout"><div id="dashboard-content">Sponsors tab</div></div>',
        status: 200,
      });
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0]).to.include({
        icon: "success",
        text: "You have successfully updated the group.",
      });
    } finally {
      window.setTimeout = originalSetTimeout;
    }
  });

  it("refreshes the body normally when the user stays on the same page during a save", async () => {
    // Save Settings without navigating away.
    renderGroupDashboardFixture(htmxInstance);
    document.getElementById("groups-form").requestSubmit();
    xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
    expect(xhr.instances).to.have.length(2);
    expect(swal.calls).to.have.length(0);
    await waitForMicrotask();

    // Complete the body refresh and verify the refreshed markup and single success alert appear.
    xhr.instances[1].complete({
      html: '<div id="dashboard-layout"><div id="dashboard-content">Updated Settings</div></div>',
      status: 200,
    });
    expect(document.getElementById("dashboard-content").textContent).to.equal("Updated Settings");
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      icon: "success",
      text: "You have successfully updated the group.",
    });
  });

  it("keeps a pending save alert alive past a queued selector refresh body swap", async () => {
    const listeners = trackAddedEventListeners();
    const alertEvents = [];
    const originalFire = globalThis.Swal.fire;
    const originalClose = globalThis.Swal.close;
    globalThis.Swal.fire = (options) => {
      alertEvents.push("open");
      return originalFire(options);
    };
    globalThis.Swal.close = () => {
      alertEvents.push("close");
      originalClose?.();
    };
    initializeNavigationState();

    try {
      // Save Settings, select Group 2, and click Sponsors while both PUTs are in flight.
      renderGroupDashboardFixture(htmxInstance);
      document.getElementById("groups-form").requestSubmit();
      htmxInstance.ajax("PUT", "/dashboard/group/group-2/select", { target: "body" });
      document.getElementById("sponsors-link").click();
      expect(xhr.instances).to.have.length(3);

      // Complete both PUTs while Sponsors is still in flight, then complete Sponsors.
      xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
      xhr.instances[1].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
      xhr.instances[2].complete({
        html: '<div id="dashboard-layout"><div id="dashboard-content">Sponsors group-1</div></div>',
        status: 200,
      });
      await waitForMicrotask();

      // The queued selector refresh runs and the save alert waits until its body swap settles.
      expect(xhr.instances).to.have.length(4);
      expect(swal.calls).to.have.length(0);

      xhr.instances[3].complete({
        html: '<div id="dashboard-layout"><div id="dashboard-content">Sponsors group-2</div></div>',
        status: 200,
      });
      expect(document.getElementById("dashboard-content").textContent).to.equal("Sponsors group-2");
      expect(swal.calls).to.have.length(1);
      expect(alertEvents.at(-1)).to.equal("open");
    } finally {
      listeners.restore();
    }
  });

  it("works with production defaultSettleDelay where afterRequest runs before afterSettle", async () => {
    htmxInstance.config.defaultSettleDelay = originalSettleDelay;
    renderGroupDashboardFixture(htmxInstance);
    document.getElementById("groups-form").requestSubmit();
    document.getElementById("sponsors-link").click();

    xhr.instances[0].complete({ headers: { "HX-Trigger": "refresh-body" }, status: 204 });
    xhr.instances[1].complete({
      html: '<div id="dashboard-layout"><div id="dashboard-content">Sponsors tab</div></div>',
      status: 200,
    });
    await new Promise((resolve) => setTimeout(resolve, originalSettleDelay + 20));

    expect(window.location.pathname + window.location.search).to.equal("/dashboard/group?tab=sponsors");
    expect(document.getElementById("dashboard-content").textContent).to.equal("Sponsors tab");
    expect(swal.calls).to.have.length(1);
    expect(swal.calls[0]).to.include({
      icon: "success",
      text: "You have successfully updated the group.",
    });
  });

  it("detects successful refresh-body responses", () => {
    const successfulRefresh = {
      status: 204,
      getResponseHeader: (name) => (name === "HX-Trigger" ? "refresh-body" : null),
    };
    const successfulOtherRefresh = {
      status: 204,
      getResponseHeader: (name) => (name === "HX-Trigger" ? "refresh-sidebar, refresh-body" : null),
    };
    const failedRefresh = {
      status: 500,
      getResponseHeader: (name) => (name === "HX-Trigger" ? "refresh-body" : null),
    };

    expect(isSuccessfulRefreshBodyResponse(successfulRefresh)).to.equal(true);
    expect(isSuccessfulRefreshBodyResponse(successfulOtherRefresh)).to.equal(true);
    expect(isSuccessfulRefreshBodyResponse(failedRefresh)).to.equal(false);
    expect(isSuccessfulRefreshBodyResponse({ status: 204 })).to.equal(false);
  });

  it("compares page URLs by excluding dashboard pagination and filter parameters while distinguishing identity params", () => {
    expect(
      isSamePage("/dashboard/user?tab=submissions&offset=0", "/dashboard/user?tab=submissions&offset=50"),
    ).to.equal(true);
    expect(
      isSamePage("/dashboard/user?tab=submissions", "/dashboard/user?tab=submissions&limit=50&offset=0"),
    ).to.equal(true);
    expect(
      isSamePage(
        "/dashboard/group?tab=events&upcoming_offset=0",
        "/dashboard/group?tab=events&upcoming_offset=20&past_offset=10",
      ),
    ).to.equal(true);
    expect(
      isSamePage(
        "/dashboard/group?tab=badges&badges_offset=0&badges_query=foo",
        "/dashboard/group?tab=badges&badges_offset=10&badges_query=bar",
      ),
    ).to.equal(true);
    expect(
      isSamePage(
        "/dashboard/user?tab=inbox&conversation_id=conv-1",
        "/dashboard/user?tab=inbox&conversation_id=conv-2",
      ),
    ).to.equal(false);
    expect(
      isSamePage(
        "/dashboard/user?tab=inbox&conversation_id=conv-1&offset=0",
        "/dashboard/user?conversation_id=conv-1&tab=inbox&offset=50",
      ),
    ).to.equal(true);
    expect(isSamePage("/dashboard/user?tab=submissions", "/dashboard/user?tab=events")).to.equal(false);
    expect(isSamePage("/dashboard/group?tab=settings", "/dashboard/community?tab=settings")).to.equal(false);
    expect(isSamePage("/explore?entity=events", "/explore?entity=groups")).to.equal(false);
    expect(isSamePage("/explore?entity=events&ts_query=rust", "/explore?entity=events&ts_query=go")).to.equal(
      false,
    );
    expect(isSamePage("/explore?entity=events", "/explore?entity=events")).to.equal(true);
  });
});

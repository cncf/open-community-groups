import { expect } from "@open-wc/testing";

import {
  COMMIT_SHA_HEADER,
  reloadIfDeploymentChanged,
  resetDeploymentReloadState,
  setDeploymentReloadHandler,
} from "/static/js/common/deployment-version.js";
import { hasPendingNavigation, resetRefreshBodyState } from "/static/js/common/refresh-body.js";
import { SCRIPT_LOAD_ERROR_MESSAGE } from "/static/js/common/script-errors.js";
import {
  initializeGroupDashboardTabModules,
  resolveGroupDashboardModuleGroup,
} from "/static/js/dashboard/group/tab-modules.js";
import { createDeferred, waitForMicrotask } from "/tests/unit/test-utils/async.js";
import { resetDom } from "/tests/unit/test-utils/dom.js";
import { mockSwal } from "/tests/unit/test-utils/globals.js";
import { installMockXhr, loadBundledHtmx } from "/tests/unit/test-utils/htmx.js";

describe("group dashboard tab modules loader", () => {
  let layout;
  let target;
  let spinner;
  let cleanup;

  const stopBubblingToWindow = (event) => event.stopPropagation();

  beforeEach(() => {
    resetDom();
    document.body.innerHTML = `
      <div id="dashboard-layout" data-ocg-selected-group-id="group-1">
        <div id="dashboard-spinner"></div>
        <div id="dashboard-content"></div>
      </div>
    `;
    layout = document.getElementById("dashboard-layout");
    target = document.getElementById("dashboard-content");
    spinner = document.getElementById("dashboard-spinner");
    // Isolate synthetic events from the module's auto-initialized window listener.
    document.addEventListener("htmx:confirm", stopBubblingToWindow);
    cleanup = null;
  });

  afterEach(() => {
    document.removeEventListener("htmx:confirm", stopBubblingToWindow);
    cleanup?.();
    resetRefreshBodyState();
    resetDom();
  });

  it("maps group dashboard tab queries and subpaths to their lazy module groups", () => {
    // Verify top-level tabs and default settings tab.
    expect(resolveGroupDashboardModuleGroup("/dashboard/group")).to.equal("settings");
    expect(resolveGroupDashboardModuleGroup("/dashboard/group?tab=settings")).to.equal("settings");
    expect(resolveGroupDashboardModuleGroup("/dashboard/group?tab=events&events_tab=past")).to.equal(
      "events-list",
    );
    expect(resolveGroupDashboardModuleGroup("/dashboard/group?tab=check-in")).to.equal("check-in");
    expect(resolveGroupDashboardModuleGroup("/dashboard/group?tab=artwork")).to.equal("badges-artwork");
    expect(resolveGroupDashboardModuleGroup("/dashboard/group?tab=awards")).to.equal("badges");
    expect(resolveGroupDashboardModuleGroup("/dashboard/group?tab=logs")).to.equal("audit-logs");
    expect(resolveGroupDashboardModuleGroup("/dashboard/group?tab=analytics")).to.equal(null);

    // Verify nested event, sponsor, survey, and inbox partial endpoints.
    expect(resolveGroupDashboardModuleGroup("/dashboard/group/events/add")).to.equal("event-add");
    expect(resolveGroupDashboardModuleGroup("/dashboard/group/events/evt-1/update")).to.equal("event-update");
    expect(resolveGroupDashboardModuleGroup("/dashboard/group/events/evt-1/attendees?sort=name")).to.equal(
      "attendees",
    );
    expect(resolveGroupDashboardModuleGroup("/dashboard/group/events/evt-1/submissions")).to.equal(
      "event-submissions",
    );
    expect(resolveGroupDashboardModuleGroup("/dashboard/group/events/evt-1/invitation-requests")).to.equal(
      "event-requests",
    );
    expect(resolveGroupDashboardModuleGroup("/dashboard/group/events/evt-1/waitlist")).to.equal(
      "event-requests",
    );
    expect(
      resolveGroupDashboardModuleGroup("/dashboard/group/events/evt-1/surveys/sur-1/responses"),
    ).to.equal("survey-responses");
    expect(resolveGroupDashboardModuleGroup("/dashboard/group/sponsors/add")).to.equal("sponsor-form");
    expect(resolveGroupDashboardModuleGroup("/dashboard/group/sponsors/sp-1/update")).to.equal(
      "sponsor-form",
    );

    // Verify non-group routes and invalid inputs return null.
    expect(resolveGroupDashboardModuleGroup("/dashboard/community?tab=groups")).to.equal(null);
    expect(resolveGroupDashboardModuleGroup("/dashboard/group/events/evt-1/analytics")).to.equal(null);
    expect(resolveGroupDashboardModuleGroup("")).to.equal(null);
  });

  it("defers htmx:confirm with spinner feedback until loaded, then passes through on repeat visits", async () => {
    // Configure a deferred loader to observe spinner state and when issueRequest runs.
    const deferred = createDeferred();
    const loadedCalls = [];
    const loaded = new Set();
    cleanup = initializeGroupDashboardTabModules(layout, {
      loaded,
      loadGroup: (groupKey) => {
        loadedCalls.push(groupKey);
        return deferred.promise;
      },
    });

    const button = document.createElement("button");
    layout.append(button);
    const issued = [];
    const firstEvent = new CustomEvent("htmx:confirm", {
      bubbles: true,
      cancelable: true,
      detail: {
        elt: button,
        issueRequest: (skipConfirmation) => issued.push(skipConfirmation),
        path: "/dashboard/group/events/add",
        target,
        verb: "get",
      },
    });

    // Dispatch the first navigation and verify it pauses and marks the preload indicator.
    button.dispatchEvent(firstEvent);
    expect(firstEvent.defaultPrevented).to.equal(true);
    expect(loadedCalls).to.deep.equal(["event-add"]);
    expect(issued).to.deep.equal([]);
    expect(spinner.hasAttribute("data-ocg-preloading")).to.equal(true);
    expect(spinner.classList.contains("htmx-request")).to.equal(false);

    deferred.resolve();
    await waitForMicrotask();
    await waitForMicrotask();

    expect(issued).to.deep.equal([true]);
    expect(loaded.has("event-add")).to.equal(true);
    expect(spinner.hasAttribute("data-ocg-preloading")).to.equal(false);

    // Dispatch a second navigation to the same group and verify it proceeds synchronously.
    const secondEvent = new CustomEvent("htmx:confirm", {
      bubbles: true,
      cancelable: true,
      detail: {
        elt: button,
        issueRequest: (skipConfirmation) => issued.push(skipConfirmation),
        path: "/dashboard/group/events/add",
        target,
        verb: "get",
      },
    });
    button.dispatchEvent(secondEvent);
    expect(secondEvent.defaultPrevented).to.equal(false);
    expect(loadedCalls).to.deep.equal(["event-add"]);
  });

  it("never bypasses a document-level htmx:confirm guard such as unsaved survey changes", async () => {
    // Wire a document-level guard (like event-surveys.js) ahead of the window-level preloader.
    document.removeEventListener("htmx:confirm", stopBubblingToWindow);
    const deferred = createDeferred();
    const loadedCalls = [];
    const loaded = new Set();
    const guardHandler = (event) => {
      event.preventDefault();
    };

    const windowTarget = document.createElement("div");
    windowTarget.append(layout);
    document.body.append(windowTarget);
    // Simulate document running before window in the bubble chain.
    layout.addEventListener("htmx:confirm", guardHandler);
    cleanup = initializeGroupDashboardTabModules(windowTarget, {
      loaded,
      loadGroup: (groupKey) => {
        loadedCalls.push(groupKey);
        return deferred.promise;
      },
    });

    const button = document.createElement("button");
    layout.append(button);
    const issued = [];
    const event = new CustomEvent("htmx:confirm", {
      bubbles: true,
      cancelable: true,
      detail: {
        elt: button,
        issueRequest: (skipConfirmation) => issued.push(skipConfirmation),
        path: "/dashboard/group?tab=sponsors",
        target: layout,
        verb: "get",
      },
    });

    try {
      button.dispatchEvent(event);
      deferred.resolve();
      await waitForMicrotask();
      await waitForMicrotask();

      // The module warmed in the background, but the guarded request was never issued.
      expect(loadedCalls).to.deep.equal(["sponsors-list"]);
      expect(loaded.has("sponsors-list")).to.equal(true);
      expect(issued).to.deep.equal([]);
    } finally {
      layout.removeEventListener("htmx:confirm", guardHandler);
      document.addEventListener("htmx:confirm", stopBubblingToWindow);
    }
  });

  it("ignores requests outside the group dashboard shell, non-GET requests, hx-confirm, and htmx.ajax promises", async () => {
    // Wire the loader with a spy.
    const loadedCalls = [];
    cleanup = initializeGroupDashboardTabModules(layout, {
      loaded: new Set(),
      loadGroup: (groupKey) => {
        loadedCalls.push(groupKey);
        return Promise.resolve();
      },
    });

    const postEvent = new CustomEvent("htmx:confirm", {
      bubbles: true,
      cancelable: true,
      detail: {
        elt: layout,
        issueRequest: () => {},
        path: "/dashboard/group/events/add",
        target,
        verb: "post",
      },
    });
    const confirmEvent = new CustomEvent("htmx:confirm", {
      bubbles: true,
      cancelable: true,
      detail: {
        elt: layout,
        issueRequest: () => {},
        path: "/dashboard/group/events/add",
        question: "Continue?",
        target,
        verb: "get",
      },
    });
    const ajaxEvent = new CustomEvent("htmx:confirm", {
      bubbles: true,
      cancelable: true,
      detail: {
        elt: layout,
        etc: { returnPromise: true },
        issueRequest: () => {},
        path: "/dashboard/group",
        target: document.body,
        verb: "get",
      },
    });

    layout.dispatchEvent(postEvent);
    layout.dispatchEvent(confirmEvent);
    layout.dispatchEvent(ajaxEvent);

    expect(postEvent.defaultPrevented).to.equal(false);
    expect(confirmEvent.defaultPrevented).to.equal(false);
    expect(ajaxEvent.defaultPrevented).to.equal(false);
    expect(loadedCalls).to.deep.equal(["settings"]);

    // Removing the group dashboard context disables interception after navigating away.
    layout.removeAttribute("data-ocg-selected-group-id");
    const leftDashboardEvent = new CustomEvent("htmx:confirm", {
      bubbles: true,
      cancelable: true,
      detail: {
        elt: layout,
        issueRequest: () => {},
        path: "/dashboard/group?tab=members",
        target,
        verb: "get",
      },
    });
    layout.dispatchEvent(leftDashboardEvent);
    expect(leftDashboardEvent.defaultPrevented).to.equal(false);
    expect(loadedCalls).to.deep.equal(["settings"]);
  });

  it("defers real hx-get clicks until preload resolves and respects document guards before and during preload", async () => {
    // Load real vendored HTMX and test document-guard-before-preloader ordering with real clicks.
    const htmxInstance = await loadBundledHtmx();
    const xhr = installMockXhr();
    document.removeEventListener("htmx:confirm", stopBubblingToWindow);

    let dirtySurvey = false;
    const documentGuard = (event) => {
      if (dirtySurvey) {
        event.preventDefault();
      }
    };
    document.addEventListener("htmx:confirm", documentGuard);

    const sponsorsDeferred = createDeferred();
    const membersDeferred = createDeferred();
    const loaded = new Set();
    cleanup = initializeGroupDashboardTabModules(document, {
      loaded,
      loadGroup: (groupKey) =>
        groupKey === "sponsors-list" ? sponsorsDeferred.promise : membersDeferred.promise,
    });
    // Stop bubbling to the auto-initialized window listener after the test preloader runs.
    document.addEventListener("htmx:confirm", stopBubblingToWindow);

    const sponsorsButton = document.createElement("button");
    sponsorsButton.setAttribute("hx-get", "/dashboard/group?tab=sponsors");
    sponsorsButton.setAttribute("hx-target", "#dashboard-content");
    const membersButton = document.createElement("button");
    membersButton.setAttribute("hx-get", "/dashboard/group?tab=members");
    membersButton.setAttribute("hx-target", "#dashboard-content");
    layout.append(sponsorsButton, membersButton);
    htmxInstance.process(layout);

    try {
      // Case 1: Clean survey, click Sponsors, then mark the survey dirty while preload is in flight.
      sponsorsButton.click();
      expect(xhr.instances).to.have.length(0);
      dirtySurvey = true;
      sponsorsDeferred.resolve();
      await waitForMicrotask();
      await waitForMicrotask();
      await waitForMicrotask();

      // Re-running confirmation caught the edit made during preload, so no XHR was sent.
      expect(xhr.instances).to.have.length(0);
      expect(loaded.has("sponsors-list")).to.equal(true);

      // Case 2: Clean survey again, click Members, resolve preload, and verify one XHR swaps the target.
      dirtySurvey = false;
      membersButton.click();
      expect(xhr.instances).to.have.length(0);
      membersDeferred.resolve();
      await waitForMicrotask();
      await waitForMicrotask();
      await waitForMicrotask();

      expect(xhr.instances).to.have.length(1);
      expect(xhr.instances[0].url).to.equal("/dashboard/group?tab=members");
      xhr.instances[0].complete("<div>Members loaded</div>");
      expect(target.textContent).to.equal("Members loaded");
    } finally {
      document.removeEventListener("htmx:confirm", documentGuard);
      xhr.restore();
    }
  });

  it("keeps real htmx.ajax promises pending until the XHR settles", async () => {
    // Load the real vendored HTMX and intercept XMLHttpRequest so no network call leaves the test.
    const htmxInstance = await loadBundledHtmx();
    const xhr = installMockXhr();
    const deferred = createDeferred();
    let ajaxSettled = false;

    cleanup = initializeGroupDashboardTabModules(layout, {
      loaded: new Set(),
      loadGroup: () => deferred.promise,
    });

    try {
      const ajaxPromise = htmxInstance
        .ajax("GET", "/dashboard/group", { source: layout, target })
        .then(() => {
          ajaxSettled = true;
        });
      await waitForMicrotask();

      // The real XHR is issued immediately and the promise stays pending while both XHR and preload run.
      expect(xhr.instances).to.have.length(1);
      expect(ajaxSettled).to.equal(false);

      xhr.instances[0].complete("<div>Loaded</div>");
      await ajaxPromise;
      expect(ajaxSettled).to.equal(true);
      expect(target.textContent).to.equal("Loaded");
    } finally {
      xhr.restore();
      deferred.resolve();
    }
  });

  it("cancels inner preloads on outer navigation without letting inner refreshes cancel outer clicks or clear HTMX spinner", async () => {
    // Scenario 1: An outer tab click (#dashboard-layout) cancels a pending inner preload (#dashboard-content).
    const innerDeferred = createDeferred();
    const outerDeferred = createDeferred();
    cleanup = initializeGroupDashboardTabModules(layout, {
      loaded: new Set(),
      loadGroup: (groupKey) => (groupKey === "event-add" ? innerDeferred.promise : outerDeferred.promise),
    });

    const issued = [];
    const dispatchNavigation = (path, navTarget, elt = layout) => {
      const event = new CustomEvent("htmx:confirm", {
        bubbles: true,
        cancelable: true,
        detail: {
          elt,
          issueRequest: () => issued.push(path),
          path,
          target: navTarget,
          verb: "get",
        },
      });
      layout.dispatchEvent(event);
    };

    dispatchNavigation("/dashboard/group/events/add", target);
    dispatchNavigation("/dashboard/group?tab=members", layout);

    outerDeferred.resolve();
    await waitForMicrotask();
    await waitForMicrotask();
    innerDeferred.resolve();
    await waitForMicrotask();
    await waitForMicrotask();

    expect(issued).to.deep.equal(["/dashboard/group?tab=members"]);

    // Scenario 2: An inner background refresh (#dashboard-content) must NOT cancel an outer tab click (#dashboard-layout).
    const membersRefreshDeferred = createDeferred();
    cleanup();
    cleanup = initializeGroupDashboardTabModules(layout, {
      loaded: new Set(["sponsors-list"]),
      loadGroup: () => membersRefreshDeferred.promise,
    });
    issued.length = 0;

    dispatchNavigation("/dashboard/group?tab=members", layout);
    // Simulate a background refresh targeting #dashboard-content while #dashboard-layout is preloading.
    dispatchNavigation("/dashboard/group/sponsors", target);
    // Simulate HTMX marking the spinner active for another request.
    spinner.classList.add("htmx-request");

    membersRefreshDeferred.resolve();
    await waitForMicrotask();
    await waitForMicrotask();

    expect(issued).to.deep.equal(["/dashboard/group?tab=members"]);
    // Completing preload clears only data-ocg-preloading, never HTMX's htmx-request class.
    expect(spinner.hasAttribute("data-ocg-preloading")).to.equal(false);
    expect(spinner.classList.contains("htmx-request")).to.equal(true);

    // Scenario 3: A navigation whose trigger element disconnects before resolution is dropped.
    const triggerDeferred = createDeferred();
    cleanup();
    cleanup = initializeGroupDashboardTabModules(layout, {
      loaded: new Set(),
      loadGroup: () => triggerDeferred.promise,
    });
    issued.length = 0;
    const transientButton = document.createElement("button");
    layout.append(transientButton);
    dispatchNavigation("/dashboard/group?tab=sponsors", layout, transientButton);
    transientButton.remove();

    triggerDeferred.resolve();
    await waitForMicrotask();
    await waitForMicrotask();

    expect(issued).to.deep.equal([]);
  });

  it("continues the HTMX request once if preloading fails and alerts after the request settles", async () => {
    // Suppress expected error logging while simulating a preload error.
    const originalConsoleError = console.error;
    const swal = mockSwal();
    console.error = () => {};

    try {
      const loaded = new Set();
      let loadCalls = 0;
      cleanup = initializeGroupDashboardTabModules(layout, {
        loaded,
        loadGroup: () => {
          loadCalls += 1;
          return Promise.reject(new Error("Network error"));
        },
      });

      const issued = [];
      const event = new CustomEvent("htmx:confirm", {
        bubbles: true,
        cancelable: true,
        detail: {
          elt: layout,
          issueRequest: (skipConfirmation) => issued.push(skipConfirmation),
          path: "/dashboard/group?tab=members",
          target,
          verb: "get",
        },
      });
      layout.dispatchEvent(event);
      await waitForMicrotask();
      await waitForMicrotask();
      await waitForMicrotask();

      expect(loadCalls).to.equal(1);
      expect(issued).to.deep.equal([true]);
      expect(loaded.has("members")).to.equal(false);
      expect(spinner.hasAttribute("data-ocg-preloading")).to.equal(false);

      // Once HTMX completes the request without a deployment reload or abort, the user is alerted.
      layout.dispatchEvent(new CustomEvent("htmx:afterRequest", { detail: { xhr: { status: 200 } } }));
      await waitForMicrotask();
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0]).to.include({
        icon: "error",
        text: SCRIPT_LOAD_ERROR_MESSAGE,
      });
    } finally {
      console.error = originalConsoleError;
      swal.restore();
    }
  });

  it("stays quiet on preload failure when the request is aborted or triggers a deployment reload", async () => {
    // Suppress expected error logging while testing abort and deployment-reload cases.
    const originalConsoleError = console.error;
    const swal = mockSwal();
    console.error = () => {};

    try {
      cleanup = initializeGroupDashboardTabModules(layout, {
        loaded: new Set(),
        loadGroup: () => Promise.reject(new Error("404 after deploy")),
      });

      const dispatchFailedTab = (elt) =>
        elt.dispatchEvent(
          new CustomEvent("htmx:confirm", {
            bubbles: true,
            cancelable: true,
            detail: {
              elt,
              issueRequest: () => {},
              path: "/dashboard/group?tab=members",
              target,
              verb: "get",
            },
          }),
        );

      // Case 1: The request is aborted by a newer tab click.
      const abortedButton = document.createElement("button");
      layout.append(abortedButton);
      dispatchFailedTab(abortedButton);
      await waitForMicrotask();
      await waitForMicrotask();
      await waitForMicrotask();
      abortedButton.dispatchEvent(new CustomEvent("htmx:afterRequest", { detail: { xhr: { status: 0 } } }));
      abortedButton.dispatchEvent(new CustomEvent("htmx:sendAbort"));
      await waitForMicrotask();
      expect(swal.calls).to.have.length(0);

      // Case 2: The HTML response triggers a deployment reload.
      document.head.innerHTML = '<meta name="ocg-commit-sha" content="old">';
      setDeploymentReloadHandler(() => {});
      const reloadButton = document.createElement("button");
      layout.append(reloadButton);
      dispatchFailedTab(reloadButton);
      await waitForMicrotask();
      await waitForMicrotask();
      await waitForMicrotask();
      reloadIfDeploymentChanged(new Headers({ [COMMIT_SHA_HEADER]: "new" }));
      reloadButton.dispatchEvent(new CustomEvent("htmx:afterRequest", { detail: { xhr: { status: 200 } } }));
      await waitForMicrotask();
      expect(swal.calls).to.have.length(0);
      // Case 3: A canceled configRequest cleans up listeners so a later click does not fire a stale alert.
      resetDeploymentReloadState();
      const canceledButton = document.createElement("button");
      layout.append(canceledButton);
      dispatchFailedTab(canceledButton);
      await waitForMicrotask();
      await waitForMicrotask();
      await waitForMicrotask();
      const cancelEvent = new CustomEvent("htmx:configRequest", { bubbles: true, cancelable: true });
      cancelEvent.preventDefault();
      canceledButton.dispatchEvent(cancelEvent);
      await waitForMicrotask();
      canceledButton.dispatchEvent(
        new CustomEvent("htmx:afterRequest", { detail: { xhr: { status: 200 } } }),
      );
      await waitForMicrotask();
      expect(swal.calls).to.have.length(0);

      // Case 4: Programmatic htmx.ajax (returnPromise) defers preload errors to afterRequest and respects deploy reload.
      const ajaxButton = document.createElement("button");
      layout.append(ajaxButton);
      ajaxButton.dispatchEvent(
        new CustomEvent("htmx:confirm", {
          bubbles: true,
          cancelable: true,
          detail: {
            elt: ajaxButton,
            etc: { returnPromise: true },
            issueRequest: () => {},
            path: "/dashboard/group?tab=members",
            target,
            verb: "get",
          },
        }),
      );
      await waitForMicrotask();
      await waitForMicrotask();
      // Before afterRequest settles, no alert is shown yet.
      expect(swal.calls).to.have.length(0);

      // When a deployment reload triggers before settlement, no script error alert appears.
      document.head.innerHTML = '<meta name="ocg-commit-sha" content="old">';
      setDeploymentReloadHandler(() => {});
      reloadIfDeploymentChanged(new Headers({ [COMMIT_SHA_HEADER]: "new" }));
      ajaxButton.dispatchEvent(new CustomEvent("htmx:afterRequest", { detail: { xhr: { status: 200 } } }));
      await waitForMicrotask();
      expect(swal.calls).to.have.length(0);

      // Without a deployment reload, settling afterRequest surfaces the script error alert.
      resetDeploymentReloadState();
      const failingAjaxButton = document.createElement("button");
      layout.append(failingAjaxButton);
      failingAjaxButton.dispatchEvent(
        new CustomEvent("htmx:confirm", {
          bubbles: true,
          cancelable: true,
          detail: {
            elt: failingAjaxButton,
            etc: { returnPromise: true },
            issueRequest: () => {},
            path: "/dashboard/group?tab=members",
            target,
            verb: "get",
          },
        }),
      );
      await waitForMicrotask();
      await waitForMicrotask();
      failingAjaxButton.dispatchEvent(
        new CustomEvent("htmx:afterRequest", { detail: { xhr: { status: 200 } } }),
      );
      await waitForMicrotask();
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0]).to.include({
        icon: "error",
        text: SCRIPT_LOAD_ERROR_MESSAGE,
      });

      // Case 5: Bubbled events from a descendant element do not hijack a container's tracker.
      resetDeploymentReloadState();
      swal.calls.length = 0;
      const descendant = document.createElement("button");
      layout.append(descendant);
      layout.dispatchEvent(
        new CustomEvent("htmx:confirm", {
          bubbles: true,
          cancelable: true,
          detail: {
            elt: layout,
            etc: { returnPromise: true },
            issueRequest: () => {},
            path: "/dashboard/group?tab=members",
            target,
            verb: "get",
          },
        }),
      );
      await waitForMicrotask();
      await waitForMicrotask();

      // Descendant abort and afterRequest bubble through layout but are ignored.
      descendant.dispatchEvent(
        new CustomEvent("htmx:sendAbort", { bubbles: true, detail: { elt: descendant } }),
      );
      descendant.dispatchEvent(
        new CustomEvent("htmx:afterRequest", {
          bubbles: true,
          detail: { elt: descendant, xhr: { status: 200 } },
        }),
      );
      await waitForMicrotask();
      expect(swal.calls).to.have.length(0);

      // Once layout's own request settles, the alert surfaces as expected.
      layout.dispatchEvent(
        new CustomEvent("htmx:afterRequest", { detail: { elt: layout, xhr: { status: 200 } } }),
      );
      await waitForMicrotask();
      expect(swal.calls).to.have.length(1);
    } finally {
      console.error = originalConsoleError;
      resetDeploymentReloadState();
      document.head.innerHTML = "";
      swal.restore();
    }
  });

  it("aborts an in-flight replace-synced tab request immediately when starting a newer tab preload", async () => {
    // Load real HTMX with two menu links sharing hx-sync="#dashboard-content:replace".
    const htmxInstance = await loadBundledHtmx();
    const xhr = installMockXhr();
    document.removeEventListener("htmx:confirm", stopBubblingToWindow);

    const membersDeferred = createDeferred();
    cleanup = initializeGroupDashboardTabModules(document, {
      loaded: new Set(["sponsors-list"]),
      loadGroup: () => membersDeferred.promise,
    });
    document.addEventListener("htmx:confirm", stopBubblingToWindow);

    const sponsorsLink = document.createElement("a");
    sponsorsLink.setAttribute("href", "/dashboard/group?tab=sponsors");
    sponsorsLink.setAttribute("hx-get", "/dashboard/group?tab=sponsors");
    sponsorsLink.setAttribute("hx-target", "#dashboard-layout");
    sponsorsLink.setAttribute("hx-sync", "#dashboard-content:replace");
    const membersLink = document.createElement("a");
    membersLink.setAttribute("href", "/dashboard/group?tab=members");
    membersLink.setAttribute("hx-get", "/dashboard/group?tab=members");
    membersLink.setAttribute("hx-target", "#dashboard-layout");
    membersLink.setAttribute("hx-sync", "#dashboard-content:replace");
    layout.append(sponsorsLink, membersLink);
    htmxInstance.process(layout);

    try {
      // Click Sponsors (already loaded) so its XHR starts immediately.
      sponsorsLink.click();
      expect(xhr.instances).to.have.length(1);
      expect(xhr.instances[0].aborted).to.not.equal(true);

      // Click Members (needs preload) while Sponsors XHR is still in flight.
      membersLink.click();
      expect(xhr.instances[0].aborted).to.equal(true);

      // Resolve Members preload and verify its XHR is the one that runs.
      membersDeferred.resolve();
      await waitForMicrotask();
      await waitForMicrotask();
      await waitForMicrotask();
      expect(xhr.instances).to.have.length(2);
      expect(xhr.instances[1].url).to.equal("/dashboard/group?tab=members");
    } finally {
      xhr.restore();
    }
  });

  it("releases pending navigation tracking across every preload cancellation path", async () => {
    // Helper to dispatch an outer #dashboard-layout tab confirm event.
    const dispatchTabConfirm = (elt, path) =>
      elt.dispatchEvent(
        new CustomEvent("htmx:confirm", {
          bubbles: true,
          cancelable: true,
          detail: { elt, issueRequest: () => {}, path, target: layout, verb: "get" },
        }),
      );

    // 1. Superseded by another tab click targeting #dashboard-layout.
    const firstDeferred = createDeferred();
    cleanup = initializeGroupDashboardTabModules(layout, {
      loaded: new Set(),
      loadGroup: () => firstDeferred.promise,
    });
    const firstLink = document.createElement("a");
    const secondLink = document.createElement("a");
    layout.append(firstLink, secondLink);
    dispatchTabConfirm(firstLink, "/dashboard/group?tab=sponsors");
    expect(hasPendingNavigation()).to.equal(true);
    dispatchTabConfirm(secondLink, "/dashboard/group?tab=members");
    firstDeferred.resolve();
    await waitForMicrotask();
    await waitForMicrotask();
    expect(hasPendingNavigation()).to.equal(false);

    // 2. Denied by a re-confirm guard after preload completes.
    cleanup();
    const deniedDeferred = createDeferred();
    cleanup = initializeGroupDashboardTabModules(layout, {
      loaded: new Set(),
      loadGroup: () => deniedDeferred.promise,
    });
    let blockReconfirm = false;
    const guard = (event) => {
      if (blockReconfirm) {
        event.preventDefault();
      }
    };
    layout.addEventListener("htmx:confirm", guard);
    dispatchTabConfirm(firstLink, "/dashboard/group?tab=sponsors");
    expect(hasPendingNavigation()).to.equal(true);
    blockReconfirm = true;
    deniedDeferred.resolve();
    await waitForMicrotask();
    await waitForMicrotask();
    layout.removeEventListener("htmx:confirm", guard);
    expect(hasPendingNavigation()).to.equal(false);

    // 3. Request element detached before preload finishes.
    cleanup();
    const detachedDeferred = createDeferred();
    cleanup = initializeGroupDashboardTabModules(layout, {
      loaded: new Set(),
      loadGroup: () => detachedDeferred.promise,
    });
    const transientLink = document.createElement("a");
    layout.append(transientLink);
    dispatchTabConfirm(transientLink, "/dashboard/group?tab=sponsors");
    expect(hasPendingNavigation()).to.equal(true);
    transientLink.remove();
    detachedDeferred.resolve();
    await waitForMicrotask();
    await waitForMicrotask();
    expect(hasPendingNavigation()).to.equal(false);

    // 4. Teardown cleanup while a preload is still pending.
    cleanup();
    const pendingDeferred = createDeferred();
    cleanup = initializeGroupDashboardTabModules(layout, {
      loaded: new Set(),
      loadGroup: () => pendingDeferred.promise,
    });
    dispatchTabConfirm(firstLink, "/dashboard/group?tab=sponsors");
    expect(hasPendingNavigation()).to.equal(true);
    cleanup();
    cleanup = null;
    expect(hasPendingNavigation()).to.equal(false);
  });
});

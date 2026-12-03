import { expect } from "@open-wc/testing";

import {
  bindHtmxResponseAlert,
  confirmAction,
  confirmSeriesAction,
  getCommonAlertOptions,
  getRateLimitMessage,
  handleHtmxResponse,
  initializePageAlerts,
  isErrorAlertShown,
  shouldRefreshBodyForBackendFlash,
  showConfirmAlert,
  showDeploymentReloadPrompt,
  showErrorAlert,
  showInfoAlert,
  showServerErrorAlert,
  showSigninPrompt,
  showSuccessAlert,
  waitForAlertToClose,
} from "/static/js/common/alerts.js";
import { PHONE_MEDIA_QUERY } from "/static/js/common/phone-viewport.js";
import { handleRefreshBodyBeforeSend, resetRefreshBodyState } from "/static/js/common/refresh-body.js";
import { THEME_CHANGE_EVENT } from "/static/js/common/theme.js";
import { VENDOR_BUNDLES } from "/__ocg__/vendor-bundles.js";
import { waitForMicrotask } from "/tests/unit/test-utils/async.js";
import { useDashboardTestEnv } from "/tests/unit/test-utils/env.js";
import {
  createRateLimitedXhr,
  createXhr,
  dispatchHtmxLoad,
  RATE_LIMIT_MESSAGE,
} from "/tests/unit/test-utils/htmx.js";
import { stubMatchMedia } from "/tests/unit/test-utils/media.js";

/** Loads the bundled SweetAlert2 script once and returns its global constructor. */
const loadBundledSweetAlert = async () => {
  if (!globalThis.Sweetalert2) {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.addEventListener("load", resolve, { once: true });
      script.addEventListener("error", reject, { once: true });
      script.src = `/ocg-server${VENDOR_BUNDLES.sweetalert2}`;
      document.head.append(script);
    });
  }
  return globalThis.Sweetalert2;
};

describe("alerts", () => {
  const env = useDashboardTestEnv({
    path: "/dashboard/groups",
    withHtmx: true,
    withScroll: true,
    withSwal: true,
  });

  it("renders success, error, info, and server error alerts", () => {
    // Assert each alert helper covered by this scenario.
    showSuccessAlert("Saved");
    showErrorAlert("Failed");
    showInfoAlert("Heads up");
    showServerErrorAlert("Validation failed", "Missing field");

    // Assert each helper passes the expected SweetAlert options.
    expect(env.current.swal.calls).to.have.length(4);
    expect(env.current.swal.calls[0]).to.include({
      text: "Saved",
      icon: "success",
      timer: 5000,
    });
    expect(env.current.swal.calls[1]).to.include({
      text: "Failed",
      icon: "error",
      timer: 30000,
    });
    expect(env.current.swal.calls[2]).to.include({
      text: "Heads up",
      icon: "info",
      timer: 10000,
    });
    expect(env.current.swal.calls[3].html).to.include("Validation failed");
    expect(env.current.swal.calls[3].html).to.include("Missing field");
  });

  it("escapes markup in server error alert messages", () => {
    // Show a server error whose copy includes user-controlled markup in both arguments.
    showServerErrorAlert(
      "Save failed for <img src=x onerror=alert(1)>",
      "<img src=x onerror=alert(1)> is not ready for automatic tax",
    );

    // Assert both arguments are escaped while the warning-box wrapper stays intact.
    expect(env.current.swal.calls).to.have.length(1);
    const html = env.current.swal.calls[0].html;
    expect(html).to.not.include("<img");
    expect(html).to.include("Save failed for &lt;img src=x onerror=alert(1)&gt;");
    expect(html).to.include("&lt;img src=x onerror=alert(1)&gt; is not ready for automatic tax");
    expect(html).to.include(
      'class="mt-4 mb-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 text-left"',
    );
  });

  it("renders declarative page alerts once", () => {
    // Build the DOM fixture with server-rendered alert markers.
    document.body.innerHTML = `
      <span data-page-alert data-alert-level="success" data-alert-message="Saved" hidden></span>
      <span data-page-alert data-alert-level="error" data-alert-message="Failed" hidden></span>
    `;

    // Initialize alerts twice to verify markers are consumed only once.
    initializePageAlerts();
    initializePageAlerts();

    // Assert the markers produce one success alert and one error alert.
    expect(env.current.swal.calls).to.have.length(2);
    expect(env.current.swal.calls[0]).to.include({
      text: "Saved",
      icon: "success",
    });
    expect(env.current.swal.calls[1]).to.include({
      text: "Failed",
      icon: "error",
    });
    expect(document.querySelectorAll("[data-page-alert]")).to.have.length(0);

    // Restoring a snapshot captured after initialization does not replay alerts.
    const snapshotHtml = document.body.innerHTML;
    document.body.innerHTML = snapshotHtml;
    document.body.dispatchEvent(new CustomEvent("htmx:historyRestore", { bubbles: true }));
    expect(env.current.swal.calls).to.have.length(2);
  });

  it("renders declarative page alerts after HTMX loads", () => {
    // Build the DOM fixture with a server-rendered alert in swapped content.
    document.body.innerHTML = `
      <section id="profile-content">
        <span data-page-alert data-alert-level="success" data-alert-message="Saved" hidden></span>
      </section>
    `;

    // Dispatch the HTMX load event emitted for swapped content.
    dispatchHtmxLoad(document.getElementById("profile-content"));

    // Assert the backend flash marker produces one success alert.
    expect(env.current.swal.calls).to.have.length(1);
    expect(env.current.swal.calls[0]).to.include({
      text: "Saved",
      icon: "success",
    });
  });

  it("renders declarative page alerts when the HTMX root is the marker", () => {
    // Build the DOM fixture with the alert marker as the swapped root itself.
    document.body.innerHTML = `
      <span data-page-alert data-alert-level="success" data-alert-message="Saved" hidden></span>
    `;

    // Dispatch the HTMX load event emitted for a top-level swapped marker.
    dispatchHtmxLoad(document.querySelector("[data-page-alert]"));

    // Assert the backend flash marker is consumed even when it is the root.
    expect(env.current.swal.calls).to.have.length(1);
    expect(env.current.swal.calls[0]).to.include({
      text: "Saved",
      icon: "success",
    });
  });

  it("supports persistent and html error alerts", () => {
    // Show a persistent HTML error alert.
    showErrorAlert("<strong>Broken</strong>", true, true);

    // Assert the HTML error stays persistent without a timer.
    expect(env.current.swal.calls).to.have.length(1);
    expect(env.current.swal.calls[0].html).to.equal("<strong>Broken</strong>");
    expect("timer" in env.current.swal.calls[0]).to.equal(false);
  });

  it("offers a dismissible manual deployment reload", async () => {
    // Accept the deployment reload prompt.
    const outcome = await showDeploymentReloadPrompt();

    // Assert the notice is persistent but does not block the page.
    expect(outcome).to.equal("reload");
    expect(env.current.swal.calls).to.have.length(1);
    expect(env.current.swal.calls[0]).to.include({
      icon: "info",
      showConfirmButton: true,
      showCancelButton: true,
      confirmButtonText: "Reload",
      cancelButtonText: "Dismiss",
      focusCancel: true,
      position: "top-end",
      backdrop: false,
    });
    expect(env.current.swal.calls[0].text).to.include("couldn't load it automatically");
    expect("timer" in env.current.swal.calls[0]).to.equal(false);

    // Dismissing the notice does not request a reload.
    env.current.swal.setNextResult({ isConfirmed: false, isDismissed: true, dismiss: "cancel" });
    expect(await showDeploymentReloadPrompt()).to.equal("dismiss");

    // Blocked requests can override the notice icon and copy.
    await showDeploymentReloadPrompt({ icon: "warning", text: "Request blocked." });
    expect(env.current.swal.calls[2]).to.include({
      icon: "warning",
      text: "Request blocked.",
      confirmButtonText: "Reload",
    });
  });

  it("reports a deployment reload prompt replaced by another alert", async () => {
    // Replace the prompt the way SweetAlert2 does when another alert opens.
    const envSwal = globalThis.Swal;
    const calls = [];
    const pendingResults = [];
    let popup = null;
    globalThis.Swal = {
      fire: (options) => {
        calls.push(options);
        popup = document.createElement("div");
        pendingResults.splice(0).forEach((resolve) => resolve({ isDismissed: true }));
        return new Promise((resolve) => pendingResults.push(resolve));
      },
      getPopup: () => popup,
      isVisible: () => popup !== null,
    };

    try {
      // Error alerts still show while the prompt is open.
      const prompt = showDeploymentReloadPrompt({ icon: "warning", text: "Blocked." });
      showErrorAlert("Failed to save, please try again.");
      expect(calls.map(({ text }) => text)).to.deep.equal(["Blocked.", "Failed to save, please try again."]);
      expect(await prompt).to.equal("replaced");

      // A programmatic close is not a replacement while its popup animates out.
      const closing = showDeploymentReloadPrompt();
      pendingResults.splice(0).forEach((resolve) => resolve({ isDismissed: true }));
      expect(await closing).to.equal("dismiss");

      // A dismissal without a visible replacement is not reported as replaced.
      const closed = showDeploymentReloadPrompt();
      pendingResults.splice(0).forEach((resolve) => resolve({ isDismissed: true }));
      popup = null;
      expect(await closed).to.equal("dismiss");
    } finally {
      globalThis.Swal = envSwal;
    }
  });

  it("tells a replaced deployment reload prompt apart from a closed one with the bundled SweetAlert2", async () => {
    // Load the SweetAlert2 bundle the base template uses.
    const envSwal = globalThis.Swal;
    const sweetAlert = await loadBundledSweetAlert();
    globalThis.Swal = sweetAlert;

    try {
      // Another alert replaces the open prompt.
      const replacedPrompt = showDeploymentReloadPrompt();
      showErrorAlert("Failed to save, please try again.");
      expect(await replacedPrompt).to.equal("replaced");

      // Navigation cleanup closes the prompt, which stays visible while animating out.
      const closedPrompt = showDeploymentReloadPrompt();
      sweetAlert.close();
      expect(sweetAlert.isVisible()).to.equal(true);
      expect(await closedPrompt).to.equal("dismiss");
    } finally {
      sweetAlert.close();
      document.querySelectorAll(".swal2-container").forEach((container) => container.remove());
      globalThis.Swal = envSwal;
    }
  });

  it("restores focus on close without stealing focus moved elsewhere", async () => {
    // Load the bundled SweetAlert2 and mount two focusable controls.
    const envSwal = globalThis.Swal;
    const sweetAlert = await loadBundledSweetAlert();
    globalThis.Swal = sweetAlert;
    const trigger = document.createElement("button");
    const search = document.createElement("input");
    document.body.append(trigger, search);

    try {
      // Dismissing an alert returns focus to the element that triggered it.
      trigger.focus();
      showErrorAlert("Failed");
      expect(document.activeElement).to.equal(sweetAlert.getConfirmButton());
      sweetAlert.getConfirmButton().click();
      await waitForAlertToClose();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(document.activeElement).to.equal(trigger);

      // Moving focus to another control as the alert closes keeps focus on that control.
      trigger.focus();
      showErrorAlert("Failed again");
      sweetAlert.getConfirmButton().click();
      await waitForAlertToClose();
      search.focus();
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(document.activeElement).to.equal(search);

      // Replacing an open alert keeps the original trigger and restores it when closed.
      trigger.focus();
      showErrorAlert("First");
      showSuccessAlert("Second");
      sweetAlert.getConfirmButton().click();
      await waitForAlertToClose();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(document.activeElement).to.equal(trigger);
    } finally {
      sweetAlert.close();
      document.querySelectorAll(".swal2-container").forEach((container) => container.remove());
      trigger.remove();
      search.remove();
      globalThis.Swal = envSwal;
    }
  });

  it("waits until the open alert closes", async () => {
    // Render an open alert container.
    const envSwal = globalThis.Swal;
    const container = document.createElement("div");
    container.className = "swal2-container";
    document.body.append(container);
    globalThis.Swal = { isVisible: () => container.isConnected };

    try {
      // The wait stays pending while the alert is visible.
      let closed = false;
      const waiting = waitForAlertToClose().then(() => {
        closed = true;
      });
      document.body.append(document.createElement("p"));
      await waitForMicrotask();
      expect(closed).to.equal(false);

      // Removing the alert container settles the wait.
      container.remove();
      await waiting;
      expect(closed).to.equal(true);

      // No visible alert settles immediately.
      await waitForAlertToClose();
    } finally {
      container.remove();
      globalThis.Swal = envSwal;
    }
  });

  it("handles successful, forbidden, validation, and missing xhr responses", () => {
    // Successful responses show the success alert.
    expect(
      handleHtmxResponse({
        xhr: { status: 204 },
        successMessage: "Updated",
        errorMessage: "Failed",
      }),
    ).to.equal(true);

    // Forbidden responses use the permission alert copy.
    expect(
      handleHtmxResponse({
        xhr: { status: 403, responseText: "Forbidden" },
        successMessage: "",
        errorMessage: "Delete failed. Please try again later.",
      }),
    ).to.equal(false);

    // Validation responses include the server message.
    expect(
      handleHtmxResponse({
        xhr: { status: 422, responseText: "Slug already taken" },
        successMessage: "",
        errorMessage: "Save failed. Please try again later.",
      }),
    ).to.equal(false);

    // Missing xhr responses fall back to the provided error message.
    expect(
      handleHtmxResponse({
        xhr: null,
        successMessage: "",
        errorMessage: "Unexpected failure",
      }),
    ).to.equal(false);

    // Assert each response triggers the expected alert and scroll behavior.
    expect(env.current.swal.calls).to.have.length(4);
    expect(env.current.swal.calls[0]).to.include({
      text: "Updated",
      icon: "success",
    });
    expect(env.current.swal.calls[1].text).to.equal(
      "Delete failed. It looks like you don't have permission to perform this operation.",
    );
    expect(env.current.swal.calls[2].html).to.include("Save failed");
    expect(env.current.swal.calls[2].html).to.include("Slug already taken");
    expect(env.current.swal.calls[3].text).to.equal("Unexpected failure");
    expect(env.current.scrollToMock.calls).to.deep.equal([
      { top: 0, behavior: "auto" },
      { top: 0, behavior: "auto" },
      { top: 0, behavior: "auto" },
    ]);
  });

  it("shows the server's wait message for a marked rate limit rejection", () => {
    // Handle a marked 429 whose body carries surrounding whitespace.
    const result = handleHtmxResponse({
      xhr: createRateLimitedXhr(`  ${RATE_LIMIT_MESSAGE}\n`),
      successMessage: "",
      errorMessage: "Save failed. Please try again later.",
    });

    // Assert the trimmed server sentence replaces the caller's message, as plain text.
    expect(result).to.equal(false);
    expect(env.current.swal.calls).to.have.length(1);
    expect(env.current.swal.calls[0]).to.include({ text: RATE_LIMIT_MESSAGE, icon: "error" });
    expect("html" in env.current.swal.calls[0]).to.equal(false);
    expect(env.current.scrollToMock.calls).to.deep.equal([{ top: 0, behavior: "auto" }]);
  });

  it("shows the caller's message for rate limit rejections without the server's marker", () => {
    // Handle an unmarked text 429, an HTML 429 and a 429 fixture without header access.
    const rejections = [
      createXhr({ status: 429, responseText: RATE_LIMIT_MESSAGE }),
      createXhr({
        status: 429,
        responseText: "<html><body>Rate limited by proxy</body></html>",
        headers: { "Content-Type": "text/html" },
      }),
      createXhr({
        status: 429,
        responseText: RATE_LIMIT_MESSAGE,
        headers: { "X-OCG-Rate-Limited": "false" },
      }),
      { status: 429, responseText: RATE_LIMIT_MESSAGE },
    ];
    rejections.forEach((xhr) => {
      expect(handleHtmxResponse({ xhr, successMessage: "", errorMessage: "Save failed" })).to.equal(false);
    });

    // Assert every rejection shows the caller's generic message.
    expect(env.current.swal.calls.map(({ text }) => text)).to.deep.equal([
      "Save failed",
      "Save failed",
      "Save failed",
      "Save failed",
    ]);
  });

  it("keeps markup in a marked rate limit rejection as text", () => {
    // Handle a marked 429 whose body is markup.
    handleHtmxResponse({
      xhr: createRateLimitedXhr("<img src=x onerror=alert(1)>"),
      successMessage: "",
      errorMessage: "Save failed",
    });

    // Assert the body is passed as text, never as HTML.
    expect(env.current.swal.calls).to.have.length(1);
    expect(env.current.swal.calls[0].text).to.equal("<img src=x onerror=alert(1)>");
    expect("html" in env.current.swal.calls[0]).to.equal(false);
  });

  it("keeps one rate limit alert on screen for repeated rejections", () => {
    // Show the server's wait message in a visible alert.
    const htmlContainer = document.createElement("div");
    htmlContainer.textContent = RATE_LIMIT_MESSAGE;
    globalThis.Swal.isVisible = () => true;
    globalThis.Swal.getHtmlContainer = () => htmlContainer;

    // Handle the same rejection again.
    const result = handleHtmxResponse({
      xhr: createRateLimitedXhr(),
      successMessage: "",
      errorMessage: "Save failed",
    });

    // Assert the visible alert is neither fired again nor scrolled to.
    expect(result).to.equal(false);
    expect(env.current.swal.calls).to.have.length(0);
    expect(env.current.scrollToMock.calls).to.deep.equal([]);

    // A different visible alert does not hide the wait message.
    htmlContainer.textContent = "Saved";
    handleHtmxResponse({ xhr: createRateLimitedXhr(), successMessage: "", errorMessage: "Save failed" });
    expect(env.current.swal.calls.map(({ text }) => text)).to.deep.equal([RATE_LIMIT_MESSAGE]);
  });

  it("reads the wait message only from marked rate limit rejections", () => {
    // Build response fixtures around the status, marker and body rules.
    const cases = [
      { name: "marked 429", xhr: createRateLimitedXhr(), expected: RATE_LIMIT_MESSAGE },
      {
        name: "marked 500",
        xhr: createXhr({ status: 500, responseText: "Oops", headers: { "X-OCG-Rate-Limited": "true" } }),
        expected: "",
      },
      { name: "absent marker", xhr: createXhr({ status: 429, responseText: "Wait" }), expected: "" },
      {
        name: "false marker",
        xhr: createXhr({ status: 429, responseText: "Wait", headers: { "X-OCG-Rate-Limited": "false" } }),
        expected: "",
      },
      { name: "no header lookup", xhr: { status: 429, responseText: "Wait" }, expected: "" },
      { name: "empty body", xhr: createRateLimitedXhr(""), expected: "" },
      { name: "blank body", xhr: createRateLimitedXhr("   "), expected: "" },
      {
        name: "missing body",
        xhr: { status: 429, getResponseHeader: () => "true" },
        expected: "",
      },
      { name: "null xhr", xhr: null, expected: "" },
      { name: "undefined xhr", xhr: undefined, expected: "" },
    ];

    // Assert only marked 429s with a body yield a message.
    cases.forEach(({ name, xhr, expected }) => {
      expect(getRateLimitMessage(xhr), name).to.equal(expected);
    });
  });

  it("detects an alert on screen only for the same visible text", () => {
    // The default mock exposes no visibility check.
    expect(isErrorAlertShown(RATE_LIMIT_MESSAGE)).to.equal(false);

    // A hidden alert with the same text is not shown.
    const htmlContainer = document.createElement("div");
    htmlContainer.textContent = RATE_LIMIT_MESSAGE;
    let visible = false;
    globalThis.Swal.isVisible = () => visible;
    globalThis.Swal.getHtmlContainer = () => htmlContainer;
    expect(isErrorAlertShown(RATE_LIMIT_MESSAGE)).to.equal(false);

    // A visible alert matches only its exact text.
    visible = true;
    expect(isErrorAlertShown(RATE_LIMIT_MESSAGE)).to.equal(true);
    expect(isErrorAlertShown("Something went wrong")).to.equal(false);

    // A visible popup without a text container matches nothing.
    globalThis.Swal.getHtmlContainer = () => null;
    expect(isErrorAlertShown(RATE_LIMIT_MESSAGE)).to.equal(false);
  });

  it("does not treat forced-refresh intercepts as successful mutations", () => {
    // Stale-client intercepts are 2xx but the handler never ran.
    expect(
      handleHtmxResponse({
        xhr: {
          status: 204,
          getResponseHeader: (name) => (name === "HX-Refresh" ? "true" : null),
        },
        successMessage: "Updated",
        errorMessage: "Failed",
      }),
    ).to.equal(false);
    expect(
      handleHtmxResponse({
        xhr: {
          status: 204,
          getResponseHeader: (name) => (name === "X-OCG-Refresh" ? "true" : null),
        },
        successMessage: "Updated",
        errorMessage: "Failed",
      }),
    ).to.equal(false);
    expect(
      handleHtmxResponse({
        xhr: {
          status: 204,
          getResponseHeader: (name) => (name === "X-OCG-Stale-Dashboard-Context" ? "true" : null),
        },
        successMessage: "Updated",
        errorMessage: "Failed",
      }),
    ).to.equal(false);

    // No success or error alert: the refresh flows own this path.
    expect(env.current.swal.calls).to.have.length(0);
  });

  it("detects successful responses that need backend flash refreshes", () => {
    // Build response fixtures with and without backend flash refresh triggers.
    const successfulFlashResponse = {
      status: 204,
      getResponseHeader: (name) => (name === "HX-Trigger" ? "refresh-user-dashboard-content" : null),
    };
    const failedFlashResponse = {
      status: 500,
      getResponseHeader: (name) => (name === "HX-Trigger" ? "refresh-user-dashboard-content" : null),
    };

    // Only successful responses without frontend messages need body refreshes.
    expect(shouldRefreshBodyForBackendFlash(successfulFlashResponse, "")).to.equal(true);
    expect(shouldRefreshBodyForBackendFlash(successfulFlashResponse, "Saved")).to.equal(false);
    expect(shouldRefreshBodyForBackendFlash(failedFlashResponse, "")).to.equal(false);
    expect(shouldRefreshBodyForBackendFlash({ status: 204 }, "")).to.equal(false);
  });

  it("refreshes the body for successful backend flash responses", () => {
    // Track body refresh events emitted after the current HTMX response settles.
    let refreshBodyEvents = 0;
    document.body.addEventListener("refresh-body", () => {
      refreshBodyEvents += 1;
    });

    // Handle a successful response that stores a backend flash message.
    expect(
      handleHtmxResponse({
        xhr: {
          status: 204,
          getResponseHeader: (name) => (name === "HX-Trigger" ? "refresh-user-dashboard-content" : null),
        },
        successMessage: "",
        errorMessage: "Failed",
      }),
    ).to.equal(true);

    // The helper waits for HTMX to settle before refreshing the body.
    expect(refreshBodyEvents).to.equal(0);
    document.dispatchEvent(new CustomEvent("htmx:afterSettle", { bubbles: true }));

    // The body refresh will fetch and consume the server-rendered flash message.
    expect(refreshBodyEvents).to.equal(1);
    expect(env.current.swal.calls).to.have.length(0);
  });

  it("keeps backend flash body refreshes working when pagination query params update on the same tab", () => {
    // Track body refresh events while the tab content refresh pushes pagination params via HX-Push-Url.
    let refreshBodyEvents = 0;
    document.body.addEventListener("refresh-body", () => {
      refreshBodyEvents += 1;
    });
    history.replaceState({}, "", "/dashboard/user?tab=submissions");

    expect(
      handleHtmxResponse({
        xhr: {
          status: 204,
          getResponseHeader: (name) => (name === "HX-Trigger" ? "refresh-user-dashboard-content" : null),
        },
        successMessage: "",
        errorMessage: "Failed",
      }),
    ).to.equal(true);

    history.replaceState({}, "", "/dashboard/user?tab=submissions&limit=50&offset=0");
    document.dispatchEvent(new CustomEvent("htmx:afterSettle", { bubbles: true }));

    // Staying on the same tab still dispatches the flash body refresh.
    expect(refreshBodyEvents).to.equal(1);
  });

  it("skips backend flash body refreshes when the page URL changed to another tab before settle", () => {
    // Track body refresh events while switching to another tab before htmx:afterSettle fires.
    let refreshBodyEvents = 0;
    document.body.addEventListener("refresh-body", () => {
      refreshBodyEvents += 1;
    });
    history.replaceState({}, "", "/dashboard/user?tab=submissions");

    expect(
      handleHtmxResponse({
        xhr: {
          status: 204,
          getResponseHeader: (name) => (name === "HX-Trigger" ? "refresh-user-dashboard-content" : null),
        },
        successMessage: "",
        errorMessage: "Failed",
      }),
    ).to.equal(true);

    history.replaceState({}, "", "/dashboard/user?tab=events");
    document.dispatchEvent(new CustomEvent("htmx:afterSettle", { bubbles: true }));

    // Navigating away before settle suppresses the stale body refresh.
    expect(refreshBodyEvents).to.equal(0);
  });

  it("does not attach a settle listener when a backend flash response arrives after navigating away", () => {
    // Record the request start URL on Submissions, then navigate to Profile before it answers.
    let refreshBodyEvents = 0;
    document.body.addEventListener("refresh-body", () => {
      refreshBodyEvents += 1;
    });
    const xhr = {
      status: 204,
      getResponseHeader: (name) => (name === "HX-Trigger" ? "refresh-user-dashboard-content" : null),
    };
    const button = document.createElement("button");
    document.body.append(button);
    history.replaceState({}, "", "/dashboard/user?tab=submissions");
    handleRefreshBodyBeforeSend({
      detail: {
        elt: button,
        requestConfig: { elt: button, path: "/dashboard/user/submissions/1", verb: "delete" },
        xhr,
      },
    });

    // Navigate to Account before the response arrives, then complete an unrelated swap on Account.
    history.replaceState({}, "", "/dashboard/user?tab=account");
    expect(
      handleHtmxResponse({
        xhr,
        successMessage: "",
        errorMessage: "Failed",
      }),
    ).to.equal(true);
    document.dispatchEvent(new CustomEvent("htmx:afterSettle", { bubbles: true }));

    // No stale body refresh runs on the destination tab.
    expect(refreshBodyEvents).to.equal(0);
    resetRefreshBodyState();
  });

  it("keeps explicit frontend success messages immediate during content refreshes", () => {
    // Track body refresh events to verify explicit frontend messages do not need one.
    let refreshBodyEvents = 0;
    document.body.addEventListener("refresh-body", () => {
      refreshBodyEvents += 1;
    });

    // Handle an explicit success message with a dashboard-content refresh trigger.
    expect(
      handleHtmxResponse({
        xhr: {
          status: 204,
          getResponseHeader: (name) => (name === "HX-Trigger" ? "refresh-community-dashboard-table" : null),
        },
        successMessage: "You have successfully added the region.",
        errorMessage: "Failed",
      }),
    ).to.equal(true);
    document.dispatchEvent(new CustomEvent("htmx:afterSettle", { bubbles: true }));

    // The old frontend-toast behavior is preserved for explicit messages.
    expect(refreshBodyEvents).to.equal(0);
    expect(env.current.swal.calls).to.have.length(1);
    expect(env.current.swal.calls[0]).to.include({
      text: "You have successfully added the region.",
      icon: "success",
    });
  });

  it("binds standard htmx response alerts", () => {
    // Build the element that receives an HTMX after-request event.
    const button = document.createElement("button");
    bindHtmxResponseAlert(button, {
      successMessage: "Saved",
      errorMessage: "Save failed",
    });

    // Dispatch a successful HTMX response.
    button.dispatchEvent(
      new CustomEvent("htmx:afterRequest", {
        detail: {
          xhr: { status: 204 },
        },
      }),
    );

    // Assert the bound handler delegates to the shared response handling.
    expect(env.current.swal.calls).to.have.length(1);
    expect(env.current.swal.calls[0]).to.include({
      text: "Saved",
      icon: "success",
    });
    expect(() =>
      bindHtmxResponseAlert(null, {
        successMessage: "",
        errorMessage: "Missing",
      }),
    ).not.to.throw();
  });

  it("resolves confirm actions from the swal result", async () => {
    // Mock a declined SweetAlert confirmation.
    env.current.swal.setNextResult({ isConfirmed: false });

    // Capture the declined confirmation result.
    const declined = await confirmAction({
      message: "Delete entry?",
      confirmText: "Yes",
    });

    // Mock an accepted SweetAlert confirmation.
    env.current.swal.setNextResult({ isConfirmed: true });

    // Capture the accepted HTML confirmation result.
    const confirmed = await confirmAction({
      message: "<strong>Delete entry?</strong>",
      confirmText: "Delete",
      cancelText: "Cancel",
      withHtml: true,
    });

    // Assert both confirmation results and their SweetAlert options.
    expect(declined).to.equal(false);
    expect(confirmed).to.equal(true);
    expect(env.current.swal.calls[0]).to.include({
      text: "Delete entry?",
      icon: "warning",
      confirmButtonText: "Yes",
      cancelButtonText: "No",
    });
    expect(env.current.swal.calls[1].html).to.equal("<strong>Delete entry?</strong>");
    expect(env.current.swal.calls[1].confirmButtonText).to.equal("Delete");
    expect(env.current.swal.calls[1].cancelButtonText).to.equal("Cancel");
  });

  it("uses shared stylesheet classes for alert layout", () => {
    // Collect the shared options.
    const options = getCommonAlertOptions();

    // Assert all alert buttons use the shared stylesheet classes.
    expect(options.customClass.popup).to.equal("ocg-swal-popup");
    expect(options.customClass.actions).to.equal("ocg-swal-actions");
    expect(options.customClass.confirmButton).to.equal("btn-primary ocg-swal-button");
    expect(options.customClass.denyButton).to.equal("btn-primary-outline ocg-swal-button");
    expect(options.customClass.cancelButton).to.equal("btn-primary-outline ocg-swal-button");
  });

  it("pins the light vendor theme and the foreground icon color", () => {
    // Collect the shared options off phones.
    const options = getCommonAlertOptions();

    // Assert the vendor palette stays light and the icon takes the foreground role.
    expect(options.position).to.equal("top-end");
    expect(options.theme).to.equal("light");
    expect(options.iconColor).to.equal("var(--color-primary-fg)");
  });

  describe("on a color theme change", () => {
    let popup;
    let swal;

    beforeEach(() => {
      // Render a success popup whose masks carry the light background SweetAlert2 copied.
      swal = globalThis.Swal;
      popup = document.createElement("div");
      popup.className = "swal2-popup ocg-swal-popup";
      popup.style.backgroundColor = "rgb(32, 29, 27)";
      popup.innerHTML = `
        <div class="swal2-icon swal2-success">
          <div class="swal2-success-circular-line-left" style="background-color: rgb(255, 255, 255)"></div>
          <div class="swal2-success-ring"></div>
          <div class="swal2-success-fix" style="background-color: rgb(255, 255, 255)"></div>
          <div class="swal2-success-circular-line-right" style="background-color: rgb(255, 255, 255)"></div>
        </div>
      `;
      document.body.append(popup);
    });

    afterEach(() => {
      popup.remove();
      globalThis.Swal = swal;
    });

    /** Reads the inline background of every success icon mask. */
    const getMaskBackgrounds = () =>
      [...popup.querySelectorAll("[class^=swal2-success-circular-line], .swal2-success-fix")].map(
        (mask) => mask.style.backgroundColor,
      );

    it("re-copies the popup background onto the success icon masks of a visible alert", () => {
      // Show the popup and switch the color theme.
      globalThis.Swal = { getPopup: () => popup, isVisible: () => true };
      document.dispatchEvent(
        new CustomEvent(THEME_CHANGE_EVENT, {
          detail: { preference: "dark", previousTheme: "light", theme: "dark" },
        }),
      );

      // Assert every mask takes the new popup background and the ring keeps its own color.
      expect(getMaskBackgrounds()).to.deep.equal(["rgb(32, 29, 27)", "rgb(32, 29, 27)", "rgb(32, 29, 27)"]);
      expect(popup.querySelector(".swal2-success-ring").style.backgroundColor).to.equal("");
    });

    it("leaves the masks alone without a visible alert", () => {
      // Switch the color theme while the popup is hidden.
      globalThis.Swal = { getPopup: () => popup, isVisible: () => false };
      document.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT));

      // Switch it again with a SweetAlert2 global that exposes no visibility check.
      globalThis.Swal = { fire: async () => ({}) };
      document.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT));

      // Assert the masks keep the background SweetAlert2 copied.
      expect(getMaskBackgrounds()).to.deep.equal([
        "rgb(255, 255, 255)",
        "rgb(255, 255, 255)",
        "rgb(255, 255, 255)",
      ]);
    });
  });

  it("uses shared alert layout for recurring series confirmations", async () => {
    // Mock the recurring-series choice in SweetAlert.
    env.current.swal.setNextResult({ isConfirmed: false, isDenied: true });

    // Capture the recurring-series confirmation result.
    const result = await confirmSeriesAction({
      message: "Publish this series?",
      confirmText: "Only this event",
      denyText: "All in series",
    });

    // Assert the recurring choice keeps the shared alert layout.
    expect(result).to.equal("series");
    expect(env.current.swal.calls[0].customClass.popup).to.equal("ocg-swal-popup");
    expect(env.current.swal.calls[0].customClass.actions).to.equal("ocg-swal-actions");
  });

  it("triggers htmx confirmed events after confirmation", async () => {
    // Mock an accepted confirmation before showing the alert.
    env.current.swal.setNextResult({ isConfirmed: true });

    // Wait for queued UI work.
    showConfirmAlert("Proceed?", "save-button", "Yes");
    await waitForMicrotask();

    // Accepted confirmation triggers the HTMX confirmed event.
    expect(env.current.htmx.triggerCalls).to.deep.equal([["#save-button", "confirmed"]]);

    // Reset HTMX calls and mock a declined confirmation.
    env.current.htmx.triggerCalls.length = 0;
    env.current.swal.setNextResult({ isConfirmed: false });

    // Wait for queued UI work.
    showConfirmAlert("Proceed?", "save-button", "Yes");
    await waitForMicrotask();

    // Declined confirmation does not trigger HTMX.
    expect(env.current.htmx.triggerCalls).to.deep.equal([]);
  });

  describe("with dialogs", () => {
    let dialogs;
    let media;

    beforeEach(() => {
      dialogs = [];
      media = stubMatchMedia({ [PHONE_MEDIA_QUERY]: false });
    });

    afterEach(() => {
      dialogs.forEach((dialog) => {
        dialog.close();
        dialog.remove();
      });
      media?.restore();
    });

    /** Appends a dialog to the page and tracks it for cleanup. */
    const appendDialog = () => {
      const dialog = document.createElement("dialog");
      document.body.append(dialog);
      dialogs.push(dialog);
      return dialog;
    };

    it("renders alerts inside the topmost open modal dialog", () => {
      // Open two modal dialogs, the second one on top of the first.
      appendDialog().showModal();
      const topDialog = appendDialog();
      topDialog.showModal();

      showErrorAlert("Failed");

      // Assert the alert targets the topmost dialog, the only part of the page that is not inert.
      expect(env.current.swal.calls).to.have.length(1);
      expect(env.current.swal.calls[0].target).to.equal(topDialog);
      expect(env.current.swal.calls[0].topLayer).to.equal(true);
    });

    it("renders alerts on the page when no modal dialog is open", () => {
      // Open a non-modal dialog, which leaves the rest of the page interactive.
      appendDialog().show();

      showErrorAlert("Failed");

      // Assert SweetAlert keeps its default container on the page.
      expect(env.current.swal.calls).to.have.length(1);
      expect("target" in env.current.swal.calls[0]).to.equal(false);
    });
  });

  describe("on phones", () => {
    let media;

    beforeEach(() => {
      media = stubMatchMedia({ [PHONE_MEDIA_QUERY]: true });
    });

    afterEach(() => {
      media?.restore();
    });

    it("moves alerts to the bottom and keeps their timers", () => {
      // Show the alerts that take the shared position.
      showSuccessAlert("Saved");
      showInfoAlert("Heads up");

      // Assert only the position differs from desktop.
      expect(getCommonAlertOptions()).to.include({
        iconColor: "var(--color-primary-fg)",
        position: "bottom",
        theme: "light",
      });
      expect(env.current.swal.calls[0]).to.include({ position: "bottom", timer: 5000 });
      expect(env.current.swal.calls[1]).to.include({ position: "bottom", timer: 10000 });
    });

    it("keeps confirmation dialogs centered", async () => {
      await confirmAction({ message: "Leave?", confirmText: "Yes" });

      expect(env.current.swal.calls[0]).to.include({ position: "center", backdrop: true });
    });

    it("shows the sign-in prompt with a Log in button and no timer", async () => {
      // Dismiss the prompt, because confirming navigates the test page.
      env.current.swal.setNextResult({ isConfirmed: false, isDismissed: true, dismiss: "cancel" });
      await showSigninPrompt("join this group", "/test/group/alpha");

      // Assert the button replaces the inline link and nothing closes the prompt by itself.
      expect(env.current.swal.calls).to.have.length(1);
      expect(env.current.swal.calls[0]).to.include({
        text: "You need to be logged in to join this group.",
        icon: "info",
        position: "bottom",
        showCancelButton: true,
        confirmButtonText: "Log in",
        cancelButtonText: "Dismiss",
      });
      expect("timer" in env.current.swal.calls[0]).to.equal(false);
      expect("html" in env.current.swal.calls[0]).to.equal(false);
    });
  });

  it("keeps the desktop position and the inline login link off phones", async () => {
    // Show the prompt under the test browser's false phone query.
    await showSigninPrompt("attend this event", "/test/group/alpha/event/one?ref=home");

    // Assert today's alert: top-end, timed, and a link back to the same page.
    expect(getCommonAlertOptions().position).to.equal("top-end");
    expect(env.current.swal.calls).to.have.length(1);
    expect(env.current.swal.calls[0]).to.include({
      icon: "info",
      position: "top-end",
      timer: 10000,
    });
    expect(env.current.swal.calls[0].html).to.equal(
      "You need to be <a href='/log-in?next_url=%2Ftest%2Fgroup%2Falpha%2Fevent%2Fone%3Fref%3Dhome' class='underline font-medium' hx-boost='true'>logged in</a> to attend this event.",
    );
    expect("confirmButtonText" in env.current.swal.calls[0]).to.equal(false);
  });
});

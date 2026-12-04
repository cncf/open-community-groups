import { showInfoAlert } from "/static/js/common/alerts.js";
import { localizeCurrencyElements } from "/static/js/common/currency.js";
import {
  consumePendingDashboardContextRefreshAlert,
  DASHBOARD_CONTEXT_REFRESH_MESSAGE,
  initializeDashboardContextState,
} from "/static/js/common/dashboard-context.js";
import {
  consumePendingDeploymentRefreshAlert,
  DEPLOYMENT_REFRESH_MESSAGE,
  initializeDeploymentReloadState,
} from "/static/js/common/deployment-version.js";
import { initializeOnReadyAndHtmxLoad } from "/static/js/common/dom.js";
import {
  registerHtmxNoEmptyValuesExtensions,
  registerHtmxResponseHandlers,
} from "/static/js/common/htmx-extensions.js";
import { registerEnterActivationHandler } from "/static/js/common/keyboard.js";
import { initializeBadgeArtwork } from "/static/js/common/media/badge-artwork.js";
import { initializeNavigationState } from "/static/js/common/navigation-state.js";
import { initializePageLoading } from "/static/js/common/page-loading.js";
import { initializeScriptErrorHandling } from "/static/js/common/script-errors.js";
import "/static/js/common/cohosts-line.js";
import "/static/js/common/media/broken-images.js";
import "/static/js/common/profile-completion-alert.js";
import "/static/js/common/themed-new-tab.js";

// Alert the user when a page or tab script fails to load.
initializeScriptErrorHandling(document);
// Install request filtering before HTMX builds GET query strings.
registerHtmxNoEmptyValuesExtensions(window.htmx);
// Wire document-level handlers for alerts, 404 swaps, and deployment checks.
registerHtmxResponseHandlers(document);
// Activate keyboard-focusable rows on Enter without HTMX eval trigger filters.
registerEnterActivationHandler(document);
// Reveal badge artwork images once loaded across initial renders and HTMX swaps.
initializeOnReadyAndHtmxLoad(initializeBadgeArtwork);
// Localize currency values on initial render and after HTMX swaps.
initializeOnReadyAndHtmxLoad(localizeCurrencyElements);
// Clear transient dashboard state across HTMX and browser navigation.
initializeNavigationState();
// Show the page loading bar while a link or form replaces the document.
initializePageLoading();
// Release pending reload guards when a page comes back from the back/forward cache.
initializeDashboardContextState();
initializeDeploymentReloadState();

// Show the one-shot notice queued before a deployment-triggered reload.
if (consumePendingDeploymentRefreshAlert()) {
  showInfoAlert(DEPLOYMENT_REFRESH_MESSAGE);
}
// Show the one-shot notice queued before a dashboard context reload.
if (consumePendingDashboardContextRefreshAlert()) {
  showInfoAlert(DASHBOARD_CONTEXT_REFRESH_MESSAGE);
}

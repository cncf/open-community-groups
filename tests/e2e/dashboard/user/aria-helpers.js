import { openDashboardView } from "../aria-helpers.js";

export {
  expectTabsLoadInDesktopVersion,
  getDashboardMenu,
  getMobileNotice,
  MOBILE_NOTICE,
} from "../aria-helpers.js";

// Every user dashboard tab, with a locator in the dashboard content that only that tab renders: a
// tab-specific form, region or table, or the description under the tab title.
export const USER_TABS = [
  { ready: (content) => content.locator("#user-details-form"), tab: "account" },
  { ready: (content) => content.getByRole("region", { exact: true, name: "Badges" }), tab: "badges" },
  { ready: (content) => content.getByRole("region", { name: "Check-In" }), tab: "check-in" },
  {
    ready: (content) =>
      content.getByText("Upcoming participation, active checkouts, and event offers.", { exact: true }),
    tab: "events",
  },
  { ready: (content) => content.getByText("Groups you belong to.", { exact: true }), tab: "groups" },
  { ready: (content) => content.getByRole("table", { name: "Inbox conversations" }), tab: "inbox" },
  {
    ready: (content) =>
      content.getByText("Confirm, resume, or decline event invitations and ticket offers.", { exact: true }),
    tab: "invitations",
  },
  { ready: (content) => content.getByRole("table", { name: "Audit logs table" }), tab: "logs" },
  { ready: (content) => content.locator("#notification-preferences-form"), tab: "notifications" },
  {
    ready: (content) => content.getByText(/^Invoices and credit notes for your paid tickets/),
    tab: "purchases",
  },
  {
    ready: (content) =>
      content.getByText("Create reusable session proposals to submit to events.", { exact: true }),
    tab: "session-proposals",
  },
  {
    ready: (content) =>
      content.getByText("Track and manage your call for speakers submissions.", { exact: true }),
    tab: "submissions",
  },
  { ready: (content) => content.getByText(/^Feedback surveys about events you attended\./), tab: "surveys" },
];

/**
 * Opens a user dashboard view, checks its layout with the header, the menu, the main content area
 * and the given regions as key regions, and returns the dashboard content.
 * @param {import("@playwright/test").Page} page - Page of the user who sees the view.
 * @param {string} query - Query string after `/dashboard/user?`, such as `tab=events`.
 * @param {{ menu?: boolean, regions?: import("@playwright/test").Locator[] }} [options] - Extra key
 *   regions; `menu: false` leaves out the menu, which is a closed drawer in the mobile layout.
 * @returns {Promise<import("@playwright/test").Locator>}
 */
export const openUserDashboardView = (page, query, options) =>
  openDashboardView(page, `/dashboard/user?${query}`, options);

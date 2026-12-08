import { expect, test } from "../../fixtures.js";
import { TEST_REGISTRATION_WINDOW_EVENTS } from "../../seed.js";
import { expectTableColumns, expectTableHeaders, navigateToPath } from "../../utils.js";
import { openInvitationRequestsTab } from "../group/events/attendees-helpers.js";
import { openCfsEventSubmissionsTab, openDashboardWaitlist } from "../group/events/helpers.js";

const GROUP_EVENTS_HEADERS = ["Name", "Location", "Date", "Type", "Status", "Attendees", "Actions"];

const GROUP_EVENTS_BREAKPOINTS = [
  {
    width: 1024,
    visible: ["Name", "Status", "Actions"],
    hidden: ["Location", "Date", "Type", "Attendees"],
  },
  {
    width: 1280,
    visible: ["Name", "Date", "Type", "Status", "Actions"],
    hidden: ["Location", "Attendees"],
  },
  { width: 1536, visible: GROUP_EVENTS_HEADERS, hidden: [] },
];

// Height of every viewport the tables are checked at; only the width decides the columns.
const VIEWPORT_HEIGHT = 900;

// One entry per dashboard table; each becomes an independently reported test. Tables of views that
// responsive-fit.spec.js already opens check their columns there (`columns` of its fit cases). The
// upcoming events table stays here although the fit spec opens it too: it shares its headers and
// breakpoints with the past events table, which has no fit case.
const TABLE_CASES = [
  {
    name: "community event categories",
    fixture: "adminCommunityPage",
    open: async (page) => {
      await navigateToPath(page, "/dashboard/community?tab=event-categories");

      return page.locator("#dashboard-content").getByRole("table");
    },
    headers: ["Name", "Events", "Actions"],
    breakpoints: [
      { width: 1024, visible: ["Name", "Actions"], hidden: ["Events"] },
      { width: 1280, visible: ["Name", "Events", "Actions"], hidden: [] },
    ],
  },
  {
    name: "community group categories",
    fixture: "adminCommunityPage",
    open: async (page) => {
      await navigateToPath(page, "/dashboard/community?tab=group-categories");

      return page.locator("#dashboard-content").getByRole("table");
    },
    headers: ["Name", "Groups", "Actions"],
    breakpoints: [
      { width: 1024, visible: ["Name", "Actions"], hidden: ["Groups"] },
      { width: 1280, visible: ["Name", "Groups", "Actions"], hidden: [] },
    ],
  },
  {
    name: "community regions",
    fixture: "adminCommunityPage",
    open: async (page) => {
      await navigateToPath(page, "/dashboard/community?tab=regions");

      return page.locator("#dashboard-content").getByRole("table");
    },
    headers: ["Name", "Groups", "Actions"],
    breakpoints: [
      { width: 1024, visible: ["Name", "Actions"], hidden: ["Groups"] },
      { width: 1280, visible: ["Name", "Groups", "Actions"], hidden: [] },
    ],
  },
  {
    name: "group badge definitions",
    fixture: "organizerGroupPage",
    open: async (page) => {
      await navigateToPath(page, "/dashboard/group?tab=badges");

      return page.getByRole("table", { name: "Badges list" });
    },
    headers: ["Badge", "Description", "Actions"],
    breakpoints: [
      { width: 1024, visible: ["Badge", "Actions"], hidden: ["Description"] },
      { width: 1280, visible: ["Badge", "Description", "Actions"], hidden: [] },
    ],
  },
  {
    name: "group event invitation requests",
    fixture: "organizerGroupPage",
    open: async (page) => {
      const requestsContent = await openInvitationRequestsTab(
        page,
        TEST_REGISTRATION_WINDOW_EVENTS.approvalFuture.name,
        TEST_REGISTRATION_WINDOW_EVENTS.approvalFuture.id,
      );

      return requestsContent.getByRole("table", {
        name: "Invitation requests",
      });
    },
    headers: ["Requester", "Position", "Status", "Offer", "Ticket type", "Requested", "Reviewed", "Actions"],
    breakpoints: [
      {
        width: 1024,
        visible: ["Requester", "Status", "Actions"],
        hidden: ["Position", "Offer", "Ticket type", "Requested", "Reviewed"],
      },
      {
        width: 1280,
        visible: ["Requester", "Status", "Ticket type", "Actions"],
        hidden: ["Position", "Offer", "Requested", "Reviewed"],
      },
      {
        width: 1536,
        visible: ["Requester", "Status", "Offer", "Ticket type", "Reviewed", "Actions"],
        hidden: ["Position", "Requested"],
      },
      {
        width: 1920,
        visible: [
          "Requester",
          "Position",
          "Status",
          "Offer",
          "Ticket type",
          "Requested",
          "Reviewed",
          "Actions",
        ],
        hidden: [],
      },
    ],
  },
  {
    name: "group event submissions",
    fixture: "eventsManagerGroupPage",
    open: async (page) => {
      const submissionsContent = await openCfsEventSubmissionsTab(page);

      return submissionsContent.getByRole("table");
    },
    headers: ["Speaker", "Proposal", "Status", "Ratings", "Submitted", "Actions"],
    breakpoints: [
      {
        width: 1024,
        visible: ["Speaker / Proposal", "Status", "Actions"],
        hidden: ["Proposal", "Ratings", "Submitted"],
      },
      {
        width: 1280,
        visible: ["Speaker / Proposal", "Status", "Ratings", "Actions"],
        hidden: ["Proposal", "Submitted"],
      },
      {
        width: 1536,
        visible: ["Speaker", "Proposal", "Status", "Ratings", "Submitted", "Actions"],
        hidden: [],
      },
    ],
  },
  {
    name: "group event waitlist",
    fixture: "organizerGroupPage",
    open: async (page) => {
      const waitlistContent = await openDashboardWaitlist(page);

      return waitlistContent.getByRole("table", { name: "Waitlist entries" });
    },
    headers: ["Entry", "Position", "Queue", "Enrollment", "Created", "Actions"],
    breakpoints: [
      {
        width: 1024,
        visible: ["Entry", "Queue", "Actions"],
        hidden: ["Position", "Enrollment", "Created"],
      },
      {
        width: 1280,
        visible: ["Entry", "Queue", "Enrollment", "Actions"],
        hidden: ["Position", "Created"],
      },
      {
        width: 1536,
        visible: ["Entry", "Position", "Queue", "Enrollment", "Actions"],
        hidden: ["Created"],
      },
      {
        width: 1920,
        visible: ["Entry", "Position", "Queue", "Enrollment", "Created", "Actions"],
        hidden: [],
      },
    ],
  },
  {
    name: "group events past",
    fixture: "organizerGroupPage",
    open: async (page) => openGroupEventsTable(page, "Past events list", "#past-content"),
    headers: GROUP_EVENTS_HEADERS,
    breakpoints: GROUP_EVENTS_BREAKPOINTS,
  },
  {
    name: "group events upcoming",
    fixture: "organizerGroupPage",
    open: async (page) => openGroupEventsTable(page, "Upcoming events list", "#upcoming-content"),
    headers: GROUP_EVENTS_HEADERS,
    breakpoints: GROUP_EVENTS_BREAKPOINTS,
  },
];

test.describe("dashboard tables", () => {
  for (const tableCase of TABLE_CASES) {
    test(`${tableCase.name} table exposes every column at its responsive breakpoint`, async ({ pageAs }) => {
      // Open the table as the case's role.
      const page = await pageAs(tableCase.fixture);
      const table = await tableCase.open(page);

      // Verify the headers, then the visible and hidden columns at each breakpoint.
      await expectTableHeaders(table, tableCase.headers);
      for (const { width, visible, hidden } of tableCase.breakpoints) {
        await page.setViewportSize({ height: VIEWPORT_HEIGHT, width });
        await expectTableColumns(table, { hidden, visible });
      }
    });
  }
});

/** Opens a group events table and returns it after optional past-tab selection. */
const openGroupEventsTable = async (page, tableName, contentSelector) => {
  await navigateToPath(page, "/dashboard/group?tab=events");

  if (contentSelector === "#past-content") {
    await page.locator("#past-tab").click();
  }

  const content = page.locator(contentSelector);
  await expect(content).toBeVisible();

  return page.getByRole("table", { name: tableName });
};

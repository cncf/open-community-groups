export const ATTENDEE_NOTIFICATION_SUBJECT = "E2E attendee notification";
export const ATTENDEE_NOTIFICATION_BODY = "Reminder for all event attendees from the e2e suite.";

/** Group dashboard path whose `tab` query selects the view. */
export const GROUP_DASHBOARD_PATH = "/dashboard/group";

/**
 * Returns the response matcher of a group dashboard tab request.
 * @param {string} tab - Value of the `tab` query parameter.
 * @returns {{ method: string, params: { tab: string }, pathname: string, status: number }}
 */
export const groupTabResponse = (tab) => ({
  method: "GET",
  params: { tab },
  pathname: GROUP_DASHBOARD_PATH,
  status: 200,
});

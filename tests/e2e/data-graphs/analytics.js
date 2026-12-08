import { queryE2eDatabase, queryE2eDatabaseRows, sqlString, sqlTextArray, sqlUuid } from "../database.js";

/**
 * Deletes the UTM page-view counters of an owned event. Run it before the event is removed:
 * deleting the event only nulls the counters' event reference.
 * @param {string} eventId - Event whose counters `setupEventUtmViews` stored.
 * @returns {void}
 */
export const cleanupEventUtmViews = (eventId) => {
  queryE2eDatabase(`delete from event_views_utm where event_id = ${sqlUuid(eventId)};`);
};

/**
 * Deletes the page-view counters the activity tracker stored for an owned event, plain and UTM.
 * Run it before the event is removed: deleting the event only nulls the counters' event
 * reference.
 * @param {string} eventId - Owned event that was viewed through the browser.
 * @returns {void}
 */
export const cleanupEventViews = (eventId) => {
  queryE2eDatabase(`
    delete from event_views where event_id = ${sqlUuid(eventId)};
    delete from event_views_utm where event_id = ${sqlUuid(eventId)};
  `);
};

/**
 * Reads the page-view counters stored for an event, summed over the days they span: the tracker
 * keeps views in memory and writes them every five minutes and when the server stops.
 * @param {string} eventId - Event identifier.
 * @returns {{
 *   total: number,
 *   utm: Array<{ campaign: string, medium: string, source: string, total: number }>
 * }} Views of the event, and its attributed views by UTM values, ordered by them.
 */
export const readEventViews = (eventId) => ({
  total: Number(
    queryE2eDatabaseRows(`
      select coalesce(sum(total), 0) from event_views where event_id = ${sqlUuid(eventId)}
    `)[0][0],
  ),
  utm: queryE2eDatabaseRows(`
    select utm_campaign, utm_medium, utm_source, sum(total)
    from event_views_utm
    where event_id = ${sqlUuid(eventId)}
    group by utm_campaign, utm_medium, utm_source
    order by utm_campaign, utm_medium, utm_source
  `).map(([campaign, medium, source, total]) => ({ campaign, medium, source, total: Number(total) })),
});

/**
 * Sets the UTM values an owned group accepts for the page views of its events, on top of the
 * default mediums. Views carrying any other value are counted without attribution.
 * @param {{ campaigns?: string[], groupId: string, mediums?: string[], sources?: string[] }}
 *   options - Owned group and its accepted values (1 to 50 lowercase letters, digits, dots,
 *   hyphens and underscores each); the lists left out accept nothing.
 * @returns {void}
 */
export const setGroupUtmAllowlist = ({ campaigns = [], groupId, mediums = [], sources = [] }) => {
  queryE2eDatabase(`
    update "group"
    set utm_campaigns = ${sqlTextArray(campaigns)},
        utm_mediums = ${sqlTextArray(mediums)},
        utm_sources = ${sqlTextArray(sources)}
    where group_id = ${sqlUuid(groupId)};
  `);
};

/**
 * Stores UTM page-view counters of an owned event, three days ago, as the activity tracker
 * does. Values hold 1 to 50 lowercase letters, digits, dots, hyphens and underscores. Release
 * them with `cleanupEventUtmViews` before the event.
 * @param {{
 *   eventId: string,
 *   rows: Array<{ campaign: string, medium: string, source: string, total: number }>
 * }} input - Owned event and its counters; each combination appears once.
 * @returns {void}
 */
export const setupEventUtmViews = ({ eventId, rows }) => {
  if (rows.length === 0) {
    return;
  }

  queryE2eDatabase(`
    insert into event_views_utm (event_id, day, total, utm_campaign, utm_medium, utm_source)
    values ${rows
      .map(
        ({ campaign, medium, source, total }) => `(
          ${sqlUuid(eventId)},
          current_date - 3,
          ${Number(total)},
          ${sqlString(campaign)},
          ${sqlString(medium)},
          ${sqlString(source)}
        )`,
      )
      .join(", ")};
  `);
};

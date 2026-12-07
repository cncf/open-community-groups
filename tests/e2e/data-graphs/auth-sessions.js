import { queryE2eDatabase, sqlString } from "../database.js";

/**
 * Deletes a server-side login session, so the browser cookie that carries its id goes stale and
 * the next request is treated as an expired session.
 * @param {{ authSessionId: string }} options - Session id, the value of the session cookie.
 */
export const deleteAuthSession = ({ authSessionId }) => {
  queryE2eDatabase(`delete from auth_session where auth_session_id = ${sqlString(authSessionId)};`);
};

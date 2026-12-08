import { queryE2eDatabase, queryScalar, sqlString, sqlUuid, sqlUuidArray } from "../database.js";

/**
 * Deletes owned session proposals and their CFS graph: session speakers, linked sessions,
 * submissions, then proposals. Submission label and rating rows cascade.
 * @param {{ proposalIds: string[] }} input - Exact proposal identifiers owned by the scenario.
 * @returns {void}
 */
export const cleanupSessionProposals = ({ proposalIds }) => {
  const ids = proposalIds.filter(Boolean);
  if (ids.length === 0) {
    return;
  }

  const proposalIdArray = sqlUuidArray(ids);
  const submissionIds = `
    select cfs_submission_id
    from cfs_submission
    where session_proposal_id = any(${proposalIdArray})
  `;

  queryE2eDatabase(`
    delete from session_speaker
    where session_id in (select session_id from session where cfs_submission_id in (${submissionIds}));
    delete from session where cfs_submission_id in (${submissionIds});
    delete from cfs_submission where session_proposal_id = any(${proposalIdArray});
    delete from session_proposal where session_proposal_id = any(${proposalIdArray});
  `);
};

/**
 * Returns the session proposal identifier for an owner and exact title.
 * @param {string} userId - Proposal owner.
 * @param {string} title - Exact proposal title.
 * @returns {string} Proposal identifier, or an empty string when absent.
 */
export const readSessionProposalId = (userId, title) =>
  queryScalar(`
    select session_proposal_id
    from session_proposal
    where user_id = ${sqlUuid(userId)}
    and title = ${sqlString(title)}
  `);

/**
 * Returns a CFS submission to not reviewed after an organizer approved it: deletes the agenda
 * session created from it and clears its review message and reviewer.
 * @param {{ eventId: string, submissionId: string }} input - Event and submission identifiers.
 * @returns {void}
 */
export const resetCfsSubmissionReview = ({ eventId, submissionId }) => {
  queryE2eDatabase(`
    delete from session
    where event_id = ${sqlUuid(eventId)}
    and cfs_submission_id = ${sqlUuid(submissionId)};

    update cfs_submission
    set
      action_required_message = null,
      reviewed_by = null,
      status_id = 'not-reviewed'
    where cfs_submission_id = ${sqlUuid(submissionId)};
  `);
};

/**
 * Creates a not-reviewed CFS submission, as the public CFS submit does without labels.
 * Cleaned up with its proposal by `cleanupSessionProposals`.
 * @param {{ eventId: string, proposalId: string }} input - Event with an open CFS and proposal.
 * @returns {string} Submission identifier.
 */
export const setupCfsSubmission = ({ eventId, proposalId }) =>
  queryScalar(`
    insert into cfs_submission (event_id, session_proposal_id, status_id)
    values (${sqlUuid(eventId)}, ${sqlUuid(proposalId)}, 'not-reviewed')
    returning cfs_submission_id
  `);

/**
 * Creates a ready-for-submission session proposal, matching the dashboard form defaults.
 * With `coSpeakerUserId`, the proposal invites that user and waits for their response,
 * as after the dashboard co-speaker invitation.
 * @param {{
 *   coSpeakerUserId?: string,
 *   description?: string,
 *   durationMinutes?: number,
 *   levelId?: string,
 *   title: string,
 *   userId: string,
 * }} input - Proposal fields.
 * @returns {{ proposalId: string, title: string, userId: string }}
 */
export const setupSessionProposal = ({
  coSpeakerUserId = "",
  description = "A reusable proposal created from the e2e suite.",
  durationMinutes = 45,
  levelId = "intermediate",
  title,
  userId,
}) => {
  const statusId = coSpeakerUserId ? "pending-co-speaker-response" : "ready-for-submission";
  const proposalId = queryScalar(`
    insert into session_proposal (
      co_speaker_user_id,
      description,
      duration,
      session_proposal_level_id,
      session_proposal_status_id,
      title,
      user_id
    ) values (
      ${coSpeakerUserId ? sqlUuid(coSpeakerUserId) : "null"},
      ${sqlString(description)},
      make_interval(mins => ${Number(durationMinutes)}),
      ${sqlString(levelId)},
      ${sqlString(statusId)},
      ${sqlString(title)},
      ${sqlUuid(userId)}
    )
    returning session_proposal_id
  `);

  return { proposalId, title, userId };
};

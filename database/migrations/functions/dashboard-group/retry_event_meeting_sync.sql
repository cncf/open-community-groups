-- Requeues a failed event or session meeting sync for another bounded attempt cycle.
create or replace function retry_event_meeting_sync(
    p_group_id uuid,
    p_event_id uuid,
    p_session_id uuid default null
)
returns void as $$
declare
    v_event event;
    v_session session;
begin
    -- Lock the group's active, non-canceled event before checking sync state
    v_event := lock_manageable_event(p_group_id, p_event_id, false);

    -- Reject unpublished events because automatic meetings sync only while published
    if not v_event.published then
        raise exception 'event must be published to retry meeting sync' using errcode = 'OCG01';
    end if;

    -- Retry the event-level automatic meeting when no session is specified
    if p_session_id is null then
        -- Require automatic meeting creation to be requested on the event
        if v_event.meeting_requested is distinct from true then
            raise exception 'automatic meeting is not requested for this event' using errcode = 'OCG01';
        end if;

        -- Reject retries once the event has started or has no start time
        if v_event.starts_at is null or v_event.starts_at <= current_timestamp then
            raise exception 'meeting sync cannot be retried after the event has started' using errcode = 'OCG01';
        end if;

        -- Reject retries while a sync attempt is already pending or in flight
        if v_event.meeting_sync_claimed_at is not null or v_event.meeting_in_sync = false then
            raise exception 'meeting sync is already pending' using errcode = 'OCG01';
        end if;

        -- Require a recorded sync failure before requeueing
        if v_event.meeting_error is null then
            raise exception 'meeting has no failed sync to retry' using errcode = 'OCG01';
        end if;

        -- Requeue the event meeting with a fresh retry budget, preserving adoption tracking
        update event
        set
            meeting_error = null,
            meeting_in_sync = false,
            meeting_next_sync_at = null,
            meeting_sync_attempts = 0
        where event_id = p_event_id;

    -- Retry a session-level automatic meeting belonging to the locked event
    else
        -- Lock the target session within the event
        select s.*
        into v_session
        from session s
        where s.session_id = p_session_id
          and s.event_id = p_event_id
        for update of s;

        -- Reject missing or foreign sessions
        if not found then
            raise exception 'session not found' using errcode = 'OCG01';
        end if;

        -- Require automatic meeting creation to be requested on the session
        if v_session.meeting_requested is distinct from true then
            raise exception 'automatic meeting is not requested for this session' using errcode = 'OCG01';
        end if;

        -- Reject retries once the session has started
        if v_session.starts_at <= current_timestamp then
            raise exception 'meeting sync cannot be retried after the session has started' using errcode = 'OCG01';
        end if;

        -- Reject retries while a sync attempt is already pending or in flight
        if v_session.meeting_sync_claimed_at is not null or v_session.meeting_in_sync = false then
            raise exception 'meeting sync is already pending' using errcode = 'OCG01';
        end if;

        -- Require a recorded sync failure before requeueing
        if v_session.meeting_error is null then
            raise exception 'meeting has no failed sync to retry' using errcode = 'OCG01';
        end if;

        -- Requeue the session meeting with a fresh retry budget, preserving adoption tracking
        update session
        set
            meeting_error = null,
            meeting_in_sync = false,
            meeting_next_sync_at = null,
            meeting_sync_attempts = 0
        where session_id = p_session_id;
    end if;
end;
$$ language plpgsql;

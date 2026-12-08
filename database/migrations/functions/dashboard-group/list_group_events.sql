-- Returns paginated events for a group for dashboard administration, with
-- whether the group and its community are active, which public event pages
-- also require. A deleted group is never active (check constraint), so the
-- group flag matches is_group_public.
create or replace function list_group_events(p_group_id uuid, p_filters jsonb)
returns json as $$
    with
        -- Parse pagination filters for past and upcoming lists
        filters as (
            select
                (p_filters->>'limit')::int as limit_value,
                (p_filters->>'past_offset')::int as past_offset,
                (p_filters->>'upcoming_offset')::int as upcoming_offset
        ),
        -- Read the group and community states that gate public event pages,
        -- both inactive for an unknown group
        group_state as (
            select
                coalesce(bool_or(c.active), false) as community_active,
                coalesce(bool_or(g.active), false) as group_active
            from "group" g
            join community c using (community_id)
            where g.group_id = p_group_id
        ),
        -- Scope events to the target group
        group_events as (
            select
                g.community_id,
                e.event_id,
                e.group_id,
                e.name,
                e.starts_at,
                event_is_past(e) as is_past
            from event e
            join "group" g using (group_id)
            where e.group_id = p_group_id
            and e.deleted = false
        ),
        -- Select the past events page
        past_events as (
            select ge.*
            from group_events ge
            where ge.is_past
            order by ge.starts_at desc nulls last, ge.name asc, ge.event_id asc
            offset (select past_offset from filters)
            limit (select limit_value from filters)
        ),
        -- Count all past events before pagination
        past_total as (
            select count(*)::int as total
            from group_events ge
            where ge.is_past
        ),
        -- Select the upcoming events page
        upcoming_events as (
            select ge.*
            from group_events ge
            where not ge.is_past
            order by ge.starts_at asc nulls last, ge.name asc, ge.event_id asc
            offset (select upcoming_offset from filters)
            limit (select limit_value from filters)
        ),
        -- Count all upcoming events before pagination
        upcoming_total as (
            select count(*)::int as total
            from group_events ge
            where not ge.is_past
        ),
        -- Render past events as summary JSON
        past_json as (
            select coalesce(
                json_agg(
                    get_event_summary_dashboard(
                        past_events.community_id,
                        past_events.group_id,
                        past_events.event_id
                    )
                    order by past_events.starts_at desc nulls last, past_events.name asc, past_events.event_id asc
                ),
                '[]'::json
            ) as events
            from past_events
        ),
        -- Render upcoming events as summary JSON
        upcoming_json as (
            select coalesce(
                json_agg(
                    get_event_summary_dashboard(
                        upcoming_events.community_id,
                        upcoming_events.group_id,
                        upcoming_events.event_id
                    )
                    order by upcoming_events.starts_at asc nulls last, upcoming_events.name asc, upcoming_events.event_id asc
                ),
                '[]'::json
            ) as events
            from upcoming_events
        )
    -- Build final payload
    select json_build_object(
        'community_active', group_state.community_active,
        'group_active', group_state.group_active,
        'past', json_build_object(
            'events', past_json.events,
            'total', past_total.total
        ),
        'upcoming', json_build_object(
            'events', upcoming_json.events,
            'total', upcoming_total.total
        )
    )
    from group_state, past_json, past_total, upcoming_json, upcoming_total;
$$ language sql stable;

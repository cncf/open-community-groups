-- Validates event ticket type payloads.
create or replace function validate_event_ticket_types_payload(p_ticket_types jsonb)
returns void as $$
declare
    v_ticket_type jsonb;
begin
    -- Allow events without configured ticket types
    if p_ticket_types is null then
        return;
    end if;

    -- Reject non-array payloads
    if jsonb_typeof(p_ticket_types) is distinct from 'array' then
        raise exception 'ticket_types must be an array' using errcode = 'OCG01';
    end if;

    -- Allow an explicit empty ticket types list
    if jsonb_array_length(p_ticket_types) = 0 then
        return;
    end if;

    -- Validate each supplied ticket type and its price windows
    for v_ticket_type in select jsonb_array_elements(p_ticket_types)
    loop
        -- Require a stable identifier for each ticket type
        if (v_ticket_type->>'event_ticket_type_id') is null then
            raise exception 'ticket types require event_ticket_type_id' using errcode = 'OCG01';
        end if;

        -- Restrict ticket type availability to supported values
        if coalesce(v_ticket_type->>'availability', 'public')
           not in ('invitation_only', 'public') then
            raise exception 'ticket type availability must be public or invitation_only' using errcode = 'OCG01';
        end if;

        -- Require a non-empty ticket type title
        if nullif(v_ticket_type->>'title', '') is null then
            raise exception 'ticket types require title' using errcode = 'OCG01';
        end if;

        -- Require a positive display order
        if coalesce((v_ticket_type->>'order')::int, 0) < 1 then
            raise exception 'ticket type order must be greater than or equal to 1' using errcode = 'OCG01';
        end if;

        -- Require a seat total on each ticket type
        if (v_ticket_type->>'seats_total') is null then
            raise exception 'ticket types require seats_total' using errcode = 'OCG01';
        end if;

        -- Reject negative seat totals
        if (v_ticket_type->>'seats_total')::int < 0 then
            raise exception 'ticket type seats_total must be greater than or equal to 0' using errcode = 'OCG01';
        end if;

        -- Require price windows to be provided as an array
        if coalesce(jsonb_typeof(v_ticket_type->'price_windows'), '') <> 'array' then
            raise exception 'ticket types require at least one price window' using errcode = 'OCG01';
        end if;

        -- Require at least one price window per ticket type
        if jsonb_array_length(v_ticket_type->'price_windows') = 0 then
            raise exception 'ticket types require at least one price window' using errcode = 'OCG01';
        end if;

        -- Require a stable identifier on each price window
        if exists (
            select 1
            from jsonb_array_elements(v_ticket_type->'price_windows') as price_windows(price_window)
            where (price_window->>'event_ticket_price_window_id') is null
        ) then
            raise exception 'ticket price windows require event_ticket_price_window_id' using errcode = 'OCG01';
        end if;

        -- Require non-negative prices and valid date bounds on each window
        if exists (
            select 1
            from jsonb_array_elements(v_ticket_type->'price_windows') as price_windows(price_window)
            where (price_window->>'amount_minor') is null
               or (price_window->>'amount_minor')::bigint < 0
               or (
                   (price_window->>'ends_at') is not null
                   and (price_window->>'starts_at') is not null
                   and (price_window->>'ends_at')::timestamptz
                       < (price_window->>'starts_at')::timestamptz
               )
        ) then
            raise exception 'ticket price windows must have non-negative amounts and valid date ranges' using errcode = 'OCG01';
        end if;

        -- Reject overlapping price windows within the same ticket type
        if exists (
            with price_windows as (
                select
                    tstzrange(
                        coalesce((price_window->>'starts_at')::timestamptz, '-infinity'::timestamptz),
                        coalesce((price_window->>'ends_at')::timestamptz, 'infinity'::timestamptz),
                        '[]'
                    ) as active_window,
                    ordinality
                from jsonb_array_elements(v_ticket_type->'price_windows')
                    with ordinality as price_windows(price_window, ordinality)
            )
            select 1
            from price_windows pw1
            join price_windows pw2 on pw1.ordinality < pw2.ordinality
            where pw1.active_window && pw2.active_window
        ) then
            raise exception 'ticket price windows cannot overlap' using errcode = 'OCG01';
        end if;
    end loop;
end;
$$ language plpgsql;

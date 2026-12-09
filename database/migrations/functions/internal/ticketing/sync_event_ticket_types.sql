-- sync_event_ticket_types upserts and prunes event ticket types.
-- Callers hold the owning group and event row locks because deferred ticketing
-- consistency triggers rely on that serialization.
create or replace function sync_event_ticket_types(
    p_event_id uuid,
    p_ticket_types jsonb
)
returns void as $$
declare
    v_allocated_seat_count int;
    v_price_window jsonb;
    v_price_window_ids uuid[];
    v_ticket_type jsonb;
    v_ticket_type_id uuid;
    v_ticket_type_ids uuid[] := coalesce(
        array(
            select (ticket_type->>'event_ticket_type_id')::uuid
            from jsonb_array_elements(coalesce(p_ticket_types, '[]'::jsonb))
                as ticket_types(ticket_type)
        ),
        '{}'::uuid[]
    );
begin
    -- Reject ticket type identifiers that belong to a different event
    if exists (
        select 1
        from event_ticket_type ett
        where ett.event_ticket_type_id = any(v_ticket_type_ids)
        and ett.event_id <> p_event_id
    ) then
        raise exception 'ticket type does not belong to event' using errcode = 'OCG01';
    end if;

    -- Reject price window identifiers that belong to a different event
    if exists (
        select 1
        from jsonb_array_elements(coalesce(p_ticket_types, '[]'::jsonb)) as ticket_types(ticket_type)
        cross join lateral jsonb_array_elements(
            coalesce(ticket_type->'price_windows', '[]'::jsonb)
        ) as price_windows(price_window)
        join event_ticket_price_window etpw
            on etpw.event_ticket_price_window_id
                = (price_window->>'event_ticket_price_window_id')::uuid
        join event_ticket_type ett on ett.event_ticket_type_id = etpw.event_ticket_type_id
        where ett.event_id <> p_event_id
    ) then
        raise exception 'ticket price window does not belong to event' using errcode = 'OCG01';
    end if;

    -- Prevent removing ticket types referenced by admission offers
    if exists (
        select 1
        from event_ticket_type ett
        join admission_offer ao on ao.event_ticket_type_id = ett.event_ticket_type_id
        where ett.event_id = p_event_id
        and not (ett.event_ticket_type_id = any(v_ticket_type_ids))
    ) then
        raise exception 'ticket types with admission offers cannot be removed; deactivate them instead' using errcode = 'OCG01';
    end if;

    -- Prevent removing ticket types referenced by invitation requests
    if exists (
        select 1
        from event_ticket_type ett
        join event_invitation_request eir
            on eir.event_ticket_type_id = ett.event_ticket_type_id
        where ett.event_id = p_event_id
        and not (ett.event_ticket_type_id = any(v_ticket_type_ids))
    ) then
        raise exception 'ticket types with invitation requests cannot be removed; deactivate them instead' using errcode = 'OCG01';
    end if;

    -- Prevent removing ticket types that are already linked to purchases;
    -- the composite foreign key keeps a purchase's ticket type on its event
    if exists (
        select 1
        from event_purchase ep
        where ep.event_id = p_event_id
        and not (ep.event_ticket_type_id = any(v_ticket_type_ids))
    ) then
        raise exception 'ticket types with purchases cannot be removed; deactivate them instead' using errcode = 'OCG01';
    end if;

    -- Prevent removing ticket types referenced by waitlist entries
    if exists (
        select 1
        from event_ticket_type ett
        join event_waitlist ew on ew.event_ticket_type_id = ett.event_ticket_type_id
        where ett.event_id = p_event_id
        and not (ett.event_ticket_type_id = any(v_ticket_type_ids))
    ) then
        raise exception 'ticket types with waitlist entries cannot be removed; deactivate them instead' using errcode = 'OCG01';
    end if;

    -- Prevent removing the last ticket type while pending invitation requests exist
    if cardinality(v_ticket_type_ids) = 0
       and exists (
            select 1
            from event_invitation_request eir
            where eir.event_id = p_event_id
            and eir.status = 'pending'
       ) then
        raise exception 'events with pending invitation requests must keep at least one ticket type' using errcode = 'OCG01';
    end if;

    -- Upsert provided ticket types and their price windows before pruning
    -- omitted tiers so replacing every tier never transiently clears capacity
    for v_ticket_type in
        select jsonb_array_elements(coalesce(p_ticket_types, '[]'::jsonb))
    loop
        -- Resolve the identifier of the ticket type being synchronized
        v_ticket_type_id := (v_ticket_type->>'event_ticket_type_id')::uuid;

        -- Reject seat totals that would undershoot allocated inventory; the
        -- allocation helper already ignores lapsed offers that reconciliation
        -- will sweep
        v_allocated_seat_count := get_event_ticket_type_allocated_seat_count(
            p_event_id,
            v_ticket_type_id
        );

        -- Reject the seat total when it is below the allocated seats
        if coalesce((v_ticket_type->>'seats_total')::int, 0) < v_allocated_seat_count then
            raise exception
                'ticket type seats_total (%) cannot be less than current allocated seats (%)',
                coalesce((v_ticket_type->>'seats_total')::int, 0),
                v_allocated_seat_count using errcode = 'OCG01';
        end if;

        -- Protect active offers from tier deactivation
        if coalesce((v_ticket_type->>'active')::boolean, true) = false
           and exists (
                select 1
                from admission_offer ao
                where ao.event_id = p_event_id
                and ao.event_ticket_type_id = v_ticket_type_id
                and admission_offer_reserves_seat(ao.status, ao.expires_at)
           ) then
            raise exception 'ticket types with active offers cannot be deactivated' using errcode = 'OCG01';
        end if;

        -- Keep queued and pending-request tiers active and publicly selectable
        if (
            coalesce((v_ticket_type->>'active')::boolean, true) = false
            or coalesce(
                v_ticket_type->>'availability',
                (
                    select ett.availability
                    from event_ticket_type ett
                    where ett.event_ticket_type_id = v_ticket_type_id
                ),
                'public'
            ) <> 'public'
        )
        and (
            exists (
                select 1
                from event_waitlist ew
                where ew.event_id = p_event_id
                and ew.event_ticket_type_id = v_ticket_type_id
            )
            or exists (
                select 1
                from event_invitation_request eir
                where eir.event_id = p_event_id
                and eir.event_ticket_type_id = v_ticket_type_id
                and eir.status = 'pending'
            )
        ) then
            raise exception 'ticket types with queued or pending requests must remain active and public' using errcode = 'OCG01';
        end if;

        -- Upsert the ticket type row with normalized defaults
        insert into event_ticket_type (
            event_ticket_type_id,
            active,
            availability,
            description,
            event_id,
            "order",
            seats_total,
            title
        ) values (
            v_ticket_type_id,
            coalesce((v_ticket_type->>'active')::boolean, true),
            coalesce(v_ticket_type->>'availability', 'public'),
            nullif(v_ticket_type->>'description', ''),
            p_event_id,
            coalesce((v_ticket_type->>'order')::int, 1),
            coalesce((v_ticket_type->>'seats_total')::int, 0),
            v_ticket_type->>'title'
        )
        on conflict (event_ticket_type_id) do update
        set
            active = excluded.active,
            availability = case
                -- Apply explicit availability changes from the payload
                when v_ticket_type ? 'availability' then excluded.availability
                -- Preserve the stored availability when omitted
                else event_ticket_type.availability
            end,
            description = excluded.description,
            "order" = excluded."order",
            seats_total = excluded.seats_total,
            title = excluded.title,
            updated_at = current_timestamp;

        -- Collect the price window identifiers supplied for this ticket type
        v_price_window_ids := coalesce(
            array(
                select (price_window->>'event_ticket_price_window_id')::uuid
                from jsonb_array_elements(coalesce(v_ticket_type->'price_windows', '[]'::jsonb))
                    as price_windows(price_window)
            ),
            '{}'::uuid[]
        );

        -- Reject price window identifiers that already belong to another ticket type
        if exists (
            select 1
            from event_ticket_price_window etpw
            where etpw.event_ticket_price_window_id = any(v_price_window_ids)
            and etpw.event_ticket_type_id <> v_ticket_type_id
        ) then
            raise exception 'ticket price window does not belong to ticket type' using errcode = 'OCG01';
        end if;

        -- Prune omitted price windows before upserting the payload
        delete from event_ticket_price_window
        where event_ticket_type_id = v_ticket_type_id
        and not (event_ticket_price_window_id = any(v_price_window_ids));

        -- Upsert the remaining price windows for this ticket type
        for v_price_window in
            select jsonb_array_elements(coalesce(v_ticket_type->'price_windows', '[]'::jsonb))
        loop
            -- Persist each price window for the ticket type
            insert into event_ticket_price_window (
                event_ticket_price_window_id,
                amount_minor,
                ends_at,
                event_ticket_type_id,
                starts_at
            ) values (
                (v_price_window->>'event_ticket_price_window_id')::uuid,
                (v_price_window->>'amount_minor')::bigint,
                (v_price_window->>'ends_at')::timestamptz,
                v_ticket_type_id,
                (v_price_window->>'starts_at')::timestamptz
            )
            on conflict (event_ticket_price_window_id) do update
            set
                amount_minor = excluded.amount_minor,
                ends_at = excluded.ends_at,
                starts_at = excluded.starts_at,
                updated_at = current_timestamp;
        end loop;
    end loop;

    -- Prune omitted ticket types after upserting replacements
    delete from event_ticket_type
    where event_id = p_event_id
    and not (event_ticket_type_id = any(v_ticket_type_ids));
end;
$$ language plpgsql;

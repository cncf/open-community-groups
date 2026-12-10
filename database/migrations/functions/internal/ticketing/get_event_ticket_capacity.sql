-- Sums all non-negative ticket seats in a payload, or returns null when no
-- ticket types are present.
create or replace function get_event_ticket_capacity(p_ticket_types jsonb)
returns int as $$
begin
    -- Leave capacity unset when no ticket types are configured
    if p_ticket_types is null
       or jsonb_typeof(p_ticket_types) is distinct from 'array'
       or jsonb_array_length(p_ticket_types) = 0 then
        return null;
    end if;

    -- Sum the non-negative capacity declared by each ticket type
    return (
        select coalesce(sum(greatest((ticket_type->>'seats_total')::int, 0)), 0)::int
        from jsonb_array_elements(p_ticket_types) as ticket_types(ticket_type)
    );
end;
$$ language plpgsql immutable;

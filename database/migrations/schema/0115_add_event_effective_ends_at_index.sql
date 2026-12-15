-- Adds a concurrent covering partial index and expression statistics for upcoming explore searches.

---- tern: disable-tx ----

set lock_timeout = '5s';
set statement_timeout = '30min';

drop index concurrently if exists event_effective_ends_at_idx;
create index concurrently event_effective_ends_at_idx
    on event (coalesce(ends_at, starts_at))
    include (ends_at, event_category_id, event_id, event_kind_id, group_id, location, starts_at, test_event)
    where published = true and canceled = false and deleted = false;

-- Collect expression statistics alongside the partial index so the planner can
-- estimate `event_effective_ends_at(e) >= current_timestamp` selectivity accurately
-- (PostgreSQL does not consult partial expression index histograms for general estimates).
create statistics if not exists event_effective_ends_at_stats
    on (coalesce(ends_at, starts_at))
    from event;

analyze event;

reset lock_timeout;
reset statement_timeout;

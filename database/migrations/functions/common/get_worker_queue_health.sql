-- Returns backlog and dead-letter signals for worker queues and reconciliation loops.
create or replace function get_worker_queue_health()
returns json as $$
    with
        -- Summarize the durable badge award job queue through its unfinished partial index
        badge_award_jobs as (
            select
                count(*) filter (where baj.status = 'failed')::bigint as failed,
                count(*) filter (where baj.status = 'pending')::bigint as pending,
                count(*) filter (where baj.status = 'processing')::bigint as processing,
                0::bigint as unknown,
                floor(extract(
                    epoch from current_timestamp - min(baj.created_at) filter (where baj.status = 'pending')
                ))::bigint as oldest_pending_age_secs
            from badge_award_job baj
            where baj.status <> 'completed'
        ),
        -- Summarize overdue enrollment holds waiting for reconciliation
        enrollment as (
            select
                (
                    select count(*)
                    from admission_offer ao
                    where admission_offer_is_lapsed(ao.status, ao.expires_at)
                )::bigint as overdue_admission_offers,
                (
                    select count(*)
                    from event_purchase ep
                    left join admission_offer ao on ao.admission_offer_id = ep.admission_offer_id
                    where ep.status = 'pending'
                      and (
                          ep.hold_expires_at <= current_timestamp
                          or admission_offer_is_lapsed(ao.status, ao.expires_at)
                      )
                )::bigint as overdue_checkout_holds
        ),
        -- Summarize meeting synchronization and auto-end backlogs
        meetings as (
            select
                (
                    (
                        select count(*)
                        from meeting m
                        join event e on e.event_id = m.event_id
                        where m.auto_end_check_at is null
                          and m.auto_end_check_claimed_at is null
                          and m.meeting_provider_id = 'zoom'
                          and e.canceled = false
                          and e.deleted = false
                          and e.ends_at is not null
                          and e.meeting_in_sync = true
                          and e.meeting_requested = true
                          and e.published = true
                          and e.ends_at + interval '10 minutes' <= current_timestamp
                    ) + (
                        select count(*)
                        from meeting m
                        join session s on s.session_id = m.session_id
                        join event e on e.event_id = s.event_id
                        where m.auto_end_check_at is null
                          and m.auto_end_check_claimed_at is null
                          and m.meeting_provider_id = 'zoom'
                          and s.meeting_in_sync = true
                          and s.meeting_requested = true
                          and s.ends_at is not null
                          and e.canceled = false
                          and e.deleted = false
                          and e.published = true
                          and s.ends_at + interval '10 minutes' <= current_timestamp
                    )
                )::bigint as auto_end_pending,
                (
                    select count(*)
                    from meeting m
                    where m.auto_end_check_at is null
                      and m.auto_end_check_claimed_at is not null
                )::bigint as auto_end_processing,
                (
                    (
                        select count(*)
                        from event e
                        where e.meeting_in_sync = false
                          and e.meeting_sync_claimed_at is null
                          and (
                              (
                                  e.meeting_requested = true
                                  and e.deleted = false
                                  and e.canceled = false
                                  and e.published = true
                                  and e.starts_at > current_timestamp
                              )
                              or (
                                  e.meeting_requested = true
                                  and (e.deleted = true or e.canceled = true or e.published = false)
                              )
                              or e.meeting_requested is distinct from true
                          )
                    ) + (
                        select count(*)
                        from session s
                        join event e on e.event_id = s.event_id
                        where s.meeting_in_sync = false
                          and s.meeting_sync_claimed_at is null
                          and (
                              (
                                  s.meeting_requested = true
                                  and e.deleted = false
                                  and e.canceled = false
                                  and e.published = true
                                  and s.starts_at > current_timestamp
                              )
                              or (
                                  s.meeting_requested = true
                                  and (e.deleted = true or e.canceled = true or e.published = false)
                              )
                              or s.meeting_requested is distinct from true
                          )
                    ) + (
                        select count(*)
                        from meeting m
                        where m.event_id is null
                          and m.session_id is null
                          and m.sync_claimed_at is null
                    )
                )::bigint as out_of_sync_pending,
                (
                    (
                        select count(*)
                        from event e
                        where e.meeting_sync_claimed_at is not null
                    ) + (
                        select count(*)
                        from session s
                        where s.meeting_sync_claimed_at is not null
                    ) + (
                        select count(*)
                        from meeting m
                        where m.event_id is null
                          and m.session_id is null
                          and m.sync_claimed_at is not null
                    )
                )::bigint as out_of_sync_processing
        ),
        -- Summarize notification dead letters in one pass
        notification_dead_letters as (
            select
                count(*) filter (where n.delivery_status = 'failed')::bigint as failed,
                count(*) filter (where n.delivery_status = 'delivery-unknown')::bigint as unknown
            from notification n
            where n.delivery_status in ('failed', 'delivery-unknown')
        ),
        -- Summarize the notification delivery queue, reading pending and
        -- processing counts through their own partial indexes
        notifications as (
            select
                ndl.failed,
                (
                    select count(*)
                    from notification n
                    where n.delivery_status = 'pending'
                )::bigint as pending,
                (
                    select count(*)
                    from notification n
                    where n.delivery_status = 'processing'
                )::bigint as processing,
                ndl.unknown,
                floor(extract(
                    epoch from current_timestamp - (
                        select min(n.created_at)
                        from notification n
                        where n.delivery_status = 'pending'
                    )
                ))::bigint as oldest_pending_age_secs
            from notification_dead_letters ndl
        ),
        -- Summarize the durable payment job queue through its unfinished partial index,
        -- classifying exhausted jobs as dead letters and remaining retryable jobs as pending
        payment_jobs as (
            select
                count(*) filter (where payment_job_is_exhausted(pj))::bigint as failed,
                count(*) filter (
                    where pj.status in ('failed', 'pending')
                      and not payment_job_is_exhausted(pj)
                )::bigint as pending,
                count(*) filter (where pj.status = 'processing')::bigint as processing,
                0::bigint as unknown,
                floor(extract(
                    epoch from current_timestamp - min(pj.created_at) filter (
                        where pj.status in ('failed', 'pending')
                          and not payment_job_is_exhausted(pj)
                    )
                ))::bigint as oldest_pending_age_secs
            from payment_job pj
            where pj.status <> 'completed'
        )
    -- Build the health payload
    select json_build_object(
        'badge_award_jobs', (
            select json_build_object(
                'failed', failed,
                'pending', pending,
                'processing', processing,
                'unknown', unknown,
                'oldest_pending_age_secs', oldest_pending_age_secs
            )
            from badge_award_jobs
        ),
        'enrollment', (
            select json_build_object(
                'overdue_admission_offers', overdue_admission_offers,
                'overdue_checkout_holds', overdue_checkout_holds
            )
            from enrollment
        ),
        'meetings', (
            select json_build_object(
                'auto_end_pending', auto_end_pending,
                'auto_end_processing', auto_end_processing,
                'out_of_sync_pending', out_of_sync_pending,
                'out_of_sync_processing', out_of_sync_processing
            )
            from meetings
        ),
        'notifications', (
            select json_build_object(
                'failed', failed,
                'pending', pending,
                'processing', processing,
                'unknown', unknown,
                'oldest_pending_age_secs', oldest_pending_age_secs
            )
            from notifications
        ),
        'payment_jobs', (
            select json_build_object(
                'failed', failed,
                'pending', pending,
                'processing', processing,
                'unknown', unknown,
                'oldest_pending_age_secs', oldest_pending_age_secs
            )
            from payment_jobs
        )
    );
$$ language sql stable;

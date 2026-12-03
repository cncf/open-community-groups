-- Adds concurrent partial indexes for unfinished badge award jobs and dead-letter notifications.

---- tern: disable-tx ----

set lock_timeout = '5s';
set statement_timeout = '30min';

drop index concurrently if exists badge_award_job_unfinished_idx;
create index concurrently badge_award_job_unfinished_idx
    on badge_award_job (status, created_at)
    where status <> 'completed';

drop index concurrently if exists notification_dead_letter_idx;
create index concurrently notification_dead_letter_idx
    on notification (delivery_status)
    where delivery_status in ('failed', 'delivery-unknown');

reset lock_timeout;
reset statement_timeout;

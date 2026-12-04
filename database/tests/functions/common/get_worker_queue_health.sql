-- Tests worker queue backlog and dead-letter signals.

-- ============================================================================
-- SETUP
-- ============================================================================

begin;
select plan(5);

-- ============================================================================
-- VARIABLES
-- ============================================================================

\set activeOfferID 'b0050000-0000-0000-0000-000000000019'
\set autoEndClaimedEventID 'b0050000-0000-0000-0000-000000000020'
\set autoEndClaimedMeetingID 'b0050000-0000-0000-0000-000000000021'
\set autoEndEventID 'b0050000-0000-0000-0000-000000000022'
\set autoEndEventMeetingID 'b0050000-0000-0000-0000-000000000023'
\set autoEndGraceEventID 'b0050000-0000-0000-0000-000000000042'
\set autoEndGraceMeetingID 'b0050000-0000-0000-0000-000000000043'
\set autoEndSessionID 'b0050000-0000-0000-0000-000000000024'
\set autoEndSessionMeetingID 'b0050000-0000-0000-0000-000000000025'
\set canceledDeleteEventID 'b0050000-0000-0000-0000-000000000044'
\set claimedSyncEventID 'b0050000-0000-0000-0000-000000000026'
\set claimedSyncSessionID 'b0050000-0000-0000-0000-000000000045'
\set communityID 'b0050000-0000-0000-0000-000000000001'
\set completedBadgeJobID 'b0050000-0000-0000-0000-000000000015'
\set deleteSessionID 'b0050000-0000-0000-0000-000000000046'
\set eventCategoryID 'b0050000-0000-0000-0000-000000000002'
\set eventID 'b0050000-0000-0000-0000-000000000003'
\set exhaustedPendingPaymentJobID 'b0050000-0000-0000-0000-000000000053'
\set expiredOfferID 'b0050000-0000-0000-0000-000000000047'
\set failedBadgeJobID 'b0050000-0000-0000-0000-000000000027'
\set failedNotificationID 'b0050000-0000-0000-0000-000000000028'
\set failedPaymentJobID 'b0050000-0000-0000-0000-000000000029'
\set fifthUserID 'b0050000-0000-0000-0000-000000000041'
\set fourthUserID 'b0050000-0000-0000-0000-000000000039'
\set futureHoldPurchaseID 'b0050000-0000-0000-0000-000000000030'
\set groupCategoryID 'b0050000-0000-0000-0000-000000000004'
\set groupID 'b0050000-0000-0000-0000-000000000005'
\set lapsedCheckoutOfferID 'b0050000-0000-0000-0000-000000000048'
\set offerLapsedHoldPurchaseID 'b0050000-0000-0000-0000-000000000049'
\set orphanClaimedMeetingID 'b0050000-0000-0000-0000-000000000031'
\set orphanPendingMeetingID 'b0050000-0000-0000-0000-000000000032'
\set outOfSyncEventID 'b0050000-0000-0000-0000-000000000033'
\set outOfSyncSessionID 'b0050000-0000-0000-0000-000000000034'
\set overdueHoldPurchaseID 'b0050000-0000-0000-0000-000000000035'
\set overdueOfferID 'b0050000-0000-0000-0000-000000000036'
\set pastOutOfSyncEventID 'b0050000-0000-0000-0000-000000000050'
\set pendingBadgeJobID 'b0050000-0000-0000-0000-000000000016'
\set pendingNotificationID 'b0050000-0000-0000-0000-000000000006'
\set processedNotificationID 'b0050000-0000-0000-0000-000000000007'
\set processingBadgeJobClaimID 'b0050000-0000-0000-0000-000000000017'
\set processingBadgeJobID 'b0050000-0000-0000-0000-000000000018'
\set processingJobClaimID 'b0050000-0000-0000-0000-000000000008'
\set processingJobID 'b0050000-0000-0000-0000-000000000009'
\set processingNotificationID 'b0050000-0000-0000-0000-000000000010'
\set purchaseID 'b0050000-0000-0000-0000-000000000011'
\set recentPendingNotificationID 'b0050000-0000-0000-0000-000000000012'
\set retryableFailedPaymentJobID 'b0050000-0000-0000-0000-000000000054'
\set secondUserID 'b0050000-0000-0000-0000-000000000037'
\set seventhUserID 'b0050000-0000-0000-0000-000000000051'
\set sixthUserID 'b0050000-0000-0000-0000-000000000052'
\set thirdUserID 'b0050000-0000-0000-0000-000000000040'
\set ticketTypeID 'b0050000-0000-0000-0000-000000000013'
\set unknownNotificationID 'b0050000-0000-0000-0000-000000000038'
\set userID 'b0050000-0000-0000-0000-000000000014'

-- ============================================================================
-- SEED DATA
-- ============================================================================

-- Baseline community, categories, users, group, primary event and ticket type
select fx_community(:'communityID');
select fx_group_category(:'groupCategoryID', :'communityID');
select fx_event_category(:'eventCategoryID', :'communityID');
select fx_user(:'userID');
select fx_user(:'secondUserID');
select fx_user(:'thirdUserID');
select fx_user(:'fourthUserID');
select fx_user(:'fifthUserID');
select fx_user(:'sixthUserID');
select fx_user(:'seventhUserID');
select fx_group(:'groupID', :'communityID', :'groupCategoryID');
select fx_event(:'eventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'payment_currency_code', 'USD'
));
select fx_event_ticket_type(:'ticketTypeID', :'eventID', jsonb_build_object(
    'seats_total', 100,
    'title', 'General admission'
));

-- Future event needing meeting create/update synchronization
select fx_event(:'outOfSyncEventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'capacity', 100,
    'event_kind_id', 'virtual',
    'meeting_in_sync', false,
    'meeting_provider_id', 'zoom',
    'meeting_requested', true,
    'published', true,
    'starts_at', current_timestamp + interval '2 days',
    'ends_at', current_timestamp + interval '2 days 1 hour'
));

-- Canceled event needing meeting deletion synchronization
select fx_event(:'canceledDeleteEventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'canceled', true,
    'capacity', 100,
    'event_kind_id', 'virtual',
    'meeting_in_sync', false,
    'meeting_provider_id', 'zoom',
    'meeting_requested', true,
    'published', true,
    'starts_at', current_timestamp + interval '4 days',
    'ends_at', current_timestamp + interval '4 days 1 hour'
));

-- Past out-of-sync event excluded from create/update synchronization
select fx_event(:'pastOutOfSyncEventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'capacity', 100,
    'event_kind_id', 'virtual',
    'meeting_in_sync', false,
    'meeting_provider_id', 'zoom',
    'meeting_requested', true,
    'published', true,
    'starts_at', current_timestamp - interval '2 days',
    'ends_at', current_timestamp - interval '2 days' + interval '1 hour'
));

-- Future event currently claimed for meeting synchronization
select fx_event(:'claimedSyncEventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'capacity', 100,
    'event_kind_id', 'virtual',
    'meeting_in_sync', false,
    'meeting_provider_id', 'zoom',
    'meeting_requested', true,
    'meeting_sync_claimed_at', current_timestamp,
    'published', true,
    'starts_at', current_timestamp + interval '3 days',
    'ends_at', current_timestamp + interval '3 days 1 hour'
));

-- Overdue event waiting for an auto-end check
select fx_event(:'autoEndEventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'capacity', 100,
    'event_kind_id', 'virtual',
    'meeting_in_sync', true,
    'meeting_provider_id', 'zoom',
    'meeting_requested', true,
    'published', true,
    'starts_at', current_timestamp - interval '2 hours',
    'ends_at', current_timestamp - interval '30 minutes'
));

-- Overdue event currently claimed for an auto-end check
select fx_event(:'autoEndClaimedEventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'capacity', 100,
    'event_kind_id', 'virtual',
    'meeting_in_sync', true,
    'meeting_provider_id', 'zoom',
    'meeting_requested', true,
    'published', true,
    'starts_at', current_timestamp - interval '2 hours',
    'ends_at', current_timestamp - interval '30 minutes'
));

-- Recently ended event still inside the 10-minute auto-end grace window
select fx_event(:'autoEndGraceEventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'capacity', 100,
    'event_kind_id', 'virtual',
    'meeting_in_sync', true,
    'meeting_provider_id', 'zoom',
    'meeting_requested', true,
    'published', true,
    'starts_at', current_timestamp - interval '1 hour',
    'ends_at', current_timestamp - interval '5 minutes'
));

-- Admission offers: one overdue pending, one lapsed checkout_pending, one active, one already expired
insert into admission_offer (
    admission_offer_id,
    created_at,
    event_id,
    event_ticket_type_id,
    source,
    status,
    user_id,

    amount_minor,
    currency_code,
    discount_amount_minor,
    expires_at,
    ticket_title
) values
    (:'overdueOfferID', current_timestamp - interval '2 hours', :'eventID', :'ticketTypeID',
        'waitlist', 'pending', :'secondUserID', null, null, null,
        current_timestamp - interval '5 minutes', null),
    (:'lapsedCheckoutOfferID', current_timestamp - interval '2 hours', :'eventID', :'ticketTypeID',
        'waitlist', 'checkout_pending', :'sixthUserID', 2500, 'USD', 0,
        current_timestamp - interval '5 minutes', 'General admission'),
    (:'activeOfferID', current_timestamp - interval '1 hour', :'eventID', :'ticketTypeID',
        'waitlist', 'pending', :'fifthUserID', null, null, null,
        current_timestamp + interval '1 hour', null),
    (:'expiredOfferID', current_timestamp - interval '3 hours', :'eventID', :'ticketTypeID',
        'waitlist', 'expired', :'seventhUserID', null, null, null,
        current_timestamp - interval '1 hour', null);

-- Badge award jobs: one pending for two hours, one processing, one failed, one completed
insert into badge_award_job (
    badge_award_job_id,
    accepted_count,
    actor_username,
    awarded_count,
    badge_snapshot,
    community_id,
    created_at,
    group_id,
    next_recipient_offset,
    recipient_count,
    status,

    claim_id,
    claimed_at,
    completed_at
) values
    (:'pendingBadgeJobID', 1, 'queue-health-admin', 0, '{"name":"Pending"}', :'communityID',
        current_timestamp - interval '2 hours', :'groupID', 0, 1, 'pending', null, null, null),
    (:'processingBadgeJobID', 1, 'queue-health-admin', 0, '{"name":"Processing"}', :'communityID',
        current_timestamp - interval '3 hours', :'groupID', 0, 1, 'processing',
        :'processingBadgeJobClaimID', current_timestamp, null),
    (:'failedBadgeJobID', 1, 'queue-health-admin', 0, '{"name":"Failed"}', :'communityID',
        current_timestamp - interval '5 hours', :'groupID', 0, 1, 'failed', null, null,
        current_timestamp),
    (:'completedBadgeJobID', 1, 'queue-health-admin', 1, '{"name":"Completed"}', :'communityID',
        current_timestamp - interval '4 hours', :'groupID', 1, 1, 'completed', null, null,
        current_timestamp);

-- Notifications: two pending, one processing, one failed, one delivery-unknown, one processed
insert into notification (
    notification_id, created_at, delivery_attempts, delivery_claimed_at, delivery_status,
    kind, user_id
) values
    (:'pendingNotificationID', current_timestamp - interval '1 hour', 0, null, 'pending',
        'event-canceled', :'userID'),
    (:'recentPendingNotificationID', current_timestamp - interval '1 minute', 0, null,
        'pending', 'event-canceled', :'userID'),
    (:'processingNotificationID', current_timestamp - interval '2 hours', 1,
        current_timestamp, 'processing', 'event-canceled', :'userID'),
    (:'failedNotificationID', current_timestamp - interval '4 hours', 3, null, 'failed',
        'event-canceled', :'userID'),
    (:'unknownNotificationID', current_timestamp - interval '5 hours', 1, null,
        'delivery-unknown', 'event-canceled', :'userID'),
    (:'processedNotificationID', current_timestamp - interval '3 hours', 1, null,
        'processed', 'event-canceled', :'userID');

-- Sessions: out-of-sync create, out-of-sync delete, claimed sync, and overdue auto-end
insert into session (
    session_id,
    event_id,
    name,
    session_kind_id,
    starts_at,

    ends_at,
    meeting_in_sync,
    meeting_provider_id,
    meeting_requested,
    meeting_sync_claimed_at
) values
    (:'outOfSyncSessionID', :'outOfSyncEventID', 'Out of sync session', 'virtual',
        current_timestamp + interval '2 days', current_timestamp + interval '2 days 1 hour',
        false, 'zoom', true, null),
    (:'deleteSessionID', :'outOfSyncEventID', 'Delete meeting session', 'virtual',
        current_timestamp + interval '2 days', current_timestamp + interval '2 days 1 hour',
        false, null, false, null),
    (:'claimedSyncSessionID', :'claimedSyncEventID', 'Claimed sync session', 'virtual',
        current_timestamp + interval '3 days', current_timestamp + interval '3 days 1 hour',
        false, 'zoom', true, current_timestamp),
    (:'autoEndSessionID', :'autoEndEventID', 'Auto end session', 'virtual',
        current_timestamp - interval '2 hours', current_timestamp - interval '30 minutes',
        true, 'zoom', true, null);

-- Purchases: payment-job purchase, overdue hold, lapsed-offer hold with future deadline, active hold
insert into event_purchase (
    admission_offer_id, amount_minor, charge_model, connected_seller_id, currency_code,
    event_id, event_purchase_id, event_ticket_type_id, final_platform_fee_amount_minor,
    hold_expires_at, payment_provider_id, provider_charge_id,
    provider_checkout_session_id, provider_object_account_id,
    provider_payment_reference, provider_total_minor,
    provisional_platform_fee_amount_minor, seller_snapshot, status,
    subtotal_excluding_tax_minor, tax_amount_minor, tax_behavior,
    tax_calculation_mode, tax_classification, ticket_title, user_id,
    venue_snapshot
) values
    (null, 2500, 'direct-charge', 'acct_b005', 'USD', :'eventID', :'purchaseID', :'ticketTypeID',
        80, null, 'stripe', 'ch_queue_health_b0050000', 'cs_queue_health_b0050000', 'acct_b005',
        'pi_queue_health_b0050000', 2500, 100, '{"display_name":"Sponsor"}'::jsonb,
        'refund-pending', 2300, 200, 'inclusive', 'manual', 'professional-event-admission',
        'General admission', :'userID', '{}'::jsonb),
    (null, 2500, 'direct-charge', 'acct_b005', 'USD', :'eventID', :'overdueHoldPurchaseID',
        :'ticketTypeID', null, current_timestamp - interval '10 minutes', 'stripe', null,
        'cs_queue_health_overdue_b0050000', 'acct_b005', null, null, 100,
        '{"display_name":"Sponsor"}'::jsonb, 'pending', null, null, 'inclusive', 'manual',
        'professional-event-admission', 'General admission', :'thirdUserID', '{}'::jsonb),
    (:'lapsedCheckoutOfferID', 2500, 'direct-charge', 'acct_b005', 'USD', :'eventID',
        :'offerLapsedHoldPurchaseID', :'ticketTypeID', null,
        current_timestamp + interval '10 minutes', 'stripe', null,
        'cs_queue_health_lapsed_offer_b0050000', 'acct_b005', null, null, 100,
        '{"display_name":"Sponsor"}'::jsonb, 'pending', null, null, 'inclusive', 'manual',
        'professional-event-admission', 'General admission', :'sixthUserID', '{}'::jsonb),
    (null, 2500, 'direct-charge', 'acct_b005', 'USD', :'eventID', :'futureHoldPurchaseID',
        :'ticketTypeID', null, current_timestamp + interval '10 minutes', 'stripe', null,
        'cs_queue_health_future_b0050000', 'acct_b005', null, null, 100,
        '{"display_name":"Sponsor"}'::jsonb, 'pending', null, null, 'inclusive', 'manual',
        'professional-event-admission', 'General admission', :'fourthUserID', '{}'::jsonb);

-- Meetings: two overdue auto-end, one grace-window, one claimed auto-end, two orphans
insert into meeting (
    meeting_id,
    join_url,
    meeting_provider_id,
    provider_meeting_id,

    auto_end_check_claimed_at,
    event_id,
    session_id,
    sync_claimed_at
) values
    (:'autoEndEventMeetingID', 'https://zoom.us/j/b00500001', 'zoom', 'b00500001',
        null, :'autoEndEventID', null, null),
    (:'autoEndSessionMeetingID', 'https://zoom.us/j/b00500002', 'zoom', 'b00500002',
        null, null, :'autoEndSessionID', null),
    (:'autoEndGraceMeetingID', 'https://zoom.us/j/b00500006', 'zoom', 'b00500006',
        null, :'autoEndGraceEventID', null, null),
    (:'autoEndClaimedMeetingID', 'https://zoom.us/j/b00500003', 'zoom', 'b00500003',
        current_timestamp, :'autoEndClaimedEventID', null, null),
    (:'orphanPendingMeetingID', 'https://zoom.us/j/b00500004', 'zoom', 'b00500004',
        null, null, null, null),
    (:'orphanClaimedMeetingID', 'https://zoom.us/j/b00500005', 'zoom', 'b00500005',
        null, null, null, current_timestamp);

-- Payment jobs: one claimed, one retryable failed, one exhausted failed, and one exhausted pending
insert into payment_job (
    attempt_count, claim_id, claimed_at, created_at, event_purchase_id, idempotency_key,
    kind, next_attempt_at, payment_job_id, payment_provider_id, status
) values
    (1, :'processingJobClaimID', current_timestamp, current_timestamp - interval '10 minutes',
        :'purchaseID', 'queue-health-processing-b0050000', 'event-purchase-refund',
        current_timestamp, :'processingJobID', 'stripe', 'processing'),
    (1, null, null, current_timestamp - interval '30 minutes',
        :'purchaseID', 'queue-health-retryable-b0050000', 'event-purchase-refund',
        current_timestamp, :'retryableFailedPaymentJobID', 'stripe', 'failed'),
    (payment_job_max_attempts(), null, null, current_timestamp - interval '2 hours',
        :'purchaseID', 'queue-health-failed-b0050000', 'event-purchase-credit-note',
        current_timestamp, :'failedPaymentJobID', 'stripe', 'failed'),
    (payment_job_max_attempts(), null, null, current_timestamp - interval '3 hours',
        :'purchaseID', 'queue-health-exhausted-pending-b0050000',
        'event-purchase-application-fee-adjustment', current_timestamp,
        :'exhaustedPendingPaymentJobID', 'stripe', 'pending');

-- ============================================================================
-- TESTS
-- ============================================================================

-- Should count failed, pending and processing badge award jobs and age the oldest pending one
select is(
    (
        select jsonb_build_object(
            'failed', (get_worker_queue_health()->'badge_award_jobs'->>'failed')::int,
            'pending', (get_worker_queue_health()->'badge_award_jobs'->>'pending')::int,
            'processing', (get_worker_queue_health()->'badge_award_jobs'->>'processing')::int,
            'unknown', (get_worker_queue_health()->'badge_award_jobs'->>'unknown')::int,
            'oldest_pending_age_minutes',
                (get_worker_queue_health()->'badge_award_jobs'->>'oldest_pending_age_secs')::int / 60
        )
    ),
    '{"failed": 1, "pending": 1, "processing": 1, "unknown": 0, "oldest_pending_age_minutes": 120}'::jsonb,
    'Should count failed, pending and processing badge award jobs and age the oldest pending one'
);

-- Should count overdue enrollment admission offers and checkout holds including lapsed-offer holds
select is(
    (get_worker_queue_health()->'enrollment')::jsonb,
    '{"overdue_admission_offers": 2, "overdue_checkout_holds": 2}'::jsonb,
    'Should count overdue enrollment admission offers and checkout holds including lapsed-offer holds'
);

-- Should count out-of-sync and auto-end meeting backlogs while excluding ineligible rows
select is(
    (get_worker_queue_health()->'meetings')::jsonb,
    '{"auto_end_pending": 2, "auto_end_processing": 1, "out_of_sync_pending": 5, "out_of_sync_processing": 3}'::jsonb,
    'Should count out-of-sync and auto-end meeting backlogs while excluding ineligible rows'
);

-- Should count failed, pending, processing and unknown notifications and age the oldest pending one
select is(
    (
        select jsonb_build_object(
            'failed', (get_worker_queue_health()->'notifications'->>'failed')::int,
            'pending', (get_worker_queue_health()->'notifications'->>'pending')::int,
            'processing', (get_worker_queue_health()->'notifications'->>'processing')::int,
            'unknown', (get_worker_queue_health()->'notifications'->>'unknown')::int,
            'oldest_pending_age_minutes',
                (get_worker_queue_health()->'notifications'->>'oldest_pending_age_secs')::int / 60
        )
    ),
    '{"failed": 1, "pending": 2, "processing": 1, "unknown": 1, "oldest_pending_age_minutes": 60}'::jsonb,
    'Should count failed, pending, processing and unknown notifications and age the oldest pending one'
);

-- Should classify exhausted payment jobs as failed and retryable ones as pending with age
select is(
    (
        select jsonb_build_object(
            'failed', (get_worker_queue_health()->'payment_jobs'->>'failed')::int,
            'pending', (get_worker_queue_health()->'payment_jobs'->>'pending')::int,
            'processing', (get_worker_queue_health()->'payment_jobs'->>'processing')::int,
            'unknown', (get_worker_queue_health()->'payment_jobs'->>'unknown')::int,
            'oldest_pending_age_minutes',
                (get_worker_queue_health()->'payment_jobs'->>'oldest_pending_age_secs')::int / 60
        )
    ),
    '{"failed": 2, "pending": 1, "processing": 1, "unknown": 0, "oldest_pending_age_minutes": 30}'::jsonb,
    'Should classify exhausted payment jobs as failed and retryable ones as pending with age'
);

-- ============================================================================
-- CLEANUP
-- ============================================================================

select * from finish();
rollback;

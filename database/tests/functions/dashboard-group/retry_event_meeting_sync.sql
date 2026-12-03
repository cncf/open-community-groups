-- Tests requeueing failed automatic meeting syncs for events and sessions.

-- ============================================================================
-- SETUP
-- ============================================================================

begin;
select plan(17);

-- ============================================================================
-- VARIABLES
-- ============================================================================

\set canceledEventID 'e1000000-0000-0000-0000-000000000001'
\set communityID 'e1000000-0000-0000-0000-000000000002'
\set eventCategoryID 'e1000000-0000-0000-0000-000000000003'
\set failedEventID 'e1000000-0000-0000-0000-000000000004'
\set foreignEventID 'e1000000-0000-0000-0000-000000000005'
\set foreignSessionID 'e1000000-0000-0000-0000-000000000006'
\set groupCategoryID 'e1000000-0000-0000-0000-000000000007'
\set groupID 'e1000000-0000-0000-0000-000000000008'
\set manualEventID 'e1000000-0000-0000-0000-000000000009'
\set missingGroupID 'e1000000-0000-0000-0000-000000000010'
\set missingSessionID 'e1000000-0000-0000-0000-000000000011'
\set noErrorEventID 'e1000000-0000-0000-0000-000000000012'
\set ongoingEventID 'e1000000-0000-0000-0000-000000000013'
\set otherGroupID 'e1000000-0000-0000-0000-000000000014'
\set pendingEventID 'e1000000-0000-0000-0000-000000000015'
\set sessionFailedID 'e1000000-0000-0000-0000-000000000016'
\set sessionManualID 'e1000000-0000-0000-0000-000000000017'
\set sessionNoErrorID 'e1000000-0000-0000-0000-000000000018'
\set sessionPendingID 'e1000000-0000-0000-0000-000000000019'
\set sessionStartedID 'e1000000-0000-0000-0000-000000000020'
\set startedEventID 'e1000000-0000-0000-0000-000000000021'
\set unpublishedEventID 'e1000000-0000-0000-0000-000000000022'

-- ============================================================================
-- SEED DATA
-- ============================================================================

-- Baseline community, categories and groups
select fx_community(:'communityID');
select fx_group_category(:'groupCategoryID', :'communityID');
select fx_event_category(:'eventCategoryID', :'communityID');
select fx_group(:'groupID', :'communityID', :'groupCategoryID');
select fx_group(:'otherGroupID', :'communityID', :'groupCategoryID');

-- Published upcoming event with a failed automatic meeting sync
select fx_event(:'failedEventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'capacity', 100,
    'ends_at', current_timestamp + interval '2 days 2 hours',
    'event_kind_id', 'virtual',
    'meeting_create_attempted_at', '2026-01-01 00:00:00+00'::timestamptz,
    'meeting_error', 'The meeting provider is currently unavailable.',
    'meeting_in_sync', true,
    'meeting_last_provider_host_user', 'event-host@example.com',
    'meeting_next_sync_at', current_timestamp + interval '30 minutes',
    'meeting_provider_id', 'zoom',
    'meeting_requested', true,
    'meeting_sync_attempts', 10,
    'published', true,
    'starts_at', current_timestamp + interval '2 days'
));

-- Published ongoing event hosting upcoming and already-started sessions
select fx_event(:'ongoingEventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'capacity', 100,
    'ends_at', current_timestamp + interval '2 days',
    'event_kind_id', 'virtual',
    'published', true,
    'starts_at', current_timestamp - interval '2 hours'
));

-- Published upcoming event with no recorded meeting error
select fx_event(:'noErrorEventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'capacity', 100,
    'ends_at', current_timestamp + interval '2 days 2 hours',
    'event_kind_id', 'virtual',
    'meeting_in_sync', true,
    'meeting_provider_id', 'zoom',
    'meeting_requested', true,
    'published', true,
    'starts_at', current_timestamp + interval '2 days'
));

-- Published upcoming event whose meeting sync is already pending
select fx_event(:'pendingEventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'capacity', 100,
    'ends_at', current_timestamp + interval '2 days 2 hours',
    'event_kind_id', 'virtual',
    'meeting_error', 'Previous error',
    'meeting_in_sync', false,
    'meeting_provider_id', 'zoom',
    'meeting_requested', true,
    'published', true,
    'starts_at', current_timestamp + interval '2 days'
));

-- Published upcoming event without an automatic meeting request
select fx_event(:'manualEventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'capacity', 100,
    'ends_at', current_timestamp + interval '2 days 2 hours',
    'event_kind_id', 'virtual',
    'meeting_requested', false,
    'published', true,
    'starts_at', current_timestamp + interval '2 days'
));

-- Published event that already started with a failed meeting sync
select fx_event(:'startedEventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'capacity', 100,
    'ends_at', current_timestamp + interval '1 hour',
    'event_kind_id', 'virtual',
    'meeting_error', 'The meeting provider is currently unavailable.',
    'meeting_in_sync', true,
    'meeting_provider_id', 'zoom',
    'meeting_requested', true,
    'published', true,
    'starts_at', current_timestamp - interval '1 hour'
));

-- Unpublished upcoming event with a failed meeting sync
select fx_event(:'unpublishedEventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'capacity', 100,
    'ends_at', current_timestamp + interval '2 days 2 hours',
    'event_kind_id', 'virtual',
    'meeting_error', 'The meeting provider is currently unavailable.',
    'meeting_in_sync', true,
    'meeting_provider_id', 'zoom',
    'meeting_requested', true,
    'published', false,
    'starts_at', current_timestamp + interval '2 days'
));

-- Canceled upcoming event with a failed meeting sync
select fx_event(:'canceledEventID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'canceled', true,
    'capacity', 100,
    'ends_at', current_timestamp + interval '2 days 2 hours',
    'event_kind_id', 'virtual',
    'meeting_error', 'The meeting provider is currently unavailable.',
    'meeting_in_sync', true,
    'meeting_provider_id', 'zoom',
    'meeting_requested', true,
    'published', false,
    'starts_at', current_timestamp + interval '2 days'
));

-- Published event in another group with a session
select fx_event(:'foreignEventID', :'otherGroupID', :'eventCategoryID', jsonb_build_object(
    'capacity', 100,
    'ends_at', current_timestamp + interval '2 days 2 hours',
    'event_kind_id', 'virtual',
    'published', true,
    'starts_at', current_timestamp + interval '2 days'
));

-- Sessions covering retryable and rejected session meeting states
insert into session (
    session_id,
    event_id,
    meeting_sync_attempts,
    name,
    session_kind_id,
    starts_at,
    ends_at,
    meeting_create_attempted_at,
    meeting_error,
    meeting_in_sync,
    meeting_last_provider_host_user,
    meeting_next_sync_at,
    meeting_provider_id,
    meeting_requested
) values
    (
        :'sessionFailedID',
        :'ongoingEventID',
        10,
        'Failed Session',
        'virtual',
        current_timestamp + interval '1 day',
        current_timestamp + interval '1 day 1 hour',
        '2026-01-02 00:00:00+00'::timestamptz,
        'The meeting provider is currently unavailable.',
        true,
        'session-host@example.com',
        current_timestamp + interval '30 minutes',
        'zoom',
        true
    ),
    (
        :'sessionManualID',
        :'ongoingEventID',
        0,
        'Manual Session',
        'virtual',
        current_timestamp + interval '1 day',
        current_timestamp + interval '1 day 1 hour',
        null,
        null,
        null,
        null,
        null,
        null,
        false
    ),
    (
        :'sessionNoErrorID',
        :'ongoingEventID',
        0,
        'Synced Session',
        'virtual',
        current_timestamp + interval '1 day',
        current_timestamp + interval '1 day 1 hour',
        null,
        null,
        true,
        null,
        null,
        'zoom',
        true
    ),
    (
        :'sessionPendingID',
        :'ongoingEventID',
        2,
        'Pending Session',
        'virtual',
        current_timestamp + interval '1 day',
        current_timestamp + interval '1 day 1 hour',
        null,
        null,
        false,
        null,
        null,
        'zoom',
        true
    ),
    (
        :'sessionStartedID',
        :'ongoingEventID',
        10,
        'Started Session',
        'virtual',
        current_timestamp - interval '1 hour',
        current_timestamp + interval '1 hour',
        null,
        'The meeting provider is currently unavailable.',
        true,
        null,
        null,
        'zoom',
        true
    ),
    (
        :'foreignSessionID',
        :'foreignEventID',
        10,
        'Foreign Session',
        'virtual',
        current_timestamp + interval '2 days',
        current_timestamp + interval '2 days 1 hour',
        null,
        'The meeting provider is currently unavailable.',
        true,
        null,
        null,
        'zoom',
        true
    );

-- ============================================================================
-- TESTS
-- ============================================================================

-- Should requeue a failed event meeting sync and preserve adoption tracking
select lives_ok(
    format(
        $$select retry_event_meeting_sync(%L::uuid, %L::uuid)$$,
        :'groupID',
        :'failedEventID'
    ),
    'Should requeue a failed event meeting sync'
);
select results_eq(
    format(
        $$
        select
            meeting_create_attempted_at,
            meeting_error,
            meeting_in_sync,
            meeting_last_provider_host_user,
            meeting_next_sync_at,
            meeting_sync_attempts
        from event
        where event_id = %L::uuid
        $$,
        :'failedEventID'
    ),
    $$
    values (
        '2026-01-01 00:00:00+00'::timestamptz,
        null::text,
        false,
        'event-host@example.com'::text,
        null::timestamptz,
        0
    )
    $$,
    'Should clear event meeting error, reset retry state and preserve adoption metadata'
);

-- Should requeue an upcoming failed session meeting sync even while the parent event is ongoing
select lives_ok(
    format(
        $$select retry_event_meeting_sync(%L::uuid, %L::uuid, %L::uuid)$$,
        :'groupID',
        :'ongoingEventID',
        :'sessionFailedID'
    ),
    'Should requeue an upcoming failed session meeting sync'
);
select results_eq(
    format(
        $$
        select
            meeting_create_attempted_at,
            meeting_error,
            meeting_in_sync,
            meeting_last_provider_host_user,
            meeting_next_sync_at,
            meeting_sync_attempts
        from session
        where session_id = %L::uuid
        $$,
        :'sessionFailedID'
    ),
    $$
    values (
        '2026-01-02 00:00:00+00'::timestamptz,
        null::text,
        false,
        'session-host@example.com'::text,
        null::timestamptz,
        0
    )
    $$,
    'Should clear session meeting error, reset retry state and preserve adoption metadata'
);

-- Should reject retrying an event outside the group
select throws_ok(
    format(
        $$select retry_event_meeting_sync(%L::uuid, %L::uuid)$$,
        :'missingGroupID',
        :'failedEventID'
    ),
    'OCG01',
    'event not found or inactive',
    'Should reject retrying an event outside the group'
);

-- Should reject retrying a canceled event
select throws_ok(
    format(
        $$select retry_event_meeting_sync(%L::uuid, %L::uuid)$$,
        :'groupID',
        :'canceledEventID'
    ),
    'OCG01',
    'event not found or inactive',
    'Should reject retrying a canceled event'
);

-- Should reject retrying an unpublished event
select throws_ok(
    format(
        $$select retry_event_meeting_sync(%L::uuid, %L::uuid)$$,
        :'groupID',
        :'unpublishedEventID'
    ),
    'OCG01',
    'event must be published to retry meeting sync',
    'Should reject retrying an unpublished event'
);

-- Should reject retrying an event without an automatic meeting request
select throws_ok(
    format(
        $$select retry_event_meeting_sync(%L::uuid, %L::uuid)$$,
        :'groupID',
        :'manualEventID'
    ),
    'OCG01',
    'automatic meeting is not requested for this event',
    'Should reject retrying an event without an automatic meeting request'
);

-- Should reject retrying an event that has already started
select throws_ok(
    format(
        $$select retry_event_meeting_sync(%L::uuid, %L::uuid)$$,
        :'groupID',
        :'startedEventID'
    ),
    'OCG01',
    'meeting sync cannot be retried after the event has started',
    'Should reject retrying an event that has already started'
);

-- Should reject retrying an event whose sync is already pending
select throws_ok(
    format(
        $$select retry_event_meeting_sync(%L::uuid, %L::uuid)$$,
        :'groupID',
        :'pendingEventID'
    ),
    'OCG01',
    'meeting sync is already pending',
    'Should reject retrying an event whose sync is already pending'
);

-- Should reject retrying an event without a recorded sync error
select throws_ok(
    format(
        $$select retry_event_meeting_sync(%L::uuid, %L::uuid)$$,
        :'groupID',
        :'noErrorEventID'
    ),
    'OCG01',
    'meeting has no failed sync to retry',
    'Should reject retrying an event without a recorded sync error'
);

-- Should reject retrying a missing session
select throws_ok(
    format(
        $$select retry_event_meeting_sync(%L::uuid, %L::uuid, %L::uuid)$$,
        :'groupID',
        :'ongoingEventID',
        :'missingSessionID'
    ),
    'OCG01',
    'session not found',
    'Should reject retrying a missing session'
);

-- Should reject retrying a session belonging to another event
select throws_ok(
    format(
        $$select retry_event_meeting_sync(%L::uuid, %L::uuid, %L::uuid)$$,
        :'groupID',
        :'ongoingEventID',
        :'foreignSessionID'
    ),
    'OCG01',
    'session not found',
    'Should reject retrying a session belonging to another event'
);

-- Should reject retrying a session without an automatic meeting request
select throws_ok(
    format(
        $$select retry_event_meeting_sync(%L::uuid, %L::uuid, %L::uuid)$$,
        :'groupID',
        :'ongoingEventID',
        :'sessionManualID'
    ),
    'OCG01',
    'automatic meeting is not requested for this session',
    'Should reject retrying a session without an automatic meeting request'
);

-- Should reject retrying a session that has already started
select throws_ok(
    format(
        $$select retry_event_meeting_sync(%L::uuid, %L::uuid, %L::uuid)$$,
        :'groupID',
        :'ongoingEventID',
        :'sessionStartedID'
    ),
    'OCG01',
    'meeting sync cannot be retried after the session has started',
    'Should reject retrying a session that has already started'
);

-- Should reject retrying a session whose sync is already pending
select throws_ok(
    format(
        $$select retry_event_meeting_sync(%L::uuid, %L::uuid, %L::uuid)$$,
        :'groupID',
        :'ongoingEventID',
        :'sessionPendingID'
    ),
    'OCG01',
    'meeting sync is already pending',
    'Should reject retrying a session whose sync is already pending'
);

-- Should reject retrying a session without a recorded sync error
select throws_ok(
    format(
        $$select retry_event_meeting_sync(%L::uuid, %L::uuid, %L::uuid)$$,
        :'groupID',
        :'ongoingEventID',
        :'sessionNoErrorID'
    ),
    'OCG01',
    'meeting has no failed sync to retry',
    'Should reject retrying a session without a recorded sync error'
);

-- ============================================================================
-- CLEANUP
-- ============================================================================

select * from finish();
rollback;

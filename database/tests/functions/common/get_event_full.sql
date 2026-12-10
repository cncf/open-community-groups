-- Tests returning full event information.

-- ============================================================================
-- SETUP
-- ============================================================================

begin;
select plan(32);

-- ============================================================================
-- VARIABLES
-- ============================================================================

\set cfsSubmissionID '0c060000-0000-0000-0000-000000000001'
\set communityID '0c060000-0000-0000-0000-000000000002'
\set eventCategoryID '0c060000-0000-0000-0000-000000000003'
\set eventCommunityLogoFallbackID '0c060000-0000-0000-0000-000000000004'
\set eventExternalNamelessID '0c060000-0000-0000-0000-000000000027'
\set eventGroupLogoFallbackID '0c060000-0000-0000-0000-000000000005'
\set eventID '0c060000-0000-0000-0000-000000000006'
\set eventInactiveGroupID '0c060000-0000-0000-0000-000000000007'
\set eventMeetingDisabledID '0c060000-0000-0000-0000-00000000002d'
\set eventMeetingDisabledNoUrlID '0c060000-0000-0000-0000-00000000002e'
\set eventMeetingMatchingUrlID '0c060000-0000-0000-0000-000000000035'
\set eventMeetingRequestedID '0c060000-0000-0000-0000-00000000002f'
\set eventMeetingUnsetRequestID '0c060000-0000-0000-0000-000000000033'
\set eventPaidID '0c060000-0000-0000-0000-000000000008'
\set eventPurchasedID '0c060000-0000-0000-0000-000000000029'
\set eventRecordingOverrideID '0c060000-0000-0000-0000-000000000009'
\set eventRelatedID '0c060000-0000-0000-0000-00000000000a'
\set eventRefundedID '0c060000-0000-0000-0000-00000000002a'
\set eventSeriesID '0c060000-0000-0000-0000-00000000000b'
\set eventUnpublishedID '0c060000-0000-0000-0000-00000000000c'
\set groupCategoryID '0c060000-0000-0000-0000-00000000000d'
\set groupExternalNamelessID '0c060000-0000-0000-0000-000000000028'
\set groupID '0c060000-0000-0000-0000-00000000000e'
\set groupInactiveID '0c060000-0000-0000-0000-00000000000f'
\set groupNoLogoID '0c060000-0000-0000-0000-000000000010'
\set label1ID '0c060000-0000-0000-0000-000000000011'
\set label2ID '0c060000-0000-0000-0000-000000000012'
\set legacyHost1ID '0c060000-0000-0000-0000-000000000013'
\set legacyHost2ID '0c060000-0000-0000-0000-000000000014'
\set legacySpeaker1ID '0c060000-0000-0000-0000-000000000015'
\set legacySpeaker2ID '0c060000-0000-0000-0000-000000000016'
\set questionID '0c060000-0000-0000-0000-000000000017'
\set session1ID '0c060000-0000-0000-0000-000000000018'
\set session2ID '0c060000-0000-0000-0000-000000000019'
\set session3ID '0c060000-0000-0000-0000-00000000001a'
\set sessionMeetingDisabledID '0c060000-0000-0000-0000-000000000030'
\set sessionMeetingDisabledNoUrlID '0c060000-0000-0000-0000-000000000031'
\set sessionMeetingMatchingUrlID '0c060000-0000-0000-0000-000000000036'
\set sessionMeetingRequestedID '0c060000-0000-0000-0000-000000000032'
\set sessionMeetingUnsetRequestID '0c060000-0000-0000-0000-000000000034'
\set sessionOverrideID '0c060000-0000-0000-0000-00000000001b'
\set sessionProposalID '0c060000-0000-0000-0000-00000000001c'
\set sponsor1ID '0c060000-0000-0000-0000-00000000001d'
\set sponsor2ID '0c060000-0000-0000-0000-00000000001e'
\set ticketDiscountCodeID '0c060000-0000-0000-0000-00000000001f'
\set ticketPriceWindowID '0c060000-0000-0000-0000-000000000020'
\set ticketTypeID '0c060000-0000-0000-0000-000000000021'
\set ticketTypePurchasedID '0c060000-0000-0000-0000-00000000002b'
\set ticketTypeRefundedID '0c060000-0000-0000-0000-00000000002c'
\set unknownCommunityID '0c060000-0000-0000-0000-000000000022'
\set unknownEventID '0c060000-0000-0000-0000-000000000023'
\set user1ID '0c060000-0000-0000-0000-000000000024'
\set user2ID '0c060000-0000-0000-0000-000000000025'
\set user3ID '0c060000-0000-0000-0000-000000000026'

-- ============================================================================
-- SEED DATA
-- ============================================================================

-- Community
select fx_community(:'communityID', jsonb_build_object(
    'ad_banner_link_url', 'https://example.com/ad-banner-link',
    'ad_banner_url', 'https://example.com/ad-banner.png',
    'banner_dark_url', 'https://example.com/banner-dark.png',
    'banner_mobile_dark_url', 'https://example.com/banner-mobile-dark.png',
    'banner_mobile_url', 'https://example.com/banner_mobile.png',
    'banner_url', 'https://example.com/banner.png',
    'display_name', 'Cloud Native Seattle Event Full',
    'logo_dark_url', 'https://example.com/logo-dark.png',
    'logo_url', 'https://example.com/logo.png',
    'name', 'cloud-native-seattle-event-full',
    'og_image_url', 'https://example.com/community-og.png'
));

-- Group category
select fx_group_category(:'groupCategoryID', :'communityID', jsonb_build_object('name', 'Technology'));

-- Event category
select fx_event_category(:'eventCategoryID', :'communityID', jsonb_build_object('name', 'Tech Talks'));

-- Baseline groups
select fx_group(:'groupNoLogoID', :'communityID', :'groupCategoryID');

-- Users
select fx_user(:'user1ID', jsonb_build_object(
    'bio', 'Cloud native community leader',
    'bluesky_url', 'https://bsky.app/profile/sarahchen',
    'company', 'Microsoft',
    'email_verified', false,
    'facebook_url', 'https://facebook.com/sarahchen',
    'github_url', 'https://github.com/sarahchen',
    'linkedin_url', 'https://linkedin.com/in/sarahchen',
    'name', 'Sarah Chen',
    'photo_url', 'https://example.com/sarah.png',
    'provider', jsonb_build_object(
        'linuxfoundation', jsonb_build_object(
            'issuer', 'https://issuer.example.com',
            'subject', 'auth0|sarah',
            'username', 'sarah-lf'
        )
    ),
    'title', 'Principal Engineer',
    'twitter_url', 'https://twitter.com/sarahchen',
    'username', 'sarah-host',
    'website_url', 'https://sarahchen.dev'
));
select fx_user(:'user2ID', jsonb_build_object(
    'bio', 'Event organizer and speaker',
    'bluesky_url', 'https://bsky.app/profile/mikerod',
    'company', 'AWS',
    'email_verified', false,
    'facebook_url', 'https://facebook.com/mikerod',
    'github_url', 'https://github.com/mikerod',
    'linkedin_url', 'https://linkedin.com/in/mikerod',
    'name', 'Mike Rodriguez',
    'photo_url', 'https://example.com/mike.png',
    'provider', jsonb_build_object('github', jsonb_build_object('username', 'mike-gh')),
    'title', 'Solutions Architect',
    'twitter_url', 'https://twitter.com/mikerod',
    'username', 'mike-organizer',
    'website_url', 'https://mikerodriguez.io'
));
select fx_user(:'user3ID', jsonb_build_object(
    'bio', 'Kubernetes expert and speaker',
    'bluesky_url', 'https://bsky.app/profile/alexthompson',
    'company', 'Google',
    'email_verified', false,
    'github_url', 'https://github.com/alexthompson',
    'linkedin_url', 'https://linkedin.com/in/alexthompson',
    'name', 'Alex Thompson',
    'photo_url', 'https://example.com/alex.png',
    'title', 'Staff Engineer',
    'username', 'alex-speaker'
));

-- Group
insert into "group" (
    group_id,
    community_id,
    group_category_id,
    name,
    slug,

    active,
    city,
    country_code,
    country_name,
    created_at,
    external_payments_seller_display_name,
    location,
    logo_dark_url,
    logo_url,
    og_image_url,
    payment_recipient,
    state
) values (
    :'groupID',
    :'communityID',
    :'groupCategoryID',
    'Seattle Kubernetes Meetup',
    'abc1234',

    true,
    'New York',
    'US',
    'United States',
    '2024-03-01 10:00:00+00',
    'Seattle External Payee Co',
    ST_SetSRID(ST_MakePoint(-73.935242, 40.730610), 4326),  -- New York coordinates
    'https://example.com/group-logo-dark.png',
    'https://example.com/group-logo.png',
    'https://example.com/group-og.png',
    jsonb_build_object(
        'provider', 'stripe',
        'recipient_id', 'acct_event_full',
        'seller_display_name', 'Seattle Fiscal Sponsor'
    ),
    'NY'
);

-- Group with a fiscal sponsor but no external payee legal name
select fx_group(:'groupExternalNamelessID', :'communityID', :'groupCategoryID', jsonb_build_object(
    'payment_recipient', '{"provider": "stripe", "recipient_id": "acct_nameless", "seller_display_name": "Nameless Fiscal Sponsor"}'::jsonb
));

-- Group (inactive)
select fx_group(:'groupInactiveID', :'communityID', :'groupCategoryID', jsonb_build_object('active', false));

-- Event series linking the occurrences
select fx_event_series(:'eventSeriesID', :'groupID');

-- Event whose manual join URL matches its linked meeting
insert into event (
    event_id,
    name,
    slug,
    description,
    description_short,
    timezone,
    event_category_id,
    event_kind_id,
    group_id,
    published,
    published_at,
    canceled,
    starts_at,
    ends_at,
    tags,
    venue_name,
    venue_address,
    venue_city,
    venue_country_code,
    venue_country_name,
    venue_state_code,
    venue_state_name,
    venue_zip_code,
    logo_dark_url,
    logo_url,
    banner_dark_url,
    banner_mobile_dark_url,
    banner_mobile_url,
    banner_url,
    capacity,
    meeting_in_sync,
    meeting_join_instructions,
    location,
    meeting_join_url,
    meeting_recording_published,
    meeting_recording_url,
    meeting_requested,
    luma_url,
    meetup_url,
    photos_urls,
    created_at,

    event_series_id,
    external_payment_instructions,
    external_payment_url,
    external_payment_window_hours
) values (
    :'eventID',
    'KubeCon Seattle 2024',
    'def5678',
    'Annual Kubernetes conference featuring workshops, talks, and hands-on sessions with industry experts from across the cloud native ecosystem',
    'Annual Kubernetes conference',
    'America/New_York',
    :'eventCategoryID',
    'hybrid',
    :'groupID',
    true,
    '2024-05-01 12:00:00+00',
    false,
    '2024-06-15 08:00:00+00',
    '2024-06-16 17:00:00+00',
    array['technology', 'conference', 'workshops'],
    'Convention Center',
    '123 Main St',
    'New York',
    'US',
    'United States',
    'NY',
    'New York',
    '10001',
    'https://example.com/event-logo-dark.png',
    'https://example.com/event-logo.png',
    'https://example.com/event-banner-dark.png',
    'https://example.com/event-banner-mobile-dark.png',
    'https://example.com/event-banner-mobile.png',
    'https://example.com/event-banner.png',
    500,
    true,
    'Use your registration name when joining.',
    ST_SetSRID(
        ST_MakePoint(-122.3321, 47.6062),
        4326
    ),  -- Seattle coordinates (different from group)
    'https://meeting.example.com/event',
    true,
    null,
    false,
    'https://luma.com/event123',
    'https://meetup.com/event123',
    array['https://example.com/photo1.jpg', 'https://example.com/photo2.jpg'],
    '2024-04-01 10:00:00+00',

    :'eventSeriesID',
    'Use the purchase ID as the transfer reference.',
    'https://pay.example.test/event',
    72
);

-- Related event in the same series
select fx_event(:'eventRelatedID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'event_kind_id', 'hybrid',
    'event_series_id', :'eventSeriesID',
    'timezone', 'America/New_York'
));

-- Event (unpublished)
insert into event (
    event_id,
    name,
    slug,
    description,
    event_kind_id,
    event_category_id,
    group_id,
    published,
    starts_at,
    timezone,
    legacy_id,
    registration_ends_at,
    registration_starts_at,
    registration_questions
) values (
    :'eventUnpublishedID',
    'Draft Workshop',
    'ghi9abc',
    'A draft workshop that is not yet published',
    'virtual',
    :'eventCategoryID',
    :'groupID',
    false,
    '2024-07-15 09:00:00+00',
    'America/New_York',
    1234,
    '2024-07-14 09:00:00+00',
    '2024-07-01 09:00:00+00',
    format(
        '[{"id": "%s", "kind": "free-text", "prompt": "Question", "required": true, "options": []}]',
        :'questionID'
    )::jsonb
);

-- Event labels
insert into event_label (event_label_id, event_id, name, color)
values
    (:'label1ID', :'eventID', 'track / ai + ml', '#DBEAFE'),
    (:'label2ID', :'eventID', 'track / web', '#FEE2E2');

-- Event with automatic recording overrides
insert into event (
    event_id,
    name,
    slug,
    description,
    timezone,
    event_category_id,
    event_kind_id,
    group_id,
    published,
    starts_at,
    ends_at,
    capacity,
    meeting_in_sync,
    meeting_provider_id,
    meeting_recording_published,
    meeting_recording_url,
    meeting_requested
) values (
    :'eventRecordingOverrideID',
    'KubeCon Seattle 2024 Recording Override',
    'kubecon-seattle-2024-recording-override',
    'An event used to verify organizer recording overrides take priority',
    'America/New_York',
    :'eventCategoryID',
    'virtual',
    :'groupID',
    true,
    '2024-06-18 09:00:00+00',
    '2024-06-18 11:00:00+00',
    100,
    true,
    'zoom',
    true,
    'https://youtube.com/watch?v=event-override',
    true
);

-- Event whose disabled meeting awaits deletion and has a manual link
insert into event (
    event_id,
    description,
    event_category_id,
    event_kind_id,
    group_id,
    name,
    slug,
    timezone,

    capacity,
    ends_at,
    meeting_in_sync,
    meeting_join_url,
    meeting_provider_id,
    meeting_requested,
    published,
    starts_at
) values (
    :'eventMeetingDisabledID',
    'An event used to verify the projected meeting join URL',
    :'eventCategoryID',
    'virtual',
    :'groupID',
    'Disabled Meeting Event',
    'event-full-meeting-disabled',
    'America/New_York',

    100,
    '2024-06-21 11:00:00+00',
    false,
    'https://meet.example.com/manual-event',
    'zoom',
    false,
    true,
    '2024-06-21 09:00:00+00'
);

-- Event whose disabled meeting awaits deletion without a manual link
insert into event (
    event_id,
    description,
    event_category_id,
    event_kind_id,
    group_id,
    name,
    slug,
    timezone,

    capacity,
    ends_at,
    meeting_in_sync,
    meeting_join_url,
    meeting_provider_id,
    meeting_requested,
    published,
    starts_at
) values (
    :'eventMeetingDisabledNoUrlID',
    'An event used to verify the projected meeting join URL',
    :'eventCategoryID',
    'virtual',
    :'groupID',
    'Disabled Meeting Without Link Event',
    'event-full-meeting-disabled-no-url',
    'America/New_York',

    100,
    '2024-06-22 11:00:00+00',
    false,
    null,
    'zoom',
    false,
    true,
    '2024-06-22 09:00:00+00'
);

-- Event whose disabled meeting was kept because its manual link is the provider link
insert into event (
    event_id,
    description,
    event_category_id,
    event_kind_id,
    group_id,
    name,
    slug,
    timezone,

    capacity,
    ends_at,
    meeting_in_sync,
    meeting_join_url,
    meeting_provider_id,
    meeting_requested,
    published,
    starts_at
) values (
    :'eventMeetingMatchingUrlID',
    'An event used to verify the projected meeting password',
    :'eventCategoryID',
    'virtual',
    :'groupID',
    'Matching Meeting Link Event',
    'event-full-meeting-matching-url',
    'America/New_York',

    100,
    '2024-06-24 11:00:00+00',
    null,
    'https://meeting.example.com/matching-url-event',
    'zoom',
    false,
    true,
    '2024-06-24 09:00:00+00'
);

-- Event with a requested meeting
insert into event (
    event_id,
    description,
    event_category_id,
    event_kind_id,
    group_id,
    name,
    slug,
    timezone,

    capacity,
    ends_at,
    meeting_in_sync,
    meeting_join_url,
    meeting_provider_id,
    meeting_requested,
    published,
    starts_at
) values (
    :'eventMeetingRequestedID',
    'An event used to verify the projected meeting join URL',
    :'eventCategoryID',
    'virtual',
    :'groupID',
    'Requested Meeting Event',
    'event-full-meeting-requested',
    'America/New_York',

    100,
    '2024-06-19 11:00:00+00',
    true,
    null,
    'zoom',
    true,
    true,
    '2024-06-19 09:00:00+00'
);

-- Event whose meeting with an unset request awaits deletion and has a manual link
insert into event (
    event_id,
    description,
    event_category_id,
    event_kind_id,
    group_id,
    name,
    slug,
    timezone,

    capacity,
    ends_at,
    meeting_in_sync,
    meeting_join_url,
    meeting_provider_id,
    meeting_requested,
    published,
    starts_at
) values (
    :'eventMeetingUnsetRequestID',
    'An event used to verify the projected meeting join URL',
    :'eventCategoryID',
    'virtual',
    :'groupID',
    'Unset Meeting Request Event',
    'event-full-meeting-unset-request',
    'America/New_York',

    100,
    '2024-06-23 11:00:00+00',
    false,
    'https://meet.example.com/manual-unset-request-event',
    'zoom',
    null,
    true,
    '2024-06-23 09:00:00+00'
);

-- Session proposal linked to a session
insert into session_proposal (
    session_proposal_id,
    created_at,
    description,
    duration,
    session_proposal_level_id,
    title,
    user_id,

    co_speaker_user_id
) values (
    :'sessionProposalID',
    '2024-04-20 10:00:00+00',
    'Proposal description for breakfast and registration details',
    make_interval(mins => 45),
    'beginner',
    'Breakfast & Registration',
    :'user1ID',

    :'user2ID'
);

-- CFS submission linked to the session proposal
insert into cfs_submission (
    cfs_submission_id,
    event_id,
    session_proposal_id,
    status_id
) values (
    :'cfsSubmissionID',
    :'eventID',
    :'sessionProposalID',
    'approved'
);

-- Submission label that differs from the linked session label
insert into cfs_submission_label (cfs_submission_id, event_label_id)
values (:'cfsSubmissionID', :'label2ID');

-- Event Host
insert into event_host (event_id, user_id)
values (:'eventID', :'user1ID');

-- Event Speakers
insert into event_speaker (event_id, user_id, featured)
values
    (:'eventID', :'user1ID', false),
    (:'eventID', :'user3ID', true),
    (:'eventID', :'user2ID', false);

-- Event Attendee
insert into event_attendee (event_id, user_id, status, checked_in, checked_in_at, created_at)
values
    (:'eventID', :'user1ID', 'confirmed', true, '2024-01-01 00:00:00', '2024-01-01 00:00:00'),
    (:'eventID', :'user2ID', 'confirmed', false, null, '2024-01-01 00:00:00'),
    (:'eventID', :'user3ID', 'invitation-pending', false, null, '2024-01-01 00:00:00');

-- Event attendee with registration answers for questionnaire lock checks
insert into event_attendee (event_id, user_id, status, registration_answers)
values (
    :'eventUnpublishedID',
    :'user3ID',
    'confirmed',
    format(
        '{"answers": [{"question_id": "%s", "value": "Answer"}]}',
        :'questionID'
    )::jsonb
);

-- Group Team
insert into group_team (group_id, user_id, role, accepted, "order")
values (:'groupID', :'user2ID', 'admin', true, 1);

-- Event Organizers
insert into event_organizer (event_id, user_id, "order")
values (:'eventID', :'user2ID', 1);

-- Session
insert into session (
    session_id,
    event_id,
    name,
    description,
    cfs_submission_id,
    session_kind_id,
    starts_at,
    ends_at,
    location,
    meeting_in_sync,
    meeting_join_instructions,
    meeting_join_url,
    meeting_provider_id,
    meeting_recording_published,
    meeting_recording_url,
    meeting_requested
) values (
    :'session1ID',
    :'eventID',
    'Opening Keynote: The Future of Cloud Native',
    'Welcome keynote exploring the evolving landscape of cloud native technologies',
    null,
    'in-person',
    '2024-06-15 09:00:00+00',
    '2024-06-15 10:00:00+00',
    'Main Hall',
    null,
    'Join five minutes early for the speaker Q&A.',
    'https://stream.example.com/session1',
    null,
    true,
    'https://youtube.com/watch?v=session1',
    false
),
(
    :'session2ID',
    :'eventID',
    'Workshop: Kubernetes Security Best Practices',
    'Hands-on workshop covering security fundamentals for Kubernetes deployments',
    null,
    'virtual',
    '2024-06-16 10:30:00+00',
    '2024-06-16 11:30:00+00',
    'Room A',
    true,
    null,
    null,
    'zoom',
    true,
    null,
    true
);

-- Additional session on the same day to verify sorting within the day
insert into session (
    session_id,
    event_id,
    name,
    description,
    cfs_submission_id,
    session_kind_id,
    starts_at,
    ends_at,
    location,
    meeting_in_sync,
    meeting_join_url,
    meeting_provider_id,
    meeting_recording_url,
    meeting_requested
) values (
    :'session3ID',
    :'eventID',
    'Breakfast & Registration',
    null,
    :'cfsSubmissionID',
    'in-person',
    '2024-06-15 08:00:00+00',
    '2024-06-15 08:45:00+00',
    'Lobby',
    null,
    null,
    null,
    null,
    false
);

-- Session with automatic recording override
insert into session (
    session_id,
    event_id,
    name,
    description,
    session_kind_id,
    starts_at,
    ends_at,
    meeting_in_sync,
    meeting_provider_id,
    meeting_recording_published,
    meeting_recording_url,
    meeting_requested
) values (
    :'sessionOverrideID',
    :'eventRecordingOverrideID',
    'Recording Override Session',
    'A session used to verify organizer recording overrides take priority',
    'virtual',
    '2024-06-18 10:00:00+00',
    '2024-06-18 11:00:00+00',
    true,
    'zoom',
    true,
    'https://youtube.com/watch?v=session2-override',
    true
);

-- Session whose disabled meeting awaits deletion and has a manual link
insert into session (
    session_id,
    event_id,
    name,
    session_kind_id,
    starts_at,

    ends_at,
    meeting_in_sync,
    meeting_join_url,
    meeting_provider_id,
    meeting_requested
) values (
    :'sessionMeetingDisabledID',
    :'eventMeetingDisabledID',
    'Disabled Meeting Session',
    'virtual',
    '2024-06-21 09:30:00+00',

    '2024-06-21 10:30:00+00',
    false,
    'https://meet.example.com/manual-session',
    'zoom',
    false
);

-- Session whose disabled meeting awaits deletion without a manual link
insert into session (
    session_id,
    event_id,
    name,
    session_kind_id,
    starts_at,

    ends_at,
    meeting_in_sync,
    meeting_join_url,
    meeting_provider_id,
    meeting_requested
) values (
    :'sessionMeetingDisabledNoUrlID',
    :'eventMeetingDisabledNoUrlID',
    'Disabled Meeting Without Link Session',
    'virtual',
    '2024-06-22 09:30:00+00',

    '2024-06-22 10:30:00+00',
    false,
    null,
    'zoom',
    false
);

-- Session whose disabled meeting was kept because its manual link is the provider link
insert into session (
    session_id,
    event_id,
    name,
    session_kind_id,
    starts_at,

    ends_at,
    meeting_in_sync,
    meeting_join_url,
    meeting_provider_id,
    meeting_requested
) values (
    :'sessionMeetingMatchingUrlID',
    :'eventMeetingMatchingUrlID',
    'Matching Meeting Link Session',
    'virtual',
    '2024-06-24 09:30:00+00',

    '2024-06-24 10:30:00+00',
    null,
    'https://meeting.example.com/matching-url-session',
    'zoom',
    false
);

-- Session with a requested meeting
insert into session (
    session_id,
    event_id,
    name,
    session_kind_id,
    starts_at,

    ends_at,
    meeting_in_sync,
    meeting_join_url,
    meeting_provider_id,
    meeting_requested
) values (
    :'sessionMeetingRequestedID',
    :'eventMeetingRequestedID',
    'Requested Meeting Session',
    'virtual',
    '2024-06-19 09:30:00+00',

    '2024-06-19 10:30:00+00',
    true,
    null,
    'zoom',
    true
);

-- Session whose meeting with an unset request awaits deletion and has a manual link
insert into session (
    session_id,
    event_id,
    name,
    session_kind_id,
    starts_at,

    ends_at,
    meeting_in_sync,
    meeting_join_url,
    meeting_provider_id,
    meeting_requested
) values (
    :'sessionMeetingUnsetRequestID',
    :'eventMeetingUnsetRequestID',
    'Unset Meeting Request Session',
    'virtual',
    '2024-06-23 09:30:00+00',

    '2024-06-23 10:30:00+00',
    false,
    'https://meet.example.com/manual-unset-request-session',
    'zoom',
    null
);

-- Link meeting to event
insert into meeting (
    event_id,
    join_url,
    meeting_provider_id,
    password,
    provider_meeting_id,
    recording_urls
) values (
    :'eventID',
    'https://meeting.example.com/event',
    'zoom',
    'event-secret',
    'meeting-event-001',
    array[
        'https://meeting.example.com/event-recording',
        'https://meeting.example.com/event-recording-late-joiner'
    ]::text[]
);

-- Link meeting to session
insert into meeting (
    join_url,
    meeting_provider_id,
    password,
    provider_meeting_id,
    recording_urls,
    session_id
) values (
    'https://meeting.example.com/session2',
    'zoom',
    'session-secret',
    'meeting-session2-001',
    array[
        'https://meeting.example.com/session2-recording',
        'https://meeting.example.com/session2-recording-early-joiner'
    ]::text[],
    :'session2ID'
);

-- Link meeting to event with automatic recording override
insert into meeting (
    event_id,
    join_url,
    meeting_provider_id,
    password,
    provider_meeting_id,
    recording_urls
) values (
    :'eventRecordingOverrideID',
    'https://meeting.example.com/event-override',
    'zoom',
    'event-override-secret',
    'meeting-event-override-001',
    array[
        'https://meeting.example.com/event-override-recording',
        'https://meeting.example.com/event-override-recording-late-joiner'
    ]::text[]
);

-- Link meeting to session with automatic recording override
insert into meeting (
    join_url,
    meeting_provider_id,
    password,
    provider_meeting_id,
    recording_urls,
    session_id
) values (
    'https://meeting.example.com/session-override',
    'zoom',
    'session-override-secret',
    'meeting-session-override-001',
    array[
        'https://meeting.example.com/session-override-recording',
        'https://meeting.example.com/session-override-recording-early-joiner'
    ]::text[],
    :'sessionOverrideID'
);

-- Provider meeting of the event awaiting meeting deletion with a manual link
insert into meeting (
    event_id,
    join_url,
    meeting_provider_id,
    password,
    provider_meeting_id
) values (
    :'eventMeetingDisabledID',
    'https://meeting.example.com/disabled-event',
    'zoom',
    'meeting-disabled-event-001-secret',
    'meeting-disabled-event-001'
);

-- Provider meeting of the event awaiting meeting deletion without a manual link
insert into meeting (
    event_id,
    join_url,
    meeting_provider_id,
    password,
    provider_meeting_id
) values (
    :'eventMeetingDisabledNoUrlID',
    'https://meeting.example.com/disabled-no-url-event',
    'zoom',
    'meeting-disabled-no-url-event-001-secret',
    'meeting-disabled-no-url-event-001'
);

-- Provider meeting of the event whose manual link is the provider link
insert into meeting (
    event_id,
    join_url,
    meeting_provider_id,
    password,
    provider_meeting_id
) values (
    :'eventMeetingMatchingUrlID',
    'https://meeting.example.com/matching-url-event',
    'zoom',
    'meeting-matching-url-event-001-secret',
    'meeting-matching-url-event-001'
);

-- Provider meeting of the event with a requested meeting
insert into meeting (
    event_id,
    join_url,
    meeting_provider_id,
    password,
    provider_meeting_id
) values (
    :'eventMeetingRequestedID',
    'https://meeting.example.com/requested-event',
    'zoom',
    'meeting-requested-event-001-secret',
    'meeting-requested-event-001'
);

-- Provider meeting of the event with an unset meeting request awaiting deletion
insert into meeting (
    event_id,
    join_url,
    meeting_provider_id,
    password,
    provider_meeting_id
) values (
    :'eventMeetingUnsetRequestID',
    'https://meeting.example.com/unset-request-event',
    'zoom',
    'meeting-unset-request-event-001-secret',
    'meeting-unset-request-event-001'
);

-- Provider meeting of the session awaiting meeting deletion with a manual link
insert into meeting (
    join_url,
    meeting_provider_id,
    password,
    provider_meeting_id,
    session_id
) values (
    'https://meeting.example.com/disabled-session',
    'zoom',
    'meeting-disabled-session-001-secret',
    'meeting-disabled-session-001',
    :'sessionMeetingDisabledID'
);

-- Provider meeting of the session awaiting meeting deletion without a manual link
insert into meeting (
    join_url,
    meeting_provider_id,
    password,
    provider_meeting_id,
    session_id
) values (
    'https://meeting.example.com/disabled-no-url-session',
    'zoom',
    'meeting-disabled-no-url-session-001-secret',
    'meeting-disabled-no-url-session-001',
    :'sessionMeetingDisabledNoUrlID'
);

-- Provider meeting of the session whose manual link is the provider link
insert into meeting (
    join_url,
    meeting_provider_id,
    password,
    provider_meeting_id,
    session_id
) values (
    'https://meeting.example.com/matching-url-session',
    'zoom',
    'meeting-matching-url-session-001-secret',
    'meeting-matching-url-session-001',
    :'sessionMeetingMatchingUrlID'
);

-- Provider meeting of the session with a requested meeting
insert into meeting (
    join_url,
    meeting_provider_id,
    password,
    provider_meeting_id,
    session_id
) values (
    'https://meeting.example.com/requested-session',
    'zoom',
    'meeting-requested-session-001-secret',
    'meeting-requested-session-001',
    :'sessionMeetingRequestedID'
);

-- Provider meeting of the session with an unset meeting request awaiting deletion
insert into meeting (
    join_url,
    meeting_provider_id,
    password,
    provider_meeting_id,
    session_id
) values (
    'https://meeting.example.com/unset-request-session',
    'zoom',
    'meeting-unset-request-session-001-secret',
    'meeting-unset-request-session-001',
    :'sessionMeetingUnsetRequestID'
);

-- Label of the session linked to the CFS submission
insert into session_label (event_label_id, session_id)
values (:'label1ID', :'session3ID');

-- Session Speakers
insert into session_speaker (session_id, user_id, featured)
values
    (:'session1ID', :'user1ID', false),
    (:'session1ID', :'user3ID', true);

-- Group Sponsors
insert into group_sponsor (
    group_sponsor_id,
    group_id,
    name,
    logo_url,
    website_url
) values (
    :'sponsor1ID',
    :'groupID',
    'CloudInc',
    'https://example.com/cloudinc.png',
    null
), (
    :'sponsor2ID',
    :'groupID',
    'TechCorp',
    'https://example.com/techcorp.png',
    'https://techcorp.com'
);

-- Event Sponsors (linking group sponsors to event)
insert into event_sponsor (event_id, group_sponsor_id, level)
values
    (:'eventID', :'sponsor1ID', 'Silver'),
    (:'eventID', :'sponsor2ID', 'Gold');

-- Legacy Event Hosts
insert into legacy_event_host (
    legacy_event_host_id,
    event_id,
    name,
    bio,
    title,
    photo_url
) values (
    :'legacyHost1ID',
    :'eventID',
    'Ada Lovelace (Legacy)',
    'Pioneer of computing and analytics',
    'Mathematician',
    'https://example.com/ada.png'
), (
    :'legacyHost2ID',
    :'eventID',
    'Bruno Díaz (Legacy)',
    'Cloud native advocate and speaker',
    'Engineer',
    'https://example.com/bruno.png'
);

-- Legacy Event Speakers
insert into legacy_event_speaker (
    legacy_event_speaker_id,
    event_id,
    name,
    bio,
    title,
    photo_url
) values (
    :'legacySpeaker1ID',
    :'eventID',
    'Carol Speaker (Legacy)',
    'Distributed systems researcher and speaker',
    'Researcher',
    'https://example.com/carol.png'
), (
    :'legacySpeaker2ID',
    :'eventID',
    'Diego Speaker (Legacy)',
    'Kubernetes contributor and speaker',
    'Engineer',
    'https://example.com/diego.png'
);

-- Event (inactive group)
select fx_event(:'eventInactiveGroupID', :'groupInactiveID', :'eventCategoryID', jsonb_build_object(
    'event_kind_id', 'virtual',
    'name', 'Legacy Event',
    'published', true,
    'starts_at', '2024-08-15 09:00:00+00',
    'timezone', 'America/New_York'
));

-- Event with no logo for group-logo fallback checks
select fx_event(:'eventGroupLogoFallbackID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'event_kind_id', 'virtual',
    'published', true,
    'starts_at', '2024-09-15 09:00:00+00',
    'timezone', 'America/New_York'
));

-- Event with no logo for community-logo fallback checks
select fx_event(:'eventCommunityLogoFallbackID', :'groupNoLogoID', :'eventCategoryID', jsonb_build_object(
    'event_kind_id', 'virtual',
    'published', true,
    'starts_at', '2024-10-15 09:00:00+00',
    'timezone', 'America/New_York'
));

-- External-rail event whose group lacks the external payee legal name
select fx_event(:'eventExternalNamelessID', :'groupExternalNamelessID', :'eventCategoryID', jsonb_build_object(
    'event_kind_id', 'in-person',
    'external_payment_url', 'https://pay.example.test/nameless',
    'published', true,
    'starts_at', '2024-11-15 09:00:00+00',
    'timezone', 'America/New_York'
));

-- Ticketed event for normalized payment payload checks
select fx_event(:'eventPaidID', :'groupID', :'eventCategoryID', jsonb_build_object(
    'event_kind_id', 'virtual',
    'payment_currency_code', 'USD',
    'published', true,
    'starts_at', '2024-06-20 09:00:00+00',
    'timezone', 'America/New_York'
));

-- Ticketed event with a completed purchase
select fx_event(:'eventPurchasedID', :'groupID', :'eventCategoryID');

-- Ticketed event with only a refunded purchase
select fx_event(:'eventRefundedID', :'groupID', :'eventCategoryID');

-- Paid event organizers for order checks
insert into event_organizer (event_id, user_id, "order")
values
    (:'eventPaidID', :'user1ID', 1),
    (:'eventPaidID', :'user2ID', 2),
    (:'eventPaidID', :'user3ID', null);

-- Event discount code
insert into event_discount_code (
    event_discount_code_id,
    amount_minor,
    code,
    event_id,
    kind,
    title
) values (
    :'ticketDiscountCodeID',
    500,
    'SAVE5',
    :'eventPaidID',
    'fixed_amount',
    'Launch discount'
);

-- Event ticket type
select fx_event_ticket_type(:'ticketTypeID', :'eventPaidID', jsonb_build_object(
    'seats_total', 25,
    'title', 'General admission'
));

-- Ticket type of the event with a completed purchase
select fx_event_ticket_type(:'ticketTypePurchasedID', :'eventPurchasedID');

-- Ticket type of the event with only a refunded purchase
select fx_event_ticket_type(:'ticketTypeRefundedID', :'eventRefundedID');

-- Completed purchase of the purchased event
insert into event_purchase (
    amount_minor,
    event_id,
    event_ticket_type_id,
    status,
    ticket_title,
    user_id
) values (
    0,
    :'eventPurchasedID',
    :'ticketTypePurchasedID',
    'completed',
    'Purchased pass',
    :'user1ID'
);

-- Refunded purchase of the refunded event
insert into event_purchase (
    amount_minor,
    event_id,
    event_ticket_type_id,
    status,
    ticket_title,
    user_id
) values (
    0,
    :'eventRefundedID',
    :'ticketTypeRefundedID',
    'refunded',
    'Refunded pass',
    :'user1ID'
);

-- Event ticket price window
select fx_event_ticket_price_window(:'ticketPriceWindowID', :'ticketTypeID', jsonb_build_object('amount_minor', 2500));

-- ============================================================================
-- TESTS
-- ============================================================================

-- Should cache a generic plan per connection
select is(
    (
        select
            l.lanname = 'plpgsql'
            and p.proconfig = array['plan_cache_mode=force_generic_plan']
            and p.provolatile = 's'
        from pg_proc p
        join pg_language l on l.oid = p.prolang
        where p.oid = 'get_event_full(uuid, uuid, uuid)'::regprocedure
    ),
    true,
    'Should cache a generic plan per connection'
);

-- Should return complete event JSON
select is(
    get_event_full(
        :'communityID'::uuid,
        :'groupID'::uuid,
        :'eventID'::uuid
    )::jsonb,
    '{
        "canceled": false,
        "category_name": "Tech Talks",
        "cohosts": [],
        "created_at": 1711965600,
        "description": "Annual Kubernetes conference featuring workshops, talks, and hands-on sessions with industry experts from across the cloud native ecosystem",
        "event_id": "0c060000-0000-0000-0000-000000000006",
        "event_reminder_enabled": true,
        "has_registration_questions": false,
        "has_related_events": true,
        "has_ticket_purchases": false,
        "has_ticket_types": false,
        "kind": "hybrid",
        "labels": [
            {
                "color": "#DBEAFE",
                "event_label_id": "0c060000-0000-0000-0000-000000000011",
                "name": "track / ai + ml"
            },
            {
                "color": "#FEE2E2",
                "event_label_id": "0c060000-0000-0000-0000-000000000012",
                "name": "track / web"
            }
        ],
        "name": "KubeCon Seattle 2024",
        "published": true,
        "slug": "def5678",
        "test_event": false,
        "timezone": "America/New_York",
        "attendee_approval_required": false,
        "attendee_count": 2,
        "banner_dark_url": "https://example.com/event-banner-dark.png",
        "banner_mobile_dark_url": "https://example.com/event-banner-mobile-dark.png",
        "banner_mobile_url": "https://example.com/event-banner-mobile.png",
        "banner_url": "https://example.com/event-banner.png",
        "capacity": 500,
        "custom_logo_dark_url": "https://example.com/event-logo-dark.png",
        "custom_logo_url": "https://example.com/event-logo.png",
        "description_short": "Annual Kubernetes conference",
        "ends_at": 1718557200,
        "event_series_id": "0c060000-0000-0000-0000-00000000000b",
        "external_payment_instructions": "Use the purchase ID as the transfer reference.",
        "external_payment_url": "https://pay.example.test/event",
        "external_payment_window_hours": 72,
        "latitude": 47.6062,
        "logo_dark_url": "https://example.com/event-logo-dark.png",
        "logo_url": "https://example.com/event-logo.png",
        "longitude": -122.3321,
        "luma_url": "https://luma.com/event123",
        "meeting_in_sync": true,
        "meeting_join_instructions": "Use your registration name when joining.",
        "meeting_password": "event-secret",
        "meeting_requested": false,
        "meeting_join_url": "https://meeting.example.com/event",
        "meeting_recording_published": true,
        "meeting_recording_raw_urls": [
            "https://meeting.example.com/event-recording",
            "https://meeting.example.com/event-recording-late-joiner"
        ],
        "meeting_recording_requested": true,
        "meetup_url": "https://meetup.com/event123",
        "photos_urls": ["https://example.com/photo1.jpg", "https://example.com/photo2.jpg"],
        "published_at": 1714564800,
        "registration_questions": [],
        "registration_questions_locked": false,
        "starts_at": 1718438400,
        "tags": ["technology", "conference", "workshops"],
        "manual_tax_rate_ids": [],
        "tax_behavior": "inclusive",
        "tax_calculation_mode": "automatic",
        "venue_address": "123 Main St",
        "venue_city": "New York",
        "venue_country_code": "US",
        "venue_country_name": "United States",
        "venue_name": "Convention Center",
        "venue_state_code": "NY",
        "venue_state_name": "New York",
        "venue_zip_code": "10001",
        "remaining_capacity": 498,
        "seller_display_name": "Seattle External Payee Co",
        "waitlist_count": 0,
        "waitlist_enabled": false,
        "community": {
            "banner_mobile_url": "https://example.com/banner_mobile.png",
            "banner_url": "https://example.com/banner.png",
            "community_id": "0c060000-0000-0000-0000-000000000002",
            "display_name": "Cloud Native Seattle Event Full",
            "logo_url": "https://example.com/logo.png",
            "name": "cloud-native-seattle-event-full",
            "ad_banner_link_url": "https://example.com/ad-banner-link",
            "ad_banner_url": "https://example.com/ad-banner.png",
            "banner_dark_url": "https://example.com/banner-dark.png",
            "banner_mobile_dark_url": "https://example.com/banner-mobile-dark.png",
            "logo_dark_url": "https://example.com/logo-dark.png",
            "og_image_url": "https://example.com/community-og.png"
        },
        "group": {
            "city": "New York",
            "name": "Seattle Kubernetes Meetup",
            "slug": "abc1234",
            "state": "NY",
            "active": true,
            "category": {
                "group_category_id": "0c060000-0000-0000-0000-00000000000d",
                "name": "Technology",
                "normalized_name": "technology"
            },
            "community_display_name": "Cloud Native Seattle Event Full",
            "community_name": "cloud-native-seattle-event-full",
            "group_id": "0c060000-0000-0000-0000-00000000000e",
            "latitude": 40.73061,
            "logo_dark_url": "https://example.com/group-logo-dark.png",
            "logo_url": "https://example.com/group-logo.png",
            "longitude": -73.935242,
            "og_image_url": "https://example.com/group-og.png",
            "created_at": 1709287200,
            "country_code": "US",
            "country_name": "United States"
        },
        "hosts": [
            {
                "user_id": "0c060000-0000-0000-0000-000000000024",
                "username": "sarah-host",
                "bio": "Cloud native community leader",
                "bluesky_url": "https://bsky.app/profile/sarahchen",
                "name": "Sarah Chen",
                "company": "Microsoft",
                "facebook_url": "https://facebook.com/sarahchen",
                "github_url": "https://github.com/sarahchen",
                "linkedin_url": "https://linkedin.com/in/sarahchen",
                "photo_url": "https://example.com/sarah.png",
                "provider": {
                    "linuxfoundation": {
                        "username": "sarah-lf"
                    }
                },
                "title": "Principal Engineer",
                "twitter_url": "https://twitter.com/sarahchen",
                "website_url": "https://sarahchen.dev"
            }
        ],
        "legacy_hosts": [
            {
                "bio": "Pioneer of computing and analytics",
                "name": "Ada Lovelace (Legacy)",
                "photo_url": "https://example.com/ada.png",
                "title": "Mathematician"
            },
            {
                "bio": "Cloud native advocate and speaker",
                "name": "Bruno Díaz (Legacy)",
                "photo_url": "https://example.com/bruno.png",
                "title": "Engineer"
            }
        ],
        "legacy_speakers": [
            {
                "bio": "Distributed systems researcher and speaker",
                "name": "Carol Speaker (Legacy)",
                "photo_url": "https://example.com/carol.png",
                "title": "Researcher"
            },
            {
                "bio": "Kubernetes contributor and speaker",
                "name": "Diego Speaker (Legacy)",
                "photo_url": "https://example.com/diego.png",
                "title": "Engineer"
            }
        ],
        "organizers": [
            {
                "user_id": "0c060000-0000-0000-0000-000000000025",
                "username": "mike-organizer",
                "bio": "Event organizer and speaker",
                "bluesky_url": "https://bsky.app/profile/mikerod",
                "name": "Mike Rodriguez",
                "company": "AWS",
                "facebook_url": "https://facebook.com/mikerod",
                "github_url": "https://github.com/mikerod",
                "linkedin_url": "https://linkedin.com/in/mikerod",
                "photo_url": "https://example.com/mike.png",
                "provider": {
                    "github": {
                        "username": "mike-gh"
                    }
                },
                "title": "Solutions Architect",
                "twitter_url": "https://twitter.com/mikerod",
                "website_url": "https://mikerodriguez.io"
            }
        ],
        "sessions": {
            "2024-06-15": [
                {
                    "cfs_submission_id": "0c060000-0000-0000-0000-000000000001",
                    "description": "Proposal description for breakfast and registration details",
                    "ends_at": 1718441100,
                    "session_id": "0c060000-0000-0000-0000-00000000001a",
                    "kind": "in-person",
                    "labels": [
                        {
                            "color": "#DBEAFE",
                            "event_label_id": "0c060000-0000-0000-0000-000000000011",
                            "name": "track / ai + ml"
                        }
                    ],
                    "name": "Breakfast & Registration",
                    "starts_at": 1718438400,
                    "meeting_recording_published": false,
                    "meeting_requested": false,
                    "location": "Lobby",
                    "speakers": [
                        {
                            "user_id": "0c060000-0000-0000-0000-000000000024",
                            "username": "sarah-host",
                            "bio": "Cloud native community leader",
                            "bluesky_url": "https://bsky.app/profile/sarahchen",
                            "name": "Sarah Chen",
                            "company": "Microsoft",
                            "facebook_url": "https://facebook.com/sarahchen",
                            "featured": false,
                            "github_url": "https://github.com/sarahchen",
                            "linkedin_url": "https://linkedin.com/in/sarahchen",
                            "photo_url": "https://example.com/sarah.png",
                            "provider": {
                                "linuxfoundation": {
                                    "username": "sarah-lf"
                                }
                            },
                            "title": "Principal Engineer",
                            "twitter_url": "https://twitter.com/sarahchen",
                            "website_url": "https://sarahchen.dev"
                        },
                        {
                            "user_id": "0c060000-0000-0000-0000-000000000025",
                            "username": "mike-organizer",
                            "bio": "Event organizer and speaker",
                            "bluesky_url": "https://bsky.app/profile/mikerod",
                            "name": "Mike Rodriguez",
                            "company": "AWS",
                            "facebook_url": "https://facebook.com/mikerod",
                            "featured": false,
                            "github_url": "https://github.com/mikerod",
                            "linkedin_url": "https://linkedin.com/in/mikerod",
                            "photo_url": "https://example.com/mike.png",
                            "provider": {
                                "github": {
                                    "username": "mike-gh"
                                }
                            },
                            "title": "Solutions Architect",
                            "twitter_url": "https://twitter.com/mikerod",
                            "website_url": "https://mikerodriguez.io"
                        }
                    ]
                },
                {
                    "description": "Welcome keynote exploring the evolving landscape of cloud native technologies",
                    "ends_at": 1718445600,
                    "session_id": "0c060000-0000-0000-0000-000000000018",
                    "kind": "in-person",
                    "labels": [],
                    "name": "Opening Keynote: The Future of Cloud Native",
                    "starts_at": 1718442000,
                    "location": "Main Hall",
                    "meeting_join_instructions": "Join five minutes early for the speaker Q&A.",
                    "meeting_join_url": "https://stream.example.com/session1",
                    "meeting_recording_public_url": "https://youtube.com/watch?v=session1",
                    "meeting_recording_published": true,
                    "meeting_recording_url": "https://youtube.com/watch?v=session1",
                    "meeting_requested": false,
                    "speakers": [
                        {
                            "user_id": "0c060000-0000-0000-0000-000000000026",
                            "username": "alex-speaker",
                            "bio": "Kubernetes expert and speaker",
                            "bluesky_url": "https://bsky.app/profile/alexthompson",
                            "name": "Alex Thompson",
                            "company": "Google",
                            "featured": true,
                            "github_url": "https://github.com/alexthompson",
                            "linkedin_url": "https://linkedin.com/in/alexthompson",
                            "photo_url": "https://example.com/alex.png",
                            "title": "Staff Engineer"
                        },
                        {
                            "user_id": "0c060000-0000-0000-0000-000000000024",
                            "username": "sarah-host",
                            "bio": "Cloud native community leader",
                            "bluesky_url": "https://bsky.app/profile/sarahchen",
                            "name": "Sarah Chen",
                            "company": "Microsoft",
                            "facebook_url": "https://facebook.com/sarahchen",
                            "featured": false,
                            "github_url": "https://github.com/sarahchen",
                            "linkedin_url": "https://linkedin.com/in/sarahchen",
                            "photo_url": "https://example.com/sarah.png",
                            "provider": {
                                "linuxfoundation": {
                                    "username": "sarah-lf"
                                }
                            },
                            "title": "Principal Engineer",
                            "twitter_url": "https://twitter.com/sarahchen",
                            "website_url": "https://sarahchen.dev"
                        }
                    ]
                }
            ],
            "2024-06-16": [
                {
                    "description": "Hands-on workshop covering security fundamentals for Kubernetes deployments",
                    "ends_at": 1718537400,
                    "session_id": "0c060000-0000-0000-0000-000000000019",
                    "kind": "virtual",
                    "labels": [],
                    "name": "Workshop: Kubernetes Security Best Practices",
                    "starts_at": 1718533800,
                    "meeting_in_sync": true,
                    "meeting_password": "session-secret",
                    "meeting_provider": "zoom",
                    "meeting_requested": true,
                    "location": "Room A",
                    "meeting_join_url": "https://meeting.example.com/session2",
                    "meeting_recording_published": true,
                    "meeting_recording_raw_urls": [
                        "https://meeting.example.com/session2-recording",
                        "https://meeting.example.com/session2-recording-early-joiner"
                    ],
                    "speakers": []
                }
            ]
        },
        "speakers": [
            {
                "user_id": "0c060000-0000-0000-0000-000000000026",
                "username": "alex-speaker",
                "bio": "Kubernetes expert and speaker",
                "bluesky_url": "https://bsky.app/profile/alexthompson",
                "name": "Alex Thompson",
                "company": "Google",
                "featured": true,
                "github_url": "https://github.com/alexthompson",
                "linkedin_url": "https://linkedin.com/in/alexthompson",
                "photo_url": "https://example.com/alex.png",
                "title": "Staff Engineer"
            },
            {
                "user_id": "0c060000-0000-0000-0000-000000000025",
                "username": "mike-organizer",
                "bio": "Event organizer and speaker",
                "bluesky_url": "https://bsky.app/profile/mikerod",
                "name": "Mike Rodriguez",
                "company": "AWS",
                "facebook_url": "https://facebook.com/mikerod",
                "featured": false,
                "github_url": "https://github.com/mikerod",
                "linkedin_url": "https://linkedin.com/in/mikerod",
                "photo_url": "https://example.com/mike.png",
                "provider": {
                    "github": {
                        "username": "mike-gh"
                    }
                },
                "title": "Solutions Architect",
                "twitter_url": "https://twitter.com/mikerod",
                "website_url": "https://mikerodriguez.io"
            },
            {
                "user_id": "0c060000-0000-0000-0000-000000000024",
                "username": "sarah-host",
                "bio": "Cloud native community leader",
                "bluesky_url": "https://bsky.app/profile/sarahchen",
                "name": "Sarah Chen",
                "company": "Microsoft",
                "facebook_url": "https://facebook.com/sarahchen",
                "featured": false,
                "github_url": "https://github.com/sarahchen",
                "linkedin_url": "https://linkedin.com/in/sarahchen",
                "photo_url": "https://example.com/sarah.png",
                "provider": {
                    "linuxfoundation": {
                        "username": "sarah-lf"
                    }
                },
                "title": "Principal Engineer",
                "twitter_url": "https://twitter.com/sarahchen",
                "website_url": "https://sarahchen.dev"
            }
        ],
        "sponsors": [
            {
                "group_sponsor_id": "0c060000-0000-0000-0000-00000000001d",
                "level": "Silver",
                "logo_url": "https://example.com/cloudinc.png",
                "name": "CloudInc"
            },
            {
                "group_sponsor_id": "0c060000-0000-0000-0000-00000000001e",
                "level": "Gold",
                "logo_url": "https://example.com/techcorp.png",
                "name": "TechCorp",
                "website_url": "https://techcorp.com"
            }
        ]
    }'::jsonb,
    'Should return complete event data with hosts, organizers, and sessions as JSON'
);

-- Should return session labels independent of the linked submission labels
select is(
    (
        select session_json->'labels'
        from jsonb_array_elements(
            get_event_full(
                :'communityID'::uuid,
                :'groupID'::uuid,
                :'eventID'::uuid
            )::jsonb->'sessions'->'2024-06-15'
        ) as session_json
        where session_json->>'session_id' = :'session3ID'
    ),
    jsonb_build_array(
        jsonb_build_object(
            'color', '#DBEAFE',
            'event_label_id', :'label1ID',
            'name', 'track / ai + ml'
        )
    ),
    'Should return session labels independent of the linked submission labels'
);

-- Should indicate whether registration questions are configured
select is(
    (
        get_event_full(
            :'communityID'::uuid,
            :'groupID'::uuid,
            :'eventUnpublishedID'::uuid
        )::jsonb
    )->>'has_registration_questions',
    'true',
    'Should indicate whether registration questions are configured'
);

-- Should lock registration questions when answers exist
select is(
    (
        get_event_full(
            :'communityID'::uuid,
            :'groupID'::uuid,
            :'eventUnpublishedID'::uuid
        )::jsonb
    )->>'registration_questions_locked',
    'true',
    'Should lock registration questions when answers exist'
);

-- Should include configured registration window timestamps in full event payloads
select is(
    (
        with payload as (
            select get_event_full(
                :'communityID'::uuid,
                :'groupID'::uuid,
                :'eventUnpublishedID'::uuid
            )::jsonb as event_json
        )
        select jsonb_build_object(
            'registration_ends_at', event_json->'registration_ends_at',
            'registration_starts_at', event_json->'registration_starts_at'
        )
        from payload
    ),
    jsonb_build_object(
        'registration_ends_at', floor(extract(epoch from '2024-07-14 09:00:00+00'::timestamptz)),
        'registration_starts_at', floor(extract(epoch from '2024-07-01 09:00:00+00'::timestamptz))
    ),
    'Should include configured registration window timestamps in full event payloads'
);

-- Should include normalized ticketing fields in the full event payload
select is(
    (
        with payload as (
            select get_event_full(
                :'communityID'::uuid,
                :'groupID'::uuid,
                :'eventPaidID'::uuid
            )::jsonb as event_json
        )
        select jsonb_build_object(
            'discount_codes', event_json->'discount_codes',
            'payment_currency_code', event_json->'payment_currency_code',
            'ticket_types', event_json->'ticket_types'
        )
        from payload
    ),
    format(
        '{
            "discount_codes": [
                {
                    "active": true,
                    "amount_minor": 500,
                    "available_override_active": false,
                    "code": "SAVE5",
                    "event_discount_code_id": "%s",
                    "kind": "fixed_amount",
                    "title": "Launch discount"
                }
            ],
            "payment_currency_code": "USD",
            "ticket_types": [
                {
                    "active": true,
                    "availability": "public",
                    "current_price": {
                        "amount_minor": 2500
                    },
                    "event_ticket_type_id": "%s",
                    "order": 1,
                    "price_windows": [
                        {
                            "amount_minor": 2500,
                            "event_ticket_price_window_id": "%s"
                        }
                    ],
                    "remaining_seats": 25,
                    "seats_total": 25,
                    "sold_out": false,
                    "title": "General admission"
                }
            ]
        }',
        :'ticketDiscountCodeID', :'ticketTypeID', :'ticketPriceWindowID'
    )::jsonb,
    'Should include normalized ticketing fields in the full event payload'
);

-- Should not report purchases that belong to another event
select is(
    (
        get_event_full(
            :'communityID'::uuid,
            :'groupID'::uuid,
            :'eventPaidID'::uuid
        )::jsonb
    )->'has_ticket_purchases',
    'false'::jsonb,
    'Should not report purchases that belong to another event'
);

-- Should report ticket purchases when only refunded purchases exist
select is(
    (
        get_event_full(
            :'communityID'::uuid,
            :'groupID'::uuid,
            :'eventRefundedID'::uuid
        )::jsonb
    )->'has_ticket_purchases',
    'true'::jsonb,
    'Should report ticket purchases when only refunded purchases exist'
);

-- Should report ticket purchases when the event has a purchase
select is(
    (
        get_event_full(
            :'communityID'::uuid,
            :'groupID'::uuid,
            :'eventPurchasedID'::uuid
        )::jsonb
    )->'has_ticket_purchases',
    'true'::jsonb,
    'Should report ticket purchases when the event has a purchase'
);

-- Should resolve the fiscal sponsor as seller for events on the Stripe rail
select is(
    (
        get_event_full(
            :'communityID'::uuid,
            :'groupID'::uuid,
            :'eventPaidID'::uuid
        )::jsonb
    )->>'seller_display_name',
    'Seattle Fiscal Sponsor',
    'Should resolve the fiscal sponsor as seller for events on the Stripe rail'
);

-- Should omit the seller when an external-rail group lacks the external payee legal name
select ok(
    not (
        get_event_full(
            :'communityID'::uuid,
            :'groupExternalNamelessID'::uuid,
            :'eventExternalNamelessID'::uuid
        )::jsonb ? 'seller_display_name'
    ),
    'Should omit the seller when an external-rail group lacks the external payee legal name'
);

-- Should order event organizers by snapshot order with nulls last
select is(
    (
        select array_agg(organizer->>'username' order by ordinality)
        from jsonb_array_elements((
            get_event_full(
                :'communityID'::uuid,
                :'groupID'::uuid,
                :'eventPaidID'::uuid
            )::jsonb
        )->'organizers') with ordinality as organizers(organizer, ordinality)
    ),
    array['sarah-host', 'mike-organizer', 'alex-speaker']::text[],
    'Should order event organizers by snapshot order with nulls last'
);

-- Should use group logos without own logos when event has no logo
select is(
    jsonb_build_object(
        'custom_logo_dark_url', event_json->'custom_logo_dark_url',
        'custom_logo_url', event_json->'custom_logo_url',
        'logo_dark_url', event_json->'logo_dark_url',
        'logo_url', event_json->'logo_url'
    ),
    jsonb_build_object(
        'custom_logo_dark_url', null,
        'custom_logo_url', null,
        'logo_dark_url', 'https://example.com/group-logo-dark.png',
        'logo_url', 'https://example.com/group-logo.png'
    ),
    'Should use group logos without own logos when event has no logo'
)
from (
    select get_event_full(
        :'communityID'::uuid,
        :'groupID'::uuid,
        :'eventGroupLogoFallbackID'::uuid
    )::jsonb as event_json
) event_projection;

-- Should use community logos without own logos when event and group have no logo
select is(
    jsonb_build_object(
        'custom_logo_dark_url', event_json->'custom_logo_dark_url',
        'custom_logo_url', event_json->'custom_logo_url',
        'logo_dark_url', event_json->'logo_dark_url',
        'logo_url', event_json->'logo_url'
    ),
    jsonb_build_object(
        'custom_logo_dark_url', null,
        'custom_logo_url', null,
        'logo_dark_url', 'https://example.com/logo-dark.png',
        'logo_url', 'https://example.com/logo.png'
    ),
    'Should use community logos without own logos when event and group have no logo'
)
from (
    select get_event_full(
        :'communityID'::uuid,
        :'groupNoLogoID'::uuid,
        :'eventCommunityLogoFallbackID'::uuid
    )::jsonb as event_json
) event_projection;

-- Should return an empty organizers array when a legacy event has no snapshots
select is(
    (get_event_full(
        :'communityID'::uuid,
        :'groupID'::uuid,
        :'eventUnpublishedID'::uuid
    )::jsonb)->'organizers',
    '[]'::jsonb,
    'Should return an empty organizers array when a legacy event has no snapshots'
);

-- Should keep event organizer attribution after group team changes
delete from group_team
where group_id = :'groupID'::uuid
and user_id = :'user2ID'::uuid;

select is(
    (get_event_full(
        :'communityID'::uuid,
        :'groupID'::uuid,
        :'eventID'::uuid
    )::jsonb)->'organizers',
    jsonb_build_array(jsonb_build_object(
        'bio', 'Event organizer and speaker',
        'bluesky_url', 'https://bsky.app/profile/mikerod',
        'company', 'AWS',
        'facebook_url', 'https://facebook.com/mikerod',
        'github_url', 'https://github.com/mikerod',
        'linkedin_url', 'https://linkedin.com/in/mikerod',
        'name', 'Mike Rodriguez',
        'photo_url', 'https://example.com/mike.png',
        'provider', jsonb_build_object('github', jsonb_build_object('username', 'mike-gh')),
        'title', 'Solutions Architect',
        'twitter_url', 'https://twitter.com/mikerod',
        'user_id', :'user2ID'::uuid,
        'username', 'mike-organizer',
        'website_url', 'https://mikerodriguez.io'
    )),
    'Should keep event organizer attribution after group team changes'
);

-- Should return null for non-existent event

select ok(
    get_event_full(
        :'communityID'::uuid,
        :'groupID'::uuid,
        :'unknownEventID'::uuid
    ) is null,
    'Should return null for non-existent event ID'
);

-- Should return null when group does not match event
select ok(
    get_event_full(
        :'communityID'::uuid,
        :'groupInactiveID'::uuid,
        :'eventID'::uuid
    ) is null,
    'Should return null when group does not match event'
);

-- Should return null when community does not match event
select ok(
    get_event_full(
        :'unknownCommunityID'::uuid,
        :'groupID'::uuid,
        :'eventID'::uuid
    ) is null,
    'Should return null when community does not match event'
);

-- Should omit the join URL of meetings no longer requested without a manual URL
select is(
    (
        with payload as (
            select get_event_full(
                :'communityID'::uuid,
                :'groupID'::uuid,
                :'eventMeetingDisabledNoUrlID'::uuid
            )::jsonb as event_json
        )
        select jsonb_build_object(
            'event_has_meeting_join_url',
            event_json ? 'meeting_join_url',
            'session_has_meeting_join_url',
            (
                select session_json ? 'meeting_join_url'
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionMeetingDisabledNoUrlID'
            )
        )
        from payload
    ),
    '{
        "event_has_meeting_join_url": false,
        "session_has_meeting_join_url": false
    }'::jsonb,
    'Should omit the join URL of meetings no longer requested without a manual URL'
);

-- Should return the provider join URL of requested meetings
select is(
    (
        with payload as (
            select get_event_full(
                :'communityID'::uuid,
                :'groupID'::uuid,
                :'eventMeetingRequestedID'::uuid
            )::jsonb as event_json
        )
        select jsonb_build_object(
            'event_meeting_join_url',
            event_json->>'meeting_join_url',
            'session_meeting_join_url',
            (
                select session_json->>'meeting_join_url'
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionMeetingRequestedID'
            )
        )
        from payload
    ),
    '{
        "event_meeting_join_url": "https://meeting.example.com/requested-event",
        "session_meeting_join_url": "https://meeting.example.com/requested-session"
    }'::jsonb,
    'Should return the provider join URL of requested meetings'
);

-- Should return the stored manual join URL of meetings no longer requested
select is(
    (
        with payload as (
            select get_event_full(
                :'communityID'::uuid,
                :'groupID'::uuid,
                :'eventMeetingDisabledID'::uuid
            )::jsonb as event_json
        )
        select jsonb_build_object(
            'event_meeting_join_url',
            event_json->>'meeting_join_url',
            'session_meeting_join_url',
            (
                select session_json->>'meeting_join_url'
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionMeetingDisabledID'
            )
        )
        from payload
    ),
    '{
        "event_meeting_join_url": "https://meet.example.com/manual-event",
        "session_meeting_join_url": "https://meet.example.com/manual-session"
    }'::jsonb,
    'Should return the stored manual join URL of meetings no longer requested'
);

-- Should return the stored manual join URL of meetings with an unset request
select is(
    (
        with payload as (
            select get_event_full(
                :'communityID'::uuid,
                :'groupID'::uuid,
                :'eventMeetingUnsetRequestID'::uuid
            )::jsonb as event_json
        )
        select jsonb_build_object(
            'event_meeting_join_url',
            event_json->>'meeting_join_url',
            'session_meeting_join_url',
            (
                select session_json->>'meeting_join_url'
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionMeetingUnsetRequestID'
            )
        )
        from payload
    ),
    '{
        "event_meeting_join_url": "https://meet.example.com/manual-unset-request-event",
        "session_meeting_join_url": "https://meet.example.com/manual-unset-request-session"
    }'::jsonb,
    'Should return the stored manual join URL of meetings with an unset request'
);

-- Should omit the provider meeting password of meetings no longer requested with an unrelated manual URL
select is(
    (
        with payload as (
            select get_event_full(
                :'communityID'::uuid,
                :'groupID'::uuid,
                :'eventMeetingDisabledID'::uuid
            )::jsonb as event_json
        )
        select jsonb_build_object(
            'event_has_meeting_password',
            event_json ? 'meeting_password',
            'session_has_meeting_password',
            (
                select session_json ? 'meeting_password'
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionMeetingDisabledID'
            )
        )
        from payload
    ),
    '{
        "event_has_meeting_password": false,
        "session_has_meeting_password": false
    }'::jsonb,
    'Should omit the provider meeting password of meetings no longer requested with an unrelated manual URL'
);

-- Should omit the provider meeting password of meetings no longer requested without a manual URL
select is(
    (
        with payload as (
            select get_event_full(
                :'communityID'::uuid,
                :'groupID'::uuid,
                :'eventMeetingDisabledNoUrlID'::uuid
            )::jsonb as event_json
        )
        select jsonb_build_object(
            'event_has_meeting_password',
            event_json ? 'meeting_password',
            'session_has_meeting_password',
            (
                select session_json ? 'meeting_password'
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionMeetingDisabledNoUrlID'
            )
        )
        from payload
    ),
    '{
        "event_has_meeting_password": false,
        "session_has_meeting_password": false
    }'::jsonb,
    'Should omit the provider meeting password of meetings no longer requested without a manual URL'
);

-- Should omit the provider meeting password of meetings with an unset request and an unrelated manual URL
select is(
    (
        with payload as (
            select get_event_full(
                :'communityID'::uuid,
                :'groupID'::uuid,
                :'eventMeetingUnsetRequestID'::uuid
            )::jsonb as event_json
        )
        select jsonb_build_object(
            'event_has_meeting_password',
            event_json ? 'meeting_password',
            'session_has_meeting_password',
            (
                select session_json ? 'meeting_password'
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionMeetingUnsetRequestID'
            )
        )
        from payload
    ),
    '{
        "event_has_meeting_password": false,
        "session_has_meeting_password": false
    }'::jsonb,
    'Should omit the provider meeting password of meetings with an unset request and an unrelated manual URL'
);

-- Should return the provider meeting password of meetings no longer requested whose manual URL is the provider link
select is(
    (
        with payload as (
            select get_event_full(
                :'communityID'::uuid,
                :'groupID'::uuid,
                :'eventMeetingMatchingUrlID'::uuid
            )::jsonb as event_json
        )
        select jsonb_build_object(
            'event_meeting_password',
            event_json->>'meeting_password',
            'session_meeting_password',
            (
                select session_json->>'meeting_password'
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionMeetingMatchingUrlID'
            )
        )
        from payload
    ),
    '{
        "event_meeting_password": "meeting-matching-url-event-001-secret",
        "session_meeting_password": "meeting-matching-url-session-001-secret"
    }'::jsonb,
    'Should return the provider meeting password of meetings no longer requested whose manual URL is the provider link'
);

-- Should return the provider meeting password of requested meetings
select is(
    (
        with payload as (
            select get_event_full(
                :'communityID'::uuid,
                :'groupID'::uuid,
                :'eventMeetingRequestedID'::uuid
            )::jsonb as event_json
        )
        select jsonb_build_object(
            'event_meeting_password',
            event_json->>'meeting_password',
            'session_meeting_password',
            (
                select session_json->>'meeting_password'
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionMeetingRequestedID'
            )
        )
        from payload
    ),
    '{
        "event_meeting_password": "meeting-requested-event-001-secret",
        "session_meeting_password": "meeting-requested-session-001-secret"
    }'::jsonb,
    'Should return the provider meeting password of requested meetings'
);

-- Should prefer organizer recording overrides over synced meeting recordings
select is(
    (
        with payload as (
            select get_event_full(
                :'communityID'::uuid,
                :'groupID'::uuid,
                :'eventRecordingOverrideID'::uuid
            )::jsonb as event_json
        )
        select jsonb_build_object(
            'event_meeting_recording_public_url',
            event_json->>'meeting_recording_public_url',
            'event_meeting_recording_published',
            (event_json->>'meeting_recording_published')::boolean,
            'event_meeting_recording_raw_urls',
            event_json->'meeting_recording_raw_urls',
            'event_meeting_recording_url',
            event_json->>'meeting_recording_url',
            'session_meeting_recording_public_url',
            (
                select session_json->>'meeting_recording_public_url'
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionOverrideID'
            ),
            'session_meeting_recording_published',
            (
                select (session_json->>'meeting_recording_published')::boolean
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionOverrideID'
            ),
            'session_meeting_recording_raw_urls',
            (
                select session_json->'meeting_recording_raw_urls'
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionOverrideID'
            ),
            'session_meeting_recording_url',
            (
                select session_json->>'meeting_recording_url'
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionOverrideID'
            )
        )
        from payload
    ),
    '{
        "event_meeting_recording_public_url": "https://youtube.com/watch?v=event-override",
        "event_meeting_recording_published": true,
        "event_meeting_recording_raw_urls": [
            "https://meeting.example.com/event-override-recording",
            "https://meeting.example.com/event-override-recording-late-joiner"
        ],
        "event_meeting_recording_url": "https://youtube.com/watch?v=event-override",
        "session_meeting_recording_public_url": "https://youtube.com/watch?v=session2-override",
        "session_meeting_recording_published": true,
        "session_meeting_recording_raw_urls": [
            "https://meeting.example.com/session-override-recording",
            "https://meeting.example.com/session-override-recording-early-joiner"
        ],
        "session_meeting_recording_url": "https://youtube.com/watch?v=session2-override"
    }'::jsonb,
    'Should prefer organizer recording overrides over synced meeting recordings'
);

update event
set meeting_recording_published = false
where event_id = :'eventRecordingOverrideID'::uuid;

-- Hide the session recording before checking unpublished URL behavior
update session
set meeting_recording_published = false
where session_id = :'sessionOverrideID'::uuid;

-- Should keep organizer and raw recording URLs while hiding unpublished public recording URLs
select is(
    (
        with payload as (
            select get_event_full(
                :'communityID'::uuid,
                :'groupID'::uuid,
                :'eventRecordingOverrideID'::uuid
            )::jsonb as event_json
        )
        select jsonb_strip_nulls(jsonb_build_object(
            'event_meeting_recording_public_url',
            event_json->>'meeting_recording_public_url',
            'event_meeting_recording_published',
            (event_json->>'meeting_recording_published')::boolean,
            'event_meeting_recording_raw_urls',
            event_json->'meeting_recording_raw_urls',
            'event_meeting_recording_url',
            event_json->>'meeting_recording_url',
            'session_meeting_recording_public_url',
            (
                select session_json->>'meeting_recording_public_url'
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionOverrideID'
            ),
            'session_meeting_recording_published',
            (
                select (session_json->>'meeting_recording_published')::boolean
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionOverrideID'
            ),
            'session_meeting_recording_raw_urls',
            (
                select session_json->'meeting_recording_raw_urls'
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionOverrideID'
            ),
            'session_meeting_recording_url',
            (
                select session_json->>'meeting_recording_url'
                from jsonb_each(event_json->'sessions') as day(day, sessions)
                cross join lateral jsonb_array_elements(sessions) as session_json
                where session_json->>'session_id' = :'sessionOverrideID'
            )
        ))
        from payload
    ),
    '{
        "event_meeting_recording_published": false,
        "event_meeting_recording_raw_urls": [
            "https://meeting.example.com/event-override-recording",
            "https://meeting.example.com/event-override-recording-late-joiner"
        ],
        "event_meeting_recording_url": "https://youtube.com/watch?v=event-override",
        "session_meeting_recording_published": false,
        "session_meeting_recording_raw_urls": [
            "https://meeting.example.com/session-override-recording",
            "https://meeting.example.com/session-override-recording-early-joiner"
        ],
        "session_meeting_recording_url": "https://youtube.com/watch?v=session2-override"
    }'::jsonb,
    'Should keep organizer and raw recording URLs while hiding unpublished public recording URLs'
);

-- Should report has_ticket_types as true for an event with ticket types
select is(
    (
        get_event_full(
            :'communityID'::uuid,
            :'groupID'::uuid,
            :'eventPaidID'::uuid
        )::jsonb->>'has_ticket_types'
    )::boolean,
    true,
    'Should report has_ticket_types as true for an event with ticket types'
);

-- ============================================================================
-- CLEANUP
-- ============================================================================

select * from finish();
rollback;

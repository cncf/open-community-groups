-- Tests database indexes.

-- ============================================================================
-- SETUP
-- ============================================================================

begin;
select plan(150);

-- ============================================================================
-- TESTS
-- ============================================================================

-- Test: attachment indexes should match expected
select indexes_are('attachment', array[
    'attachment_pkey',
    'attachment_hash_idx'
]);

-- Test: admission offer indexes should match expected
select indexes_are('admission_offer', array[
    'admission_offer_pkey',
    'admission_offer_admission_offer_id_event_id_user_id_key',
    'admission_offer_due_idx',
    'admission_offer_event_id_event_ticket_type_id_active_idx',
    'admission_offer_event_id_source_created_at_idx',
    'admission_offer_event_id_user_id_active_idx',
    'admission_offer_user_id_event_id_created_at_idx'
]);
select index_is_unique(
    'admission_offer',
    'admission_offer_admission_offer_id_event_id_user_id_key'
);
select index_is_unique('admission_offer', 'admission_offer_event_id_user_id_active_idx');

-- Test: audit_log indexes should match expected
select indexes_are('audit_log', array[
    'audit_log_pkey',
    'audit_log_actor_user_id_created_at_idx',
    'audit_log_community_id_action_idx',
    'audit_log_created_at_idx',
    'audit_log_group_id_created_at_idx',
    'audit_log_resource_type_resource_id_created_at_idx'
]);

-- Test: audit_log community action index should key community rows by action
select is(
    (select indexdef from pg_indexes where indexname = 'audit_log_community_id_action_idx'),
    'CREATE INDEX audit_log_community_id_action_idx ON public.audit_log USING btree (community_id, action)',
    'audit_log community action index should key community rows by action'
);

-- Test: auth_session indexes should match expected
select indexes_are('auth_session', array[
    'auth_session_pkey',
    'auth_session_expires_at_idx'
]);

-- Test: auth_session expires_at index should index expires_at for cleanup sweeps
select is(
    (select indexdef from pg_indexes where indexname = 'auth_session_expires_at_idx'),
    'CREATE INDEX auth_session_expires_at_idx ON public.auth_session USING btree (expires_at)',
    'auth_session expires_at index should index expires_at for cleanup sweeps'
);

-- Test: badge indexes should match expected
select indexes_are('badge', array[
    'badge_pkey',
    'badge_badge_id_group_id_key',
    'badge_group_id_idx',
    'badge_image_file_name_idx',
    'badge_tsdoc_idx'
]);
select index_is_unique('badge', 'badge_badge_id_group_id_key');

-- Test: badge artwork indexes should match expected
select indexes_are('badge_artwork', array[
    'badge_artwork_pkey',
    'badge_artwork_group_file_name_key',
    'badge_artwork_file_name_idx',
    'badge_artwork_group_id_idx'
]);
select index_is_unique('badge_artwork', 'badge_artwork_group_file_name_key');

-- Test: durable badge award queue indexes should match expected
select indexes_are('badge_award_job', array[
    'badge_award_job_pkey',
    'badge_award_job_claimed_at_idx',
    'badge_award_job_completed_at_idx',
    'badge_award_job_group_id_created_at_idx',
    'badge_award_job_pending_idx',
    'badge_award_job_unfinished_idx'
]);

-- Test: badge award job unfinished index should be partial on non-completed jobs
select is(
    (select indexdef from pg_indexes where indexname = 'badge_award_job_unfinished_idx'),
    'CREATE INDEX badge_award_job_unfinished_idx ON public.badge_award_job USING btree (status, created_at) WHERE (status <> ''completed''::text)',
    'badge award job unfinished index should be partial on non-completed jobs'
);

-- Test: durable badge award recipient indexes should match expected
select indexes_are('badge_award_job_recipient', array[
    'badge_award_job_recipient_pkey',
    'badge_award_job_recipient_badge_award_job_id_user_id_key',
    'badge_award_job_recipient_user_id_idx'
]);
select index_is_unique(
    'badge_award_job_recipient',
    'badge_award_job_recipient_badge_award_job_id_user_id_key'
);

-- Test: badge status list indexes should match expected
select indexes_are('badge_status_list', array[
    'badge_status_list_pkey',
    'badge_status_list_badge_status_list_id_group_id_key',
    'badge_status_list_available_idx',
    'badge_status_list_group_id_idx'
]);
select index_is_unique(
    'badge_status_list',
    'badge_status_list_badge_status_list_id_group_id_key'
);

-- Test: cfs_submission indexes should match expected
select indexes_are('cfs_submission', array[
    'cfs_submission_pkey',
    'cfs_submission_event_id_idx',
    'cfs_submission_event_id_session_proposal_id_key',
    'cfs_submission_reviewed_by_idx',
    'cfs_submission_session_proposal_id_idx',
    'cfs_submission_status_id_idx'
]);

-- Test: cfs_submission_label indexes should match expected
select indexes_are('cfs_submission_label', array[
    'cfs_submission_label_pkey',
    'cfs_submission_label_event_label_id_idx'
]);

-- Test: cfs_submission_rating indexes should match expected
select indexes_are('cfs_submission_rating', array[
    'cfs_submission_rating_pkey',
    'cfs_submission_rating_reviewer_id_idx'
]);

-- Test: cfs_submission_status indexes should match expected
select indexes_are('cfs_submission_status', array[
    'cfs_submission_status_pkey',
    'cfs_submission_status_display_name_key'
]);

-- Test: community indexes should match expected
select indexes_are('community', array[
    'community_pkey',
    'community_community_site_layout_id_idx',
    'community_display_name_key',
    'community_name_key',
    'community_og_image_url_idx'
]);

-- Test: community_redirect_settings indexes should match expected
select indexes_are('community_redirect_settings', array[
    'community_redirect_settings_pkey'
]);

-- Test: community_site_layout indexes should match expected
select indexes_are('community_site_layout', array[
    'community_site_layout_pkey'
]);

-- Test: community_role indexes should match expected
select indexes_are('community_role', array[
    'community_role_pkey',
    'community_role_display_name_key'
]);

-- Test: community_permission indexes should match expected
select indexes_are('community_permission', array[
    'community_permission_pkey',
    'community_permission_display_name_key'
]);

-- Test: community_role_community_permission indexes should match expected
select indexes_are('community_role_community_permission', array[
    'community_role_community_permission_pkey'
]);

-- Test: community_role_group_permission indexes should match expected
select indexes_are('community_role_group_permission', array[
    'community_role_group_permission_pkey'
]);

-- Test: community_team indexes should match expected
select indexes_are('community_team', array[
    'community_team_pkey',
    'community_team_community_id_idx',
    'community_team_role_idx',
    'community_team_user_id_idx',
    'community_team_pending_user_created_at_idx'
]);

-- Test: community_views indexes should match expected
select indexes_are('community_views', array[
    'community_views_community_id_day_key'
]);

-- Test: custom_notification indexes should match expected
select indexes_are('custom_notification', array[
    'custom_notification_community_id_idx',
    'custom_notification_created_by_idx',
    'custom_notification_event_id_idx',
    'custom_notification_group_id_idx',
    'custom_notification_pkey'
]);

-- Test: email_verification_code indexes should match expected
select indexes_are('email_verification_code', array[
    'email_verification_code_pkey',
    'email_verification_code_created_at_idx',
    'email_verification_code_user_id_idx',
    'email_verification_code_user_id_key'
]);

-- Test: email_verification_code created_at index should index created_at for cleanup sweeps
select is(
    (select indexdef from pg_indexes where indexname = 'email_verification_code_created_at_idx'),
    'CREATE INDEX email_verification_code_created_at_idx ON public.email_verification_code USING btree (created_at)',
    'email_verification_code created_at index should index created_at for cleanup sweeps'
);

-- Test: event indexes should match expected
select indexes_are('event', array[
    'event_pkey',
    'event_event_id_group_id_key',
    'event_slug_group_id_key',
    'event_effective_ends_at_idx',
    'event_event_category_id_idx',
    'event_event_kind_id_idx',
    'event_event_series_id_idx',
    'event_group_id_idx',
    'event_location_idx',
    'event_meeting_sync_claim_idx',
    'event_meeting_sync_idx',
    'event_published_by_idx',
    'event_search_idx',
    'event_starts_at_idx',
    'event_tsdoc_idx',
    'event_group_not_deleted_starts_at_idx'
]);
select index_is_unique('event', 'event_event_id_group_id_key');

-- Test: event effective_ends_at index should cover upcoming explore searches
select is(
    (select indexdef from pg_indexes where indexname = 'event_effective_ends_at_idx'),
    'CREATE INDEX event_effective_ends_at_idx ON public.event USING btree (COALESCE(ends_at, starts_at)) INCLUDE (ends_at, event_category_id, event_id, event_kind_id, group_id, location, starts_at, test_event) WHERE ((published = true) AND (canceled = false) AND (deleted = false))',
    'event effective_ends_at index should cover upcoming explore searches'
);

-- Test: event effective_ends_at statistics should exist for upcoming explore selectivity
select is(
    (
        select pg_get_statisticsobjdef(oid)
        from pg_statistic_ext
        where stxname = 'event_effective_ends_at_stats'
    ),
    'CREATE STATISTICS public.event_effective_ends_at_stats ON COALESCE(ends_at, starts_at) FROM event',
    'event effective_ends_at statistics should exist for upcoming explore selectivity'
);

-- Test: event meeting sync claim index should be partial on out of sync or claimed events
select is(
    (select indexdef from pg_indexes where indexname = 'event_meeting_sync_claim_idx'),
    'CREATE INDEX event_meeting_sync_claim_idx ON public.event USING btree (meeting_sync_claimed_at, meeting_next_sync_at) WHERE ((meeting_in_sync = false) OR (meeting_sync_claimed_at IS NOT NULL))',
    'event meeting sync claim index should be partial on out of sync or claimed events'
);

-- Test: event starts_at index should cover the explore search columns
select is(
    (select indexdef from pg_indexes where indexname = 'event_starts_at_idx'),
    'CREATE INDEX event_starts_at_idx ON public.event USING btree (starts_at) INCLUDE (event_category_id, event_id, event_kind_id, group_id, location, test_event) WHERE ((published = true) AND (canceled = false) AND (deleted = false))',
    'event starts_at index should cover the explore search columns'
);

-- Test: event_series indexes should match expected
select indexes_are('event_series', array[
    'event_series_pkey',
    'event_series_group_id_idx'
]);

-- Test: event_attendee indexes should match expected
select indexes_are('event_attendee', array[
    'event_attendee_pkey',
    'event_attendee_user_id_idx',
    'event_attendee_event_id_created_at_idx',
    'event_attendee_event_id_status_created_at_idx',
    'event_attendee_event_id_registration_answers_idx',
    'event_attendee_check_in_code_idx'
]);
select index_is_unique('event_attendee', 'event_attendee_check_in_code_idx');

-- Test: event_category indexes should match expected
select indexes_are('event_category', array[
    'event_category_pkey',
    'event_category_name_community_id_key',
    'event_category_slug_community_id_key',
    'event_category_community_id_idx'
]);

-- Test: event co-host indexes should match expected
select indexes_are('event_cohost', array[
    'event_cohost_pkey',
    'event_cohost_invitation_id_key',
    'event_cohost_event_id_status_idx',
    'event_cohost_group_id_status_idx'
]);
select index_is_unique('event_cohost', 'event_cohost_invitation_id_key');

-- Test: event co-host status indexes should match expected
select indexes_are('event_cohost_status', array[
    'event_cohost_status_pkey',
    'event_cohost_status_display_name_key'
]);
select index_is_unique('event_cohost_status', 'event_cohost_status_display_name_key');

-- Test: event_discount_code indexes should match expected
select indexes_are('event_discount_code', array[
    'event_discount_code_pkey',
    'event_discount_code_event_id_idx',
    'event_discount_code_event_id_event_discount_code_id_key',
    'event_discount_code_event_id_upper_code_idx'
]);

-- Test: event_host indexes should match expected
select indexes_are('event_host', array[
    'event_host_pkey',
    'event_host_event_id_idx',
    'event_host_user_id_idx'
]);

-- Test: event_invitation_request indexes should match expected
select indexes_are('event_invitation_request', array[
    'event_invitation_request_pkey',
    'event_invitation_request_event_id_registration_answers_idx',
    'event_invitation_request_event_id_status_created_at_idx',
    'event_invitation_request_event_ticket_type_status_created_idx',
    'event_invitation_request_user_id_idx'
]);

-- Test: event_kind indexes should match expected
select indexes_are('event_kind', array[
    'event_kind_pkey',
    'event_kind_display_name_key'
]);

-- Test: event_label indexes should match expected
select indexes_are('event_label', array[
    'event_label_pkey',
    'event_label_event_id_idx',
    'event_label_event_id_name_key'
]);

-- Test: event_organizer indexes should match expected
select indexes_are('event_organizer', array[
    'event_organizer_pkey',
    'event_organizer_event_id_idx',
    'event_organizer_user_id_idx'
]);

-- Test: event_purchase indexes should match expected
select indexes_are('event_purchase', array[
    'event_purchase_pkey',
    'event_purchase_admission_offer_id_active_idx',
    'event_purchase_admission_offer_id_created_at_idx',
    'event_purchase_event_discount_code_id_idx',
    'event_purchase_event_id_idx',
    'event_purchase_event_id_status_idx',
    'event_purchase_event_id_user_id_active_idx',
    'event_purchase_event_ticket_type_id_idx',
    'event_purchase_pending_hold_expires_at_idx',
    'event_purchase_provider_charge_id_idx',
    'event_purchase_provider_checkout_session_idx',
    'event_purchase_provider_invoice_id_idx',
    'event_purchase_provider_payment_reference_idx',
    'event_purchase_user_id_idx'
]);
select index_is_unique('event_purchase', 'event_purchase_admission_offer_id_active_idx');
select index_is_unique('event_purchase', 'event_purchase_event_id_user_id_active_idx');
select index_is_unique('event_purchase', 'event_purchase_provider_charge_id_idx');
select index_is_unique('event_purchase', 'event_purchase_provider_checkout_session_idx');
select index_is_unique('event_purchase', 'event_purchase_provider_invoice_id_idx');
select index_is_unique('event_purchase', 'event_purchase_provider_payment_reference_idx');

-- Test: event_purchase discount code index should be partial on linked purchases
select is(
    (select indexdef from pg_indexes where indexname = 'event_purchase_event_discount_code_id_idx'),
    'CREATE INDEX event_purchase_event_discount_code_id_idx ON public.event_purchase USING btree (event_discount_code_id) WHERE (event_discount_code_id IS NOT NULL)',
    'event_purchase discount code index should be partial on linked purchases'
);

-- Test: event_purchase ticket type index should cover ticket type references
select is(
    (select indexdef from pg_indexes where indexname = 'event_purchase_event_ticket_type_id_idx'),
    'CREATE INDEX event_purchase_event_ticket_type_id_idx ON public.event_purchase USING btree (event_ticket_type_id)',
    'event_purchase ticket type index should cover ticket type references'
);

-- Test: event_purchase pending hold index should be partial on pending purchases
select is(
    (select indexdef from pg_indexes where indexname = 'event_purchase_pending_hold_expires_at_idx'),
    'CREATE INDEX event_purchase_pending_hold_expires_at_idx ON public.event_purchase USING btree (hold_expires_at) WHERE (status = ''pending''::text)',
    'event_purchase pending hold index should be partial on pending purchases'
);

-- Test: external_payments_config indexes should match expected
select indexes_are('external_payments_config', array[
    'external_payments_config_pkey'
]);

-- Test: durable financial-work indexes should match expected
select indexes_are('event_purchase_application_fee_adjustment', array[
    'event_purchase_application_fee_adjustment_pkey',
    'event_purchase_application_fee_adjustment_payment_job_id_key',
    'event_purchase_application_fee_adjustment_provider_refund_idx',
    'event_purchase_application_fee_adjustment_purchase_kind_key'
]);
select index_is_unique(
    'event_purchase_application_fee_adjustment',
    'event_purchase_application_fee_adjustment_payment_job_id_key'
);
select index_is_unique(
    'event_purchase_application_fee_adjustment',
    'event_purchase_application_fee_adjustment_provider_refund_idx'
);
select indexes_are('event_purchase_credit_note', array[
    'event_purchase_credit_note_pkey',
    'event_purchase_credit_note_event_purchase_refund_id_key',
    'event_purchase_credit_note_payment_job_id_key',
    'event_purchase_credit_note_provider_id_idx'
]);
select index_is_unique(
    'event_purchase_credit_note',
    'event_purchase_credit_note_payment_job_id_key'
);
select index_is_unique(
    'event_purchase_credit_note',
    'event_purchase_credit_note_provider_id_idx'
);
-- Test: cached provider tax-resource indexes should match expected
select indexes_are('payment_provider_tax_location', array[
    'payment_provider_tax_location_pkey',
    'payment_provider_tax_location_seller_fingerprint_key',
    'payment_provider_tax_location_seller_provider_id_key'
]);
select index_is_unique(
    'payment_provider_tax_location',
    'payment_provider_tax_location_seller_fingerprint_key'
);
select index_is_unique(
    'payment_provider_tax_location',
    'payment_provider_tax_location_seller_provider_id_key'
);
select indexes_are('payment_provider_tax_product', array[
    'payment_provider_tax_product_pkey',
    'payment_provider_tax_product_seller_fingerprint_key',
    'payment_provider_tax_product_seller_provider_id_key'
]);
select index_is_unique(
    'payment_provider_tax_product',
    'payment_provider_tax_product_seller_fingerprint_key'
);
select index_is_unique(
    'payment_provider_tax_product',
    'payment_provider_tax_product_seller_provider_id_key'
);

-- Test: event_purchase_refund indexes should match expected
select indexes_are('event_purchase_refund', array[
    'event_purchase_refund_pkey',
    'event_purchase_refund_event_purchase_id_key',
    'event_purchase_refund_event_refund_request_id_idx',
    'event_purchase_refund_payment_job_id_key',
    'event_purchase_refund_payment_provider_refund_id_idx'
]);
select index_is_unique(
    'event_purchase_refund',
    'event_purchase_refund_payment_job_id_key'
);

-- Test: event_refund_request indexes should match expected
select indexes_are('event_refund_request', array[
    'event_refund_request_pkey',
    'event_refund_request_event_purchase_id_key',
    'event_refund_request_status_idx'
]);

-- Test: event_ticket_price_window indexes should match expected
select indexes_are('event_ticket_price_window', array[
    'event_ticket_price_window_pkey',
    'event_ticket_price_window_event_ticket_type_id_idx'
]);

-- Test: event_ticket_type indexes should match expected
select indexes_are('event_ticket_type', array[
    'event_ticket_type_pkey',
    'event_ticket_type_event_id_idx',
    'event_ticket_type_event_id_event_ticket_type_id_key'
]);

-- Test: group indexes should match expected
select indexes_are('group', array[
    'group_pkey',
    'group_slug_community_id_key',
    'group_slug_pretty_community_id_key',
    'group_community_id_idx',
    'group_group_category_id_idx',
    'group_region_id_idx',
    'group_group_site_layout_id_idx',
    'group_location_geometry_idx',
    'group_location_idx',
    'group_search_idx',
    'group_tsdoc_idx',
    'group_og_image_url_idx',
    'group_active_created_at_idx',
    'group_community_active_created_at_idx',
    'group_parent_group_id_idx'
]);

-- Test: group location geometry index should index the planar group location
select is(
    (select indexdef from pg_indexes where indexname = 'group_location_geometry_idx'),
    'CREATE INDEX group_location_geometry_idx ON public."group" USING gist (((location)::geometry))',
    'group location geometry index should index the planar group location'
);

-- Test: group_category indexes should match expected
select indexes_are('group_category', array[
    'group_category_pkey',
    'group_category_name_community_id_key',
    'group_category_normalized_name_community_id_key',
    'group_category_community_id_idx'
]);

-- Test: group_member indexes should match expected
select indexes_are('group_member', array[
    'group_member_pkey',
    'group_member_group_id_idx',
    'group_member_user_id_idx',
    'group_member_group_id_created_at_idx'
]);

-- Test: group_role indexes should match expected
select indexes_are('group_role', array[
    'group_role_pkey',
    'group_role_display_name_key'
]);

-- Test: group_permission indexes should match expected
select indexes_are('group_permission', array[
    'group_permission_pkey',
    'group_permission_display_name_key'
]);

-- Test: group_role_group_permission indexes should match expected
select indexes_are('group_role_group_permission', array[
    'group_role_group_permission_pkey'
]);

-- Test: group_site_layout indexes should match expected
select indexes_are('group_site_layout', array[
    'group_site_layout_pkey'
]);

-- Test: group_sponsor indexes should match expected
select indexes_are('group_sponsor', array[
    'group_sponsor_pkey',
    'group_sponsor_group_id_idx'
]);

-- Test: event_speaker indexes should match expected
select indexes_are('event_speaker', array[
    'event_speaker_pkey',
    'event_speaker_event_id_idx',
    'event_speaker_user_id_idx'
]);

-- Test: event_sponsor indexes should match expected
select indexes_are('event_sponsor', array[
    'event_sponsor_pkey',
    'event_sponsor_event_id_idx',
    'event_sponsor_group_sponsor_id_idx'
]);

-- Test: event_survey indexes should match expected
select indexes_are('event_survey', array[
    'event_survey_pkey',
    'event_survey_created_by_idx',
    'event_survey_event_id_idx',
    'event_survey_open_notification_due_idx'
]);

-- Test: event_survey_response indexes should match expected
select indexes_are('event_survey_response', array[
    'event_survey_response_pkey',
    'event_survey_response_survey_created_idx',
    'event_survey_response_user_id_idx'
]);

-- Test: event_views indexes should match expected
select indexes_are('event_views', array[
    'event_views_event_id_day_key'
]);

-- Test: event_views_utm indexes should match expected
select indexes_are('event_views_utm', array[
    'event_views_utm_event_id_day_utm_key'
]);

-- Test: event_waitlist indexes should match expected
select indexes_are('event_waitlist', array[
    'event_waitlist_pkey',
    'event_waitlist_event_id_created_at_idx',
    'event_waitlist_event_id_event_ticket_type_id_created_at_idx',
    'event_waitlist_user_id_idx'
]);

-- Test: group_team indexes should match expected
select indexes_are('group_team', array[
    'group_team_pkey',
    'group_team_group_id_idx',
    'group_team_user_id_idx',
    'group_team_role_idx',
    'group_team_pending_user_created_at_idx'
]);

-- Test: group_views indexes should match expected
select indexes_are('group_views', array[
    'group_views_group_id_day_key'
]);

-- Test: images indexes should match expected
select indexes_are('images', array[
    'images_pkey'
]);

-- Test: inbox_conversation indexes should match expected
select indexes_are('inbox_conversation', array[
    'inbox_conversation_pkey',
    'inbox_conversation_event_id_idx',
    'inbox_conversation_group_id_last_message_at_idx',
    'inbox_conversation_group_id_open_idx',
    'inbox_conversation_user_id_created_at_idx',
    'inbox_conversation_user_id_last_message_at_idx'
]);

-- Test: inbox_conversation_status indexes should match expected
select indexes_are('inbox_conversation_status', array[
    'inbox_conversation_status_pkey',
    'inbox_conversation_status_display_name_key'
]);
select index_is_unique('inbox_conversation_status', 'inbox_conversation_status_display_name_key');

-- Test: inbox_message indexes should match expected
select indexes_are('inbox_message', array[
    'inbox_message_pkey',
    'inbox_message_author_user_id_kind_created_at_idx',
    'inbox_message_inbox_conversation_id_created_at_idx',
    'inbox_message_inbox_conversation_id_initial_idx'
]);
select index_is_unique('inbox_message', 'inbox_message_inbox_conversation_id_initial_idx');

-- Test: legacy_event_host indexes should match expected
select indexes_are('legacy_event_host', array[
    'legacy_event_host_pkey',
    'legacy_event_host_event_id_idx'
]);

-- Test: legacy_event_speaker indexes should match expected
select indexes_are('legacy_event_speaker', array[
    'legacy_event_speaker_pkey',
    'legacy_event_speaker_event_id_idx'
]);

-- Test: meeting indexes should match expected
select indexes_are('meeting', array[
    'meeting_auto_end_check_claim_idx',
    'meeting_event_id_idx',
    'meeting_meeting_provider_id_idx',
    'meeting_meeting_provider_id_provider_meeting_id_idx',
    'meeting_meeting_provider_id_provider_host_user_id_idx',
    'meeting_pkey',
    'meeting_session_id_idx',
    'meeting_sync_claim_idx',
    'meeting_zoom_auto_end_pending_idx'
]);

-- Test: meeting sync claim index should cover claim and retry timestamps for orphan meetings
select is(
    (select indexdef from pg_indexes where indexname = 'meeting_sync_claim_idx'),
    'CREATE INDEX meeting_sync_claim_idx ON public.meeting USING btree (sync_claimed_at, next_sync_at) WHERE ((event_id IS NULL) AND (session_id IS NULL))',
    'meeting sync claim index should cover claim and retry timestamps for orphan meetings'
);

-- Test: meeting_auto_end_check_outcome indexes should match expected
select indexes_are('meeting_auto_end_check_outcome', array[
    'meeting_auto_end_check_outcome_pkey',
    'meeting_auto_end_check_outcome_display_name_key'
]);

-- Test: meeting_provider indexes should match expected
select indexes_are('meeting_provider', array[
    'meeting_provider_display_name_key',
    'meeting_provider_pkey'
]);

-- Test: notification indexes should match expected
select indexes_are('notification', array[
    'notification_pkey',
    'notification_dead_letter_idx',
    'notification_delivery_claimed_at_idx',
    'notification_kind_idx',
    'notification_not_processed_idx',
    'notification_processing_claimed_at_idx',
    'notification_template_data_id_idx',
    'notification_user_id_idx'
]);

-- Test: notification dead-letter index should be partial on failed and unknown notifications
select is(
    (select indexdef from pg_indexes where indexname = 'notification_dead_letter_idx'),
    'CREATE INDEX notification_dead_letter_idx ON public.notification USING btree (delivery_status) WHERE (delivery_status = ANY (ARRAY[''failed''::text, ''delivery-unknown''::text]))',
    'notification dead-letter index should be partial on failed and unknown notifications'
);

-- Test: notification processing claim index should be partial on processing notifications
select is(
    (select indexdef from pg_indexes where indexname = 'notification_processing_claimed_at_idx'),
    'CREATE INDEX notification_processing_claimed_at_idx ON public.notification USING btree (delivery_claimed_at) WHERE (delivery_status = ''processing''::text)',
    'notification processing claim index should be partial on processing notifications'
);

-- Test: notification template data index should be partial on non-null template data ids
select is(
    (select indexdef from pg_indexes where indexname = 'notification_template_data_id_idx'),
    'CREATE INDEX notification_template_data_id_idx ON public.notification USING btree (notification_template_data_id) WHERE (notification_template_data_id IS NOT NULL)',
    'notification template data index should be partial on non-null template data ids'
);

-- Test: notification_attachment indexes should match expected
select indexes_are('notification_attachment', array[
    'notification_attachment_pkey',
    'notification_attachment_attachment_id_idx'
]);

-- Test: notification category indexes should match expected
select indexes_are('notification_category', array[
    'notification_category_pkey',
    'notification_category_display_name_key'
]);

-- Test: notification_kind indexes should match expected
select indexes_are('notification_kind', array[
    'notification_kind_name_key',
    'notification_kind_pkey'
]);

-- Test: notification_template_data indexes should match expected
select indexes_are('notification_template_data', array[
    'notification_template_data_hash_idx',
    'notification_template_data_pkey'
]);

-- Test: password_reset_token indexes should match expected
select indexes_are('password_reset_token', array[
    'password_reset_token_pkey',
    'password_reset_token_created_at_idx',
    'password_reset_token_user_id_key'
]);
select index_is_unique('password_reset_token', 'password_reset_token_user_id_key');

-- Test: password_reset_token created_at index should index created_at for cleanup sweeps
select is(
    (select indexdef from pg_indexes where indexname = 'password_reset_token_created_at_idx'),
    'CREATE INDEX password_reset_token_created_at_idx ON public.password_reset_token USING btree (created_at)',
    'password_reset_token created_at index should index created_at for cleanup sweeps'
);

-- Test: payment job indexes should match expected
select indexes_are('payment_job', array[
    'payment_job_pkey',
    'payment_job_claimed_at_idx',
    'payment_job_event_purchase_id_idx',
    'payment_job_idempotency_key_key',
    'payment_job_unfinished_idx',
    'payment_job_work_idx'
]);
select index_is_unique('payment_job', 'payment_job_idempotency_key_key');

-- Test: payment_job unfinished index should be partial on unfinished jobs
select is(
    (select indexdef from pg_indexes where indexname = 'payment_job_unfinished_idx'),
    'CREATE INDEX payment_job_unfinished_idx ON public.payment_job USING btree (payment_job_id) WHERE (status <> ''completed''::text)',
    'payment_job unfinished index should be partial on unfinished jobs'
);

-- Test: payment_provider indexes should match expected
select indexes_are('payment_provider', array[
    'payment_provider_display_name_key',
    'payment_provider_pkey'
]);

-- Test: region indexes should match expected
select indexes_are('region', array[
    'region_pkey',
    'region_name_community_id_key',
    'region_normalized_name_community_id_key',
    'region_community_id_idx'
]);

-- Test: session indexes should match expected
select indexes_are('session', array[
    'session_pkey',
    'session_cfs_submission_id_unique_idx',
    'session_event_id_idx',
    'session_meeting_sync_claim_idx',
    'session_meeting_sync_idx',
    'session_session_kind_id_idx'
]);

-- Test: session meeting sync claim index should be partial on out of sync or claimed sessions
select is(
    (select indexdef from pg_indexes where indexname = 'session_meeting_sync_claim_idx'),
    'CREATE INDEX session_meeting_sync_claim_idx ON public.session USING btree (meeting_sync_claimed_at, meeting_next_sync_at) WHERE ((meeting_in_sync = false) OR (meeting_sync_claimed_at IS NOT NULL))',
    'session meeting sync claim index should be partial on out of sync or claimed sessions'
);

-- Test: session_label indexes should match expected
select indexes_are('session_label', array[
    'session_label_pkey',
    'session_label_event_label_id_idx'
]);

-- Test: session_proposal indexes should match expected
select indexes_are('session_proposal', array[
    'session_proposal_pkey',
    'session_proposal_co_speaker_user_id_idx',
    'session_proposal_session_proposal_level_id_idx',
    'session_proposal_status_id_idx',
    'session_proposal_user_id_idx'
]);

-- Test: session_proposal_level indexes should match expected
select indexes_are('session_proposal_level', array[
    'session_proposal_level_display_name_key',
    'session_proposal_level_pkey'
]);

-- Test: session_proposal_status indexes should match expected
select indexes_are('session_proposal_status', array[
    'session_proposal_status_display_name_key',
    'session_proposal_status_pkey'
]);

-- Test: session_speaker indexes should match expected
select indexes_are('session_speaker', array[
    'session_speaker_pkey',
    'session_speaker_session_id_idx',
    'session_speaker_user_id_idx'
]);

-- Test: session_kind indexes should match expected
select indexes_are('session_kind', array[
    'session_kind_pkey',
    'session_kind_display_name_key'
]);

-- Test: site indexes should match expected
select indexes_are('site', array[
    'site_pkey',
    'site_singleton_idx'
]);

-- Test: user indexes should match expected
select indexes_are('user', array[
    'user_pkey',
    'user_email_lower_idx',
    'user_linuxfoundation_identity_idx',
    'user_member_order_idx',
    'user_name_lower_idx',
    'user_name_lower_pattern_idx',
    'user_tsdoc_idx',
    'user_username_lower_idx',
    'user_username_lower_pattern_idx'
]);

-- Test: user badge indexes should match expected
select indexes_are('user_badge', array[
    'user_badge_pkey',
    'user_badge_status_list_index_key',
    'user_badge_awarded_at_idx',
    'user_badge_badge_id_idx',
    'user_badge_badge_id_user_id_active_idx',
    'user_badge_event_id_idx',
    'user_badge_group_id_awarded_at_idx',
    'user_badge_snapshot_image_file_name_idx',
    'user_badge_status_list_revoked_idx',
    'user_badge_user_id_display_order_idx',
    'user_badge_user_id_listed_display_order_idx'
]);
select index_is_unique('user_badge', 'user_badge_badge_id_user_id_active_idx');
select index_is_unique('user_badge', 'user_badge_status_list_index_key');
select index_is_unique('user', 'user_email_lower_idx');
select index_is_unique('user', 'user_linuxfoundation_identity_idx');
select index_is_unique('user', 'user_username_lower_idx');

-- Test: user member order index should match the group member listing order
select is(
    (select indexdef from pg_indexes where indexname = 'user_member_order_idx'),
    'CREATE INDEX user_member_order_idx ON public."user" USING btree (((name IS NOT NULL)) DESC, lower(name), lower(username), user_id)',
    'user member order index should match the group member listing order'
);

-- Test: user name pattern index should support lowercase prefix searches
select is(
    (select indexdef from pg_indexes where indexname = 'user_name_lower_pattern_idx'),
    'CREATE INDEX user_name_lower_pattern_idx ON public."user" USING btree (lower(name) text_pattern_ops)',
    'user name pattern index should support lowercase prefix searches'
);

-- Test: user username pattern index should support lowercase prefix searches
select is(
    (select indexdef from pg_indexes where indexname = 'user_username_lower_pattern_idx'),
    'CREATE INDEX user_username_lower_pattern_idx ON public."user" USING btree (lower(username) text_pattern_ops)',
    'user username pattern index should support lowercase prefix searches'
);

-- Test: user group notification mute indexes should match expected
select indexes_are('user_group_notification_mute', array[
    'user_group_notification_mute_pkey',
    'user_group_notification_mute_group_id_idx'
]);

-- Test: user notification opt-out indexes should match expected
select indexes_are('user_notification_opt_out', array[
    'user_notification_opt_out_pkey'
]);

-- Test: utm medium indexes should match expected
select indexes_are('utm_medium', array[
    'utm_medium_pkey'
]);

-- ============================================================================
-- CLEANUP
-- ============================================================================

select * from finish();
rollback;

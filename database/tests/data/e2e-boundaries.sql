-- Extra seed data for the e2e boundary suite (tests/e2e/boundaries).
--
-- Loaded after e2e.sql into the boundary stack only, before the redirector starts: it reads its
-- mappings once at startup. Load through `just e2e-tests-boundaries` (OCG_E2E_EXTRA_SEED).
begin;

-- Legacy site of the first community, so the redirector sends the paths it does not know there.
-- The second community keeps none and falls back to its community page.
insert into community_redirect_settings (community_id, base_legacy_url)
values ('11111111-1111-1111-1111-111111111111', 'https://legacy.example.com');

commit;

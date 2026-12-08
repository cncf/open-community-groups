# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.8.0] - 2026-12-08

### Added

- Ticketed and paid events with Stripe Connect, platform fees, automatic refunds
  on cancellation, invoices and taxes, and external payments support (#405,
  #591, #603, #633, #642, #643, #644, #645, #673, #698)
- Event waitlist support with invite offers and remaining capacity display
  (#389, #564, #699, #706)
- Invite-only events, attendee invitations, and invitation request reviews (#420,
  #511, #660, #661, #667)
- Attendee registration questions and configurable registration date windows
  (#529, #562)
- Recurring events creation and management (#418)
- Event co-hosting and event organizers management (#542, #712, #750)
- Post-event surveys (#746)
- Event analytics and page view tracking with UTM parameters (#376, #736, #739)
- Event reminder notifications and attendee list CSV export (#346, #469, #708)
- Event preview in group dashboard, test events, Luma event links, and agenda
  label filters (#495, #496, #505, #729)
- Experimental Open Badges support (#617)
- Parent-child group relationships and pretty group slugs (#513, #586)
- Community regions and categories management (#359)
- Multiple roles in community and group teams with management restrictions and
  final-member protection (#357, #367, #481)
- Community, group, and user audit logs (#398)
- Group inbox, community contact tab with group filtering, and targeted attendee
  emails (#566, #716, #726, #752)
- Ad banners for groups and events (#535, #538, #714) and featured group
  sponsors (#410)
- Dark mode support (#770)
- Password reset and email verification resend flows (#807)
- User notification preferences (#717)
- "My events" and groups sections in user dashboard (#371, #618)
- Image cropping in uploads (#637)
- Dedicated 404 page (#451) and automatic refresh when a new version is
  available (#501)
- Bluesky social links and GitHub profile URL (#345, #494)
- Zoom host pool for concurrent meetings, automatic meeting ending, join
  instructions, recording URL overrides, and option to disable recordings (#353,
  #355, #411, #433, #470)
- Standalone `ocg-redirector` service with multi-community and legacy fallback
  support (#377, #378, #408, #434)
- Prometheus metrics listener, `/livez` liveness endpoint, and background queue
  health reporting (#822)
- Opt-in public and per-user rate limiting (#774, #808)
- Global security headers, build-time script-hash CSP, and fail-closed CSRF
  protection (#803, #804)
- Configurable database SSL verification (#628) and SMTP CA trust support
- Product and operator documentation, including Zoom and payments setup guides
  (#366, #419, #647, #649, #764)
- End-to-end Playwright test suite (including boundary tests) and frontend
  JavaScript unit tests (#397, #404, #641, #686, #835)

### Changed

- **Breaking (Helm chart `0.8.0`)**:
  - `server.cookie.secure` now defaults to `true` (set `false` only for
    plain-HTTP local/dev deployments).
  - `server.service.type` and `redirector.service.type` now default to
    `ClusterIP` instead of `NodePort` (set `service.type: NodePort` if you
    expose node ports, pin `service.ports[].nodePort`, or use an Ingress
    controller requiring NodePort backends). Supported Service types are now
    validated to `ClusterIP`, `NodePort`, and `LoadBalancer`.
  - Updated chart `appVersion` to `0.8.0` (the default server `/livez` probes
    and `redirector` image require `v0.8.0` or later).
  - Replaced the Bitnami `postgresql` subchart with a minimal built-in
    PostgreSQL 17 + PostGIS deployment (`docker.io/postgis/postgis:17-3.6`,
    UID/GID `999`) intended only as a quick try/install mechanism (use an
    external managed PostgreSQL 17+ instance with PostGIS for production).
    - Credentials and database name now come directly from
      `db.{dbname,user,password}`; legacy Bitnami keys (`postgresql.auth.*`,
      `postgresql.primary.*`, `postgresql.global.*`) were removed and are now
      rejected at render time.
    - External databases must set `postgresql.enabled=false` together with
      `db.host`; setting `db.host` or `db.sslMode=require` / TLS verification
      with `postgresql.enabled=true` is now rejected.
    - `docker.io/postgis/postgis:17-3.6` is `linux/amd64`-only; ARM-only
      clusters must override `postgresql.image` even with an external database
      (`check-db-ready` uses the same image).
    - In-place `helm upgrade` is unsupported when `postgresql.enabled` is
      `true` (the StatefulSet selector, PVC template, PostgreSQL major version,
      and UID all changed). Avoid `--reuse-values` when upgrading so old image
      and security defaults are not carried forward.
    - To migrate existing bundled data to an external database (recommended):
      1. Scale down `server` (and `redirector`) to stop writes, then dump data
         from the old release *before* upgrading.
      2. Restore and verify it into an empty external PostgreSQL 17 + PostGIS
         database.
      3. Upgrade with `postgresql.enabled=false` and `db.host` set, retaining
         the old PVC until cutover is verified.
    - To reinstall with the bundled convenience database:
      1. Scale down `server` (and `redirector`) to stop writes, dump data
         *before* upgrading, uninstall, and install fresh (the new PVC is named
         `pgdata-<release>-postgresql-0`, leaving the old Bitnami
         `data-<release>-postgresql-0` PVC intact until you delete it).
      2. Keep `server` (and `redirector`) scaled down, recreate the empty
         database (or run `pg_restore --clean --create -d postgres`), restore
         the dump, and run `helm upgrade` to reconcile migrations.
- Hardened Helm chart and container images to run as non-root UID `10001` with
  read-only root filesystems, probes, PDBs, optional HPA, NetworkPolicies, and
  Prometheus ServiceMonitor support (#788, #825)
- Updated `dbmigrator` image to Tern v2 (#691)
- Hardened authentication, backend, redirector, and database layers (#652, #655,
  #675, #676, #801, #805, #806, #823)
- Added database unit-of-work transactions, pool and TCP timeouts, bounded
  caches, graceful shutdown draining, and bounded restarts for panicked workers
  (#556, #557, #558, #563, #725, #783, #790, #796, #824)
- Offloaded image and badge CPU work, added S3 outbound timeouts, and improved
  email rate limiting, SMTP retries, and Zoom token refresh/retry handling
  (#480, #532, #553, #590, #792, #794, #795, #797, #798, #819)
- Replaced Leaflet with MapLibre and OpenFreeMap (#671)
- Redesigned event check-in and improved dashboards, mobile responsiveness,
  calendar/map search, attendees/waitlist/requests tables, and sign-in/sign-up
  flows (#402, #567, #573, #575, #579, #621, #650, #700, #701, #730, #756, #765,
  #767)
- Slimmed global head, lazy-loaded group tab modules, minified Tailwind output,
  and eliminated static asset bloat (#810, #813, #814)
- Some UI and accessibility improvements (#354, #375, #380, #391, #395, #430,
  #445, #467, #487, #507, #517, #724, #769)
- Database query performance improvements and `plpgsql_check` validation (#425,
  #718, #754, #780, #787)
- Hardened CI/CD pipelines, added Helm/Dockerfile/oxlint/DB contract checks, and
  parallelized E2E test runs (#341, #677, #751, #791, #802, #811, #828, #832)
- Upgraded dependencies and base images (#372, #401, #442, #568, #572, #580,
  #636, #742, #749, #768)

### Fixed

- Fix XSS in error alerts (#666)
- Fix transaction leak on cancelled unit of work begin (#782)
- Fix Stripe Connect no-ops, checkout email, fee refund currency/retry matching,
  and onboarding checks (#595, #663, #680, #682, #695, #696, #793)
- Fix SMTP TLS mode selection and notification email rendering across clients
  (#460, #479)
- Fix meeting sync state for started events and drop meeting confirmation on
  event date changes (#489, #722)
- Fix capacity issue updating events and disable accepting sold-out ticket
  requests (#531, #704)
- Handle missing group and event pages with 404s, exclude deleted entities from
  redirects, and fix event search `date_to` and virtual upcoming events filters
  (#421, #446, #447, #458)
- Prevent event data loss on stale deploy and fix stuck deployment refresh
  overlay and docs reload loop (#520, #665, #713, #732)
- Fix HTMX history restore DOM readiness guards, 429 history navigation reload,
  dashboard navigation, and reset page auth actions (#816, #817, #818, #821)
- Fix image crop output type/size limit, group short description saving, and
  header logo layout/blink issues (#688, #710, #771, #772)
- Fix various UI, dashboard, and E2E-exposed issues (#347, #360, #382, #385,
  #436, #437, #471, #549, #659, #679, #681, #834)

## [0.7.0] - 2026-02-12

### Added

- Support multiple communities in a single site (#284)
- Call for speakers feature (#324)
- Session proposals co-speaker invitation workflow (#338)
- Site stats page (#318)
- Pagination to some dashboard pages (#315)
- Share buttons in group/event pages (#311)
- Allow checking in attendees manually (#307)
- Group team now receives members notifications (#312)
- Validate images dimensions (#293)
- Option to redirect from previous hostnames (#291)

### Changed

- Allow bypassing session bounds check (#337)
- Allow updating all fields for past events (#328)
- Improve how notifications template data is stored (#258)
- Move attendees to event page (#304)
- Use community and group logos as default (#305)
- Only feature communities with content in home page (#302)
- Some database improvements (#333)
- Some improvements getting pending notifications (#257)
- Some improvements listing user groups (#303)
- Some UI improvements (#295, #308, #317, #320, #339)
- Upgrade dependencies and base images (#281, #319)

### Fixed

- Display inactive groups in community dashboard (#313)
- Capacity cannot be below current attendees count (#309)
- Events must have a start date to be published (#310)
- Fix issue in Helm chart (#290)
- Improve error deleting sponsor if used by events (#314)
- Preserve search query on events/groups toggle (#271)
- Show location on event page when coords missing (#256)

## [0.6.0] - 2025-12-18

### Added

- Event speakers notifications (#252)
- Justfile (#248, #250)
- Allow setting group and event coordinates (#245)
- Auto generate slugs for groups and events (#244)
- Zoom meetings integration (#236)

### Changed

- Hide map view on events search (#254)
- Improve location handling in community site (#253)
- Remove banner from event and group (#249)
- Improve management of groups and events location (#247)
- Improve input validation and integrity checks (#246)
- Upgrade dependencies and base images (#243)
- Some refactoring in database functions tests (#241)

### Fixed

- Users search should only return verified users (#251)

## [0.5.0] - 2025-12-01

### Added

- Initial version

# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **Breaking (Helm chart `0.2.0`)**:
  - `server.cookie.secure` now defaults to `true` (set `false` only for
    plain-HTTP local/dev deployments).
  - `server.service.type` and `redirector.service.type` now default to
    `ClusterIP` instead of `NodePort` (set `service.type: NodePort` if you
    expose node ports, pin `service.ports[].nodePort`, or use an Ingress
    controller requiring NodePort backends). Supported Service types are now
    validated to `ClusterIP`, `NodePort`, and `LoadBalancer`.
  - Synced chart `appVersion` to `0.7.0`; set `imageTag` to a post-`v0.7.0`
    image (or override the server `/livez` probes; `redirector` also requires a
    post-`v0.7.0` image) when deploying this chart.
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

# E2E Tests

Playwright end-to-end tests for Open Community Groups. They run against a real
server and a dedicated PostgreSQL database seeded with fixed test data.

## Prerequisites

- Node.js 22.15+
- PostgreSQL 17+ with `pgcrypto` and `postgis`
- Rust toolchain
- `tailwindcss`, `tern` (2.3.0+) and `just` on `PATH`
- `openssl` on `PATH`, for the [boundary suite](#boundary-suite) and the
  [script tests](#script-tests)

## Running the Suite

```sh
# Install Playwright and browsers
just e2e-install

# Drop, create, migrate and seed the e2e database
just e2e-db-reset

# Start the e2e server (keep it running in another terminal)
just e2e-server

# Run the default suite (every project in playwright.config.js, not boundaries)
just e2e-tests
```

Seeded `e2e-*` users log in with the password `Password123!`.

### Parallel Runs

`just e2e-tests` uses one worker because tests share the seeded database. To
run the chromium projects faster, give each worker a stack of its own:

```sh
just e2e-tests-parallel
OCG_E2E_PARALLEL_WORKERS=6 just e2e-tests-parallel
OCG_E2E_SERVER_BINARY=target/debug/ocg-server just e2e-tests-parallel \
  --project=chromium-deep site/common/not-found.spec.js
```

The recipe runs `scripts/parallel.sh`, which builds the server, then migrates
a template database (`ocg_tests_parallel_e2e` by default), clones it per
worker (`ocg_tests_parallel_N_e2e`) and loads the seed into every clone. It
starts one server per worker on ports `9101` and up and runs Playwright with
one worker per stack. It does not touch the `just e2e-server` database or
port. `stacks.js` binds each worker to its stack through `OCG_E2E_STACKS`,
and the preflight checks every stack. The smoke projects (`firefox-smoke`,
`webkit-smoke`, `webkit-mobile-smoke`) only run when selected with
`--project`. Playwright runs with `fullyParallel`, so the tests of one file
may run on different workers and stacks, in any order.

- Projects: without a `--project` argument the `chromium-deep` and
  `chromium-mobile-deep` projects run; any `--project` argument replaces that
  default.
- Server build: the script runs `cargo build -p ocg-server` before every run
  and starts the binary in `${CARGO_TARGET_DIR:-target}/debug`. Cargo decides
  what is stale, so the build is a no-op when nothing changed and rebuilds the
  assets after `just server-dev` switched the build mode.
  `OCG_E2E_SERVER_BINARY` names an executable to run instead, absolute or
  relative to the repository root, and skips the build. Release builds exclude
  `static/images/e2e/` unless compiled with `OCG_INCLUDE_E2E_ASSETS=1`.
- One run at a time: a run holds the lock file
  `$TMPDIR/ocg-e2e-parallel.lock` until it exits, and a second
  `just e2e-tests-parallel` waits for it (`OCG_E2E_LOCK_WAIT_SECS`, 1800 by
  default) instead of sharing its databases and ports. A run that died
  without releasing the lock is detected by its PID and its lock is taken
  over; the new run stops if something still listens on one of its ports,
  such as a server the dead run left behind. The lock sits next to the run
  folder, so runs only take turns when they share `TMPDIR`.
- Shutdown: after Playwright finishes or is interrupted, the servers are
  stopped with `SIGINT`, so they skip the drain delay and exit cleanly. The
  recipe exits with Playwright's status.
- Output: reports and artifacts go to the usual folders. Server logs
  (`server-N.log`), the run start on the database clock (`run-started-at`),
  the stack list (`stacks.json`) and the coverage reports (`route-hits.json`
  and `db-coverage.json`, see [Coverage Reports](#coverage-reports)) go to
  `$TMPDIR/ocg-e2e-parallel/`, which each run recreates.
  `OCG_E2E_RUN_ARCHIVE` names a folder that also keeps them, with the blob
  report and the run timing, for merging several runs (see [CI](#ci)).

The databases are kept after the run so a failure can be inspected. Each run
recreates them under the same names, so they do not pile up: there is the
template plus one per worker of the largest run. To drop one, for example:

```sh
OCG_E2E_DB_NAME=ocg_tests_parallel_1_e2e just db-drop-tests-e2e
```

### Fast Check Loop

`just e2e-check` runs specs on an isolated stack of its own, for checking a
change while working on it. It needs no running server and can run next to
`just e2e-server` or an in-flight `just e2e-tests-parallel`:

```sh
just e2e-check site/home/home.spec.js
just e2e-check dashboard/group/events --project=chromium-deep
OCG_E2E_PARALLEL_WORKERS=2 just e2e-check site/event site/group
```

It runs the same `scripts/parallel.sh` with one worker by default and these
differences:

- Names: the run is called `check`, so it uses the databases
  `ocg_tests_check_e2e` (template) and `ocg_tests_check_N_e2e`, ports `9201`
  and up, the run folder `$TMPDIR/ocg-e2e-check/` and the lock
  `$TMPDIR/ocg-e2e-check.lock`, and Playwright writes to `test-results-check/`
  and `playwright-report-check/`. Playwright empties its results folder when
  it starts, so sharing `test-results/` would delete the route attribution
  and JS coverage records of a parallel run in flight. Under `CI=1`, runs
  without `OCG_E2E_RUN_ARCHIVE` share `blob-report/`, so set a distinct
  `OCG_E2E_RUN_ARCHIVE` per concurrent `CI=1` run.
- Template: the migrated template database is kept between runs. Its comment
  stores a fingerprint of `database/migrations` and `config/tern.conf`
  (`scripts/template-fingerprint.js`), and the template is migrated again
  only when the fingerprint changes. The seed is loaded into each stack
  database on every run, never into the template, because its rows are
  relative to the time it is loaded; an edited seed file therefore shows up
  in the next run without migrating.
- Reports: the post-run route and DB coverage reports are skipped, since a
  partial run gives no meaningful lists.

Two overlapping `just e2e-check` runs take turns through the lock. Every run
that builds the server shares the Cargo target folder and `ocg-server/dist`,
so editing server code or assets while another run is in flight rebuilds the
assets under its servers.

`scripts/parallel.sh` documents every option, including the run name, the
base port, the server configuration and extra background services, for runs
that need a stack shaped differently.

### Boundary Suite

The specs under `boundaries/` need a stack the default suite cannot share: a
server that enforces rate limits, the redirector, an SMTP server that
receives the emails the server delivers, and a server that stops so what it
writes on shutdown can be read. `just e2e-tests-boundaries` starts that
stack and runs them. It needs `openssl` on `PATH`, and can run next to any
other e2e run:

```sh
just e2e-tests-boundaries
just e2e-tests-boundaries rate-limit.spec.js
just e2e-tests-boundaries --repeat-each=3 --retries=0
```

The recipe runs `scripts/boundaries.sh`, which builds the redirector,
creates the certificate of the SMTP server and hands over to
`scripts/parallel.sh` with these differences from a parallel run (spec paths
are relative to `tests/e2e/boundaries`):

- Names: the run is called `boundaries`, so it uses the databases
  `ocg_tests_boundaries_e2e` (template, kept between runs like the one of
  `just e2e-check`) and `ocg_tests_boundaries_1_e2e`, the run folder
  `$TMPDIR/ocg-e2e-boundaries/`, the lock `$TMPDIR/ocg-e2e-boundaries.lock`,
  and the Playwright folders `test-results-boundaries/` and
  `playwright-report-boundaries/`.
- One worker, always: the specs spend rate limit budgets and read the
  redirector, which belong to the whole stack, and the fixtures clean up on
  the assumption that no other test uses the database. The recipe refuses
  any other `OCG_E2E_PARALLEL_WORKERS`.
- Server: one, on port `9301` (`OCG_E2E_BASE_PORT`), with
  `config/server-boundaries.yml`: `config/server.yml` plus enforced rate
  limits, with two small budgets the specs exhaust. The limiter reads the
  client address from `X-Forwarded-For`, and `boundaries/fixtures.js` gives
  every test an address of its own, so a test shares its budgets with no
  other test or repetition. Specs import `test` and `expect` from that file.
- Redirector: `boundaries/services.sh` starts it on the next port (`9302`)
  against the same database, with `http://localhost:9301` as its redirect
  target, so it serves the hosts under `redirects.localhost`. It reads its
  mappings once at startup, so they come from the seed:
  `database/tests/data/e2e-boundaries.sql` is loaded after the usual seed,
  into this stack only. `OCG_E2E_REDIRECTOR_BINARY` names a prebuilt binary
  and skips the build, like `OCG_E2E_SERVER_BINARY`. Its log is
  `services.log` in the run folder.
- Emails: `boundaries/services.sh` also starts `boundaries/smtp-capture.js`,
  an SMTP server on the port after the redirector's (`9303`). The server
  delivers every email to it over STARTTLS: the launcher creates a
  certificate authority and a certificate for `localhost` with `openssl`
  for each run, gives the certificate to the SMTP server and the authority
  to the server (`email.smtp.ca_cert`), and points the server at that port
  of `localhost`. The certificate, its key and the authority are kept in the
  environment of the run only. The SMTP server accepts a message only over
  TLS and after authentication, and appends it to `smtp-messages.jsonl` in
  the run folder; `boundaries/mailbox.js` reads the subject, the HTML body
  and the attachments of the ones sent to an address (`readEmails`). The
  delivery workers look for new notifications every 15 seconds, so an email
  can take that long to arrive, and `boundaries/email-delivery.spec.js` waits
  up to 25 seconds for it. It has one delivery per test, to an account the
  test owns, and reads the email once the notification is recorded as
  delivered, so nothing is in flight when the fixtures remove it. Because of
  the 15-second polling interval, each of those tests can add up to about 15
  seconds (25 at most) per repetition to a run that must stay under the five
  minutes of the post-stop probe. The emails of the other specs are delivered
  too, and ignored. The SMTP server logs to `services.log` too.
- Configuration: `playwright.boundaries.config.js`, which takes everything
  it does not set from `playwright.config.js` and has one project,
  `chromium-boundaries`. `just e2e-tests` never collects these specs
  (`testIgnore` in `playwright.config.js`), and the preflight of this
  configuration (`boundaries/preflight.js`) waits for the redirector and the
  SMTP server and refuses to run without the stack, so running the
  configuration by hand fails before any test.
- Post-stop probe: the activity tracker keeps page views in memory and
  writes them every five minutes and when the server stops, so no test can
  wait for them. `boundaries/activity-tracker.spec.js` views an owned event,
  checks that nothing is stored yet and appends the event, with the counters
  it expects, to `activity-probes.jsonl` in the run folder. Once the server
  has stopped, `boundaries/activity-probe.js` compares the stored counters,
  removes the events that match and fails the run on any mismatch. The run
  also fails when the server, the redirector or the SMTP server had to be
  killed or exited with an error, since the probe then checked no clean
  shutdown. A run limited to other specs, or longer than five minutes (the
  periodic write may then have stored the views), proves nothing about the
  shutdown: it passes with a note, and fails with
  `OCG_E2E_ACTIVITY_PROBE_REQUIRED=1`.
- Reports: the post-run route and DB coverage reports are skipped. The
  coverage gates describe the default stack, so a route or function only
  the boundary suite reaches still needs an allowlist entry.

### Other Commands

```sh
# One spec file (path relative to tests/e2e), extra flags go to Playwright
just e2e-tests-file dashboard/common/session.spec.js --project=chromium-deep

# One project
just e2e-tests --project=chromium-deep

# Playwright UI / headed browser
just e2e-tests --ui
just e2e-tests --headed

# Write missing and rewrite mismatched ARIA snapshots (see ARIA Snapshots)
just e2e-update-snapshots

# Server with auto-reload, and a psql session on the e2e database
just e2e-server-watch
just db-client-tests-e2e
```

Format and lint the suite with `just frontend-fmt-and-lint`.

## Configuration

All recipes, the server, tern, psql and Playwright share these variables,
exported by the `justfile`:

| Variable              | Default                 |
| --------------------- | ----------------------- |
| `OCG_E2E_DB_HOST`     | `OCG_DB_HOST`           |
| `OCG_E2E_DB_PORT`     | `OCG_DB_PORT`           |
| `OCG_E2E_DB_USER`     | `OCG_DB_USER`           |
| `OCG_E2E_DB_PASSWORD` | `OCG_DB_PASSWORD`       |
| `OCG_E2E_DB_NAME`     | `ocg_tests_e2e`         |
| `OCG_E2E_BASE_URL`    | `http://127.0.0.1:9001` |

`OCG_PG_BIN` optionally points at a PostgreSQL `bin` directory (default:
Homebrew PostgreSQL 17). The `justfile` prepends it to `PATH` for psql and
Playwright recipes; `tests/e2e/database.js` reads it directly when Playwright
runs outside `just`.

`OCG_E2E_DB_NAME` must end in `_e2e`; destructive recipes and
`tests/e2e/database.js` refuse any other name. The server profile is
`config/server.yml` (fake Stripe and Zoom credentials) and the tern
configuration is `config/tern.conf`. The profile points SMTP at port `19025`,
where nothing listens, so the suite's emails are never delivered: a local
mail catcher on its usual port would deliver them and change the
notification rows tests assert. `config/server-boundaries.yml` is the same
profile with enforced rate limits, for the
[boundary suite](#boundary-suite); a key added to one goes into the other,
which `scripts/boundaries-config.test.js` checks. The launcher of that suite
replaces the SMTP host and port and sets the trusted CA through the
environment, so its emails are delivered to the SMTP server of its stack.

Playwright only collects `*.spec.js` files (`testMatch` in
`playwright.config.js`); the `*.test.js` files in `scripts/` are
`node --test` suites (see [Script Tests](#script-tests)). The specs under
`boundaries/` are left to `playwright.boundaries.config.js` (`testIgnore`),
so each configuration lists a set of its own. While looking for specs it
skips the generated folders listed in `tests/e2e/.gitignore`
(`respectGitIgnore`), because another run may be emptying its results folder
at that moment. A new generated folder goes in that file, in the root
`.gitignore` (the only one Prettier reads) and, if its name does not already
match `SKIPPED_FOLDER_PATTERN`, in `scripts/suite-modules.js` so the locator
and ARIA snapshot checks skip it too.

`OCG_E2E_BROWSER_HEALTH` sets what the `browserHealth` fixture does with
unexpected page errors and server 5xx responses: `enforce` (default) fails the
test, `report` only annotates it, as a local override while investigating. The
`reporters/diagnostics.js` reporter prints the `browser-health`,
`browser-health-allowed` and `navigation-retry` annotations of a run, grouped
by type, and appends them to `$GITHUB_STEP_SUMMARY` in CI. It never changes
the exit status.

`OCG_E2E_ROUTE_ATTRIBUTION=1` makes the fixtures record which test made each
server request (see [Route Attribution](#route-attribution)).

`OCG_E2E_JS_COVERAGE=1` makes the fixtures record the JS coverage of the
Chromium projects (see [JS Coverage](#js-coverage)).

Before the first test, `preflight.js` checks `/health-check` and compares a
marker written by `just e2e-db-reset` with the one the server renders. If
they differ, the server and psql point at different databases.

## Coverage Reports

Coverage reports show what a run reached, not what it asserted: a route hit,
a called function or a written audit row is not a check of its result. Only
complete runs give meaningful lists.

CI blocks on route and DB function coverage from the merged default suite
(`functional` and `smoke`, see [CI](#ci); hits from `boundaries` do not
count). A new route needs a default-suite e2e hit or a
[route coverage](#route-coverage) allowlist entry (naming an `e2e`, `rust` or
`pgtap` test), and a new `plpgsql` or trigger function needs a default-suite
e2e call or a [DB function](#db-functions-and-audit-actions) allowlist entry
(naming a `pgtap` or `rust` test).

### Route Hits

With `RUST_LOG` enabling `ocg_route_hits=debug`, the server logs one route-hit
event per response inside its request span, which carries the matched route
and the request ID. `parallel.sh` sets
`RUST_LOG=ocg_server=debug,ocg_route_hits=debug` unless `RUST_LOG` is already
set. After the servers stop, it writes
`$TMPDIR/ocg-e2e-parallel/route-hits.json` and prints its counts. To print the
full list of the last parallel run, or of other server logs:

```sh
just e2e-route-hits
just e2e-route-hits /tmp/ocg-e2e-server.log --json /tmp/route-hits.json
```

The report groups hits by method and matched route into `2xx`, `3xx`,
`3xx-log-in`, `4xx` and `5xx`, and lists every 5xx response with its request
ID. `3xx-log-in` holds the requests the log-in guard rejected, whatever their
status: HTMX and fetch requests get no 3xx. Requests no route matched count as
`fallback`. The recipe fails when the logs have no hits or only `fallback`
ones.

`just e2e-server` logs to the terminal, so a single-server run must save the
server output to a file and pass it to the recipe:

```sh
RUST_LOG=ocg_server=debug,ocg_route_hits=debug just e2e-server \
  >/tmp/ocg-e2e-server.log 2>&1
```

### Route Attribution

With `OCG_E2E_ROUTE_ATTRIBUTION=1`, the fixtures record which test made each
server request, and `--attribution` joins those records to the route hits on
the request ID:

```sh
OCG_E2E_ROUTE_ATTRIBUTION=1 just e2e-tests-parallel --project=chromium-deep \
  dashboard/group/sponsors
just e2e-route-hits --attribution tests/e2e/test-results/route-attribution
```

Every browser context a test uses, including contexts registered with
`browserHealth.track(context)`, appends one line per same-origin response
carrying `x-request-id` to `test-results/route-attribution/<worker>.jsonl`
(one file per worker, so appends never interleave): `requestId`, `testId`,
`file`, `title` and `phase`. The phase is `fixture` while authenticated page
fixtures and `pageAs` log in and prepare the page, and `test` afterwards,
hooks included. The report adds the hits per phase and the tests that hit each
route in the `test` phase, and flags routes never hit in that phase. With
`OCG_E2E_ROUTE_ATTRIBUTION=1`, `parallel.sh` joins the records into its
`route-hits.json`. `--attribution` takes several folders, so the logs and
records of several runs merge into one report.

Limits:

- Only browser requests are recorded. `page.request` calls (such as the
  dashboard context selection), the preflight and other requests made outside
  the browser count as `unattributed`.
- Route mocks without `x-request-id`, cross-origin requests and responses that
  arrive after their context closed are not recorded.
- Playwright empties `test-results` at the start of every run, so the records
  and the server logs must come from the same run.
- As with hits, a request made in the `test` phase is not an assertion.

### Route Coverage

`scripts/route-coverage.js` compares the route hits with
`coverage/route-manifest.json`. A route is covered by a hit below 400 that is
not a log-in redirect (`2xx` or `3xx`). Every other route needs an entry in
`coverage/route-coverage-allowlist.json` with its `method` and `path`, a
`reason`, a `note` explaining it and the test that covers the route instead
(`coveredBy`). Reasons:

- `disabled-in-e2e`: the e2e configuration does not mount the route (OAuth2
  and OIDC log-in).
- `provider-only`: the route needs a real response from an external provider
  such as Stripe.
- `untraced`: the route is served outside the trace layer, so it emits no
  route-hit event (`/static/{*file}`).
- `non-2xx-by-design`: the route answers 4xx or 5xx by design in e2e. The
  entry also explains the 5xx responses of a covered route.
- `rust-only` and `pgtap-only`: e2e cannot reach the route, or reaching it
  would only repeat a handler or SQL branch, so a Rust or pgTAP test
  covers it.

`coveredBy` is `e2e:<spec>` (relative to `tests/e2e`), `pgtap:<path>`
(relative to the repository root), `rust:<test function>` or, for test names
several modules share, `rust:<file>::<test function>`. A Rust reference must
name a function annotated with `#[test]` or `#[tokio::test]`; production
functions, helpers and names that only appear in comments do not resolve.

After the servers stop, `parallel.sh` prints the summary. To print the full
lists for the last parallel run, or to fail like a blocking check:

```sh
just e2e-route-coverage
just e2e-route-coverage --blocking
just e2e-route-coverage --route-hits /tmp/route-hits.json --json /tmp/route-coverage.json
```

`--blocking` fails on:

- Uncovered routes without an entry.
- Allowlist errors: entries not in the manifest, duplicates and `coveredBy`
  values that name no existing test.
- Stale allowlist entries: allowlisted routes the run covered, so the entry
  must go. A `non-2xx-by-design` entry of a covered route is stale only when
  the run saw none of the 5xx responses it explains.

The check also warns, without failing, on 5xx hits of routes without a
`non-2xx-by-design` entry and on hit routes missing from the manifest, in two
separate lists. Only a complete run gives a meaningful uncovered list;
partial runs leave most routes uncovered.

### DB Functions and Audit Actions

`just e2e-db-reset` and every parallel stack set `track_functions = 'all'` on
the e2e database, so PostgreSQL counts calls per function. Setting it needs a
superuser; without one the recipes warn and the report has no data. Calls made
by test helpers through `psql` count too.

After the servers stop, `parallel.sh` writes
`$TMPDIR/ocg-e2e-parallel/db-coverage.json` and prints its counts. To print the
full lists of the last parallel run:

```sh
just e2e-db-coverage
# Single-server run: stop just e2e-server first, then read its database
just e2e-db-coverage --db ocg_tests_e2e
# Sum the reports of several runs, such as CI shards (absolute paths)
just e2e-db-coverage --merge /tmp/e2e-runs/functional-1/db-coverage.json \
  --merge /tmp/e2e-runs/functional-2/db-coverage.json
# Fail like the blocking check
just e2e-db-coverage --blocking
```

`--blocking` fails on uncalled `plpgsql` and trigger functions without an
entry, on allowlist errors and on stale allowlist entries.

The report sums the stacks (or the merged runs) and lists:

- Uncalled `plpgsql` and trigger functions without an entry in
  `coverage/db-function-allowlist.json`. Each entry gives the function, a
  reason and the test that covers it instead (`coveredBy`:
  `pgtap:<path>` or `rust:<test function>`, with the same forms as the
  route coverage allowlist). Add `"intermittent": true` when worker timing
  decides whether a run calls the function, such as a worker step that races
  the test cleanup or the server shutdown.
- Uncalled `sql` functions, informational only: the planner may inline them,
  so they are never counted.
- Allowlist errors: entries naming no public function or an `sql` one,
  duplicates and `coveredBy` values that name no existing test.
- Stale allowlist entries: entries of functions the run called, unless the
  entry is `intermittent`.
- Audit actions written since `run-started-at` (a time filter, so no rows are
  deleted) compared with the actions the functions in
  `database/migrations/functions` can write. A single-server run counts every
  row, seed included, unless `--since` is given.

The reports, `--merge` and the allowlist identify a function by its name, so
the report refuses a database with overloaded public functions. Overloading
one first needs the collection, the JSON reports and the allowlist moved to
schema-qualified identity signatures.

### JS Coverage

With `OCG_E2E_JS_COVERAGE=1`, every Chromium context a test uses (the same
contexts as route attribution) records the V8 coverage of its pages from
before their first navigation. Closing a page or its context through
`page.close()` or `context.close()` stops it, and each worker merges the
coverage of the scripts under `/static/js/` and writes it to
`test-results/js-coverage/raw/e2e-<worker>.json` when it exits. Firefox and
WebKit pages are not recorded. The unit tests write the same raw format to
`tests/unit/coverage/raw/` when run with `--coverage`, next to their lcov
report.

`scripts/js-coverage-report.js` merges both with
[monocart](https://github.com/cenfun/monocart-coverage-reports). By default
it reads `tests/e2e/test-results/js-coverage/raw/` (from `just e2e-tests` or
`just e2e-tests-parallel`); pass `--e2e <dir>` for another run's raw folder,
such as `tests/e2e/test-results-check/js-coverage/raw/`. It maps each served
script back to its file in `ocg-server/static/js` (the content hash is
stripped from e2e paths, and the import specifiers the servers rewrite are
aligned with the source), writes `e2e/`, `unit/` and `merged/` HTML reports
and `js-coverage-matrix.json` to `coverage-reports/js-coverage/`, and prints
which suites ran each module: `both`, `e2e-only`, `unit-only` or `neither`,
with their line coverage. Scripts served from other sources than the checkout
(a stale server build) are skipped and counted. `just e2e-js-coverage` needs
both `tests/unit` (with Chromium installed) and `tests/e2e` npm dependencies
installed.

```sh
OCG_E2E_JS_COVERAGE=1 just e2e-tests-parallel --project=chromium-deep site/event
# Unit tests with coverage, then the report (extra arguments go to the script)
just e2e-js-coverage
just e2e-js-coverage --summary
# Report only, from the raw folders of several runs, such as CI shards
node tests/e2e/scripts/js-coverage-report.js \
  --e2e /tmp/e2e-runs/functional-1/js-coverage \
  --e2e /tmp/e2e-runs/functional-2/js-coverage
```

Loading a module runs its top-level code, so a module counts as run by a
suite as soon as the suite loads it; the line coverage tells how much of it
ran.

### Rust Coverage

`just e2e-rust-coverage` measures which server handler and service lines the
e2e suite reaches compared with `cargo test`. It runs on demand only, never in
CI, and needs [cargo-llvm-cov](https://github.com/taiki-e/cargo-llvm-cov) and
the `llvm-tools-preview` rustup component. The recipe loads
`cargo llvm-cov show-env`, builds an instrumented server in
`target/llvm-cov-target` (the regular build is left alone), runs the chromium
suite with `--update-snapshots=none`, so it never writes ARIA snapshots, through
`just e2e-tests-parallel` (stopping the servers with SIGINT writes their
profiles) and exports `target/llvm-cov/e2e.lcov`. It then runs
`cargo test -p ocg-server` into `target/llvm-cov/unit.lcov`.
`scripts/rust-coverage-diff.js` compares both and writes
`target/llvm-cov/e2e-vs-unit.md`: the totals per area, then the lines of
`ocg-server/src/handlers` and `ocg-server/src/services` hit only by
`cargo test` or by neither, per file. Only lines the server binary
instruments count, so test-only code is left out. With `CARGO_TARGET_DIR`
set, both folders are created under it instead of `target`.

```sh
cargo install --locked cargo-llvm-cov
rustup component add llvm-tools-preview
# Extra arguments go to Playwright; the coverage of a failed run is partial
just e2e-rust-coverage
just e2e-rust-coverage site/event
# Compare two lcov files again
node tests/e2e/scripts/rust-coverage-diff.js --e2e /tmp/e2e.lcov \
  --unit /tmp/unit.lcov --out /tmp/e2e-vs-unit.md
```

The instrumented build compiles the dependencies again into its own target
dir, so the first run is slow.

## Script Tests

The scripts that gate CI have `node --test` suites next to them
(`scripts/*.test.js`): `changed-specs.js`, `check-aria-snapshots.js`,
`check-locators.js`, `covered-by.js`, `db-coverage.js`, `route-coverage.js`,
`template-fingerprint.js` and the file walker they share,
`suite-modules.js`. Three suites have no script: `boundaries-config.test.js`
compares the two server profiles in `config/`, and
`boundaries-mailbox.test.js` and `boundaries-smtp-capture.test.js` cover the
email parser and the SMTP server of the boundary suite
(`boundaries/mailbox.js` and `boundaries/smtp-capture.js`; the latter needs
`openssl` on `PATH`). Each script exports its pure functions and only runs
its command line when executed directly, so the tests import the functions
and also run the command line on fixtures (`route-coverage.js` and
`db-coverage.js` take `--allowlist`, and the former `--manifest`;
`check-locators.js` takes `--root`, and `check-aria-snapshots.js` `--root`,
`--allowlist` and `--seed`, for that). Most cases use fixtures; some also
check repository inputs (such as the committed manifest, allowlists, server
profiles, migration sources and spec graph).

```sh
node --test tests/e2e/scripts/*.test.js
```

`just frontend-unit-tests` and the CI JavaScript format job run them. They
only use Node built-ins, so they need no `npm ci`.

## Projects

- `chromium-deep`: every desktop test on Chromium.
- `chromium-mobile-deep`: tests tagged `@mobile` on a mobile device.
- `firefox-smoke`, `webkit-smoke`: desktop tests tagged `@smoke` on Firefox
  and WebKit (see [Tags and Accessibility](#tags-and-accessibility)).
- `webkit-mobile-smoke`: tests tagged both `@mobile` and `@smoke` on WebKit
  with the iPhone 12 descriptor (see
  [Tags and Accessibility](#tags-and-accessibility)).
- `chromium-boundaries`: the only project of
  `playwright.boundaries.config.js`, every test of the
  [boundary suite](#boundary-suite) on desktop Chromium.

Every project spreads `deepUseOverrides` (`playwright.config.js`), which pins
`colorScheme: "light"`, so the default suite renders light. Dark tests opt in
through `useTheme` (see [Helpers and Data Graphs](#helpers-and-data-graphs)).

WebKit mobile limits: Linux WebKit with a device descriptor is not iOS
Safari. It has no safe-area insets and no rubber-band scrolling, `dvh`
behaves like `vh`, `navigator.maxTouchPoints` is 0 and there is no
`CloseWatcher`. The project therefore catches engine-level breakage only.

ARIA snapshot tests are regular tests of the chromium projects (see
[ARIA Snapshots](#aria-snapshots)).

CI runs these projects on isolated stacks (see [CI](#ci)).

### ARIA Snapshots

ARIA snapshots (`toMatchAriaSnapshot`) record the accessibility tree of one
page region as YAML: roles, accessible names, text, states and link targets.
Together with the layout checks of `expectPageLayout` they replace pixel
screenshots, so they give the same result on every OS and need no
CI-rendered baselines.

- They catch: missing, renamed or reordered regions, headings, links,
  buttons and form fields, changed copy and wrong link targets, and added
  nodes, such as elements shown at the wrong viewport. Added nodes fail
  because the files start with `- /children: deep-equal` (see Conventions);
  without that line Playwright matches in contain mode, where the file only
  has to appear as an ordered subsequence of the tree. `expectPageLayout`
  adds horizontal overflow, key regions leaving the viewport and a
  stylesheet that does not apply.
- They do not catch styling: colour, spacing, font, size and alignment
  changes pass unnoticed. Review those changes in a browser.
- Files: `toMatchAriaSnapshot({ name })` reads `<name>.aria.yml` from the
  `<spec>-snapshots/` folder next to the spec
  (`expect.toMatchAriaSnapshot.pathTemplate` in `playwright.config.js`).
  Files are used instead of inline templates so specs stay short, each
  region is reviewed as a text diff of its own, and an update rewrites only
  the files that no longer match, keeping the regexes of the others.
- Helpers (`snapshots.js`): `expectAriaSnapshot(page, region, name)` waits
  for HTMX and the event attendance controls to settle, then matches the
  region. `expectPageLayout(page, { regions })` checks that the stylesheet
  applies (a computed-style check on the skip link), that the document is no
  wider than the viewport, and that each region is visible and horizontally
  inside the viewport. `navigateToPath` already fails when the stylesheet
  loads empty or with an error status. `enableDesktopVersion(page)` seeds
  the `localStorage` preference of the user menu's "Desktop version" item
  on the page's context, so later pages lay out at 1280px on mobile.

Updating, on any OS (it starts its own isolated stacks):

```sh
# Every aria.spec.js; missing files are written, mismatched ones rewritten
just e2e-update-snapshots
# Some specs or folders; Playwright flags in --flag=value form
just e2e-update-snapshots site/event --project=chromium-deep
```

A run without `--update-snapshots` also writes a missing file, but fails
the test, so CI never passes on a snapshot it has not compared.

Review the changed files with `git diff -- '*.aria.yml'` like code: every
changed line should follow from the change under review. An update loses
what was written by hand, so restore it (for example with
`git checkout -p`), then run the specs again with the
[repeat rule](#data-ownership-and-isolation):

- Every `/children` line is dropped, the first line and the nested ones.
- Playwright writes numbers of two or more digits as `\d+`, but single
  digits, month names and hand-written regexes come out literally.
- A text node that repeats its parent's accessible name is written as
  `- text: ""`, and an empty string matches anything, even under
  `deep-equal`: write the real text, or a regex when it is dynamic. The
  same holds for any empty value or empty accessible name.
- A control's visible text that repeats part of its accessible name is left
  out, which fails under `deep-equal`: add it back, as in
  `- button "Upload image for Logo": Upload image`.

After the run, `just e2e-update-snapshots` prints the files that
`scripts/check-aria-snapshots.js` rejects, without changing its exit status.
The same check runs strictly in `just frontend-fmt-and-lint` and CI. It
rejects a file without a `/children` first line (unless allowlisted, see
Conventions) or with a second one at the root, an empty-string value or
accessible name, and a UUID that is not a seeded ID from
`database/tests/data/e2e.sql`, since an update bakes generated IDs in. Its
summary counts the nested `/children` lines. A regex the update replaced
with a literal is not detected, hence the diff review.

Conventions, for public pages and dashboard tabs alike:

- Each page or dashboard tab keeps its snapshots in an `aria.spec.js` in its
  own folder (`site/<page>/`, `dashboard/<scope>/<tab>/`). Public pages and
  dashboard tabs with a phone layout have a desktop test and a `@mobile`
  test that open the page the same way and call `expectPageLayout` with the
  regions they snapshot. Write such a pair with `testAtBothWidths`
  (`fixtures.js`); its body reads `isMobile` where the two widths differ.
  `site/common/aria.spec.js` covers the layout, header and footer of every
  `PUBLIC_PAGES` row at both viewports; shared dashboard chrome (header,
  menu) belongs in `dashboard/<scope>/common/aria.spec.js`.
- Dashboard tabs that show the mobile notice instead of their content have
  a desktop test only. The scope's `common/aria.spec.js` captures the
  notice, checks every tab's mobile layout once and checks once that every
  tab loads its own content in the desktop version
  (`expectTabsLoadInDesktopVersion`). One tab per scope without a markdown
  editor also matches its desktop files in the mobile desktop version:
  community `team`, group `members` and user `my-groups`. Tabs with a phone
  layout (Check-In, user Invitations) keep a `@mobile` test of their own. A
  tab's views (filters, dialogs, add and update forms, nested tabs) are
  `test.step`s of its test; a tab with many views may split them into
  several tests, one per group of views (`dashboard/group/events/`).
- Snapshot 2 to 4 meaningful regions per page, and 1 to 3 per dashboard
  view, found by role and name (`getByRole("region", { name })`, forms,
  navigation, tables): the navigation, the page summary, forms, toolbars,
  table headers and the rows or cards of seeded read-only entities. A long
  form is the exception to the count: split it into focused regions (its
  title, each group of fields worth pinning, its actions) instead of one
  file for the whole form; `getInnermostBlock`
  (`dashboard/aria-helpers.js`) finds a form section without a landmark from
  its title and one of its fields.
- Name a file after its page and region (`group-summary`). Add `-desktop`
  and `-mobile` only when the mobile tree differs (responsive elements
  hidden or replaced); otherwise both tests match the same file.
- Every file starts with `- /children: deep-equal`, so the region's tree
  must match the file exactly and an element added or leaked to the wrong
  viewport fails. `- /children: equal` (only the top level is exact) is
  allowed but unused. A file without either line is a partial template and
  needs an entry in `aria-snapshot-allowlist.json` with its path and the
  reason (the docs sidebar, which Docsify builds from the docs files).
  Entries are sorted by path; folders and globs are not accepted, and an
  entry whose file gained the line fails as stale.
- Where one node of a region cannot be exact, put `- /children: contain`
  as the first child of that node and list what must be there: the rest of
  the file stays exact. Use it for the toolbar of a markdown editor, which
  is vendored and captured once, by the new session proposal dialog
  (`dashboard/user/session-proposals/`), and for option lists other tests
  extend or another test layer pins (seeded categories and regions, the
  audit action catalog), and say why in the spec.
- Leave out what other tests change: rows they add to seeded groups,
  communities or events (event, group, member and attendee lists, explore
  results), counts, and dates or relative times. When a region cannot avoid
  a dynamic value, match it with a regex in the file, such as
  `- text: /\d+ members? [A-Z][a-z]+ \d{4}/`; quote the value when it
  contains a colon followed by a space.
- Snapshot pages as the user who sees them; authenticated tabs use the
  role's page fixture, and an owned row the test creates may be snapshotted
  when the test owns and removes it.
- Group dashboard tabs open a temporary group the test owns, with the first
  organizer as admin (`setupAriaGroup` in `dashboard/group/aria-helpers.js`),
  so each list holds only the rows the test adds. Community dashboard tabs
  do the same with a temporary community and the first admin
  (`setupAriaCommunity` in `dashboard/community/aria-helpers.js`). Match the
  generated group, category and community names and slugs, and the IDs in
  links, with regexes.

## CI

`.github/workflows/e2e.yml` builds the server and the redirector once, and
every test job but `boundaries` runs `just e2e-tests-parallel` with the
server binary on fresh isolated stacks:

- `functional`: three shards of `chromium-deep` and `chromium-mobile-deep`
  (`--shard=N/3`), ARIA snapshots included, with six workers each and
  `OCG_E2E_ROUTE_ATTRIBUTION=1`.
- `smoke` (Smoke (Firefox and WebKit)): the `firefox-smoke`, `webkit-smoke`
  and `webkit-mobile-smoke` projects with two workers.
- `repeat-changed-specs`: the [repeat rule](#data-ownership-and-isolation)
  on pull requests (see below).
- `boundaries`: `just e2e-tests-boundaries --repeat-each=3 --retries=0` on
  its own stack, with the redirector binary, which the build job uploads as
  an artifact of its own. Every run repeats each test three times (the
  [repeat rule](#data-ownership-and-isolation)), whatever changed.
  `OCG_E2E_ACTIVITY_PROBE_REQUIRED=1` makes the post-stop probe fail a run
  that does not prove the write on shutdown. Its HTML report, results and
  run folder (server log, `services.log` of the redirector and the SMTP
  server, captured emails and activity probes) are uploaded as
  `e2e-boundaries-run`, and it takes no part in `merge-reports`.
- `merge-reports`: runs whenever `functional` or `smoke` ran, failed shards
  included. It merges the blob reports into one HTML and JSON report (the
  `playwright-report-merged` artifact) and adds the totals, run durations,
  failed tests, diagnostics counts, and the route hits, route coverage and DB
  coverage of all runs to the step summary, and uploads the coverage reports
  as `coverage-reports`. When `functional` and `smoke` both succeeded, it then
  runs the route and DB function coverage checks with `--blocking` on the
  merged reports. When either `functional` or `smoke` fails, those checks are
  skipped: its runs are partial, and the job is already red. The checks first
  make sure every run archive (`functional-1` to `functional-3` and `smoke`)
  holds one server log per stack and its `db-coverage.json`, and fail
  otherwise, so an archive that was not uploaded or a post-run report that
  failed never passes as a complete merge.

Each `functional` and `smoke` run sets `OCG_E2E_RUN_ARCHIVE`, so
`parallel.sh` also keeps the run's files in a folder named after the run
(`functional-N`, `smoke`): the blob report (`blob/`), the server logs,
`route-hits.json`, `db-coverage.json`, the route attribution records, the
raw JS coverage (`js-coverage/`, with `OCG_E2E_JS_COVERAGE=1`) and `run.json`
with the duration and exit status. The jobs upload these folders as
`e2e-run-*` artifacts. The blob reports carry the traces and screenshots of
failed tests, so the merged HTML report shows them; videos are off.

The `stack_workers` and `repeat_each` dispatch inputs change the functional
shards for flake measurements. The `js_coverage` input sets
`OCG_E2E_JS_COVERAGE=1` on the functional shards; `merge-reports` then runs
the unit tests with coverage and adds the [JS coverage](#js-coverage) report
of all shards to the step summary and to `coverage-reports` (`js-coverage/`).

To reproduce a functional shard, and to merge archived runs the way
`merge-reports` does (`CI=1` selects the blob reporter):

```sh
CI=1 OCG_E2E_PARALLEL_WORKERS=6 OCG_E2E_ROUTE_ATTRIBUTION=1 \
  OCG_E2E_RUN_ARCHIVE=/tmp/e2e-runs/functional-1 \
  just e2e-tests-parallel --shard=1/3
cd tests/e2e
rm -rf blob-report && mkdir blob-report && cp /tmp/e2e-runs/*/blob/*.zip blob-report/
npx playwright merge-reports --config merge.config.js blob-report
node scripts/report-summary.js --json merged-report/results.json --runs-dir /tmp/e2e-runs
scripts/coverage-reports.sh /tmp/e2e-runs /tmp/coverage-reports
node scripts/route-coverage.js --summary --blocking \
  --route-hits /tmp/coverage-reports/route-hits.json
node scripts/db-coverage.js --summary --blocking \
  --merge /tmp/coverage-reports/db-coverage.json
```

The jobs follow the changed paths. `boundaries` runs for the redirector,
the server, the database, the boundary suite's own files and the shared
modules it imports (the root modules, `data-graphs/`,
`dashboard/form-helpers.js`, `site/event/helpers.js` and
`workflows/auth/helpers.js`). The other test jobs run for everything e2e
reads, except when every changed file is listed in `boundaries_only`
(`boundaries/`, `config/server-boundaries.yml`,
`playwright.boundaries.config.js`, `scripts/boundaries.sh`, the
`scripts/boundaries-*.test.js` suites and
`database/tests/data/e2e-boundaries.sql`). A new boundary-only file goes into
the `boundaries_only` filter of the workflow, and a module the suite starts
importing from another folder into its `boundaries` filter. A change limited
to `scripts/boundaries-*.test.js` starts no e2e job (skipped by functional,
smoke, build and `boundaries`), since `ci.yml` runs those suites in the CI
JavaScript format job (`check-js-files-format`).

On pull requests, CI enforces the
[repeat rule](#data-ownership-and-isolation) on changed specs. The specs
under `boundaries/` are left to the `boundaries` job. For the others,
`scripts/changed-specs.js` selects:

- The changed specs and the specs whose ARIA snapshot files changed.
- The specs importing a changed spec-local helper (`helpers.js`,
  `*-helpers.js`), directly or through other helpers.
- The specs importing a changed shared module, a data graph
  (`data-graphs/*.js`) or `site/common/public-pages.js`, directly or through
  helpers and other data graphs. A shared module imported by more than 20
  specs is not expanded and the script prints a warning: repeating most of
  the suite is left to the functional shards, which still run those specs
  once.

Root modules such as `utils.js` and `fixtures.js` never expand and are never
traversed. The script splits the selection into at most eight chunks,
balanced by the number of tests each spec is estimated to register (its
`test(` and `testAtBothWidths(` calls, multiplied by the loops around them).
Each chunk runs on one isolated stack with one worker, so every repetition
of a file shares its database. To reproduce a chunk:

```sh
node tests/e2e/scripts/changed-specs.js '["tests/e2e/dashboard/group/events/helpers.js"]'
OCG_E2E_PARALLEL_WORKERS=1 just e2e-tests-parallel --project=chromium-deep \
  --project=chromium-mobile-deep --repeat-each=3 --retries=0 <specs>
```

## Writing Tests

### Where a Test Goes

Take the first rule that matches:

1. A pure SQL or handler branch (a validation, an error mapping, a
   permission edge) goes to a pgTAP or Rust test, not to e2e. E2E tests
   cover the seams between the browser, the server and the database.
2. A behaviour the default stack cannot show goes to `boundaries/` (see
   [Boundary Suite](#boundary-suite)): a real rate limit rejection, the
   redirector, an email as its recipient gets it, or what the server writes
   when it stops. A rejection the frontend only has to react to is mocked in
   the default suite instead (`fulfillRateLimited` in `utils.js`).
3. ARIA snapshots and layout checks of a page or tab go to `aria.spec.js`
   in its folder (rules 5 and 6, see [ARIA Snapshots](#aria-snapshots)).
4. A flow across two or more roles or surfaces goes to `workflows/`.
5. One dashboard tab goes to `dashboard/<scope>/<tab>/`. Contracts shared by
   every dashboard (permissions, tables, session, context) go to
   `dashboard/common/`; navigation shared by the tabs of one scope goes to
   `dashboard/<scope>/common/`.
6. One public page goes to `site/<page>/`, and contracts shared by public
   pages go to `site/common/`. A new public page also gets a `PUBLIC_PAGES`
   row in `site/common/public-pages.js`, so the shell checks cover it: the
   layout, landmark counts, image alt text and shell snapshots
   (`site/common/aria.spec.js`), the responsive checks
   (`site/common/responsive.spec.js`) and the axe scans
   (`site/common/axe.spec.js`). Specs load `PUBLIC_PAGES` rows with
   `loadPublicPage`, which waits for the row's ready state, settled HTMX and
   attendance controls, and map preview attributions. A page whose path
   carries a per-test token (the reset password page) cannot be a
   `PUBLIC_PAGES` row: its folder exports a setup helper that returns a
   `loadPublicPage` row built from an owned token, and the shell checks,
   responsive checks and axe scans cover it through that helper.

Existing specs move only when a new home is created for them or when they are
rewritten.

### Helpers and Data Graphs

- Shared helpers: `utils.js` (navigation, `uniqueName`, `futureDate`),
  `seed.js` (seeded IDs and credentials), `database.js` (psql queries),
  `snapshots.js` (ARIA snapshots, layout checks and page settling),
  `notifications.js`, `webhooks.js`, `data-graphs/` (disposable data graphs) and
  per-folder `helpers.js`.
- SQL that sets up, resets or cleans up test data is built in a
  `data-graphs/` module, not in specs or folder helpers. Values are quoted
  with `sqlString`, `sqlUuid`, `sqlTextArray` and `sqlUuidArray` from
  `database.js`. A read-only probe used by a single spec (a count, a status
  lookup) may stay in that spec.
- `insertOwnedEvent` (`data-graphs/events.js`) is the only `insert into event`:
  one transaction writes the event, its ticket tiers (free unless a tier sets
  `amountMinor`, which also needs `paymentCurrencyCode`), organizers,
  attendees, lapsed waitlist offers (`lapsedOfferUserIds`, which the
  enrollment worker expires on its next pass), waitlist and speakers. Data
  graphs that need an event wrap it, and tests create one with
  `owned.event(opts)`.
- The `owned` fixture (`fixtures.js`) registers cleanups for owned data:
  `owned.defer(fn)` and `owned.track(value, cleanup)`, plus builders such as
  `owned.event(opts)`, `owned.cohostEvent(opts)` and `owned.attendee(opts)`.
  Cleanups run last in, first out after the test, keep going when one fails
  and report every failure. Page-driven cleanups stay in `finally`, since page
  fixtures may be closed by then.
- `testAtBothWidths(title, body)` (`fixtures.js`) registers a desktop test and
  its `@mobile` twin with one body, which reads the `isMobile` fixture where
  the widths differ. Playwright's built-in reporters show the helper's line in
  `fixtures.js` as the location of both tests; the diagnostics reporter and
  the failed tests the `merge-reports` summary lists from the JSON report name
  the spec file without a line, and file filters, snapshot paths and route
  attribution still use the spec file.
- Dialog and focus assertions in `utils.js`:
  - `expectDialogClosed(page, dialog, { opener, scrollY })` checks the whole
    close contract: the dialog is hidden, the page scroll lock is released
    and, when given, focus is back on the opener and the page kept the scroll
    position read before opening. It assumes no other modal is still open.
  - `expectFocusIndicator(locator, focus, { indicator, outlineColor })` runs
    the `focus` callback, which moves focus with the keyboard, and checks that
    an outline or box-shadow appeared on `indicator` (default `locator`)
    compared with before focus. With `outlineColor`, it must be an outline of
    that colour.
- Visually hidden toggle inputs (switches, and the radios and checkboxes
  drawn as cards) are set with `setToggleChecked(input, checked)` from
  `utils.js`, which clicks the label wrapping the input (`getToggleLabel`),
  as a user does, and checks the resulting state. Only a checkbox can be
  unchecked this way.
- Storage, theme and basemap helpers in `utils.js`:
  - `seedLocalStorage(page, entries)` registers a context init script that
    writes the entries before any page script runs, including the inline
    pre-paint script. It writes them once, on the first navigation after the
    call, so a write made during the test survives navigation; a `null`
    value removes the key.
  - `useTheme(page, { stored, system })` sets up the color theme before the
    next navigation: `stored` seeds `light` or `dark` (`system` removes the
    stored choice) and `system` emulates the OS color scheme.
  - `routeEmptyBasemap(page, { attribution })` fulfils both the bright and
    the dark OpenFreeMap style URLs with an empty style, so maps keep the
    real runtime without the network. With `attribution`, the style keeps
    one empty source credited with that HTML.

### Data Ownership and Isolation

- Seeded rows are read-only. A test that mutates data owns the rows it creates
  or changes and restores them by ID in `finally` or `owned` teardown, so any
  spec passes `--repeat-each=3 --retries=0` on one stack without reseeding
  (the **repeat rule**, e.g.
  `just e2e-check <spec> --repeat-each=3 --retries=0`). CI enforces it for
  changed specs and for the boundary suite; passing `--repeat-each=5` locally
  gives an extra margin.
- Tests in one file may run on different stacks and in any order, so a test
  never relies on rows or state left by another test. A file that cannot avoid
  it opts out with `test.describe.configure({ mode: "default" })` and a
  comment naming the shared state.
- Plain-column seeded rows (`community`, `community_team`, `group`,
  `group_sponsor`, `group_team`, `user`) are restored with
  `withRowRestore({ table, key }, fn)` from `database.js`, which snapshots the
  row and writes it back after `fn`, even when `fn` throws. A seeded `event`
  row saved through the editor is restored the same way; its sessions and
  ticketing are not. Lifecycle tables (attendees, offers, purchases) use
  targeted SQL resets instead.
- Rows created through the browser use `uniqueName()` and `futureDate()`;
  do not use `Date.now()` or fixed future years such as `2030-`.
- Month-relative assertions use `getSeedClock(eventId).monthStart` from
  `database.js` (pass `TEST_CALENDAR_EVENTS.thisMonth.id`), not `new Date()`,
  so a run that crosses a month boundary after seeding keeps passing.
  Webhook timestamps use `nowInSeconds()` from `webhooks.js`.
- Seeded scheduled events start at 10:00 in their timezone on a date
  relative to the seed day, such as
  `date_trunc('day', now()) + interval '10 days 10 hours'`, so a single-day
  event never crosses midnight whatever time the stacks are seeded. Only live
  and starting-soon fixtures stay relative to `now()`.
- Notifications go through the automatic `notifications` fixture. It snapshots
  the `notification` table before the test and its hooks, and deletes every
  row created since then at teardown, with the template data and attachments
  left unreferenced and every `custom_notification` row created since the
  snapshot. Assert the new rows by kind and recipient with
  `notifications.expectNew(expectations)`, using
  `{ since: notifications.checkpoint() }` for a later window. The time-window
  delete relies on one worker per database: on isolated stacks
  `playwright.config.js` runs one worker per stack and `preflight.js` rejects
  more. `just e2e-tests` defaults to one worker and does not reject
  `--workers` above 1, so use `just e2e-tests-parallel` instead. The default
  suite does not assert email delivery, since its server delivers none; the
  [boundary suite](#boundary-suite) does.
- Stripe and Zoom are covered through signed webhooks only; flows that need the
  real providers (for example `checkout.session.completed`) are out of scope.

### Pages, Waits and Timeouts

- Role-parameterized tests (tables, permission matrices, redirect loops) take
  the `pageAs` fixture: `await pageAs("organizerGroupPage")` opens that
  authenticated page fixture by name, reusing its cached session, and closes
  it after the test. Only use it for cases that differ by fixture, not by
  body, or to open a second page of a fixture the test already uses. A
  cache miss logs in inside the test, so the login counts against the test
  timeout.
- The automatic `browserHealth` fixture watches every browser context a test
  uses through fixtures (`context`, `page`, authenticated page fixtures and
  `pageAs`) for uncaught page errors (`weberror`) and same-origin responses
  with status 500 or above that carry `x-request-id`, so fulfilled route mocks
  are ignored. Contexts from `browser.newContext()` need
  `browserHealth.track(context)`; `page.request` calls are never seen, so
  assert their status explicitly. Expected violations are allowed per test
  with `browserHealth.allow({ kind, pattern, reason })`, where `kind` is
  `page-error` or `server-error`, `pattern` is a substring or RegExp of the
  reported message (for server errors `<status> <method> <path>`, without the
  request id) and `reason` says why it is expected. Repeats of one violation
  are merged into one note with their count. Any violation that is not
  allowed fails the test (see `OCG_E2E_BROWSER_HEALTH`).
- Locate elements by role, label or text first, then `toHaveCSS` where the
  style itself is under test, then an existing hook or component class, and
  add a `data-*` hook only when the element has no accessible handle (justify
  it in the PR). Tailwind utility classes, `contains(@class…)` XPath and
  `title` attributes are not locators; `scripts/check-locators.js` rejects
  escaped Tailwind variants (`md\\:hidden`), `contains(@class` and `[title=`
  selectors (see [Hygiene Checks](#hygiene-checks)). Assert a class only for
  a JS or third-party state contract, with a comment.
- Response waits use the `utils.js` matchers instead of raw
  `page.waitForResponse`: `waitForActionResponse` (one response, then HTMX
  settles; `settle: false` when the action navigates),
  `waitForActionResponses` (several responses from one action) and
  `waitForResponseMatching` (arm, act in steps, then await). Match on
  `method` plus `pathname` and `params` and pin the exact `status` (a number
  or an array of the allowed ones). Assets and cross-origin requests match
  on `urlEndsWith` or `urlIncludes` instead. Static modules are served under
  a content-hashed name (`name.<8 hex>.js`, in script tags and `import()`
  specifiers alike), so match them on the `pathname` pattern
  `hashedModulePath(sourcePath)` returns.
- A race between two requests runs in a fixed order with
  `holdRequests(page, matches)` from `utils.js`: it holds the matching
  requests until the test awaits `release()`, which also stops intercepting,
  and `intercepted` resolves once the first one is on hold (it rejects with
  a named error when none is held within 10 s). Requests the page aborts
  while held are dropped. Never order requests with a delay.
- Reload and Back tests prove the restore before using the restored page:
  `recordHistoryRestores(page, path)`, armed right before Back (or through
  `leaveThroughHeaderLinkAndGoBack`), must see HTMX restore that path from
  its history cache (`expectCacheHit()`), which a cache miss, a plain
  document load and a back-forward-cache restore all fail. The restored
  page must also have loaded its own module (`recordModuleRequests`, or the
  module's ready marker when the snapshot does not carry it); a test that
  imports the module itself hides a restore that never ran it.
- A page fulfilled with `page.route` on another origin, such as
  `http://localhost:<port>` against the `127.0.0.1` base URL, is in
  Chromium's public address space, so its requests to the stack are refused
  unless the test grants `local-network-access` to that origin
  (`context.grantPermissions`). Route-fulfilled subresources skip
  Cross-Origin-Resource-Policy checks, so only real server responses show
  what the browser enforces.
- Actions run without `force: true`, so Playwright checks that the element
  is visible, enabled and not covered. When a click is refused, act as a
  user would: scroll the element into view or close what covers it.
- Waits name a condition (`expect`, `expect.poll`, a response matcher).
  `page.waitForTimeout` is only for proving that something does not happen
  within a window that no event marks.
- SweetAlert dialogs use `confirmAlert` (checks the message and confirms,
  inside the action when it sends a request), `dismissAlert` (checks the
  message and closes) and `dismissAlertIfPresent` only for optional prompts.
- Worker-owned transitions (payments, badges, enrollment) are awaited with
  `expect.poll` and include the job row status in the failure message.
- Tests fit the default 30 s timeout. A timeout override (`test.setTimeout`,
  `test.slow()` and the other forms listed in
  [Hygiene Checks](#hygiene-checks)) needs a one-line comment giving the
  reason, such as an `expect.poll` budget beyond the default; the check
  rejects an override without one. Move slow setup into a data graph instead
  of raising the budget.

### Hygiene Checks

`scripts/check-locators.js` (run by `just frontend-fmt-and-lint` and CI)
rejects the constructs below. For the locator, action, wait and SQL rules, a
hit passes only when a `//` comment at the end of its line, or a comment line
directly above it, carries the rule's tag with a reason; timeout overrides
take an ordinary reason comment with no tag. It reports every rule a line
breaks, one `path:line` per hit.

- Escaped Tailwind variant, class-predicate XPath or `[title=` selector:
  `// e2e-locator-allow: <reason>`.
- Action option `force: true` or `{ force }`:
  `// e2e-force-allow: <reason>`.
- Raw response wait, `.waitForResponse(` or `.waitForEvent("response")`:
  `// e2e-response-wait-allow: <reason>`.
- Fixed wait, `waitForTimeout` or a promise sleep
  (`new Promise((resolve) => setTimeout(resolve, ms))`, or `setTimeout`
  from `node:timers/promises`): `// e2e-timeout-wait-allow: <reason>`.
- SQL `insert`, `update` or `delete` statement:
  `// e2e-sql-allow: <reason>`.
- Timeout override without a reason (`test.setTimeout`,
  `test.describe.configure({ timeout })`, `test.slow()`,
  `test.info().setTimeout` and `testInfo.setTimeout`): no tag, write the
  reason comment.

Details:

- Scope: the locator rules apply to every module outside `scripts/`. The
  other rules apply to specs and folder helpers, that is, the modules in
  subfolders; root modules (`utils.js`, `database.js`, `notifications.js`
  and the like), `reporters/` and `scripts/` are exempt, and the SQL rule
  also skips `data-graphs/`, where that SQL belongs.
- For the action, wait and timeout rules, comments and strings never
  count, while code inside a template literal's `${}` does. The locator
  rules read whole lines, comments included. A `setTimeout` outside a
  promise executor, such as an abort timer, is not a wait, and neither is
  one in `addInitScript` page code.
- The SQL rule reads string and template literals only, in any letter case,
  and counts a literal that is passed to a `database.js` query helper,
  spans several lines or holds another SQL token (`where`, `values`, `;`
  and the like), so a test title such as "can delete from the list"
  passes. Its tag goes on the line where the literal starts, or the comment
  line above it. A call to a database function that writes
  (`select some_function(...)`) is not seen, so review keeps those out of
  specs.
- A timeout override passes with a `//` reason comment directly above it or
  at the end of its line.
- The suite passes without `e2e-force-allow` and `e2e-sql-allow` tags; add
  one only for a case the rule cannot express, and say why in the PR.

### Tags and Accessibility

- The `@smoke` tag (appended to the title) also runs a desktop test on
  Firefox and WebKit. Tag only flows that are repeat-safe and
  engine-sensitive (forms, menus, HTMX swaps, modals, navigation), and keep
  the set small. Run tagged tests with `--project=firefox-smoke
  --project=webkit-smoke --repeat-each=2 --retries=0` before tagging. Tests
  that need WebGL (MapLibre maps) stay untagged: headless Firefox on Linux
  creates no WebGL context, and the tag adds a test to both desktop smoke
  projects. A tag on a `testAtBothWidths` test also tags its phone twin.
- A `@smoke` tag on a `@mobile` test also runs it on `webkit-mobile-smoke`
  (not on the desktop smoke projects). Tag only engine-sensitive phone flows
  and keep the set small. Never tag tests that use real touch input (`.tap()`,
  `page.touchscreen`, or `swipeHorizontally`, which uses CDP), tests that
  depend on `CloseWatcher` through `sendCloseRequest`, or ARIA snapshot
  tests. Run newly tagged phone tests with `--project=webkit-mobile-smoke
  --repeat-each=2 --retries=0` before tagging.
- Accessibility scans use `expectNoAxeViolations(page, { scan, exclude })`
  from `axe.js` once the page is ready and HTMX has settled
  (`site/common/axe.spec.js` scans every `PUBLIC_PAGES` row and
  `dashboard/common/axe.spec.js` representative dashboard tabs). It runs the
  WCAG 2.0 and 2.1 A and AA rules except `color-contrast`, because light
  colors are not audited, and fails on critical and serious violations
  only. Fix the markup when the fix does not change pixels. Otherwise add an
  `axe-allowlist.js` entry (`{ scan, rule, target?, reason }`, where
  `target` is a CSS selector the node matches or sits inside) or pass an
  `exclude` selector with a comment giving the reason. A scan also fails
  when one of its allowlist entries no longer matches, so remove entries
  once the markup is fixed.
- Dark scans seed the theme with `useTheme(page, { stored: "dark" })`
  before loading, wait for `html[data-theme="dark"]` with
  `expectDarkTheme(page)` and pass `colorOnly: true`, which runs only
  `color-contrast` and `link-in-text-block` once every finite animation and
  transition has finished. `include` limits a scan to the given selectors,
  such as an open overlay. A dark scan key appends `" dark"` to the light key
  (for example `event dark` or `badge verify mobile dark`), so its allowlist
  entries never apply to the light scan. A dark failure is fixed in a dark
  token value, a Rust dark role or a move to a token with the same light
  value, never by changing light, and a failure only a light change could fix
  gets a reasoned `axe-allowlist.js` entry under the dark scan key; only text
  inside a `plate` or `ink` island and opacity-dimmed enabled content
  qualify.

## Troubleshooting

- Preflight failure: for a single-server run (`just e2e-tests`,
  `just e2e-tests-file`), make sure `just e2e-server` is running and healthy;
  on a marker mismatch, run `just e2e-db-reset`, restart `just e2e-server`
  and make sure both use the same `OCG_E2E_*` values. For
  `just e2e-tests-parallel`, `just e2e-check` or `just e2e-tests-boundaries`,
  check the failing run's `server-*.log` (and `services.log` for boundary
  readiness failures) under `$TMPDIR/ocg-e2e-<run name>/` instead.
- Navigation errors: check `<OCG_E2E_BASE_URL>/health-check` responds.
  `navigateToPath` retries only connection failures (refused or reset, up to
  3 attempts; each retry is recorded as a `navigation-retry` annotation). Goto
  timeouts, missing responses and missing assets fail at once; the asset error
  names the stylesheet or HTMX script that did not load.
  `logInWithSeededUser` submits once and fails with "Login rejected" when
  `POST /log-in` redirects back to the login page.
- Port `9001` busy: start the server with
  `OCG_SERVER__ADDR=127.0.0.1:9002` and
  `OCG_SERVER__BASE_URL=http://127.0.0.1:9002`, and set `OCG_E2E_BASE_URL`
  to match.
- A run waits for another one: runs with the same name (`parallel` for
  `just e2e-tests-parallel`, `just e2e-update-snapshots` and
  `just e2e-rust-coverage`; `check`; `boundaries`; or a custom
  `OCG_E2E_RUN_NAME`) take turns on `$TMPDIR/ocg-e2e-<run name>.lock`. A lock
  left by a dead run is taken over automatically. If a run stops with a lock
  error after `OCG_E2E_LOCK_WAIT_SECS` and no such run exists, remove the
  lock file and the `.reclaim` file next to it, if any.
- "port ... is already in use": a run that was killed can leave its server
  (and for a boundary run, `ocg-redirector` and `smtp-capture.js`) listening
  on the reported port. Identify the listener on that port
  (`lsof -nP -iTCP:<port> -sTCP:LISTEN`), verify it belongs to the abandoned
  run and stop only that PID so other runs in flight keep going, or pick
  other ports with `OCG_E2E_BASE_PORT`.
- `OCG_E2E_START_SERVER=true` lets Playwright start the server itself
  (`OCG_E2E_SERVER_CMD`, `OCG_E2E_SERVER_TIMEOUT`, `OCG_E2E_REUSE_SERVER`).
- Keep `package-lock.json` committed and use `npm ci` so browser versions stay
  pinned; a new Chromium can change the accessibility tree ARIA snapshots
  record.

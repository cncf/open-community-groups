# Open Community Groups - Development Tasks
#
# Configuration: Set these environment variables
#
#   Optional (with defaults):
#     OCG_CONFIG                  - Path to config directory (default: $HOME/.config/ocg)
#     OCG_DB_HOST                 - Database host or unix socket path (default: localhost)
#     OCG_DB_NAME                 - Main database name (default: ocg)
#     OCG_DB_NAME_TESTS           - Test database name (default: ocg_tests)
#     OCG_DB_NAME_TESTS_CONTRACT  - Contract test database name (default: ocg_tests_contract)
#     OCG_DB_NAME_TESTS_MIGRATION - Migration test database name (default: ocg_tests_migration)
#     OCG_DB_PORT                 - Database port (default: 5432)
#     OCG_DB_USER                 - Database user (default: postgres)
#     OCG_PG_BIN                  - Path to PostgreSQL binaries (default: /opt/homebrew/opt/postgresql@17/bin)
#     OCG_SERVER_CONFIG           - Server config path (default: $OCG_CONFIG/server.yml)
#
#   E2E contract (exported to tern, psql, the e2e server and Playwright):
#     OCG_E2E_DB_HOST             - E2E database host (default: OCG_DB_HOST)
#     OCG_E2E_DB_NAME             - E2E database name, must end in `_e2e` (default: ocg_tests_e2e)
#     OCG_E2E_DB_PASSWORD         - E2E database password (default: OCG_DB_PASSWORD)
#     OCG_E2E_DB_PORT             - E2E database port (default: OCG_DB_PORT)
#     OCG_E2E_DB_USER             - E2E database user (default: OCG_DB_USER)
#     OCG_E2E_BASE_URL            - E2E server base URL (default: http://127.0.0.1:9001)
#
#   E2E isolated runs (`just e2e-tests-parallel`, `just e2e-check` and `just e2e-tests-boundaries`; tests/e2e/scripts/parallel.sh lists every option):
#     OCG_E2E_PARALLEL_WORKERS    - Number of workers, each with its own database and server (default: 4, or 1 for e2e-check; always 1 for e2e-tests-boundaries)
#     OCG_E2E_REDIRECTOR_BINARY   - Prebuilt redirector binary for e2e-tests-boundaries to run instead of building one (default: unset; tests/e2e/scripts/boundaries.sh lists its options)
#     OCG_E2E_SERVER_BINARY       - Prebuilt server binary to run instead of building one (default: unset)
#
# Please don't forget to set up the tern config files (tern.conf, tern-tests.conf, and
# tern-tests-contract.conf) in the config directory (OCG_CONFIG). Make sure the database
# connection settings match the environment variables set here. The e2e suite uses the
# committed tests/e2e/config/{server.yml,tern.conf} instead.
# Configuration

config_dir := env("OCG_CONFIG", env_var("HOME") / ".config/ocg")
db_host := env("OCG_DB_HOST", "localhost")
db_name := env("OCG_DB_NAME", "ocg")
db_name_tests := env("OCG_DB_NAME_TESTS", "ocg_tests")
db_name_tests_contract := env("OCG_DB_NAME_TESTS_CONTRACT", "ocg_tests_contract")
db_name_tests_migration := env("OCG_DB_NAME_TESTS_MIGRATION", "ocg_tests_migration")
db_port := env("OCG_DB_PORT", "5432")
db_user := env("OCG_DB_USER", "postgres")
db_password := env("OCG_DB_PASSWORD", "")
pg_bin := env("OCG_PG_BIN", "/opt/homebrew/opt/postgresql@17/bin")
pg_conn := "-h " + db_host + " -p " + db_port + " -U " + db_user
db_server_host_opt := if db_host =~ '^/' { "-k " + db_host } else { "-h " + db_host }
server_config := env("OCG_SERVER_CONFIG", config_dir / "server.yml")
source_dir := justfile_directory()

# Prettier version CI checks formatting with; keep in sync with .github/workflows/ci.yml.

prettier_version := "3.10.2"

# E2E contract: exported so tern (templated config), psql and Playwright share one target.

export OCG_E2E_BASE_URL := env("OCG_E2E_BASE_URL", "http://127.0.0.1:9001")
export OCG_E2E_DB_HOST := env("OCG_E2E_DB_HOST", db_host)
export OCG_E2E_DB_NAME := env("OCG_E2E_DB_NAME", "ocg_tests_e2e")
export OCG_E2E_DB_PASSWORD := env("OCG_E2E_DB_PASSWORD", db_password)
export OCG_E2E_DB_PORT := env("OCG_E2E_DB_PORT", db_port)
export OCG_E2E_DB_USER := env("OCG_E2E_DB_USER", db_user)

# Fake provider webhook secrets; keep in sync with tests/e2e/config/server.yml.

export OCG_E2E_STRIPE_CONNECTED_WEBHOOK_SECRET := "whsec_connect_e2e"
export OCG_E2E_STRIPE_WEBHOOK_SECRET := "whsec_e2e"
export OCG_E2E_ZOOM_WEBHOOK_SECRET := "whsec_zoom_e2e"
e2e_pg_conn := "-h " + OCG_E2E_DB_HOST + " -p " + OCG_E2E_DB_PORT + " -U " + OCG_E2E_DB_USER
e2e_seed_file := source_dir / "database/tests/data/e2e.sql"
e2e_server_config := source_dir / "tests/e2e/config/server.yml"
e2e_tern_config := source_dir / "tests/e2e/config/tern.conf"

# Helper to run PostgreSQL commands with the configured binary path
[private]
pg command *args:
    PGPASSWORD="{{ db_password }}" PATH="{{ pg_bin }}:$PATH" {{ command }} {{ args }}

# Helper to run PostgreSQL commands against the e2e database contract.
[private]
e2e-pg command *args:
    PGPASSWORD="{{ OCG_E2E_DB_PASSWORD }}" PATH="{{ pg_bin }}:$PATH" {{ command }} {{ args }}

# Helper that refuses destructive e2e operations on databases not named `*_e2e`.
[private]
e2e-db-guard:
    @case "{{ OCG_E2E_DB_NAME }}" in *_e2e) ;; *) echo "error: OCG_E2E_DB_NAME must end in _e2e (got '{{ OCG_E2E_DB_NAME }}')" >&2; exit 1 ;; esac

# Helper that warns when the local Prettier is not the version CI checks formatting with.
[private]
prettier-version-check:
    @installed=$(prettier --version) && if [ "$installed" != "{{ prettier_version }}" ]; then echo "warning: prettier $installed found, but CI checks formatting with {{ prettier_version }}; the results may differ" >&2; fi

# Common

# Format and lint shared crate code.
common-fmt-and-lint:
    cargo fmt
    cargo check -p ocg-common
    cargo clippy -p ocg-common --all-targets --all-features -- --deny warnings

# Run shared crate tests.
common-tests:
    cargo test -p ocg-common

# Database

# Connect to main database.
db-client:
    just pg psql {{ pg_conn }} {{ db_name }}

# Connect to test database.
db-client-tests:
    just pg psql {{ pg_conn }} {{ db_name_tests }}

# Connect to contract test database.
db-client-tests-contract:
    just pg psql {{ pg_conn }} {{ db_name_tests_contract }}

# Connect to e2e test database.
db-client-tests-e2e:
    just e2e-pg psql {{ e2e_pg_conn }} {{ OCG_E2E_DB_NAME }}

# Connect to migration test database.
db-client-tests-migration:
    just pg psql {{ pg_conn }} {{ db_name_tests_migration }}

# Run Rust database contract tests against the contract test database.
db-contract-tests: db-recreate-tests-contract
    OCG_DB_NAME_TESTS_CONTRACT="{{ db_name_tests_contract }}" cargo test -p ocg-server db_contracts -- --ignored --test-threads=1

# Create main database.
db-create:
    just pg createdb {{ pg_conn }} {{ db_name }}

# Create test database with pgtap and plpgsql_check extensions.
db-create-tests:
    just pg createdb {{ pg_conn }} {{ db_name_tests }}
    PGPASSWORD="{{ db_password }}" PATH="{{ pg_bin }}:$PATH" psql {{ pg_conn }} {{ db_name_tests }} -c "CREATE EXTENSION IF NOT EXISTS pgtap" -c "CREATE EXTENSION IF NOT EXISTS plpgsql_check"

# Create contract test database.
db-create-tests-contract:
    just pg createdb {{ pg_conn }} {{ db_name_tests_contract }}

# Create e2e test database.
db-create-tests-e2e: e2e-db-guard
    just e2e-pg createdb {{ e2e_pg_conn }} {{ OCG_E2E_DB_NAME }}

# Create migration test database with pgTAP extension.
db-create-tests-migration:
    just pg createdb {{ pg_conn }} {{ db_name_tests_migration }}
    PGPASSWORD="{{ db_password }}" PATH="{{ pg_bin }}:$PATH" psql {{ pg_conn }} {{ db_name_tests_migration }} -c "CREATE EXTENSION IF NOT EXISTS pgtap"

# Drop main database.
db-drop:
    just pg dropdb {{ pg_conn }} --if-exists --force {{ db_name }}

# Drop test database.
db-drop-tests:
    just pg dropdb {{ pg_conn }} --if-exists --force {{ db_name_tests }}

# Drop contract test database.
db-drop-tests-contract:
    just pg dropdb {{ pg_conn }} --if-exists --force {{ db_name_tests_contract }}

# Drop e2e test database.
db-drop-tests-e2e: e2e-db-guard
    just e2e-pg dropdb {{ e2e_pg_conn }} --if-exists --force {{ OCG_E2E_DB_NAME }}

# Drop migration test database.
db-drop-tests-migration:
    just pg dropdb {{ pg_conn }} --if-exists --force {{ db_name_tests_migration }}

# Initialize PostgreSQL data directory.
db-init data_dir:
    mkdir -p "{{ data_dir }}"
    just pg initdb -U {{ db_user }} "{{ data_dir }}"

# Install pgTAP fixture functions (fx_*) into the test database.
db-install-tests-fixtures:
    @for file in "{{ source_dir }}"/database/tests/fixtures/*.sql; do PGPASSWORD="{{ db_password }}" PATH="{{ pg_bin }}:$PATH" psql {{ pg_conn }} {{ db_name_tests }} -q -v ON_ERROR_STOP=1 -f "$file" || exit 1; done

# Check database layer conventions and verify lint rules.
db-lint:
    sh "{{ source_dir }}/database/scripts/lint.sh"
    sh "{{ source_dir }}/database/scripts/lint-test.sh"

# Load e2e seed data into e2e test database.
db-load-tests-e2e-data: e2e-db-guard
    just e2e-pg psql {{ e2e_pg_conn }} {{ OCG_E2E_DB_NAME }} -X -q -v ON_ERROR_STOP=1 -f "{{ e2e_seed_file }}"

# Load contract test seed data into contract test database.
db-load-tests-contract-data:
    just pg psql {{ pg_conn }} {{ db_name_tests_contract }} -f "{{ source_dir }}/database/tests/data/contract.sql"

# Run migrations on main database.
db-migrate:
    @output=$(cd "{{ source_dir }}/database/migrations" && TERN_CONF="{{ config_dir }}/tern.conf" ./migrate.sh 2>&1); status=$?; if [ $status -ne 0 ]; then printf '%s\n' "$output"; fi; exit $status

# Run migrations on test database.
db-migrate-tests:
    @output=$(cd "{{ source_dir }}/database/migrations" && TERN_CONF="{{ config_dir }}/tern-tests.conf" ./migrate.sh 2>&1); status=$?; if [ $status -ne 0 ]; then printf '%s\n' "$output"; fi; exit $status

# Run migrations on contract test database.
db-migrate-tests-contract:
    @output=$(cd "{{ source_dir }}/database/migrations" && TERN_CONF="{{ config_dir }}/tern-tests-contract.conf" ./migrate.sh 2>&1); status=$?; if [ $status -ne 0 ]; then printf '%s\n' "$output"; fi; exit $status

# Run migrations on e2e test database.
db-migrate-tests-e2e: e2e-db-guard
    @output=$(cd "{{ source_dir }}/database/migrations" && TERN_CONF="{{ e2e_tern_config }}" ./migrate.sh 2>&1); status=$?; if [ $status -ne 0 ]; then printf '%s\n' "$output"; fi; exit $status

# Drop, create, and migrate main database.
db-recreate: db-drop db-create db-migrate

# Drop, create, and migrate test database.
db-recreate-tests: db-drop-tests db-create-tests db-migrate-tests

# Drop, create, migrate, and seed contract test database.
db-recreate-tests-contract: db-drop-tests-contract db-create-tests-contract db-migrate-tests-contract db-load-tests-contract-data

# Drop, create, and migrate e2e test database.
db-recreate-tests-e2e: db-drop-tests-e2e db-create-tests-e2e db-migrate-tests-e2e

# Start PostgreSQL server.
db-server data_dir:
    just pg postgres -D "{{ data_dir }}" -p {{ db_port }} {{ db_server_host_opt }}

# Run database tests (recreates test db, installs fixtures and runs pgTAP tests in parallel).
db-tests: db-recreate-tests db-install-tests-fixtures
    @pg_prove -h {{ db_host }} -p {{ db_port }} -d {{ db_name_tests }} -U {{ db_user }} --psql-bin {{ pg_bin }}/psql -Q -j {{ num_cpus() }} -f $(find "{{ source_dir }}/database/tests/schema" "{{ source_dir }}/database/tests/functions" -type f -name '*.sql' | sort)

# Run database tests on a specific file.
db-tests-file file: db-migrate-tests db-install-tests-fixtures
    @pg_prove -h {{ db_host }} -p {{ db_port }} -d {{ db_name_tests }} -U {{ db_user }} --psql-bin {{ pg_bin }}/psql -Q -f {{ file }}

# Check that parallel pgTAP tests seed distinct unique key values.
db-tests-seed-keys: db-migrate-tests db-install-tests-fixtures
    @PGPASSWORD="{{ db_password }}" PATH="{{ pg_bin }}:$PATH" sh "{{ source_dir }}/database/scripts/check-seed-keys.sh" {{ pg_conn }} {{ db_name_tests }}

# Test upgrading representative data seeded at the schema before a migration to the latest schema.
db-migration-test version: db-drop-tests-migration db-create-tests-migration
    just pg tern migrate --migrations "{{ source_dir }}/database/migrations/schema" --host "{{ db_host }}" --port "{{ db_port }}" --user "{{ db_user }}" --database "{{ db_name_tests_migration }}" --version-table version_schema --destination "$(expr "{{ version }}" - 1)"
    just pg psql {{ pg_conn }} {{ db_name_tests_migration }} -q -v ON_ERROR_STOP=1 -f "$(ls "{{ source_dir }}"/database/tests/migrations/{{ version }}_*_seed.sql)"
    just pg tern migrate --migrations "{{ source_dir }}/database/migrations/schema" --host "{{ db_host }}" --port "{{ db_port }}" --user "{{ db_user }}" --database "{{ db_name_tests_migration }}" --version-table version_schema
    just pg tern migrate --migrations "{{ source_dir }}/database/migrations/functions" --host "{{ db_host }}" --port "{{ db_port }}" --user "{{ db_user }}" --database "{{ db_name_tests_migration }}" --version-table version_functions
    @PGPASSWORD="{{ db_password }}" pg_prove -h {{ db_host }} -p {{ db_port }} -d {{ db_name_tests_migration }} -U {{ db_user }} --psql-bin {{ pg_bin }}/psql -Q -f "$(ls "{{ source_dir }}"/database/tests/migrations/{{ version }}_*.sql | grep -v '_seed\.sql$')"

# Run every representative-data migration test.
db-migration-tests:
    @for seed in "{{ source_dir }}"/database/tests/migrations/*_seed.sql; do just db-migration-test "$(basename "$seed" | cut -d_ -f1)" || exit 1; done

# Redirector

# Run the redirector using cargo run (builds if needed).
redirector:
    cargo run -p ocg-redirector -- -c "{{ config_dir }}/redirector.yml"

# Build the redirector binary.
redirector-build:
    cargo build -p ocg-redirector

# Format and lint redirector code.
redirector-fmt-and-lint:
    cargo fmt
    cargo check -p ocg-redirector
    cargo clippy -p ocg-redirector --all-targets --all-features -- --deny warnings

# Run redirector tests.
redirector-tests:
    cargo test -p ocg-redirector

# Server

# Run the server using cargo run (builds if needed).
server:
    cargo run -p ocg-server -- -c "{{ server_config }}"

# Build the server binary.
server-build:
    cargo build -p ocg-server

# Run the server with live static assets from disk and Tailwind CSS watch mode.
server-dev:
    #!/usr/bin/env bash
    set -euo pipefail
    cd "{{ source_dir }}"
    server_bin=$(OCG_DEV_STATIC=1 cargo build -p ocg-server --message-format=json-render-diagnostics \
        | node -e 'const fs=require("fs");let exe="";for(const l of fs.readFileSync(0,"utf8").split("\n")){if(!l)continue;try{const m=JSON.parse(l);if(m.reason==="compiler-artifact"&&m.target?.name==="ocg-server"&&m.executable)exe=m.executable;}catch{}}process.stdout.write(exe);')
    if [ -z "$server_bin" ] || [ ! -x "$server_bin" ]; then
        echo "error: could not locate built ocg-server executable" >&2
        exit 1
    fi
    tw_pid=""
    server_pid=""
    sleep_pid=""
    cleanup() {
        trap '' INT TERM
        if [ -n "$sleep_pid" ]; then
            kill "$sleep_pid" 2>/dev/null || true
            wait "$sleep_pid" 2>/dev/null || true
        fi
        if [ -n "$tw_pid" ]; then
            kill "$tw_pid" 2>/dev/null || true
        fi
        if [ -n "$server_pid" ] && kill -0 "$server_pid" 2>/dev/null; then
            for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
                kill -INT "$server_pid" 2>/dev/null || true
                sleep 0.1
                kill -0 "$server_pid" 2>/dev/null || break
            done
            if kill -0 "$server_pid" 2>/dev/null; then
                kill -KILL "$server_pid" 2>/dev/null || true
            fi
        fi
        if [ -n "$tw_pid" ]; then
            wait "$tw_pid" 2>/dev/null || true
        fi
        if [ -n "$server_pid" ]; then
            wait "$server_pid" 2>/dev/null || true
        fi
    }
    trap 'exit 130' INT
    trap 'exit 143' TERM
    trap cleanup EXIT
    tailwindcss --cwd ocg-server -i static/css/styles.src.css -o dist/static-dev/css/styles.css --minify --watch=always &
    tw_pid=$!
    "$server_bin" -c "{{ server_config }}" &
    server_pid=$!
    while kill -0 "$server_pid" 2>/dev/null && kill -0 "$tw_pid" 2>/dev/null; do
        sleep 0.5 &
        sleep_pid=$!
        wait "$sleep_pid"
        sleep_pid=""
    done
    if ! kill -0 "$tw_pid" 2>/dev/null; then
        tw_status=0
        wait "$tw_pid" || tw_status=$?
        tw_pid=""
        echo "error: tailwindcss watcher exited unexpectedly (status $tw_status)" >&2
        if [ "$tw_status" -eq 0 ]; then
            exit 1
        fi
        exit "$tw_status"
    fi
    server_status=0
    wait "$server_pid" || server_status=$?
    server_pid=""
    exit "$server_status"

# Format and lint server code.
server-fmt-and-lint:
    cargo fmt
    cargo check -p ocg-server
    cargo clippy -p ocg-server --all-targets --all-features -- --deny warnings

# Run server tests.
server-tests:
    @output=$(cargo test -p ocg-server -- --quiet 2>&1); status=$?; if [ $status -eq 0 ]; then printf '%s\n' "$output" | awk '/^test result:/'; elif printf '%s\n' "$output" | grep -q '^test result:'; then printf '%s\n' "$output" | awk 'show || /^failures:/ { show = 1; print }'; else printf '%s\n' "$output"; fi; exit $status

# Run the server with watchexec for auto-reload.
server-watch:
    watchexec -r -- cargo run -p ocg-server -- -c "{{ server_config }}"

# Frontend

# Format and lint frontend code.
frontend-fmt-and-lint: prettier-version-check
    prettier --config ocg-server/static/js/.prettierrc.yaml --write "ocg-server/static/js/**/*.js" "ocg-server/templates/**/*.js" "tests/theme-lint/**/*.mjs" "tests/e2e/**/*.js" "tests/unit/**/*.js" "tests/unit/**/*.mjs"
    oxlint -c .oxlintrc.json --deny-warnings ocg-server/static/js ocg-server/templates tests/theme-lint tests/e2e tests/unit
    djlint --check --configuration ocg-server/templates/.djlintrc ocg-server/templates
    node tests/e2e/scripts/check-locators.js
    node tests/e2e/scripts/check-aria-snapshots.js
    node tests/theme-lint/theme-lint.mjs

# Run frontend unit tests.
frontend-unit-tests:
    npm --prefix tests/unit test
    node --test tests/theme-lint/theme-lint.test.mjs
    node --test tests/e2e/scripts/*.test.js

# E2E

# Install e2e dependencies and Playwright browsers.
e2e-install:
    cd tests/e2e && npm ci
    cd tests/e2e && npx playwright install --with-deps

# Stamp the e2e database with a per-reset marker used by the Playwright preflight.
e2e-db-mark: e2e-db-guard
    PGPASSWORD="{{ OCG_E2E_DB_PASSWORD }}" PATH="{{ pg_bin }}:$PATH" psql {{ e2e_pg_conn }} {{ OCG_E2E_DB_NAME }} -X -q -v ON_ERROR_STOP=1 -c "update \"group\" set description = 'E2E seed run ' || gen_random_uuid()::text where group_id = '44444444-4444-4444-4444-444444444448'"

# Drop, create, migrate, seed and mark the e2e test database, then track its function calls.
e2e-db-reset: db-recreate-tests-e2e db-load-tests-e2e-data e2e-db-mark e2e-db-track-functions

# Count function calls in the e2e test database for the DB coverage report (needs a superuser, warns otherwise).
[private]
e2e-db-track-functions: e2e-db-guard
    @PGPASSWORD="{{ OCG_E2E_DB_PASSWORD }}" PATH="{{ pg_bin }}:$PATH" psql {{ e2e_pg_conn }} {{ OCG_E2E_DB_NAME }} -X -q -v ON_ERROR_STOP=1 -c "alter database \"{{ OCG_E2E_DB_NAME }}\" set track_functions = 'all'" || echo "warning: could not enable track_functions on {{ OCG_E2E_DB_NAME }}; the DB coverage report will be empty" >&2

# Report the DB functions and audit actions of the last parallel run (extra arguments go to scripts/db-coverage.js).
[positional-arguments]
e2e-db-coverage *args:
    cd tests/e2e && PATH="{{ pg_bin }}:$PATH" node scripts/db-coverage.js "$@"

# Run the unit tests with coverage, then merge their JS coverage with that of the last e2e run made with OCG_E2E_JS_COVERAGE=1 (extra arguments go to scripts/js-coverage-report.js).
[positional-arguments]
e2e-js-coverage *args:
    npm --prefix tests/unit test -- --coverage
    cd "{{ invocation_directory() }}" && node "{{ source_dir }}/tests/e2e/scripts/js-coverage-report.js" "$@"

# Check the route hits of the last parallel run against the route manifest and coverage allowlist (extra arguments go to scripts/route-coverage.js).
[positional-arguments]
e2e-route-coverage *args:
    cd "{{ invocation_directory() }}" && node "{{ source_dir }}/tests/e2e/scripts/route-coverage.js" "$@"

# Report the routes hit by the last parallel run, or by the server logs or folders given (extra arguments go to scripts/route-hits.js).
[positional-arguments]
e2e-route-hits *paths:
    cd "{{ invocation_directory() }}" && node "{{ source_dir }}/tests/e2e/scripts/route-hits.js" "$@"

# Regenerate the e2e route manifest from the router sources (tests/e2e/coverage/route-manifest.json).
e2e-route-manifest:
    OCG_UPDATE_ROUTE_MANIFEST=1 cargo test -p ocg-server router::tests::test_route_manifest_ -- --quiet

# Measure the Rust coverage of the chromium e2e suite and of cargo test, and list the handler and service lines only cargo test or neither reach (on demand; needs cargo-llvm-cov and llvm-tools-preview; extra arguments go to Playwright).
[positional-arguments]
e2e-rust-coverage *args: e2e-db-guard
    #!/usr/bin/env bash
    set -euo pipefail
    cd "{{ source_dir }}"
    target_dir="${CARGO_TARGET_DIR:-target}"
    report_dir="$target_dir/llvm-cov"
    mkdir -p "$report_dir"
    # Build into a target dir of its own, so the instrumented build leaves the regular one alone.
    export CARGO_TARGET_DIR="$target_dir/llvm-cov-target"
    source <(cargo llvm-cov show-env --sh)
    cargo llvm-cov clean --workspace
    cargo build -p ocg-server
    # parallel.sh stops the servers with SIGINT, so they exit cleanly and write their profiles.
    # A coverage run never writes ARIA snapshots.
    e2e_status=0
    OCG_E2E_SERVER_BINARY="$CARGO_LLVM_COV_TARGET_DIR/debug/ocg-server" just e2e-tests-parallel --update-snapshots=none "$@" || e2e_status=$?
    cargo llvm-cov report --lcov --output-path "$report_dir/e2e.lcov"
    cargo llvm-cov clean --profraw-only
    unit_status=0
    cargo test -p ocg-server || unit_status=$?
    cargo llvm-cov report --lcov --output-path "$report_dir/unit.lcov"
    node tests/e2e/scripts/rust-coverage-diff.js --e2e "$report_dir/e2e.lcov" --unit "$report_dir/unit.lcov" --out "$report_dir/e2e-vs-unit.md"
    if [ "$e2e_status" -ne 0 ] || [ "$unit_status" -ne 0 ]; then
        echo "error: e2e exit status $e2e_status, cargo test exit status $unit_status; the coverage of failed runs is partial" >&2
        exit 1
    fi

# Run specs on an isolated stack of their own that keeps its migrated template database between runs, next to any other e2e run (paths relative to tests/e2e, extra arguments are forwarded to Playwright).
[positional-arguments]
e2e-check spec *args: e2e-db-guard
    PATH="{{ pg_bin }}:$PATH" OCG_E2E_BASE_PORT=9201 OCG_E2E_PARALLEL_WORKERS="${OCG_E2E_PARALLEL_WORKERS:-1}" OCG_E2E_POST_RUN_REPORTS=0 OCG_E2E_REUSE_TEMPLATE=1 OCG_E2E_RUN_NAME=check "{{ source_dir }}/tests/e2e/scripts/parallel.sh" "$@"

# Run the e2e server using cargo run (builds if needed).
e2e-server:
    just e2e-server-env cargo run -p ocg-server -- -c "{{ e2e_server_config }}"

# Run the e2e server with watchexec for auto-reload.
e2e-server-watch:
    just e2e-server-env watchexec -r -- cargo run -p ocg-server -- -c "{{ e2e_server_config }}"

# Helper that maps the e2e database contract onto the server environment.
[private]
e2e-server-env command *args:
    OCG_DB__HOST="{{ OCG_E2E_DB_HOST }}" OCG_DB__PORT="{{ OCG_E2E_DB_PORT }}" OCG_DB__USER="{{ OCG_E2E_DB_USER }}" OCG_DB__PASSWORD="{{ OCG_E2E_DB_PASSWORD }}" OCG_DB__DBNAME="{{ OCG_E2E_DB_NAME }}" {{ command }} {{ args }}

# Run the Playwright e2e test suite (extra arguments are forwarded to Playwright).
e2e-tests *args:
    cd tests/e2e && PATH="{{ pg_bin }}:$PATH" npx playwright test --config playwright.config.js {{ args }}

# Run the boundary suite (tests/e2e/boundaries) on an isolated stack of its own, a server with enforced rate limits plus the redirector and an SMTP capture server, next to any other e2e run (extra arguments are forwarded to Playwright).
[positional-arguments]
e2e-tests-boundaries *args: e2e-db-guard
    PATH="{{ pg_bin }}:$PATH" "{{ source_dir }}/tests/e2e/scripts/boundaries.sh" "$@"

# Run the chromium e2e projects, or the --project arguments given, with OCG_E2E_PARALLEL_WORKERS isolated workers (extra arguments are forwarded to Playwright).
[positional-arguments]
e2e-tests-parallel *args: e2e-db-guard
    PATH="{{ pg_bin }}:$PATH" "{{ source_dir }}/tests/e2e/scripts/parallel.sh" "$@"

# Run a single Playwright spec file (path relative to tests/e2e).
e2e-tests-file spec *args:
    cd tests/e2e && PATH="{{ pg_bin }}:$PATH" npx playwright test --config playwright.config.js "{{ spec }}" {{ args }}

# Update the ARIA snapshots on isolated stacks (any OS): writes missing files and rewrites mismatched ones; spec paths limit the run (default: every aria.spec.js), extra flags go to Playwright. Then check-aria-snapshots.js --advisory lists the files with a missing or extra `/children` directive, empty-string matchers or non-seeded UUIDs (replaced regexes still need the `git diff -- '*.aria.yml'` review); the exit status stays the Playwright one.
[positional-arguments]
e2e-update-snapshots *args:
    #!/usr/bin/env bash
    set -euo pipefail
    specs=()
    for arg in "$@"; do case "$arg" in -*) ;; *) specs+=("$arg") ;; esac; done
    if [ "${#specs[@]}" -eq 0 ]; then set -- "$@" aria.spec.js; fi
    status=0
    just e2e-tests-parallel --update-snapshots=changed --retries=0 "$@" || status=$?
    node tests/e2e/scripts/check-aria-snapshots.js --advisory || true
    exit "$status"

#!/usr/bin/env bash
#
# Runs e2e projects with several Playwright workers, each against its own
# database and server, so workers never share state. `just e2e-tests-parallel`,
# `just e2e-check` and `just e2e-tests-boundaries` (through boundaries.sh) all
# run it, with different options.
#
# The script builds the server (or uses a prebuilt binary), migrates a template
# database, clones it per worker and loads the seed into every clone, starts
# one server per worker, and runs a single Playwright process.
# tests/e2e/stacks.js binds each worker to the stack matching its parallel
# index through OCG_E2E_STACKS, and the preflight checks every stack.
# Afterwards it stops the servers with SIGINT (no drain delay, profiles and
# stats are flushed), runs the post-stop script and the post-run reports and
# exits with Playwright's status.
#
# Everything a run owns is named after OCG_E2E_RUN_NAME (`parallel` by
# default). A name has no underscore, so the names of one run never match
# those of another:
#   - Databases: <prefix>_<name>_e2e (template) and <prefix>_<name>_N_e2e
#     (stacks), where <prefix> is OCG_E2E_DB_NAME without `_e2e`.
#   - Run folder: $TMPDIR/ocg-e2e-<name>, recreated by each run, with the
#     server logs, run-started-at, stacks.json and, with the post-run reports,
#     route-hits.json and db-coverage.json (the route coverage summary is
#     printed). Playwright, the extra services and the post-stop script get its
#     path in OCG_E2E_RUN_DIR.
#   - Lock: the file $TMPDIR/ocg-e2e-<name>.lock, held for the whole run, so
#     a second run with the same name waits for the first one instead of
#     sharing its databases and ports. Runs only take turns when they share
#     TMPDIR. A lock left by a run that died is taken over, but the run stops
#     if a server of that run still listens on one of its ports.
#   - Playwright folders: test-results and playwright-report for `parallel`,
#     test-results-<name> and playwright-report-<name> otherwise.
# Runs with different names also need different ports (OCG_E2E_BASE_PORT).
# With OCG_E2E_RUN_ARCHIVE set, the run's reports, blob report and timing are
# also kept there for merging with other runs (CI).
#
# It expects the OCG_E2E_DB_* contract exported by the justfile and psql and
# node on PATH, so run it through `just e2e-tests-parallel`, `just e2e-check`
# or `just e2e-tests-boundaries`.
#
# Usage: parallel.sh [playwright arguments]
#   Without a --project argument, the chromium-deep and chromium-mobile-deep
#   projects run, unless OCG_E2E_PLAYWRIGHT_CONFIG names another configuration.
#   OCG_E2E_BASE_PORT        - Port of the first server; each stack takes the
#                              next one (default: 9101)
#   OCG_E2E_EXTRA_SEED       - SQL file, relative to the repository root or
#                              absolute, loaded into every stack database after
#                              the seed, for rows only one suite needs (optional)
#   OCG_E2E_JS_COVERAGE      - With 1, the fixtures write the raw JS coverage of
#                              the Chromium projects to js-coverage/raw in the
#                              Playwright results folder
#   OCG_E2E_LOCK_WAIT_SECS   - Seconds to wait for a run with the same name to
#                              finish before giving up (default: 1800)
#   OCG_E2E_PARALLEL_WORKERS - Number of workers and stacks (default: 4)
#   OCG_E2E_PLAYWRIGHT_CONFIG - Playwright configuration, relative to the
#                              repository root or absolute; any other than the
#                              default selects its own projects (default:
#                              tests/e2e/playwright.config.js)
#   OCG_E2E_POST_RUN_REPORTS - With 0, skip the route hits, route coverage and
#                              DB coverage reports (default: 1)
#   OCG_E2E_POST_STOP_SCRIPT - Executable run once the servers and the extra
#                              services have stopped, for checks of what a clean
#                              shutdown leaves in the databases. It gets
#                              OCG_E2E_RUN_DIR and OCG_E2E_STACKS. Its failure
#                              fails a run whose tests passed, and so does a
#                              server or service that had to be killed or
#                              exited with an error, since the script then
#                              checked no clean shutdown (optional)
#   OCG_E2E_REUSE_TEMPLATE   - With 1, keep the migrated template database
#                              between runs and migrate it again only when
#                              the fingerprint scripts/template-fingerprint.js
#                              prints changes (default: 0, a fresh template
#                              per run)
#   OCG_E2E_ROUTE_ATTRIBUTION - With 1, the route hits report joins the route
#                              attribution records the fixtures write
#   OCG_E2E_RUN_ARCHIVE      - Folder, relative to the repository root or absolute,
#                              that receives the run folder files, the route
#                              attribution records, the raw JS coverage
#                              (js-coverage/), the blob report (blob/, CI
#                              reporter only) and run.json ({ durationSecs,
#                              exitCode, name }); its name names the run (optional)
#   OCG_E2E_RUN_NAME         - Name of the run: a lowercase letter followed
#                              by lowercase letters and digits (default:
#                              parallel)
#   OCG_E2E_SERVER_BINARY    - Prebuilt server binary, relative to the repository
#                              root or absolute (default: build ocg-server into
#                              ${CARGO_TARGET_DIR:-target}/debug)
#   OCG_E2E_SERVER_CONFIG    - Server configuration, relative to the repository
#                              root or absolute (default: tests/e2e/config/server.yml)
#   OCG_E2E_SERVICES_SCRIPT  - Executable started in the background once the
#                              databases are ready and before the servers, for
#                              runs that need more processes than the servers.
#                              It gets OCG_E2E_RUN_DIR and OCG_E2E_STACKS, logs
#                              to services.log in the run folder and is stopped
#                              with the servers. The launcher neither waits for
#                              it to be ready nor notices it exiting: the suite
#                              it serves checks that in its preflight (optional)
#   OCG_E2E_SERVICE_PORTS    - Space-separated ports the extra services listen
#                              on, which must be free like the server ports
#                              (optional)
#   RUST_LOG                 - Server log filter; the route hits report needs the
#                              ocg_server request span and the ocg_route_hits event
#                              (default: ocg_server=debug,ocg_route_hits=debug)

set -euo pipefail

: "${OCG_E2E_DB_NAME:?run this script through just e2e-tests-parallel, just e2e-check or just e2e-tests-boundaries}"

# Fails unless the value of an on/off option is 0 or 1.
require_flag() {
    local name=$1 value=$2
    case "$value" in
        0 | 1) ;;
        *)
            echo "error: $name must be 0 or 1 (got '$value')" >&2
            exit 1
            ;;
    esac
}

# Fails unless the value of an option is a whole number of at least `minimum`.
require_integer() {
    local name=$1 value=$2 minimum=$3
    case "$value" in
        '' | *[!0-9]*) ;;
        *) if [ "$value" -ge "$minimum" ]; then return; fi ;;
    esac
    echo "error: $name must be an integer of at least $minimum (got '$value')" >&2
    exit 1
}

base_port="${OCG_E2E_BASE_PORT:-9101}"
lock_wait_secs="${OCG_E2E_LOCK_WAIT_SECS:-1800}"
reuse_template="${OCG_E2E_REUSE_TEMPLATE:-0}"
run_name="${OCG_E2E_RUN_NAME:-parallel}"
run_reports="${OCG_E2E_POST_RUN_REPORTS:-1}"
stop_timeout_secs=30
workers="${OCG_E2E_PARALLEL_WORKERS:-4}"
require_integer OCG_E2E_BASE_PORT "$base_port" 1
require_integer OCG_E2E_LOCK_WAIT_SECS "$lock_wait_secs" 0
require_integer OCG_E2E_PARALLEL_WORKERS "$workers" 1
require_flag OCG_E2E_POST_RUN_REPORTS "$run_reports"
require_flag OCG_E2E_REUSE_TEMPLATE "$reuse_template"
# Without underscores, the template of one run (<prefix>_<name>_e2e) can never be the stack of
# another (<prefix>_<name>_N_e2e), which it would drop.
if ! [[ "$run_name" =~ ^[a-z][a-z0-9]*$ ]]; then
    echo "error: OCG_E2E_RUN_NAME must be a lowercase letter followed by lowercase letters and digits" \
        "(got '$run_name')" >&2
    exit 1
fi

e2e_dir=$(cd "$(dirname "$0")/.." && pwd)
source_dir=$(cd "$e2e_dir/../.." && pwd)
db_prefix="${OCG_E2E_DB_NAME%_e2e}_${run_name}"
template_db="${db_prefix}_e2e"
run_dir="${TMPDIR:-/tmp}/ocg-e2e-$run_name"
# Outside the run folder, which every run recreates.
lock_file="${TMPDIR:-/tmp}/ocg-e2e-$run_name.lock"
lock_held=0
# Held only while removing the lock of a dead run.
reclaim_file="$lock_file.reclaim"
reclaim_held=0
# The default run keeps Playwright's usual folders; Playwright empties its results folder when
# it starts, so every other run gets folders of its own.
playwright_suffix=""
if [ "$run_name" != "parallel" ]; then playwright_suffix="-$run_name"; fi
results_dir="$e2e_dir/test-results$playwright_suffix"
report_dir="$e2e_dir/playwright-report$playwright_suffix"
# Written by the fixtures with OCG_E2E_ROUTE_ATTRIBUTION=1.
attribution_dir="$results_dir/route-attribution"
# Written by the fixtures with OCG_E2E_JS_COVERAGE=1.
js_coverage_dir="$results_dir/js-coverage/raw"
archive_dir="${OCG_E2E_RUN_ARCHIVE:-}"
started_at=$SECONDS

# Log the route-hit event, which the default server filter leaves out.
export RUST_LOG="${RUST_LOG:-ocg_server=debug,ocg_route_hits=debug}"

stack_db() { echo "${db_prefix}_$1_e2e"; }
stack_url() { echo "http://127.0.0.1:$((base_port + $1 - 1))"; }

# PostgreSQL truncates longer names, which could turn two databases into one.
longest_db=$(stack_db "$workers")
if [ "${#longest_db}" -gt 63 ]; then
    echo "error: database name $longest_db is longer than the 63 bytes PostgreSQL keeps;" \
        "use a shorter OCG_E2E_DB_NAME or OCG_E2E_RUN_NAME" >&2
    exit 1
fi

# Runs psql on an e2e database with the given arguments, stopping at the first error.
psql_db() {
    local database=$1
    shift
    PGPASSWORD="${OCG_E2E_DB_PASSWORD:-}" psql -h "$OCG_E2E_DB_HOST" -p "$OCG_E2E_DB_PORT" -U "$OCG_E2E_DB_USER" \
        -X -q -v ON_ERROR_STOP=1 -d "$database" "$@"
}

# Runs a query on an e2e database and prints its unaligned output.
query_db() {
    psql_db "$1" -A -t -c "$2"
}

# Resolves a path given relative to the repository root, which must be an existing file.
resolve_file() {
    local name=$1 path=$2
    case "$path" in /*) ;; *) path="$source_dir/$path" ;; esac
    if [ ! -f "$path" ]; then
        echo "error: $name is not a file (got '$2')" >&2
        exit 1
    fi
    echo "$(cd "$(dirname "$path")" && pwd)/$(basename "$path")"
}

# Resolves a path like resolve_file; the file must also be executable.
resolve_executable() {
    local name=$1 path
    path=$(resolve_file "$name" "$2") || exit 1
    if [ ! -x "$path" ]; then
        echo "error: $name is not executable (got '$2')" >&2
        exit 1
    fi
    echo "$path"
}

# Writes a value to a file only if the file does not exist yet. With `noclobber`, bash itself
# opens the file exclusively, which is atomic on every OS: `flock` is missing on macOS, and the
# `mkdir` of some coreutils lets two concurrent calls succeed.
create_exclusive() {
    local file=$1 value=$2
    (
        set -o noclobber
        echo "$value" >"$file"
    ) 2>/dev/null
}

# Checks whether a PID read from a lock file is a live run of this script. The command is
# compared too, so a PID the system gave to another process after a reboot does not count, and
# `ps` also sees the processes of other users, which `kill -0` reports as missing.
is_live_run() {
    local pid=$1 command
    if [ "$pid" = "$$" ]; then return 1; fi
    command=$(ps -p "$pid" -o command= 2>/dev/null || true)
    case "$command" in
        *"$(basename "$0")"*) return 0 ;;
        *) return 1 ;;
    esac
}

# Takes the lock of this run name, waiting while a live run holds it.
acquire_lock() {
    local deadline=$((SECONDS + lock_wait_secs)) holder waiting=0
    mkdir -p "$(dirname "$lock_file")"
    until create_exclusive "$lock_file" "$$"; do
        holder=$(cat "$lock_file" 2>/dev/null || true)
        # A run that died without releasing the lock leaves the PID of no live run.
        if [ -n "$holder" ] && ! is_live_run "$holder" && remove_stale_lock "$holder"; then
            continue
        fi
        if [ "$SECONDS" -ge "$deadline" ]; then
            echo "error: another '$run_name' e2e run (PID ${holder:-unknown}) still holds $lock_file after" \
                "${lock_wait_secs}s; if no such run exists, remove that file and $reclaim_file" >&2
            exit 1
        fi
        if [ "$waiting" -eq 0 ]; then
            echo "==> Waiting for the '$run_name' e2e run with PID ${holder:-unknown} to finish ($lock_file)"
            waiting=1
        fi
        sleep 1
    done
    lock_held=1
}

# Removes the lock a dead run left, unless another waiter already replaced it. Waiters remove it
# one at a time and read the PID again, so none of them removes the lock a faster one just took.
remove_stale_lock() {
    local holder=$1 reclaimer removed=1
    if create_exclusive "$reclaim_file" "$$"; then
        reclaim_held=1
        if [ "$(cat "$lock_file" 2>/dev/null || true)" = "$holder" ] && rm -f "$lock_file" 2>/dev/null; then
            removed=0
        fi
        rm -f "$reclaim_file"
        reclaim_held=0
    else
        # A waiter that died while removing a lock must not block every later takeover.
        reclaimer=$(cat "$reclaim_file" 2>/dev/null || true)
        if [ -n "$reclaimer" ] && ! is_live_run "$reclaimer"; then rm -f "$reclaim_file" 2>/dev/null || true; fi
    fi
    return "$removed"
}

# Fails when something already listens on a stack port: the servers of this run could not bind,
# and the tests would reach whatever answers there, such as a server left by a run that was
# killed. It runs before the stack databases are dropped, which such a server may still use.
require_free_ports() {
    local i port ports=()
    for i in $(seq 1 "$workers"); do ports+=("$((base_port + i - 1))"); done
    for port in "${ports[@]}" ${service_ports[@]+"${service_ports[@]}"}; do
        if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
            echo "error: port $port is already in use; stop the process listening on it (a server left by a" \
                "killed e2e run?) or set OCG_E2E_BASE_PORT" >&2
            exit 1
        fi
    done
}

# Run each server in its own process group so it can be stopped as a whole.
set -m
pids=()
# Set when a server or service had to be killed or exited with an error.
unclean_stop=0

# Stops the servers and the extra services with SIGINT, killing any that outlive stop_timeout_secs.
stop_servers() {
    local deadline=$((SECONDS + stop_timeout_secs)) pid running
    for pid in ${pids[@]+"${pids[@]}"}; do kill -INT -- "-$pid" 2>/dev/null || true; done
    while :; do
        running=()
        # Check the whole group: a service may exit and leave a child running.
        for pid in ${pids[@]+"${pids[@]}"}; do
            if kill -0 -- "-$pid" 2>/dev/null; then running+=("$pid"); fi
        done
        if [ ${#running[@]} -eq 0 ]; then break; fi
        if [ "$SECONDS" -ge "$deadline" ]; then
            echo "warning: killing ${#running[@]} process group(s) still running after ${stop_timeout_secs}s" >&2
            unclean_stop=1
            for pid in "${running[@]}"; do kill -KILL -- "-$pid" 2>/dev/null || true; done
            break
        fi
        sleep 0.2
    done
    for pid in ${pids[@]+"${pids[@]}"}; do wait "$pid" 2>/dev/null || unclean_stop=1; done
    wait 2>/dev/null || true
    pids=()
}

# Stops what the run started and releases its lock, whatever way the script exits.
# shellcheck disable=SC2329 # Invoked by the EXIT trap.
cleanup() {
    stop_servers
    if [ "$reclaim_held" -eq 1 ]; then rm -f "$reclaim_file"; fi
    if [ "$lock_held" -eq 1 ]; then rm -f "$lock_file"; fi
}

# Makes sure the template database holds the current migrations and nothing else: the seed is
# loaded into each stack, so its time-relative rows are fresh in every run. A kept template is
# reused while its comment matches the fingerprint of the migrations.
prepare_template() {
    local fingerprint kept
    fingerprint=$(node "$e2e_dir/scripts/template-fingerprint.js")
    if [ -z "$fingerprint" ]; then
        echo "error: scripts/template-fingerprint.js printed no fingerprint" >&2
        exit 1
    fi
    if [ "$reuse_template" = "1" ]; then
        # The comment lives in the database, so a recreated cluster never looks migrated.
        kept=$(query_db "$template_db" \
            "select shobj_description(oid, 'pg_database') from pg_database where datname = current_database()" \
            2>/dev/null || true)
        if [ "$kept" = "$fingerprint" ]; then
            echo "==> Reusing migrated template $template_db"
            return
        fi
    fi
    echo "==> Migrating template $template_db"
    OCG_E2E_DB_NAME="$template_db" just db-recreate-tests-e2e
    query_db "$template_db" "comment on database \"$template_db\" is '$fingerprint'"
}

# Clones the template for a stack (cheaper than migrating again), then seeds and marks the clone.
prepare_stack_db() {
    local database
    database=$(stack_db "$1")
    OCG_E2E_DB_NAME="$database" just db-drop-tests-e2e
    PGPASSWORD="${OCG_E2E_DB_PASSWORD:-}" createdb -h "$OCG_E2E_DB_HOST" -p "$OCG_E2E_DB_PORT" -U "$OCG_E2E_DB_USER" \
        -T "$template_db" "$database"
    # createdb -T does not copy database settings, so function call tracking is enabled per stack.
    OCG_E2E_DB_NAME="$database" just db-load-tests-e2e-data e2e-db-mark e2e-db-track-functions
    if [ -n "$extra_seed" ]; then psql_db "$database" -f "$extra_seed"; fi
}

# Hook for reports built from the stopped stacks (server logs and databases).
# Every report runs even if an earlier one fails.
post_run_reports() {
    local attribution=() status=0
    if [ "${OCG_E2E_ROUTE_ATTRIBUTION:-}" = "1" ] && [ -d "$attribution_dir" ]; then
        attribution=(--attribution "$attribution_dir")
    fi
    echo "==> Writing route hits to $run_dir/route-hits.json"
    node "$e2e_dir/scripts/route-hits.js" --run-dir "$run_dir" --json "$run_dir/route-hits.json" --summary \
        ${attribution[@]+"${attribution[@]}"} || status=1
    node "$e2e_dir/scripts/route-coverage.js" --route-hits "$run_dir/route-hits.json" --summary || status=1
    echo "==> Writing DB coverage to $run_dir/db-coverage.json"
    node "$e2e_dir/scripts/db-coverage.js" --run-dir "$run_dir" --json "$run_dir/db-coverage.json" --summary ||
        status=1
    return "$status"
}

# Keeps the run folder files, the attribution records, the raw JS coverage and the timing in the
# archive folder.
archive_run() {
    local status=$1
    echo "==> Archiving the run in $archive_dir"
    cp -R "$run_dir/." "$archive_dir/"
    if [ -d "$attribution_dir" ]; then cp -R "$attribution_dir" "$archive_dir/"; fi
    if [ -d "$js_coverage_dir" ]; then cp -R "$js_coverage_dir" "$archive_dir/js-coverage"; fi
    printf '{"durationSecs":%d,"exitCode":%d,"name":"%s"}\n' "$((SECONDS - started_at))" "$status" \
        "$(basename "$archive_dir")" >"$archive_dir/run.json"
}

trap cleanup EXIT
trap 'exit 130' INT TERM

cd "$source_dir"

# Start the default chromium projects unless the arguments select projects or the configuration
# is another one, which has projects of its own.
playwright_config=$(resolve_file OCG_E2E_PLAYWRIGHT_CONFIG \
    "${OCG_E2E_PLAYWRIGHT_CONFIG:-tests/e2e/playwright.config.js}")
projects=()
if [ "$playwright_config" = "$e2e_dir/playwright.config.js" ]; then
    projects=(--project=chromium-deep --project=chromium-mobile-deep)
fi
for arg in "$@"; do
    case "$arg" in
        --project | --project=*)
            projects=()
            break
            ;;
    esac
done

server_config=$(resolve_file OCG_E2E_SERVER_CONFIG "${OCG_E2E_SERVER_CONFIG:-tests/e2e/config/server.yml}")
server_binary=""
if [ -n "${OCG_E2E_SERVER_BINARY:-}" ]; then
    server_binary=$(resolve_executable OCG_E2E_SERVER_BINARY "$OCG_E2E_SERVER_BINARY")
fi
extra_seed=""
if [ -n "${OCG_E2E_EXTRA_SEED:-}" ]; then
    extra_seed=$(resolve_file OCG_E2E_EXTRA_SEED "$OCG_E2E_EXTRA_SEED")
fi
post_stop_script=""
if [ -n "${OCG_E2E_POST_STOP_SCRIPT:-}" ]; then
    post_stop_script=$(resolve_executable OCG_E2E_POST_STOP_SCRIPT "$OCG_E2E_POST_STOP_SCRIPT")
fi
services_script=""
if [ -n "${OCG_E2E_SERVICES_SCRIPT:-}" ]; then
    services_script=$(resolve_executable OCG_E2E_SERVICES_SCRIPT "$OCG_E2E_SERVICES_SCRIPT")
fi
service_ports=()
read -ra service_ports <<<"${OCG_E2E_SERVICE_PORTS:-}"
for port in ${service_ports[@]+"${service_ports[@]}"}; do
    require_integer OCG_E2E_SERVICE_PORTS "$port" 1
done

acquire_lock
require_free_ports
rm -rf "$run_dir"
mkdir -p "$run_dir"

# Each archived run writes its blob report to a folder and file of its own, so runs sharing a
# job do not delete or overwrite each other's report.
# Everything a previous run archived in the same folder is removed first, so a run that stops
# early or skips a report leaves no stale results behind.
if [ -n "$archive_dir" ]; then
    mkdir -p "$archive_dir"
    archive_dir=$(cd "$archive_dir" && pwd)
    rm -rf "$archive_dir"/{blob,js-coverage,route-attribution} "$archive_dir"/server-*.log \
        "$archive_dir"/{db-coverage.json,route-hits.json,run-started-at,run.json,services.log,stacks.json}
    PLAYWRIGHT_BLOB_OUTPUT_DIR="$archive_dir/blob"
    PLAYWRIGHT_BLOB_OUTPUT_NAME="report-$(basename "$archive_dir").zip"
    export PLAYWRIGHT_BLOB_OUTPUT_DIR PLAYWRIGHT_BLOB_OUTPUT_NAME
fi

if [ -n "$server_binary" ]; then
    echo "==> Using prebuilt server $server_binary"
else
    # Cargo decides what is stale: an incremental build is a no-op when nothing changed, and
    # rebuilds the assets after `just server-dev` switched the build mode.
    echo "==> Building server"
    cargo build -p ocg-server
    target_dir="${CARGO_TARGET_DIR:-target}"
    case "$target_dir" in /*) ;; *) target_dir="$source_dir/$target_dir" ;; esac
    server_binary="$target_dir/debug/ocg-server"
fi

echo "==> Preparing $workers databases from $template_db"
prepare_template
stacks=""
for i in $(seq 1 "$workers"); do
    prepare_stack_db "$i"
    stacks+="${stacks:+,}{\"baseUrl\":\"$(stack_url "$i")\",\"dbName\":\"$(stack_db "$i")\"}"
done
echo "[$stacks]" >"$run_dir/stacks.json"

# Record the start on the database clock, so reports can ignore rows written by the seed.
query_db "$template_db" \
    "select to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')" \
    >"$run_dir/run-started-at"

if [ -n "$services_script" ]; then
    echo "==> Starting extra services (log in $run_dir/services.log)"
    OCG_E2E_RUN_DIR="$run_dir" OCG_E2E_STACKS="[$stacks]" "$services_script" >"$run_dir/services.log" 2>&1 &
    pids+=("$!")
fi

# Keep the pools small so all servers fit within the default PostgreSQL max_connections.
echo "==> Starting $workers servers (logs in $run_dir)"
for i in $(seq 1 "$workers"); do
    url=$(stack_url "$i")
    OCG_DB__HOST="$OCG_E2E_DB_HOST" \
        OCG_DB__PORT="$OCG_E2E_DB_PORT" \
        OCG_DB__USER="$OCG_E2E_DB_USER" \
        OCG_DB__PASSWORD="${OCG_E2E_DB_PASSWORD:-}" \
        OCG_DB__DBNAME="$(stack_db "$i")" \
        OCG_DB__POOL__MAX_SIZE=10 \
        OCG_SERVER__ADDR="${url#http://}" \
        OCG_SERVER__BASE_URL="$url" \
        "$server_binary" -c "$server_config" >"$run_dir/server-$i.log" 2>&1 &
    pids+=("$!")
done

# The results and report folders are passed explicitly, so a run never empties another's.
echo "==> Running Playwright with $workers workers"
cd "$e2e_dir"
set +e
OCG_E2E_RUN_DIR="$run_dir" OCG_E2E_STACKS="[$stacks]" PLAYWRIGHT_HTML_OUTPUT_DIR="$report_dir" \
    npx playwright test --config "$playwright_config" --output "$results_dir" \
    ${projects[@]+"${projects[@]}"} "$@"
status=$?
set -e

echo "==> Stopping servers"
stop_servers

if [ -n "$post_stop_script" ]; then
    echo "==> Running the post-stop script"
    if ! OCG_E2E_RUN_DIR="$run_dir" OCG_E2E_STACKS="[$stacks]" "$post_stop_script"; then
        echo "error: the post-stop script failed" >&2
        if [ "$status" -eq 0 ]; then status=1; fi
    fi
    if [ "$unclean_stop" -eq 1 ]; then
        echo "error: a server or service was killed or exited with an error, so the post-stop script" \
            "checked no clean shutdown" >&2
        if [ "$status" -eq 0 ]; then status=1; fi
    fi
fi

if [ "$run_reports" = "1" ]; then
    post_run_reports || echo "warning: post-run reports failed" >&2
fi
if [ -n "$archive_dir" ]; then archive_run "$status" || echo "warning: archiving the run failed" >&2; fi

exit "$status"

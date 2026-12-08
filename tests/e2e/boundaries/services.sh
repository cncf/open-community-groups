#!/usr/bin/env bash
#
# Starts what the boundary stack runs next to its server, and stays until both
# have stopped: the redirector, on the same database, and the SMTP capture
# server (smtp-capture.js). parallel.sh runs it (OCG_E2E_SERVICES_SCRIPT) once
# the database is seeded, logs its output to services.log in the run folder and
# stops both with the server; scripts/boundaries.sh sets their variables. The
# redirector is configured through its environment alone.
#
# The launcher signals the process group of this script, so both services get
# its SIGINT themselves. Bash starts them with that signal ignored, so each one
# must handle it, as both do once they have started: a stop in their first
# moments ends with the launcher killing them. The script exits with an error
# when either of them did, which fails a run that checks its shutdown.

set -euo pipefail

: "${OCG_E2E_REDIRECTOR_BINARY:?run this script through just e2e-tests-boundaries}"
: "${OCG_E2E_SMTP_ADDR:?run this script through just e2e-tests-boundaries}"

# The only stack of the run.
db_name=$(node -p 'JSON.parse(process.env.OCG_E2E_STACKS)[0].dbName')

# Waits for a service to exit and returns its status. A signal this script traps interrupts
# `wait` with a status above 128 while the service is still stopping, so it is waited for again.
wait_for_service() {
    local pid=$1 status=0
    wait "$pid" || status=$?
    while [ "$status" -gt 128 ] && kill -0 "$pid" 2>/dev/null; do
        status=0
        wait "$pid" || status=$?
    done
    # A service that exited right after the interruption still has its status to give; one a
    # signal killed has none left, which is an error too.
    if [ "$status" -gt 128 ]; then
        status=0
        wait "$pid" 2>/dev/null || status=$?
    fi
    return "$status"
}

# Outlive the signal that stops the services, to collect them.
trap : INT TERM

node "$(dirname "$0")/smtp-capture.js" &
smtp_pid=$!

# The launcher's log filter only names the server, which would leave the redirector's log empty.
OCG_DB__DBNAME="$db_name" \
    OCG_DB__HOST="$OCG_E2E_DB_HOST" \
    OCG_DB__PASSWORD="${OCG_E2E_DB_PASSWORD:-}" \
    OCG_DB__PORT="$OCG_E2E_DB_PORT" \
    OCG_DB__USER="$OCG_E2E_DB_USER" \
    OCG_SERVER__ADDR="$OCG_E2E_REDIRECTOR_ADDR" \
    OCG_SERVER__BASE_REDIRECT_URL="$OCG_E2E_REDIRECT_BASE_URL" \
    RUST_LOG="ocg_redirector=debug" \
    "$OCG_E2E_REDIRECTOR_BINARY" &
redirector_pid=$!

status=0
wait_for_service "$redirector_pid" || status=1
wait_for_service "$smtp_pid" || status=1
exit "$status"

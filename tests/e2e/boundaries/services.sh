#!/usr/bin/env bash
#
# Starts the redirector next to the server of the boundary stack, on the same
# database. parallel.sh runs it (OCG_E2E_SERVICES_SCRIPT) once the database is
# seeded, logs its output to services.log in the run folder and stops it with
# the server; scripts/boundaries.sh sets the redirector variables. The
# redirector is configured through its environment alone.

set -euo pipefail

: "${OCG_E2E_REDIRECTOR_BINARY:?run this script through just e2e-tests-boundaries}"

# The only stack of the run.
db_name=$(node -p 'JSON.parse(process.env.OCG_E2E_STACKS)[0].dbName')

# Replace the shell, so the launcher signals the redirector itself. The launcher's log filter
# only names the server, which would leave the redirector's log empty.
OCG_DB__DBNAME="$db_name" \
    OCG_DB__HOST="$OCG_E2E_DB_HOST" \
    OCG_DB__PASSWORD="${OCG_E2E_DB_PASSWORD:-}" \
    OCG_DB__PORT="$OCG_E2E_DB_PORT" \
    OCG_DB__USER="$OCG_E2E_DB_USER" \
    OCG_SERVER__ADDR="$OCG_E2E_REDIRECTOR_ADDR" \
    OCG_SERVER__BASE_REDIRECT_URL="$OCG_E2E_REDIRECT_BASE_URL" \
    RUST_LOG="ocg_redirector=debug" \
    exec "$OCG_E2E_REDIRECTOR_BINARY"

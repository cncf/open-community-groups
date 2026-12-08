#!/usr/bin/env bash
#
# Runs the boundary suite (tests/e2e/boundaries) on an isolated stack of its
# own: one server with enforced rate limits (config/server-boundaries.yml), the
# redirector on the same freshly seeded database, and an SMTP server that
# captures the emails the server delivers. `just e2e-tests-boundaries` runs it.
#
# The script builds the redirector (or uses a prebuilt binary), creates the
# certificate of the SMTP capture server and hands over to parallel.sh, which
# documents the run: it is named `boundaries`, so it uses the databases
# ocg_tests_boundaries_e2e (template, kept between runs) and
# ocg_tests_boundaries_1_e2e, the run folder $TMPDIR/ocg-e2e-boundaries and the
# Playwright folders test-results-boundaries and playwright-report-boundaries.
# The server listens on OCG_E2E_BASE_PORT, the redirector on the next port and
# the SMTP capture server on the one after.
#
# The SMTP capture server gets a certificate for localhost, signed by a
# certificate authority made for this run and trusted by the server through
# email.smtp.ca_cert. Both live in the environment of the run only: openssl
# (required on PATH) writes them to a temporary folder that is removed before
# anything starts.
#
# The suite always runs with one worker: its specs exhaust rate limits and read
# the redirector, which are per process, and the fixtures clean up after each
# test on the assumption that no other test shares the database.
#
# Usage: boundaries.sh [playwright arguments]
#   OCG_E2E_ACTIVITY_PROBE_REQUIRED - With 1, fail a run that does not prove the
#                               page views were written on shutdown: one that
#                               left out the activity tracker spec or took
#                               longer than the tracker's periodic write
#                               (boundaries/activity-probe.js; default: 0)
#   OCG_E2E_BASE_PORT         - Port of the server (default: 9301)
#   OCG_E2E_REDIRECTOR_BINARY - Prebuilt redirector binary, relative to the
#                               repository root or absolute (default: build
#                               ocg-redirector into ${CARGO_TARGET_DIR:-target}/debug)
#   OCG_E2E_REUSE_TEMPLATE    - With 0, migrate the template database again
#                               (default: 1)
#   parallel.sh lists the options shared with the other runs, such as
#   OCG_E2E_SERVER_BINARY.

set -euo pipefail

scripts_dir=$(cd "$(dirname "$0")" && pwd)
source_dir=$(cd "$scripts_dir/../../.." && pwd)

if [ "${OCG_E2E_PARALLEL_WORKERS:-1}" != "1" ]; then
    echo "error: the boundary suite runs with one worker (got OCG_E2E_PARALLEL_WORKERS='$OCG_E2E_PARALLEL_WORKERS')" >&2
    exit 1
fi

# The redirector and the SMTP capture server take the next two ports, so the last two are not
# valid bases.
base_port="${OCG_E2E_BASE_PORT:-9301}"
case "$base_port" in
    '' | 0* | *[!0-9]*) base_port_valid=0 ;;
    *) if [ "$base_port" -le 65533 ]; then base_port_valid=1; else base_port_valid=0; fi ;;
esac
if [ "$base_port_valid" -eq 0 ]; then
    echo "error: OCG_E2E_BASE_PORT must be a port from 1 to 65533 (got '$base_port')" >&2
    exit 1
fi
redirector_port=$((base_port + 1))
smtp_port=$((base_port + 2))

if ! command -v openssl >/dev/null; then
    echo "error: openssl is required on PATH to create the certificate of the SMTP capture server" >&2
    exit 1
fi

# Creates a certificate authority and a certificate for localhost signed by it, both valid for
# two days, in the given folder: ca.crt, server.crt and server.key. The extensions come from a
# configuration file, which OpenSSL and LibreSSL read alike.
create_smtp_certificates() {
    local dir=$1
    # Chained, since the caller tests the result and a failed step would not stop the function.
    cat >"$dir/openssl.cnf" <<'CONFIG' &&
[req]
distinguished_name = name
prompt = no

[name]
CN = OCG e2e

[authority]
basicConstraints = critical, CA:TRUE
keyUsage = critical, keyCertSign

[server]
basicConstraints = CA:FALSE
subjectAltName = DNS:localhost
CONFIG
        openssl req -x509 -newkey rsa:2048 -nodes -days 2 -config "$dir/openssl.cnf" \
            -extensions authority -subj "/CN=OCG e2e SMTP authority" -keyout "$dir/ca.key" \
            -out "$dir/ca.crt" &&
        openssl req -newkey rsa:2048 -nodes -config "$dir/openssl.cnf" -subj "/CN=localhost" \
            -keyout "$dir/server.key" -out "$dir/server.csr" &&
        openssl x509 -req -in "$dir/server.csr" -CA "$dir/ca.crt" -CAkey "$dir/ca.key" -CAcreateserial \
            -days 2 -extfile "$dir/openssl.cnf" -extensions server -out "$dir/server.crt"
}

cd "$source_dir"
redirector_binary="${OCG_E2E_REDIRECTOR_BINARY:-}"
if [ -z "$redirector_binary" ]; then
    echo "==> Building redirector"
    cargo build -p ocg-redirector
    redirector_binary="${CARGO_TARGET_DIR:-target}/debug/ocg-redirector"
fi
case "$redirector_binary" in /*) ;; *) redirector_binary="$source_dir/$redirector_binary" ;; esac
if [ ! -f "$redirector_binary" ] || [ ! -x "$redirector_binary" ]; then
    echo "error: OCG_E2E_REDIRECTOR_BINARY is not an executable file (got '$redirector_binary')" >&2
    exit 1
fi

# The certificates and the key stay in the environment of the run: their folder is removed
# before anything starts, also when this script fails first. What openssl printed is only shown
# when creating them fails.
tls_dir=$(mktemp -d)
trap 'rm -rf "$tls_dir"' EXIT
trap 'exit 130' INT TERM
if ! tls_output=$(create_smtp_certificates "$tls_dir" 2>&1); then
    echo "error: could not create the certificate of the SMTP capture server:" >&2
    echo "$tls_output" >&2
    exit 1
fi
smtp_ca_cert=$(cat "$tls_dir/ca.crt")
smtp_tls_cert=$(cat "$tls_dir/server.crt")
smtp_tls_key=$(cat "$tls_dir/server.key")
rm -rf "$tls_dir"
trap - EXIT INT TERM

# Read by boundaries/services.sh, the suite's preflight and its specs. The redirect target uses
# `localhost`, so the redirector serves the hosts under `redirects.localhost`.
export OCG_E2E_REDIRECT_BASE_URL="http://localhost:$base_port"
export OCG_E2E_REDIRECTOR_ADDR="127.0.0.1:$redirector_port"
export OCG_E2E_REDIRECTOR_BINARY="$redirector_binary"
export OCG_E2E_SMTP_ADDR="127.0.0.1:$smtp_port"
export OCG_E2E_SMTP_TLS_CERT="$smtp_tls_cert"
export OCG_E2E_SMTP_TLS_KEY="$smtp_tls_key"

# Read by the server, on top of its configuration file: it delivers to the SMTP capture server,
# under the name in its certificate, and trusts the authority of this run.
export OCG_EMAIL__SMTP__CA_CERT="$smtp_ca_cert"
export OCG_EMAIL__SMTP__HOST="localhost"
export OCG_EMAIL__SMTP__PORT="$smtp_port"

OCG_E2E_BASE_PORT="$base_port" \
    OCG_E2E_EXTRA_SEED="database/tests/data/e2e-boundaries.sql" \
    OCG_E2E_PARALLEL_WORKERS=1 \
    OCG_E2E_PLAYWRIGHT_CONFIG="tests/e2e/playwright.boundaries.config.js" \
    OCG_E2E_POST_RUN_REPORTS=0 \
    OCG_E2E_POST_STOP_SCRIPT="tests/e2e/boundaries/activity-probe.js" \
    OCG_E2E_REUSE_TEMPLATE="${OCG_E2E_REUSE_TEMPLATE:-1}" \
    OCG_E2E_RUN_NAME=boundaries \
    OCG_E2E_SERVER_CONFIG="tests/e2e/config/server-boundaries.yml" \
    OCG_E2E_SERVICE_PORTS="$redirector_port $smtp_port" \
    OCG_E2E_SERVICES_SCRIPT="tests/e2e/boundaries/services.sh" \
    exec "$scripts_dir/parallel.sh" "$@"

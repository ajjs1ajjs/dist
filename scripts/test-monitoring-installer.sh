#!/usr/bin/env bash
# Checks the health-check address and admin password logic of the PyMon installer.
set -euo pipefail

installer="$(cd "$(dirname "$0")/.." && pwd)/apps/monitoring/install.sh"
for name in server_setting service_url generate_admin_password; do
    body="$(sed -n "/^${name}() {/,/^}/p" "$installer")"
    [ -n "$body" ] || { echo "missing function: $name" >&2; exit 1; }
    eval "$body"
done

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

expect_url() {
    local description="$1" expected="$2" got
    printf '%s\n' "$3" > "$work/config.yml"
    got="$(service_url "$work/config.yml")"
    [ "$got" = "$expected" ] || { echo "$description: want $expected, got $got" >&2; exit 1; }
}

expect_url "defaults" "http://localhost:10000" \
    $'server:\n  host: 0.0.0.0        # Bind address\n  port: 10000          # Dashboard / API port'
expect_url "custom port with a numeric comment" "http://localhost:8443" \
    $'server:\n  port: 8443 # was 10000'
expect_url "direct TLS" "https://localhost:10000" \
    $'server:\n  port: 10000\n  tls_cert: "/etc/pymon/tls/fullchain.pem"\n  tls_key: /etc/pymon/tls/privkey.pem'
expect_url "commented-out TLS" "http://localhost:10000" \
    $'server:\n  port: 10000\n  # tls_cert: /etc/pymon/tls/fullchain.pem\n  # tls_key: /etc/pymon/tls/privkey.pem'
expect_url "empty TLS values" "http://localhost:10000" \
    $'server:\n  port: 10000\n  tls_cert: ""\n  tls_key:   # optional'
expect_url "specific bind address" "http://10.0.0.5:9000" \
    $'server:\n  host: "10.0.0.5"\n  port: 9000'
expect_url "keys of other sections are ignored" "http://localhost:10000" \
    $'notifications:\n  email:\n    port: 25\nserver:\n  domain: localhost\nstorage:\n  port: 5432'
expect_url "CRLF line endings" "http://localhost:8080" \
    $'server:\r\n  port: 8080\r'

for _ in $(seq 1 300); do
    password="$(generate_admin_password)"
    if [ "${#password}" -lt 12 ] || ! [[ "$password" =~ [[:upper:]] ]] ||
        ! [[ "$password" =~ [[:lower:]] ]] || ! [[ "$password" =~ [[:digit:]] ]]; then
        echo "generated password does not meet the application policy" >&2
        exit 1
    fi
done

# The functions must actually be used, with no fixed address left behind.
grep -qF 'ADMIN_PW="$(generate_admin_password)"' "$installer" || { echo "password helper is not used" >&2; exit 1; }
grep -qF 'HEALTH_BASE="$(service_url "$CONFIG_FILE")"' "$installer" || { echo "health check ignores the config" >&2; exit 1; }
if grep -qF 'localhost:10000' "$installer"; then
    echo "installer still hardcodes localhost:10000" >&2
    exit 1
fi

echo "PyMon installer checks passed."

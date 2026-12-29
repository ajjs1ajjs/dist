#!/bin/bash
# PyMon NOC (Go) - one-line installer/updater (Ubuntu)
# The SAME command installs on first run and safely UPDATES on subsequent runs:
#   - keeps config (/etc/pymon/config.yml), database, users and admin password
#   - replaces only the binary and restarts the service
# Usage: curl -fsSL https://raw.githubusercontent.com/ajjs1ajjs/dist/main/apps/monitoring/install.sh | sudo bash

set -eo pipefail

INSTALL_DIR="/opt/pymon"
CONFIG_DIR="/etc/pymon"
DATA_DIR="/var/lib/pymon"
LOG_DIR="/var/log/pymon"
SERVICE_NAME="pymon"
PYMON_VER="${PYMON_VERSION:-latest}"
VERIFY_ONLY="${DIST_VERIFY_ONLY:-${PYMON_VERIFY_ONLY:-0}}"
# Релізи живуть у публічному dist (кодовий репозиторій приватний), тег monitoring-v<version>.
DIST_REPO="ajjs1ajjs/dist"
TAG_PREFIX="monitoring-v"

get_latest_release_tag() {
    local page=1 count body tags candidate latest='' manifest_ver=''
    local -a curl_auth=()
    if [ -n "${GITHUB_TOKEN:-}" ]; then
        curl_auth=(-H "Authorization: Bearer ${GITHUB_TOKEN}")
    fi
    while [ "$page" -le 50 ]; do
        if ! body="$(curl -fsSL "${curl_auth[@]}" "https://api.github.com/repos/${DIST_REPO}/releases?per_page=100&page=${page}" 2>/dev/null)"; then
            manifest_ver="$(curl -fsSL "https://ajjs1ajjs.github.io/dist/releases.json" 2>/dev/null | tr -d '\r\n' | grep -oE "\"${TAG_PREFIX}\"[[:space:]]*:[[:space:]]*\\{[^}]*\"version\"[[:space:]]*:[[:space:]]*\"v?[0-9]+\\.[0-9]+\\.[0-9]+\"" | head -n1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' || true)"
            if [ -n "$manifest_ver" ]; then
                printf '%s\n' "${TAG_PREFIX}${manifest_ver}"
                return 0
            fi
            return 1
        fi
        count="$(printf '%s' "$body" | grep -o '"tag_name"' | wc -l)"
        tags="$(printf '%s' "$body" | grep -o '"tag_name": *"[^"]*"' | sed 's/.*"tag_name": *"\([^"]*\)".*/\1/' | grep -E "^${TAG_PREFIX}[0-9]+\\.[0-9]+\\.[0-9]+$" || true)"
        candidate="$(printf '%s\n' "$tags" | sort -V | tail -n1)"
        if [ -n "$candidate" ]; then latest="$(printf '%s\n%s\n' "$latest" "$candidate" | sort -V | tail -n1)"; fi
        [ "$count" -lt 100 ] && { printf '%s\n' "$latest"; return 0; }
        page=$((page + 1))
    done
    echo "ERROR: release listing exceeded 50 pages; refusing incomplete selection." >&2
    return 1
}

# --- Database backend -------------------------------------------------------
# New installations default to PostgreSQL (auto-provisioned locally with a
# generated password). Existing installations keep whatever their config.yml
# already uses. Set PYMON_DB_BACKEND=sqlite to opt out.
DB_BACKEND="${PYMON_DB_BACKEND:-}"
DB_DSN="${PYMON_DATABASE_URL:-${DATABASE_URL:-}}"
PG_DB_NAME="${PYMON_PG_DATABASE:-pymon}"
PG_DB_USER="${PYMON_PG_USER:-pymon}"
PG_DB_NAME="$(printf '%s' "$PG_DB_NAME" | tr -cd 'A-Za-z0-9_')"
PG_DB_USER="$(printf '%s' "$PG_DB_USER" | tr -cd 'A-Za-z0-9_')"
if [ -z "$PG_DB_NAME" ] || [ -z "$PG_DB_USER" ]; then
    echo "ERROR: PYMON_PG_DATABASE and PYMON_PG_USER must contain alphanumeric or underscore characters."
    exit 1
fi
PG_DB_HOST="${PYMON_PG_HOST:-127.0.0.1}"
PG_DB_PORT="${PYMON_PG_PORT:-5432}"
if ! grep -qE '^[0-9]+$' <<< "$PG_DB_PORT" || [ "$PG_DB_PORT" -lt 1 ] || [ "$PG_DB_PORT" -gt 65535 ]; then
    echo "ERROR: Invalid PYMON_PG_PORT '$PG_DB_PORT'."
    exit 1
fi
PG_PASSWORD="${PYMON_PG_PASSWORD:-}"
PG_PASSWORD_FILE="$CONFIG_DIR/postgres_password.txt"

if [ "$PYMON_VER" != "latest" ] && ! grep -qE '^([0-9]|v[0-9]|monitoring-v[0-9])' <<< "$PYMON_VER"; then
    echo "ERROR: Invalid PYMON_VERSION '$PYMON_VER'. Must be 'latest' or a version like 3.3.0 / v3.3.0"
    exit 1
fi

CONFIG_FILE="$CONFIG_DIR/config.yml"

if [ "$VERIFY_ONLY" != "1" ] && [ "$(id -u)" -ne 0 ]; then
    echo "Please run as root (sudo ./install.sh)"
    exit 1
fi

# --- Dependency preflight ---------------------------------------------------
if ! command -v curl >/dev/null 2>&1; then
    echo "ERROR: 'curl' is required but not installed."
    echo "Install it first: sudo apt-get update && sudo apt-get install -y curl"
    exit 1
fi

# --- OS version check -------------------------------------------------------
if [ -f /etc/os-release ]; then
    . /etc/os-release
    if [ "$ID" != "ubuntu" ]; then
        echo "ERROR: This installer supports Ubuntu only. Detected: $ID"
        exit 1
    fi
    ver="${VERSION_ID%%.*}"
    supported="24 25 26"
    is_supported=0
    for s in $supported; do
        if [ "$ver" = "$s" ]; then
            is_supported=1
            break
        fi
    done
    if [ "$is_supported" -eq 0 ]; then
        echo "ERROR: Unsupported Ubuntu version: $VERSION_ID. Supported: Ubuntu 24, 25, 26 (latest and preview)."
        exit 1
    fi
    echo "[OK] Detected Ubuntu $VERSION_ID ($PRETTY_NAME) — supported."
fi

# --- Service helpers ---------------------------------------------------------
# Value of a key inside the top-level `server:` block of the config, without
# quotes or a trailing comment.
server_setting() {
    awk -v key="$1" '
        /^[^[:space:]#]/ { in_server = ($0 ~ /^server:[[:space:]]*(#.*)?$/); next }
        in_server {
            line = $0
            sub(/^[[:space:]]+/, "", line)
            if (index(line, key ":") == 1) {
                value = substr(line, length(key) + 2)
                sub(/[[:space:]]#.*$/, "", value)
                gsub(/^[[:space:]]+|[[:space:]]+$/, "", value)
                gsub(/^["\047]|["\047]$/, "", value)
                print value
                exit
            }
        }
    ' "$2" 2>/dev/null || true
}

# Address the installed service answers on. Port, TLS and bind address are all
# operator settings: probing a fixed URL would roll back a healthy update.
service_url() {
    local port host scheme=http
    port="$(server_setting port "$1")"
    host="$(server_setting host "$1")"
    case "$port" in ''|*[!0-9]*) port=10000 ;; esac
    case "$host" in ''|0.0.0.0|::|'[::]') host=localhost ;; esac
    if [ -n "$(server_setting tls_cert "$1")" ] && [ -n "$(server_setting tls_key "$1")" ]; then
        scheme=https
    fi
    printf '%s://%s:%s\n' "$scheme" "$host" "$port"
}

# The generated password goes back in through PYMON_ADMIN_PASSWORD, so it must
# satisfy the application's own policy (12+ chars, upper, lower, digit).
generate_admin_password() {
    local cand
    for _ in $(seq 1 50); do
        cand="$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')"
        cand="${cand:0:18}"
        if [ "${#cand}" -ge 16 ] && [[ "$cand" =~ [[:upper:]] ]] &&
            [[ "$cand" =~ [[:lower:]] ]] && [[ "$cand" =~ [[:digit:]] ]]; then
            printf '%s\n' "$cand"
            return 0
        fi
    done
    return 1
}

# --- Database helpers --------------------------------------------------------
existing_backend() {
    [ -f "$CONFIG_FILE" ] || return 0
    sed -n 's/^[[:space:]]*backend:[[:space:]]*//p' "$CONFIG_FILE" | head -n1 | tr -d '\r"' | awk '{print $1}'
}

existing_dsn() {
    [ -f "$CONFIG_FILE" ] || return 0
    sed -n 's/^[[:space:]]*dsn:[[:space:]]*//p' "$CONFIG_FILE" | head -n1 | sed 's/^["'\'']//; s/["'\'']$//'
}

provision_postgres() {
    if [ -n "$DB_DSN" ]; then
        echo "[i] PostgreSQL: зовнішній DSN із PYMON_DATABASE_URL/DATABASE_URL."
        return 0
    fi
    case "$PG_DB_HOST" in
        127.0.0.1|localhost|::1) ;;
        *)
            echo "ERROR: локальний PostgreSQL можна налаштувати лише для 127.0.0.1."
            echo "Для зовнішнього сервера задайте PYMON_DATABASE_URL='postgres://user:pass@host:5432/db?sslmode=require'."
            exit 1
            ;;
    esac

    need_install=0
    if ! command -v psql >/dev/null 2>&1 || ! command -v pg_isready >/dev/null 2>&1; then
        need_install=1
    elif ! pg_isready -h "$PG_DB_HOST" -p "$PG_DB_PORT" >/dev/null 2>&1; then
        need_install=1
    fi
    if [ "$need_install" = "1" ]; then
        echo "[i] Встановлюю PostgreSQL (пакет Ubuntu)..."
        apt-get update -qq
        DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql postgresql-client
    fi
    systemctl enable postgresql >/dev/null 2>&1 || true
    systemctl start postgresql >/dev/null 2>&1 || true

    ready=0
    for _ in $(seq 1 30); do
        if pg_isready -h "$PG_DB_HOST" -p "$PG_DB_PORT" >/dev/null 2>&1; then ready=1; break; fi
        sleep 1
    done
    if [ "$ready" != "1" ]; then
        echo "ERROR: PostgreSQL не відповідає на ${PG_DB_HOST}:${PG_DB_PORT}."
        echo "Перевірте: systemctl status postgresql; journalctl -u postgresql -n 50"
        exit 1
    fi

    if [ -z "$PG_PASSWORD" ]; then
        PG_PASSWORD="$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 24)"
    fi
    if [ -z "$PG_PASSWORD" ]; then
        echo "ERROR: не вдалося згенерувати пароль PostgreSQL."
        exit 1
    fi
    case "$PG_PASSWORD" in
        *$'\n'*|*$'\r'*)
            echo "ERROR: PYMON_PG_PASSWORD не може містити перенесення рядка."
            exit 1
            ;;
    esac

    local pg_password_sql pg_password_uri
    pg_password_sql="${PG_PASSWORD//\'/\'\'}"
    if command -v python3 >/dev/null 2>&1; then
        pg_password_uri="$(PG_PW_RAW="$PG_PASSWORD" python3 -c 'import os, urllib.parse; print(urllib.parse.quote(os.environ["PG_PW_RAW"], safe=""))')"
    else
        pg_password_uri="$(PG_PW_RAW="$PG_PASSWORD" LC_ALL=C awk 'BEGIN{for(n=0;n<256;n++)ord[sprintf("%c",n)]=n; s=ENVIRON["PG_PW_RAW"]; for(i=1;i<=length(s);i++){c=substr(s,i,1);if(c~/[A-Za-z0-9_.~-]/){printf "%s",c}else{printf "%%%02X",ord[c]}}}')"
    fi

    role_exists="$(sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='${PG_DB_USER}'" 2>/dev/null || true)"
    if [ "$role_exists" = "1" ]; then
        printf "SET standard_conforming_strings = on;\nALTER ROLE \"%s\" WITH LOGIN PASSWORD '%s';\n" "$PG_DB_USER" "$pg_password_sql" \
            | sudo -u postgres psql -v ON_ERROR_STOP=1 -q -f - >/dev/null
    else
        printf "SET standard_conforming_strings = on;\nCREATE ROLE \"%s\" LOGIN PASSWORD '%s';\n" "$PG_DB_USER" "$pg_password_sql" \
            | sudo -u postgres psql -v ON_ERROR_STOP=1 -q -f - >/dev/null
    fi

    db_exists="$(sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='${PG_DB_NAME}'" 2>/dev/null || true)"
    if [ "$db_exists" != "1" ]; then
        sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${PG_DB_NAME}\" OWNER \"${PG_DB_USER}\"" >/dev/null
    fi

    DB_DSN="postgres://${PG_DB_USER}:${pg_password_uri}@${PG_DB_HOST}:${PG_DB_PORT}/${PG_DB_NAME}?sslmode=disable"
    mkdir -p "$CONFIG_DIR"
    printf '%s\n' "$PG_PASSWORD" > "$PG_PASSWORD_FILE"
    chmod 600 "$PG_PASSWORD_FILE"
    echo "[OK] PostgreSQL готовий: ${PG_DB_USER}@${PG_DB_HOST}:${PG_DB_PORT}/${PG_DB_NAME}"
    echo "     Пароль збережено: $PG_PASSWORD_FILE (0600)"
}

apply_storage_config() {
    chmod 600 "$CONFIG_FILE"
    case "$DB_DSN" in
        *$'\n'*|*$'\r'*)
            echo "ERROR: DB_DSN не може містити перенесення рядка."
            exit 1
            ;;
    esac
    local dsn_yaml tmp_cfg
    dsn_yaml="'${DB_DSN//\'/\'\'}'"
    tmp_cfg="$(mktemp "${CONFIG_FILE}.XXXXXX")"
    chmod 600 "$tmp_cfg"
    PYMON_CFG_BACKEND="$EFFECTIVE_BACKEND" \
    PYMON_CFG_DSN="$dsn_yaml" \
    PYMON_CFG_DATA_DIR="$DATA_DIR" \
    awk \
    -v has_backend="$(grep -q '^[[:space:]]*backend:' "$CONFIG_FILE" && echo 1 || echo 0)" \
    -v has_dsn="$(grep -q '^[[:space:]]*dsn:' "$CONFIG_FILE" && echo 1 || echo 0)" \
    -v has_data_dir="$(grep -q '^[[:space:]]*data_dir:' "$CONFIG_FILE" && echo 1 || echo 0)" \
    -v has_rollup="$(grep -q '^[[:space:]]*rollup_retention_days:' "$CONFIG_FILE" && echo 1 || echo 0)" \
    '
        function indent_of(line,   m) { match(line, /^[[:space:]]*/); return substr(line, 1, RLENGTH) }
        {
            if ($0 ~ /^[[:space:]]*backend:/) {
                ind = indent_of($0)
                print ind "backend: " ENVIRON["PYMON_CFG_BACKEND"]
                seen_backend = 1
                if (ENVIRON["PYMON_CFG_BACKEND"] == "postgres" && !inserted_dsn && !has_dsn) {
                    print ind "dsn: " ENVIRON["PYMON_CFG_DSN"]
                    inserted_dsn = 1
                }
                next
            }
            if ($0 ~ /^[[:space:]]*dsn:/) {
                if (ENVIRON["PYMON_CFG_BACKEND"] == "postgres") {
                    print indent_of($0) "dsn: " ENVIRON["PYMON_CFG_DSN"]
                } else {
                    print $0
                }
                seen_dsn = 1
                next
            }
            if ($0 ~ /^[[:space:]]*data_dir:/) {
                print indent_of($0) "data_dir: " ENVIRON["PYMON_CFG_DATA_DIR"]
                seen_data_dir = 1
                next
            }
            if ($0 ~ /^[[:space:]]*rollup_retention_days:/) {
                seen_rollup = 1
            }
            print $0
            if ($0 ~ /^storage:[[:space:]]*$/ && !has_backend) {
                print "  backend: " ENVIRON["PYMON_CFG_BACKEND"]
                if (ENVIRON["PYMON_CFG_BACKEND"] == "postgres" && !has_dsn) {
                    print "  dsn: " ENVIRON["PYMON_CFG_DSN"]
                    seen_dsn = 1
                }
                if (!has_data_dir) {
                    print "  data_dir: " ENVIRON["PYMON_CFG_DATA_DIR"]
                    seen_data_dir = 1
                }
                seen_backend = 1
            }
            if ($0 ~ /^[[:space:]]*retention_hours:/ && !has_rollup) {
                print indent_of($0) "rollup_retention_days: 90"
                seen_rollup = 1
            }
        }
    ' "$CONFIG_FILE" > "$tmp_cfg"
    mv -f "$tmp_cfg" "$CONFIG_FILE"
    chmod 600 "$CONFIG_FILE"
}

# --- Detect existing installation -------------------------------------------
# --- Architecture detection -------------------------------------------------
case "$(uname -m)" in
    x86_64|amd64)  ARCH="amd64" ;;
    aarch64|arm64) ARCH="arm64" ;;
    *)
        echo "ERROR: unsupported architecture: $(uname -m)"
        echo "Supported: x86_64/amd64, aarch64/arm64"
        exit 1
        ;;
esac
BINARY_NAME="pymon-linux-${ARCH}"

# Резолвимо тег: для 'latest' — найновіший monitoring-v* у dist (репозиторій спільний,
# тож /releases/latest не годиться); інакше нормалізуємо версію до тега dist.
if [ "$PYMON_VER" = "latest" ]; then
    TAG="$(get_latest_release_tag)"
    [ -n "$TAG" ] || { echo "ERROR: no ${TAG_PREFIX}* release found in ${DIST_REPO}"; exit 1; }
else
    case "$PYMON_VER" in
        ${TAG_PREFIX}*) TAG="$PYMON_VER" ;;
        v*)             TAG="${TAG_PREFIX}${PYMON_VER#v}" ;;
        *)              TAG="${TAG_PREFIX}${PYMON_VER}" ;;
    esac
fi
grep -Eq "^${TAG_PREFIX}[0-9]+\\.[0-9]+\\.[0-9]+$" <<< "$TAG" || { echo "ERROR: invalid stable release tag '$TAG'"; exit 1; }

BASE_URL="https://github.com/${DIST_REPO}/releases/download/${TAG}"
DOWNLOAD_URL="${BASE_URL}/${BINARY_NAME}"
CHECKSUM_URL="${BASE_URL}/checksums.txt"

if ! grep -qE '^https://github\.com/[^/]+/[^/]+/releases/download/' <<< "$DOWNLOAD_URL"; then
    echo "ERROR: Invalid download URL generated"
    echo "TAG='$TAG' BINARY_NAME='$BINARY_NAME' DOWNLOAD_URL='$DOWNLOAD_URL'"
    exit 1
fi


echo "[1/4] Downloading PyMon ${TAG} (${BINARY_NAME})..."
TMP_BIN="$(mktemp)"
curl -fsSL "$DOWNLOAD_URL" -o "$TMP_BIN" || { echo "ERROR: download failed. Is release ${TAG} published?"; rm -f "$TMP_BIN"; exit 1; }

# --- Verify SHA-256 checksum (fail-closed) ----------------------------------
# Glued/CRLF-tolerant parsing like uptime/mygit: look for "64hex  [*]name" as
# a substring, not anchored to end-of-line. An old release glued both entries
# on one line and the end-anchored grep silently skipped verification (amd64)
# or compared the wrong hash (arm64).
echo "Verifying checksum..."
if [ "${PYMON_SKIP_CHECKSUM:-0}" = "1" ]; then
    echo "WARNING: checksum verification explicitly skipped (PYMON_SKIP_CHECKSUM=1). Installing unverified binary."
else
    TMP_SUM="$(mktemp)"
    DOWNLOADED_SUM=0
    if curl -fsSL "$CHECKSUM_URL" -o "$TMP_SUM" 2>/dev/null; then DOWNLOADED_SUM=1; fi
    if [ "$DOWNLOADED_SUM" != "1" ] || [ ! -s "$TMP_SUM" ]; then
        echo "ERROR: could not download checksums.txt from ${CHECKSUM_URL}."
        echo "Refusing to install an unverified binary. Re-run once GitHub is reachable,"
        echo "or set PYMON_SKIP_CHECKSUM=1 to explicitly bypass verification."
        rm -f "$TMP_BIN" "$TMP_SUM"
        exit 1
    fi
    EXPECTED="$(tr -d '\r' < "$TMP_SUM" | grep -oE "[0-9a-fA-F]{64}[[:space:]]+\\*?${BINARY_NAME}" | awk '{print $1}' | head -n1)"
    if [ -z "$EXPECTED" ]; then
        echo "ERROR: checksums.txt has no entry for ${BINARY_NAME}; refusing to install an unverified binary."
        echo "Re-run once GitHub is reachable, or set PYMON_SKIP_CHECKSUM=1 to explicitly bypass verification."
        rm -f "$TMP_BIN" "$TMP_SUM"
        exit 1
    fi
    if command -v sha256sum >/dev/null 2>&1; then
        ACTUAL="$(sha256sum "$TMP_BIN" | awk '{print $1}')"
    elif command -v shasum >/dev/null 2>&1; then
        ACTUAL="$(shasum -a 256 "$TMP_BIN" | awk '{print $1}')"
    else
        echo "ERROR: neither sha256sum nor shasum is installed; cannot verify checksum."
        echo "Install one of them and re-run, or set PYMON_SKIP_CHECKSUM=1 to bypass."
        rm -f "$TMP_BIN" "$TMP_SUM"
        exit 1
    fi
    if [ "$EXPECTED" != "$ACTUAL" ]; then
        echo "ERROR: checksum mismatch for ${BINARY_NAME}."
        echo "  expected: ${EXPECTED}"
        echo "  actual:   ${ACTUAL}"
        rm -f "$TMP_BIN" "$TMP_SUM"
        exit 1
    fi
    echo "Checksum OK."
    rm -f "$TMP_SUM"
fi

# Optional fail-closed Sigstore verification during the signed-release transition.
# A trusted cosign binary must already be installed on the host.
if [ "${DIST_REQUIRE_SIGNATURE:-0}" = "1" ]; then
    command -v cosign >/dev/null 2>&1 || { echo "ERROR: cosign is required for signature verification." >&2; rm -f "$TMP_BIN"; exit 1; }
    TMP_SIGNATURE="$(mktemp)"
    if command -v curl >/dev/null 2>&1; then
        curl -fsSL "${DOWNLOAD_URL}.sigstore.json" -o "$TMP_SIGNATURE" || { echo "ERROR: signature bundle unavailable." >&2; rm -f "$TMP_BIN" "$TMP_SIGNATURE"; exit 1; }
    elif command -v wget >/dev/null 2>&1; then
        wget -q "${DOWNLOAD_URL}.sigstore.json" -O "$TMP_SIGNATURE" || { echo "ERROR: signature bundle unavailable." >&2; rm -f "$TMP_BIN" "$TMP_SIGNATURE"; exit 1; }
    else
        echo "ERROR: curl or wget is required to download the signature." >&2; rm -f "$TMP_BIN" "$TMP_SIGNATURE"; exit 1
    fi
    if ! cosign verify-blob --bundle "$TMP_SIGNATURE" \
        --certificate-identity-regexp '^https://github\.com/ajjs1ajjs/Monitoring/\.github/workflows/(release|release-sigstore)\.yml@refs/heads/main$' \
        --certificate-oidc-issuer https://token.actions.githubusercontent.com "$TMP_BIN"; then
        echo "ERROR: Sigstore signature verification failed." >&2; rm -f "$TMP_BIN" "$TMP_SIGNATURE"; exit 1
    fi
    rm -f "$TMP_SIGNATURE"
    echo "Sigstore signature verified."
fi

if [ "$VERIFY_ONLY" = "1" ]; then
    rm -f "$TMP_BIN"
    echo "PyMon $TAG ($ARCH) verification passed."
    exit 0
fi

chmod +x "$TMP_BIN"
"$TMP_BIN" --version >/dev/null 2>&1 || { echo "ERROR: downloaded file is not a valid PyMon binary"; rm -f "$TMP_BIN"; exit 1; }
NEW_VERSION="$("$TMP_BIN" --version 2>/dev/null || echo "?")"

IS_UPDATE=0
if [ -f "/etc/systemd/system/$SERVICE_NAME.service" ] || [ -x "$INSTALL_DIR/pymon" ] || [ -f "$DATA_DIR/pymon.db" ]; then
    IS_UPDATE=1
fi


if [ "$IS_UPDATE" = "1" ]; then
    MODE="Оновлення (update)"
else
    MODE="Встановлення (install)"
fi

# An existing binary/unit without its config is a broken install. Guessing the
# backend here could silently create a fresh SQLite DB next to a PostgreSQL
# service and hide all existing data.
if [ "$IS_UPDATE" = "1" ] && [ ! -f "$CONFIG_FILE" ]; then
    echo "ERROR: знайдено існуючу інсталяцію, але $CONFIG_FILE відсутній."
    echo "Відновіть конфіг (або базу) перед оновленням; автоматично створювати новий небезпечно."
    echo "Якщо це справді нове встановлення — видаліть /opt/pymon/pymon і повторіть."
    exit 1
fi

# --- Choose the database backend --------------------------------------------
EFFECTIVE_BACKEND="$DB_BACKEND"
if [ -z "$EFFECTIVE_BACKEND" ]; then
    if [ "$IS_UPDATE" = "1" ]; then
        EFFECTIVE_BACKEND="$(existing_backend)"
    else
        EFFECTIVE_BACKEND="postgres"
    fi
fi
EFFECTIVE_BACKEND="$(printf '%s' "$EFFECTIVE_BACKEND" | tr 'A-Z' 'a-z')"
case "$EFFECTIVE_BACKEND" in
    postgres|postgresql|pg) EFFECTIVE_BACKEND="postgres" ;;
    *)                      EFFECTIVE_BACKEND="sqlite" ;;
esac
if [ -n "$DB_DSN" ]; then EFFECTIVE_BACKEND="postgres"; fi
if [ "$EFFECTIVE_BACKEND" = "postgres" ] && [ -z "$DB_DSN" ]; then
    DB_DSN="$(existing_dsn)"
fi
if [ "$IS_UPDATE" = "1" ] && [ "$EFFECTIVE_BACKEND" = "postgres" ] && [ "$(existing_backend)" != "postgres" ]; then
    echo "ERROR: перемикання наявної SQLite-інсталяції на PostgreSQL не робиться автоматично."
    echo "Спершу перенесіть дані:"
    echo "  sudo DB_PATH=$DATA_DIR/pymon.db $INSTALL_DIR/pymon db-migrate --source $DATA_DIR/pymon.db --target 'postgres://...'"
    echo "Потім задайте storage.backend: postgres і storage.dsn у $CONFIG_FILE та запустіть інсталятор ще раз."
    exit 1
fi
if [ "$EFFECTIVE_BACKEND" = "postgres" ] && [ -z "$DB_DSN" ]; then
    provision_postgres
fi
# 3.5.0 shipped config.example with data_dir: ""; on an existing PostgreSQL
# install that silently moved the JWT secret to the service user's XDG dir.
# Fill it in on update too (only when the value is empty).
if [ "$IS_UPDATE" = "1" ] && grep -q '^[[:space:]]*data_dir:[[:space:]]*""' "$CONFIG_FILE" 2>/dev/null; then
    sed -i "s|^\([[:space:]]*\)data_dir:.*|\1data_dir: ${DATA_DIR}|" "$CONFIG_FILE"
    chmod 600 "$CONFIG_FILE"
fi
if [ "$EFFECTIVE_BACKEND" = "postgres" ]; then
    echo "[i] База даних: PostgreSQL (${PG_DB_HOST}:${PG_DB_PORT}/${PG_DB_NAME})"
else
    echo "[i] База даних: SQLite ($DATA_DIR/pymon.db)"
fi
echo "=============================================="
echo "   PyMon NOC - $MODE"
echo "=============================================="
echo ""

OLD_VERSION=""

# --- Install binary ---------------------------------------------------------
echo "[2/4] Installing binary to ${INSTALL_DIR}/pymon..."
mkdir -p "$INSTALL_DIR" "$CONFIG_DIR" "$DATA_DIR" "$LOG_DIR"

# Broken previous install may have left a directory at the binary path.
if [ -d "$INSTALL_DIR/pymon" ]; then
    echo "Removing stale directory at $INSTALL_DIR/pymon..."
    rm -rf "$INSTALL_DIR/pymon"
fi

# On update, keep a rollback copy of the previous binary — but only when it is
# a DIFFERENT version from the one being installed. Copying a same-version
# binary (retry after a failed update) would overwrite the last known-good
# .old with the very version that does not start.
if [ "$IS_UPDATE" = "1" ] && [ -f "$INSTALL_DIR/pymon" ] && ! cmp -s "$INSTALL_DIR/pymon" "$TMP_BIN"; then
    install -m 0755 "$INSTALL_DIR/pymon" "$INSTALL_DIR/pymon.old"
fi

install -m 0755 "$TMP_BIN" "$INSTALL_DIR/.pymon.new"
mv -f "$INSTALL_DIR/.pymon.new" "$INSTALL_DIR/pymon"
rm -f "$TMP_BIN"

if ! "$INSTALL_DIR/pymon" --version >/dev/null 2>&1; then
    echo "ERROR: installed binary at $INSTALL_DIR/pymon is not runnable."
    echo "Restoring previous version if available..."
    [ -f "$INSTALL_DIR/pymon.old" ] && install -m 0755 "$INSTALL_DIR/pymon.old" "$INSTALL_DIR/pymon" || true
    exit 1
fi

# --- Config (kept on update, only created on first install) ----------------
CONFIG_CREATED=0
if [ ! -f "$CONFIG_FILE" ]; then
    echo "Creating default config at $CONFIG_FILE ..."
        curl -fsSL "https://raw.githubusercontent.com/${DIST_REPO}/main/apps/monitoring/config.example.yml" -o "$CONFIG_FILE" \
            || cp "$(dirname "$0")/config.example.yml" "$CONFIG_FILE" 2>/dev/null || true
    CONFIG_CREATED=1
fi
if [ ! -f "$CONFIG_FILE" ]; then
    echo "ERROR: не вдалося створити $CONFIG_FILE (немає ні мережі, ні config.example.yml поруч)."
    exit 1
fi
if [ "$CONFIG_CREATED" = "1" ] || [ "$IS_UPDATE" != "1" ]; then
    apply_storage_config
fi
chmod 600 "$CONFIG_FILE"

# --- System user and service ------------------------------------------------
echo "[3/4] Configuring system user and service..."
if ! id pymon >/dev/null 2>&1; then
    useradd -r -s /bin/false -d "$INSTALL_DIR" pymon
fi
chown -R root:root "$INSTALL_DIR"
chmod 0755 "$INSTALL_DIR"
install -d -o pymon -g pymon -m 0750 "$INSTALL_DIR/.config"
chown -R pymon:pymon "$INSTALL_DIR/.config" "$CONFIG_DIR" "$DATA_DIR" "$LOG_DIR"

DB_UNIT_ENV="Environment=DB_PATH=$DATA_DIR/pymon.db"
DB_UNIT_AFTER=""
if [ "$EFFECTIVE_BACKEND" = "postgres" ]; then
    DB_UNIT_ENV=""
    if systemctl cat postgresql.service >/dev/null 2>&1; then
        DB_UNIT_AFTER=" postgresql.service"
    fi
fi

cat > /etc/systemd/system/$SERVICE_NAME.service <<EOF
[Unit]
Description=PyMon NOC Monitoring
After=network.target${DB_UNIT_AFTER}

[Service]
User=pymon
Group=pymon
ExecStart=$INSTALL_DIR/pymon server --config $CONFIG_FILE
Restart=always
RestartSec=5
Environment=CONFIG_PATH=$CONFIG_FILE
Environment=DATA_DIR=$DATA_DIR
Environment=LOG_DIR=$LOG_DIR
$DB_UNIT_ENV

# Hardening
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
RestrictRealtime=true
LockPersonality=true
MemoryDenyWriteExecute=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
ReadWritePaths=$DATA_DIR $LOG_DIR -$INSTALL_DIR/.config

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable $SERVICE_NAME

# --- License preflight --------------------------------------------------------
# The server verifies the license on every start and exits without one (fail
# closed), so on an unlicensed host the update would end with a crash-looping
# unit and the operator hunting for commands. Offer the key right
# here — `curl | sudo bash` keeps the script itself on stdin, so every prompt
# reads from /dev/tty. Skipping never leaves a dead service: an update is rolled
# back to the previous binary (which keeps running), a fresh install stays
# stopped with exact steps. Unattended runs: PYMON_LICENSE_KEY=<key>.
LICENSE_FILE="$INSTALL_DIR/.config/pymon/license.json"
lic_cli() { sudo -u pymon env HOME="$INSTALL_DIR" "$INSTALL_DIR/pymon" "$@"; }
lic_valid() {
    [ -s "$LICENSE_FILE" ] || return 1
    local exp epoch now
    exp="$(sed -n 's/.*"expires_at"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$LICENSE_FILE" | head -n 1)"
    [ -n "$exp" ] || return 0                    # unparsable -> let the service decide
    epoch="$(date -u -d "$exp" +%s 2>/dev/null)" || return 0
    now="$(date -u +%s)"
    [ "$epoch" -gt "$now" ]
}
license_activate_key() { [ -n "$1" ] && lic_cli license activate "$1"; }

# The binary's own hints say `pymon license ...` — make that work: symlink onto
# PATH and point root's config dir at the service user's (root runs with
# HOME=/root; without the link `sudo pymon license activate` would write a
# license the service never reads).
mkdir -p /usr/local/bin
ln -sf "$INSTALL_DIR/pymon" /usr/local/bin/pymon
SVC_CFG_DIR="$INSTALL_DIR/.config/pymon"
mkdir -p "$SVC_CFG_DIR"
if [ ! -e /root/.config/pymon ] && [ ! -L /root/.config/pymon ]; then
    mkdir -p /root/.config
    ln -s "$SVC_CFG_DIR" /root/.config/pymon
elif [ -d /root/.config/pymon ] && [ ! -L /root/.config/pymon ] \
     && [ -s /root/.config/pymon/license.json ] && [ ! -s "$SVC_CFG_DIR/license.json" ]; then
    # A license was once activated as root: migrate it where the service looks.
    cp /root/.config/pymon/license.json "$SVC_CFG_DIR/license.json"
fi
chown -R pymon:pymon "$INSTALL_DIR/.config" 2>/dev/null || true

LICENSE_OK=0
if lic_valid; then
    LICENSE_OK=1
    echo "[i] Ліцензія: активна."
elif [ -n "$PYMON_LICENSE_KEY" ]; then
    echo "[i] Активація ліцензії з PYMON_LICENSE_KEY..."
    if license_activate_key "$PYMON_LICENSE_KEY"; then LICENSE_OK=1; fi
elif { true </dev/tty; } 2>/dev/null; then
    echo ""
    echo "======================================================="
    echo "  ЛІЦЕНЗІЯ PyMon не активована."
    echo "  Сервіс перевіряє ліцензію при кожному старті: без неї він"
    echo "  не запускається, а systemd зациклює перезапуски."
    echo "  Активуйте зараз — це займе кілька секунд."
    echo "======================================================="
    while [ "$LICENSE_OK" != "1" ]; do
        echo ""
        echo "  1) Ввести ліцензійний ключ (AK-…)"
        echo "  2) Пропустити"
        printf '  Ваш вибір [1/2]: '
        LIC_CHOICE=""
        read -r LIC_CHOICE </dev/tty || LIC_CHOICE=""
        case "$LIC_CHOICE" in
            1)
                printf '  Ліцензійний ключ: '
                LIC_KEY=""
                read -r LIC_KEY </dev/tty || LIC_KEY=""
                if license_activate_key "$LIC_KEY"; then
                    LICENSE_OK=1
                else
                    echo "  [x] Активувати не вдалося — перевірте ключ і мережу та спробуйте ще раз."
                fi
                ;;
            2|"")
                break
                ;;
            *)
                echo "  Введіть 1 або 2."
                ;;
        esac
    done
fi

if [ "$LICENSE_OK" != "1" ]; then
    echo ""
    echo "Ліцензію не активовано — нову версію не запускаю, щоб нічого не зламати."
    ROLLBACK_OK=0
    if [ "$IS_UPDATE" = "1" ] && [ -f "$INSTALL_DIR/pymon.old" ]; then ROLLBACK_OK=1; fi
    if [ "$ROLLBACK_OK" = "1" ]; then
        install -m 0755 "$INSTALL_DIR/pymon.old" "$INSTALL_DIR/.pymon.rollback"
        mv -f "$INSTALL_DIR/.pymon.rollback" "$INSTALL_DIR/pymon"
        systemctl restart $SERVICE_NAME >/dev/null 2>&1 || true
        echo "Оновлення скасовано: відновлено попередній бінарник без запуску від root."
        if systemctl is-active --quiet $SERVICE_NAME; then
            echo "Сервіс працює, як і до оновлення."
        else
            echo "УВАГА: сервіс не піднявся — перевірте: systemctl status $SERVICE_NAME"
        fi
    else
        systemctl disable $SERVICE_NAME >/dev/null 2>&1 || true
        # A crash-looping unit (auto-restart) is almost never "active" when
        # sampled; stop it so the loop does not keep hammering. A healthy
        # running service is left up.
        WAS_UP=1
        for _ in 1 2 3; do
            if ! systemctl is-active --quiet $SERVICE_NAME; then WAS_UP=0; break; fi
            sleep 1
        done
        if [ "$WAS_UP" != "1" ]; then systemctl stop $SERVICE_NAME >/dev/null 2>&1 || true; fi
        if [ "$WAS_UP" = "1" ]; then
            echo "Нову версію не запущено. Поточний сервіс продовжує працювати; автозапуск вимкнено (новий бінарник без ліцензії не стартує)."
        else
            echo "Сервіс встановлено, але НЕ запущено й автозапуск вимкнено (без ліцензії він не стартує)."
        fi
    fi
    echo ""
    echo "Активуйте ліцензію та повторіть встановлення:"
    echo "  sudo pymon license activate <key>         # придбаний ключ"
    echo "  sudo systemctl enable --now $SERVICE_NAME          # якщо автозапуск вимкнено"
    echo "Або просто запустіть інсталятор ще раз — він запитає ключ сам:"
    echo "  curl -sSL https://raw.githubusercontent.com/ajjs1ajjs/dist/main/apps/monitoring/install.sh | sudo bash"
    echo ""
    echo "Не звітую про успіх: сервіс не працює на новій версії."
    exit 1
fi

systemctl stop $SERVICE_NAME 2>/dev/null || true

if [ "$IS_UPDATE" = "1" ] && [ -f "$DATA_DIR/pymon.db" ]; then
    cp -pf "$DATA_DIR/pymon.db" "$DATA_DIR/pymon.db.pre-upgrade"
fi

# --- Admin password (fresh install only, unless PYMON_ADMIN_PASSWORD set) ---
ADMIN_SET=0
if [ "$IS_UPDATE" = "1" ] && [ -z "$PYMON_ADMIN_PASSWORD" ]; then
    : # update: keep existing credentials
else
    HAS_ADMIN="$(sudo -u pymon DB_PATH="$DATA_DIR/pymon.db" "$INSTALL_DIR/pymon" has-admin --config "$CONFIG_FILE" 2>/dev/null || echo no)"
    if [ "$HAS_ADMIN" != "yes" ] || [ -n "$PYMON_ADMIN_PASSWORD" ]; then
        if [ -n "$PYMON_ADMIN_PASSWORD" ]; then
            ADMIN_PW="$PYMON_ADMIN_PASSWORD"
        else
            ADMIN_PW="$(generate_admin_password)" || ADMIN_PW=""
            if [ -z "$ADMIN_PW" ]; then
                echo "ERROR: failed to generate random admin password (/dev/urandom unavailable)."
                echo "Set PYMON_ADMIN_PASSWORD explicitly and re-run the installer."
                rm -f "$TMP_BIN"
                exit 1
            fi
        fi
        sudo -u pymon PYMON_ADMIN_PASSWORD="$ADMIN_PW" DB_PATH="$DATA_DIR/pymon.db" \
            "$INSTALL_DIR/pymon" reset-admin --config "$CONFIG_FILE"
        echo "$ADMIN_PW" > "$DATA_DIR/admin_password.txt"
        chown pymon:pymon "$DATA_DIR/admin_password.txt"
        chmod 600 "$DATA_DIR/admin_password.txt"
        ADMIN_SET=1
    fi
fi

systemctl restart $SERVICE_NAME

# --- Health check -----------------------------------------------------------
HEALTH_BASE="$(service_url "$CONFIG_FILE")"
# The certificate is issued for the public name, not for this local probe.
HEALTH_CURL_ARGS=(-fsS --max-time 5 --noproxy '*')
case "$HEALTH_BASE" in https://*) HEALTH_CURL_ARGS+=(-k) ;; esac
echo -n "Waiting for the service to become healthy..."
for i in $(seq 1 15); do
    if curl "${HEALTH_CURL_ARGS[@]}" "$HEALTH_BASE/api/v1/health" >/dev/null 2>&1; then
        echo " OK"
        break
    fi
    if [ "$i" = "15" ]; then
        echo " FAILED"
        echo "Check the service log: journalctl -u $SERVICE_NAME"
        if grep -q 'ЛІЦЕНЗІЯ' < <(journalctl -u $SERVICE_NAME -n 30 --no-pager 2>/dev/null); then
            echo "--- ліцензія ---"
            echo "Схоже, сервіс не піднявся через ліцензію (див. [ЛІЦЕНЗІЯ] вище). Активуйте та повторіть:"
            echo "  sudo pymon license activate <key>"
            echo "  sudo systemctl restart $SERVICE_NAME"
        fi
        if [ "$IS_UPDATE" = "1" ] && [ -f "$INSTALL_DIR/pymon.old" ]; then
            echo "--- автоматичний відкат ---"
            systemctl stop $SERVICE_NAME >/dev/null 2>&1 || true
            install -m 0755 "$INSTALL_DIR/pymon.old" "$INSTALL_DIR/.pymon.rollback"
            mv -f "$INSTALL_DIR/.pymon.rollback" "$INSTALL_DIR/pymon"
            if [ -f "$DATA_DIR/pymon.db.pre-upgrade" ]; then
                cp -pf "$DATA_DIR/pymon.db.pre-upgrade" "$DATA_DIR/pymon.db"
                rm -f "$DATA_DIR/pymon.db-wal" "$DATA_DIR/pymon.db-shm"
                chown pymon:pymon "$DATA_DIR/pymon.db" 2>/dev/null || true
            fi
            systemctl restart $SERVICE_NAME >/dev/null 2>&1 || true
            if systemctl is-active --quiet $SERVICE_NAME; then
                echo "Попередню версію відновлено й сервіс знову працює."
            else
                echo "УВАГА: відкат виконано, але сервіс не піднявся — перевірте: systemctl status $SERVICE_NAME"
            fi
        fi
        exit 1
    else
        echo -n "."
        sleep 1
    fi
done

# --- Summary ----------------------------------------------------------------
echo "[4/4] Done."
echo ""
if [ "$IS_UPDATE" = "1" ]; then
    echo "PyMon NOC updated successfully."
    echo "  Version: ${OLD_VERSION:-?} -> ${NEW_VERSION}"
    echo "  Config, database and users were preserved."
    [ -f "$INSTALL_DIR/pymon.old" ] && echo "  Previous binary kept at: $INSTALL_DIR/pymon.old"
else
    echo "PyMon NOC installed successfully."
    echo "  Version: ${NEW_VERSION}"
    echo "  Config:   $CONFIG_FILE"
    if [ "$EFFECTIVE_BACKEND" = "postgres" ]; then
        echo "  Database: PostgreSQL ${PG_DB_USER}@${PG_DB_HOST}:${PG_DB_PORT}/${PG_DB_NAME}"
        [ -f "$PG_PASSWORD_FILE" ] && echo "  DB pass:  $PG_PASSWORD_FILE (0600)"
    else
        echo "  Database: SQLite $DATA_DIR/pymon.db"
    fi
    echo "  Service:  systemctl status $SERVICE_NAME"
fi
echo ""
echo "Dashboard: $HEALTH_BASE/"
echo "Ліцензія:   sudo pymon license status   (активація: license activate <key>)"
echo ""
if [ "$ADMIN_SET" = "1" ]; then
    echo "===================================="
    echo "  Логін:    admin"
    echo "  Пароль:   $ADMIN_PW"
    echo "===================================="
    echo ""
    echo "При вході дашборд попросить змінити пароль."
    echo "Пароль також збережено: $DATA_DIR/admin_password.txt (видаліть після входу)"
    echo "  sudo rm $DATA_DIR/admin_password.txt"
elif [ "$IS_UPDATE" = "1" ]; then
    echo "Існуючі облікові дані збережено (пароль не змінювався)."
    echo "Якщо треба скинути пароль адміна:"
    if [ "$EFFECTIVE_BACKEND" = "postgres" ]; then
        echo "  sudo PYMON_ADMIN_PASSWORD='YourStrongPass123' $INSTALL_DIR/pymon reset-admin --config $CONFIG_FILE"
    else
        echo "  sudo PYMON_ADMIN_PASSWORD='YourStrongPass123' DB_PATH=$DATA_DIR/pymon.db $INSTALL_DIR/pymon reset-admin --config $CONFIG_FILE"
    fi
    echo "  sudo systemctl restart $SERVICE_NAME"
    echo "  Логін: admin / YourStrongPass123"
fi
echo ""
echo "Installed version: $("$INSTALL_DIR/pymon" --version)"

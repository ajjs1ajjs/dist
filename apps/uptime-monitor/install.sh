#!/bin/bash
# Uptime Monitor (Go) - one-line installer/updater (Ubuntu / Debian)
# The SAME command installs on first run and safely UPDATES on subsequent runs:
#   - keeps config, database, users and admin password
#   - replaces only the binary and restarts the service
# Usage: curl -fsSL https://raw.githubusercontent.com/ajjs1ajjs/dist/main/apps/uptime-monitor/install.sh | sudo bash

set -eo pipefail

INSTALL_DIR="/opt/uptime-monitor"
CONFIG_DIR="/etc/uptime-monitor"
DATA_DIR="/var/lib/uptime-monitor"
LOG_DIR="/var/log/uptime-monitor"
SERVICE_NAME="uptime-monitor"
UM_VERSION="${UPTIME_MONITOR_VERSION:-latest}"
# Релізи живуть у публічному dist (кодовий репозиторій приватний), тег uptime-v<version>.
DIST_REPO="ajjs1ajjs/dist"
TAG_PREFIX="uptime-v"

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
CONFIG_FILE="$CONFIG_DIR/config.json"

if [ "${DIST_VERIFY_ONLY:-0}" != "1" ] && [ "$(id -u)" -ne 0 ]; then
    echo "Please run as root (sudo ./install.sh)"
    exit 1
fi

# --- OS version check -------------------------------------------------------
if [ -f /etc/os-release ]; then
    . /etc/os-release
    if [ "$ID" != "ubuntu" ] && [ "$ID" != "debian" ]; then
        echo "ERROR: This installer supports Ubuntu and Debian only. Detected: $ID"
        exit 1
    fi
    ver="${VERSION_ID%%.*}"
    if [ "$ID" = "ubuntu" ]; then
        supported="24 25 26"
        supported_desc="Ubuntu 24, 25, 26 (latest and preview)"
    else
        supported="11 12 13"
        supported_desc="Debian 11, 12, 13 (Bullseye, Bookworm, Trixie)"
    fi
    is_supported=0
    for s in $supported; do
        if [ "$ver" = "$s" ]; then
            is_supported=1
            break
        fi
    done
    if [ "$is_supported" -eq 0 ]; then
        echo "ERROR: Unsupported $ID version: $VERSION_ID. Supported: $supported_desc."
        exit 1
    fi
    echo "[OK] Detected $ID $VERSION_ID ($PRETTY_NAME) — supported."
fi

# --- Detect existing installation -------------------------------------------
IS_UPDATE=0
if [ -f "/etc/systemd/system/$SERVICE_NAME.service" ] || [ -x "$INSTALL_DIR/uptime-monitor" ] || [ -f "$DATA_DIR/sites.db" ]; then
    IS_UPDATE=1
fi
if [ "$IS_UPDATE" = "1" ]; then MODE="Оновлення (update)"; else MODE="Встановлення (install)"; fi

echo "=============================================="
echo "   Uptime Monitor - $MODE"
echo "=============================================="
echo ""

OLD_VERSION=""

# --- Architecture -----------------------------------------------------------
case "$(uname -m)" in
    x86_64|amd64)  ARCH="amd64" ;;
    aarch64|arm64) ARCH="arm64" ;;
    *)
        echo "ERROR: unsupported architecture: $(uname -m)"
        exit 1
        ;;
esac
BINARY_NAME="uptime-monitor-linux-${ARCH}"

# Resolve the tag: 'latest' -> newest uptime-v* release in dist (the repo is
# shared with other products, so /releases/latest would be wrong); otherwise
# normalise the requested version to a dist tag.
if [ "$UM_VERSION" = "latest" ]; then
    TAG="$(get_latest_release_tag)"
    [ -n "$TAG" ] || { echo "ERROR: no ${TAG_PREFIX}* release found in ${DIST_REPO}"; exit 1; }
else
    case "$UM_VERSION" in
        ${TAG_PREFIX}*) TAG="$UM_VERSION" ;;
        v*)             TAG="${TAG_PREFIX}${UM_VERSION#v}" ;;
        *)              TAG="${TAG_PREFIX}${UM_VERSION}" ;;
    esac
fi
grep -Eq "^${TAG_PREFIX}[0-9]+\\.[0-9]+\\.[0-9]+$" <<< "$TAG" || { echo "ERROR: invalid stable release tag '$TAG'"; exit 1; }
BASE_URL="https://github.com/${DIST_REPO}/releases/download/${TAG}"
DOWNLOAD_URL="${BASE_URL}/${BINARY_NAME}"
CHECKSUMS_URL="${BASE_URL}/checksums.txt"

# --- Download ----------------------------------------------------------------
echo "[1/4] Downloading Uptime Monitor ${TAG} (${BINARY_NAME})..."
TMP_BIN="$(mktemp)"
if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$DOWNLOAD_URL" -o "$TMP_BIN" || { echo "ERROR: download failed. Is release ${TAG} published?"; rm -f "$TMP_BIN"; exit 1; }
elif command -v wget >/dev/null 2>&1; then
    wget -q -O "$TMP_BIN" "$DOWNLOAD_URL" || { echo "ERROR: download failed. Is release ${TAG} published?"; rm -f "$TMP_BIN"; exit 1; }
else
    echo "ERROR: neither curl nor wget is installed."
    rm -f "$TMP_BIN"
    exit 1
fi

# --- Checksum (fail-closed: refuse to install an unverified binary) ---------
# Every release since checksums.txt was introduced publishes one; if it can't
# be fetched, doesn't contain this binary, or no SHA-256 tool is available, we
# do NOT fall back to installing unverified. UPTIME_MONITOR_SKIP_CHECKSUM=1 is
# an explicit, documented opt-out for air-gapped/legacy scenarios only.
echo "Verifying checksum..."
if [ "${UPTIME_MONITOR_SKIP_CHECKSUM:-0}" = "1" ]; then
    echo "WARNING: checksum verification explicitly skipped (UPTIME_MONITOR_SKIP_CHECKSUM=1). Installing unverified binary."
else
    # CHECKSUMS_URL already resolved above (dist release for $TAG).
    TMP_SUM="$(mktemp)"
    DL_OK=0
    if command -v curl >/dev/null 2>&1; then
        curl -fsSL "$CHECKSUMS_URL" -o "$TMP_SUM" && DL_OK=1
    elif command -v wget >/dev/null 2>&1; then
        wget -q -O "$TMP_SUM" "$CHECKSUMS_URL" && DL_OK=1
    fi
    if [ "$DL_OK" != "1" ] || [ ! -s "$TMP_SUM" ]; then
        echo "ERROR: could not download checksums.txt from ${CHECKSUMS_URL}."
        echo "Refusing to install an unverified binary. Re-run once GitHub is reachable,"
        echo "or set UPTIME_MONITOR_SKIP_CHECKSUM=1 to explicitly bypass verification."
        rm -f "$TMP_BIN" "$TMP_SUM"
        exit 1
    fi
    # Витягаємо "<hash>  <binary>" парою, а не цілим рядком: так працює і для
    # канонічного checksums.txt (два рядки), і для битого однолайнера без \n
    # (uptime-v3.8.8), а також для CRLF і `*` (sha256sum -b). grep -oE повертає
    # лише збіг "<hash> <ім'я>", awk забирає перше поле.
    EXPECTED="$(tr -d '\r' < "$TMP_SUM" | grep -oE '[0-9a-fA-F]{64}[[:space:]]+\*?'"${BINARY_NAME}" | awk '{print $1}' | head -n 1)"
    if [ -z "$EXPECTED" ]; then
        echo "ERROR: checksums.txt has no entry for ${BINARY_NAME}; refusing to install an unverified binary."
        rm -f "$TMP_BIN" "$TMP_SUM"
        exit 1
    fi
    if command -v sha256sum >/dev/null 2>&1; then
        ACTUAL="$(sha256sum "$TMP_BIN" | awk '{print $1}')"
    elif command -v shasum >/dev/null 2>&1; then
        ACTUAL="$(shasum -a 256 "$TMP_BIN" | awk '{print $1}')"
    else
        echo "ERROR: neither sha256sum nor shasum is installed; cannot verify checksum."
        echo "Install one of them and re-run, or set UPTIME_MONITOR_SKIP_CHECKSUM=1 to bypass."
        rm -f "$TMP_BIN" "$TMP_SUM"
        exit 1
    fi
    if [ "$EXPECTED" != "$ACTUAL" ]; then
        echo "ERROR: checksum mismatch for ${BINARY_NAME}. Expected ${EXPECTED}, got ${ACTUAL}."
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
        --certificate-identity-regexp '^https://github\.com/ajjs1ajjs/Uptime-Monitor/\.github/workflows/(release|release-sigstore)\.yml@refs/heads/main$' \
        --certificate-oidc-issuer https://token.actions.githubusercontent.com "$TMP_BIN"; then
        echo "ERROR: Sigstore signature verification failed." >&2; rm -f "$TMP_BIN" "$TMP_SIGNATURE"; exit 1
    fi
    rm -f "$TMP_SIGNATURE"
    echo "Sigstore signature verified."
fi

if [ "${DIST_VERIFY_ONLY:-0}" = "1" ]; then
    rm -f "$TMP_BIN"
    echo "$TAG ($ARCH) verification passed."
    exit 0
fi

chmod +x "$TMP_BIN"
"$TMP_BIN" --version >/dev/null 2>&1 || { echo "ERROR: downloaded file is not a valid binary"; rm -f "$TMP_BIN"; exit 1; }
NEW_VERSION="$("$TMP_BIN" --version 2>/dev/null || echo "?")"

# --- Install binary ----------------------------------------------------------
echo "[2/4] Installing binary..."
mkdir -p "$INSTALL_DIR" "$CONFIG_DIR" "$DATA_DIR" "$LOG_DIR"
if [ -d "$INSTALL_DIR/uptime-monitor" ]; then rm -rf "$INSTALL_DIR/uptime-monitor"; fi
if [ "$IS_UPDATE" = "1" ] && [ -f "$INSTALL_DIR/uptime-monitor" ] && ! cmp -s "$INSTALL_DIR/uptime-monitor" "$TMP_BIN"; then
    install -m 0755 "$INSTALL_DIR/uptime-monitor" "$INSTALL_DIR/uptime-monitor.old"
fi
install -m 0755 "$TMP_BIN" "$INSTALL_DIR/.uptime-monitor.new"
mv -f "$INSTALL_DIR/.uptime-monitor.new" "$INSTALL_DIR/uptime-monitor"
rm -f "$TMP_BIN"
if ! "$INSTALL_DIR/uptime-monitor" --version >/dev/null 2>&1; then
    echo "ERROR: installed binary is not runnable. Restoring previous version..."
    [ -f "$INSTALL_DIR/uptime-monitor.old" ] && install -m 0755 "$INSTALL_DIR/uptime-monitor.old" "$INSTALL_DIR/uptime-monitor" || true
    exit 1
fi

# --- Config (kept on update, created on first install) -----------------------
if [ ! -f "$CONFIG_FILE" ]; then
    echo "Creating default config at $CONFIG_FILE ..."
    cat > "$CONFIG_FILE" <<'EOF'
{
  "server": {
    "port": 8080,
    "host": "0.0.0.0",
    "trusted_proxies": [],
    "allow_localhost": false,
    "allow_private_networks": false,
    "allow_private_quality": true,
    "allow_private_subnets": true
  },
  "data_dir": "/var/lib/uptime-monitor",
  "log_dir": "/var/log/uptime-monitor",
  "check_interval": 60,
  "alert_policy": {
    "request_timeout_seconds": 15,
    "grace_period_seconds": 0,
    "up_success_threshold": 3,
    "still_down_repeat_seconds": 600,
    "treat_4xx_as_down": true,
    "verify_ssl": true,
    "ssl_notification_days": [30, 14, 7, 5, 3, 1],
    "ssl_notification_cooldown_seconds": 21600,
    "ssl_check_interval_hours": 6,
    "retry_delays": [10, 10, 10, 10, 10],
    "max_retries": 5
  },
  "backup": {
    "enabled": true,
    "max_backups": 10,
    "backup_dir": "/var/lib/uptime-monitor/backups"
  }
}
EOF
fi

# --- User + service -----------------------------------------------------------
echo "[3/4] Configuring system user and service..."
if ! id uptime >/dev/null 2>&1; then
    useradd -r -s /bin/false -d "$INSTALL_DIR" uptime
fi
chown -R root:root "$INSTALL_DIR"
chmod 0755 "$INSTALL_DIR"
install -d -o uptime -g uptime -m 0750 "$INSTALL_DIR/.config"
chown -R uptime:uptime "$INSTALL_DIR/.config" "$CONFIG_DIR" "$DATA_DIR" "$LOG_DIR"

cat > /etc/systemd/system/$SERVICE_NAME.service <<EOF
[Unit]
Description=Uptime Monitor
After=network.target

[Service]
User=uptime
Group=uptime
ExecStart=$INSTALL_DIR/uptime-monitor server --config $CONFIG_FILE
Restart=always
RestartSec=5
Environment=UPTIME_MONITOR_ALLOW_RESTART=1
Environment=CONFIG_PATH=$CONFIG_FILE
Environment=DATA_DIR=$DATA_DIR
Environment=LOG_DIR=$LOG_DIR
Environment=DB_PATH=$DATA_DIR/sites.db
# Hardening: no privilege escalation, read-only system, private /tmp.
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
CapabilityBoundingSet=CAP_NET_RAW CAP_NET_BIND_SERVICE
AmbientCapabilities=CAP_NET_RAW CAP_NET_BIND_SERVICE
ReadWritePaths=$DATA_DIR $LOG_DIR $CONFIG_DIR -$INSTALL_DIR/.config

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable $SERVICE_NAME

# --- License preflight --------------------------------------------------------
# The service verifies the license on every start and exits without one, so on
# an unlicensed host the update ends with a crash-looping unit and the operator
# hunting for commands. Offer license-key activation here — `curl | sudo bash`
# keeps the script itself on stdin, so every prompt reads from /dev/tty.
# Skipping never leaves a dead service: an update is rolled back to the previous
# binary (which keeps running), a fresh install stays stopped with exact steps.
# Unattended runs: UPTIME_MONITOR_LICENSE_KEY=<key>.
LICENSE_FILE="$INSTALL_DIR/.config/uptime-monitor/license.json"
lic_cli() { sudo -u uptime env HOME="$INSTALL_DIR" "$INSTALL_DIR/uptime-monitor" "$@"; }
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

# The binary's own hints say `uptime-monitor license ...` — make that work:
# symlink onto PATH, and point root's config dir at the service user's (root
# runs with HOME=/root; without the link `sudo uptime-monitor license activate`
# would write a license the service never reads).
mkdir -p /usr/local/bin
ln -sf "$INSTALL_DIR/uptime-monitor" /usr/local/bin/uptime-monitor
SVC_CFG_DIR="$INSTALL_DIR/.config/uptime-monitor"
mkdir -p "$SVC_CFG_DIR"
if [ ! -e /root/.config/uptime-monitor ] && [ ! -L /root/.config/uptime-monitor ]; then
    mkdir -p /root/.config
    ln -s "$SVC_CFG_DIR" /root/.config/uptime-monitor
elif [ -d /root/.config/uptime-monitor ] && [ ! -L /root/.config/uptime-monitor ] \
     && [ -s /root/.config/uptime-monitor/license.json ] && [ ! -s "$SVC_CFG_DIR/license.json" ]; then
    # A license was once activated as root: migrate it where the service looks.
    cp /root/.config/uptime-monitor/license.json "$SVC_CFG_DIR/license.json"
fi
chown -R uptime:uptime "$INSTALL_DIR/.config" 2>/dev/null || true

LICENSE_OK=0
if lic_valid; then
    LICENSE_OK=1
    echo "[i] Ліцензія: активна."
elif [ -n "$UPTIME_MONITOR_LICENSE_KEY" ]; then
    echo "[i] Активація ліцензії з UPTIME_MONITOR_LICENSE_KEY..."
    if license_activate_key "$UPTIME_MONITOR_LICENSE_KEY"; then LICENSE_OK=1; fi
elif { true </dev/tty; } 2>/dev/null; then
    echo ""
    echo "======================================================="
    echo "  ЛІЦЕНЗІЯ Uptime Monitor не активована."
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
    if [ "$IS_UPDATE" = "1" ] && [ -f "$INSTALL_DIR/uptime-monitor.old" ]; then ROLLBACK_OK=1; fi
    if [ "$ROLLBACK_OK" = "1" ]; then
        install -m 0755 "$INSTALL_DIR/uptime-monitor.old" "$INSTALL_DIR/.uptime-monitor.rollback"
        mv -f "$INSTALL_DIR/.uptime-monitor.rollback" "$INSTALL_DIR/uptime-monitor"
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
    echo "  sudo uptime-monitor license activate <key>         # придбаний ключ"
    echo "  sudo systemctl enable --now $SERVICE_NAME          # якщо автозапуск вимкнено"
    echo "Або просто запустіть інсталятор ще раз — він запитає ключ сам:"
    echo "  curl -sSL https://raw.githubusercontent.com/ajjs1ajjs/dist/main/apps/uptime-monitor/install.sh | sudo bash"
    echo ""
    echo "Не звітую про успіх: сервіс не працює на новій версії."
    exit 1
fi

systemctl stop $SERVICE_NAME 2>/dev/null || true

if [ "$IS_UPDATE" = "1" ] && [ -f "$DATA_DIR/sites.db" ]; then
    cp -pf "$DATA_DIR/sites.db" "$DATA_DIR/sites.db.pre-upgrade"
fi

# --- Admin password (fresh install only, unless UPTIME_MONITOR_ADMIN_PASSWORD) --
# The binary itself never writes admin_password.txt (the password is shown on
# stdout once); remove leftovers created by older versions.
if [ -z "$UPTIME_MONITOR_WRITE_PASSWORD_FILE" ]; then
    rm -f "$DATA_DIR/admin_password.txt"
fi
ADMIN_SET=0
if [ "$IS_UPDATE" = "1" ] && [ -z "$UPTIME_MONITOR_ADMIN_PASSWORD" ] && [ -z "$PYMON_ADMIN_PASSWORD" ]; then
    : # update: keep existing credentials
else
    HAS_ADMIN="$(sudo -u uptime DB_PATH="$DATA_DIR/sites.db" "$INSTALL_DIR/uptime-monitor" has-admin --config "$CONFIG_FILE" 2>/dev/null || echo no)"
    if [ "$HAS_ADMIN" != "yes" ] || [ -n "$UPTIME_MONITOR_ADMIN_PASSWORD" ] || [ -n "$PYMON_ADMIN_PASSWORD" ]; then
        ADMIN_PW="${UPTIME_MONITOR_ADMIN_PASSWORD:-$PYMON_ADMIN_PASSWORD}"
        if [ -z "$ADMIN_PW" ]; then
            ADMIN_PW="$(head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 18)"
            if [ -z "$ADMIN_PW" ]; then ADMIN_PW="Uptime$(date +%s)"; fi
        fi
        sudo -u uptime UPTIME_MONITOR_ADMIN_PASSWORD="$ADMIN_PW" DB_PATH="$DATA_DIR/sites.db" \
            "$INSTALL_DIR/uptime-monitor" reset-admin --config "$CONFIG_FILE"
        # Optional on-disk copy for headless/scripted installs (opt-in).
        if [ -n "${UPTIME_MONITOR_WRITE_PASSWORD_FILE:-}" ]; then
            echo "$ADMIN_PW" > "$DATA_DIR/admin_password.txt"
            chown uptime:uptime "$DATA_DIR/admin_password.txt"
            chmod 600 "$DATA_DIR/admin_password.txt"
            echo "Пароль збережено: $DATA_DIR/admin_password.txt (видаліть після входу)"
        fi
        ADMIN_SET=1
    fi
fi

systemctl restart $SERVICE_NAME

# --- Health check -------------------------------------------------------------
# A service that never came up must NOT be reported as a successful update.
# This used to print " FAILED" and then fall straight through to "updated
# successfully" with exit code 0, so the operator only found out later, from
# the dashboard.
#
# Two distinct outcomes, because the HTTP probe is not authoritative: the port
# comes from config.json (and the bind host may not be localhost at all), so a
# probe failure does not prove the service is down.
#   - unit not active        -> hard failure, logs + rollback instructions
#   - unit active, no answer -> warning only, the update itself is fine
#
# The window is 60s rather than 15s because startup is not instant on a large
# database: schema and timestamp migrations run before the port opens
# (measured at ~4s for 30 days of history across 20 monitors, and only on the
# first boot after an upgrade).
UM_PORT=8080
if [ -f "$CONFIG_FILE" ]; then
    CFG_PORT="$(grep -o '"port"[[:space:]]*:[[:space:]]*[0-9]\+' "$CONFIG_FILE" 2>/dev/null | head -1 | grep -o '[0-9]\+$')"
    [ -n "$CFG_PORT" ] && UM_PORT="$CFG_PORT"
fi

UM_NATIVE_HEALTHCHECK=0
if grep -q 'uptime-monitor healthcheck' < <("$INSTALL_DIR/uptime-monitor" --help 2>/dev/null); then
    UM_NATIVE_HEALTHCHECK=1
fi

probe_configured_health() {
    if [ "$UM_NATIVE_HEALTHCHECK" = "1" ]; then
        "$INSTALL_DIR/uptime-monitor" healthcheck --config "$CONFIG_FILE"
    else
        # The shared installer also supports explicitly pinned older releases.
        # Unknown commands in those binaries print usage with exit status 0.
        curl -fsS --max-time 5 -o /dev/null "http://localhost:${UM_PORT}/health" || return 1
        printf 'http://localhost:%s/\n' "$UM_PORT"
    fi
}

echo -n "Waiting for the service to become healthy (port ${UM_PORT})..."
HEALTHY=0
DASHBOARD_URL="(see server.host / server.domain, server.port and server.tls in $CONFIG_FILE)"
for _ in $(seq 1 30); do
    if HEALTH_URL="$(probe_configured_health 2>/dev/null)"; then
        HEALTHY=1
        DASHBOARD_URL="$HEALTH_URL"
        echo " OK"
        break
    fi
    if ! systemctl is-active --quiet $SERVICE_NAME; then
        break   # dead unit: no point waiting out the full window
    fi
    echo -n "."
    sleep 2
done

if [ "$HEALTHY" != "1" ]; then
    echo " FAILED"
    echo ""
    if systemctl is-active --quiet $SERVICE_NAME; then
        # Running, but the probe could not reach it. Most likely a non-default
        # bind host, or a port this installer could not read out of config.json.
        echo "WARNING: $SERVICE_NAME is running, but its configured HTTP/HTTPS readiness probe did not answer."
        echo "If the service listens on another address or port, this is expected - check manually:"
        echo "  $INSTALL_DIR/uptime-monitor healthcheck --config $CONFIG_FILE"
        echo "  systemctl status $SERVICE_NAME --no-pager"
        echo ""
    else
        echo "ERROR: $SERVICE_NAME is not running after the update."
        echo ""
        echo "--- systemctl status ---"
        systemctl status $SERVICE_NAME --no-pager -l 2>&1 | head -20 || true
        echo ""
        echo "--- last log lines ---"
        journalctl -u $SERVICE_NAME -n 30 --no-pager 2>&1 || true
        echo ""
        if grep -q 'ЛІЦЕНЗІЯ' < <(journalctl -u $SERVICE_NAME -n 30 --no-pager 2>/dev/null); then
            echo "Причина схожа на ліцензію (див. [ЛІЦЕНЗІЯ] вище). Активуйте та повторіть:"
            echo "  sudo uptime-monitor license activate <key>"
            echo "  sudo systemctl restart $SERVICE_NAME"
            echo ""
        fi
        if [ "$IS_UPDATE" = "1" ] && [ -f "$INSTALL_DIR/uptime-monitor.old" ]; then
            echo "--- автоматичний відкат ---"
            systemctl stop $SERVICE_NAME >/dev/null 2>&1 || true
            install -m 0755 "$INSTALL_DIR/uptime-monitor.old" "$INSTALL_DIR/.uptime-monitor.rollback"
            mv -f "$INSTALL_DIR/.uptime-monitor.rollback" "$INSTALL_DIR/uptime-monitor"
            if [ -f "$DATA_DIR/sites.db.pre-upgrade" ]; then
                cp -pf "$DATA_DIR/sites.db.pre-upgrade" "$DATA_DIR/sites.db"
                rm -f "$DATA_DIR/sites.db-wal" "$DATA_DIR/sites.db-shm"
                chown uptime:uptime "$DATA_DIR/sites.db" 2>/dev/null || true
            fi
            systemctl restart $SERVICE_NAME >/dev/null 2>&1 || true
            if systemctl is-active --quiet $SERVICE_NAME; then
                echo "Попередню версію відновлено й сервіс знову працює."
            else
                echo "УВАГА: відкат виконано, але сервіс не піднявся — перевірте: systemctl status $SERVICE_NAME"
            fi
            echo ""
        fi
        echo "Refusing to report a successful update."
        exit 1
    fi
fi

# --- Summary ------------------------------------------------------------------
echo "[4/4] Done."
echo ""
if [ "$IS_UPDATE" = "1" ]; then
    echo "Uptime Monitor updated successfully."
    echo "  Version: ${OLD_VERSION:-?} -> ${NEW_VERSION}"
    echo "  Config, database and users were preserved."
    [ -f "$INSTALL_DIR/uptime-monitor.old" ] && echo "  Previous binary kept at: $INSTALL_DIR/uptime-monitor.old"
else
    echo "Uptime Monitor installed successfully."
    echo "  Config:   $CONFIG_FILE"
    echo "  Database: $DATA_DIR/sites.db"
fi
echo ""
echo "Dashboard: $DASHBOARD_URL"
echo "Ліцензія:   sudo uptime-monitor license status   (активація: license activate <key>)"
echo ""
if [ "$ADMIN_SET" = "1" ]; then
    echo "===================================="
    echo "  Логін:    admin"
    echo "  Пароль:   $ADMIN_PW"
    echo "===================================="
    echo "При вході система попросить змінити пароль."
    echo "Пароль більше не зберігається на диску — запишіть його."
    if [ -n "${UPTIME_MONITOR_WRITE_PASSWORD_FILE:-}" ]; then
        echo "Копія пароля: $DATA_DIR/admin_password.txt (видаліть після входу)"
    fi
else
    echo "Існуючі облікові дані збережено (пароль не змінювався)."
    echo "Якщо треба скинути пароль адміна:"
    echo "  sudo UPTIME_MONITOR_ADMIN_PASSWORD='YourStrongPass123' $INSTALL_DIR/uptime-monitor reset-admin --config $CONFIG_FILE"
    echo "  sudo systemctl restart $SERVICE_NAME"
fi
echo ""
echo "Installed version: $("$INSTALL_DIR/uptime-monitor" --version)"

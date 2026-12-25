#!/usr/bin/env bash
set -euo pipefail

assets="$(cd "$1" && pwd)"
version="$2"
installer="$(cd "$(dirname "$0")/.." && pwd)/apps/monitoring/install.sh"
fixtures="$(mktemp -d)"
trap 'rm -rf "$fixtures"' EXIT

cat > "$fixtures/uname" <<'MOCK'
#!/usr/bin/env bash
if [[ "$*" == "-m" ]]; then
    printf '%s\n' "$TEST_ARCH"
else
    exec /usr/bin/uname "$@"
fi
MOCK

cat > "$fixtures/curl" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
[[ "$#" == 4 && "$1" == "-fsSL" && "$3" == "-o" ]] || exit 2
name="${2#https://github.com/ajjs1ajjs/dist/releases/download/monitoring-v${TEST_VERSION}/}"
case "$name" in
    pymon-linux-amd64|pymon-linux-arm64|checksums.txt) ;;
    pymon-linux-amd64.sigstore.json|pymon-linux-arm64.sigstore.json)
        case "$TEST_SIGNATURE" in
            missing) exit 22 ;;
            wrong)
                case "$name" in
                    pymon-linux-amd64.sigstore.json) name=pymon-linux-arm64.sigstore.json ;;
                    pymon-linux-arm64.sigstore.json) name=pymon-linux-amd64.sigstore.json ;;
                esac
                ;;
        esac
        ;;
    *) exit 2 ;;
esac
cp "$TEST_ASSETS/$name" "$4"
MOCK
chmod +x "$fixtures/uname" "$fixtures/curl"

verify() {
    PATH="$fixtures:$PATH" TEST_ARCH="$1" TEST_SIGNATURE="$2" TEST_ASSETS="$assets" TEST_VERSION="$version" \
        PYMON_VERIFY_ONLY=1 PYMON_SKIP_CHECKSUM=0 DIST_REQUIRE_SIGNATURE="$3" PYMON_VERSION="$version" bash "$installer"
}

for arch in amd64 arm64; do
    verify "$arch" present 1 | grep -F 'Sigstore signature verified.'
    if verify "$arch" missing 1 > "$fixtures/result" 2>&1; then
        echo "$arch accepted a missing signature" >&2
        exit 1
    fi
    grep -F 'ERROR: signature bundle unavailable.' "$fixtures/result"
    if verify "$arch" wrong 1 > "$fixtures/result" 2>&1; then
        echo "$arch accepted a bundle for a different binary" >&2
        exit 1
    fi
    grep -F 'ERROR: Sigstore signature verification failed.' "$fixtures/result"
    verify "$arch" missing 0 | grep -F "PyMon monitoring-v$version ($arch) verification passed."
done

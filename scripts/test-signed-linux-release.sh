#!/usr/bin/env bash
set -euo pipefail

product="$1"
assets="$(cd "$2" && pwd)"
version="$3"
installer="$(cd "$(dirname "$0")/.." && pwd)/apps/$product/install.sh"
fixtures="$(mktemp -d)"
trap 'rm -rf "$fixtures"' EXIT

case "$product" in
    bck)
        tag="bck-v$version"
        arches=(amd64)
        ;;
    mygit)
        tag="mygit-v$version"
        arches=(amd64 arm64)
        ;;
    uptime-monitor)
        tag="uptime-v$version"
        arches=(amd64 arm64)
        ;;
    *) echo "Unsupported product: $product" >&2; exit 2 ;;
esac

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
url='' out=''
while (( $# )); do
    case "$1" in
        -o) out="$2"; shift 2 ;;
        --retry|--connect-timeout) shift 2 ;;
        https://*) url="$1"; shift ;;
        -fsSL) shift ;;
        *) exit 2 ;;
    esac
done
prefix="https://github.com/ajjs1ajjs/dist/releases/download/$TEST_TAG/"
[[ "$url" == "$prefix"* && -n "$out" ]] || exit 2
file="${url#"$prefix"}"
[[ "$file" =~ ^[a-z0-9_.-]+$ ]] || exit 2
if [[ "$file" == *.sigstore.json ]]; then
    case "$TEST_SIGNATURE" in
        missing) exit 22 ;;
        bad) printf '{"invalid":true}\n' > "$out"; exit 0 ;;
    esac
fi
[[ -f "$TEST_ASSETS/$file" ]] || exit 22
cp "$TEST_ASSETS/$file" "$out"
MOCK
chmod +x "$fixtures/uname" "$fixtures/curl"

verify() {
    PATH="$fixtures:$PATH" TEST_TAG="$tag" TEST_ARCH="$1" TEST_SIGNATURE="$2" TEST_ASSETS="$assets" \
        BCK_VERSION="$version" MYGIT_VERSION="$version" UPTIME_MONITOR_VERSION="$version" \
        DIST_VERIFY_ONLY=1 DIST_REQUIRE_SIGNATURE="$3" bash "$installer"
}

for arch in "${arches[@]}"; do
    verify "$arch" present 1 | grep -F 'Sigstore signature verified'
    if verify "$arch" missing 1 > "$fixtures/result" 2>&1; then
        echo "$product $arch accepted a missing signature" >&2
        exit 1
    fi
    grep -iF 'signature bundle unavailable' "$fixtures/result"
    if verify "$arch" bad 1 > "$fixtures/result" 2>&1; then
        echo "$product $arch accepted an invalid signature" >&2
        exit 1
    fi
    grep -iF 'signature verification failed' "$fixtures/result"
    verify "$arch" missing 0 | grep -F 'verification passed.'
done

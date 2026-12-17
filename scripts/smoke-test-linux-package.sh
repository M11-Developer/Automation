#!/usr/bin/env bash
set -euo pipefail

package_file="${1:-}"
[[ -n "$package_file" && -s "$package_file" ]] || { echo "Usage: $0 path/to/package.deb" >&2; exit 2; }
command -v dpkg-deb >/dev/null || { echo 'dpkg-deb is required for the Linux package smoke test.' >&2; exit 1; }
command -v xvfb-run >/dev/null || { echo 'xvfb-run is required for the Linux GUI smoke test.' >&2; exit 1; }

test_root="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/m11-linux-smoke.XXXXXX")"
trap 'rm -rf "$test_root"' EXIT
mkdir -p "$test_root/root" "$test_root/home"
dpkg-deb --info "$package_file"
dpkg-deb --extract "$package_file" "$test_root/root"

app_asar="$(find "$test_root/root" -type f -path '*/resources/app.asar' -print -quit)"
[[ -n "$app_asar" && -s "$app_asar" ]] || { echo 'Packaged Electron app.asar was not found.' >&2; exit 1; }
app_root="${app_asar%/resources/app.asar}"
app_binary="$app_root/m11-automate"
[[ -x "$app_binary" ]] || { echo "Packaged M11 Automate executable is missing: $app_binary" >&2; exit 1; }

smoke_log="$test_root/smoke.log"
if ! timeout 30s xvfb-run -a env \
  HOME="$test_root/home" \
  XDG_CONFIG_HOME="$test_root/home/.config" \
  M11_ELECTRON_SMOKE_TEST=1 \
  "$app_binary" --no-sandbox --disable-gpu >"$smoke_log" 2>&1; then
  cat "$smoke_log" >&2
  echo 'Packaged Linux app did not start cleanly under Xvfb.' >&2
  exit 1
fi
cat "$smoke_log"
grep -q '\[M11_ELECTRON_SMOKE_OK\]' "$smoke_log" || { echo 'Linux app exited without confirming a mounted renderer UI.' >&2; exit 1; }
printf 'Linux Debian package smoke test passed: %s\n' "$package_file"

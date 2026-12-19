#!/usr/bin/env bash
# Run the story journeys (test/journeys) and the logic contracts (test/contracts) on this checkout.
# No server, no device and no build: the page specs run offline in headless Chromium through `moqui test-client`.
#
#   test/run-journeys.sh               journeys and contracts
#   test/run-journeys.sh --existing    also the older client specs in test/client
#   test/run-journeys.sh --spec Name   one spec by name (repeatable)
#
# Environment:
#   MOQUI_BIN     the moqui binary (default: moqui on the PATH, else ~/.local/share/mr-otel-build/moqui)
#   CHROMIUM      Chromium or chrome-headless-shell (default: the newest Playwright headless shell, else
#                 chromium or google-chrome on the PATH)
#   ANDROID_JAR   android.jar of API 35, and JSON_JAR, the org.json jar: needed for the ReportIssue contract.
#                 Without them that contract fails, unless ALLOW_MISSING_JVM=1 makes it a visible skip.
# Exit 1 when any test fails or is skipped.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
existing=0
specs=()
while [ $# -gt 0 ]; do
    case "$1" in
        --existing) existing=1 ;;
        --spec) specs+=("$2"); shift ;;
        *) echo "Unknown option $1" >&2; exit 2 ;;
    esac
    shift
done
moqui=${MOQUI_BIN:-$(command -v moqui || echo "$HOME/.local/share/mr-otel-build/moqui")}
[ -x "$moqui" ] || { echo "No moqui binary: set MOQUI_BIN" >&2; exit 2; }
chromium=${CHROMIUM:-$(ls -d "$HOME"/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell 2>/dev/null | sort -V | tail -1)}
[ -n "$chromium" ] || chromium=$(command -v chromium || command -v chromium-browser || command -v google-chrome || true)
[ -x "$chromium" ] || { echo "No Chromium: set CHROMIUM" >&2; exit 2; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# A runtime with a stub webroot (the pages need only its icon font stylesheet) and a copy of this component.
web="$work/components/base/webroot"
mkdir -p "$web/screen/webroot/libs/material-symbols" "$work/components/addon/mr-map"
: > "$web/screen/webroot/libs/material-symbols/outlined.css"
echo '<component name="webroot"/>' > "$web/component.xml"
echo '<components><component-dir location="base"/><component-dir location="addon"/></components>' > "$work/components/components.xml"
stage="$work/components/addon/mr-map"
tar -C "$root" --exclude=.git --exclude=./target -cf - . | tar -C "$stage" -xf -
# The harness finds specs only under test/client. Journeys and contracts go there in the copy only.
[ "$existing" = 1 ] || find "$stage/test/client" -maxdepth 1 -name '*.spec.js' -delete
find "$stage/test/client" -mindepth 1 -maxdepth 1 -type d ! -name pages -exec rm -rf {} +
mkdir -p "$stage/test/client/journeys" "$stage/test/client/contracts"
cp "$root"/test/journeys/*.spec.js "$stage/test/client/journeys/" 2>/dev/null || true
cp "$root"/test/contracts/*.spec.js "$stage/test/client/contracts/" 2>/dev/null || true

status=0
args=(mr-map --offline --fail-on-skip --chromium "$chromium" --out "${JOURNEY_OUT:-$work/out}")
for s in "${specs[@]}"; do args+=(--spec "$s"); done
(cd "$work" && MOQUI_RUNTIME="$work" "$moqui" test-client "${args[@]}") || status=1

if [ ${#specs[@]} -eq 0 ] || printf '%s\n' "${specs[@]}" | grep -qx ReportIssue; then
    if [ -n "${ANDROID_JAR:-}" ] && [ -n "${JSON_JAR:-}" ]; then
        sh "$root/test/contracts/report-issue.sh" || status=1
    elif [ "${ALLOW_MISSING_JVM:-0}" = 1 ]; then
        echo "SKIPPED ReportIssue contract: set ANDROID_JAR and JSON_JAR"
    else
        echo "FAILED ReportIssue contract: set ANDROID_JAR and JSON_JAR (or ALLOW_MISSING_JVM=1)"; status=1
    fi
fi
exit $status

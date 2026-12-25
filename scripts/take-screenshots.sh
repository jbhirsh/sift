#!/bin/bash
# Photographs main screens in light and dark for PRs, README and visual review,
# walking e2e/screenshots/screens.yaml. Real SF Symbols, unlike web exports.
#
# Usage: scripts/take-screenshots.sh [out-dir] (default: screenshots) Never
# fails: a missed screenshot warns.
set -uo pipefail

OUT_DIR="${1:-screenshots}"
mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"
MARKER="$(mktemp)"

# A fixed status bar (9:41, full signal and battery), so README shots change
# only with the app.
xcrun simctl status_bar booted override --time "9:41" --dataNetwork wifi \
  --wifiMode active --wifiBars 3 --cellularMode active --cellularBars 4 \
  --batteryState charged --batteryLevel 100 || true

# The job log counts each shot as Maestro takes it (jbhirsh/ci#435).
total=$((2 * $(grep -c '^- takeScreenshot:' e2e/screenshots/screens.yaml)))
taken=0
for mode in light dark; do
  xcrun simctl ui booted appearance "$mode"
  if ! maestro test \
    -e MODE="$mode" \
    --debug-output "$OUT_DIR/debug-$mode" --flatten-debug-output \
    e2e/screenshots/screens.yaml 2>&1 | tee "$OUT_DIR/maestro-$mode.log" |
    while IFS= read -r line; do
      case "$line" in
        "Take screenshot "*COMPLETED*) echo "shot $((taken += 1)) of $total" ;;
      esac
    done; then
    echo "::warning::The $mode screenshots stopped early. See $OUT_DIR/maestro-$mode.log in the ios-screenshots artifact."
  fi
  # The loop above ran in a subshell of the pipe, so count its lines again here.
  taken=$((taken + $(grep -c '^Take screenshot .*COMPLETED' "$OUT_DIR/maestro-$mode.log")))
done
xcrun simctl ui booted appearance light
xcrun simctl status_bar booted clear || true

# Gather this run's takeScreenshot shots (2.8+:
# debug-<mode>/.../takeScreenshot/; older: cwd). step-NNN- shots don't match.
find . "$HOME/.maestro" -path ./node_modules -prune -o -type f -name '*-0[0-9]-*.png' \
  -newer "$MARKER" -print 2>/dev/null |
  while IFS= read -r shot; do
    [ "$(dirname "$shot")" -ef "$OUT_DIR" ] || mv "$shot" "$OUT_DIR/"
  done
rm -f "$MARKER"

shots=$(find "$OUT_DIR" -maxdepth 1 -name '*.png' | wc -l | tr -d ' ')
echo "Screenshots taken: $shots"
# 7 screens in each mode.
if [ "$shots" -lt 14 ]; then
  echo "::warning::Only $shots of 14 screenshots were taken. See the logs in the ios-screenshots artifact."
fi

#!/bin/bash
# Records each e2e/gifs scenario as video for PR GIFs. Each yaml sets up,
# records (startRecording, <name>), then screenshots <name>-end. One Maestro
# session, as restarting the driver loses taps (run-e2e.sh).
#
# Usage: scripts/take-gifs.sh [out-dir [name...]] (default: gif-videos, every scenario). Writes
# <name>.mp4 per finished scenario, failed/ for early stops, and Maestro's log. Never fails.
set -uo pipefail

OUT_DIR="${1:-gif-videos}"
mkdir -p "$OUT_DIR/failed"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"
MARKER="$(mktemp)"
shopt -s nullglob

if [ "$#" -gt 1 ]; then
  shift
  flows=()
  for name in "$@"; do flows+=("e2e/gifs/$name.yaml"); done
  targets=("${flows[@]}")
else
  flows=(e2e/gifs/*.yaml)
  targets=(e2e/gifs)
fi
if [ "${#flows[@]}" -eq 0 ]; then
  echo "No GIF scenarios in e2e/gifs."
  exit 0
fi

# The same status bar as the screenshots (take-screenshots.sh): Apple's
# 9:41, full signal and battery.
xcrun simctl status_bar booted override --time "9:41" --dataNetwork wifi \
  --wifiMode active --wifiBars 3 --cellularMode active --cellularBars 4 \
  --batteryState charged --batteryLevel 100 || true

if ! maestro test --debug-output "$OUT_DIR/debug" --flatten-debug-output \
  "${targets[@]}" > "$OUT_DIR/maestro.log" 2>&1; then
  echo "::warning::A GIF scenario stopped early. See maestro.log in the ios-gif-videos artifact."
fi
xcrun simctl status_bar booted clear || true

# Maestro names each flow's debug folder after its `name:`, and an artifact
# path can't hold a colon or any of "<>|*? (GitHub refuses the whole
# upload): swap them for dashes.
find "$OUT_DIR/debug" -depth -name '*[:"<>|*?]*' 2>/dev/null |
  while IFS= read -r path; do
    mv "$path" "$(dirname "$path")/$(basename "$path" | tr ':"<>|*?' '-------')"
  done

# Maestro writes each recording and screenshot under its output folder
# (2.8+) or the working directory (older ones): gather this run's.
find . "$HOME/.maestro" -path ./node_modules -prune -o -type f \( -name '*.mp4' -o -name '*-end.png' \) \
  -newer "$MARKER" -print 2>/dev/null |
  while IFS= read -r file; do
    [ "$(dirname "$file")" -ef "$OUT_DIR" ] || mv "$file" "$OUT_DIR/"
  done
rm -f "$MARKER"

for flow in "${flows[@]}"; do
  name="$(basename "$flow" .yaml)"
  if [ ! -s "$OUT_DIR/$name.mp4" ]; then
    echo "::warning::GIF $name: nothing was recorded. See maestro.log in the ios-gif-videos artifact."
  elif [ ! -f "$OUT_DIR/$name-end.png" ]; then
    mv "$OUT_DIR/$name.mp4" "$OUT_DIR/failed/"
    echo "::warning::GIF $name stopped before its last step, so it won't be made into a GIF. See maestro.log in the ios-gif-videos artifact."
  else
    echo "Recorded $name.mp4"
  fi
done

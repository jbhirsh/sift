#!/bin/bash
# Makes the settled snapshot (ci.yml's simulator-snapshot job) when uncached.
# First-boot chores timed out the audit (#215).
#
# It boots an app-free device, waits until quiet (never a fixed wait,
# jbhirsh/ci#58), then archives.
#
#   SIM_DEVICE_TYPE=… SIM_RUNTIME_ID=… scripts/settle-simulator.sh <out-dir>
#
# <out-dir> gets data.tar.zst and snapshot.txt. On failure nothing is saved.
set -euo pipefail

out="${1:?usage: scripts/settle-simulator.sh <out-dir>}"
: "${SIM_DEVICE_TYPE:?from scripts/simulator-device.sh}"
: "${SIM_RUNTIME_ID:?from scripts/simulator-device.sh}"
here="$(dirname "$0")"

MAX_SECONDS=1200
QUIET_BUSY=25
# An early snapshot repeats first-boot work every boot: caloryn saw media analysis at 210% past the
# 10th minute.
QUIET_SECONDS=60
# Never saved from a device the app has run on: its data would come back
# in every job's simulator.
BUNDLE_ID=com.jessicahirsh.sift

summary() {
  echo "$*"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "$*" >> "$GITHUB_STEP_SUMMARY"; fi
}

rm -rf "$out" "$out.partial"
command -v zstd >/dev/null || { echo "::error::No zstd on this runner."; exit 1; }

udid=$(xcrun simctl create sift-snapshot "$SIM_DEVICE_TYPE" "$SIM_RUNTIME_ID")
echo "Created $udid ($SIM_DEVICE_TYPE, $SIM_RUNTIME_ID)"
start=$SECONDS
xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid" -b
booted=$SECONDS
echo "Booted in $((booted - start)) s"

sim="xcrun simctl spawn $udid launchctl"
for domain in user/foreground system; do
  # CI has no push servers, so apsd's reconnect loop would keep the CPU busy forever. Its disable
  # isn't in the data folder, so the jobs stop it again.
  $sim disable "$domain/com.apple.apsd" >/dev/null 2>&1 || true
  $sim bootout "$domain/com.apple.apsd" >/dev/null 2>&1 || true
done

# The CPU sampled in 5 s averages (scripts/machine-load.sh --wait-quiet).
# A sample that fails ends it, with nothing saved: it can't tell a settled
# device from a busy one.
settled=''
quiet_status=0
"$here/machine-load.sh" --wait-quiet "$QUIET_BUSY" "$QUIET_SECONDS" "$MAX_SECONDS" || quiet_status=$?
case $quiet_status in
  0) settled=yes ;;
  1) ;;
  *)
    echo "::error::Couldn't read the CPU (scripts/machine-load.sh): no snapshot made."
    exit 1
    ;;
esac
waited=$((SECONDS - booted))
took="$((waited / 60)) min $((waited % 60)) s"
busiest=$(ps -Aro pcpu,comm | sed -n '2,6p' | sed 's#[^ ]*/.*RuntimeRoot#sim:#' \
  | awk '{ cpu = $1; $1 = ""; sub(/^ /, ""); printf "%s%% %s; ", cpu, $0 }' || true)
if [ -n "$settled" ]; then
  how="settled in $took after boot (CPU under ${QUIET_BUSY}% for ${QUIET_SECONDS} s)"
else
  # Saved anyway: most first-boot work is done, which beats booting fresh.
  how="not settled after $took (the cap): busiest ${busiest%; }"
  echo "::warning::The simulator never settled (CPU under ${QUIET_BUSY}% for ${QUIET_SECONDS} s) in $took; saving it anyway."
fi
echo "Busiest at the end: ${busiest%; }"

if xcrun simctl get_app_container "$udid" "$BUNDLE_ID" >/dev/null 2>&1; then
  echo "::error::$BUNDLE_ID is installed on the snapshot device; not saving it."
  exit 1
fi

"$here/simulator-device.sh" --shut-down "$udid"
data=$("$here/simulator-device.sh" --data "$udid")
[ -d "$data" ] || { echo "::error::No data folder at $data."; exit 1; }

archive_start=$SECONDS
mkdir -p "$out.partial"
# macOS's tar keeps the files' extended attributes.
tar -C "$data" -cf - . | zstd -q -T0 > "$out.partial/data.tar.zst"
echo "$how" > "$out.partial/snapshot.txt"
mv "$out.partial" "$out"
archived=$((SECONDS - archive_start))

data_mb=$(du -sk "$data" | awk '{ printf "%d", $1 / 1024 }')
archive_mb=$(du -sk "$out/data.tar.zst" | awk '{ printf "%d", $1 / 1024 }')
summary "Simulator snapshot: booted in $((booted - start)) s, $how; data folder ${data_mb} MB, archived to ${archive_mb} MB in ${archived} s."
# The device stays behind: the runner is thrown away with it.

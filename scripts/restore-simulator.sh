#!/bin/bash
# Restores the settled snapshot (settle-simulator.sh) into a device's data
# folder before boot.
#
# Only the data folder is swapped, keeping UDID and device.plist, so it works
# across runner images. Unpacked beside first, so a broken archive never touches
# the device.
#
#   scripts/restore-simulator.sh <udid> <snapshot-dir>
#
# Exits 0 once in place; else 1, with the device intact or erased, booting
# fresh.
set -uo pipefail

udid="${1:?usage: scripts/restore-simulator.sh <udid> <snapshot-dir>}"
snapshot="${2:?usage: scripts/restore-simulator.sh <udid> <snapshot-dir>}"
here="$(dirname "$0")"
archive="$snapshot/data.tar.zst"

fail() {
  echo "Not restored: $*" >&2
  exit 1
}

[ -s "$archive" ] || fail "no archive at $archive"
command -v zstd >/dev/null || fail "no zstd on this runner"
"$here/simulator-device.sh" --shut-down "$udid" || fail "$udid won't shut down"
data=$("$here/simulator-device.sh" --data "$udid")
device=$(dirname "$data")
[ -d "$device" ] || fail "no device folder at $device"

staging="$device/data.snapshot"
fresh="$device/data.fresh"
rm -rf "$staging" "$fresh"
mkdir "$staging" || fail "can't write to $device"
if ! zstd -dc "$archive" | tar -xf - -C "$staging"; then
  rm -rf "$staging"
  fail "the archive didn't unpack"
fi

if [ -e "$data" ] && ! mv "$data" "$fresh"; then
  rm -rf "$staging"
  fail "couldn't move the device's own data folder aside"
fi
if ! mv "$staging" "$data"; then
  rm -rf "$staging"
  if ! mv "$fresh" "$data"; then
    xcrun simctl erase "$udid" || true
  fi
  fail "couldn't move the snapshot into place"
fi
rm -rf "$fresh"
exit 0

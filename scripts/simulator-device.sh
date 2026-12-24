#!/bin/bash
# Picks CI's simulator and names its snapshot, so the action and ci.yml agree.
# Pinned SIM_MODEL: visual review compares pixels.
#
# Prints NAME=value lines (SIM_UDID, SIM_DEVICE_TYPE, SIM_RUNTIME_ID,
# SIM_SNAPSHOT_KEY, …) for $GITHUB_ENV/$GITHUB_OUTPUT.
#
#   scripts/simulator-device.sh
#   scripts/simulator-device.sh --data <udid>       prints data folder
#   scripts/simulator-device.sh --shut-down <udid>  exits 1 if it can't
#
# Exits 1 when the model is missing.
set -euo pipefail

# The newest iOS runtime with it is used. If an image drops it, move to a newer model: every screen
# differs until main's next run.
SIM_MODEL='iPhone 17 Pro'
# A changed settle script makes a new snapshot. The runner image isn't keyed: a newer one restores
# into its own device.
SNAPSHOT_VERSION=$(shasum -a 256 "$(dirname "$0")/settle-simulator.sh" | cut -c1-8)

# One field of one device from simctl's list (state, dataPath), or nothing.
device_field() {
  xcrun simctl list devices -j | python3 -c "
import json, sys
udid, field = sys.argv[1], sys.argv[2]
for devices in json.load(sys.stdin)['devices'].values():
    for d in devices:
        if d['udid'] == udid:
            print(d.get(field, ''))
" "$1" "$2"
}

case "${1:-}" in
  --data)
    udid="${2:?usage: scripts/simulator-device.sh --data <udid>}"
    data=$(device_field "$udid" dataPath || true)
    echo "${data:-$HOME/Library/Developer/CoreSimulator/Devices/$udid/data}"
    exit 0
    ;;
  --shut-down)
    udid="${2:?usage: scripts/simulator-device.sh --shut-down <udid>}"
    [ "$(device_field "$udid" state || true)" = Shutdown ] && exit 0
    # simctl shutdown returns once the device has shut down; one read
    # then says whether it did (jbhirsh/ci#58: no polling).
    said=$(xcrun simctl shutdown "$udid" 2>&1) || true
    state=$(device_field "$udid" state || true)
    [ "$state" = Shutdown ] && exit 0
    echo "$udid is '$state' after simctl shutdown, not Shutdown${said:+: $said}" >&2
    exit 1
    ;;
esac

devices=$(xcrun simctl list devices available -j)
# The runtimes' builds; without them there's just no snapshot key.
runtimes=$(xcrun simctl list runtimes -j 2>/dev/null || echo '{}')

SIM_MODEL="$SIM_MODEL" SNAPSHOT_VERSION="$SNAPSHOT_VERSION" RUNTIMES="$runtimes" \
  python3 -c "
import json, os, re, sys
model = os.environ['SIM_MODEL']
devices = json.load(sys.stdin)['devices']
try:
    runtimes = {r['identifier']: r for r in json.loads(os.environ['RUNTIMES']).get('runtimes', [])}
except ValueError:
    runtimes = {}
def version(runtime):
    return [int(n) for n in re.findall(r'\d+', runtime.split('iOS')[-1])]
for runtime in sorted((r for r in devices if 'iOS' in r), key=version, reverse=True):
    for d in devices[runtime]:
        if d['name'] != model:
            continue
        info = runtimes.get(runtime, {})
        build = info.get('buildversion', '')
        if not re.fullmatch(r'[A-Za-z0-9]+', build):
            build = ''
        readable = info.get('name') or re.sub(r'^iOS-', 'iOS ', runtime.rsplit('.', 1)[-1]).replace('-', '.')
        slug = re.sub(r'[^a-z0-9]+', '-', model.lower()).strip('-')
        version_ = os.environ['SNAPSHOT_VERSION']
        key = f'sim-settled-{version_}-{build}-{slug}' if build else ''
        print(f'SIM_UDID={d[\"udid\"]}')
        print(f'SIM_MODEL={model}')
        print(f'SIM_DEVICE_TYPE={d.get(\"deviceTypeIdentifier\", \"\")}')
        print(f'SIM_RUNTIME_ID={runtime}')
        print(f'SIM_RUNTIME={readable}')
        print(f'SIM_RUNTIME_BUILD={build}')
        print(f'SIM_SNAPSHOT_KEY={key}')
        print(f'SIM_SNAPSHOT_VERSION={version_}')
        sys.exit(0)
print('no', model, 'on this runner; it has:', file=sys.stderr)
for runtime, devs in devices.items():
    if 'iOS' in runtime:
        print(' ', runtime.rsplit('.', 1)[-1] + ':', ', '.join(d['name'] for d in devs), file=sys.stderr)
sys.exit(1)
" <<< "$devices"

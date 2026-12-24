#!/bin/bash
# Runs the Maestro suite in one session (per-flow restarts broke taps). Then
# re-runs driver casualties: a dead driver fails every later flow.
#
#   - App-level failures are NEVER retried.
#   - Driver errors and Simulator-lost taps get one isolated re-run, warned.
#   - A driver error in a re-run stops further re-runs, before timeouts lose
#     diagnostics.
#
# Usage: scripts/run-e2e.sh [flow-dir] (default: .maestro) Writes to
# $E2E_OUT_DIR (maestro-results). Exits non-zero on failure.
set -uo pipefail

FLOW_DIR="${1:-.maestro}"
OUT_DIR="${E2E_OUT_DIR:-maestro-results}"
mkdir -p "$OUT_DIR"

# Unreachable or unstarted XCUITest server, saying nothing about the app.
# Connection-level only: broader matches (any XCUITestServerError) could wrongly
# retry app hangs.
INFRA_RE='DeviceUnreachableException|IOSDriverTimeoutException|Transport unreachable|Failed to connect to /127\.0\.0\.1'
# App-level failures. If any of these appear, the failure is treated as real
# even when a transport error shows up alongside it.
APP_RE='Element not found|Assertion is false|App crashed|app crashed|stopped unexpectedly'
# The Simulator cancelled a held touch when XCTest's virtual touchscreen
# vanished, losing touch-up. Matched in the flow's own log. Crashes are never
# blamed on it.
CRASH_RE='App crashed|app crashed|stopped unexpectedly'
LOST_TOUCH_RE='cancel -- digitizer did disappear.*contacts: \[pathIndex: [0-9]+; touchIdentifier: [0-9]+; touching'

screenshot() {
  if command -v xcrun >/dev/null 2>&1; then
    xcrun simctl io booted screenshot "$1" >/dev/null 2>&1 || true
  fi
}

# ── Pass 1: the whole suite in one session ──
suite_xml="$OUT_DIR/suite.xml"
rm -f "$suite_xml"
echo "::group::Pass 1 — full suite, one session"
# --flatten-debug-output: otherwise logs hide under .maestro/, which
# upload-artifact omits.
maestro test \
  --debug-output "$OUT_DIR/suite-debug" --flatten-debug-output \
  --format junit --output "$suite_xml" \
  "$FLOW_DIR" 2>&1 | tee "$OUT_DIR/suite.log"
suite_status=${PIPESTATUS[0]}
echo "::endgroup::"

if [ "$suite_status" -eq 0 ]; then
  echo "E2E summary: suite passed in one session, no retries."
  exit 0
fi
screenshot "$OUT_DIR/suite-end.png"

# Classifies failures from JUnit as "infra" or "app", one "<class> <flow-file>"
# line each. No parseable report means driver startup died: all infra.
classified="$OUT_DIR/classified.txt"
python3 - "$suite_xml" "$FLOW_DIR" "$INFRA_RE" "$APP_RE" "$LOST_TOUCH_RE" "$OUT_DIR/suite-debug" "$CRASH_RE" > "$classified" <<'EOF'
import glob, os, re, sys
import xml.etree.ElementTree as ET
xml_path, flow_dir, infra_re, app_re, lost_touch_re, debug_dir, crash_re = sys.argv[1:8]

def lost_a_touch(case):
    # Maestro names each flow's debug folder after the flow's `name:`.
    log = os.path.join(debug_dir, case.get("name") or "", "logs", "device-simulator.log")
    try:
        with open(log, errors="replace") as f:
            return any(re.search(lost_touch_re, line) for line in f)
    except OSError:
        return False

flows = sorted(glob.glob(os.path.join(flow_dir, "[0-9]*.yaml")))
try:
    cases = ET.parse(xml_path).getroot().iter("testcase")
except (OSError, ET.ParseError):
    for f in flows:
        print("infra", f)
    sys.exit(0)
for case in cases:
    failure = case.find("failure")
    if failure is None:
        continue
    text = (failure.text or "") + " " + (failure.get("message") or "")
    is_infra = re.search(infra_re, text) and not re.search(app_re, text)
    if is_infra:
        cls = "infra"
    elif not re.search(crash_re, text) and lost_a_touch(case):
        cls = "touch"
    else:
        cls = "app"
    print(cls, case.get("file") or case.get("name"))
EOF

failed=()
retried=()
driver_down=""

while read -r class flow; do
  [ -z "$flow" ] && continue
  name="$(basename "$flow" .yaml)"
  if [ "$class" = "app" ]; then
    echo "::error title=E2E flow failed::$name failed on an app-level assertion in the suite run — not retried. See $OUT_DIR/suite.log."
    failed+=("$name")
    continue
  fi
  if [ -n "$driver_down" ]; then
    echo "::error title=E2E flow not run::$name not re-run — the driver was down (see $driver_down)."
    failed+=("$name")
    continue
  fi

  # ── Pass 2: isolated re-run on a fresh driver, infra casualties only ──
  if [ "$class" = "touch" ]; then
    echo "::warning title=E2E lost touch::$name failed after the Simulator lost one of its taps (its device-simulator.log: \"cancel -- digitizer did disappear\" with the touch still down), not because of the app — re-running it alone."
  else
    echo "::warning title=E2E driver retry::$name failed with a driver/transport error in the suite run, not an app assertion — re-running it alone on a fresh driver."
  fi
  retried+=("$name")
  log="$OUT_DIR/$name.retry.log"
  rm -f "$OUT_DIR/$name.retry.xml"
  echo "::group::$name (isolated re-run)"
  maestro test \
    --debug-output "$OUT_DIR/$name.retry-debug" --flatten-debug-output \
    --format junit --output "$OUT_DIR/$name.retry.xml" \
    "$flow" 2>&1 | tee "$log"
  status=${PIPESTATUS[0]}
  echo "::endgroup::"
  if [ "$status" -eq 0 ]; then
    echo "PASS $name (isolated re-run)"
    continue
  fi
  screenshot "$OUT_DIR/$name.retry.png"
  evidence=("$log")
  [ -f "$OUT_DIR/$name.retry.xml" ] && evidence+=("$OUT_DIR/$name.retry.xml")
  if grep -Eq "$INFRA_RE" "${evidence[@]}" && ! grep -Eq "$APP_RE" "${evidence[@]}"; then
    driver_down="$log"
  fi
  echo "::error title=E2E flow failed::$name failed its isolated re-run. See $log."
  failed+=("$name")
done < "$classified"

echo
if [ ! -s "$classified" ]; then
  echo "::error::maestro exited $suite_status but reported no failed flow — see $OUT_DIR/suite.log."
  exit 1
fi
echo "E2E summary: ${#failed[@]} failed, ${#retried[@]} re-run after a driver error or a lost touch."
[ ${#retried[@]} -gt 0 ] && echo "Re-run: ${retried[*]}"
if [ ${#failed[@]} -gt 0 ]; then
  echo "Failed: ${failed[*]}"
  exit 1
fi
exit 0

#!/bin/bash
# Records the app's E2E trace (src/services/trace.ts) on CI, so dead taps say
# where they went.
#
#   scripts/app-trace.sh start <dir>   before the app runs
#   scripts/app-trace.sh stop <dir>    after: leaves <dir>/trace.txt
#
# iOS keeps info lines only in memory, so start persists and streams them. stop
# falls back to the persisted log. Never fails: empty just warns.
set -uo pipefail

mode="${1:-}"
dir="${2:-}"
if [ -z "$dir" ] || { [ "$mode" != start ] && [ "$mode" != stop ]; }; then
  echo "usage: scripts/app-trace.sh start|stop <dir>" >&2
  exit 2
fi
predicate='subsystem == "com.facebook.react.log" AND eventMessage CONTAINS "[sift-trace]"'
pidfile="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/sift-trace-stream.pid"
# Start time, so stop reads only its own lines (screenshots then GIFs).
startfile="${pidfile%.pid}.start"
mkdir -p "$dir"

if [ "$mode" = start ]; then
  xcrun simctl spawn booted log config --subsystem com.facebook.react.log \
    --mode "level:info,persist:info" || true
  date '+%Y-%m-%d %H:%M:%S' > "$startfile"
  nohup xcrun simctl spawn booted log stream --level info --style compact \
    --predicate "$predicate" > "$dir/trace.txt" 2> "$dir/trace-stream.err" &
  echo $! > "$pidfile"
  exit 0
fi

pid=$(cat "$pidfile" 2>/dev/null || true)
if [ -n "$pid" ]; then
  # INT flushes; TERM ends it, as background scripts may ignore INT. No wait
  # (jbhirsh/ci#58): log show persists everything and the longer file wins.
  kill -INT "$pid" 2>/dev/null || true
  kill "$pid" 2>/dev/null || true
fi
rm -f "$pidfile"
since=$(cat "$startfile" 2>/dev/null || true)
if [ -n "$since" ]; then range=(--start "$since"); else range=(--last 60m); fi
xcrun simctl spawn booted log show --info --style compact "${range[@]}" \
  --predicate "$predicate" > "$dir/trace-persisted.txt" 2>/dev/null || true
# Trace lines only: log's own header quotes the predicate.
streamed=$(grep -c '\[sift-trace\] #' "$dir/trace.txt" 2>/dev/null || true)
persisted=$(grep -c '\[sift-trace\] #' "$dir/trace-persisted.txt" 2>/dev/null || true)
echo "Trace lines: ${streamed:-0} streamed, ${persisted:-0} persisted"
if [ "${persisted:-0}" -gt "${streamed:-0}" ]; then
  cp "$dir/trace-persisted.txt" "$dir/trace.txt"
fi
if [ "${streamed:-0}" -eq 0 ] && [ "${persisted:-0}" -eq 0 ]; then
  echo "::warning::The app's E2E trace came out empty. See $dir/trace-stream.err."
fi
exit 0

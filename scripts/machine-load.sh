#!/bin/bash
# Samples load every 10 s into <dir>:
#
#     machine-load.txt    15 busiest processes, paths (ps %CPU decays over ~1 min)
#     machine-memory.txt  vm_stat: swapping looks idle otherwise
#     machine-disk.txt    iostat per disk
#     machine-cpu.csv     time,load,busy rows
#
# No top: on #215 it was among the busiest.
#
#     scripts/machine-load.sh <dir>            samplers run on
#     scripts/machine-load.sh --cpu-row [<s>]  one row over <s> seconds (1)
#     scripts/machine-load.sh --wait-quiet <busy> <quiet> <max>
#         waits for CPU under <busy>% for <quiet> s, at most <max> s
#
# Never fails the job.
set -uo pipefail

# iostat's second report (the first is since boot) ends "us sy id" and load.
# Busy is 100 minus idle. wait_quiet uses 5 s, ignoring spikes.
cpu_row() {
  local row
  row=$(iostat -c 2 -w "${1:-1}" | tail -1 | awk '
    NF >= 6 && $(NF - 3) ~ /^[0-9.]+$/ && $(NF - 2) ~ /^[0-9.]+$/ {
      printf "%s,%.1f", $(NF - 2), 100 - $(NF - 3)
    }')
  [ -n "$row" ] || return 1
  echo "$(date +%s),$row"
}

if [ "${1:-}" = --cpu-row ]; then
  cpu_row "${2:-1}"
  exit
fi

# Waits until CPU stays under <busy>% for <quiet> s (5 s samples), at most
# <max>. Measured, never a fixed wait (jbhirsh/ci#58). Prints progress to
# stderr, the result to stdout. Exits 0 quiet, 1 timeout, 2 unreadable CPU, 3
# usage.
wait_quiet() {
  local busy_max=$1 quiet_for=$2 max=$3 sample=5
  local start=$SECONDS logged=$SECONDS quiet_from='' row busy sampled_from now quiet
  while :; do
    sampled_from=$SECONDS
    row=$(cpu_row "$sample") || {
      echo "Couldn't read the CPU (iostat)."
      return 2
    }
    busy=${row##*,}
    if awk -v b="$busy" -v q="$busy_max" 'BEGIN { exit !(b + 0 < q + 0) }'; then
      quiet_from=${quiet_from:-$sampled_from}
    else
      quiet_from=''
    fi
    now=$SECONDS
    quiet=0
    [ -z "$quiet_from" ] || quiet=$((now - quiet_from))
    if [ "$quiet" -ge "$quiet_for" ]; then
      echo "Quiet after $((now - start)) s (CPU under ${busy_max}% for ${quiet_for} s)"
      return 0
    fi
    if [ $((now - start)) -ge "$max" ]; then
      echo "Not quiet after $((now - start)) s (the cap): ${busy}% busy, quiet for ${quiet} s"
      return 1
    fi
    if [ $((now - logged)) -ge 60 ]; then
      echo "$(((now - start) / 60)) min: ${busy}% busy, quiet for ${quiet} s" >&2
      logged=$now
    fi
  done
}

if [ "${1:-}" = --wait-quiet ]; then
  if [ $# -ne 4 ]; then
    echo 'usage: scripts/machine-load.sh --wait-quiet <busy %> <quiet s> <max s>' >&2
    exit 3
  fi
  wait_quiet "$2" "$3" "$4"
  exit
fi

dir="${1:?usage: scripts/machine-load.sh <dir>}"
mkdir -p "$dir"
nohup bash -c 'while :; do date "+%H:%M:%S"; ps -Aro pcpu,pid,rss,comm | head -16; echo; sleep 10; done' \
  > "$dir/machine-load.txt" 2>&1 &
nohup vm_stat 10 > "$dir/machine-memory.txt" 2>&1 &
nohup iostat -w 10 > "$dir/machine-disk.txt" 2>&1 &
# Each row takes iostat a second, so this samples every 10 s or so.
echo 'time,load,busy' > "$dir/machine-cpu.csv"
nohup bash -c 'while :; do "$0" --cpu-row; sleep 9; done' "$0" \
  >> "$dir/machine-cpu.csv" 2>/dev/null &
echo "Sampling the machine's load every 10 s into $dir/machine-{load,memory,disk}.txt and machine-cpu.csv"
exit 0

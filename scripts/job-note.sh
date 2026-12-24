#!/bin/bash
# Adds a label and value to a job's notes JSON, shown in the job report's
# Environment section (jbhirsh/ci's job-summary).
#
#   scripts/job-note.sh <file> <label> <value>
#
# A note that can't be written never fails the job.
set -uo pipefail

file="${1:?usage: scripts/job-note.sh <file> <label> <value>}"
label="${2:?usage: scripts/job-note.sh <file> <label> <value>}"
value="${3-}"
[ -s "$file" ] || echo '{}' > "$file" 2>/dev/null
jq --arg k "$label" --arg v "$value" '. + {($k): $v}' "$file" > "$file.tmp" 2>/dev/null \
  && mv "$file.tmp" "$file" || rm -f "$file.tmp"
exit 0

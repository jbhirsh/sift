#!/bin/bash
# Pre-push gate: unit coverage must meet jest.config.js thresholds. Run by
# .githooks/pre-push (enabled by package.json "prepare"), not pre-commit, to
# keep commits quick.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
exec npx jest --coverage --silent

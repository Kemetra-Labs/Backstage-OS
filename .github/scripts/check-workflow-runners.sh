#!/usr/bin/env bash
# Static check (docs/CI-DEPOT-RUNNERS.md): ci.yml runs only on GitHub-hosted runners. Every pull request can edit ci.yml,
# so it must never name a Depot (or any other self-hosted) label, on any ref. Fails if:
#   - any `runs-on:` line is not exactly `runs-on: ubuntu-latest` (expressions, matrices and lists are refused too);
#   - any non-comment line names a `depot-` runner label.
# Usage: bash .github/scripts/check-workflow-runners.sh [workflow-file]   (default .github/workflows/ci.yml)
set -uo pipefail

check() {
  local file="$1" status=0 bad
  [[ -f "$file" ]] || { echo "check-workflow-runners: FAIL: $file not found" >&2; return 1; }
  grep -qE '^[[:space:]]*runs-on:' "$file" || { echo "check-workflow-runners: FAIL: no runs-on line in $file" >&2; return 1; }
  bad="$(grep -nE '^[[:space:]]*runs-on:' "$file" | grep -vE ':[[:space:]]*runs-on: ubuntu-latest[[:space:]]*$')"
  [[ -z "$bad" ]] || { echo "check-workflow-runners: FAIL: runs-on other than ubuntu-latest in $file:" >&2; echo "$bad" >&2; status=1; }
  bad="$(grep -nE 'depot-(ubuntu|windows|macos)' "$file" | grep -vE '^[0-9]+:[[:space:]]*#')"
  [[ -z "$bad" ]] || { echo "check-workflow-runners: FAIL: Depot runner label in $file:" >&2; echo "$bad" >&2; status=1; }
  return "$status"
}

# Self-test: the matcher must refuse the shapes that once routed main to Depot, and accept the plain label.
TMP="$(mktemp)"; trap 'rm -f "$TMP"' EXIT
for sample in \
  "    runs-on: \${{ github.ref == 'refs/heads/main' && 'depot-ubuntu-24.04-4' || 'ubuntu-latest' }}" \
  "    runs-on: depot-ubuntu-24.04-4" \
  "    runs-on: \${{ matrix.runner }}" \
  "    runs-on: [self-hosted, linux]" \
  "      runner: depot-ubuntu-24.04-4" \
  "    steps: []"; do
  printf 'jobs:\n  x:\n%s\n' "$sample" >"$TMP"
  if check "$TMP" 2>/dev/null; then echo "check-workflow-runners: FAIL: self-test accepted: $sample" >&2; exit 1; fi
done
printf 'jobs:\n  x:\n    # depot-ubuntu-24.04-4 in a comment is fine\n    runs-on: ubuntu-latest\n' >"$TMP"
check "$TMP" || { echo "check-workflow-runners: FAIL: self-test refused a plain ubuntu-latest job" >&2; exit 1; }

check "${1:-.github/workflows/ci.yml}" || exit 1
echo "check-workflow-runners: ci.yml uses only ubuntu-latest"

#!/usr/bin/env bash
# Static check (docs/CI-DEPOT-RUNNERS.md): ci.yml runs only on GitHub-hosted runners, and no workflow names a Depot label.
# It catches accidents, not attackers: a pull request can edit this script too, so the Depot runner-group workflow pin
# stays the security barrier. Fails if:
#   - any non-comment line of ci.yml mentioning `runs-on` is not exactly `runs-on: ubuntu-latest` (expressions, matrices,
#     lists, flow mappings and quoted keys are refused), or ci.yml has no `runs-on` line at all;
#   - any non-comment line of any workflow file names a `depot-` runner label.
# Usage: bash .github/scripts/check-workflow-runners.sh [ci-workflow-file [workflow-dir]]
set -uo pipefail

noncomment() { grep -nE "$1" "$2" | grep -vE '^[0-9]+:[[:space:]]*#'; }

check_ci() {
  local file="$1" status=0 bad
  [[ -f "$file" ]] || { echo "check-workflow-runners: FAIL: $file not found" >&2; return 1; }
  [[ -n "$(noncomment 'runs-on' "$file")" ]] || { echo "check-workflow-runners: FAIL: no runs-on line in $file" >&2; return 1; }
  bad="$(noncomment 'runs-on' "$file" | grep -vE '^[0-9]+:[[:space:]]*runs-on: ubuntu-latest[[:space:]]*$')"
  [[ -z "$bad" ]] || { echo "check-workflow-runners: FAIL: runs-on other than ubuntu-latest in $file:" >&2; echo "$bad" >&2; status=1; }
  return "$status"
}

check_depot() {
  local status=0 file bad
  for file in "$@"; do
    [[ -f "$file" ]] || continue
    bad="$(noncomment 'depot-(ubuntu|windows|macos)' "$file")"
    [[ -z "$bad" ]] || { echo "check-workflow-runners: FAIL: Depot runner label in $file:" >&2; echo "$bad" >&2; status=1; }
  done
  return "$status"
}

# Self-test: refuse the shapes that once routed main to Depot (and their YAML variants); accept the plain label.
TMP="$(mktemp)"; trap 'rm -f "$TMP"' EXIT
for sample in \
  "    runs-on: \${{ github.ref == 'refs/heads/main' && 'depot-ubuntu-24.04-4' || 'ubuntu-latest' }}" \
  "    runs-on: depot-ubuntu-24.04-4" \
  "    runs-on: \${{ matrix.runner }}" \
  "    runs-on: [self-hosted, linux]" \
  "  y: { runs-on: \"\${{ vars.R }}\", steps: [] }" \
  "    \"runs-on\": \${{ vars.R }}" \
  "    steps: []"; do
  printf 'jobs:\n  x:\n%s\n' "$sample" >"$TMP"
  if check_ci "$TMP" 2>/dev/null; then echo "check-workflow-runners: FAIL: self-test accepted: $sample" >&2; exit 1; fi
done
printf 'jobs:\n  x:\n    runs-on: ubuntu-latest\n    env: { R: depot-ubuntu-24.04-4 }\n' >"$TMP"
if check_depot "$TMP" 2>/dev/null; then echo "check-workflow-runners: FAIL: self-test accepted a Depot label" >&2; exit 1; fi
printf 'jobs:\n  x:\n    # depot-ubuntu-24.04-4 and runs-on in a comment are fine\n    runs-on: ubuntu-latest\n' >"$TMP"
{ check_ci "$TMP" && check_depot "$TMP"; } || { echo "check-workflow-runners: FAIL: self-test refused a plain ubuntu-latest job" >&2; exit 1; }

CI="${1:-.github/workflows/ci.yml}"; DIR="${2:-.github/workflows}"
shopt -s nullglob
STATUS=0
check_ci "$CI" || STATUS=1
check_depot "$DIR"/*.yml "$DIR"/*.yaml || STATUS=1
[[ "$STATUS" -eq 0 ]] || exit 1
echo "check-workflow-runners: ci.yml uses only ubuntu-latest; no workflow names a Depot label"

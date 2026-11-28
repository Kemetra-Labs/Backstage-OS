#!/usr/bin/env bash
# Static check (docs/CI-DEPOT-RUNNERS.md). It catches accidents, not attackers: a pull request can edit this script too, so
# the Depot runner-group workflow pin stays the security barrier. Fails if:
#   - ci.yml: any non-comment line mentioning `runs-on` is not exactly `runs-on: ubuntu-latest` (expressions, matrices,
#     lists, flow mappings and quoted keys are refused), or ci.yml has no `runs-on` line at all;
#   - any workflow other than ci-depot-pr.yml names a `depot-` runner label on a non-comment line;
#   - ci-depot-pr.yml (if present):
#       - lacks workflow-level `permissions: {}` or `cache-mode: none`, or sets another cache-mode;
#       - has a `runs-on` other than exactly ubuntu-latest or depot-ubuntu-24.04-4;
#       - has a Depot job without `needs.admit.outputs.admitted == 'true'` in its `if:`;
#       - uses `cache:`, actions/cache, `secrets.`, pull_request_target, or setup-node other than @v4 (v5 caches by default);
#       - has a checkout without `persist-credentials: false`.
# Usage: bash .github/scripts/check-workflow-runners.sh [ci-workflow-file [workflow-dir]]
set -uo pipefail

noncomment() { grep -nE "$1" "$2" | grep -vE '^[0-9]+:[[:space:]]*#'; }
say() { echo "check-workflow-runners: FAIL: $*" >&2; }

check_ci() {
  local file="$1" status=0 bad
  [[ -f "$file" ]] || { say "$file not found"; return 1; }
  [[ -n "$(noncomment 'runs-on' "$file")" ]] || { say "no runs-on line in $file"; return 1; }
  bad="$(noncomment 'runs-on' "$file" | grep -vE '^[0-9]+:[[:space:]]*runs-on: ubuntu-latest[[:space:]]*$')"
  [[ -z "$bad" ]] || { say "runs-on other than ubuntu-latest in $file:"; echo "$bad" >&2; status=1; }
  return "$status"
}

check_depot() {
  local status=0 file bad
  for file in "$@"; do
    [[ -f "$file" ]] || continue
    bad="$(noncomment 'depot-(ubuntu|windows|macos)' "$file")"
    [[ -z "$bad" ]] || { say "Depot runner label in $file:"; echo "$bad" >&2; status=1; }
  done
  return "$status"
}

check_depot_pr() {
  local file="$1" status=0 bad n_co n_pc
  grep -qE '^permissions: \{\}[[:space:]]*$' "$file" || { say "$file: no workflow-level permissions: {}"; status=1; }
  grep -qE '^cache-mode: none[[:space:]]*$' "$file" || { say "$file: no workflow-level cache-mode: none"; status=1; }
  bad="$(noncomment 'cache-mode:' "$file" | grep -vE '^[0-9]+:cache-mode: none[[:space:]]*$')"
  [[ -z "$bad" ]] || { say "$file: cache-mode other than none:"; echo "$bad" >&2; status=1; }
  bad="$(noncomment 'runs-on' "$file" | grep -vE '^[0-9]+:[[:space:]]*runs-on: (ubuntu-latest|depot-ubuntu-24\.04-4)[[:space:]]*$')"
  [[ -z "$bad" ]] || { say "$file: runs-on other than ubuntu-latest or depot-ubuntu-24.04-4:"; echo "$bad" >&2; status=1; }
  bad="$(noncomment '(^|[^a-z-])cache:|actions/cache|secrets\.|pull_request_target' "$file")"
  [[ -z "$bad" ]] || { say "$file: cache, secrets or pull_request_target:"; echo "$bad" >&2; status=1; }
  bad="$(noncomment 'actions/setup-node@' "$file" | grep -vE 'actions/setup-node@v4[[:space:]]*$')"
  [[ -z "$bad" ]] || { say "$file: setup-node other than @v4:"; echo "$bad" >&2; status=1; }
  n_co="$(noncomment 'actions/checkout@' "$file" | wc -l)"
  n_pc="$(noncomment 'persist-credentials: false' "$file" | wc -l)"
  [[ "$n_co" -eq "$n_pc" ]] || { say "$file: $n_co checkouts but $n_pc persist-credentials: false"; status=1; }
  # Per job (two-space keys under jobs:): a Depot runs-on needs the admit gate in the job's if:.
  bad="$(awk '
    /^jobs:/ { j = 1; next }
    j && /^  [A-Za-z0-9_-]+:/ { if (cur != "" && dep && !adm) print cur; cur = $1; dep = 0; adm = 0; next }
    j && /^    runs-on: depot-/ { dep = 1 }
    j && /^    if: .*needs\.admit\.outputs\.admitted == '\''true'\''/ { adm = 1 }
    END { if (cur != "" && dep && !adm) print cur }' "$file")"
  [[ -z "$bad" ]] || { say "$file: Depot job without the admit gate: $bad"; status=1; }
  return "$status"
}

# Self-test: each rule refuses what it is for and accepts the plain form.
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
  if check_ci "$TMP" 2>/dev/null; then say "self-test accepted: $sample"; exit 1; fi
done
printf 'jobs:\n  x:\n    runs-on: ubuntu-latest\n    env: { R: depot-ubuntu-24.04-4 }\n' >"$TMP"
if check_depot "$TMP" 2>/dev/null; then say "self-test accepted a Depot label"; exit 1; fi
printf 'jobs:\n  x:\n    # depot-ubuntu-24.04-4 and runs-on in a comment are fine\n    runs-on: ubuntu-latest\n' >"$TMP"
{ check_ci "$TMP" && check_depot "$TMP"; } || { say "self-test refused a plain ubuntu-latest job"; exit 1; }

GOOD_PR='permissions: {}
cache-mode: none
jobs:
  admit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
  t:
    needs: admit
    if: needs.admit.outputs.admitted == '"'true'"' && needs.admit.outputs.app_e2e == '"'true'"'
    runs-on: depot-ubuntu-24.04-4
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - uses: actions/setup-node@v4'
printf '%s\n' "$GOOD_PR" >"$TMP"
check_depot_pr "$TMP" || { say "self-test refused a well-formed ci-depot-pr.yml"; exit 1; }
for mutation in \
  's/^permissions: {}$/permissions: { contents: read }/' \
  's/^cache-mode: none$/cache-mode: read/' \
  's/^cache-mode: none$//' \
  's/    if: needs.admit.outputs.admitted .*/    if: always()/' \
  's/depot-ubuntu-24.04-4/depot-ubuntu-24.04-8/' \
  's/setup-node@v4/setup-node@v5/' \
  's/          persist-credentials: false//' \
  's|      - uses: actions/setup-node@v4|      - uses: actions/setup-node@v4\n        with: { cache: npm }|' \
  's|      - uses: actions/setup-node@v4|      - uses: actions/cache@v4|' \
  's|      - uses: actions/setup-node@v4|      - run: echo ${{ secrets.X }}|'; do
  printf '%s\n' "$GOOD_PR" | sed "$mutation" >"$TMP"
  if check_depot_pr "$TMP" 2>/dev/null; then say "self-test accepted ci-depot-pr.yml mutation: $mutation"; exit 1; fi
done

CI="${1:-.github/workflows/ci.yml}"; DIR="${2:-.github/workflows}"
shopt -s nullglob
STATUS=0
check_ci "$CI" || STATUS=1
OTHERS=()
for f in "$DIR"/*.yml "$DIR"/*.yaml; do [[ "$(basename "$f")" == "ci-depot-pr.yml" ]] || OTHERS+=("$f"); done
check_depot "${OTHERS[@]}" || STATUS=1
if [[ -f "$DIR/ci-depot-pr.yml" ]]; then check_depot_pr "$DIR/ci-depot-pr.yml" || STATUS=1; fi
[[ "$STATUS" -eq 0 ]] || exit 1
echo "check-workflow-runners: ci.yml uses only ubuntu-latest; Depot labels only in a gated, cache-free ci-depot-pr.yml"

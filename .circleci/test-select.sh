#!/usr/bin/env bash
# Tests for select.mjs (BACK-221): CircleCI continues with the heavy suite only for executor=circleci and a change Smart CI selects
# app_e2e for, with the committed sizing validated. Throwaway git repositories, the real classifier, dry run (no network).
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
PASSED=0 FAILED=0
cfg() { # cfg <executor> [resource class] [workers] [chromium nodes] [webkit nodes]
  printf '{"executor":"%s","browser_resource_class":"%s","workers":%s,"nodes":{"chromium":%s,"webkit":%s},"allowed_skips":{"chromium":[],"webkit":[["a.spec.ts","r"]]}}' \
    "$1" "${2:-large}" "${3:-1}" "${4:-2}" "${5:-5}" > "$T/config.json"; }
repo() { # repo <file changed on the branch>: main with one commit, branch `feature` changing one file
  rm -rf "$T/r" && mkdir -p "$T/r/.circleci" "$T/r/app/src/live" "$T/r/server/src/auth" "$T/r/docs/qa" && cd "$T/r" || exit 1
  git init -q -b main && git config user.email ci@example.invalid && git config user.name ci && git config commit.gpgsign false
  for f in app/src/live/http.ts server/src/auth/session.ts docs/qa/report.md; do echo seed > "$f"; done
  cp "$ROOT/.circleci/heavy.yml" .circleci/heavy.yml
  git add -A && git commit -qm base && BASE="$(git rev-parse HEAD)"
  git checkout -qb feature && echo x >> "$1" && git commit -qam change
}
run() { # run <want: continue|stop|fail> <label> <branch> [extra env...]
  local want="$1" label="$2" branch="$3"; shift 3
  out="$(cd "$T/r" && env HEAVY_CONFIG="$T/config.json" CLASSIFIER="$ROOT/.github/scripts/classify-changes.sh" SELECT_BASE_REF=main \
    SELECT_DRY_RUN=1 CIRCLE_BRANCH="$branch" "$@" node "$HERE/select.mjs" 2>&1)"; rc=$?
  local got=stop
  [[ $rc -ne 0 ]] && got=fail
  [[ $rc -eq 0 && "$out" == *"CONTINUE "* ]] && got=continue
  if [[ "$got" == "$want" ]]; then PASSED=$((PASSED+1)); else FAILED=$((FAILED+1)); echo "FAIL [$label]: want $want got $got: $out"; fi
}
repo app/src/live/http.ts
cfg native;   run stop "native: CircleCI does nothing, even for an app change" feature
cfg circleci; run continue "circleci + app change: heavy suite" feature
[[ "$out" == *'CONTINUE {"browser-resource-class":"large","workers":1,"chromium-nodes":2,"webkit-nodes":5}'* ]] && PASSED=$((PASSED+1)) || { FAILED=$((FAILED+1)); echo "FAIL [proven defaults passed as parameters]: $out"; }
cfg circleci xlarge 2 3 6; run continue "circleci + custom sizing" feature
[[ "$out" == *'CONTINUE {"browser-resource-class":"xlarge","workers":2,"chromium-nodes":3,"webkit-nodes":6}'* ]] && PASSED=$((PASSED+1)) || { FAILED=$((FAILED+1)); echo "FAIL [custom sizing passed as parameters]: $out"; }
repo server/src/auth/session.ts
cfg circleci; run stop "circleci + server-only change: Smart CI skips the browser suite" feature
repo docs/qa/report.md
cfg circleci; run stop "circleci + docs-only change" feature
# the default branch diffs against the previous revision; without one it is a full run (a superset of GitLab's selection)
repo docs/qa/report.md
(cd "$T/r" && git checkout -q main && git merge -q --ff-only feature)
cfg circleci; run stop "main, docs-only push since the previous revision" main BASE_REVISION="$BASE"
cfg circleci; run continue "main, no previous revision: full run" main BASE_REVISION=
cfg circleci; run continue "main, malformed previous revision: full run" main BASE_REVISION=xyz
# fail closed on a bad committed configuration
repo app/src/live/http.ts
for bad in "CircleCI" "circleci-advisory" ""; do cfg "$bad"; run fail "executor '$bad'" feature; done
cfg circleci small;      run fail "resource class small" feature
cfg circleci large 0;    run fail "workers 0" feature
cfg circleci large 9;    run fail "workers 9" feature
cfg circleci large 1 0;  run fail "chromium nodes 0" feature
cfg circleci large 1 2 11; run fail "webkit nodes 11" feature
cfg circleci large '"1"'; run fail "workers as a string" feature
cfg circleci; sed -i 's/"allowed_skips".*/"allowed_skips":{}}/' "$T/config.json"; run fail "allowed_skips missing" feature
echo '{' > "$T/config.json"; run fail "unreadable configuration" feature
cfg circleci; run fail "no branch" ""
# without the dry run and without a continuation key it stops before any request
cfg circleci; run fail "no continuation key" feature SELECT_DRY_RUN=0 CIRCLE_CONTINUATION_KEY=
echo "test-select: $PASSED passed, $FAILED failed"
[[ "$FAILED" -eq 0 ]]

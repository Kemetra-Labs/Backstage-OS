#!/usr/bin/env bash
# Tests for depot-trust.sh (pr mode, in throwaway git repos) and depot-result.sh (evaluate mode, on fixture snapshots).
# Usage: bash .github/scripts/test-depot.sh   (exit 0 = all cases pass)
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PASS=0
FAIL=0
ok() { PASS=$((PASS + 1)); }
bad() { FAIL=$((FAIL + 1)); echo "FAIL: $*" >&2; }

# --- depot-trust.sh pr --------------------------------------------------------------------------------------------
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
export GIT_CONFIG_GLOBAL="$TMP/gitconfig" GIT_CONFIG_NOSYSTEM=1
printf '[user]\n\tname = t\n\temail = t@example.invalid\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n' >"$GIT_CONFIG_GLOBAL"
REPO_DIR="$TMP/repo"
git init -q "$REPO_DIR"
(
  cd "$REPO_DIR" || exit 1
  mkdir -p app .github/workflows && echo a >app/a.ts && echo w >.github/workflows/ci.yml
  git add -A && git commit -qm base && git tag base
  echo b >>app/a.ts && git commit -qam app && git tag app
  echo w2 >>.github/workflows/ci.yml && git commit -qam gh && git tag gh
)

trust() { # trust <want> <name> <base> <head> [VAR=value ...]
  local want="$1" name="$2" base="$3" head="$4" got; shift 4
  got="$(cd "$REPO_DIR" && env SWITCH=on EVENT=pull_request REPO=o/r HEAD_REPO=o/r ACTOR=alice TRIGGERING_ACTOR=alice "$@" \
    bash "$HERE/depot-trust.sh" pr "$base" "$head" | sed -n 's/^trusted=//p')"
  [[ "$got" == "$want" ]] && ok || bad "trust: $name: want $want got '$got'"
}
trust true  "same-repo app change"            base app
trust false "switch unset"                    base app SWITCH=
trust false "switch off"                      base app SWITCH=off
trust false "push event"                      base app EVENT=push
trust false "fork"                            base app HEAD_REPO=someone/r
trust false "empty head repo"                 base app HEAD_REPO=
trust false "bot actor"                       base app ACTOR='dependabot[bot]'
trust false "bot triggering actor"            base app TRIGGERING_ACTOR='github-actions[bot]'
trust false "empty actor"                     base app ACTOR=
trust false "Copilot agent"                   base app TRIGGERING_ACTOR=Copilot
trust false ".github/ changed"                app  gh
trust false ".github/ changed among others"   base gh
trust false "unknown base"                    deadbeef app
trust false "no base"                         ''   app
mode="$(cd "$REPO_DIR" && bash "$HERE/depot-trust.sh" bogus | sed -n 's/^trusted=//p')"
[[ "$mode" == false ]] && ok || bad "trust: unknown mode must refuse"
mode="$(cd "$REPO_DIR" && env SWITCH=on EVENT=pull_request REPO=o/r HEAD_REPO=o/r ACTOR=a TRIGGERING_ACTOR=a WF_PATH=.github/workflows/other.yml PRS='[{"number":1,"base":{"ref":"main"}}]' DEFAULT_BRANCH=main \
  bash "$HERE/depot-trust.sh" admit | sed -n 's/^admitted=//p')"
[[ "$mode" == false ]] && ok || bad "admit: another workflow must refuse"
mode="$(cd "$REPO_DIR" && env SWITCH=on EVENT=pull_request REPO=o/r HEAD_REPO=o/r ACTOR=a TRIGGERING_ACTOR=a WF_PATH=.github/workflows/ci.yml PRS='[{"number":"1; x","base":{"ref":"main"}}]' DEFAULT_BRANCH=main \
  bash "$HERE/depot-trust.sh" admit | sed -n 's/^admitted=//p')"
[[ "$mode" == false ]] && ok || bad "admit: a non-numeric PR must refuse"
for prs in '[]' '[{"number":1,"base":{"ref":"release"}}]' '[{"number":1,"base":{"ref":"main"}},{"number":2,"base":{"ref":"main"}}]' 'not json'; do
  mode="$(cd "$REPO_DIR" && env SWITCH=on EVENT=pull_request REPO=o/r HEAD_REPO=o/r ACTOR=a TRIGGERING_ACTOR=a \
    WF_PATH=.github/workflows/ci.yml PRS="$prs" DEFAULT_BRANCH=main bash "$HERE/depot-trust.sh" admit | sed -n 's/^trust_reason=//p')"
  [[ "$mode" == "not exactly one pull request against main" ]] && ok || bad "admit: PRS $prs must refuse, got '$mode'"
done

# --- depot-result.sh evaluate -------------------------------------------------------------------------------------
SHA=1111111111111111111111111111111111111111
OTHER=2222222222222222222222222222222222222222
NOW_TS=1800000000
T0="$(date -u -d "@$((NOW_TS - 60))" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -r "$((NOW_TS - 60))" +%Y-%m-%dT%H:%M:%SZ)"
TOLD="$(date -u -d "@$((NOW_TS - 900))" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -r "$((NOW_TS - 900))" +%Y-%m-%dT%H:%M:%SZ)"
APP_JOBS=("Depot app e2e (chromium) 1/2" "Depot app e2e (chromium) 2/2" "Depot app e2e (webkit) 1/3" "Depot app e2e (webkit) 2/3" "Depot app e2e (webkit) 3/3")
SRV_JOB="Depot server (Node 24)"

# The shape the jobs API returns: started_at equals created_at until a job starts, and a failed job lists the failed step.
# job <name> <status> <conclusion|null> [created_at] [failed-step: test|install] [attempt]
job() {
  local c="$3" created="${4:-$T0}" steps='[]' test_step
  case "$1" in "Depot server"*) test_step="Server typecheck and tests (Node 24)" ;; *) test_step="Run app Playwright tests (x 1/2)" ;; esac
  if [[ "$c" == failure ]]; then
    if [[ "${5:-test}" == install ]]; then steps='[{"name":"Install app dependencies","conclusion":"failure"}]'
    else steps="[{\"name\":\"Install app dependencies\",\"conclusion\":\"success\"},{\"name\":\"$test_step\",\"conclusion\":\"failure\"}]"; fi
  fi
  [[ "$c" == null ]] || c="\"$c\""
  printf '{"name":"%s","status":"%s","conclusion":%s,"created_at":"%s","started_at":"%s","run_attempt":%s,"steps":%s}' \
    "$1" "$2" "$c" "$created" "$created" "${6:-1}" "$steps"
}
all_jobs() { # all_jobs <app-conclusion> <srv-conclusion> [sha]
  local sha="${3:-$SHA}" out n
  out="$(job admit completed success)"
  for n in "${APP_JOBS[@]}"; do out="$out,$(job "$n @ $sha" completed "$1")"; done
  out="$out,$(job "$SRV_JOB @ $sha" completed "$2")"
  echo "$out"
}
RUN_DONE='[{"id":1,"status":"completed","conclusion":"success"}]'
RUN_GOING='[{"id":1,"status":"in_progress","conclusion":null}]'

verdict() { # verdict <name> <want "final app srv any"> <want_app> <want_srv> <runs> <jobs> [elapsed]
  local name="$1" want="$2" got
  got="$(printf '{"runs":%s,"jobs":[%s]}' "$5" "$6" \
    | SHA="$SHA" WANT_APP="$3" WANT_SRV="$4" NOW="$NOW_TS" ELAPSED="${7:-60}" bash "$HERE/depot-result.sh" evaluate \
    | sed -n 's/^\(final\|app_e2e\|server\|any_failure\)=//p' | tr '\n' ' ' | sed 's/ $//')"
  [[ "$got" == "$want" ]] && ok || bad "result: $name: want '$want' got '$got'"
}

verdict "all green"                      "true success success false"      true true  "$RUN_DONE" "$(all_jobs success success)"
verdict "app only, server not selected"  "true success none false"         true false "$RUN_DONE" "$(all_jobs success skipped)"
verdict "server red, app green"          "true success failure true"       true true  "$RUN_DONE" "$(all_jobs success failure)"
verdict "app red"                        "true failure success true"       true true  "$RUN_DONE" "$(all_jobs failure success)"
verdict "no run yet, inside grace"       "false pending pending false"     true true  '[]' ""
verdict "no run after 3 min"             "true unavailable unavailable false" true true '[]' "" 200
verdict "two matching runs"              "true unavailable unavailable false" true true \
  '[{"id":1,"status":"completed","conclusion":"success"},{"id":2,"status":"completed","conclusion":"success"}]' "$(all_jobs success success)"
verdict "admit failed"                   "true unavailable unavailable false" true true "$RUN_DONE" "$(job admit completed failure)"
verdict "admit refused, jobs skipped"    "true unavailable unavailable false" true true "$RUN_DONE" \
  "$(job admit completed success),$(job "Depot app e2e (\${{ matrix.project }}) \${{ matrix.shard }}/\${{ matrix.shards }} @ " completed skipped),$(job "$SRV_JOB @ " completed skipped)"
verdict "another SHA (main moved)"       "true unavailable unavailable false" true true "$RUN_DONE" "$(all_jobs success success "$OTHER")"
verdict "another SHA, but a real failure is not retried away" "true failure unavailable true" true true "$RUN_DONE" \
  "$(all_jobs success success "$OTHER"),$(job "${APP_JOBS[0]} @ $SHA" completed failure)"
verdict "server selected here, skipped there" "true success unavailable false" true true "$RUN_DONE" "$(all_jobs success skipped)"
verdict "extra job ran (server not selected here)" "true unavailable none false" true false "$RUN_DONE" "$(all_jobs success success)"
verdict "a shard cancelled"              "true unavailable success false"  true true  "$RUN_DONE" \
  "$(job admit completed success),$(for n in "${APP_JOBS[@]:1}"; do printf '%s,' "$(job "$n @ $SHA" completed success)"; done)$(job "${APP_JOBS[0]} @ $SHA" completed cancelled),$(job "$SRV_JOB @ $SHA" completed success)"
verdict "a shard missing, run over"      "true unavailable success false"  true true  "$RUN_DONE" \
  "$(job admit completed success),$(for n in "${APP_JOBS[@]:1}"; do printf '%s,' "$(job "$n @ $SHA" completed success)"; done)$(job "$SRV_JOB @ $SHA" completed success)"
verdict "still running"                  "false pending success false"     true true  "$RUN_GOING" \
  "$(job admit completed success),$(for n in "${APP_JOBS[@]:1}"; do printf '%s,' "$(job "$n @ $SHA" completed success)"; done)$(job "${APP_JOBS[0]} @ $SHA" in_progress null),$(job "$SRV_JOB @ $SHA" completed success)"
verdict "queued under 10 min"            "false pending success false"     true true  "$RUN_GOING" \
  "$(job admit completed success),$(for n in "${APP_JOBS[@]:1}"; do printf '%s,' "$(job "$n @ $SHA" completed success)"; done)$(job "${APP_JOBS[0]} @ $SHA" queued null "$T0"),$(job "$SRV_JOB @ $SHA" completed success)"
verdict "queued over 10 min (outage or pin)" "true unavailable success false" true true "$RUN_GOING" \
  "$(job admit completed success),$(for n in "${APP_JOBS[@]:1}"; do printf '%s,' "$(job "$n @ $SHA" completed success)"; done)$(job "${APP_JOBS[0]} @ $SHA" queued null "$TOLD"),$(job "$SRV_JOB @ $SHA" completed success)"
verdict "latest attempt counts"          "true success success false"      true true  "$RUN_DONE" \
  "$(all_jobs success success),$(job "${APP_JOBS[0]} @ $SHA" completed failure "$T0" test 0)"
verdict "waiting over 10 min (pin refuses the job)" "true unavailable success false" true true "$RUN_GOING"   "$(job admit completed success),$(for n in "${APP_JOBS[@]:1}"; do printf '%s,' "$(job "$n @ $SHA" completed success)"; done)$(job "${APP_JOBS[0]} @ $SHA" waiting null "$TOLD"),$(job "$SRV_JOB @ $SHA" completed success)"
verdict "running over 10 min is not queued" "false pending success false" true true "$RUN_GOING"   "$(job admit completed success),$(for n in "${APP_JOBS[@]:1}"; do printf '%s,' "$(job "$n @ $SHA" completed success)"; done)$(job "${APP_JOBS[0]} @ $SHA" in_progress null "$TOLD"),$(job "$SRV_JOB @ $SHA" completed success)"
verdict "install step failed: infrastructure, falls back" "true unavailable success false" true true "$RUN_DONE"   "$(job admit completed success),$(for n in "${APP_JOBS[@]:1}"; do printf '%s,' "$(job "$n @ $SHA" completed success)"; done)$(job "${APP_JOBS[0]} @ $SHA" completed failure "$T0" install),$(job "$SRV_JOB @ $SHA" completed success)"
verdict "server install failed, app green" "true success unavailable false" true true "$RUN_DONE"   "$(job admit completed success),$(for n in "${APP_JOBS[@]}"; do printf '%s,' "$(job "$n @ $SHA" completed success)"; done)$(job "$SRV_JOB @ $SHA" completed failure "$T0" install)"
verdict "a test failure ends the wait, other suite still running" "true failure pending true" true true "$RUN_GOING"   "$(job admit completed success),$(for n in "${APP_JOBS[@]:1}"; do printf '%s,' "$(job "$n @ $SHA" completed success)"; done)$(job "${APP_JOBS[0]} @ $SHA" completed failure),$(job "$SRV_JOB @ $SHA" in_progress null)"
verdict "admit still running"            "false pending pending false"     true true  "$RUN_GOING" "$(job admit in_progress null)"

# poll with malformed inputs never calls the API and reports unavailable.
got="$(SHA=nope RUN_ID=1 RUN_ATTEMPT=1 WANT_APP=true WANT_SRV=true bash "$HERE/depot-result.sh" poll | tr '\n' ' ')"
[[ "$got" == "app_e2e=unavailable server=unavailable any_failure=false reason=malformed inputs " ]] && ok \
  || bad "result: poll with malformed inputs: got '$got'"

# poll against a fake gh: an API error is not "no run" (it stays pending until the deadline); an empty list after the grace is.
FAKEBIN="$TMP/bin"; mkdir -p "$FAKEBIN"
printf '#!/usr/bin/env bash\nexit 1\n' >"$FAKEBIN/gh"; chmod +x "$FAKEBIN/gh"
got="$(PATH="$FAKEBIN:$PATH" SHA="$SHA" REPO=o/r RUN_ID=5 RUN_ATTEMPT=1 WANT_APP=true WANT_SRV=false \
  DEPOT_RESULT_GRACE=-1 DEPOT_RESULT_DEADLINE=1 DEPOT_RESULT_INTERVAL=1 bash "$HERE/depot-result.sh" poll 2>/dev/null | tr '\n' ' ')"
[[ "$got" == "app_e2e=unavailable server=unavailable any_failure=false reason=evaluation failed " ]] && ok \
  || bad "result: poll with failing API: got '$got'"
printf '#!/usr/bin/env bash\necho %s\n' "'{\"workflow_runs\":[]}'" >"$FAKEBIN/gh"
got="$(PATH="$FAKEBIN:$PATH" SHA="$SHA" REPO=o/r RUN_ID=5 RUN_ATTEMPT=1 WANT_APP=true WANT_SRV=false \
  DEPOT_RESULT_GRACE=-1 DEPOT_RESULT_DEADLINE=100 DEPOT_RESULT_INTERVAL=1 bash "$HERE/depot-result.sh" poll 2>/dev/null | tr '\n' ' ')"
[[ "$got" == "app_e2e=unavailable server=none any_failure=false reason=no matching ci-depot-pr run " ]] && ok \
  || bad "result: poll with no matching run: got '$got'"

echo "depot: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]

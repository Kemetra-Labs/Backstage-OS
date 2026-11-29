#!/usr/bin/env bash
# Tests for ci-gate.sh (BACK-93): feed it a synthetic `needs` context and check pass or fail.
# Usage: bash .github/scripts/test-ci-gate.sh   (exit 0 = all cases pass)
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GATE="$HERE/ci-gate.sh"
PASS=0
FAIL=0

# needs_json "<root> <app> <app_e2e> <live_e2e> <server> <g1>" <classify-result> then job=result[:ran] pairs.
# A job given as "name=success" reports ran=true; "name=success:noran" reports no ran output.
# Not delegated by default: DELEGATE=false and a skipped depot-result. Set DELEGATE, DR_RESULT, DR_APP and DR_SRV to change
# that; DR_RESULT=missing leaves depot-result out of needs, DELEGATE=missing leaves delegate out of classify.
# The pilot smoke (BACK-174) defaults to not selected and skipped: PILOT sets the classifier's pilot flag (missing leaves it
# out), PILOT_JOB the pilot-smoke job (same result[:noran] form; missing leaves it out of needs).
needs_json() {
  local flags cres; read -r -a flags <<<"$1"; cres="$2"; shift 2
  local jobs="" pair name rest result ran dr_out del="" pil=""
  [[ "${PILOT_JOB:-skipped}" == "missing" ]] || set -- "$@" "pilot-smoke=${PILOT_JOB:-skipped}"
  for pair in "$@"; do
    name="${pair%%=*}"; rest="${pair#*=}"; result="${rest%%:*}"
    if [[ "$rest" == *":noran" || "$result" != "success" ]]; then ran='{}'; else ran='{"ran":"true"}'; fi
    jobs="$jobs,\"$name\":{\"result\":\"$result\",\"outputs\":$ran}"
  done
  if [[ "${DR_RESULT:-skipped}" != "missing" ]]; then
    dr_out='{}'
    [[ -z "${DR_APP:-}${DR_SRV:-}" ]] || dr_out="{\"app_e2e\":\"${DR_APP:-}\",\"server\":\"${DR_SRV:-}\"}"
    jobs="$jobs,\"depot-result\":{\"result\":\"${DR_RESULT:-skipped}\",\"outputs\":$dr_out}"
  fi
  [[ "${DELEGATE:-false}" == "missing" ]] || del=",\"delegate\":\"${DELEGATE:-false}\""
  [[ "${PILOT:-false}" == "missing" ]] || pil=",\"pilot\":\"${PILOT:-false}\""
  printf '{"classify":{"result":"%s","outputs":{"root":"%s","app":"%s","app_e2e":"%s","live_e2e":"%s","server":"%s","g1":"%s","mode":"x","reason":"x"%s%s}}%s}' \
    "$cres" "${flags[0]}" "${flags[1]}" "${flags[2]}" "${flags[3]}" "${flags[4]}" "${flags[5]}" "$del" "$pil" "$jobs"
}

check() {
  local name="$1" want="$2" json="$3" got
  if NEEDS="$json" bash "$GATE" >/dev/null 2>&1; then got=pass; else got=fail; fi
  if [[ "$got" == "$want" ]]; then
    PASS=$((PASS + 1))
  else
    FAIL=$((FAIL + 1)); echo "FAIL: $name: want $want got $got" >&2
  fi
}

#        root  app   app_e2e live_e2e server g1
FULL='   true  true  true   true     true   true'
SRV='    false false false  true     true   false'
NONEF='  false false false  false    false  false'
APP='    false true  true   true     false  false'

ALL_OK=(root=success app-check=success app-e2e=success live-e2e=success server=success g1=success)
SERVER_ONLY=(root=skipped app-check=skipped app-e2e=skipped live-e2e=success server=success g1=skipped)
NONE=(root=skipped app-check=skipped app-e2e=skipped live-e2e=skipped server=skipped g1=skipped)

check "full run, all green" pass "$(needs_json "$FULL" success "${ALL_OK[@]}")"
check "server-only, server green" pass "$(needs_json "$SRV" success "${SERVER_ONLY[@]}")"
check "docs-only, everything skipped" pass "$(needs_json "$NONEF" success "${NONE[@]}")"

# Any app/ change runs the check and the app browser suite (app-e2e); the standalone lens job retired with its entry (BACK-92 R4).
check "app change: check + app e2e green" pass "$(needs_json "$APP" success \
  root=skipped app-check=success app-e2e=success live-e2e=success server=skipped g1=skipped)"
check "app change, but app e2e skipped" fail "$(needs_json "$APP" success \
  root=skipped app-check=success app-e2e=skipped live-e2e=success server=skipped g1=skipped)"
check "app change, but the check skipped" fail "$(needs_json "$APP" success \
  root=skipped app-check=skipped app-e2e=success live-e2e=success server=skipped g1=skipped)"
# The gate no longer knows the retired job: a stale app-e2e-v2 entry in needs is ignored, neither required nor a failure.
check "a stale app-e2e-v2 result in needs is ignored" pass "$(needs_json "$APP" success \
  root=skipped app-check=success app-e2e=success live-e2e=success server=skipped g1=skipped app-e2e-v2=skipped)"

check "required job failed" fail "$(needs_json "$SRV" success \
  root=skipped app-check=skipped app-e2e=skipped live-e2e=success server=failure g1=skipped)"
check "required job cancelled" fail "$(needs_json "$SRV" success \
  root=skipped app-check=skipped app-e2e=skipped live-e2e=success server=cancelled g1=skipped)"
check "required job unexpectedly skipped" fail "$(needs_json "$APP" success \
  root=skipped app-check=success app-e2e=skipped live-e2e=success server=skipped g1=skipped)"
check "required job succeeded without running its steps" fail "$(needs_json "$SRV" success \
  root=skipped app-check=skipped app-e2e=skipped live-e2e=success server=success:noran g1=skipped)"
check "job ran although not selected" fail "$(needs_json "$SRV" success \
  root=success app-check=skipped app-e2e=skipped live-e2e=success server=success g1=skipped)"
check "classifier failed" fail "$(needs_json "$NONEF" failure "${NONE[@]}")"
check "classifier cancelled" fail "$(needs_json "$FULL" cancelled "${NONE[@]}")"
check "a required job is missing from needs" fail "$(needs_json "$SRV" success \
  root=skipped app-check=skipped app-e2e=skipped live-e2e=success g1=skipped)"
check "flag is neither true nor false" fail "$(needs_json 'false false false false yes false' success "${SERVER_ONLY[@]}")"
check "a split flag is missing (old classifier)" fail "$(needs_json 'false true  true  true  false false' success \
  root=skipped app-check=success app-e2e=success live-e2e=success server=skipped g1=skipped | sed 's/"app_e2e":"true",//')"
# BACK-51 P4: the live end-to-end suite is a selected job like any other.
check "live e2e selected but skipped" fail "$(needs_json "$SRV" success   root=skipped app-check=skipped app-e2e=skipped live-e2e=skipped server=success g1=skipped)"
check "live e2e selected but failed" fail "$(needs_json "$SRV" success   root=skipped app-check=skipped app-e2e=skipped live-e2e=failure server=success g1=skipped)"
check "live e2e selected but cancelled" fail "$(needs_json "$SRV" success   root=skipped app-check=skipped app-e2e=skipped live-e2e=cancelled server=success g1=skipped)"
check "live e2e succeeded without running its steps" fail "$(needs_json "$SRV" success   root=skipped app-check=skipped app-e2e=skipped live-e2e=success:noran server=success g1=skipped)"
check "live e2e ran although not selected" fail "$(needs_json "$NONEF" success   root=skipped app-check=skipped app-e2e=skipped live-e2e=success server=skipped g1=skipped)"
check "live e2e missing from needs" fail "$(needs_json "$SRV" success   root=skipped app-check=skipped app-e2e=skipped server=success g1=skipped)"
check "classifier did not report live_e2e (old classifier)" fail "$(needs_json "$SRV" success "${SERVER_ONLY[@]}" | sed 's/"live_e2e":"true",//')"
# Depot delegation (docs/CI-DEPOT-RUNNERS.md). APP: app_e2e selected, server not. FULL: both selected.
APP_DEPOT=(root=skipped app-check=success app-e2e=skipped live-e2e=success server=skipped g1=skipped)
APP_FALLBACK=(root=skipped app-check=success app-e2e=success live-e2e=success server=skipped g1=skipped)
FULL_DEPOT=(root=success app-check=success app-e2e=skipped live-e2e=success server=skipped g1=success)
check "delegated: Depot success, GitHub-hosted skipped" pass \
  "$(DELEGATE=true DR_RESULT=success DR_APP=success DR_SRV=none needs_json "$APP" success "${APP_DEPOT[@]}")"
check "delegated: both suites passed on Depot" pass \
  "$(DELEGATE=true DR_RESULT=success DR_APP=success DR_SRV=success needs_json "$FULL" success "${FULL_DEPOT[@]}")"
check "delegated: Depot failure fails, even with a green GitHub-hosted run" fail \
  "$(DELEGATE=true DR_RESULT=failure DR_APP=failure DR_SRV=none needs_json "$APP" success "${APP_FALLBACK[@]}")"
check "delegated: Depot failure, GitHub-hosted skipped" fail \
  "$(DELEGATE=true DR_RESULT=failure DR_APP=failure DR_SRV=none needs_json "$APP" success "${APP_DEPOT[@]}")"
check "delegated: server failed on Depot, app passed there" fail \
  "$(DELEGATE=true DR_RESULT=failure DR_APP=success DR_SRV=failure needs_json "$FULL" success "${FULL_DEPOT[@]}")"
check "delegated: unavailable, fallback green" pass \
  "$(DELEGATE=true DR_RESULT=success DR_APP=unavailable DR_SRV=none needs_json "$APP" success "${APP_FALLBACK[@]}")"
check "delegated: depot-result crashed without outputs, fallback green" pass \
  "$(DELEGATE=true DR_RESULT=failure needs_json "$APP" success "${APP_FALLBACK[@]}")"
check "delegated: depot-result timed out (cancelled), fallback green" pass \
  "$(DELEGATE=true DR_RESULT=cancelled needs_json "$APP" success "${APP_FALLBACK[@]}")"
check "delegated: malformed Depot output, fallback green" pass \
  "$(DELEGATE=true DR_RESULT=success DR_APP=maybe DR_SRV=none needs_json "$APP" success "${APP_FALLBACK[@]}")"
check "delegated: unavailable, GitHub-hosted skipped" fail \
  "$(DELEGATE=true DR_RESULT=success DR_APP=unavailable DR_SRV=none needs_json "$APP" success "${APP_DEPOT[@]}")"
check "delegated: unavailable, fallback failed" fail \
  "$(DELEGATE=true DR_RESULT=success DR_APP=unavailable DR_SRV=none needs_json "$APP" success \
     root=skipped app-check=success app-e2e=failure live-e2e=success server=skipped g1=skipped)"
check "delegated: fallback succeeded without running its steps" fail \
  "$(DELEGATE=true DR_RESULT=success DR_APP=unavailable DR_SRV=none needs_json "$APP" success \
     root=skipped app-check=success app-e2e=success:noran live-e2e=success server=skipped g1=skipped)"
check "delegated: Depot success claimed but depot-result did not succeed" fail \
  "$(DELEGATE=true DR_RESULT=failure DR_APP=success DR_SRV=none needs_json "$APP" success "${APP_DEPOT[@]}")"
check "delegated: depot-result missing from needs" fail \
  "$(DELEGATE=true DR_RESULT=missing needs_json "$APP" success "${APP_DEPOT[@]}")"
check "delegated: other suites still follow the normal rules" fail \
  "$(DELEGATE=true DR_RESULT=success DR_APP=success DR_SRV=none needs_json "$APP" success \
     root=skipped app-check=skipped app-e2e=skipped live-e2e=success server=skipped g1=skipped)"
check "delegated: unselected server must still be skipped" fail \
  "$(DELEGATE=true DR_RESULT=success DR_APP=success DR_SRV=none needs_json "$APP" success \
     root=skipped app-check=success app-e2e=skipped live-e2e=success server=success g1=skipped)"
check "not delegated, but depot-result ran" fail \
  "$(DR_RESULT=success DR_APP=success needs_json "$APP" success "${APP_FALLBACK[@]}")"
check "not delegated, depot-result missing from needs" fail \
  "$(DR_RESULT=missing needs_json "$APP" success "${APP_FALLBACK[@]}")"
check "delegate is neither true nor false" fail "$(DELEGATE=yes needs_json "$APP" success "${APP_FALLBACK[@]}")"
check "delegate missing (old classifier)" fail "$(DELEGATE=missing needs_json "$APP" success "${APP_FALLBACK[@]}")"

# BACK-174: the pilot deployment smoke is a selected job like any other. A deploy-only change selects pilot and server.
check "pilot selected, succeeded, ran" pass "$(PILOT=true PILOT_JOB=success needs_json "$SRV" success "${SERVER_ONLY[@]}")"
check "full run with pilot, all green" pass "$(PILOT=true PILOT_JOB=success needs_json "$FULL" success "${ALL_OK[@]}")"
check "pilot selected but skipped" fail "$(PILOT=true PILOT_JOB=skipped needs_json "$SRV" success "${SERVER_ONLY[@]}")"
check "pilot selected but failed" fail "$(PILOT=true PILOT_JOB=failure needs_json "$SRV" success "${SERVER_ONLY[@]}")"
check "pilot succeeded without running its steps" fail \
  "$(PILOT=true PILOT_JOB=success:noran needs_json "$SRV" success "${SERVER_ONLY[@]}")"
check "pilot ran although not selected" fail "$(PILOT=false PILOT_JOB=success needs_json "$SRV" success "${SERVER_ONLY[@]}")"
check "pilot-smoke missing from needs" fail "$(PILOT_JOB=missing needs_json "$SRV" success "${SERVER_ONLY[@]}")"
check "classifier did not report pilot (old classifier)" fail "$(PILOT=missing needs_json "$SRV" success "${SERVER_ONLY[@]}")"
check "pilot flag is neither true nor false" fail "$(PILOT=yes needs_json "$SRV" success "${SERVER_ONLY[@]}")"

check "empty needs" fail ""
check "malformed needs" fail "{not json"

echo "ci-gate: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]

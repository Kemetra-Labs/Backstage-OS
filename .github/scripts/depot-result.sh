#!/usr/bin/env bash
# Reads the Depot result for this attempt of a PR's CI run (docs/CI-DEPOT-RUNNERS.md, point 3). Used by ci.yml `depot-result`.
# It trusts only the Actions API (runs and jobs of ci-depot-pr.yml on main), never commit statuses.
#
#   depot-result.sh poll
#     Env: GH_TOKEN REPO RUN_ID RUN_ATTEMPT SHA WANT_APP WANT_SRV. Polls every 30 s until every selected suite has a
#     verdict or 45 min pass, then prints app_e2e=, server=, any_failure=, reason=. Always exits 0: the workflow fails the
#     job in a separate step when any_failure=true, so the outputs are written first.
#   depot-result.sh evaluate
#     Pure verdict for one snapshot, for tests. Stdin: {"runs":[...matching runs...],"jobs":[...jobs of the one run...]}.
#     Env: SHA WANT_APP WANT_SRV NOW (epoch s) ELAPSED (s since start). Prints final=, app_e2e=, server=, any_failure=, reason=.
#
# Per selected suite: failure (the test step of an expected job failed; takes precedence and ends the wait) | success
# (every expected job succeeded) | unavailable (anything else: no run within 3 min, not exactly one run, admit refused or
# skipped the suite, a missing or extra job, another SHA, a job that failed outside its test step, a cancelled or timed-out
# job, a job queued over 10 min, the run ended without a verdict). API errors keep polling until the deadline.
# Unselected suites print none. The expected job set comes from this run's own classifier flags, never from the Depot run.
# The job names must match ci-depot-pr.yml. Tests: .github/scripts/test-depot.sh
set -uo pipefail

NO_RUN_GRACE="${DEPOT_RESULT_GRACE:-180}"       # s without a matching run before unavailable
QUEUE_LIMIT=600                                 # s an expected job may stay queued
DEADLINE="${DEPOT_RESULT_DEADLINE:-2700}"       # s of polling (the job's timeout is 50 min)
INTERVAL="${DEPOT_RESULT_INTERVAL:-30}"         # the overrides exist for tests only

# shellcheck disable=SC2016  # jq program, not shell
JQ_EVALUATE='
  def names($want; $list): if $want == "true" then $list | map("\(.) @ \($sha)") else [] end;
  def latest: group_by(.name) | map(max_by(.run_attempt // 1));
  # A real test failure: the test step itself failed. A failed checkout, npm ci, browser install or lost runner is an
  # infrastructure failure and falls back (unavailable) instead of blocking the merge.
  def test_failed: any((.steps // [])[]; .conclusion == "failure"
    and ((.name | startswith("Run app Playwright tests")) or .name == "Server typecheck and tests (Node 24)"));
  (names($want_app; ["Depot app e2e (chromium) 1/2", "Depot app e2e (chromium) 2/2", "Depot app e2e (webkit) 1/3",
                     "Depot app e2e (webkit) 2/3", "Depot app e2e (webkit) 3/3"])) as $app_names
  | (names($want_srv; ["Depot server (Node 24)"])) as $srv_names
  | (.runs // []) as $runs
  | ((.jobs // []) | latest) as $jobs
  | ($jobs | map(select(.name != "admit"))) as $work
  | ($jobs | map(select(.name == "admit")) | first) as $admit
  | (if ($runs | length) == 0 then (if $elapsed > $grace then "no matching ci-depot-pr run" else "pending" end)
     elif ($runs | length) > 1 then "more than one matching ci-depot-pr run"
     elif $admit != null and $admit.status == "completed" and $admit.conclusion != "success" then "admit did not succeed"
     elif ($work | map(select((.name as $n | ($app_names + $srv_names) | index($n)) == null and .conclusion != "skipped"))
           | length) > 0 then "unexpected job (extra job or another SHA)"
     else "" end) as $runlevel
  | def suite($names):
      if ($names | length) == 0 then "none"
      else ($names | map(. as $n | ($work | map(select(.name == $n)) | first))) as $found
        | if any($found[]; . != null and .conclusion == "failure" and test_failed) then "failure"
          elif $runlevel != "" and $runlevel != "pending" then "unavailable"
          elif $runlevel == "pending" then "pending"
          elif all($found[]; . != null and .conclusion == "success") then "success"
          elif any($found[]; . != null and .status == "completed" and .conclusion != "success") then "unavailable"
          elif any($found[]; . != null and .status != "completed" and .status != "in_progress"
                   and ($now - (.created_at | fromdateiso8601)) > $queue) then "unavailable"
          elif ($runs[0].status == "completed") then "unavailable"
          else "pending" end
      end;
    { app: suite($app_names), srv: suite($srv_names) }
  | . + { final: ([.app, .srv] | all(. != "pending") or any(. == "failure")),
          any_failure: ([.app, .srv] | any(. == "failure")) }
  | "final=\(.final)", "app_e2e=\(.app)", "server=\(.srv)", "any_failure=\(.any_failure)",
    "reason=\(if $runlevel == "" then "per-job verdict" else $runlevel end)"
'

evaluate() {
  jq -r --arg sha "${SHA:-}" --arg want_app "${WANT_APP:-}" --arg want_srv "${WANT_SRV:-}" \
    --argjson now "${NOW:-0}" --argjson elapsed "${ELAPSED:-0}" \
    --argjson grace "$NO_RUN_GRACE" --argjson queue "$QUEUE_LIMIT" "$JQ_EVALUATE"
}

# A pending suite at the deadline becomes unavailable; the outputs keep only the four GITHUB_OUTPUT keys.
finish() {
  local snap="$1"
  sed -n 's/^final=.*//; s/=pending$/=unavailable/; /./p' <<<"$snap"
  exit 0
}

poll() {
  local start now elapsed title runs jobs id snap
  [[ "${SHA:-}" =~ ^[0-9a-f]{40}$ && "${RUN_ID:-}" =~ ^[0-9]+$ && "${RUN_ATTEMPT:-}" =~ ^[0-9]+$ ]] \
    || finish "app_e2e=unavailable
server=unavailable
any_failure=false
reason=malformed inputs"
  [[ "${WANT_APP:-}" == true ]] || WANT_APP=false
  [[ "${WANT_SRV:-}" == true ]] || WANT_SRV=false
  title="depot-pr $RUN_ID $RUN_ATTEMPT"
  start="$(date +%s)"
  while :; do
    now="$(date +%s)"; elapsed=$((now - start))
    # An API error (5xx, network, rate limit) is not "no run": that round stays pending; only DEADLINE ends it.
    snap="final=false"
    if runs="$(gh api "repos/$REPO/actions/workflows/ci-depot-pr.yml/runs?event=workflow_run&branch=main&per_page=100" \
        2>/dev/null | jq -ce --arg t "$title" '[.workflow_runs[] | select(.display_title == $t) | {id, status, conclusion}]' \
        2>/dev/null)"; then
      jobs='[]'
      if [[ "$(jq 'length' <<<"$runs")" == 1 ]]; then
        id="$(jq -r '.[0].id' <<<"$runs")"
        jobs="$(gh api "repos/$REPO/actions/runs/$id/jobs?filter=latest&per_page=100" 2>/dev/null \
          | jq -ce '[.jobs[] | {name, status, conclusion, created_at, started_at, run_attempt,
                    steps: [(.steps // [])[] | {name, conclusion}]}]' 2>/dev/null)" || jobs=""
      fi
      if [[ -n "$jobs" ]]; then
        snap="$(jq -nc --argjson r "$runs" --argjson j "$jobs" '{runs: $r, jobs: $j}' \
          | NOW="$now" ELAPSED="$elapsed" evaluate)" || snap="final=false"
      fi
    fi
    echo "depot-result: t=${elapsed}s $(tr '\n' ' ' <<<"$snap")" >&2
    if grep -qx 'final=true' <<<"$snap" || (( elapsed >= DEADLINE )); then
      grep -q '^app_e2e=' <<<"$snap" || snap="app_e2e=unavailable
server=unavailable
any_failure=false
reason=evaluation failed"
      finish "$snap"
    fi
    sleep "$INTERVAL"
  done
}

case "${1:-}" in
  poll) poll ;;
  evaluate) evaluate ;;
  *) echo "usage: depot-result.sh poll|evaluate" >&2; exit 2 ;;
esac

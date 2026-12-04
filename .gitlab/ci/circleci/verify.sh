#!/bin/sh
# BACK-221 A4: verify a CircleCI result for the exact commit GitLab is testing, from CircleCI's own API (not GitLab commit
# statuses, which any Developer can post under the same name). Fail-closed: success only when the newest CircleCI pipeline
# for this branch whose revision equals the checked-out commit has the named workflow in `success` and the required job in
# `success`. A stale result (another commit), a short-SHA prefix or an API/UI-triggered pipeline is never accepted.
#
# Every outcome is classified (Smart CI executor fallback, BACK-221; policy: docs/CI-STANDARD.md section 2a):
#   exit 0   pass         CircleCI passed for this exact commit.
#   exit 1   test_failure a genuine failure: a CircleCI job failed or timed out, the completeness job failed, the pipeline errored
#                         (invalid config), or the setup workflow failed or did not start the heavy workflow.
#   exit 1   ambiguous    evidence missing or contradictory: canceled, unauthorized, not_run, a workflow that failed without any
#                         failed job. Fail closed, manual recovery.
#   exit 1   config       the check cannot run: no token, a 4xx on the first API read (token or project), a bad argument or setting.
#   exit 75  infra        a VERIFIED infrastructure failure, only when VERIFY_FALLBACK=1: CircleCI jobs ended
#                         `infrastructure_fail` (and none failed), a CircleCI API read failed (5xx/429/no connection, or a 4xx after an earlier read worked) in
#                         VERIFY_API_MAX_FAILS consecutive polls, no CircleCI pipeline (or no heavy workflow in it) for the commit after VERIFY_START_TIMEOUT,
#                         or the run was still not finished at the VERIFY_TIMEOUT deadline. An infrastructure_fail next to jobs
#                         that are still running waits for them (one of them may still fail genuinely). The caller may then run the same suite
#                         natively for the same commit. Without VERIFY_FALLBACK=1 an infra failure exits 1, as before.
# A genuine failure is never reclassified: a failed or timed-out job wins over any infrastructure_fail in the same workflow.
#
# VERIFY_MODE=late is the late-result check run alongside the native fallback suite (both must pass). It waits at most
# VERIFY_LATE_TIMEOUT (default 900 s) for a CircleCI run of the commit that is still going, and at most VERIFY_START_TIMEOUT for
# CircleCI to create the pipeline and its heavy workflow (a late webhook or a queued setup), then exits 1 when CircleCI reports a genuine failure (contradictory
# evidence) or the check cannot run (config), and 0 otherwise (no CircleCI pipeline, infrastructure, still running, passed).
#
# POSIX sh; needs curl and jq. Used by .gitlab/ci/jobs/app-e2e-circleci.yml and .gitlab/ci/circleci/fallback-native.yml.
#
#   verify.sh <project-slug> <branch> <workflow> <required-job>
# Env: CIRCLECI_VERIFIER_TOKEN (Viewer-only bot token), VERIFY_TIMEOUT (s, default 3600), VERIFY_INTERVAL (s, default 30),
#      VERIFY_START_TIMEOUT (s, default 1200), VERIFY_API_MAX_FAILS (default 10), VERIFY_FALLBACK (1 = infra exits 75),
#      VERIFY_MODE (wait | late), VERIFY_LATE_TIMEOUT (s, default 900), VERIFY_DECISION_ENV (file: the decision as dotenv lines, for attribution),
#      CIRCLECI_API (default https://circleci.com/api/v2; tests point it elsewhere), VERIFY_SHA (tests only).
set -eu
slug="${1:-}" branch="${2:-}" workflow="${3:-}" job="${4:-}"
api="${CIRCLECI_API:-https://circleci.com/api/v2}"
timeout="${VERIFY_TIMEOUT:-3600}" interval="${VERIFY_INTERVAL:-30}"
start_timeout="${VERIFY_START_TIMEOUT:-1200}" max_fails="${VERIFY_API_MAX_FAILS:-10}"
mode="${VERIFY_MODE:-wait}" fallback="${VERIFY_FALLBACK:-0}" late_timeout="${VERIFY_LATE_TIMEOUT:-900}"
select_wf=kawalys-select not_selected=0 shown=0 api_fails=0 api_ok=0 pipe="" sha="" # kawalys-select: the setup workflow (.circleci/config.yml)
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# finish <verdict> <message>: records the decision and exits with the verdict's code.
finish() {
  verdict="$1"; msg="$2"
  case "$verdict" in
    pass) code=0 ;;
    infra) if [ "$mode" = late ]; then code=0; elif [ "$fallback" = 1 ]; then code=75; else code=1; msg="$msg (automatic fallback is off)"; fi ;;
    *) code=1 ;;
  esac
  if [ "$mode" = late ]; then
    case "$verdict" in
      test_failure) msg="CONTRADICTION: the native fallback passed but CircleCI now reports a genuine failure: $msg" ;;
      config) msg="the late CircleCI check cannot run (fail closed): $msg" ;;
      *) code=0; msg="late CircleCI result for the fallback commit: $verdict ($msg); the native fallback verdict stands" ;;
    esac
  fi
  case "$code" in 0) tag=OK ;; 75) tag=FALLBACK ;; *) tag=FAIL ;; esac
  echo "[$tag] verdict=$verdict: $msg"
  if [ -n "${VERIFY_DECISION_ENV:-}" ]; then
    # dotenv values: one line, a small safe character set (the message carries API status names, never secrets)
    clean=$(printf '%s' "$msg" | tr -c 'A-Za-z0-9 ._:/()=,-' ' ' | cut -c1-240)
    case "$code" in 0) by=circleci ;; 75) by=native-fallback ;; *) by=none ;; esac
    [ "$mode" = late ] && by=native-fallback
    {
      echo "KAWALYS_HEAVY_VERDICT=$verdict"
      echo "KAWALYS_HEAVY_EXECUTED_BY=$by"
      echo "KAWALYS_HEAVY_REASON=$clean"
      echo "KAWALYS_HEAVY_SHA=$sha"
      echo "KAWALYS_HEAVY_CIRCLECI_PIPELINE=${pipe:-none}"
    } > "$VERIFY_DECISION_ENV"
  fi
  exit "$code"
}

case "$mode" in wait | late) ;; *) finish config "VERIFY_MODE is '$mode', not wait or late" ;; esac
case "$fallback" in 0 | 1) ;; *) finish config "VERIFY_FALLBACK is '$fallback', not 0 or 1" ;; esac
for n in "$timeout" "$interval" "$start_timeout" "$max_fails" "$late_timeout"; do
  case "$n" in ''|*[!0-9]*) finish config "a VERIFY_* time or count setting is '$n', not a whole number" ;; esac
done
[ "$max_fails" -ge 1 ] || finish config "VERIFY_API_MAX_FAILS must be at least 1"
[ -n "${CIRCLECI_VERIFIER_TOKEN:-}" ] || finish config "CIRCLECI_VERIFIER_TOKEN is not available to this pipeline"
# circleci/<org uuid>/<project uuid>: an unset or malformed org id fails here, never as a broad API query.
printf '%s' "$slug" | grep -Eqx 'circleci/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}' \
  || finish config "invalid CircleCI project slug '$slug' (is CIRCLECI_ORG_ID set?)"
[ -n "$branch" ] || finish config "no source branch"
# The commit is read from the checkout: a pipeline variable can override CI_COMMIT_SHA.
sha="${VERIFY_SHA:-$(git rev-parse HEAD)}"
case "$sha" in *[!0-9a-f]*|'') sha=""; finish config "invalid commit" ;; esac
[ "${#sha}" -eq 40 ] || { sha=""; finish config "invalid commit"; }

# get <path>: the response body on stdout. Returns 2 for a transient failure (no connection, timeout, 429, 5xx), 3 for any
# other HTTP error (read_api decides: config before any read succeeded, bounded retry after). The token goes to curl on stdin (-H @-),
# never on its command line.
get() {
  rc=0
  http=$(printf 'Circle-Token: %s\n' "$CIRCLECI_VERIFIER_TOKEN" | curl -sS --max-time 30 -H @- -H 'Accept: application/json' \
    -o "$tmp/body" -w '%{http_code}' "$api/$1" 2>/dev/null) || rc=$?
  printf '%s' "${http:-none}" > "$tmp/code" # get runs in a subshell: read_api reads the code from here
  [ "$rc" -eq 0 ] || return 2
  case "$http" in
    2??|000) cat "$tmp/body" ;; # 000: file:// in the tests
    429|5??) return 2 ;;
    *) return 3 ;;
  esac
}
# read_api <path>: get with the failure accounting shared by every read. Sets $out; returns 1 on a transient failure.
read_api() {
  out="" r=0
  out=$(get "$1") || r=$?
  case "$r" in
    0) api_ok=1; return 0 ;; # api_fails resets only after a whole poll with no failed read (end of the loop)
    3) code=$(cat "$tmp/code" 2>/dev/null)
       # Before any read succeeded, a 4xx means the token or project is wrong: config, never a fallback. Once the same token
       # has read this project, a 4xx on an id it just listed is the API misbehaving (seen live 2026-12-04): bounded retry.
       # Seen live on !297 (both runs): the pipeline list names the commit's pipeline but pipeline/<id>/workflow answers 404 for
       # every read, so CircleCI never runs it. That is an outage, not a contradiction, in the wait and in the late check alike.
       [ "$api_ok" -eq 1 ] || finish config "CircleCI API refused $1 (HTTP $code: token, project or permission), not an outage"
       echo "CircleCI API returned HTTP $code for $1 after earlier reads succeeded; retrying" ;;
  esac
  api_fails=$((api_fails + 1)) poll_failed=1
  [ "$api_fails" -lt "$max_fails" ] || finish infra "CircleCI API unavailable for $api_fails consecutive reads (last HTTP $(cat "$tmp/code" 2>/dev/null))"
  return 1
}
# classify_jobs <workflow id> <workflow name> <workflow status>: a finished, unsuccessful workflow is a genuine failure when any
# job failed or timed out, infrastructure when its only unsuccessful jobs are infrastructure_fail, and ambiguous otherwise.
# Returns 1 when the job list could not be read (transient) and 2 when an infrastructure failure sits next to jobs that are still
# active (state is set); the caller keeps waiting in both cases.
classify_jobs() {
  read_api "workflow/$1/job" || return 1
  failed=$(printf '%s' "$out" | jq -r '[.items[] | select(.status == "failed" or .status == "timedout") | .name] | unique | join(",")' 2>/dev/null) \
    || finish ambiguous "unreadable job list for $2 ($3)"
  infra=$(printf '%s' "$out" | jq -r '[.items[] | select(.status == "infrastructure_fail") | .name] | unique | join(",")' 2>/dev/null) || infra=""
  [ -z "$failed" ] || finish test_failure "$2 is $3: job(s) $failed failed for commit $sha"
  if [ -n "$infra" ]; then
    # a `failing` workflow can still have jobs running that may yet fail genuinely: decide only when none is active
    active=$(printf '%s' "$out" | jq -r '[.items[] | select(.status | IN("running", "queued", "not_running", "on_hold", "blocked")) | .name] | unique | join(",")' 2>/dev/null) || active=""
    [ -z "$active" ] || { state="$2 $3: $infra infrastructure_fail, waiting for $active"; return 2; }
    finish infra "$2 is $3: job(s) $infra ended infrastructure_fail (no job failed) for commit $sha"
  fi
  finish ambiguous "$2 is $3 for commit $sha with no failed and no infrastructure_fail job"
}

enc_branch=$(printf '%s' "$branch" | jq -sRr @uri)
started=$(date +%s)
deadline=$(( started + timeout ))
[ "$mode" = wait ] || deadline=$(( started + late_timeout )) # late: wait (bounded) for a run that is still going
echo "verifying CircleCI $slug branch=$branch workflow=$workflow job=$job commit=$sha mode=$mode fallback=$fallback"
while :; do
  state=pending poll_failed=0
  # Only pipelines CircleCI's GitLab push trigger started for this branch count: an API- or UI-triggered pipeline may use another
  # config than the commit's own .circleci/config.yml. An errored pipeline (invalid config) fails at once.
  # GitLab-connected projects carry no vcs block: the full SHA is trigger_parameters.gitlab.checkout_sha and the branch is
  # trigger_parameters.gitlab.branch when present (the ?branch= query already filters server-side). The commit must equal the
  # full 40-character SHA: a short-SHA prefix never matches. A branch field that is present must equal the branch.
  if read_api "project/$slug/pipeline?branch=$enc_branch"; then
    pls="$out"
    pl=$(printf '%s' "$pls" | jq -c --arg sha "$sha" --arg br "$branch" '[.items[] | select((.vcs.revision == $sha or .trigger_parameters.gitlab.checkout_sha == $sha) and ((.vcs.branch // .trigger_parameters.gitlab.branch // $br) == $br) and .trigger.type == "webhook")] | sort_by(.created_at) | last // empty' 2>/dev/null) || pl=""
    if [ -z "$pl" ] && [ "$shown" -eq 0 ]; then shown=1 # once: what CircleCI does record for this branch (no secrets)
      printf '%s' "$pls" | jq -r '"newest pipelines on this branch: " + ([.items[:3][] | "trigger=\(.trigger.type // "-") branch=\(.vcs.branch // .trigger_parameters.gitlab.branch // "-") revision=\(.vcs.revision // "-") checkout_sha=\(.trigger_parameters.gitlab.checkout_sha // "-")"] | join("; "))' 2>/dev/null || true
    fi
    pipe=$(printf '%s' "$pl" | jq -r '.id // empty' 2>/dev/null) || pipe=""
    if [ "$(printf '%s' "$pl" | jq -r '.state // empty' 2>/dev/null)" = errored ]; then
      finish test_failure "CircleCI pipeline $pipe for commit $sha errored (invalid config?)"
    fi
    if [ -n "$pipe" ]; then
      if read_api "pipeline/$pipe/workflow"; then
        wfs="$out"
        wf=$(printf '%s' "$wfs" | jq -c --arg n "$workflow" '[.items[] | select(.name == $n)] | sort_by(.created_at) | last // empty' 2>/dev/null) || wf=""
        sel=$(printf '%s' "$wfs" | jq -c --arg n "$select_wf" '[.items[] | select(.name == $n)] | sort_by(.created_at) | last // empty' 2>/dev/null) || sel=""
        if [ -z "$wf" ]; then
          sel_status=$(printf '%s' "$sel" | jq -r '.status // empty' 2>/dev/null) || sel_status=""
          case "$sel_status" in
            success) # the setup job ended without continuing: CircleCI's executor switch or Smart CI selection disagrees with GitLab's
              not_selected=$((not_selected + 1))
              [ "$not_selected" -lt 2 ] || finish test_failure "CircleCI's $select_wf did not start $workflow for commit $sha (heavy-suite.json executor or Smart CI selection differs from GitLab's); fix the switch or set KAWALYS_HEAVY_EXECUTOR=native" ;;
            failed|error|failing)
              classify_jobs "$(printf '%s' "$sel" | jq -r .id)" "$select_wf" "$sel_status" || true ;; # keeps waiting; state below
            canceled|unauthorized|not_run)
              finish ambiguous "CircleCI's $select_wf is $sel_status for commit $sha" ;;
          esac
          state="pipeline $pipe has no $workflow workflow yet${sel_status:+ ($select_wf $sel_status)}"
          # CircleCI starts the heavy workflow about 20 s after the pipeline (measured 2026-12-04). Still none after
          # VERIFY_START_TIMEOUT while the setup is unfinished (not started, queued, running, on hold) is the stall seen live on
          # 2026-12-04: infra in the wait (the native fallback runs) and in the late check (the native verdict stands). A setup that
          # ended (success, failed, error) is never decided here: the cases above own it, with their retries and waits.
          case "$sel_status" in '' | running | queued | not_running | on_hold | created)
            [ $(( $(date +%s) - started )) -lt "$start_timeout" ] \
              || finish infra "no $workflow workflow in CircleCI pipeline $pipe for commit $sha after ${start_timeout}s${sel_status:+ ($select_wf $sel_status)}" ;;
          esac
        else
          wf_id=$(printf '%s' "$wf" | jq -r .id); wf_status=$(printf '%s' "$wf" | jq -r .status)
          case "$wf_status" in
            success)
              if read_api "workflow/$wf_id/job"; then
              js=$(printf '%s' "$out" | jq -r --arg n "$job" '[.items[] | select(.name == $n)] | if length == 1 then .[0].status else "missing" end' 2>/dev/null) || js=error
              [ "$js" = success ] && finish pass "pipeline $pipe workflow $wf_id ($workflow) success, job $job success, commit $sha"
              finish ambiguous "workflow $wf_id ($workflow) succeeded but job $job is $js"
              fi
              state="$workflow success, job list unreadable" ;;
            failed|failing|error)
              crc=0; classify_jobs "$wf_id" "$workflow" "$wf_status" || crc=$?
              [ "$crc" -eq 2 ] || state="$workflow $wf_status, job list unreadable" ;;
            canceled|unauthorized|not_run)
              finish ambiguous "workflow $wf_id ($workflow) is $wf_status for commit $sha" ;;
            *) state="workflow $workflow $wf_status" ;;
          esac
        fi
      else state="CircleCI API unavailable ($api_fails consecutive failures)"; fi
    else
      state="no CircleCI pipeline for $sha yet"
      [ $(( $(date +%s) - started )) -lt "$start_timeout" ] \
        || finish infra "no CircleCI pipeline for commit $sha after ${start_timeout}s (push trigger lost or CircleCI not creating pipelines)"
    fi
  else state="CircleCI API unavailable ($api_fails consecutive failures)"; fi
  [ "$(date +%s)" -lt "$deadline" ] || finish infra "timed out after $(( deadline - started ))s: $state"
  echo "waiting: $state"
  [ "$poll_failed" -eq 1 ] || api_fails=0 # consecutive = polls in a row with a failed read, whichever read it was
  sleep "$interval"
done

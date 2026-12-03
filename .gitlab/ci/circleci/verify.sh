#!/bin/sh
# BACK-221 A4: verify a CircleCI result for the exact commit GitLab is testing, from CircleCI's own API (not GitLab commit
# statuses, which any Developer can post under the same name). Fail-closed: success only when the newest CircleCI pipeline
# for this branch whose revision equals the checked-out commit has the named workflow in `success` and the required job in
# `success`. Failed, errored, canceled, unauthorized, missing or still running at the deadline all fail; so does a setup
# workflow (kawalys-select) that finished without starting the named workflow (its switch or selection disagrees with GitLab's).
# POSIX sh; needs curl and jq. Used by .gitlab/ci/jobs/app-e2e-circleci.yml (owner decision 2026-12-03, BACK-221).
#
#   verify.sh <project-slug> <branch> <workflow> <required-job>
# Env: CIRCLECI_VERIFIER_TOKEN (Viewer-only bot token), VERIFY_TIMEOUT (s, default 3600), VERIFY_INTERVAL (s, default 30),
#      CIRCLECI_API (default https://circleci.com/api/v2; tests point it elsewhere), VERIFY_SHA (tests only).
set -eu
slug="$1" branch="$2" workflow="$3" job="$4"
api="${CIRCLECI_API:-https://circleci.com/api/v2}"
timeout="${VERIFY_TIMEOUT:-3600}" interval="${VERIFY_INTERVAL:-30}"
select_wf=kawalys-select not_selected=0 shown=0 # the setup workflow (.circleci/config.yml) that continues with the heavy workflow
[ -n "${CIRCLECI_VERIFIER_TOKEN:-}" ] || { echo "[FAIL] CIRCLECI_VERIFIER_TOKEN is not available to this pipeline"; exit 1; }
# circleci/<org uuid>/<project uuid>: an unset or malformed org id fails here, never as a broad API query.
printf '%s' "$slug" | grep -Eqx 'circleci/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}' \
  || { echo "[FAIL] invalid CircleCI project slug '$slug' (is CIRCLECI_ORG_ID set?)"; exit 1; }
[ -n "$branch" ] || { echo "[FAIL] no source branch"; exit 1; }
# The commit is read from the checkout: a pipeline variable can override CI_COMMIT_SHA.
sha="${VERIFY_SHA:-$(git rev-parse HEAD)}"
case "$sha" in *[!0-9a-f]*|'') echo "[FAIL] invalid commit"; exit 1 ;; esac
[ "${#sha}" -eq 40 ] || { echo "[FAIL] invalid commit"; exit 1; }

# The token goes to curl on stdin (-H @-), never on its command line.
get() { printf 'Circle-Token: %s\n' "$CIRCLECI_VERIFIER_TOKEN" | curl -fsS --max-time 30 -H @- -H 'Accept: application/json' "$api/$1"; }
enc_branch=$(printf '%s' "$branch" | jq -sRr @uri)
deadline=$(( $(date +%s) + timeout ))
echo "verifying CircleCI $slug branch=$branch workflow=$workflow job=$job commit=$sha"
while :; do
  state=pending
  # Only pipelines CircleCI's GitLab push trigger started for this branch count: an API- or UI-triggered pipeline may use another
  # config than the commit's own .circleci/config.yml. An errored pipeline (invalid config) fails at once.
  # GitLab-connected projects carry no vcs block: the full SHA is trigger_parameters.gitlab.checkout_sha and the branch is
  # trigger_parameters.gitlab.branch when present (the ?branch= query already filters server-side). The commit must equal the
  # full 40-character SHA: a short-SHA prefix never matches. A branch field that is present must equal the branch.
  pls=$(get "project/$slug/pipeline?branch=$enc_branch") || pls=""
  pl=$(printf '%s' "$pls" | jq -c --arg sha "$sha" --arg br "$branch" '[.items[] | select((.vcs.revision == $sha or .trigger_parameters.gitlab.checkout_sha == $sha) and ((.vcs.branch // .trigger_parameters.gitlab.branch // $br) == $br) and .trigger.type == "webhook")] | sort_by(.created_at) | last // empty' 2>/dev/null) || pl=""
  if [ -z "$pl" ] && [ "$shown" -eq 0 ] && [ -n "$pls" ]; then shown=1 # once: what CircleCI does record for this branch (no secrets)
    printf '%s' "$pls" | jq -r '"newest pipelines on this branch: " + ([.items[:3][] | "trigger=\(.trigger.type // "-") branch=\(.vcs.branch // .trigger_parameters.gitlab.branch // "-") revision=\(.vcs.revision // "-") checkout_sha=\(.trigger_parameters.gitlab.checkout_sha // "-")"] | join("; "))' 2>/dev/null || true
  fi
  pipe=$(printf '%s' "$pl" | jq -r '.id // empty' 2>/dev/null) || pipe=""
  if [ "$(printf '%s' "$pl" | jq -r '.state // empty' 2>/dev/null)" = errored ]; then
    echo "[FAIL] CircleCI pipeline $pipe for commit $sha errored (invalid config?)"; exit 1
  fi
  if [ -n "$pipe" ]; then
    wfs=$(get "pipeline/$pipe/workflow") || wfs=""
    wf=$(printf '%s' "$wfs" | jq -c --arg n "$workflow" '[.items[] | select(.name == $n)] | sort_by(.created_at) | last // empty' 2>/dev/null) || wf=""
    sel=$(printf '%s' "$wfs" | jq -r --arg n "$select_wf" '[.items[] | select(.name == $n)] | sort_by(.created_at) | last | .status // empty' 2>/dev/null) || sel=""
    if [ -z "$wf" ]; then
      case "$sel" in
        success) # the setup job ended without continuing: CircleCI's executor switch or Smart CI selection disagrees with GitLab's
          not_selected=$((not_selected + 1))
          [ "$not_selected" -lt 2 ] || { echo "[FAIL] CircleCI's $select_wf did not start $workflow for commit $sha (heavy-suite.json executor or Smart CI selection differs from GitLab's); fix the switch or set KAWALYS_HEAVY_EXECUTOR=native"; exit 1; } ;;
        failed|error|canceled|unauthorized|failing|not_run)
          echo "[FAIL] CircleCI's $select_wf is $sel for commit $sha"; exit 1 ;;
      esac
    fi
    if [ -n "$wf" ]; then
      wf_id=$(printf '%s' "$wf" | jq -r .id); wf_status=$(printf '%s' "$wf" | jq -r .status)
      case "$wf_status" in
        success)
          js=$(get "workflow/$wf_id/job" | jq -r --arg n "$job" '[.items[] | select(.name == $n)] | if length == 1 then .[0].status else "missing" end') || js=error
          [ "$js" = success ] && { echo "[OK] pipeline $pipe workflow $wf_id ($workflow) success, job $job success, commit $sha"; exit 0; }
          echo "[FAIL] workflow succeeded but job $job is $js"; exit 1 ;;
        failed|error|canceled|unauthorized|failing|not_run)
          echo "[FAIL] workflow $wf_id ($workflow) is $wf_status for commit $sha"; exit 1 ;;
        *) state="workflow $wf_status" ;;
      esac
    else state="pipeline $pipe has no $workflow workflow yet"; fi
  else state="no CircleCI pipeline for $sha yet"; fi
  [ "$(date +%s)" -lt "$deadline" ] || { echo "[FAIL] timed out after ${timeout}s: $state"; exit 1; }
  echo "waiting: $state"
  sleep "$interval"
done

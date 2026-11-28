#!/usr/bin/env bash
# Trust rule for running a pull request's heavy suites on Depot (docs/CI-DEPOT-RUNNERS.md, "Trusted PRs").
# Every input comes through the environment, never through ${{ }} inside a run block (PR titles, branches and logins are
# attacker-controlled strings). Fails closed: any error, missing input or unexpected value prints trusted=false.
#
#   depot-trust.sh pr <base> <head>
#     Used by ci.yml `classify` in the PR's own run. Env: SWITCH EVENT REPO HEAD_REPO ACTOR TRIGGERING_ACTOR.
#     Prints trusted=true|false and trust_reason=.
#   depot-trust.sh admit
#     Used by ci-depot-pr.yml `admit`, always from main's copy of this file. Env: as above plus WF_PATH, PRS (the
#     workflow_run pull_requests array as JSON) and DEFAULT_BRANCH; exactly one PR against the default branch must match.
#     Fetches refs/pull/<PR>/merge, applies the same rule to it, runs main's classifier on it and prints
#     admitted=, merge=, app_e2e=, server=, trust_reason=. It never executes code from the pull request.
# Tests: .github/scripts/test-depot.sh
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

refuse() { echo "trusted=false"; echo "admitted=false"; echo "trust_reason=$1"; exit 0; }

# The rule itself. Prints trusted=true and returns, or prints trusted=false and exits.
rule() {
  local base="$1" head="$2" a changed
  [[ "${SWITCH:-}" == "on" ]] || refuse "DEPOT_PR_RUNNERS is not on"
  [[ "${EVENT:-}" == "pull_request" ]] || refuse "event is not pull_request"
  [[ -n "${REPO:-}" && "${HEAD_REPO:-}" == "$REPO" ]] || refuse "head repository is not this repository"
  for a in "${ACTOR:-}" "${TRIGGERING_ACTOR:-}"; do
    [[ -n "$a" && "$a" != *"[bot]" && "$a" != "Copilot" ]] || refuse "actor or triggering actor is empty, a bot or Copilot"
  done
  [[ -n "$base" && -n "$head" ]] || refuse "no base or head"
  changed="$(git diff --no-renames --name-only "$base" "$head" -- .github/ 2>/dev/null)" || refuse "git diff failed"
  [[ -z "$changed" ]] || refuse ".github/ changed"
  echo "trusted=true"; echo "trust_reason=same-repo, non-bot, no .github/ change"
}

admit() {
  local out merge cls app srv PR
  [[ "${WF_PATH:-}" == ".github/workflows/ci.yml" ]] || refuse "triggering workflow is not .github/workflows/ci.yml"
  [[ -n "${DEFAULT_BRANCH:-}" ]] || refuse "no default branch"
  PR="$(jq -r --arg b "$DEFAULT_BRANCH" '[.[]? | select(.base.ref == $b)] | if length == 1 then .[0].number else empty end' \
    <<<"${PRS:-[]}" 2>/dev/null)" || PR=""
  [[ "$PR" =~ ^[0-9]+$ ]] || refuse "not exactly one pull request against $DEFAULT_BRANCH"
  git fetch --no-tags --quiet --depth=2 origin "+refs/pull/${PR}/merge:refs/remotes/pr/merge" 2>/dev/null \
    || refuse "fetching refs/pull/${PR}/merge failed"
  merge="$(git rev-parse --verify --quiet 'refs/remotes/pr/merge^{commit}')" || refuse "no merge commit"
  [[ "$merge" =~ ^[0-9a-f]{40}$ ]] || refuse "merge commit is not a SHA"
  out="$(rule "${merge}^1" "$merge")"
  grep -qx 'trusted=true' <<<"$out" || { echo "$out"; exit 0; }
  cls="$(bash "$HERE/classify-changes.sh" pull_request "${merge}^1" "$merge" 2>/dev/null)" || refuse "classifier failed"
  app="$(sed -n 's/^app_e2e=//p' <<<"$cls")"; srv="$(sed -n 's/^server=//p' <<<"$cls")"
  [[ "$app" =~ ^(true|false)$ && "$srv" =~ ^(true|false)$ ]] || refuse "classifier output is malformed"
  [[ "$app" == true || "$srv" == true ]] || refuse "no heavy suite selected"
  echo "admitted=true"; echo "merge=$merge"; echo "app_e2e=$app"; echo "server=$srv"
  echo "trust_reason=admitted"
}

case "${1:-}" in
  pr) rule "${2:-}" "${3:-}" ;;
  admit) admit ;;
  *) refuse "unknown mode '${1:-}'" ;;
esac

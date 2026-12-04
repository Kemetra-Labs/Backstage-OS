#!/usr/bin/env bash
# GitLab side of the impact-aware CI (BACK-220). It decides nothing about paths: the canonical classifier
# (.github/scripts/classify-changes.sh) does that, unchanged. This script only
#   1. maps the GitLab pipeline source to the event name the classifier knows,
#   2. runs the classifier and validates its output fail-closed (the GitHub gate, ci-gate.sh, does the same for its flags),
#   3. writes child-pipeline.yml with one include per selected suite.
# A flag that is missing, duplicated or not exactly true|false, a flag this script does not know, a mode that disagrees with the
# flags, or a missing fragment file stops the pipeline. It never drops a suite silently.
#
# Env in:  CI_PIPELINE_SOURCE, CI_MERGE_REQUEST_DIFF_BASE_SHA, CI_COMMIT_BEFORE_SHA
# Env opt: CLASSIFIER (default .github/scripts/classify-changes.sh), FRAGMENT_DIR (default .gitlab/ci/jobs),
#          OUT_DIR (default .), HEAD_REF (default HEAD),
#          HEAVY_CONFIG (default .circleci/heavy-suite.json): its `executor` (native | circleci) says who executes the ROUTED
#          suites (owner decision 2026-12-03, BACK-221). It is committed and reviewed, and CircleCI reads the same file, so CircleCI
#          runs a suite only when GitLab waits for it. circleci writes the suite's verifier fragment instead of its native
#          fragment, never both. KAWALYS_HEAVY_EXECUTOR=native (a CI/CD variable) is the emergency fallback to native execution;
#          it can only lower the executor to native. Any other value, or an unreadable executor, stops.
#          KAWALYS_AUTO_FALLBACK (on | off, default on): see below.
# Out:     $OUT_DIR/classifier.out, $OUT_DIR/child-pipeline.yml, and a "Selected / Skipped" summary on stdout.
# Tests:   .gitlab/ci/test-select-suites.sh
set -uo pipefail

CLASSIFIER="${CLASSIFIER:-.github/scripts/classify-changes.sh}"
FRAGMENT_DIR="${FRAGMENT_DIR:-.gitlab/ci/jobs}"
OUT_DIR="${OUT_DIR:-.}"
HEAD_REF="${HEAD_REF:-HEAD}"

# classifier flag -> fragment file. Must list every flag the classifier prints (checked below, and against the classifier, ci.yml and ci-gate.sh by check-ci-contract.sh).
PAIRS=(app:app-check.yml app_e2e:app-e2e.yml live_e2e:live-e2e.yml server:server.yml g1:g1.yml pilot:pilot-smoke.yml)
# Heavy suites CircleCI can execute: flag -> verifier fragment. The verifier job proves the CircleCI result for this exact commit
# (.gitlab/ci/circleci/verify.sh); it is the suite's one mandatory executor when the committed executor is circleci.
ROUTED=(app_e2e:app-e2e-circleci.yml)

die() { echo "select-suites: FAIL: $*" >&2; exit 1; }

case "${CI_PIPELINE_SOURCE:-}" in
  merge_request_event) EVENT=pull_request; BASE="${CI_MERGE_REQUEST_DIFF_BASE_SHA:-}" ;;
  push) EVENT=push; BASE="${CI_COMMIT_BEFORE_SHA:-}" ;; # all zeros on a new branch: the classifier turns it into a full run
  *) EVENT=workflow_dispatch; BASE="" ;;                # web, api, anything unknown: the classifier runs every suite
esac

HEAVY_CONFIG="${HEAVY_CONFIG:-.circleci/heavy-suite.json}"
HEAVY_EXECUTOR="$(jq -er '.executor | select(type == "string")' "$HEAVY_CONFIG" 2>/dev/null)" || die "no executor in $HEAVY_CONFIG"
case "$HEAVY_EXECUTOR" in native | circleci) ;; *) die "$HEAVY_CONFIG executor is '$HEAVY_EXECUTOR', not native or circleci" ;; esac
case "${KAWALYS_HEAVY_EXECUTOR:-}" in
  "") ;;
  native) HEAVY_EXECUTOR=native ;; # emergency fallback; CircleCI may still run for this commit, but nothing waits for it
  *) die "KAWALYS_HEAVY_EXECUTOR is '$KAWALYS_HEAVY_EXECUTOR': it can only be native (activation is the committed $HEAVY_CONFIG)" ;;
esac
# Automatic executor fallback of a routed suite (docs/CI-STANDARD.md section 2a): on by default; KAWALYS_AUTO_FALLBACK=off (a CI/CD
# or pipeline variable) turns it off, so a CircleCI infrastructure failure fails closed. Validated here, written into the child
# pipeline as PARENT_AUTO_FALLBACK (the verifier reads it), so a pipeline variable reaches the child without trigger forwarding.
case "${KAWALYS_AUTO_FALLBACK:-on}" in
  on | off) AUTO_FALLBACK="${KAWALYS_AUTO_FALLBACK:-on}" ;;
  *) die "KAWALYS_AUTO_FALLBACK is '$KAWALYS_AUTO_FALLBACK': it can only be on or off" ;;
esac
# fragment_for <flag> <native fragment>: the routed fragment when the executor is circleci and the flag is routed, else the native one
fragment_for() {
  local r
  if [[ "$HEAVY_EXECUTOR" == circleci ]]; then
    for r in "${ROUTED[@]}"; do [[ "${r%%:*}" == "$1" ]] && { echo "${r#*:}"; return; }; done
  fi
  echo "$2"
}

mkdir -p "$OUT_DIR"
OUT="$OUT_DIR/classifier.out"
bash "$CLASSIFIER" "$EVENT" "$BASE" "$HEAD_REF" | tee "$OUT"
[[ "${PIPESTATUS[0]}" -eq 0 ]] || die "classifier exited non-zero"

mode="$(sed -n 's/^mode=//p' "$OUT")"
[[ "$(grep -c '^mode=' "$OUT")" -eq 1 ]] || die "expected exactly one mode= line"
case "$mode" in selective | docs | full) ;; *) die "unknown mode '$mode'" ;; esac
grep -q '^reason=.' "$OUT" || die "no reason= line"

# Every line of the form key=true|false is a suite flag; every other key must be mode or reason.
known=" "
for pair in "${PAIRS[@]}"; do known="$known${pair%%:*} "; done
while IFS='=' read -r key value || [[ -n "$key" ]]; do # `|| [[ -n ]]`: a last line without a newline must still be validated
  case "$key" in "" | mode | reason) continue ;; esac
  [[ "$known" == *" $key "* ]] || die "classifier printed unknown key '$key'; add it to PAIRS and to the fragment table (canonical policy drift)"
  [[ "$value" == true || "$value" == false ]] || die "flag $key is '$value', not true or false"
done <"$OUT"

selected=() skipped=()
for pair in "${PAIRS[@]}"; do
  flag="${pair%%:*}"; file="$(fragment_for "${pair%%:*}" "${pair#*:}")"
  [[ "$(grep -c "^$flag=" "$OUT")" -eq 1 ]] || die "flag $flag must appear exactly once"
  if grep -qx "$flag=true" "$OUT"; then
    [[ -f "$FRAGMENT_DIR/$file" ]] || die "flag $flag is true but $FRAGMENT_DIR/$file does not exist"
    selected+=("$flag")
  else
    skipped+=("$flag")
  fi
done

# The mode must agree with the flags: full runs everything, docs runs nothing.
[[ "$mode" != full || "${#skipped[@]}" -eq 0 ]] || die "mode=full but suites skipped: ${skipped[*]}"
[[ "$mode" != docs || "${#selected[@]}" -eq 0 ]] || die "mode=docs but suites selected: ${selected[*]}"

{
  echo "include:"
  for pair in "${PAIRS[@]}"; do
    flag="${pair%%:*}"
    for s in "${selected[@]}"; do
      [[ "$s" == "$flag" ]] && echo "  - local: .gitlab/ci/jobs/$(fragment_for "$flag" "${pair#*:}")"
    done
  done
  # A child pipeline needs at least one job.
  [[ "${#selected[@]}" -gt 0 ]] || echo "  - local: .gitlab/ci/jobs/noop.yml"
  echo "variables:"
  echo "  PARENT_AUTO_FALLBACK: '$AUTO_FALLBACK'" # quoted: YAML 1.1 reads a bare on/off as a boolean
} >"$OUT_DIR/child-pipeline.yml"

[[ "$(grep -c '^  - local:' "$OUT_DIR/child-pipeline.yml")" -eq "$(( ${#selected[@]} > 0 ? ${#selected[@]} : 1 ))" ]] \
  || die "child pipeline does not list exactly the selected suites"

cat "$OUT_DIR/child-pipeline.yml"
echo "Selected (${mode}): ${selected[*]:-none}"
echo "Skipped: ${skipped[*]:-none}"
echo "Heavy executor: $HEAVY_EXECUTOR"
echo "Automatic executor fallback: $AUTO_FALLBACK"

#!/usr/bin/env bash
# The required aggregate check (BACK-93). Reads the workflow's `needs` context as JSON from $NEEDS and fails unless:
#   - the classify job succeeded and every suite flag it produced is exactly "true" or "false";
#   - every job whose suite was selected succeeded AND reported ran=true from its last step;
#   - every job whose suite was not selected was skipped (a run the classifier did not ask for means the wiring drifted).
# A failed, cancelled, missing or unexpectedly skipped job therefore fails the gate; it never passes on a skip it did not expect.
# Depot delegation (docs/CI-DEPOT-RUNNERS.md): classify's `delegate` must be exactly true or false.
#   - false: the rules above, and `depot-result` must be skipped.
#   - true, for a selected app_e2e or server: fail if depot-result reports `failure`; pass if depot-result succeeded,
#     reports `success` and the GitHub-hosted job was skipped, or if the GitHub-hosted job succeeded with ran=true (the
#     fallback); fail otherwise. Every other job follows the rules above.
# Tests: .github/scripts/test-ci-gate.sh
set -uo pipefail

# job name -> classifier flag that selects it
JOBS=(root:root app-check:app app-e2e:app_e2e live-e2e:live_e2e server:server g1:g1 pilot-smoke:pilot)

die() { echo "ci-gate: FAIL: $*" >&2; exit 1; }

[[ -n "${NEEDS:-}" ]] || die "NEEDS is empty"
jq -e 'type == "object"' >/dev/null 2>&1 <<<"$NEEDS" || die "NEEDS is not a JSON object"

get() { jq -r "$1 // \"<missing>\"" <<<"$NEEDS"; }

[[ "$(get '.classify.result')" == "success" ]] || die "classify job result is $(get '.classify.result')"
echo "Classifier: mode=$(get '.classify.outputs.mode'), reason=$(get '.classify.outputs.reason')"

STATUS=0
delegate="$(get '.classify.outputs.delegate')"
dr_result="$(get '."depot-result".result')"
case "$delegate" in
  false)
    if [[ "$dr_result" == "skipped" ]]; then echo "  ok    depot-result: not delegated, skipped"
    else echo "  FAIL  depot-result: not delegated, but result=$dr_result" >&2; STATUS=1; fi
    ;;
  true) echo "  info  delegated to Depot: depot-result=$dr_result" ;;
  *) echo "  FAIL  classifier output delegate is '$delegate'" >&2; STATUS=1 ;;
esac

for entry in "${JOBS[@]}"; do
  job="${entry%%:*}"; flag="${entry#*:}"
  want="$(get ".classify.outputs.\"$flag\"")"
  result="$(get ".\"$job\".result")"
  ran="$(get ".\"$job\".outputs.ran")"
  if [[ "$delegate" == "true" && "$want" == "true" && ( "$flag" == "app_e2e" || "$flag" == "server" ) ]]; then
    dr="$(get ".\"depot-result\".outputs.\"$flag\"")"
    if [[ "$dr" == "failure" ]]; then
      echo "  FAIL  $job: failed on Depot" >&2; STATUS=1
    elif [[ "$dr_result" == "success" && "$dr" == "success" && "$result" == "skipped" ]]; then
      echo "  ok    $job: selected, passed on Depot"
    elif [[ "$result" == "success" && "$ran" == "true" ]]; then
      echo "  ok    $job: selected, Depot result '$dr', passed on the GitHub-hosted fallback"
    else
      echo "  FAIL  $job: selected, Depot result '$dr' (depot-result=$dr_result), GitHub-hosted result=$result ran=$ran" >&2
      STATUS=1
    fi
    continue
  fi
  case "$want" in
    true)
      if [[ "$result" == "success" && "$ran" == "true" ]]; then
        echo "  ok    $job: selected, succeeded, ran"
      else
        echo "  FAIL  $job: selected, but result=$result ran=$ran" >&2; STATUS=1
      fi
      ;;
    false)
      if [[ "$result" == "skipped" ]]; then
        echo "  ok    $job: not selected, skipped"
      else
        echo "  FAIL  $job: not selected, but result=$result" >&2; STATUS=1
      fi
      ;;
    *) echo "  FAIL  $job: classifier flag $flag is '$want'" >&2; STATUS=1 ;;
  esac
done

[[ "$STATUS" -eq 0 ]] || die "one or more jobs did not match the classification"
echo "ci-gate: all selected suites ran and passed"

#!/bin/sh
# Smart CI executor fallback (BACK-221; policy: docs/CI-STANDARD.md section 2a). Turns the verifier's verdict into the downstream
# pipeline the job `app-e2e-executor` runs, so the browser suite of this exact commit always ends with one evidence-backed result:
#   verify exit 0  (CircleCI passed)            -> fallback-none.yml: one attribution job, no second test run
#   verify exit 75 (verified infrastructure)    -> fallback-native.yml: the native GitLab suite (.gitlab/ci/jobs/app-e2e.yml) on
#                                                  the same commit, an attribution job and the late CircleCI result check
#   anything else  (test failure, ambiguous)    -> no plan; exits with the verifier's code, so the job fails and nothing reruns
# Env: PARENT_PIPELINE_SOURCE, PARENT_SOURCE_BRANCH (from `gate`), written into the plan.
# Both plans are committed, reviewed files; this script only copies one and appends the decision as variables, after validating
# them (exact 40-hex commit, known executor and verdict, a reason in a small safe character set). Any doubt exits 1: fail closed.
#
#   executor-plan.sh <verify exit code> <decision dotenv> <output yml>
# Tests: .gitlab/ci/circleci/test-executor-plan.sh
set -eu
rc="$1" decision="$2" out="$3"
here="$(cd "$(dirname "$0")" && pwd)"
die() { echo "[FAIL] executor-plan: $*" >&2; rm -f "$out"; exit 1; }
rm -f "$out"
case "$rc" in
  0) plan="$here/fallback-none.yml" want_by=circleci want_verdict=pass ;;
  75) plan="$here/fallback-native.yml" want_by=native-fallback want_verdict=infra ;;
  *) echo "executor-plan: verifier exit $rc: no fallback (a test failure or ambiguous evidence is never bypassed)"; exit "$rc" ;;
esac
[ -f "$decision" ] || die "no decision file $decision"
val() { v=$(grep "^$1=" "$decision" | head -n 2); [ "$(printf '%s\n' "$v" | grep -c .)" -eq 1 ] || die "$1 missing or repeated"; printf '%s' "${v#*=}"; }
sha=$(val KAWALYS_HEAVY_SHA)
by=$(val KAWALYS_HEAVY_EXECUTED_BY)
verdict=$(val KAWALYS_HEAVY_VERDICT)
reason=$(val KAWALYS_HEAVY_REASON)
circle=$(val KAWALYS_HEAVY_CIRCLECI_PIPELINE)
printf '%s' "$sha" | grep -Eqx '[0-9a-f]{40}' || die "commit '$sha' is not a full SHA"
[ "$sha" = "$(git rev-parse HEAD)" ] || die "decision commit $sha is not the checked-out commit $(git rev-parse HEAD)"
[ "$by" = "$want_by" ] || die "executor '$by' contradicts verifier exit $rc (want $want_by)"
[ "$verdict" = "$want_verdict" ] || die "verdict '$verdict' contradicts verifier exit $rc (want $want_verdict)"
printf '%s' "$reason" | grep -Eqx "[A-Za-z0-9 ._:/()=,-]{1,240}" || die "reason is empty or has unexpected characters"
printf '%s' "$circle" | grep -Eqx '[A-Za-z0-9-]{1,64}' || die "CircleCI pipeline id '$circle' is invalid"
# The downstream pipeline needs the parent's source (interruptible rules) and branch (late check); they are written into the plan,
# not passed as trigger variables, so nothing depends on how GitLab forwards variables across a second level of child pipelines.
src="${PARENT_PIPELINE_SOURCE:-}" br="${PARENT_SOURCE_BRANCH:-}"
printf '%s' "$src" | grep -Eqx '[a-z_]{1,40}' || die "PARENT_PIPELINE_SOURCE '$src' is invalid"
[ -n "$br" ] && [ "$(printf '%s\n' "$br" | wc -l)" -eq 1 ] || die "PARENT_SOURCE_BRANCH is empty or not one line"
br_q=$(printf '%s' "$br" | sed "s/'/''/g") # YAML single-quoted
[ -f "$plan" ] || die "missing plan $plan"
{
  cat "$plan"
  echo ""
  echo "# Appended by executor-plan.sh: the verifier's decision (validated)."
  echo "variables:"
  echo "  PARENT_PIPELINE_SOURCE: '$src'"
  echo "  PARENT_SOURCE_BRANCH: { value: '$br_q', expand: false } # a branch name may contain \$: never expanded"
  echo "  KAWALYS_HEAVY_SHA: '$sha'"
  echo "  KAWALYS_HEAVY_EXECUTED_BY: '$by'"
  echo "  KAWALYS_HEAVY_VERDICT: '$verdict'"
  echo "  KAWALYS_HEAVY_REASON: '$reason'"
  echo "  KAWALYS_HEAVY_CIRCLECI_PIPELINE: '$circle'"
} > "$out"
echo "executor-plan: executed by $by ($verdict): $reason"
echo "executor-plan: downstream plan $(basename "$plan") for commit $sha"
exit "$rc"

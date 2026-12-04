#!/bin/sh
# Tests for executor-plan.sh and the two committed fallback plans (Smart CI executor fallback, BACK-221; docs/CI-STANDARD.md 2a).
# No network, no pipeline: a throwaway git repo gives the checked-out commit. Needs git and python3 with PyYAML.
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
PASSED=0 FAILED=0
ok() { PASSED=$((PASSED+1)); }
bad() { FAILED=$((FAILED+1)); echo "FAIL [$1]"; [ -f "$T/log" ] && cat "$T/log"; }
mkdir -p "$T/repo" && cd "$T/repo" && git init -q && git -c user.email=ci@example.invalid -c user.name=ci commit -q --allow-empty -m x
SHA="$(git rev-parse HEAD)"
OTHER=0123456789abcdef0123456789abcdef01234567
# decision <file> <sha> <executed_by> <verdict> [reason] [pipeline]
decision() { printf 'KAWALYS_HEAVY_VERDICT=%s\nKAWALYS_HEAVY_EXECUTED_BY=%s\nKAWALYS_HEAVY_REASON=%s\nKAWALYS_HEAVY_SHA=%s\nKAWALYS_HEAVY_CIRCLECI_PIPELINE=%s\n' \
  "$4" "$3" "${5-workflow kawalys-heavy is failed: job(s) app-e2e-webkit ended infrastructure_fail}" "$2" "${6:-0b6b2c1e-1111-4222-8333-944455556666}" > "$1"; }
# plan <want exit> <label> <verify rc> <decision file> [env...]
plan() { want="$1" label="$2" vrc="$3" dec="$4"; shift 4; rm -f "$T/out.yml"; rc=0
  env PARENT_PIPELINE_SOURCE=merge_request_event PARENT_SOURCE_BRANCH="feature/x" "$@" sh "$HERE/executor-plan.sh" "$vrc" "$dec" "$T/out.yml" > "$T/log" 2>&1 || rc=$?
  if [ "$rc" -eq "$want" ]; then ok; else bad "$label: want exit $want got $rc"; fi; }
yq() { python3 -c 'import sys, yaml; d = yaml.safe_load(open(sys.argv[1])); print(eval(sys.argv[2]))' "$@"; }

# CircleCI passed: the attribution-only plan, no second test run
decision "$T/pass.env" "$SHA" circleci pass "pipeline p1 workflow w1 (kawalys-heavy) success"
plan 0 pass 0 "$T/pass.env"
[ "$(yq "$T/out.yml" 'sorted(k for k in d if k != "variables")')" = "['app-e2e-executor-attribution']" ] && ok || bad "pass plan runs only the attribution job"
[ "$(yq "$T/out.yml" 'd["variables"]["KAWALYS_HEAVY_EXECUTED_BY"]')" = circleci ] && ok || bad "pass plan attributes CircleCI"
[ "$(yq "$T/out.yml" 'd["variables"]["KAWALYS_HEAVY_SHA"]')" = "$SHA" ] && ok || bad "pass plan records the exact commit"
# verified infrastructure failure: the native suite on the same commit, attribution and the late check
decision "$T/infra.env" "$SHA" native-fallback infra
plan 75 infra 75 "$T/infra.env"
[ "$(yq "$T/out.yml" 'd["include"]')" = "[{'local': '.gitlab/ci/jobs/app-e2e.yml'}]" ] && ok || bad "native plan includes the unchanged native suite"
[ "$(yq "$T/out.yml" 'sorted(k for k in d if k not in ("variables", "include"))')" = "['app-e2e-fallback-attribution', 'app-e2e-fallback-late-check']" ] && ok || bad "native plan jobs"
[ "$(yq "$T/out.yml" 'd["variables"]["KAWALYS_HEAVY_EXECUTED_BY"] + " " + d["variables"]["KAWALYS_HEAVY_VERDICT"]')" = "native-fallback infra" ] && ok || bad "native plan attribution"
[ "$(yq "$T/out.yml" 'd["variables"]["PARENT_PIPELINE_SOURCE"] + " " + d["variables"]["PARENT_SOURCE_BRANCH"]["value"]')" = "merge_request_event feature/x" ] && ok || bad "parent source and branch reach the plan"
grep -q "infrastructure_fail" "$T/out.yml" && ok || bad "native plan carries the fallback reason"
# a genuine test failure or ambiguous evidence: no plan, the verifier's code is kept (the job fails, nothing reruns)
decision "$T/test.env" "$SHA" none test_failure
plan 1 test_failure 1 "$T/test.env"
[ ! -f "$T/out.yml" ] && ok || bad "no plan after a test failure"
plan 1 ambiguous_no_decision 1 "$T/missing.env"
[ ! -f "$T/out.yml" ] && ok || bad "no plan after ambiguous evidence"
plan 2 other_code 2 "$T/test.env"
# contradictions and missing evidence fail closed (exit 1, no plan)
decision "$T/x.env" "$OTHER" native-fallback infra;            plan 1 sha_mismatch 75 "$T/x.env"
decision "$T/x.env" "${SHA%????????????????????????????}" native-fallback infra; plan 1 short_sha 75 "$T/x.env"
decision "$T/x.env" "$SHA" circleci pass;                      plan 1 exit75_but_pass_decision 75 "$T/x.env"
decision "$T/x.env" "$SHA" native-fallback infra;              plan 1 exit0_but_infra_decision 0 "$T/x.env"
decision "$T/x.env" "$SHA" native-fallback test_failure;       plan 1 exit75_but_test_failure 75 "$T/x.env"
plan 1 no_decision_file 75 "$T/none.env"
decision "$T/x.env" "$SHA" native-fallback infra "bad 'quote: injection"; plan 1 unsafe_reason 75 "$T/x.env"
decision "$T/x.env" "$SHA" native-fallback infra "" ;          plan 1 empty_reason 75 "$T/x.env"
decision "$T/x.env" "$SHA" native-fallback infra; echo "KAWALYS_HEAVY_SHA=$SHA" >> "$T/x.env"; plan 1 repeated_key 75 "$T/x.env"
decision "$T/x.env" "$SHA" native-fallback infra; plan 1 bad_parent_source 75 "$T/x.env" PARENT_PIPELINE_SOURCE='x: y'
plan 1 empty_branch 75 "$T/x.env" PARENT_SOURCE_BRANCH=
[ ! -f "$T/out.yml" ] && ok || bad "a refused plan leaves no file behind"
# a branch name with a quote is escaped, never injected
plan 75 quoted_branch 75 "$T/infra.env" PARENT_SOURCE_BRANCH="it's/x"
[ "$(yq "$T/out.yml" 'd["variables"]["PARENT_SOURCE_BRANCH"]["value"]')" = "it's/x" ] && ok || bad "branch with a quote is kept verbatim"
plan 75 dollar_branch 75 "$T/infra.env" PARENT_SOURCE_BRANCH='x$CIRCLECI_VERIFIER_TOKEN'
[ "$(yq "$T/out.yml" 'repr(d["variables"]["PARENT_SOURCE_BRANCH"])')" = "{'value': 'x\$CIRCLECI_VERIFIER_TOKEN', 'expand': False}" ] && ok || bad "a branch with \$ is never expanded: $(yq "$T/out.yml" 'repr(d["variables"]["PARENT_SOURCE_BRANCH"])')"

# the committed plans: no top-level variables (executor-plan.sh appends them), every job on the parent's interruptible rules, the
# late check is a deployment in the protected token environment, runs alongside the native suite, and only in late mode
plans_ok="$(python3 - "$HERE/fallback-native.yml" "$HERE/fallback-none.yml" "$ROOT/.gitlab/ci/jobs/app-e2e.yml" <<'EOF' | tr -d '\r'
import sys, yaml
native, none, suite = (yaml.safe_load(open(p)) for p in sys.argv[1:4])
bad = []
for name, d in (("fallback-native", native), ("fallback-none", none)):
    if "variables" in d:
        bad.append("%s has top-level variables" % name)
    for job, spec in d.items():
        if job in ("include",) or job.startswith("."):
            continue
        rules = spec.get("rules", [])
        if not rules or "if" in rules[-1] or spec.get("when") in ("manual", "never") or spec.get("allow_failure") not in (None, False):
            bad.append("%s: %s can be skipped or fail silently" % (name, job))
if native.get("include") != [{"local": ".gitlab/ci/jobs/app-e2e.yml"}]:
    bad.append("native plan does not include the native suite")
suite_jobs = sorted(k for k in suite if not k.startswith("."))
late = native.get("app-e2e-fallback-late-check", {})
# The late check runs alongside the native suite (its wait overlaps the tests); it needs only the attribution, which proves the
# decided commit. Both stay mandatory jobs of the same pipeline (no allow_failure, checked above), so neither verdict can be skipped.
if late.get("needs") != ["app-e2e-fallback-attribution"]:
    bad.append("late check needs %r, not exactly the attribution" % (late.get("needs"),))
# Running alongside the suite, it must still give CircleCI time to report: a late webhook or queued setup, and a slow run.
lv = late.get("variables", {})
if int(lv.get("VERIFY_START_TIMEOUT", 0)) < 600 or int(lv.get("VERIFY_LATE_TIMEOUT", 0)) < 1200:
    bad.append("late check reads CircleCI too briefly: start %s s, late %s s" % (lv.get("VERIFY_START_TIMEOUT"), lv.get("VERIFY_LATE_TIMEOUT")))
env = late.get("environment", {})
if env.get("name") != "circleci-verify" or env.get("action", "start") != "start":
    bad.append("late check is not a deployment in the protected circleci-verify environment")
script = " ".join(late.get("script", []))
if "VERIFY_MODE=late VERIFY_FALLBACK=0" not in script or "unset VERIFY_SHA CIRCLECI_API" not in script:
    bad.append("late check is not a hook-free late-mode verify")
if "KAWALYS_HEAVY_SHA" not in " ".join(native.get("app-e2e-fallback-attribution", {}).get("script", [])):
    bad.append("attribution does not check the decided commit")
print("; ".join(bad))
EOF
)"
[ -z "$plans_ok" ] && ok || { FAILED=$((FAILED+1)); echo "FAIL [plans]: $plans_ok"; }
echo "test-executor-plan: $PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]

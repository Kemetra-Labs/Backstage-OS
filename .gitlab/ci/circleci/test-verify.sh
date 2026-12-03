#!/bin/sh
# Tests for verify.sh (BACK-221 A4) against a fake CircleCI API served from files (file:// URLs through curl). No network.
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
PASSED=0 FAILED=0
# curl drops the query and decodes %XX in file:// URLs, so a shim maps "?" to "_Q_" and "%" to "_P_" before calling the real curl. This keeps the branch
# filter under test: a request without the exact encoded branch finds no fake file and fails.
REAL_CURL="$(command -v curl)"; mkdir -p "$T/bin"
printf '#!/bin/sh\nfor a do shift; case "$a" in file://*) a=$(printf %%s "$a" | sed "s/?/_Q_/; s/%%/_P_/g");; esac; set -- "$@" "$a"; done\nexec "%s" "$@"\n' "$REAL_CURL" > "$T/bin/curl"
chmod +x "$T/bin/curl"; PATH="$T/bin:$PATH"; export PATH
SHA=0123456789abcdef0123456789abcdef01234567
OLD=89abcdef0123456789abcdef0123456789abcdef
SLUG=circleci/0e8a4c1d-1111-4222-8333-944455556666/23bc7dca-d089-4cae-8391-07b636071cd4
# fake <case> <pipeline revision> <workflow status> <job status>: writes the three API responses for one case.
fake() { d="$T/$1"; mkdir -p "$d/project/$SLUG" "$d/pipeline/p1" "$d/workflow/w1"
  printf '{"items":[{"id":"p0","vcs":{"revision":"%s","branch":"pilot/circleci-webkit"},"trigger":{"type":"webhook"},"state":"created","created_at":"2026-12-01T00:00:00Z"},{"id":"p1","vcs":{"revision":"%s","branch":"pilot/circleci-webkit"},"trigger":{"type":"webhook"},"state":"created","created_at":"2026-12-02T00:00:00Z"}]}' "$OLD" "$2" > "$d/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
  printf '{"items":[{"id":"w0","name":"kawalys-select","status":"success","created_at":"2026-12-02T00:00:00Z"},{"id":"w1","name":"kawalys-heavy","status":"%s","created_at":"2026-12-02T00:00:01Z"}]}' "$3" > "$d/pipeline/p1/workflow"
  printf '{"items":[{"name":"webkit","status":"success"},{"name":"app-e2e-complete","status":"%s"}]}' "$4" > "$d/workflow/w1/job"; }
run() { want="$1" label="$2" dir="$3"; shift 3
  if env CIRCLECI_API="file://$T/$dir" VERIFY_SHA="$SHA" VERIFY_TIMEOUT=0 VERIFY_INTERVAL=0 CIRCLECI_VERIFIER_TOKEN=x "$@" \
       ${SH:-sh} "$HERE/verify.sh" "$SLUG" pilot/circleci-webkit kawalys-heavy app-e2e-complete > "$T/out" 2>&1; then rc=0; else rc=1; fi
  if { [ "$want" = ok ] && [ $rc -eq 0 ]; } || { [ "$want" = fail ] && [ $rc -ne 0 ]; }; then PASSED=$((PASSED+1)); else FAILED=$((FAILED+1)); echo "FAIL [$label]: $(cat "$T/out")"; fi; }
fake good "$SHA" success success;        run ok   success good
fake stale "$OLD" success success;       run fail stale_commit_only stale
fake wffail "$SHA" failed success;       run fail workflow_failed wffail
fake cancel "$SHA" canceled success;     run fail workflow_canceled cancel
fake running "$SHA" running success;     run fail still_running_at_deadline running
fake jobfail "$SHA" success failed;      run fail required_job_failed jobfail
fake nojob "$SHA" success success; printf '{"items":[{"name":"webkit","status":"success"}]}' > "$T/nojob/workflow/w1/job"; run fail required_job_missing nojob
fake nowf "$SHA" success success; printf '{"items":[{"id":"w1","name":"other","status":"success","created_at":"x"}]}' > "$T/nowf/pipeline/p1/workflow"; run fail workflow_missing nowf
mkdir -p "$T/down";                      run fail api_unreachable down
run fail no_token good CIRCLECI_VERIFIER_TOKEN=
run fail bad_sha good VERIFY_SHA=xyz
# the slug and branch arguments: an unset org id or branch must fail before any request
for bad in circleci//23bc7dca-d089-4cae-8391-07b636071cd4 circleci/org/proj "circleci/../x" "$SLUG/extra"; do
  if env CIRCLECI_API="file://$T/good" VERIFY_SHA="$SHA" VERIFY_TIMEOUT=0 CIRCLECI_VERIFIER_TOKEN=x ${SH:-sh} "$HERE/verify.sh" "$bad" pilot/circleci-webkit kawalys-heavy app-e2e-complete >/dev/null 2>&1
  then FAILED=$((FAILED+1)); echo "FAIL [bad_slug $bad]"; else PASSED=$((PASSED+1)); fi
done
if env CIRCLECI_API="file://$T/good" VERIFY_SHA="$SHA" VERIFY_TIMEOUT=0 CIRCLECI_VERIFIER_TOKEN=x ${SH:-sh} "$HERE/verify.sh" "$SLUG" "" kawalys-heavy app-e2e-complete >/dev/null 2>&1
then FAILED=$((FAILED+1)); echo "FAIL [empty_branch]"; else PASSED=$((PASSED+1)); fi
# the newest pipeline for the commit decides: an older green pipeline cannot hide a newer failed rerun
fake rerun "$SHA" failed success
printf '{"items":[{"id":"p2","vcs":{"revision":"%s","branch":"pilot/circleci-webkit"},"trigger":{"type":"webhook"},"created_at":"2026-12-01T00:00:00Z"},{"id":"p1","vcs":{"revision":"%s","branch":"pilot/circleci-webkit"},"trigger":{"type":"webhook"},"created_at":"2026-12-02T00:00:00Z"}]}' "$SHA" "$SHA" > "$T/rerun/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
mkdir -p "$T/rerun/pipeline/p2"; printf '{"items":[{"id":"w2","name":"kawalys-heavy","status":"success","created_at":"2026-12-01T00:00:01Z"}]}' > "$T/rerun/pipeline/p2/workflow"
run fail newest_pipeline_failed rerun
# provenance: a newer pipeline for the commit that an API call or another branch produced is ignored, so it cannot replace the
# push-triggered result (here the push-triggered one failed and the injected one is green)
fake inject "$SHA" failed success
mkdir -p "$T/inject/pipeline/p9" "$T/inject/workflow/w9"
printf '{"items":[{"id":"p1","vcs":{"revision":"%s","branch":"pilot/circleci-webkit"},"trigger":{"type":"webhook"},"created_at":"2026-12-02T00:00:00Z"},{"id":"p9","vcs":{"revision":"%s","branch":"pilot/circleci-webkit"},"trigger":{"type":"api"},"created_at":"2026-12-03T00:00:00Z"},{"id":"p8","vcs":{"revision":"%s","branch":"other"},"trigger":{"type":"webhook"},"created_at":"2026-12-03T00:00:01Z"}]}' "$SHA" "$SHA" "$SHA" > "$T/inject/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
printf '{"items":[{"id":"w9","name":"kawalys-heavy","status":"success","created_at":"2026-12-03T00:00:01Z"}]}' > "$T/inject/pipeline/p9/workflow"
printf '{"items":[{"name":"app-e2e-complete","status":"success"}]}' > "$T/inject/workflow/w9/job"
run fail api_triggered_pipeline_ignored inject
# an API-triggered pipeline alone is no result at all
fake apionly "$SHA" success success
sed -i 's/"type":"webhook"/"type":"api"/g' "$T/apionly/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
run fail api_triggered_only apionly
# an errored pipeline (invalid config) fails at once, it does not wait for the deadline
fake errored "$SHA" success success
sed -i 's/"state":"created"/"state":"errored"/g' "$T/errored/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
if env CIRCLECI_API="file://$T/errored" VERIFY_SHA="$SHA" VERIFY_TIMEOUT=600 VERIFY_INTERVAL=600 CIRCLECI_VERIFIER_TOKEN=x ${SH:-sh} "$HERE/verify.sh" "$SLUG" pilot/circleci-webkit kawalys-heavy app-e2e-complete > "$T/out" 2>&1
then FAILED=$((FAILED+1)); echo "FAIL [errored_pipeline accepted]"; elif grep -q errored "$T/out"; then PASSED=$((PASSED+1)); else FAILED=$((FAILED+1)); echo "FAIL [errored_pipeline]: $(cat "$T/out")"; fi
# the setup workflow decides whether CircleCI has work: finished without the heavy workflow (switch or Smart CI selection differs
# from GitLab's) fails fast, a failed setup fails fast, a setup still running waits (and fails at the deadline)
fast() { # fast <label> <case dir> <expected text>: must fail well before a 600 s deadline, naming the reason
  if env CIRCLECI_API="file://$T/$2" VERIFY_SHA="$SHA" VERIFY_TIMEOUT=600 VERIFY_INTERVAL=0 CIRCLECI_VERIFIER_TOKEN=x ${SH:-sh} "$HERE/verify.sh" "$SLUG" pilot/circleci-webkit kawalys-heavy app-e2e-complete > "$T/out" 2>&1
  then FAILED=$((FAILED+1)); echo "FAIL [$1 accepted]"; elif grep -q "$3" "$T/out"; then PASSED=$((PASSED+1)); else FAILED=$((FAILED+1)); echo "FAIL [$1]: $(cat "$T/out")"; fi; }
fake notsel "$SHA" success success; printf '{"items":[{"id":"w0","name":"kawalys-select","status":"success","created_at":"x"}]}' > "$T/notsel/pipeline/p1/workflow"
fast not_selected_by_circleci notsel "did not start kawalys-heavy"
fake selfail "$SHA" success success; printf '{"items":[{"id":"w0","name":"kawalys-select","status":"failed","created_at":"x"}]}' > "$T/selfail/pipeline/p1/workflow"
fast setup_failed selfail "kawalys-select is failed"
fake selrun "$SHA" success success; printf '{"items":[{"id":"w0","name":"kawalys-select","status":"running","created_at":"x"}]}' > "$T/selrun/pipeline/p1/workflow"
run fail setup_still_running_at_deadline selrun
# GitLab-connected projects: vcs.revision is a 12-character short SHA and the full SHA is trigger_parameters.gitlab.checkout_sha
fake gitlab "${SHA%????????????????????????????}" success success
sed -i "s/\"trigger\":{\"type\":\"webhook\"}/\"trigger\":{\"type\":\"webhook\"},\"trigger_parameters\":{\"gitlab\":{\"checkout_sha\":\"CHK\"}}/g" "$T/gitlab/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
sed -i "0,/CHK/s//$OLD/; s/CHK/$SHA/" "$T/gitlab/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
run ok gitlab_checkout_sha gitlab
# a different commit that shares the short SHA (same 12-character revision, other checkout_sha) is never accepted
fake prefix "${SHA%????????????????????????????}" success success
OTHER="${SHA%????????????????????????????}ffffffffffffffffffffffffffff"
sed -i "s/\"trigger\":{\"type\":\"webhook\"}/\"trigger\":{\"type\":\"webhook\"},\"trigger_parameters\":{\"gitlab\":{\"checkout_sha\":\"$OTHER\"}}/g" "$T/prefix/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
run fail short_sha_prefix_only prefix
# no match: the recorded fields are printed once so a mismatch can be diagnosed
grep -q "newest pipelines on this branch: trigger=webhook" "$T/out" && PASSED=$((PASSED+1)) || { FAILED=$((FAILED+1)); echo "FAIL [no_match_diagnostic]: $(cat "$T/out")"; }
# GitLab API shape as recorded on 2026-12-03: no vcs block, only trigger_parameters.gitlab (checkout_sha, branch)
fake glshape "$SHA" success success
printf '{"items":[{"id":"p1","trigger":{"type":"webhook"},"trigger_parameters":{"gitlab":{"checkout_sha":"%s"}},"state":"created","created_at":"2026-12-02T00:00:00Z"}]}' "$SHA" > "$T/glshape/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
run ok gitlab_no_vcs_block glshape
fake glbranch "$SHA" success success
printf '{"items":[{"id":"p1","trigger":{"type":"webhook"},"trigger_parameters":{"gitlab":{"checkout_sha":"%s","branch":"pilot/circleci-webkit"}},"state":"created","created_at":"2026-12-02T00:00:00Z"}]}' "$SHA" > "$T/glbranch/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
run ok gitlab_branch_matches glbranch
fake glother "$SHA" success success
printf '{"items":[{"id":"p1","trigger":{"type":"webhook"},"trigger_parameters":{"gitlab":{"checkout_sha":"%s","branch":"other"}},"state":"created","created_at":"2026-12-02T00:00:00Z"}]}' "$SHA" > "$T/glother/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
run fail gitlab_other_branch glother
fake glshort "$SHA" success success
printf '{"items":[{"id":"p1","trigger":{"type":"webhook"},"trigger_parameters":{"gitlab":{"checkout_sha":"%s"}},"state":"created","created_at":"2026-12-02T00:00:00Z"}]}' "${SHA%????????????????????????????}" > "$T/glshort/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
run fail gitlab_short_checkout_sha glshort
# the token is never printed
fake leak "$SHA" success success
env CIRCLECI_API="file://$T/leak" VERIFY_SHA="$SHA" VERIFY_TIMEOUT=0 CIRCLECI_VERIFIER_TOKEN=s3cr3t-token-value ${SH:-sh} "$HERE/verify.sh" "$SLUG" pilot/circleci-webkit kawalys-heavy app-e2e-complete > "$T/out" 2>&1
if grep -q s3cr3t "$T/out"; then FAILED=$((FAILED+1)); echo "FAIL [token_printed]"; else PASSED=$((PASSED+1)); fi
echo "test-verify: $PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]

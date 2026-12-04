#!/bin/sh
# Tests for verify.sh (BACK-221 A4) against a fake CircleCI API served from files (file:// URLs through curl). No network.
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
PASSED=0 FAILED=0
# curl drops the query and decodes %XX in file:// URLs, so a shim maps "?" to "_Q_" and "%" to "_P_" before calling the real curl. This keeps the branch
# filter under test: a request without the exact encoded branch finds no fake file and fails.
REAL_CURL="$(command -v curl)"; mkdir -p "$T/bin"
cat > "$T/bin/curl" <<SHIM
#!/bin/sh
o="" n=0
for a do shift; n=\$((n+1))
  case "\$a" in file://*) a=\$(printf %s "\$a" | sed "s/?/_Q_/; s/%/_P_/g"); f="\${a#file://}";; esac
  [ "\$prev" = -o ] && o="\$a"; prev="\$a"; set -- "\$@" "\$a"
done
if [ -n "\${f:-}" ] && [ -f "\$f.code" ]; then printf '{}' > "\$o"; cat "\$f.code"; exit 0; fi
exec "$REAL_CURL" "\$@"
SHIM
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
  rc=0; env CIRCLECI_API="file://$T/$dir" VERIFY_SHA="$SHA" VERIFY_TIMEOUT=0 VERIFY_INTERVAL=0 VERIFY_FALLBACK=1 CIRCLECI_VERIFIER_TOKEN=x "$@" \
       ${SH:-sh} "$HERE/verify.sh" "$SLUG" pilot/circleci-webkit kawalys-heavy app-e2e-complete > "$T/out" 2>&1 || rc=$?
  case "$want" in ok) w=0 ;; fail) w=1 ;; infra) w=75 ;; esac
  if [ "$rc" -eq "$w" ]; then PASSED=$((PASSED+1)); else FAILED=$((FAILED+1)); echo "FAIL [$label] want exit $w got $rc: $(cat "$T/out")"; fi; }
fake good "$SHA" success success;        run ok   success good
fake stale "$OLD" success success;       run infra stale_commit_only stale # a result for another commit never passes; CircleCI produced none for this one
fake wffail "$SHA" failed success;       run fail workflow_failed wffail
fake cancel "$SHA" canceled success;     run fail workflow_canceled cancel
fake running "$SHA" running success;     run infra still_running_at_deadline running
fake jobfail "$SHA" success failed;      run fail required_job_failed jobfail
fake nojob "$SHA" success success; printf '{"items":[{"name":"webkit","status":"success"}]}' > "$T/nojob/workflow/w1/job"; run fail required_job_missing nojob
fake nowf "$SHA" success success; printf '{"items":[{"id":"w1","name":"other","status":"success","created_at":"x"}]}' > "$T/nowf/pipeline/p1/workflow"; run infra workflow_missing_at_deadline nowf
mkdir -p "$T/down";                      run infra api_unreachable_at_deadline down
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
run infra api_triggered_only apionly # never accepted as a result
# an errored pipeline (invalid config) fails at once, it does not wait for the deadline
fake errored "$SHA" success success
sed -i 's/"state":"created"/"state":"errored"/g' "$T/errored/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
if env CIRCLECI_API="file://$T/errored" VERIFY_SHA="$SHA" VERIFY_TIMEOUT=600 VERIFY_INTERVAL=600 CIRCLECI_VERIFIER_TOKEN=x ${SH:-sh} "$HERE/verify.sh" "$SLUG" pilot/circleci-webkit kawalys-heavy app-e2e-complete > "$T/out" 2>&1
then FAILED=$((FAILED+1)); echo "FAIL [errored_pipeline accepted]"; elif grep -q errored "$T/out"; then PASSED=$((PASSED+1)); else FAILED=$((FAILED+1)); echo "FAIL [errored_pipeline]: $(cat "$T/out")"; fi
# the setup workflow decides whether CircleCI has work: finished without the heavy workflow (switch or Smart CI selection differs
# from GitLab's) fails fast, a failed setup fails fast, a setup still running waits (and fails at the deadline)
fast() { # fast <label> <case dir> <expected text> [want exit, default 1] [env...]: must end well before a 600 s deadline, naming the reason
  l="$1" d="$2" t="$3" w="${4:-1}"; [ $# -ge 4 ] && shift 4 || shift 3
  rc=0; env CIRCLECI_API="file://$T/$d" VERIFY_SHA="$SHA" VERIFY_TIMEOUT=600 VERIFY_INTERVAL=0 VERIFY_FALLBACK=1 CIRCLECI_VERIFIER_TOKEN=x "$@" ${SH:-sh} "$HERE/verify.sh" "$SLUG" pilot/circleci-webkit kawalys-heavy app-e2e-complete > "$T/out" 2>&1 || rc=$?
  if [ "$rc" -eq "$w" ] && grep -q "$t" "$T/out"; then PASSED=$((PASSED+1)); else FAILED=$((FAILED+1)); echo "FAIL [$l] want exit $w got $rc: $(cat "$T/out")"; fi; }
fake notsel "$SHA" success success; printf '{"items":[{"id":"w0","name":"kawalys-select","status":"success","created_at":"x"}]}' > "$T/notsel/pipeline/p1/workflow"
fast not_selected_by_circleci notsel "did not start kawalys-heavy"
fake selfail "$SHA" success success; printf '{"items":[{"id":"w0","name":"kawalys-select","status":"failed","created_at":"x"}]}' > "$T/selfail/pipeline/p1/workflow"
mkdir -p "$T/selfail/workflow/w0"; printf '{"items":[{"name":"select","status":"failed"}]}' > "$T/selfail/workflow/w0/job"
fast setup_failed selfail "kawalys-select is failed"
fake selrun "$SHA" success success; printf '{"items":[{"id":"w0","name":"kawalys-select","status":"running","created_at":"x"}]}' > "$T/selrun/pipeline/p1/workflow"
run infra setup_still_running_at_deadline selrun
# a stalled setup (seen live 2026-12-04: setup jobs never end, no heavy workflow) is infra after VERIFY_START_TIMEOUT, not at the deadline
fast setup_stalled_start_timeout selrun "no kawalys-heavy workflow" 75 VERIFY_START_TIMEOUT=0
fast heavy_missing_start_timeout nowf "no kawalys-heavy workflow" 75 VERIFY_START_TIMEOUT=0
fast late_setup_stalled_native_stands selrun "native fallback verdict stands" 0 VERIFY_MODE=late VERIFY_START_TIMEOUT=0
# ... in the late check the window waits for a late webhook or queued setup: before it ends, a missing heavy workflow is waited for
run ok late_waits_for_heavy_within_start_window selrun VERIFY_MODE=late VERIFY_START_TIMEOUT=600 VERIFY_LATE_TIMEOUT=0
grep -q 'has no kawalys-heavy workflow yet' "$T/out" && PASSED=$((PASSED+1)) || { FAILED=$((FAILED+1)); echo "FAIL [late waits for heavy]: $(cat "$T/out")"; }
# ... and an ended setup is never decided by the window: a failed setup whose job list is unreadable keeps its retry budget
# (here it runs out at the deadline instead), and an infrastructure_fail next to an active setup job keeps waiting for it
fake selfail503 "$SHA" success success; printf '{"items":[{"id":"w0","name":"kawalys-select","status":"failed","created_at":"x"}]}' > "$T/selfail503/pipeline/p1/workflow"
mkdir -p "$T/selfail503/workflow/w0"; echo 503 > "$T/selfail503/workflow/w0/job.code"
run infra setup_failed_unreadable_not_cut_by_window selfail503 VERIFY_START_TIMEOUT=0 VERIFY_API_MAX_FAILS=10
! grep -q 'no kawalys-heavy workflow in CircleCI pipeline' "$T/out" && PASSED=$((PASSED+1)) || { FAILED=$((FAILED+1)); echo "FAIL [failed setup cut by window]: $(cat "$T/out")"; }
run ok late_setup_failed_unreadable_not_cut_by_window selfail503 VERIFY_MODE=late VERIFY_START_TIMEOUT=0 VERIFY_API_MAX_FAILS=10 VERIFY_LATE_TIMEOUT=0
! grep -q 'no kawalys-heavy workflow in CircleCI pipeline' "$T/out" && PASSED=$((PASSED+1)) || { FAILED=$((FAILED+1)); echo "FAIL [late failed setup cut by window]: $(cat "$T/out")"; }
fake selinfrarun "$SHA" success success; printf '{"items":[{"id":"w0","name":"kawalys-select","status":"failing","created_at":"x"}]}' > "$T/selinfrarun/pipeline/p1/workflow"
mkdir -p "$T/selinfrarun/workflow/w0"; printf '{"items":[{"name":"select","status":"infrastructure_fail"},{"name":"other","status":"running"}]}' > "$T/selinfrarun/workflow/w0/job"
run infra setup_infra_next_to_active_not_cut_by_window selinfrarun VERIFY_START_TIMEOUT=0
grep -q 'timed out after' "$T/out" && ! grep -q 'no kawalys-heavy workflow in CircleCI pipeline' "$T/out" && PASSED=$((PASSED+1)) || { FAILED=$((FAILED+1)); echo "FAIL [setup infra+active cut by window]: $(cat "$T/out")"; }
fast heavy_missing_start_timeout_fallback_off nowf "automatic fallback is off" 1 VERIFY_START_TIMEOUT=0 VERIFY_FALLBACK=0
# ... but a heavy workflow that exists and is still running is never cut by the start window: only the deadline ends it
run infra running_heavy_not_cut_by_start_window running VERIFY_START_TIMEOUT=0
grep -q 'timed out after' "$T/out" && ! grep -q 'no kawalys-heavy workflow in CircleCI pipeline' "$T/out" && PASSED=$((PASSED+1)) || { FAILED=$((FAILED+1)); echo "FAIL [running heavy cut by start window]: $(cat "$T/out")"; }
# ... and a setup that finished without the heavy workflow is still the selection mismatch, not infra
fast not_selected_beats_start_window notsel "did not start kawalys-heavy" 1 VERIFY_START_TIMEOUT=0
# GitLab-connected projects: vcs.revision is a 12-character short SHA and the full SHA is trigger_parameters.gitlab.checkout_sha
fake gitlab "${SHA%????????????????????????????}" success success
sed -i "s/\"trigger\":{\"type\":\"webhook\"}/\"trigger\":{\"type\":\"webhook\"},\"trigger_parameters\":{\"gitlab\":{\"checkout_sha\":\"CHK\"}}/g" "$T/gitlab/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
sed -i "0,/CHK/s//$OLD/; s/CHK/$SHA/" "$T/gitlab/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
run ok gitlab_checkout_sha gitlab
# a different commit that shares the short SHA (same 12-character revision, other checkout_sha) is never accepted
fake prefix "${SHA%????????????????????????????}" success success
OTHER="${SHA%????????????????????????????}ffffffffffffffffffffffffffff"
sed -i "s/\"trigger\":{\"type\":\"webhook\"}/\"trigger\":{\"type\":\"webhook\"},\"trigger_parameters\":{\"gitlab\":{\"checkout_sha\":\"$OTHER\"}}/g" "$T/prefix/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
run infra short_sha_prefix_only prefix # never accepted as a result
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
run infra gitlab_other_branch glother
fake glshort "$SHA" success success
printf '{"items":[{"id":"p1","trigger":{"type":"webhook"},"trigger_parameters":{"gitlab":{"checkout_sha":"%s"}},"state":"created","created_at":"2026-12-02T00:00:00Z"}]}' "${SHA%????????????????????????????}" > "$T/glshort/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
run infra gitlab_short_checkout_sha glshort
# the token is never printed
fake leak "$SHA" success success
env CIRCLECI_API="file://$T/leak" VERIFY_SHA="$SHA" VERIFY_TIMEOUT=0 CIRCLECI_VERIFIER_TOKEN=s3cr3t-token-value ${SH:-sh} "$HERE/verify.sh" "$SLUG" pilot/circleci-webkit kawalys-heavy app-e2e-complete > "$T/out" 2>&1
if grep -q s3cr3t "$T/out"; then FAILED=$((FAILED+1)); echo "FAIL [token_printed]"; else PASSED=$((PASSED+1)); fi
# ---- Smart CI executor fallback (BACK-221): infrastructure vs genuine failure vs ambiguous, bounded retries, late results ----
# jobs <case> <json items>: replace the heavy workflow's job list
jobs() { printf '{"items":[%s]}' "$2" > "$T/$1/workflow/w1/job"; }
# a CircleCI infrastructure failure (and no failed job) is eligible for the native fallback, at once (no wait for the deadline)
fake infra "$SHA" failed success; jobs infra '{"name":"app-e2e-chromium","status":"success"},{"name":"app-e2e-webkit","status":"infrastructure_fail"},{"name":"app-e2e-complete","status":"not_run"}'
fast infrastructure_fail infra "infrastructure_fail" 75
# ... only when the automatic fallback is on: off, the same evidence fails closed as before
fast infrastructure_fail_fallback_off infra "automatic fallback is off" 1 VERIFY_FALLBACK=0
# a genuine test failure is never reclassified, even next to an infrastructure failure in the same workflow
fake mixed "$SHA" failed success; jobs mixed '{"name":"app-e2e-chromium","status":"failed"},{"name":"app-e2e-webkit","status":"infrastructure_fail"},{"name":"app-e2e-complete","status":"not_run"}'
fast test_failure_beats_infra mixed "verdict=test_failure" 1
fake failing "$SHA" failing success; jobs failing '{"name":"app-e2e-chromium","status":"failed"},{"name":"app-e2e-webkit","status":"running"}'
fast failing_workflow_is_test_failure failing "verdict=test_failure" 1
# a failing workflow with an infrastructure_fail job next to jobs still running is not decided yet: a running job may still fail
fake failinfra "$SHA" failing success; jobs failinfra '{"name":"app-e2e-chromium","status":"running"},{"name":"app-e2e-webkit","status":"infrastructure_fail"}'
run infra failing_infra_waits_for_running_jobs failinfra
grep -q 'waiting for app-e2e-chromium' "$T/out" && PASSED=$((PASSED+1)) || { FAILED=$((FAILED+1)); echo "FAIL [failing+infra waits]: $(cat "$T/out")"; }
fake timedout "$SHA" failed success; jobs timedout '{"name":"app-e2e-webkit","status":"timedout"},{"name":"app-e2e-complete","status":"not_run"}'
fast job_timeout_is_test_failure timedout "verdict=test_failure" 1
fake incomplete "$SHA" failed success; jobs incomplete '{"name":"app-e2e-chromium","status":"success"},{"name":"app-e2e-webkit","status":"success"},{"name":"app-e2e-complete","status":"failed"}'
fast completeness_failed incomplete "app-e2e-complete failed" 1
fake wferror "$SHA" error success; jobs wferror '{"name":"app-e2e-webkit","status":"infrastructure_fail"}'
fast workflow_error_infra wferror "verdict=infra" 75
# ambiguous: failed with no failed and no infrastructure job, cancelled: fail closed, no fallback
fast failed_without_cause wffail "verdict=ambiguous" 1
fast canceled_is_ambiguous cancel "verdict=ambiguous" 1
# the setup workflow: an infrastructure failure of its job is eligible too
fake selinfra "$SHA" success success; printf '{"items":[{"id":"w0","name":"kawalys-select","status":"failed","created_at":"x"}]}' > "$T/selinfra/pipeline/p1/workflow"
mkdir -p "$T/selinfra/workflow/w0"; printf '{"items":[{"name":"select","status":"infrastructure_fail"}]}' > "$T/selinfra/workflow/w0/job"
fast setup_infrastructure_fail selinfra "verdict=infra" 75
# API: 4xx (token, project) fails closed at once; 5xx/429/no connection is retried and becomes infra after the bounded count
fake http401 "$SHA" success success; echo 401 > "$T/http401/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit.code"
fast api_401_is_config http401 "verdict=config" 1
fake http503 "$SHA" success success; echo 503 > "$T/http503/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit.code"
fast api_503_bounded_retries http503 "3 consecutive reads" 75 VERIFY_API_MAX_FAILS=3
grep -c '^waiting: CircleCI API unavailable' "$T/out" | grep -qx 2 && PASSED=$((PASSED+1)) || { FAILED=$((FAILED+1)); echo "FAIL [api_503_retried_twice_before_giving_up]: $(cat "$T/out")"; }
fake http429 "$SHA" success success; echo 429 > "$T/http429/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit.code"
fast api_429_bounded_retries http429 "verdict=infra" 75 VERIFY_API_MAX_FAILS=2
# a transient failure on the job list keeps waiting (it is not a verdict); here it ends at the deadline
fake joblist503 "$SHA" success success; echo 503 > "$T/joblist503/workflow/w1/job.code"
run infra job_list_unreadable_waits joblist503
# a 4xx AFTER an earlier read succeeded (seen live on !297: pipeline/<id>/workflow refused while the pipeline list worked) is the
# API misbehaving, not a wrong token: bounded retry, then infra, never config at once; the HTTP code is logged
fake wf404 "$SHA" success success; echo 404 > "$T/wf404/pipeline/p1/workflow.code"
fast wf_404_after_success_is_bounded wf404 "last HTTP 404" 75 VERIFY_API_MAX_FAILS=2
grep -c 'returned HTTP 404 for pipeline/p1/workflow after earlier reads succeeded' "$T/out" | grep -qx 2 && PASSED=$((PASSED+1)) || { FAILED=$((FAILED+1)); echo "FAIL [wf_404_retried_once_then_infra]: $(cat "$T/out")"; }
fast late_wf_404_native_stands wf404 "native fallback verdict stands" 0 VERIFY_MODE=late VERIFY_API_MAX_FAILS=2
fake wf403off "$SHA" success success; echo 403 > "$T/wf403off/pipeline/p1/workflow.code"
fast wf_403_after_success_fallback_off wf403off "verdict=infra" 1 VERIFY_API_MAX_FAILS=2 VERIFY_FALLBACK=0
# no CircleCI pipeline for the commit after the start timeout: eligible well before the overall deadline
mkdir -p "$T/nopipe/project/$SLUG"; printf '{"items":[]}' > "$T/nopipe/project/$SLUG/pipeline_Q_branch=pilot_P_2Fcircleci-webkit"
fast no_pipeline_start_timeout nopipe "after 0s" 75 VERIFY_START_TIMEOUT=0
# stale result: only an older commit has a green run; it is never accepted (infra at the start timeout, never pass)
fast stale_never_passes stale "verdict=infra" 75 VERIFY_START_TIMEOUT=0
# bad settings fail closed
fast bad_fallback_value good "VERIFY_FALLBACK" 1 VERIFY_FALLBACK=yes
fast bad_mode_value good "VERIFY_MODE" 1 VERIFY_MODE=auto
for v in VERIFY_TIMEOUT=x VERIFY_START_TIMEOUT=-1 VERIFY_API_MAX_FAILS=0 VERIFY_LATE_TIMEOUT=1m VERIFY_INTERVAL=abc; do fast "bad_setting_$v" good "verdict=config" 1 "$v"; done
# late-result check after a native fallback: only a genuine CircleCI failure fails (contradiction); everything else keeps the
# native verdict (VERIFY_LATE_TIMEOUT=0: a single read)
fast late_genuine_failure mixed "CONTRADICTION" 1 VERIFY_MODE=late VERIFY_LATE_TIMEOUT=0
fast late_pass good "native fallback verdict stands" 0 VERIFY_MODE=late VERIFY_LATE_TIMEOUT=0
fast late_still_running running "native fallback verdict stands" 0 VERIFY_MODE=late VERIFY_LATE_TIMEOUT=0
fast late_no_pipeline nopipe "native fallback verdict stands" 0 VERIFY_MODE=late VERIFY_LATE_TIMEOUT=0
fast late_infra infra "native fallback verdict stands" 0 VERIFY_MODE=late VERIFY_LATE_TIMEOUT=0
fast late_unreachable down "native fallback verdict stands" 0 VERIFY_MODE=late VERIFY_LATE_TIMEOUT=0
# the late check fails closed when it cannot run (no token, a 4xx on the first read), and a run that is still going is waited for (bounded)
fast late_no_token good "cannot run" 1 VERIFY_MODE=late CIRCLECI_VERIFIER_TOKEN=
fast late_http401 http401 "cannot run" 1 VERIFY_MODE=late
fast late_running_waits_bounded running "timed out after 2s" 0 VERIFY_MODE=late VERIFY_LATE_TIMEOUT=2 VERIFY_INTERVAL=1
grep -q '^waiting: workflow kawalys-heavy running' "$T/out" && PASSED=$((PASSED+1)) || { FAILED=$((FAILED+1)); echo "FAIL [late check waits for a running CircleCI workflow]: $(cat "$T/out")"; }
# attribution: the decision is written as dotenv lines with the exact commit and executor, and no token
dec() { # dec <label> <case> <want exit> <want executed_by> <want verdict> [env...]
  l="$1" d="$2" w="$3" by="$4" v="$5"; shift 5; rm -f "$T/decision.env"; rc=0
  env CIRCLECI_API="file://$T/$d" VERIFY_SHA="$SHA" VERIFY_TIMEOUT=0 VERIFY_INTERVAL=0 VERIFY_FALLBACK=1 VERIFY_DECISION_ENV="$T/decision.env" \
    CIRCLECI_VERIFIER_TOKEN=s3cr3t-token-value "$@" ${SH:-sh} "$HERE/verify.sh" "$SLUG" pilot/circleci-webkit kawalys-heavy app-e2e-complete >/dev/null 2>&1 || rc=$?
  if [ "$rc" -eq "$w" ] && grep -qx "KAWALYS_HEAVY_EXECUTED_BY=$by" "$T/decision.env" && grep -qx "KAWALYS_HEAVY_VERDICT=$v" "$T/decision.env" \
     && grep -qx "KAWALYS_HEAVY_SHA=$SHA" "$T/decision.env" && grep -q '^KAWALYS_HEAVY_REASON=.' "$T/decision.env" && ! grep -q s3cr3t "$T/decision.env" \
     && [ "$(grep -c . "$T/decision.env")" -eq 5 ]
  then PASSED=$((PASSED+1)); else FAILED=$((FAILED+1)); echo "FAIL [decision $l] rc=$rc: $(cat "$T/decision.env" 2>/dev/null)"; fi; }
dec pass good 0 circleci pass
dec infra infra 75 native-fallback infra
dec test_failure mixed 1 none test_failure
dec ambiguous cancel 1 none ambiguous
dec late_pass good 0 native-fallback pass VERIFY_MODE=late
grep -q '^KAWALYS_HEAVY_CIRCLECI_PIPELINE=p1$' "$T/decision.env" && PASSED=$((PASSED+1)) || { FAILED=$((FAILED+1)); echo "FAIL [decision records the CircleCI pipeline]"; }
echo "test-verify: $PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]

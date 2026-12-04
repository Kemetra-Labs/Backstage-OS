#!/usr/bin/env bash
# Tests for the GitLab suite selection (BACK-220). It proves four things without running any pipeline:
#   A. Scenario parity: for each change shape, the suites GitLab would run (child pipeline includes) equal the jobs GitHub's
#      ci.yml would run for the same flags, and equal the expected set written here.
#   B. Fail-closed: malformed classifier output never becomes a green child pipeline with a suite silently missing.
#   C. Event and base mapping: unusable bases, api/web sources and an empty diff run everything.
#   D. No second policy: the flag -> job tables agree (check-ci-contract.sh), and that check detects an added, removed or
#      renamed suite, a missing or orphan fragment and a gate whose needs drifted (mutation tests on a copy of the tree).
# MATRIX_OUT=<file> also writes the scenario matrix as markdown.
# Usage: bash .gitlab/ci/test-select-suites.sh   (exit 0 = all pass). Needs git, python3 with PyYAML.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
CLASSIFIER="$ROOT/.github/scripts/classify-changes.sh"
SELECT="$HERE/select-suites.sh"
FRAGMENTS="$HERE/jobs"
WORK="$(mktemp -d)"
# sections A-D test selection with a fixed native executor; the committed heavy-suite.json is checked in section E
printf '{"executor":"native"}' > "$WORK/native.json"
trap 'rm -rf "$WORK"' EXIT
PASS=0
FAIL=0
CONTRACT="$HERE/check-ci-contract.sh"
# The suite list comes from the one GitLab-side table (PAIRS); section D proves that table equals the classifier, ci.yml and ci-gate.sh.
PAIRS_WORDS="$(grep -m1 '^PAIRS=' "$SELECT" | sed 's/PAIRS=(//;s/)//')"
FLAGS="$(for w in $PAIRS_WORDS; do echo "${w%%:*}"; done | tr '\n' ' ')"
JOBNAMES="$(for w in $PAIRS_WORDS; do f="${w#*:}"; echo "${f%.yml}"; done | tr '\n' ' ')"

ok() { PASS=$((PASS + 1)); }
bad() { FAIL=$((FAIL + 1)); echo "FAIL: $*" >&2; }

# GitHub's flag -> job id table, read from ci.yml: each suite job's `if` names exactly one classifier flag.
github_jobs_for_flag() {
  python3 - "$ROOT/.github/workflows/ci.yml" "$1" <<'EOF' | tr -d '\r' # python on Windows prints CRLF
import re, sys, yaml
wf = yaml.safe_load(open(sys.argv[1]))
flag = sys.argv[2]
for job, spec in wf["jobs"].items():
    m = re.search(r"needs\.classify\.outputs\.(\w+) == 'true'", str(spec.get("if", "")))
    if m and m.group(1) == flag and job not in ("depot-result",):
        print(job)
EOF
}

seed_repo() {
  local dir="$1"
  rm -rf "$dir" && mkdir -p "$dir" && cd "$dir" || exit 1
  git init -q -b main
  git config user.email ci@example.invalid
  git config user.name ci
  git config commit.gpgsign false
  git config core.autocrlf false
  mkdir -p server/src/auth server/src/db server/migrations app/src/sim app/src/live app/src/fixture app/e2e js css tests docs/qa \
    docs/planning/G1/fixture deploy/pilot .github/workflows .gitlab/ci/jobs .circleci
  for f in server/src/auth/session.ts server/src/db/pool.ts server/migrations/0001.sql server/package-lock.json \
    app/src/sim/kernel.ts app/src/live/http.ts app/src/fixture/portfolio-response.json app/e2e/a.spec.ts app/package-lock.json \
    index.html js/app.js css/app.css tests/smoke.spec.js package-lock.json docs/qa/report.md docs/qa/shot.png README.md LICENSE \
    docs/planning/G1/fixture/score.py deploy/pilot/compose.yml .github/workflows/ci.yml .gitlab-ci.yml; do
    echo seed >"$f"
  done
  git add -A && git commit -qm base
  BASE_SHA="$(git rev-parse HEAD)"
}

# run_select <source> <base> [extra env...] -> sets RC, OUTTXT; leaves the child pipeline in $WORK/out
run_select() {
  local src="$1" base="$2"; shift 2
  rm -rf "$WORK/out"
  OUTTXT="$(env CI_PIPELINE_SOURCE="$src" CI_MERGE_REQUEST_DIFF_BASE_SHA="$base" CI_COMMIT_BEFORE_SHA="$base" \
    CLASSIFIER="$CLASSIFIER" FRAGMENT_DIR="$FRAGMENTS" OUT_DIR="$WORK/out" HEAVY_CONFIG="$WORK/native.json" "$@" \
    bash "$SELECT" 2>/dev/null)"
  RC=$?
}

gitlab_jobs() { sed -n 's#^  - local: .gitlab/ci/jobs/\(.*\)\.yml$#\1#p' "$WORK/out/child-pipeline.yml" 2>/dev/null | sort | tr '\n' ' '; }
github_jobs() {
  local f j
  for f in $FLAGS; do
    grep -qx "$f=true" "$WORK/out/classifier.out" 2>/dev/null && github_jobs_for_flag "$f"
  done | sort | tr '\n' ' '
}
fmt() { local s="${1% }"; echo "${s:-none}"; }

MATRIX=""
# scenario <name> <changed files, short> <expected jobs (sorted names or "noop")> <expected mode> <source> -- run after the repo is set up
scenario() {
  local name="$1" files="$2" want="$3" want_mode="$4" src="$5" base="${6-$BASE_SHA}" gl gh mode skipped
  run_select "$src" "$base"
  gl="$(fmt "$(gitlab_jobs)")"; gh="$(fmt "$(github_jobs)")"
  mode="$(sed -n 's/^mode=//p' "$WORK/out/classifier.out" 2>/dev/null)"
  [[ "$gl" == noop ]] && gl=none
  skipped=""
  local j
  for j in $JOBNAMES; do [[ " $gl " == *" $j "* ]] || skipped="$skipped $j"; done
  if [[ "$RC" -eq 0 && "$gl" == "$want" && "$gh" == "$want" && "$mode" == "$want_mode" ]]; then ok
  else bad "$name: rc=$RC want [$want/$want_mode] gitlab [$gl/$mode] github [$gh]"; fi
  MATRIX="$MATRIX| $name | \`$files\` | $(fmt "$gh") | $gl | $(fmt "$skipped") | $mode | $([[ "$gl" == "$gh" ]] && echo equal || echo DIFF) |"$'\n'
}
case_with() { seed_repo "$WORK/r"; "$@"; git add -A && git commit -qm change; }

ALLJOBS="$(for j in $JOBNAMES; do echo "$j"; done | sort | tr '\n' ' ')"; ALLJOBS="${ALLJOBS% }"
APPJOBS="app-check app-e2e live-e2e"

# ---------------------------------------------------------------- A. scenario parity (merge request pipelines)
case_with bash -c 'echo x >>docs/qa/report.md; echo x >>README.md; echo x >>docs/qa/shot.png'
scenario "Documentation only" "docs/qa/report.md, README.md, docs/qa/shot.png" "none" docs merge_request_event
[[ "$(cat "$WORK/out/child-pipeline.yml" 2>/dev/null)" == *"noop.yml"* ]] && ok || bad "docs-only child pipeline is not the noop job"

case_with bash -c 'echo x >>server/src/auth/session.ts'
scenario "Backend only (server)" "server/src/auth/session.ts" "live-e2e server" selective merge_request_event

case_with bash -c 'echo x >>app/src/live/http.ts'
scenario "Frontend only (app)" "app/src/live/http.ts" "$APPJOBS" selective merge_request_event

# BACK-220 sync: the legacy prototype and its `root` suite retired (#257). Its old paths are no longer classified, so they run everything.
case_with bash -c 'echo x >>js/app.js'
scenario "Retired prototype path (js/)" "js/app.js" "$ALLJOBS" full merge_request_event

case_with bash -c 'echo "x" >server/migrations/0099_new.sql; echo x >>server/src/db/pool.ts'
scenario "Database and migrations" "server/migrations/0099_new.sql, server/src/db/pool.ts" "live-e2e server" selective merge_request_event

case_with bash -c 'echo x >>server/src/auth/session.ts; echo x >>app/src/live/http.ts'
scenario "Authentication and security (server + sign-in)" "server/src/auth/session.ts, app/src/live/http.ts" "$APPJOBS server" selective merge_request_event

case_with bash -c 'echo x >>app/src/sim/kernel.ts'
scenario "Visual engine" "app/src/sim/kernel.ts" "$APPJOBS" selective merge_request_event

case_with bash -c 'echo x >>app/package-lock.json'
scenario "Shared deps: app lockfile" "app/package-lock.json" "$APPJOBS" selective merge_request_event

case_with bash -c 'echo x >>package-lock.json'
scenario "Shared deps: root lockfile (retired, unclassified)" "package-lock.json" "$ALLJOBS" full merge_request_event

case_with bash -c 'echo x >>server/package-lock.json'
scenario "Shared deps: server lockfile" "server/package-lock.json" "live-e2e server" selective merge_request_event

case_with bash -c 'echo x >>app/src/fixture/portfolio-response.json'
scenario "Shared fixture: server-built parity fixture" "app/src/fixture/portfolio-response.json" "$APPJOBS server" selective merge_request_event

case_with bash -c 'echo x >>docs/planning/G1/fixture/score.py'
scenario "Shared fixture: G1 scorer" "docs/planning/G1/fixture/score.py" "g1" selective merge_request_event

case_with bash -c 'echo x >>deploy/pilot/compose.yml'
scenario "Deployment configuration" "deploy/pilot/compose.yml" "pilot-smoke server" selective merge_request_event

case_with bash -c 'echo x >>.github/workflows/ci.yml'
scenario "CI configuration: GitHub workflow" ".github/workflows/ci.yml" "$ALLJOBS" full merge_request_event

case_with bash -c 'echo x >>.gitlab-ci.yml'
scenario "CI configuration: .gitlab-ci.yml" ".gitlab-ci.yml" "$ALLJOBS" full merge_request_event

case_with bash -c 'echo x >.gitlab/ci/jobs/new.yml'
scenario "CI configuration: .gitlab/ fragment" ".gitlab/ci/jobs/new.yml" "$ALLJOBS" full merge_request_event

case_with bash -c 'echo x >.circleci/config.yml'
scenario "CI configuration: .circleci/" ".circleci/config.yml" "$ALLJOBS" full merge_request_event

case_with bash -c 'echo x >>docs/qa/report.md; echo x >>server/src/db/pool.ts; echo x >>deploy/pilot/compose.yml'
scenario "Mixed: docs + server + deploy" "docs/qa/report.md, server/src/db/pool.ts, deploy/pilot/compose.yml" "live-e2e pilot-smoke server" selective merge_request_event

case_with bash -c 'echo x >>app/src/sim/kernel.ts; echo x >>server/src/auth/session.ts; echo x >>docs/planning/G1/fixture/score.py'
scenario "Mixed: app + server + G1" "app/src/sim/kernel.ts, server/src/auth/session.ts, docs/planning/G1/fixture/score.py" "app-check app-e2e g1 live-e2e server" selective merge_request_event

case_with bash -c 'echo x >>LICENSE'
scenario "Unknown root file" "LICENSE" "$ALLJOBS" full merge_request_event

case_with bash -c 'mkdir -p newdir && echo x >newdir/thing.ts; echo x >>docs/qa/report.md'
scenario "Unknown directory mixed with docs" "newdir/thing.ts, docs/qa/report.md" "$ALLJOBS" full merge_request_event

# Push to the default branch (before-SHA is the previous tip) selects the same way as a merge request.
case_with bash -c 'echo x >>server/src/db/pool.ts'
scenario "Push to main: server change" "server/src/db/pool.ts" "live-e2e server" selective push

# ---------------------------------------------------------------- C. event and base mapping: always the full set
case_with bash -c 'echo x >>docs/qa/report.md'
scenario "Invalid base: empty diff base" "docs/qa/report.md" "$ALLJOBS" full merge_request_event ""
scenario "Invalid base: all zeros (new branch push)" "docs/qa/report.md" "$ALLJOBS" full push "0000000000000000000000000000000000000000"
scenario "Invalid base: not a commit" "docs/qa/report.md" "$ALLJOBS" full merge_request_event "1111111111111111111111111111111111111111"
scenario "Manual run (web)" "docs/qa/report.md" "$ALLJOBS" full web
scenario "API run" "docs/qa/report.md" "$ALLJOBS" full api
scenario "Unknown pipeline source" "docs/qa/report.md" "$ALLJOBS" full schedule
scenario "Empty diff (base equals head)" "(none)" "$ALLJOBS" full merge_request_event "$(git rev-parse HEAD)"

# The merge-base question (BACK-220 report, lines 66-78). GitHub diffs target tip -> merge commit; GitLab diffs merge base -> source head.
# main moves with a server change after the branch forks; the MR only changes docs. Both must select the same (docs only).
seed_repo "$WORK/m"
git checkout -q -b feature
echo x >>docs/qa/report.md && git add -A && git commit -qm docs
git checkout -q main
echo x >>server/src/db/pool.ts && git add -A && git commit -qm "main moves"
TIP="$(git rev-parse HEAD)"
git merge -q --no-ff feature -m merge # what actions/checkout builds for a pull_request
MERGE="$(git rev-parse HEAD)"
git checkout -q feature
MB="$(git merge-base "$TIP" feature)"
gh_out="$(bash "$CLASSIFIER" pull_request "$TIP" "$MERGE" 2>/dev/null | grep -E '^(mode|server)=' | tr '\n' ' ')"
gl_out="$(bash "$CLASSIFIER" pull_request "$MB" feature 2>/dev/null | grep -E '^(mode|server)=' | tr '\n' ' ')"
if [[ "$gh_out" == "$gl_out" && "$gh_out" == *"mode=docs"* ]]; then ok
else bad "base deviation: GitHub (tip..merge) [$gh_out] vs GitLab (merge-base..head) [$gl_out]"; fi
# Pairing the target tip with the source head (not what either side does) over-selects, never under-selects.
wrong="$(bash "$CLASSIFIER" pull_request "$TIP" feature 2>/dev/null | grep -c '^server=true')"
[[ "$wrong" -eq 1 ]] && ok || bad "tip..source-head pairing should over-select server, got $wrong"

# ---------------------------------------------------------------- B. fail-closed on malformed classifier output
fake() { # fake <name> <stdout> [exit code]
  printf '#!/usr/bin/env bash\nprintf "%%s\\n" %q\nexit %s\n' "$2" "${3:-0}" >"$WORK/$1.sh"
}
good_flags() { printf 'app=%s\napp_e2e=false\nlive_e2e=false\nserver=%s\ng1=false\npilot=false\n' "$1" "$2"; }
expect_fail() { # expect_fail <name> <fake classifier>
  run_select merge_request_event "$BASE_SHA" CLASSIFIER="$WORK/$2.sh"
  if [[ "$RC" -ne 0 ]]; then ok; else bad "fail-closed: $1 was accepted"; fi
}
expect_pass() {
  run_select merge_request_event "$BASE_SHA" CLASSIFIER="$WORK/$2.sh"
  if [[ "$RC" -eq 0 ]]; then ok; else bad "control: $1 was rejected"; fi
}
ALLTRUE=$'app=true\napp_e2e=true\nlive_e2e=true\nserver=true\ng1=true\npilot=true'
ALLFALSE=$'app=false\napp_e2e=false\nlive_e2e=false\nserver=false\ng1=false\npilot=false'

fake ok_sel "$(good_flags true false)"$'\nmode=selective\nreason=r'; expect_pass "valid selective" ok_sel
fake ok_full "$ALLTRUE"$'\nmode=full\nreason=r'; expect_pass "valid full" ok_full
fake ok_docs "$ALLFALSE"$'\nmode=docs\nreason=r'; expect_pass "valid docs" ok_docs
[[ "$(gitlab_jobs)" == "noop " ]] && ok || bad "valid docs did not produce the noop child"

fake f_missing $'app=true\napp_e2e=false\nlive_e2e=false\ng1=false\npilot=false\nmode=selective\nreason=r'
expect_fail "missing server flag" f_missing
fake f_upper "$(good_flags TRUE false)"$'\nmode=selective\nreason=r'; expect_fail "flag TRUE" f_upper
fake f_empty "$(good_flags '' false)"$'\nmode=selective\nreason=r'; expect_fail "empty flag" f_empty
fake f_dup "$(good_flags true false)"$'\nserver=false\nmode=selective\nreason=r'; expect_fail "duplicate flag" f_dup
fake f_unknown "$(good_flags true false)"$'\nnewsuite=true\nmode=selective\nreason=r'; expect_fail "unknown new flag" f_unknown
# the retired suite's flag is now "unknown": a stale classifier (pre-#257) must not be accepted silently either
fake f_stale "$(good_flags true false)"$'\nroot=true\nmode=selective\nreason=r'; expect_fail "retired root flag from a stale classifier" f_stale
fake f_nomode "$(good_flags true false)"$'\nreason=r'; expect_fail "no mode line" f_nomode
fake f_noreason "$(good_flags true false)"$'\nmode=selective'; expect_fail "no reason line" f_noreason
fake f_badmode "$(good_flags true false)"$'\nmode=partial\nreason=r'; expect_fail "unknown mode" f_badmode
fake f_fullfalse "$(good_flags true false)"$'\nmode=full\nreason=r'; expect_fail "mode=full with a suite off" f_fullfalse
fake f_docstrue "$(good_flags true false)"$'\nmode=docs\nreason=r'; expect_fail "mode=docs with a suite on" f_docstrue
fake f_rc "$(good_flags true false)"$'\nmode=selective\nreason=r' 1; expect_fail "classifier exit 1 with plausible output" f_rc
fake f_blank ""; expect_fail "empty classifier output" f_blank
run_select merge_request_event "$BASE_SHA" CLASSIFIER="$WORK/ok_full.sh" FRAGMENT_DIR="$WORK/nowhere"
[[ "$RC" -ne 0 ]] && ok || bad "fail-closed: selected suite with a missing fragment was accepted"
run_select merge_request_event "$BASE_SHA" CLASSIFIER="$WORK/does-not-exist.sh"
[[ "$RC" -ne 0 ]] && ok || bad "fail-closed: missing classifier was accepted"

# ---------------------------------------------------------------- D. one policy: the suite tables agree, and drift is detected
# D1. the real tree: classifier flags, ci.yml jobs and gate needs, ci-gate.sh JOBS, PAIRS and the fragments all agree.
bash "$CONTRACT" >"$WORK/contract.out" 2>&1 && ok || bad "CI contract check failed on the real tree: $(cat "$WORK/contract.out")"
# D2. the check itself: each mutation of a copy (a suite added, removed or renamed in one place only) must be reported.
mut_tree() { # a copy of just the files the contract check reads
  rm -rf "$WORK/c" && mkdir -p "$WORK/c/.github/scripts" "$WORK/c/.github/workflows" "$WORK/c/.gitlab/ci"
  cp "$CLASSIFIER" "$ROOT/.github/scripts/ci-gate.sh" "$WORK/c/.github/scripts/"
  cp "$ROOT/.github/workflows/ci.yml" "$WORK/c/.github/workflows/"
  cp "$SELECT" "$WORK/c/.gitlab/ci/" && cp -r "$FRAGMENTS" "$WORK/c/.gitlab/ci/jobs"
}
mut_tree; bash "$CONTRACT" "$WORK/c" >/dev/null 2>&1 && ok || bad "control: an unmodified copy of the tree was rejected"
drift() { # drift <what changed> <command that mutates the copy>
  mut_tree; (cd "$WORK/c" && eval "$2")
  if bash "$CONTRACT" "$WORK/c" >/dev/null 2>&1; then bad "contract drift not detected: $1"; else ok; fi
}
CLS=.github/scripts/classify-changes.sh GATE=.github/scripts/ci-gate.sh CIY=.github/workflows/ci.yml PAIRSF=.gitlab/ci/select-suites.sh
drift "suite added to the classifier only" "sed -i 's/echo \"pilot=true\"/echo \"pilot=true\"; echo \"newsuite=true\"/' $CLS"
drift "suite removed from the classifier only" "sed -i 's/echo \"g1=true\"; //' $CLS"
drift "flag renamed in ci.yml only" "sed -i \"s/needs.classify.outputs.g1 == 'true'/needs.classify.outputs.g2 == 'true'/\" $CIY"
drift "job renamed in ci-gate.sh only" "sed -i 's/g1:g1/g1x:g1/' $GATE"
drift "suite dropped from ci-gate.sh JOBS" "sed -i 's/ pilot-smoke:pilot)/)/' $GATE"
drift "suite dropped from the gate needs in ci.yml" "sed -i 's/, g1, pilot-smoke\]/, g1]/' $CIY"
drift "suite dropped from PAIRS" "sed -i 's/ g1:g1.yml//' $PAIRSF"
drift "suite added to PAIRS without a fragment" "sed -i 's/ g1:g1.yml/ g1:g1.yml newsuite:newsuite.yml/' $PAIRSF"
drift "fragment deleted" "rm .gitlab/ci/jobs/g1.yml"
drift "orphan fragment" "cp .gitlab/ci/jobs/g1.yml .gitlab/ci/jobs/extra.yml"
drift "flag listed twice in PAIRS" "sed -i 's/ g1:g1.yml/ g1:g1.yml g1:g1.yml/' $PAIRSF"
drift "fragment no longer defines its job" "sed -i 's/^g1:/gone:/' .gitlab/ci/jobs/g1.yml"
drift "docs-only placeholder missing" "rm .gitlab/ci/jobs/noop.yml"
# every fragment defines at least one runnable (non-template) job named like the GitHub job (or its -suffixed split)
for j in $JOBNAMES noop; do
  f="$FRAGMENTS/$j.yml"
  case "$j" in noop) pat="no-suite-selected" ;; *) pat="$j[a-z0-9-]*" ;; esac
  grep -Eq "^($pat):" "$f" && ok || bad "fragment $j.yml defines no runnable job like $pat"
  # a job that can be dropped or that cannot fail the gate: no job may be optional, manual or never-run
  if grep -Eq '^\s*(allow_failure|when: *(manual|never|delayed))' "$f"; then bad "fragment $j.yml has allow_failure or a manual/never/delayed job"; else ok; fi
  # a job without rules defaults to branches and tags only; the catch-all rule keeps it in a merge-request-started child pipeline
  grep -q 'interruptible: false' "$f" && ok || bad "fragment $j.yml has no catch-all rule"
done
# The full run includes every fragment in one child pipeline: job names must be unique across fragments (a duplicate would
# silently merge two jobs into one) and no fragment may define a stage or workflow of its own.
dups="$(python3 - "$FRAGMENTS" <<'EOF' | tr -d '\r'
import glob, os, sys, yaml
seen, out = {}, []
for f in sorted(glob.glob(os.path.join(sys.argv[1], "*.yml"))):
    doc = yaml.safe_load(open(f, encoding="utf-8")) or {}
    for key in doc:
        if key in ("stages", "workflow", "include", "default", "variables"):
            out.append("%s defines top-level %s" % (os.path.basename(f), key))
        elif not key.startswith(".") and key in seen:
            out.append("job %s is defined in %s and %s" % (key, seen[key], os.path.basename(f)))
        elif not key.startswith("."):
            seen[key] = os.path.basename(f)
print("; ".join(out))
EOF
)"
[[ -z "$dups" ]] && ok || bad "fragments collide when all are included: $dups"
# the app browser suite keeps GitHub's shard coverage: chromium 2 shards, webkit 3 shards
grep -q '^app-e2e-chromium:' "$FRAGMENTS/app-e2e.yml" && grep -q 'SHARDS: "2"' "$FRAGMENTS/app-e2e.yml" && ok || bad "app-e2e.yml lost the chromium job or its 2 shards"
grep -q '^app-e2e-webkit:' "$FRAGMENTS/app-e2e.yml" && grep -q 'SHARDS: "5"' "$FRAGMENTS/app-e2e.yml" && ok || bad "app-e2e.yml lost the webkit job or its 5 shards"
# Every shard 1..N of every project must be listed: a SHARD list shorter than SHARDS would silently skip tests while the gate stays green.
shards_ok="$(python3 - "$FRAGMENTS/app-e2e.yml" <<'EOF' | tr -d '\r'
import sys, yaml
doc = yaml.safe_load(open(sys.argv[1], encoding="utf-8"))
bad = []
for name, job in doc.items():
    if name.startswith(".") or "parallel" not in job:
        continue
    for row in job["parallel"]["matrix"]:
        n = int(row["SHARDS"])
        if sorted(int(x) for x in row["SHARD"]) != list(range(1, n + 1)):
            bad.append("%s %s: SHARD %s is not 1..%d" % (name, row["PROJECT"], row["SHARD"], n))
print("; ".join(bad))
EOF
)"
[[ -z "$shards_ok" ]] && ok || bad "shard list incomplete: $shards_ok"
# a last line without a trailing newline is still validated (read loop edge case)
printf '#!/usr/bin/env bash\nprintf "%%s\\n" %q\nprintf "pilot=TRUE"\n' "$(good_flags false false | grep -v '^pilot=')"$'\nmode=selective\nreason=r' >"$WORK/f_nonl.sh"
run_select merge_request_event "$BASE_SHA" CLASSIFIER="$WORK/f_nonl.sh"
[[ "$RC" -ne 0 ]] && ok || bad "fail-closed: unterminated last line pilot=TRUE was accepted"
# CRLF breaks a script on the Linux runner ("\r: command not found") but not on Windows Git Bash, so check the bytes
for f in "$ROOT/.gitlab-ci.yml" "$SELECT" "$CONTRACT" "$HERE/test-select-suites.sh" "$FRAGMENTS"/*.yml; do
  [[ "$(tr -cd '\r' <"$f" | wc -c)" -eq 0 ]] && ok || bad "$f contains CR characters (commit with LF endings)"
done
# the parent calls this script and no longer holds a second flag table
grep -q 'select-suites.sh' "$ROOT/.gitlab-ci.yml" && ok || bad ".gitlab-ci.yml does not call select-suites.sh"
if grep -q 'app:app-check.yml' "$ROOT/.gitlab-ci.yml"; then bad ".gitlab-ci.yml still carries its own flag table"; else ok; fi

# ---------------------------------------------------------------- E. heavy-suite executor switch (.circleci/heavy-suite.json, BACK-221)
# The committed executor decides: circleci replaces the routed suite's native fragment with its verifier fragment (never both),
# native keeps the native one. KAWALYS_HEAVY_EXECUTOR can only lower it to native (emergency fallback); anything else, and a
# missing or malformed executor, stops the pipeline. The suites GitHub would run are unchanged: only the GitLab executor changes.
NATIVE_APP="app-check app-e2e live-e2e"; ROUTED_APP="app-check app-e2e-circleci live-e2e"
heavy_cfg() { printf '%s' "$1" > "$WORK/heavy.json"; }
executor_case() { # executor_case <name> <committed executor> <override or -unset-> <expected jobs> [source]
  local env_args=(HEAVY_CONFIG="$WORK/heavy.json")
  heavy_cfg "{\"executor\":\"$2\"}"
  [[ "$3" == -unset- ]] || env_args+=(KAWALYS_HEAVY_EXECUTOR="$3")
  run_select "${5:-merge_request_event}" "$BASE_SHA" "${env_args[@]}"
  local gl; gl="$(fmt "$(gitlab_jobs)")"
  if [[ "$RC" -eq 0 && "$gl" == "$4" ]]; then ok; else bad "executor $1: rc=$RC want [$4] got [$gl]"; fi
}
case_with bash -c 'echo x >>app/src/live/http.ts'
run_select merge_request_event "$BASE_SHA" HEAVY_CONFIG="$ROOT/.circleci/heavy-suite.json" # the committed switch, either value
gl_committed="$(fmt "$(gitlab_jobs)")"
[[ "$RC" -eq 0 && ( "$gl_committed" == "$NATIVE_APP" || "$gl_committed" == "$ROUTED_APP" ) ]] && ok || bad "the committed heavy-suite.json is not a valid executor switch: rc=$RC [$gl_committed]"
executor_case "committed native" native -unset- "$NATIVE_APP"
executor_case "committed native, override native" native native "$NATIVE_APP"
executor_case "committed native, empty override" native "" "$NATIVE_APP"
executor_case "committed circleci, frontend change" circleci -unset- "$ROUTED_APP"
grep -q '^Heavy executor: circleci$' <<<"$OUTTXT" && ok || bad "select-suites does not report the heavy executor"
executor_case "committed circleci, emergency override native" circleci native "$NATIVE_APP"
executor_case "committed circleci, full run" circleci -unset- "app-check app-e2e-circleci g1 live-e2e pilot-smoke server" web
case_with bash -c 'echo x >>server/src/auth/session.ts'
executor_case "committed circleci, backend only (nothing routed)" circleci -unset- "live-e2e server"
case_with bash -c 'echo x >>docs/qa/report.md'
executor_case "committed circleci, documentation only" circleci -unset- "noop"
for v in circleci CircleCI none true 1 " native"; do # the variable can never raise the executor
  heavy_cfg '{"executor":"native"}'; run_select merge_request_event "$BASE_SHA" HEAVY_CONFIG="$WORK/heavy.json" KAWALYS_HEAVY_EXECUTOR="$v"
  [[ "$RC" -ne 0 ]] && ok || bad "fail-closed: KAWALYS_HEAVY_EXECUTOR='$v' was accepted"
done
# the automatic fallback switch: default on, off allowed, anything else stops; the value reaches the child pipeline
af_case() { # af_case <value or -unset-> <want rc 0|1> <want written value>
  heavy_cfg '{"executor":"circleci"}'
  local env_args=(HEAVY_CONFIG="$WORK/heavy.json"); [[ "$1" == -unset- ]] || env_args+=(KAWALYS_AUTO_FALLBACK="$1")
  run_select merge_request_event "$BASE_SHA" "${env_args[@]}"
  if [[ "$2" -eq 0 ]]; then
    [[ "$RC" -eq 0 && "$(python3 -c 'import sys,yaml; print(yaml.safe_load(open(sys.argv[1]))["variables"]["PARENT_AUTO_FALLBACK"])' "$WORK/out/child-pipeline.yml")" == "$3" ]] \
      && ok || bad "KAWALYS_AUTO_FALLBACK '$1': rc=$RC, want PARENT_AUTO_FALLBACK=$3 (a string)"
  else
    [[ "$RC" -ne 0 ]] && ok || bad "fail-closed: KAWALYS_AUTO_FALLBACK='$1' was accepted"
  fi
}
case_with bash -c 'echo x >>app/src/live/http.ts'
af_case -unset- 0 on
af_case on 0 on
af_case off 0 off
af_case "" 0 on
for v in OFF yes true 0 " off" native; do af_case "$v" 1 -; done
for c in '{"executor":"CircleCI"}' '{"executor":"circleci-advisory"}' '{"executor":""}' '{"executor":true}' '{}' '{' ''; do
  heavy_cfg "$c"; run_select merge_request_event "$BASE_SHA" HEAVY_CONFIG="$WORK/heavy.json"
  [[ "$RC" -ne 0 ]] && ok || bad "fail-closed: heavy-suite.json '$c' was accepted"
done
run_select merge_request_event "$BASE_SHA" HEAVY_CONFIG="$WORK/no-such.json"
[[ "$RC" -ne 0 ]] && ok || bad "fail-closed: a missing heavy-suite.json was accepted"
# the routed fragment: exactly the verifier job and its executor-of-record trigger. The verifier is mandatory (never manual), on the
# catch-all rule, delayed at most 15 minutes (a delayed job holds no runner), verifies the CircleCI completeness job of the exact
# commit, and may fail "allowed" ONLY with exit code 75 (a verified infrastructure failure, BACK-221 section 2a). That allowance is
# safe only because app-e2e-executor is always present with the same rules, never allowed to fail, needs the verifier and adopts
# the status of the plan the verifier produced (strategy: depend): an allowed failure without it would hide a missing suite.
RF="$FRAGMENTS/app-e2e-circleci.yml"
routed_ok="$(python3 - "$RF" <<'EOF2' | tr -d '\r'
import re, sys, yaml
doc = yaml.safe_load(open(sys.argv[1], encoding="utf-8"))
bad = []
jobs = sorted(k for k in doc if not k.startswith("."))
if jobs != ["app-e2e-circleci-verify", "app-e2e-executor"]:
    bad.append("jobs %s" % jobs)
job = doc.get("app-e2e-circleci-verify", {})
if job.get("when") in ("manual", "never"):
    bad.append("job can be skipped")
if job.get("allow_failure") != {"exit_codes": [75]}:
    bad.append("allow_failure is %r, not exactly exit_codes [75]" % (job.get("allow_failure"),))
rules = job.get("rules", [])
if not rules or "if" in rules[-1]:
    bad.append("no catch-all rule")
for r in rules:
    if r.get("when") != "delayed":
        bad.append("rule %s is not delayed" % r)
    m = re.fullmatch(r"(\d+) minutes?", str(r.get("start_in", "")))
    if not m or int(m.group(1)) > 15:
        bad.append("start_in %s is not 1-15 minutes" % r.get("start_in"))
script = " ".join(job.get("script", []))
if "verify.sh" not in script or "kawalys-heavy app-e2e-complete" not in script:
    bad.append("does not verify kawalys-heavy/app-e2e-complete")
if "executor-plan.sh \"$rc\" decision.env heavy-executor.yml" not in script:
    bad.append("the verdict is not turned into the executor plan by executor-plan.sh")
if "CIRCLECI_VERIFIER_TOKEN" in script:
    bad.append("token referenced on the command line")
if "unset VERIFY_SHA CIRCLECI_API" not in script:
    bad.append("verify.sh test hooks are not unset")
if "merged_result | merge_train" not in script:
    bad.append("merged-results and merge-train pipelines are not refused")
art = job.get("artifacts", {})
if art.get("when") != "always" or "heavy-executor.yml" not in art.get("paths", []) or "decision.env" not in art.get("paths", []):
    bad.append("the plan and decision are not kept on an allowed failure (artifacts when: always)")
env = job.get("environment", {})
if env.get("name") != "circleci-verify":
    bad.append("token environment missing (environment circleci-verify)")
if env.get("action", "start") != "start":
    bad.append("environment action %s does not enforce the protected environment (must be a deployment)" % env.get("action"))
ex = doc.get("app-e2e-executor", {})
if ex.get("allow_failure") not in (None, False) or ex.get("when") in ("manual", "never"):
    bad.append("app-e2e-executor can be skipped or fail silently")
xr = ex.get("rules", [])
if not xr or "if" in xr[-1] or any(r.get("when") not in (None, "on_success") for r in xr):
    bad.append("app-e2e-executor has no catch-all on_success rule")
if ex.get("needs") != [{"job": "app-e2e-circleci-verify", "artifacts": True}]:
    bad.append("app-e2e-executor does not need the verifier's artifacts")
tr = ex.get("trigger", {})
if tr.get("strategy") != "depend" or tr.get("include") != [{"artifact": "heavy-executor.yml", "job": "app-e2e-circleci-verify"}]:
    bad.append("app-e2e-executor does not run the verifier's plan with strategy: depend")
if "forward" in tr or "variables" in ex:
    bad.append("app-e2e-executor passes variables (the plan carries them, validated)")
print("; ".join(bad))
EOF2
)"
[[ -z "$routed_ok" ]] && ok || bad "routed fragment: $routed_ok"
# CircleCI: the setup config only selects (one small job running select.mjs); the heavy continuation has the workflow and job the
# verifier names, the completeness job requires both browser jobs and covers both projects with the configured node counts, the
# sizing is parameterized with the proven values as defaults (heavy-suite.json overrides them; select.mjs validates it).
circle_ok="$(python3 - "$ROOT/.circleci/config.yml" "$ROOT/.circleci/heavy.yml" "$ROOT/.circleci/heavy-suite.json" <<'EOF2' | tr -d '\r'
import json, sys, yaml
setup, heavy, cfg = yaml.safe_load(open(sys.argv[1])), yaml.safe_load(open(sys.argv[2])), json.load(open(sys.argv[3]))
bad = []
if setup.get("setup") is not True or list(setup.get("workflows", {})) != ["kawalys-select"] or list(setup.get("jobs", {})) != ["select"]:
    bad.append("config.yml is not the setup stage (setup: true, workflow kawalys-select, job select)")
if "node .circleci/select.mjs" not in str(setup.get("jobs", {})):
    bad.append("the setup job does not run select.mjs")
wf = heavy.get("workflows", {}).get("kawalys-heavy", {}).get("jobs", [])
names = [j if isinstance(j, str) else list(j)[0] for j in wf]
if sorted(names) != ["app-e2e-chromium", "app-e2e-complete", "app-e2e-webkit"]:
    bad.append("workflow jobs %s" % names)
req = [j for j in wf if isinstance(j, dict) and "app-e2e-complete" in j]
if not req or sorted(req[0]["app-e2e-complete"].get("requires", [])) != ["app-e2e-chromium", "app-e2e-webkit"]:
    bad.append("app-e2e-complete does not require both browser jobs")
jobs = heavy["jobs"]
for p in ("chromium", "webkit"):
    j = jobs["app-e2e-%s" % p]
    if j.get("parallelism") != "<< pipeline.parameters.%s-nodes >>" % p:
        bad.append("%s node count is not the %s-nodes parameter" % (p, p))
    if j.get("resource_class") != "<< pipeline.parameters.browser-resource-class >>":
        bad.append("%s resource class is not the browser-resource-class parameter" % p)
if "chromium:<< pipeline.parameters.chromium-nodes >> webkit:<< pipeline.parameters.webkit-nodes >>" not in str(jobs["app-e2e-complete"]):
    bad.append("completeness check does not cover both projects with the configured node counts")
if "completeness.mjs" not in str(jobs["app-e2e-complete"]):
    bad.append("completeness check does not run completeness.mjs")
if "--workers=<< pipeline.parameters.workers >>" not in str(heavy.get("commands", {})):
    bad.append("the worker count is not the workers parameter")
d = {k: v.get("default") for k, v in heavy.get("parameters", {}).items()}
if d != {"browser-resource-class": "large", "workers": 1, "chromium-nodes": 2, "webkit-nodes": 5}:
    bad.append("parameter defaults %s are not the proven A4 values" % d)
if "filters" in str(setup) + str(heavy):
    bad.append("branch filters: a filtered branch would leave the verifier without a result")
print("; ".join(bad))
EOF2
)"
[[ -z "$circle_ok" ]] && ok || bad ".circleci: $circle_ok"
# drift in the routing table is detected
drift "ROUTED names an unknown flag" "sed -i 's/^ROUTED=(app_e2e:/ROUTED=(e2e_app:/' $PAIRSF"
drift "ROUTED fragment deleted" "rm .gitlab/ci/jobs/app-e2e-circleci.yml"
drift "ROUTED fragment is also native" "sed -i 's/^ROUTED=(app_e2e:app-e2e-circleci.yml)/ROUTED=(app_e2e:app-e2e.yml)/' $PAIRSF"
drift "ROUTED fragment no longer defines its job" "sed -i 's/^app-e2e-circleci-verify:/verify:/' .gitlab/ci/jobs/app-e2e-circleci.yml"
drift "ROUTED lists a flag twice" "sed -i 's/^ROUTED=(app_e2e:app-e2e-circleci.yml)/ROUTED=(app_e2e:app-e2e-circleci.yml app_e2e:app-e2e-circleci.yml)/' $PAIRSF"

echo "select-suites: $PASS passed, $FAIL failed"
if [[ -n "${MATRIX_OUT:-}" ]]; then
  {
    echo "| Scenario | Changed files | GitHub jobs (ci.yml) | GitLab jobs (child pipeline) | Skipped | Mode | GitHub vs GitLab |"
    echo "|---|---|---|---|---|---|---|"
    printf '%s' "$MATRIX"
  } >"$MATRIX_OUT"
fi
[[ "$FAIL" -eq 0 ]]

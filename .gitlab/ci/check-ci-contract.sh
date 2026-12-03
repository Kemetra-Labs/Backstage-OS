#!/usr/bin/env bash
# CI contract check (BACK-220). The "contract" is the set of suites: the classifier flags, the GitHub job that runs each suite
# (ci.yml `if`, the gate's `needs`, ci-gate.sh JOBS) and the GitLab side (PAIRS in select-suites.sh and one fragment per suite).
# An ordinary change (app code, server code, tests, docs) never touches any of these. Adding, removing or renaming a suite does,
# and then every table must change together. This script fails, naming the table that disagrees, so drift is caught locally and in
# the `classify` job instead of surfacing as a missing suite.
# It reads files only; it is provider-neutral on purpose: another provider adds one more table to compare here.
# Usage: bash .gitlab/ci/check-ci-contract.sh [repo-root]   (exit 0 = all tables agree). Needs python3 with PyYAML.
set -uo pipefail

ROOT="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
CLASSIFIER="$ROOT/.github/scripts/classify-changes.sh"
GATE="$ROOT/.github/scripts/ci-gate.sh"
CI_YML="$ROOT/.github/workflows/ci.yml"
SELECT="$ROOT/.gitlab/ci/select-suites.sh"
FRAGMENTS="$ROOT/.gitlab/ci/jobs"

PROBLEMS=()
problem() { PROBLEMS+=("$*"); }
sorted() { sort | tr '\n' ' '; }
# the words of a one-line bash array assignment, e.g. PAIRS=(a:b c:d) -> "a:b" "c:d" on separate lines
array_words() { grep -m1 "^$2=" "$1" | sed "s/^$2=(//;s/)\$//" | tr ' ' '\n' | grep -v '^$'; }

for f in "$CLASSIFIER" "$GATE" "$CI_YML" "$SELECT"; do
  [[ -f "$f" ]] || { echo "check-ci-contract: FAIL: missing $f" >&2; exit 1; }
done

# 1. flags the classifier can print (its own `full` function lists every one)
cls_flags="$(sed -n '/^full()/,/^}/p' "$CLASSIFIER" | grep -o 'echo "[a-z0-9_]*=true"' | sed 's/echo "//;s/=true"//' | sorted)"
# 2. GitLab table: flag:fragment
gl_pairs="$(array_words "$SELECT" PAIRS)"
gl_flags="$(echo "$gl_pairs" | cut -d: -f1 | sorted)"
gl_table="$(echo "$gl_pairs" | while IFS=: read -r f file; do echo "$f:${file%.yml}"; done | sorted)"
# 3. ci-gate.sh JOBS (job:flag) as flag:job
gate_table="$(array_words "$GATE" JOBS | while IFS=: read -r j f; do echo "$f:$j"; done | sorted)"
gate_jobs="$(array_words "$GATE" JOBS | cut -d: -f1 | sorted)"
# 4. ci.yml: each suite job's `if` names one flag; the gate job lists its `needs`
gh_out="$(python3 - "$CI_YML" <<'EOF' | tr -d '\r' # python on Windows prints CRLF
import re, sys, yaml
wf = yaml.safe_load(open(sys.argv[1], encoding="utf-8"))
for job, spec in wf["jobs"].items():
    m = re.search(r"needs\.classify\.outputs\.(\w+) == 'true'", str(spec.get("if", "")))
    if m and job != "depot-result":
        print("suite %s:%s" % (m.group(1), job))
needs = wf["jobs"].get("gate", {}).get("needs", [])
for n in (needs if isinstance(needs, list) else [needs]):
    print("need %s" % n)
EOF
)"
gh_table="$(echo "$gh_out" | sed -n 's/^suite //p' | sorted)"
gh_needs="$(echo "$gh_out" | sed -n 's/^need //p' | sorted)"
want_needs="$( { echo classify; echo depot-result; array_words "$GATE" JOBS | cut -d: -f1; } | sorted)"

[[ "$cls_flags" == "$gl_flags" ]] || problem "classifier flags [$cls_flags] differ from PAIRS in select-suites.sh [$gl_flags]"
[[ "$gh_table" == "$gl_table" ]] || problem "ci.yml flag:job [$gh_table] differs from PAIRS [$gl_table]"
[[ "$gate_table" == "$gl_table" ]] || problem "ci-gate.sh JOBS [$gate_table] differs from PAIRS [$gl_table]"
[[ "$gh_needs" == "$want_needs" ]] || problem "ci.yml gate needs [$gh_needs] differ from classify + depot-result + ci-gate.sh JOBS [$want_needs]"

# 4b. ROUTED (flag:verifier fragment, KAWALYS_HEAVY_EXECUTOR=circleci): each routed flag is a suite, routed at most once, and
# its fragment is not also a native fragment, so a suite always has exactly one mandatory executor.
routed_pairs="$(array_words "$SELECT" ROUTED)"
while IFS=: read -r flag file; do
  [[ -n "$flag" ]] || continue
  [[ " $gl_flags " == *" $flag "* ]] || problem "ROUTED flag $flag is not a suite in PAIRS"
  [[ "$gl_pairs" != *":$file"* ]] || problem "ROUTED fragment $file is also a native fragment in PAIRS"
  if [[ ! -f "$FRAGMENTS/$file" ]]; then problem "ROUTED flag $flag has no fragment $FRAGMENTS/$file"; continue; fi
  grep -Eq "^${file%.yml}[a-z0-9-]*:" "$FRAGMENTS/$file" || problem "ROUTED fragment $file defines no job named like ${file%.yml}"
done <<<"$routed_pairs"
[[ -z "$(echo "$routed_pairs" | cut -d: -f1 | grep -v '^$' | sort | uniq -d)" ]] || problem "ROUTED lists a flag twice"

# 5. PAIRS itself: no repeated flag, no repeated fragment
[[ -z "$(echo "$gl_pairs" | cut -d: -f1 | sort | uniq -d)" ]] || problem "PAIRS lists a flag twice"
[[ -z "$(echo "$gl_pairs" | cut -d: -f2 | sort | uniq -d)" ]] || problem "PAIRS lists a fragment twice"

# 6. fragments: one per suite, none extra, each defining a runnable job named like the GitHub job (or its -suffixed split)
while IFS=: read -r flag file; do
  [[ -n "$flag" ]] || continue
  if [[ ! -f "$FRAGMENTS/$file" ]]; then problem "flag $flag has no fragment $FRAGMENTS/$file"; continue; fi
  job="${file%.yml}"
  grep -Eq "^$job[a-z0-9-]*:" "$FRAGMENTS/$file" || problem "fragment $file defines no job named like $job"
done <<<"$gl_pairs"
[[ -f "$FRAGMENTS/noop.yml" ]] || problem "fragment noop.yml (the docs-only placeholder) is missing"
if [[ -d "$FRAGMENTS" ]]; then
  for f in "$FRAGMENTS"/*.yml; do
    b="$(basename "$f")"
    [[ "$b" == noop.yml || "$gl_pairs" == *":$b"* || "$routed_pairs" == *":$b"* ]] || problem "fragment $b is not in PAIRS or ROUTED (orphan, it would never run)"
  done
fi

if [[ "${#PROBLEMS[@]}" -gt 0 ]]; then
  echo "check-ci-contract: FAIL: the suite tables disagree. A suite was added, removed or renamed in one place:" >&2
  printf '  - %s\n' "${PROBLEMS[@]}" >&2
  echo "  Update together: classify-changes.sh flag, ci.yml job + gate needs, ci-gate.sh JOBS, select-suites.sh PAIRS, .gitlab/ci/jobs/<suite>.yml" >&2
  exit 1
fi
echo "check-ci-contract: OK, $(echo "$gl_flags" | wc -w | tr -d ' ') suites ($gl_flags)"

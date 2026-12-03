#!/bin/sh
# Tests for completeness.mjs (BACK-221). POSIX sh, Node only: fake Playwright JSON reports, no browser.
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
PASSED=0 FAILED=0
cat > "$T/config.json" <<'EOF'
{ "allowed_skips": { "webkit": [["b.spec.ts", "Safari setting"]], "chromium": [] } }
EOF
# rep <file> <project> <test>...: one Playwright JSON report; a test is id:file:status[:annotation type:reason]
rep() { out="$1" project="$2"; shift 2; node -e '
const [out, project, ...tests] = process.argv.slice(1);
const byFile = {};
for (const t of tests) {
  const [id, file, status, atype, reason] = t.split(":");
  (byFile[file] ||= []).push({ title: "t" + id, id, file, tests: [{ projectName: project, status,
    annotations: atype ? [{ type: atype, description: reason }] : [] }] });
}
const suites = Object.entries(byFile).map(([file, specs]) => ({ title: file, file, specs, suites: [] }));
require("fs").writeFileSync(out, JSON.stringify({ suites, errors: [] }));' "$out" "$project" "$@"; }
case_() { want="$1" label="$2" nodes="$3" dir="$4" project="${5:-webkit}"
  if node "$HERE/completeness.mjs" "$project" "$nodes" "$dir" "$T/inv.json" "$T/config.json" >"$T/out" 2>&1; then rc=0; else rc=1; fi
  if { [ "$want" = ok ] && [ $rc -eq 0 ]; } || { [ "$want" = fail ] && [ $rc -ne 0 ]; }; then PASSED=$((PASSED+1)); else FAILED=$((FAILED+1)); echo "FAIL [$label]: $(cat "$T/out")"; fi; }
mk() { d="$T/$1"; mkdir -p "$d"; echo "$d"; }
# inventory: four webkit tests (list mode reports every test as skipped, without a reason), one chromium test
rep "$T/inv-w.json" webkit 1:a.spec.ts:skipped 2:a.spec.ts:skipped 3:b.spec.ts:skipped 4:b.spec.ts:skipped
node -e 'const fs=require("fs");const w=JSON.parse(fs.readFileSync(process.argv[1]));w.suites[0].specs[0].tests.push({projectName:"chromium",status:"skipped",annotations:[]});fs.writeFileSync(process.argv[2],JSON.stringify(w))' "$T/inv-w.json" "$T/inv.json"
d=$(mk good);     rep "$d/report-webkit-1.json" webkit 1:a.spec.ts:expected 2:a.spec.ts:expected; rep "$d/report-webkit-2.json" webkit 3:b.spec.ts:expected "4:b.spec.ts:skipped:skip:Safari setting"; case_ ok complete_green 2 "$d"
d=$(mk missing);  rep "$d/report-webkit-1.json" webkit 1:a.spec.ts:expected 2:a.spec.ts:expected; rep "$d/report-webkit-2.json" webkit 3:b.spec.ts:expected; case_ fail test_missing 2 "$d"
d=$(mk dup);      rep "$d/report-webkit-1.json" webkit 1:a.spec.ts:expected 2:a.spec.ts:expected 3:b.spec.ts:expected; rep "$d/report-webkit-2.json" webkit 3:b.spec.ts:expected 4:b.spec.ts:expected; case_ fail test_ran_twice 2 "$d"
d=$(mk extra);    rep "$d/report-webkit-1.json" webkit 1:a.spec.ts:expected 2:a.spec.ts:expected 9:a.spec.ts:expected; rep "$d/report-webkit-2.json" webkit 3:b.spec.ts:expected 4:b.spec.ts:expected; case_ fail test_outside_inventory 2 "$d"
d=$(mk swapped);  rep "$d/report-webkit-1.json" webkit 1:a.spec.ts:expected 2:a.spec.ts:expected 3:b.spec.ts:expected; rep "$d/report-webkit-2.json" webkit 9:b.spec.ts:expected; case_ fail same_count_other_test 2 "$d"
d=$(mk failed);   rep "$d/report-webkit-1.json" webkit 1:a.spec.ts:unexpected 2:a.spec.ts:expected; rep "$d/report-webkit-2.json" webkit 3:b.spec.ts:expected 4:b.spec.ts:expected; case_ fail test_failed 2 "$d"
d=$(mk flaky);    rep "$d/report-webkit-1.json" webkit 1:a.spec.ts:flaky 2:a.spec.ts:expected; rep "$d/report-webkit-2.json" webkit 3:b.spec.ts:expected 4:b.spec.ts:expected; case_ fail test_flaky 2 "$d"
d=$(mk noreason); rep "$d/report-webkit-1.json" webkit 1:a.spec.ts:expected 2:a.spec.ts:expected; rep "$d/report-webkit-2.json" webkit 3:b.spec.ts:expected 4:b.spec.ts:skipped; case_ fail skipped_without_reason 2 "$d"
d=$(mk unapproved); rep "$d/report-webkit-1.json" webkit 1:a.spec.ts:expected "2:a.spec.ts:skipped:skip:flaky on CI"; rep "$d/report-webkit-2.json" webkit 3:b.spec.ts:expected 4:b.spec.ts:expected; case_ fail skipped_unapproved_reason 2 "$d"
d=$(mk otherfile); rep "$d/report-webkit-1.json" webkit 1:a.spec.ts:expected "2:a.spec.ts:skipped:skip:Safari setting"; rep "$d/report-webkit-2.json" webkit 3:b.spec.ts:expected 4:b.spec.ts:expected; case_ fail approved_reason_other_file 2 "$d"
d=$(mk fixme);    rep "$d/report-webkit-1.json" webkit 1:a.spec.ts:expected 2:a.spec.ts:expected; rep "$d/report-webkit-2.json" webkit 3:b.spec.ts:expected "4:b.spec.ts:skipped:fixme:Safari setting"; case_ ok fixme_approved 2 "$d"
d=$(mk node);     rep "$d/report-webkit-1.json" webkit 1:a.spec.ts:expected 2:a.spec.ts:expected 3:b.spec.ts:expected 4:b.spec.ts:expected; case_ fail node_report_missing 2 "$d"
cp "$T/good/report-webkit-1.json" "$T/good/report-webkit-1.json.bak"
node -e 'const fs=require("fs");const p=process.argv[1];const r=JSON.parse(fs.readFileSync(p));r.errors=[{message:"worker crashed"}];fs.writeFileSync(p,JSON.stringify(r))' "$T/good/report-webkit-1.json"; case_ fail global_error 2 "$T/good"
mv "$T/good/report-webkit-1.json.bak" "$T/good/report-webkit-1.json"; rm -f "$T/good/report-webkit-1.json.bak"
d=$(mk broken);   echo '{' > "$d/report-webkit-1.json"; cp "$T/good/report-webkit-2.json" "$d/"; case_ fail report_unreadable 2 "$d"
d=$(mk mixed);    rep "$d/report-chromium-1.json" chromium 1:a.spec.ts:expected; cp "$T/good/report-webkit-1.json" "$T/good/report-webkit-2.json" "$d/"; case_ ok chromium_only_counted 1 "$d" chromium
case_ fail other_project_reports 2 "$T/mixed" firefox
case_ fail bad_project 2 "$T/good" 'web.kit'
case_ fail bad_nodes 0 "$T/good"
echo "test-completeness: $PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]

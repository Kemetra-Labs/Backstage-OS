#!/bin/sh
# Tests for count-assert.mjs (BACK-221). POSIX sh, Node only.
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
PASSED=0 FAILED=0
rep() { printf '<?xml version="1.0"?>\n<testsuites id="" name="" tests="%s" failures="%s" skipped="0" errors="%s" time="1">\n</testsuites>\n' "$2" "$3" "$4" > "$1"; }
case_() { want="$1" label="$2" expected="$3" nodes="$4" dir="$5" project="${6:-webkit}"
  if node "$HERE/count-assert.mjs" "$project" "$expected" "$nodes" "$dir" >/dev/null 2>&1; then rc=0; else rc=1; fi
  if { [ "$want" = ok ] && [ $rc -eq 0 ]; } || { [ "$want" = fail ] && [ $rc -ne 0 ]; }; then PASSED=$((PASSED+1)); else FAILED=$((FAILED+1)); echo "FAIL [$label]"; fi; }
mk() { d="$T/$1"; mkdir -p "$d"; echo "$d"; }
d=$(mk good);    rep "$d/junit-webkit-1.xml" 3 0 0; rep "$d/junit-webkit-2.xml" 2 0 0; case_ ok   complete_green 5 2 "$d"
d=$(mk short);   rep "$d/junit-webkit-1.xml" 3 0 0; rep "$d/junit-webkit-2.xml" 1 0 0; case_ fail count_short 5 2 "$d"
d=$(mk extra);   rep "$d/junit-webkit-1.xml" 3 0 0; rep "$d/junit-webkit-2.xml" 3 0 0; case_ fail count_extra 5 2 "$d"
d=$(mk missing); rep "$d/junit-webkit-1.xml" 5 0 0;                                     case_ fail node_missing 5 2 "$d"
d=$(mk failed);  rep "$d/junit-webkit-1.xml" 3 1 0; rep "$d/junit-webkit-2.xml" 2 0 0; case_ fail test_failed 5 2 "$d"
d=$(mk errored); rep "$d/junit-webkit-1.xml" 3 0 1; rep "$d/junit-webkit-2.xml" 2 0 0; case_ fail test_errored 5 2 "$d"
d=$(mk broken);  echo '<x/>' > "$d/junit-webkit-1.xml"; rep "$d/junit-webkit-2.xml" 5 0 0; case_ fail no_root 5 2 "$d"
d=$(mk empty);                                                                         case_ fail no_reports 5 2 "$d"
case_ fail bad_expected 0 2 "$T/good"
case_ fail other_project_reports 5 2 "$T/good" chromium
case_ fail bad_project 5 2 "$T/good" 'web.kit'
d=$(mk mixed);   rep "$d/junit-chromium-1.xml" 4 0 0; rep "$d/junit-chromium-2.xml" 3 0 0; rep "$d/junit-webkit-1.xml" 9 0 0; case_ ok chromium_only_counted 7 2 "$d" chromium
d=$(mk ten);     for i in 1 2 3 4 5 6 7 8 9 10; do rep "$d/junit-webkit-$i.xml" 1 0 0; done;            case_ ok ten_nodes_sorted 10 10 "$d"
echo "test-count-assert: $PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]

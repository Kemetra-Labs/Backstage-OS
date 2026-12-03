#!/usr/bin/env bash
# Tests for .gitlab/ci/e2e-split.mjs (BACK-221 S1): the duration-balanced WebKit file split must cover every spec file
# exactly once, never drop a new or untimed file, refuse stale or malformed timings, and agree with app-e2e.yml.
set -uo pipefail
cd "$(dirname "$0")/../.."
SPLIT=.gitlab/ci/e2e-split.mjs
TIMINGS=.gitlab/ci/e2e-timings/webkit.tsv
FRAGMENT=.gitlab/ci/jobs/app-e2e.yml
pass=0 fail=0
ok() { pass=$((pass + 1)); }
bad() { echo "FAIL: $*"; fail=$((fail + 1)); }
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT

# The webkit job uses the timings split, and the shard count it runs is the one checked here.
grep -q 'SPLIT_TIMINGS: .gitlab/ci/e2e-timings/webkit.tsv' "$FRAGMENT" && ok || bad "app-e2e-webkit does not use the webkit timings split"
SHARDS="$(python3 - "$FRAGMENT" <<'PY' | tr -d '\r'
import sys, yaml
job = yaml.safe_load(open(sys.argv[1]))["app-e2e-webkit"]
print(job["parallel"]["matrix"][0]["SHARDS"])
PY
)"
[[ "$SHARDS" =~ ^[0-9]+$ ]] && ok || bad "could not read the webkit SHARDS from $FRAGMENT ('$SHARDS')"

# Real tree: the partition is valid, and the union of the listed shards is exactly the spec files.
node "$SPLIT" check --timings "$TIMINGS" --dir app/e2e --shards "$SHARDS" >/dev/null && ok || bad "check fails on the real tree"
for i in $(seq 1 "$SHARDS"); do node "$SPLIT" list --timings "$TIMINGS" --dir app/e2e --shard "$i/$SHARDS" 2>/dev/null; done |
  sed -e 's#^app/e2e/##' -e 's#\\\.#.#g' -e 's#\$$##' | sort >"$T/listed"
(cd app/e2e && ls -1 *.spec.ts | sort) >"$T/specs"
cmp -s "$T/listed" "$T/specs" && ok || bad "listed shards do not equal the spec files exactly once: $(diff "$T/listed" "$T/specs" | head -5)"
# Filters are anchored and escaped, so one file's filter cannot match another (capture vs bc-capture, project vs project-flow).
node "$SPLIT" list --timings "$TIMINGS" --dir app/e2e --shard "1/$SHARDS" 2>/dev/null | grep -qvE '^app/e2e/[^ ]+\\\.spec\\\.ts\$$' \
  && bad "a filter is not an anchored, escaped path" || ok
# Deterministic: the same input gives the same shard.
a="$(node "$SPLIT" list --timings "$TIMINGS" --dir app/e2e --shard "2/$SHARDS" 2>/dev/null)"
b="$(node "$SPLIT" list --timings "$TIMINGS" --dir app/e2e --shard "2/$SHARDS" 2>/dev/null)"
[[ -n "$a" && "$a" == "$b" ]] && ok || bad "list is not deterministic"

# Synthetic trees.
mkdir -p "$T/e2e"; for f in a b c d e; do : >"$T/e2e/$f.spec.ts"; done; : >"$T/e2e/helpers.ts"
printf '# comment\na.spec.ts\t100\nb.spec.ts\t10\nc.spec.ts\t10\nd.spec.ts\t10\n' >"$T/t.tsv" # e is untimed, helpers is no spec
out="$(for i in 1 2; do node "$SPLIT" list --timings "$T/t.tsv" --dir "$T/e2e" --shard "$i/2" 2>/dev/null; done | sort)"
[[ "$(echo "$out" | wc -l)" -eq 5 ]] && ok || bad "untimed file dropped or helper included: $out"
echo "$out" | grep -q 'e\\.spec\\.ts\$' && ok || bad "untimed e.spec.ts not assigned"
# The heavy file is alone in its shard.
[[ "$(node "$SPLIT" list --timings "$T/t.tsv" --dir "$T/e2e" --shard 1/2 2>/dev/null | wc -l)" -eq 1 ]] && ok || bad "longest-first balancing broken"
# Stale entry (file removed) fails.
printf 'a.spec.ts\t1\ngone.spec.ts\t5\n' >"$T/stale.tsv"
node "$SPLIT" check --timings "$T/stale.tsv" --dir "$T/e2e" --shards 2 >/dev/null 2>&1 && bad "stale timing entry accepted" || ok
# Malformed lines and duplicates fail.
printf 'a.spec.ts 12\n' >"$T/bad1.tsv"; printf 'a.spec.ts\tx\n' >"$T/bad2.tsv"; printf 'a.spec.ts\t1\na.spec.ts\t2\n' >"$T/bad3.tsv"
for f in bad1 bad2 bad3; do node "$SPLIT" check --timings "$T/$f.tsv" --dir "$T/e2e" --shards 2 >/dev/null 2>&1 && bad "$f accepted" || ok; done
# CRLF timings (Windows checkout) still parse.
printf 'a.spec.ts\t100\r\n' >"$T/crlf.tsv"
node "$SPLIT" check --timings "$T/crlf.tsv" --dir "$T/e2e" --shards 2 >/dev/null 2>&1 && ok || bad "CRLF timings rejected"
# More shards than files, shard out of range, and bad arguments fail.
node "$SPLIT" check --timings "$T/t.tsv" --dir "$T/e2e" --shards 6 >/dev/null 2>&1 && bad "6 shards for 5 files accepted" || ok
node "$SPLIT" list --timings "$T/t.tsv" --dir "$T/e2e" --shard 3/2 >/dev/null 2>&1 && bad "shard 3/2 accepted" || ok
node "$SPLIT" list --timings "$T/t.tsv" --dir "$T/e2e" --shard 0/2 >/dev/null 2>&1 && bad "shard 0/2 accepted" || ok
node "$SPLIT" list --timings "$T/t.tsv" --dir "$T/e2e" >/dev/null 2>&1 && bad "missing --shard accepted" || ok
mkdir -p "$T/empty"; node "$SPLIT" check --timings "$T/t.tsv" --dir "$T/empty" --shards 1 >/dev/null 2>&1 && bad "empty spec dir accepted" || ok

echo "test-e2e-split: $pass passed, $fail failed"
[[ "$fail" -eq 0 ]]

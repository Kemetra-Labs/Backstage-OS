#!/usr/bin/env bash
# Tests for deploy-admission.mjs (BACK-174 S3): the migration admission of the Deploy Kawalys workflow.
# Uses a fake classifier module (fixtures/fake-classifier.mjs) so it runs on any Node >= 18, without type stripping.
# When server/src/db/migration-risk.ts exists and this Node strips types, one case also runs the real classifier.
# Usage: bash .github/scripts/test-deploy-admission.sh   (exit 0 = all cases pass)
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
ADMIT="$HERE/deploy-admission.mjs"
FAKE="$HERE/fixtures/fake-classifier.mjs"
PASS=0
FAIL=0
ok() { PASS=$((PASS + 1)); }
bad() { FAIL=$((FAIL + 1)); echo "FAIL: $*" >&2; }

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

# mkdir_migrations <dir> <name:class[:detected]>...   (class "none" = no header)
mkdir_migrations() {
  local dir="$1" spec name cls det; shift
  rm -rf "$dir"; mkdir -p "$dir"
  for spec in "$@"; do
    IFS=: read -r name cls det <<<"$spec"
    {
      [[ "$cls" == none ]] || echo "-- migration-class: $cls"
      [[ -z "${det:-}" ]] || echo "-- fake-detected: $det"
      echo "CREATE TABLE t_${name%%_*} (id int);"
    } >"$dir/$name"
  done
}

# admit <want: none|additive|refuse> <case> <dir> <applied-lines> [classifier]
admit() {
  local want="$1" name="$2" dir="$3" applied="$4" clf="${5:-$FAKE}" out code
  printf '%s' "$applied" >"$TMP/applied.txt"
  out="$(node "$ADMIT" --classifier "$clf" --applied "$TMP/applied.txt" --migrations-dir "$dir" 2>"$TMP/err")"
  code=$?
  case "$want" in
    none) [[ "$code" -eq 0 && "$out" == none ]] && ok || bad "$name: want none, got exit $code '$out' ($(cat "$TMP/err"))" ;;
    additive) [[ "$code" -eq 0 && "$out" =~ ^additive:[0-9a-f]{64}$ ]] && ok || bad "$name: want additive, got exit $code '$out' ($(cat "$TMP/err"))" ;;
    refuse) [[ "$code" -ne 0 && -z "$out" ]] && ok || bad "$name: want refusal with empty stdout, got exit $code '$out'" ;;
  esac
  LAST_OUT="$out"
}

M="$TMP/m"
mkdir_migrations "$M" 0001_init.sql:none 0002_more.sql:none 0008_a.sql:additive 0009_b.sql:additive

# --- admitted ------------------------------------------------------------------------------------------------------
admit none "nothing pending" "$M" $'0001_init.sql\n0002_more.sql\n0008_a.sql\n0009_b.sql\n'
admit none "nothing pending, no trailing newline, CRLF" "$M" $'0001_init.sql\r\n0002_more.sql\r\n0008_a.sql\r\n0009_b.sql'
admit additive "two additive pending" "$M" $'0001_init.sql\n0002_more.sql\n'
# The hash must equal sha256 of the sorted pending names, each followed by "\n" (the contract S2 recomputes on the host).
WANT="additive:$(printf '0008_a.sql\n0009_b.sql\n' | sha256sum | cut -d' ' -f1)"
[[ "$LAST_OUT" == "$WANT" ]] && ok || bad "plan hash: want $WANT got $LAST_OUT"
admit additive "one additive pending" "$M" $'0001_init.sql\n0002_more.sql\n0008_a.sql\n'
WANT="additive:$(printf '0009_b.sql\n' | sha256sum | cut -d' ' -f1)"
[[ "$LAST_OUT" == "$WANT" ]] && ok || bad "single-file plan hash: want $WANT got $LAST_OUT"

# --- refused: classes ----------------------------------------------------------------------------------------------
B="$TMP/b"
mkdir_migrations "$B" 0001_init.sql:none 0008_a.sql:additive 0009_r.sql:risky:risky
admit refuse "risky pending" "$B" $'0001_init.sql\n'
mkdir_migrations "$B" 0001_init.sql:none 0008_d.sql:destructive:destructive
admit refuse "destructive pending" "$B" $'0001_init.sql\n'
mkdir_migrations "$B" 0001_init.sql:none 0008_u.sql:none
admit refuse "undeclared pending" "$B" $'0001_init.sql\n'
mkdir_migrations "$B" 0001_init.sql:none 0008_l.sql:additive:risky
admit refuse "declared additive but detected risky" "$B" $'0001_init.sql\n'
admit refuse "pre-header baseline file pending" "$M" ''

# --- refused: applied list -----------------------------------------------------------------------------------------
admit refuse "applied list has a gap" "$M" $'0001_init.sql\n0008_a.sql\n'
admit refuse "applied list out of order" "$M" $'0002_more.sql\n0001_init.sql\n'
admit refuse "applied name unknown to the release (downgrade)" "$M" $'0001_init.sql\n0002_more.sql\n0008_a.sql\n0009_b.sql\n0010_new.sql\n'
admit refuse "applied name malformed" "$M" $'0001_init.sql\n../etc/passwd\n'
admit refuse "applied name repeated" "$M" $'0001_init.sql\n0001_init.sql\n'
mkdir_migrations "$B" 0001_init.sql:none 0008_a.sql:additive
echo "x" >"$B/8_bad name.sql"
admit refuse "malformed migration file name in the release" "$B" $'0001_init.sql\n'

# --- refused: classifier -------------------------------------------------------------------------------------------
admit refuse "missing classifier, something pending" "$M" $'0001_init.sql\n0002_more.sql\n' "$TMP/nope.mjs"
admit refuse "missing classifier, nothing pending" "$M" $'0001_init.sql\n0002_more.sql\n0008_a.sql\n0009_b.sql\n' "$TMP/nope.mjs"
echo 'export const x = 1;' >"$TMP/noexport.mjs"
admit refuse "classifier without checkMigration" "$M" $'0001_init.sql\n0002_more.sql\n' "$TMP/noexport.mjs"
echo 'export function checkMigration() { throw new Error("boom"); }' >"$TMP/throws.mjs"
admit refuse "classifier that throws" "$M" $'0001_init.sql\n0002_more.sql\n' "$TMP/throws.mjs"
echo 'export function checkMigration() { return { detected: {}, problems: [] }; }' >"$TMP/shape.mjs"
admit refuse "classifier with the wrong result shape" "$M" $'0001_init.sql\n0002_more.sql\n' "$TMP/shape.mjs"
echo 'export function checkMigration( {' >"$TMP/syntax.mjs"
admit refuse "classifier that does not load" "$M" $'0001_init.sql\n0002_more.sql\n' "$TMP/syntax.mjs"

# --- refused: usage ------------------------------------------------------------------------------------------------
out="$(node "$ADMIT" --classifier "$FAKE" --migrations-dir "$M" 2>/dev/null)"; code=$?
[[ "$code" -ne 0 && -z "$out" ]] && ok || bad "missing --applied: want refusal, got exit $code '$out'"
out="$(node "$ADMIT" --classifier "$FAKE" --applied "$TMP/missing.txt" --migrations-dir "$M" 2>/dev/null)"; code=$?
[[ "$code" -ne 0 && -z "$out" ]] && ok || bad "unreadable applied file: want refusal, got exit $code '$out'"
out="$(node "$ADMIT" --classifier "$FAKE" --applied "$TMP/applied.txt" --migrations-dir "$TMP/nodir" 2>/dev/null)"; code=$?
[[ "$code" -ne 0 && -z "$out" ]] && ok || bad "missing migrations dir: want refusal, got exit $code '$out'"

# --- the real B6 classifier, exactly as the workflow loads it (never skipped) ------------------------------------------
# The workflow imports the .ts module by type stripping (Node 22.18+ / 24); CI sets up Node 24 for this script.
REAL="$ROOT/server/src/db/migration-risk.ts"
if [[ ! -f "$REAL" ]]; then
  bad "real classifier: $REAL is missing"
elif ! node -e 'process.exit(process.features.typescript ? 0 : 1)' 2>/dev/null; then
  bad "real classifier: this Node ($(node --version)) does not strip types; use Node 24"
else
  REAL_DIR="$ROOT/server/migrations"
  ALL="$(ls "$REAL_DIR" | grep -E '\.sql$' | LC_ALL=C sort)"
  admit none "real classifier, the repository's migrations all applied" "$REAL_DIR" "$ALL"$'\n' "$REAL"
  admit refuse "real classifier, a pre-header baseline file pending" "$REAL_DIR" "$(head -n -1 <<<"$ALL")"$'\n' "$REAL"
  R="$TMP/r"; mkdir -p "$R"
  printf 'CREATE TABLE a (id int);\n' >"$R/0001_init.sql"
  printf -- '-- migration-class: additive\nCREATE TABLE b (id int);\nCREATE INDEX b_id ON b (id);\n' >"$R/0008_b.sql"
  printf -- '-- migration-class: additive\nALTER TABLE a ADD COLUMN note text;\n' >"$R/0009_c.sql"
  admit additive "real classifier, two additive files" "$R" $'0001_init.sql\n' "$REAL"
  WANT="additive:$(printf '0008_b.sql\n0009_c.sql\n' | sha256sum | cut -d' ' -f1)"
  [[ "$LAST_OUT" == "$WANT" ]] && ok || bad "real classifier plan hash: want $WANT got $LAST_OUT"
  printf -- '-- migration-class: additive\nDROP TABLE a;\n' >"$R/0009_c.sql"
  admit refuse "real classifier, a drop declared additive" "$R" $'0001_init.sql\n' "$REAL"
  printf -- '-- migration-class: destructive\n-- migration-risk: owner restores from the restore point\nDROP TABLE a;\n' >"$R/0009_c.sql"
  admit refuse "real classifier, a declared destructive file" "$R" $'0001_init.sql\n' "$REAL"
  printf -- '-- migration-class: risky\n-- migration-risk: brief write lock\nCREATE INDEX a_id ON a (id);\n' >"$R/0009_c.sql"
  admit refuse "real classifier, a declared risky file" "$R" $'0001_init.sql\n' "$REAL"
  printf 'ALTER TABLE a ADD COLUMN note text;\n' >"$R/0009_c.sql"
  admit refuse "real classifier, an undeclared file" "$R" $'0001_init.sql\n' "$REAL"
fi

echo "test-deploy-admission: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]

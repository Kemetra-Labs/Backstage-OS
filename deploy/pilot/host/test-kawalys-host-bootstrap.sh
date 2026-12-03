#!/usr/bin/env bash
# Tests for kawalys-host-bootstrap.sh (BACK-203 A3): pure bash, no Docker, no network, no root.
# Usage: bash deploy/pilot/host/test-kawalys-host-bootstrap.sh
# The script runs against a temp host tree with a curated PATH. Ownership and mode are simulated: fake stat, chown,
# chmod, install, find and id read and write a metadata table ("<path> <uid>:<gid> <mode>") and record their argv in
# calls.log, so every case runs as an ordinary user and still proves exactly what apply would change.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/kawalys-host-bootstrap.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
PILOT_SECRET=PilotSecretValue7f3a
MIGRATOR_SECRET=MigratorSecretValue9c1d

PASSED=0
FAILED=0
CASE=""
fail() { echo "  FAIL [$CASE]: $*"; FAILED=$((FAILED + 1)); }
ok() { PASSED=$((PASSED + 1)); }
check() { if eval "$1"; then ok; else fail "${2:-$1}"; fi; }

make_fakes() {
  local bin="$1/bin" t real
  mkdir -p "$bin"
  for t in bash env grep sed tail tr cut cat mkdir mv rm touch git awk sort basename dirname; do
    real="$(type -P "$t")" && ln -sf "$real" "$bin/$t"
  done
  # Metadata helpers: meta_get <path>; meta_set <path> <owner|-> <mode|->.
  cat >"$bin/_meta" <<'EOF'
M="$FAKE/meta"
meta_get() { awk -v p="$1" '$1 == p { v = $2 " " $3 } END { if (v != "") print v }' "$M" 2>/dev/null; }
meta_set() {
  local cur own mode
  cur="$(meta_get "$1")"; own="${cur% *}"; mode="${cur#* }"
  [[ -n "$cur" ]] || { own="0:0"; mode=644; }
  [[ "$2" = - ]] || own="$2"
  [[ "$3" = - ]] || mode="$3"
  { awk -v p="$1" '$1 != p' "$M" 2>/dev/null; echo "$1 $own $mode"; } >"$M.new"; mv "$M.new" "$M"
}
echo "$(basename "$0") $*" >>"$FAKE/calls.log"
EOF
  cat >"$bin/stat" <<'EOF'
#!/usr/bin/env bash
. "$(dirname "$0")/_meta"
p="${@: -1}"
[[ -e "$p" ]] || exit 1
v="$(meta_get "$p")"; [[ -n "$v" ]] || v="0:0 644"
echo "$v"
EOF
  cat >"$bin/chown" <<'EOF'
#!/usr/bin/env bash
. "$(dirname "$0")/_meta"
[[ ! -e "$FAKE/chown_fail" ]] || exit 1
args=(); for a in "$@"; do [[ "$a" == -* ]] || args+=("$a"); done
meta_set "${args[1]}" "${args[0]}" -
[[ "$1" != -R* ]] || touch "$FAKE/repo_chowned"
EOF
  cat >"$bin/chmod" <<'EOF'
#!/usr/bin/env bash
. "$(dirname "$0")/_meta"
meta_set "$2" - "${1#0}"
EOF
  cat >"$bin/install" <<'EOF'
#!/usr/bin/env bash
. "$(dirname "$0")/_meta"
mkdir -p "${@: -1}"
EOF
  cat >"$bin/find" <<'EOF'
#!/usr/bin/env bash
. "$(dirname "$0")/_meta"
[[ -e "$FAKE/repo_foreign" && ! -e "$FAKE/repo_chowned" ]] && echo "$1/some-file"
exit 0
EOF
  cat >"$bin/id" <<'EOF'
#!/usr/bin/env bash
if [[ -e "$FAKE/not_root" ]]; then echo 1000; else echo 0; fi
EOF
  cat >"$bin/docker" <<'EOF'
#!/usr/bin/env bash
. "$(dirname "$0")/_meta"
[[ ! -e "$FAKE/no_compose" ]]
EOF
  cat >"$bin/systemctl" <<'EOF'
#!/usr/bin/env bash
. "$(dirname "$0")/_meta"
[[ ! -e "$FAKE/systemctl_fail" ]] || exit 1
[[ ! -e "$FAKE/armed" ]] || echo "kawalys-deploy-revert-1.timer loaded active waiting"
EOF
  for t in curl flock systemd-run sha256sum aws; do
    printf '#!/usr/bin/env bash\n. "$(dirname "$0")/_meta"\n' >"$bin/$t"
  done
  chmod +x "$bin"/_meta "$bin"/{stat,chown,chmod,install,find,id,docker,systemctl,curl,flock,systemd-run,sha256sum,aws}
}

setup() {
  CASE="$1"
  T="$WORK/$1"
  FAKE="$T/fake"
  ROOT="$T/opt/kawalys"
  mkdir -p "$FAKE" "$ROOT/repo" "$T/var/lib" "$T/var/log"
  make_fakes "$FAKE"
  : >"$FAKE/calls.log"
  git -C "$ROOT/repo" init -q && git -C "$ROOT/repo" -c user.email=t@t -c user.name=t commit -q --allow-empty -m init
  printf 'KAWALYS_SITE_ADDRESS=pilot.example.test\nKAWALYS_DATABASE_URL_APP=postgresql://app:%s@h/db\nKAWALYS_ADMIN_DATABASE_URL=\n' \
    "$PILOT_SECRET" >"$ROOT/.env.pilot"
  printf 'KAWALYS_MIGRATOR_DATABASE_URL=postgresql://kawalys_migrator:%s@h/db?sslmode=verify-full\n' "$MIGRATOR_SECRET" >"$ROOT/.env.migrator"
  STATE="$T/var/lib/kawalys-deploy"
  LOGD="$T/var/log/kawalys-deploy"
  # A correct host: both dirs root 0700, both env files root 0600, checkout root-owned and clean.
  mkdir -p "$STATE" "$LOGD"
  { echo "$STATE 0:0 700"; echo "$LOGD 0:0 700"; echo "$ROOT/.env.pilot 0:0 600"; echo "$ROOT/.env.migrator 0:0 600"; } >"$FAKE/meta"
}
run() {
  OUT="$(env -i FAKE="$FAKE" PATH="$FAKE/bin" KAWALYS_DEPLOY_ROOT="$ROOT" KAWALYS_DEPLOY_STATE_DIR="$STATE" \
    KAWALYS_DEPLOY_LOG_DIR="$LOGD" "$FAKE/bin/bash" "$SCRIPT" "$@" 2>&1)"
  RC=$?
}
has() { printf '%s\n' "$OUT" | grep -qF -- "$1"; }
item() { printf '%s\n' "$OUT" | grep -qE "^KAWALYS_BOOTSTRAP item=$1 result=$2( |$)"; }
called() { grep -qE -- "$1" "$FAKE/calls.log"; }
meta() { awk -v p="$1" '$1 == p { v = $2 " " $3 } END { print v }' "$FAKE/meta"; }
no_secret() { ! has "$PILOT_SECRET" && ! has "$MIGRATOR_SECRET"; }
contract() { ! printf '%s\n' "$OUT" | grep -vqE '^KAWALYS_BOOTSTRAP(_DONE)? [a-z_]+=' ; }

ALL_ITEMS="tools aws_cli state_dir log_dir env_pilot env_migrator env_pilot_admin env_pilot_github env_migrator_lines repo_owner repo_clean revert_unit"

# ------------------------------------------------------------------ a correct host
for mode in check apply; do
  setup "correct_host_$mode"
  run "$mode"
  check '[[ "$RC" = 0 ]]' "$mode exits 0 on a correct host"
  for i in $ALL_ITEMS; do check 'item "$i" ok' "$mode reports $i ok"; done
  check 'has "KAWALYS_BOOTSTRAP_DONE mode=$mode result=ok fixed=0 failed=0"' "$mode: nothing fixed, nothing failed"
  check '! called "^(chown|chmod|install) "' "$mode changes nothing on a correct host"
  check 'contract' "$mode stdout is only contract lines"
done

setup default_mode_is_check
run
check 'has "KAWALYS_BOOTSTRAP_DONE mode=check result=ok"' "no argument means check"

setup unknown_mode
run fix
check '[[ "$RC" = 2 ]]' "unknown mode exits 2"
check '! called "^(chown|chmod|install) "' "unknown mode changes nothing"

setup refuses_non_root
touch "$FAKE/not_root"
run apply
check '[[ "$RC" = 1 ]]' "non-root exits 1"
check 'has "result=fail fixed=0 failed=1 reason=not_root"' "non-root is reported"
check '! called "^(chown|chmod|install|git|systemctl) "' "non-root does nothing at all"

# ------------------------------------------------------------------ drift: check reports, apply fixes, a second apply is a no-op
drift() {
  rm -rf "$STATE"
  awk -v p="$STATE" '$1 != p' "$FAKE/meta" >"$FAKE/m" && mv "$FAKE/m" "$FAKE/meta"
  sed -i "s#^$LOGD .*#$LOGD 0:0 755#" "$FAKE/meta"
  sed -i "s#^$ROOT/.env.pilot .*#$ROOT/.env.pilot 1000:1000 644#" "$FAKE/meta"
  sed -i "s#^$ROOT/.env.migrator .*#$ROOT/.env.migrator 0:0 640#" "$FAKE/meta"
  touch "$FAKE/repo_foreign"
}
setup drift_check
drift
cp "$ROOT/.env.pilot" "$FAKE/pilot.before"
run check
check '[[ "$RC" = 1 ]]' "check exits 1 on a drifted host"
for i in state_dir log_dir env_pilot env_migrator repo_owner; do check 'item "$i" fail' "check reports $i"; done
check 'has "KAWALYS_BOOTSTRAP_DONE mode=check result=fail fixed=0 failed=5"' "five items fail"
check '! called "^(chown|chmod|install) "' "check changes nothing"
check '[[ ! -e "$STATE" ]]' "check does not create the state dir"
check 'cmp -s "$FAKE/pilot.before" "$ROOT/.env.pilot"' "env file content unchanged"

setup drift_apply
drift
cp "$ROOT/.env.pilot" "$FAKE/pilot.before"
cp "$ROOT/.env.migrator" "$FAKE/migrator.before"
run apply
check '[[ "$RC" = 0 ]]' "apply exits 0 once fixed"
for i in state_dir log_dir env_pilot env_migrator repo_owner; do check 'item "$i" fixed' "apply fixes $i"; done
check 'has "KAWALYS_BOOTSTRAP_DONE mode=apply result=ok fixed=5 failed=0"' "five fixes"
check '[[ -d "$STATE" ]] && [[ "$(meta "$STATE")" = "0:0 700" ]]' "state dir root 0700"
check '[[ "$(meta "$LOGD")" = "0:0 700" ]]' "log dir root 0700"
check '[[ "$(meta "$ROOT/.env.pilot")" = "0:0 600" ]]' ".env.pilot root 0600"
check '[[ "$(meta "$ROOT/.env.migrator")" = "0:0 600" ]]' ".env.migrator root 0600"
check 'called "^chown -R -P 0:0 $ROOT/repo$"' "checkout chowned to root without following links"
check 'cmp -s "$FAKE/pilot.before" "$ROOT/.env.pilot" && cmp -s "$FAKE/migrator.before" "$ROOT/.env.migrator"' "env file content unchanged"
check 'item repo_clean ok' "apply leaves the checkout clean"
check '! called "^git .* (checkout|reset|clean|stash|fetch)"' "apply never changes git state"
: >"$FAKE/calls.log"
run apply
check 'has "KAWALYS_BOOTSTRAP_DONE mode=apply result=ok fixed=0 failed=0"' "a second apply is a no-op"
check '! called "^(chown|chmod|install) "' "a second apply changes nothing"

setup apply_reports_a_failed_fix
sed -i "s#^$ROOT/.env.pilot .*#$ROOT/.env.pilot 1000:1000 644#" "$FAKE/meta"
touch "$FAKE/chown_fail"
run apply
check '[[ "$RC" = 1 ]]' "a failed fix exits 1"
check 'item env_pilot fail' "failed fix reported as fail"

# ------------------------------------------------------------------ reported, never fixed
setup missing_env_files
rm -f "$ROOT/.env.pilot" "$ROOT/.env.migrator"
run apply
check '[[ "$RC" = 1 ]]' "missing env files fail"
check 'item env_pilot fail && item env_migrator fail' "both reported"
check '[[ ! -e "$ROOT/.env.pilot" ]] && [[ ! -e "$ROOT/.env.migrator" ]]' "apply never creates an env file"
check '! printf "%s\n" "$OUT" | grep -qE "item=(env_pilot_admin|env_pilot_github|env_migrator_lines) "' "no content checks without the files"

setup symlinked_env_file
mv "$ROOT/.env.pilot" "$T/elsewhere"
ln -s "$T/elsewhere" "$ROOT/.env.pilot"
run apply
check 'item env_pilot fail' "a symlinked env file fails"
check '! called "^(chown|chmod) .*\.env\.pilot"' "apply never follows an env file symlink"

setup env_conflicts_by_name_only
printf 'KAWALYS_ADMIN_DATABASE_URL=postgresql://neondb_owner:%s@h/db\nKAWALYS_ROLE_PASSWORD_APP="%s"\nKAWALYS_GITHUB_APP_ID=5978049\nKAWALYS_GITHUB_APP_PRIVATE_KEY=%s\n' \
  "$PILOT_SECRET" "$PILOT_SECRET" "$PILOT_SECRET" >>"$ROOT/.env.pilot"
cp "$ROOT/.env.pilot" "$FAKE/pilot.before"
run apply
check '[[ "$RC" = 1 ]]' "conflicts fail"
check 'has "item=env_pilot_admin result=fail remove from .env.pilot (owner): KAWALYS_ADMIN_DATABASE_URL,KAWALYS_ROLE_PASSWORD_APP"' "admin vars named"
check 'has "KAWALYS_GITHUB_APP_ID,KAWALYS_GITHUB_APP_PRIVATE_KEY"' "github vars named"
check 'no_secret' "no value printed"
check 'cmp -s "$FAKE/pilot.before" "$ROOT/.env.pilot"' "apply never removes a line"

setup empty_admin_var_is_fine
run check
check 'item env_pilot_admin ok' "an empty KAWALYS_ADMIN_DATABASE_URL= is not a conflict"

setup migrator_lines
printf 'KAWALYS_MIGRATOR_DATABASE_URL=x\n' >>"$ROOT/.env.migrator"
run check
check 'has "item=env_migrator_lines result=fail needs exactly one KAWALYS_MIGRATOR_DATABASE_URL line, found 2"' "two lines reported"
check 'no_secret' "no value printed"

setup dirty_repo
echo x >"$ROOT/repo/stray"
run apply
check 'item repo_clean fail' "a dirty checkout fails"
check '[[ -e "$ROOT/repo/stray" ]]' "apply never discards local changes"

setup no_checkout
rm -rf "$ROOT/repo"
run apply
check 'item repo_owner fail' "missing checkout fails"
check '! called "^chown -R"' "no chown without a checkout"

setup armed_revert
touch "$FAKE/armed"
run check
check 'item revert_unit fail' "an armed revert fails"

setup systemctl_query_fails
touch "$FAKE/systemctl_fail"
run check
check 'has "item=revert_unit result=fail systemctl query failed"' "query failure fails"

setup tools_missing
rm -f "$FAKE/bin/flock" "$FAKE/bin/aws"
touch "$FAKE/no_compose"
run apply
check 'has "item=tools result=fail missing=flock,docker-compose-v2"' "missing tools named"
check 'item aws_cli fail' "missing aws reported"
check '! printf "%s\n" "$OUT" | grep -qiE "(apt|snap|curl|unzip) .*install"' "never installs anything"

setup state_dir_is_a_symlink
rm -rf "$STATE"
ln -s "$T" "$STATE"
run apply
check 'item state_dir fail' "a symlinked state dir fails"
check '! called "^(install|chown|chmod) $STATE"' "apply never follows it"

CASE=var_lists_match_the_deploy_script
var_list() { awk -v v="$1=(" 'index($0, v) == 1 { on = 1 } on { printf "%s ", $0 } on && /\)/ { exit }' "$2" | tr -s " "; }
for v in ADMIN_VARS GITHUB_VARS; do
  check '[[ -n "$(var_list $v "$SCRIPT")" ]] && [[ "$(var_list $v "$SCRIPT")" = "$(var_list $v "$HERE/kawalys-deploy.sh")" ]]' \
    "$v is the same list as in kawalys-deploy.sh"
done

echo "test-kawalys-host-bootstrap: $PASSED passed, $FAILED failed"
[[ "$FAILED" -eq 0 ]]

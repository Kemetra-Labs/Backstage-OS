#!/usr/bin/env bash
# Tests for kawalys-deploy.sh (BACK-174 S2): pure bash, no Docker, no network, no root.
# Usage: bash deploy/pilot/host/test-kawalys-deploy.sh
# Every external tool the script calls (docker, git, curl, flock, systemd-run, systemctl) is a fake on PATH that
# records its argv, and whether it saw the migrator URL in its environment, in calls.log. Each case runs the
# script against a temp host tree and checks the stdout contract, the files it leaves behind and the recorded calls.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/kawalys-deploy.sh"
PREFLIGHT="$HERE/../preflight-deploy.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

SHA=0123456789abcdef0123456789abcdef01234567
OLD_SHA=fedcba9876543210fedcba9876543210fedcba98
OLD_BFF="ghcr.io/kemetra-labs/kawalys-bff@sha256:$(printf '1%.0s' {1..64})"
OLD_WEB="ghcr.io/kemetra-labs/kawalys-web@sha256:$(printf '2%.0s' {1..64})"
NEW_BFF="ghcr.io/kemetra-labs/kawalys-bff@sha256:$(printf 'a%.0s' {1..64})"
NEW_WEB="ghcr.io/kemetra-labs/kawalys-web@sha256:$(printf 'b%.0s' {1..64})"
PILOT_SECRET=PilotSecretValue7f3a
MIGRATOR_SECRET=MigratorSecretValue9c1d
GH_SECRET=GithubAppKeyMaterialQ7w2
GH_ARN=arn:aws:secretsmanager:eu-central-1:431988153035:secret:kawalys/pilot/github/app-private-key-3KQ1eu
GH_SOURCE='backstage-os=github:kemetra-labs/backstage-os#1459201920'
CONTRACT_RE='^KAWALYS_[A-Z_]+( [a-z_]+=[^ ]*)*$'
# The declared token sets live once, in deploy/pilot/ssm/README.md; S3's filter uses the same lists.
README="$HERE/../ssm/README.md"
GATE_SET=" $(grep -E '^- Gate names: `' "$README" | sed -e 's/^- Gate names: `//' -e 's/`$//') "
CHECK_SET=" $(grep -E '^- Check names: `' "$README" | sed -e 's/^- Check names: `//' -e 's/`$//') "
REASON_SET=" $(grep -E '^- Fail reasons: `' "$README" | sed -e 's/^- Fail reasons: `//' -e 's/`$//') "
[[ "${#GATE_SET}" -gt 10 ]] && [[ "${#REASON_SET}" -gt 10 ]] && [[ "${#CHECK_SET}" -gt 10 ]] || { echo "token sets not found in $README"; exit 1; }
tokens_declared() {
  local t
  for t in $(printf '%s\n' "$OUT" | sed -nE 's/^KAWALYS_GATE name=([^ ]*) .*/\1/p'); do
    [[ "$GATE_SET" == *" $t "* ]] || { echo "undeclared gate name: $t"; return 1; }
  done
  for t in $(printf '%s\n' "$OUT" | sed -nE 's/^KAWALYS_CHECK name=([^ ]*) result=(pass|fail|skip)$/\1/p'); do
    [[ "$CHECK_SET" == *" $t "* ]] || { echo "undeclared check name: $t"; return 1; }
  done
  ! printf '%s\n' "$OUT" | grep -E '^KAWALYS_CHECK ' | grep -vqE '^KAWALYS_CHECK name=[a-z_]+ result=(pass|fail|skip)$' \
    || { echo "malformed KAWALYS_CHECK line"; return 1; }
  for t in $(printf '%s\n' "$OUT" | sed -nE 's/^KAWALYS_FAIL reason=([^ ]*)$/\1/p'); do
    [[ "$REASON_SET" == *" $t "* ]] || { echo "undeclared fail reason: $t"; return 1; }
  done
}

PASSED=0
FAILED=0
CASE=""
fail() { echo "  FAIL [$CASE]: $*"; FAILED=$((FAILED + 1)); }
ok() { PASSED=$((PASSED + 1)); }
check() { if eval "$1"; then ok; else fail "${2:-$1}"; fi; }

hash_of() { if [[ "$#" = "0" ]]; then printf '' | sha256sum | cut -d' ' -f1; else printf '%s\n' "$@" | sha256sum | cut -d' ' -f1; fi; }

# ------------------------------------------------------------------ fakes
make_fakes() {
  local bin="$1/bin"
  mkdir -p "$bin"
  # Shared prologue: record argv and whether the migrator URL reached this process (never its value).
  cat > "$1/record.sh" <<'EOF'
rec() {
  local name="$1"; shift
  printf '%s %s\n' "$name" "$*" >> "$FAKE/calls.log"
  if [[ -n "${KAWALYS_MIGRATOR_DATABASE_URL:-}" ]]; then printf 'ENV %s saw-migrator-url %s\n' "$name" "$*" >> "$FAKE/calls.log"; fi
  # BACK-52: whether the GitHub key reached this process, and whether it is the stored one (never its value).
  if [[ -n "${KAWALYS_GITHUB_APP_PRIVATE_KEY:-}" ]]; then
    local match=no
    [[ "$KAWALYS_GITHUB_APP_PRIVATE_KEY" == "$(cat "$FAKE/gh_key" 2>/dev/null)" ]] && match=yes
    printf 'GHENV %s keymatch=%s app=%s inst=%s src=%s refresh=%s deploy=%s :: %s\n' "$name" "$match" "${KAWALYS_GITHUB_APP_ID:-}" \
      "${KAWALYS_GITHUB_INSTALLATION_ID:-}" "${KAWALYS_APPROVED_SOURCES:-}" "${KAWALYS_GITHUB_REFRESH_MINUTES:-}" \
      "${KAWALYS_GITHUB_DEPLOYMENT_ENVIRONMENTS-unset}" "$*" >> "$FAKE/calls.log"
  fi
}
EOF
  # Fake aws: records argv; prints the stored key, fails, or prints a non-key, as the case asks.
  cat > "$bin/aws" <<'EOF'
#!/usr/bin/env bash
. "$FAKE/record.sh"
rec aws "$@"
if [[ "$1 $2" = "sts get-caller-identity" ]]; then
  [[ -f "$FAKE/identity_fail" ]] && { echo "Unable to locate credentials" >&2; exit 253; }
  cat "$FAKE/identity"
  exit 0
fi
[[ -f "$FAKE/aws_fail" ]] && { echo "AccessDeniedException" >&2; exit 254; }
[[ -f "$FAKE/aws_not_key" ]] && { echo "None"; exit 0; }
cat "$FAKE/gh_key"
EOF
  cat > "$bin/docker" <<'EOF'
#!/usr/bin/env bash
. "$FAKE/record.sh"
rec docker "$@"
args=" $* "
relenv=""
prev=""
for a in "$@"; do [[ "$prev" = "--env-file" ]] && relenv="$a"; prev="$a"; done
digests() { grep -E '^KAWALYS_(BFF|WEB)_IMAGE=' "$relenv" | tr '\n' ' '; }
case "$args" in
  " compose version ")
    [[ -f "$FAKE/no_compose" ]] && exit 1
    echo "Docker Compose version v2.29.7"; exit 0 ;;
  *" ops status "*)
    echo "status using $(digests)" >> "$FAKE/calls.log"
    [[ -f "$FAKE/status_fail" ]] && exit 1
    [[ -f "$FAKE/applied" ]] && sed 's/^/applied=/' "$FAKE/applied"
    echo "lsn=${FAKE_LSN:-0/16B3748}"
    echo "time=2026-11-29T10:00:00.123Z" ;;
  *" ops migrate --apply "*)
    echo "migrate using $(digests)" >> "$FAKE/calls.log"
    [[ -f "$FAKE/migrate_fail" ]] && exit 1 ;;
  *" pull "*)
    echo "pull using $(digests)" >> "$FAKE/calls.log"
    [[ -f "$FAKE/pull_fail" ]] && exit 1 ;;
  *" up "*)
    echo "up using $(digests)" >> "$FAKE/calls.log" ;;
esac
exit 0
EOF
  cat > "$bin/git" <<'EOF'
#!/usr/bin/env bash
. "$FAKE/record.sh"
rec git "$@"
while [[ "${1:-}" = "-C" ]] || [[ "${1:-}" = "-c" ]]; do shift 2; done
[[ "${1:-}" = "--no-optional-locks" ]] && shift
case "$1" in
  status) [[ -f "$FAKE/dirty" ]] && echo " M deploy/pilot/compose.yml"; exit 0 ;;
  fetch) [[ -f "$FAKE/fetch_fail" ]] && exit 128; exit 0 ;;
  # The release tree is the fake checkout's working tree (deploy checks it out; plan reads it with git show).
  cat-file) [[ -f "$FAKE_REPO/${3#*:}" ]]; exit $? ;;
  show) cat "$FAKE_REPO/${2#*:}"; exit $? ;;
  merge-base) [[ -f "$FAKE/not_on_main" ]] && exit 1; exit 0 ;;
  rev-parse) [[ -f "$FAKE/head_unreadable" ]] && exit 128; cat "$FAKE/head"; exit 0 ;;
  checkout) for a in "$@"; do last="$a"; done; echo "$last" > "$FAKE/head"; exit 0 ;;
esac
exit 0
EOF
  cat > "$bin/curl" <<'EOF'
#!/usr/bin/env bash
. "$FAKE/record.sh"
rec curl "$@"
mode="$(cat "$FAKE/ready_mode")"
case "$mode" in
  always) echo '{"ready":true}'; exit 0 ;;
  never) exit 22 ;;
  old_only)
    if grep -qx "KAWALYS_BFF_IMAGE=$OLD_BFF" "$ROOT/release.env" 2>/dev/null; then echo '{"ready":true}'; exit 0; fi
    exit 22 ;;
  term_once)
    # The SSM agent stops the script (timeout) while it waits for readiness; the rollback probe then succeeds.
    if [[ ! -f "$FAKE/termed" ]]; then
      touch "$FAKE/termed"
      for d in "$STATE"/runs/*; do kill -TERM "${d##*-}"; done
      exit 22
    fi
    grep -qx "KAWALYS_BFF_IMAGE=$OLD_BFF" "$ROOT/release.env" && { echo '{"ready":true}'; exit 0; }
    exit 22 ;;
  revert_fires)
    for d in "$STATE"/runs/*/; do mkdir -p "$d/outcome"; echo revert > "$d/outcome/by"; done
    echo '{"ready":true}'; exit 0 ;;
esac
exit 22
EOF
  # mv fails only for release.env when asked to; otherwise the real mv.
  printf '#!/usr/bin/env bash\nREAL_MV=%q\n' "$(command -v mv)" > "$bin/mv"
  cat >> "$bin/mv" <<'EOF'
for a in "$@"; do last="$a"; done
if [[ -f "$FAKE/release_env_write_fail" ]] && [[ "${last##*/}" = "release.env" ]]; then exit 1; fi
exec "$REAL_MV" "$@"
EOF
  cat > "$bin/flock" <<'EOF'
#!/usr/bin/env bash
. "$FAKE/record.sh"
rec flock "$@"
[[ -f "$FAKE/lock_held" ]] && exit 1
exit 0
EOF
  cat > "$bin/systemd-run" <<'EOF'
#!/usr/bin/env bash
. "$FAKE/record.sh"
rec systemd-run "$@"
exit 0
EOF
  cat > "$bin/systemctl" <<'EOF'
#!/usr/bin/env bash
. "$FAKE/record.sh"
rec systemctl "$@"
case "$1" in
  list-units) [[ -f "$FAKE/systemctl_fail" ]] && exit 1; [[ -f "$FAKE/earlier_revert" ]] && echo "kawalys-deploy-revert-20261128T000000Z-1.timer loaded active waiting"; exit 0 ;;
  is-active) exit 3 ;;
esac
exit 0
EOF
  chmod +x "$bin"/*
}

# ------------------------------------------------------------------ one host tree per case
setup() {
  CASE="$1"
  T="$WORK/$CASE"
  ROOT="$T/opt"
  STATE="$T/state"
  LOGD="$T/log"
  RUND="$T/run"
  FAKE="$T/fake"
  mkdir -p "$ROOT/repo/server/migrations" "$ROOT/repo/deploy/pilot" "$RUND" "$FAKE"
  make_fakes "$FAKE"
  cp "$PREFLIGHT" "$ROOT/repo/deploy/pilot/preflight-deploy.sh"
  for m in 0001_foundation.sql 0002_identity.sql 0003_evidence.sql; do echo "-- $m" > "$ROOT/repo/server/migrations/$m"; done
  echo "# not a migration" > "$ROOT/repo/server/migrations/README.md"
  printf '0001_foundation.sql\n0002_identity.sql\n0003_evidence.sql\n' > "$FAKE/applied"
  cat > "$ROOT/.env.pilot" <<EOF
KAWALYS_SITE_ADDRESS=kawalys.example.test
KAWALYS_ALLOWED_HOSTS=kawalys.example.test,localhost,127.0.0.1
KAWALYS_DATABASE_URL_APP=postgresql://kawalys_app:$PILOT_SECRET@ep-x-pooler.example.test/kawalys?sslmode=verify-full
KAWALYS_BFF_IMAGE=$OLD_BFF
KAWALYS_WEB_IMAGE=$OLD_WEB
EOF
  printf 'KAWALYS_MIGRATOR_DATABASE_URL=postgresql://kawalys_migrator:%s@ep-x.example.test/kawalys?sslmode=verify-full\n' "$MIGRATOR_SECRET" > "$ROOT/.env.migrator"
  printf 'KAWALYS_BFF_IMAGE=%s\nKAWALYS_WEB_IMAGE=%s\n' "$OLD_BFF" "$OLD_WEB" > "$ROOT/release.env"
  chmod 0644 "$ROOT/release.env"
  echo "$OLD_SHA" > "$FAKE/head"
  echo always > "$FAKE/ready_mode"
  printf -- '-----BEGIN RSA PRIVATE KEY-----\n%s\n-----END RSA PRIVATE KEY-----\n' "$GH_SECRET" > "$FAKE/gh_key"
  echo "arn:aws:sts::431988153035:assumed-role/kawalys-ssm-node-role/mi-01309a0df0682a6ae" > "$FAKE/identity"
  : > "$FAKE/calls.log"
  P_SHA="$SHA" P_BFF="$NEW_BFF" P_WEB="$NEW_WEB" P_PLAN=none
}

# Runs the script; sets OUT (stdout), RC, LAST (last stdout line).
run() {
  local mode="$1" path="$FAKE/bin:$PATH" dir
  cp -p "$ROOT/release.env" "$T/release.env.before" 2>/dev/null || true
  # no_aws: drop every PATH directory holding an aws binary (CI runners ship a real AWS CLI).
  if [[ -f "$FAKE/no_aws" ]]; then
    path=""
    while IFS= read -r dir; do [[ -n "$dir" && ! -x "$dir/aws" ]] && path="${path:+$path:}$dir"; done < <(tr ':' '\n' <<<"$FAKE/bin:$PATH")
  fi
  OUT="$(env PATH="$path" FAKE="$FAKE" FAKE_REPO="$ROOT/repo" ROOT="$ROOT" STATE="$STATE" OLD_BFF="$OLD_BFF" \
    KAWALYS_DEPLOY_ROOT="$ROOT" KAWALYS_DEPLOY_STATE_DIR="$STATE" KAWALYS_DEPLOY_LOG_DIR="$LOGD" \
    KAWALYS_DEPLOY_RUN_DIR="$RUND" KAWALYS_DEPLOY_READY_ATTEMPTS=2 KAWALYS_DEPLOY_READY_INTERVAL=0 \
    SSM_ReleaseSha="$P_SHA" SSM_BffImage="$P_BFF" SSM_WebImage="$P_WEB" SSM_MigrationPlan="$P_PLAN" \
    bash "$SCRIPT" "$mode" 2>"$T/stderr")"
  RC=$?
  LAST="$(printf '%s\n' "$OUT" | tail -n 1)"
}

has() { printf '%s\n' "$OUT" | grep -qxF -- "$1"; }
has_re() { printf '%s\n' "$OUT" | grep -qE -- "$1"; }
called() { grep -qE -- "$1" "$FAKE/calls.log"; }
line_no() { printf '%s\n' "$OUT" | grep -nE -- "$1" | head -n 1 | cut -d: -f1; }

# Invariants every case must hold.
common() {
  local expect="$1"
  check '[[ -n "$OUT" ]]' "stdout is empty"
  check '! printf "%s\n" "$OUT" | grep -vqE "$CONTRACT_RE"' "stdout has a non-contract line: $(printf '%s\n' "$OUT" | grep -vE "$CONTRACT_RE" | head -n 2)"
  check '[[ "$(printf "%s\n" "$OUT" | grep -c "^KAWALYS_DONE ")" = "1" ]]' "KAWALYS_DONE must appear exactly once"
  check '[[ "$LAST" =~ ^KAWALYS_DONE\ release=[^\ ]+\ outcome=$expect$ ]]' "last line is not DONE outcome=$expect (got: $LAST)"
  check 'tokens_declared >/dev/null' "emitted token not in the README sets: $(tokens_declared)"
  if [[ "$expect" = "planned" ]] || [[ "$expect" = "deployed" ]]; then
    check '! has_re "result=fail$"' "outcome=$expect after a failed gate"
    check '[[ "$RC" = "0" ]]' "exit code must be 0 (got $RC)"
  else
    check '[[ "$RC" != "0" ]]' "exit code must be non-zero"
  fi
  # Secrets: never on stdout or stderr, in any recorded argv, or in the run log.
  check '! grep -qF -e "$PILOT_SECRET" -e "$MIGRATOR_SECRET" <<<"$OUT"' "a secret reached stdout"
  check '! grep -qF -e "$PILOT_SECRET" -e "$MIGRATOR_SECRET" "$T/stderr" "$FAKE/calls.log"' "a secret reached stderr or a recorded argv"
  check '! { [[ -d "$LOGD" ]] && grep -rqF -e "$PILOT_SECRET" -e "$MIGRATOR_SECRET" "$LOGD"; }' "a secret reached the run log"
  # BACK-52: the GitHub App key never reaches stdout, stderr, any argv or recorded line, the log, the state dir or the host tree.
  check '! grep -qF "$GH_SECRET" <<<"$OUT"' "the GitHub key reached stdout"
  check '! grep -qF "$GH_SECRET" "$T/stderr" "$FAKE/calls.log"' "the GitHub key reached stderr or a recorded argv"
  check '! { [[ -d "$LOGD" ]] && grep -rqF "$GH_SECRET" "$LOGD"; }' "the GitHub key reached the run log"
  check '! { [[ -d "$STATE" ]] && grep -rqF "$GH_SECRET" "$STATE"; }' "the GitHub key reached the state dir"
  check '! grep -rqF "$GH_SECRET" "$ROOT" "$RUND"' "the GitHub key was written into the host tree"
  # Only a docker `up` may see the key; the auto-revert script never carries it.
  check '! grep "^GHENV " "$FAKE/calls.log" | grep -vqE "^GHENV docker keymatch=yes .* :: compose -p kawalys-pilot .* up -d bff web$"' \
    "the GitHub key reached a process other than docker up: $(grep '^GHENV ' "$FAKE/calls.log" | grep -v ' up -d ' | head -n 1)"
  check '! { [[ -d "$STATE" ]] && grep -rqs "GITHUB" "$STATE"/runs/*/revert.sh; }' "the auto-revert script names a GitHub variable"
  # Only the docker ops call may see the migrator URL.
  check '! grep "^ENV " "$FAKE/calls.log" | grep -vqE "^ENV docker saw-migrator-url .* --profile ops run --rm -e KAWALYS_MIGRATOR_DATABASE_URL ops (status|migrate --apply)$"' \
    "the migrator URL reached a process other than the ops container: $(grep '^ENV ' "$FAKE/calls.log" | grep -v ' ops ' | head -n 1)"
  # The root-only preflight concatenation never outlives the run.
  check '[[ -z "$(ls -A "$RUND")" ]]' "a temp file was left in the run dir: $(ls -A "$RUND" | tr '\n' ' ')"
  # .env.pilot is never touched.
  check 'grep -qx "KAWALYS_BFF_IMAGE=$OLD_BFF" "$ROOT/.env.pilot"' ".env.pilot changed"
}

release_env_is() { grep -qx "KAWALYS_BFF_IMAGE=$1" "$ROOT/release.env" && grep -qx "KAWALYS_WEB_IMAGE=$2" "$ROOT/release.env" \
  && [[ "$(wc -l < "$ROOT/release.env")" = "2" ]]; }
release_env_unchanged() { cmp -s "$T/release.env.before" "$ROOT/release.env"; }

# ------------------------------------------------------------------ cases
setup good_deploy_no_migration
run deploy
common deployed
check 'has "KAWALYS_GATE name=preflight result=pass"' "preflight gate pass line"
check 'has_re "^KAWALYS_READY seconds=[0-9]+$"' "READY line"
check 'release_env_is "$NEW_BFF" "$NEW_WEB"' "release.env holds the new digests"
check '[[ "$(cat "$FAKE/head")" = "$SHA" ]]' "repo checked out at ReleaseSha"
check 'called "^git -c safe.directory=$ROOT/repo -C $ROOT/repo checkout --quiet --detach $SHA$"' "detached checkout"
check 'called "^git -c safe.directory=$ROOT/repo -C $ROOT/repo merge-base --is-ancestor $SHA origin/main$"' "release must be on origin/main"
check '! grep "^git " "$FAKE/calls.log" | grep -vq "^git -c safe.directory=$ROOT/repo -C $ROOT/repo "' \
  "every git call trusts only the checkout via -c safe.directory"
check 'grep -qF "git -c safe.directory=" "$STATE"/runs/*/revert.sh' "the auto-revert's git call uses -c safe.directory too"
check 'called "^pull using KAWALYS_BFF_IMAGE=$NEW_BFF"' "pull used the candidate digests"
check 'called "^up using KAWALYS_BFF_IMAGE=$NEW_BFF"' "up used the new digests"
check 'called "^docker .* --env-file [^ ]*candidate.release.env --profile ops run --rm -e KAWALYS_MIGRATOR_DATABASE_URL ops status$"' \
  "status checked with the candidate image even when MigrationPlan=none"
check '! called "migrate --apply"' "no migrate without a migration plan"
check '! has_re "^KAWALYS_(RESTORE_POINT|MIGRATED)"' "no restore point or MIGRATED line when nothing is pending"
check 'called "^systemd-run --unit=kawalys-deploy-revert-"' "auto-revert armed before up"
check 'called "^systemctl stop kawalys-deploy-revert-.*\.timer$"' "auto-revert timer stopped after readiness"
check '[[ "$(cat "$STATE"/runs/*/outcome/by)" = "cancel" ]]' "the deploy claimed the outcome (cancel)"
check 'grep -qx "KAWALYS_BFF_IMAGE=$OLD_BFF" "$STATE/previous.release.env"' "previous digests saved in the state dir"
if [[ "$(uname -s)" = "Linux" ]]; then check '[[ "$(stat -c %a "$ROOT/release.env")" = "644" ]]' "release.env mode 0644"; fi

setup good_deploy_without_previous_release_env
rm -f "$ROOT/release.env"
run deploy
common deployed
check 'release_env_is "$NEW_BFF" "$NEW_WEB"' "release.env created with the new digests"

setup invalid_parameter_tag_instead_of_digest
P_BFF="ghcr.io/kemetra-labs/kawalys-bff:latest"
run deploy
common refused
check 'has "KAWALYS_GATE name=params result=fail"' "params gate fails"
check 'has_re "^KAWALYS_FAIL reason=[a-z_]+$"' "FAIL line"
check '! called "pull"' "refused before pull"
check '! called "checkout"' "refused before checkout"
check 'release_env_unchanged' "release.env untouched"

# BACK-221: a GitLab-registry release replacing a GHCR one deploys; each slot accepts only its own image path.
GL="registry.gitlab.com/qanater-group2/kawalys/images"
setup good_deploy_gitlab_registry_over_ghcr
P_BFF="$GL/bff@sha256:$(printf 'c%.0s' {1..64})" P_WEB="$GL/web@sha256:$(printf 'd%.0s' {1..64})"
run deploy
common deployed
check 'release_env_is "$P_BFF" "$P_WEB"' "release.env holds the GitLab-registry digests"
check 'called "^pull using KAWALYS_BFF_IMAGE=$P_BFF"' "pull used the GitLab-registry digest"

for bad in "registry.gitlab.com/other-group/kawalys/images/bff@sha256:$(printf 'c%.0s' {1..64})" \
  "$GL/web@sha256:$(printf 'c%.0s' {1..64})" "$GL/bff:latest"; do
  setup "invalid_gitlab_bff_${bad##*/}"
  P_BFF="$bad"
  run deploy
  common refused
  check 'has "KAWALYS_FAIL reason=bff_image_invalid"' "refuses $bad in the bff slot"
  check '! called "pull"' "refused before pull"
  check 'release_env_unchanged' "release.env untouched"
done

setup preflight_failure
sed -i '/^KAWALYS_ALLOWED_HOSTS=/d' "$ROOT/.env.pilot"
run deploy
common refused
check 'has "KAWALYS_GATE name=preflight result=fail"' "preflight gate fails"
check 'has "KAWALYS_FAIL reason=preflight_failed"' "FAIL reason=preflight_failed"
check '! called "pull"' "refused before pull"
check 'release_env_unchanged' "release.env untouched"
check '[[ "$(cat "$FAKE/head")" = "$OLD_SHA" ]]' "previous checkout restored"

setup release_not_on_main
touch "$FAKE/not_on_main"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=release_not_on_main"' "refuses a commit that is not on origin/main"
check '! called "checkout"' "no checkout"

setup dirty_checkout
touch "$FAKE/dirty"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=repo_dirty"' "refuses a modified checkout"

setup migration_plan_mismatch
printf '0001_foundation.sql\n0002_identity.sql\n' > "$FAKE/applied"
P_PLAN="additive:$(hash_of 0002_identity.sql 0003_evidence.sql)"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=migration_plan_mismatch"' "FAIL reason=migration_plan_mismatch"
check 'has "KAWALYS_GATE name=migration_plan result=fail"' "migration_plan gate fails"
check '! called "migrate --apply"' "refused before migrate"
check '! called "^up "' "no up"
check '! has_re "^KAWALYS_RESTORE_POINT"' "no restore point before refusal"
check 'release_env_unchanged' "release.env untouched"
check '[[ "$(cat "$FAKE/head")" = "$OLD_SHA" ]]' "previous checkout restored"

setup plan_none_but_migration_pending
# The plan said none, but a migration became pending before the approval: refuse, never start without it.
printf '0001_foundation.sql\n0002_identity.sql\n' > "$FAKE/applied"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=migration_plan_mismatch"' "MigrationPlan=none with a pending migration is a mismatch"
check '! called "migrate --apply"' "no migrate"
check '! called "^up "' "no up"
check 'release_env_unchanged' "release.env untouched"

setup pending_names_hash_in_c_order
# Two pending names created out of order: the plan hash is over the LC_ALL=C sorted names, each plus "\n".
echo "-- x" > "$ROOT/repo/server/migrations/0004_b.sql"
echo "-- x" > "$ROOT/repo/server/migrations/0004_a.sql"
P_PLAN="additive:$(printf '0004_a.sql\n0004_b.sql\n' | LC_ALL=C sort | sha256sum | cut -d' ' -f1)"
run deploy
common deployed
check 'has "KAWALYS_MIGRATED count=2"' "both pending migrations applied"

setup too_little_time_left_before_start
export KAWALYS_DEPLOY_MAX_SECONDS_BEFORE_START=-1
run deploy
unset KAWALYS_DEPLOY_MAX_SECONDS_BEFORE_START
common refused
check 'has "KAWALYS_FAIL reason=too_little_time_left"' "refuses to start when the revert window no longer fits"
check '! called "^systemd-run"' "no revert armed"
check '! called "^up "' "no up"
check '[[ "$(cat "$FAKE/head")" = "$OLD_SHA" ]]' "previous checkout restored"

setup database_ahead_of_release
printf '0001_foundation.sql\n0002_identity.sql\n0003_evidence.sql\n0004_future.sql\n' > "$FAKE/applied"
P_PLAN="additive:$(hash_of)"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=database_ahead_of_release"' "refuses when the database has a migration the release lacks"

setup invalid_status_output
FAKE_LSN='0/16B3748 injected=1'
export FAKE_LSN
printf '0001_foundation.sql\n0002_identity.sql\n' > "$FAKE/applied"
P_PLAN="additive:$(hash_of 0003_evidence.sql)"
run deploy
unset FAKE_LSN
common refused
check 'has "KAWALYS_FAIL reason=status_output_invalid"' "refuses an lsn that is not X/Y"
check '! called "migrate --apply"' "no migrate"

setup additive_migration_deploys
printf '0001_foundation.sql\n0002_identity.sql\n' > "$FAKE/applied"
P_PLAN="additive:$(hash_of 0003_evidence.sql)"
run deploy
common deployed
check 'has "KAWALYS_RESTORE_POINT time=2026-11-29T10:00:00.123Z lsn=0/16B3748"' "RESTORE_POINT from status"
check 'has "KAWALYS_MIGRATED count=1"' "MIGRATED count=1"
check '[[ "$(line_no "^KAWALYS_RESTORE_POINT")" -lt "$(line_no "^KAWALYS_MIGRATED")" ]]' "RESTORE_POINT before MIGRATED"
check '[[ "$(line_no "^KAWALYS_MIGRATED")" -lt "$(line_no "^KAWALYS_READY")" ]]' "MIGRATED before READY"
check 'called "^migrate using KAWALYS_BFF_IMAGE=$NEW_BFF"' "migrate ran with the candidate image"
check '! called "^systemd-run"' "no auto-revert once a migration ran"
check 'release_env_is "$NEW_BFF" "$NEW_WEB"' "release.env holds the new digests"

setup risky_migration_deploys_like_additive
# Policy v2 (S6): a risky plan runs exactly like an additive one: restore point, migrate, no auto-revert.
printf '0001_foundation.sql\n0002_identity.sql\n' > "$FAKE/applied"
P_PLAN="risky:$(hash_of 0003_evidence.sql)"
run deploy
common deployed
check 'has "KAWALYS_RESTORE_POINT time=2026-11-29T10:00:00.123Z lsn=0/16B3748"' "RESTORE_POINT before a risky migration"
check 'has "KAWALYS_MIGRATED count=1"' "MIGRATED count=1"
check '[[ "$(line_no "^KAWALYS_RESTORE_POINT")" -lt "$(line_no "^KAWALYS_MIGRATED")" ]]' "RESTORE_POINT before MIGRATED"
check 'called "^migrate using KAWALYS_BFF_IMAGE=$NEW_BFF"' "migrate ran with the candidate image"
check '! called "^systemd-run"' "no auto-revert once a migration ran"

setup risky_migration_failure_owner_decision
# A failure or a lock/statement timeout (the runner rolls the file back) ends with the owner: never auto-reversed.
printf '0001_foundation.sql\n0002_identity.sql\n' > "$FAKE/applied"
touch "$FAKE/migrate_fail"
P_PLAN="risky:$(hash_of 0003_evidence.sql)"
run deploy
common owner_decision
check 'has "KAWALYS_FAIL reason=migrate_failed"' "FAIL reason=migrate_failed"
check 'has "KAWALYS_OWNER_DECISION restore_time=2026-11-29T10:00:00.123Z restore_lsn=0/16B3748"' "OWNER_DECISION with the restore point"
check '! called "^up "' "no up after a failed risky migration"
check '! has_re "^KAWALYS_ROLLED_BACK"' "no rollback"

setup risky_plan_hash_mismatch
printf '0001_foundation.sql\n0002_identity.sql\n' > "$FAKE/applied"
P_PLAN="risky:$(hash_of 0002_identity.sql 0003_evidence.sql)"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=migration_plan_mismatch"' "a risky plan with the wrong hash is a mismatch"
check '! called "migrate --apply"' "no migrate"

setup destructive_plan_is_invalid
printf '0001_foundation.sql\n0002_identity.sql\n' > "$FAKE/applied"
P_PLAN="destructive:$(hash_of 0003_evidence.sql)"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=migration_plan_invalid"' "a destructive plan is never accepted"
check '! called "checkout"' "refused before checkout"

setup risky_plan_without_hash_is_invalid
P_PLAN="risky:"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=migration_plan_invalid"' "risky: without a hash is invalid"

setup release_env_write_fails_without_migration
touch "$FAKE/release_env_write_fail"
run deploy
common rolled_back
check 'has "KAWALYS_FAIL reason=release_env_write_failed"' "the write failure is reported"
check '[[ "$(cat "$STATE"/runs/*/outcome/by)" = "rollback" ]]' "the armed revert was claimed by the rollback"
check 'called "^systemctl stop kawalys-deploy-revert-.*\.timer$"' "the armed revert timer was stopped"
check '! called "^up using KAWALYS_BFF_IMAGE=$NEW_BFF"' "the new digests never started"
check 'release_env_unchanged' "release.env untouched"

setup release_env_write_fails_after_migration
touch "$FAKE/release_env_write_fail"
printf '0001_foundation.sql\n0002_identity.sql\n' > "$FAKE/applied"
P_PLAN="additive:$(hash_of 0003_evidence.sql)"
run deploy
common owner_decision
check 'has "KAWALYS_FAIL reason=release_env_write_failed"' "the write failure is reported"
check 'has "KAWALYS_OWNER_DECISION restore_time=2026-11-29T10:00:00.123Z restore_lsn=0/16B3748"' "the restore point is kept for the owner"
check '[[ "$(cat "$FAKE/head")" = "$SHA" ]]' "checkout NOT reverted after a migration"

setup terminated_while_waiting_rolls_back
echo term_once > "$FAKE/ready_mode"
run deploy
common rolled_back
check 'has "KAWALYS_FAIL reason=unexpected_error"' "the stop is reported"
check 'has "KAWALYS_ROLLED_BACK bff=$OLD_BFF web=$OLD_WEB"' "an unexpected exit after start rolls back instead of leaving the revert armed"
check '[[ "$(cat "$STATE"/runs/*/outcome/by)" = "rollback" ]]' "the rollback claimed the outcome"
check 'called "^systemctl stop kawalys-deploy-revert-.*\.timer$"' "the armed revert timer was stopped"
check 'release_env_is "$OLD_BFF" "$OLD_WEB"' "previous digests restored"

setup log_dir_unusable_still_ends_with_done
LOGD="$ROOT/.env.pilot/log"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=unexpected_error"' "a log dir failure still prints FAIL and DONE"

setup readiness_timeout_rolls_back
echo old_only > "$FAKE/ready_mode"
run deploy
common rolled_back
check 'has "KAWALYS_GATE name=ready result=fail"' "ready gate fails"
check 'has "KAWALYS_ROLLED_BACK bff=$OLD_BFF web=$OLD_WEB"' "ROLLED_BACK line with the previous digests"
check 'release_env_is "$OLD_BFF" "$OLD_WEB"' "previous digests restored in release.env"
check '[[ "$(grep -c "^up using" "$FAKE/calls.log")" = "2" ]]' "up twice (deploy, then rollback)"
check 'called "^up using KAWALYS_BFF_IMAGE=$OLD_BFF"' "rollback up used the previous digests"
check '[[ "$(cat "$FAKE/head")" = "$OLD_SHA" ]]' "previous checkout restored"
check '[[ "$(cat "$STATE"/runs/*/outcome/by)" = "rollback" ]]' "the in-script rollback claimed the outcome first"
check 'called "^systemctl stop kawalys-deploy-revert-.*\.timer$"' "auto-revert timer stopped by the rollback"
check '! has_re "^KAWALYS_FAIL reason=rollback_not_ready$"' "rollback was ready"

setup rollback_not_ready_either
echo never > "$FAKE/ready_mode"
run deploy
common rolled_back
check 'has "KAWALYS_ROLLED_BACK bff=$OLD_BFF web=$OLD_WEB"' "ROLLED_BACK printed"
check 'has "KAWALYS_FAIL reason=rollback_not_ready"' "rollback readiness failure reported"
check '[[ "$(line_no "^KAWALYS_ROLLED_BACK")" -lt "$(line_no "reason=rollback_not_ready")" ]]' "ROLLED_BACK before its FAIL"

setup readiness_timeout_after_migration_owner_decision
echo never > "$FAKE/ready_mode"
printf '0001_foundation.sql\n0002_identity.sql\n' > "$FAKE/applied"
P_PLAN="additive:$(hash_of 0003_evidence.sql)"
run deploy
common owner_decision
check 'has "KAWALYS_OWNER_DECISION restore_time=2026-11-29T10:00:00.123Z restore_lsn=0/16B3748"' "OWNER_DECISION line"
check '! has_re "^KAWALYS_ROLLED_BACK"' "no rollback"
check '[[ "$(grep -c "^up using" "$FAKE/calls.log")" = "1" ]]' "no second up"
check 'release_env_is "$NEW_BFF" "$NEW_WEB"' "release.env NOT reverted"
check '[[ "$(cat "$FAKE/head")" = "$SHA" ]]' "checkout NOT reverted"

setup migrate_failure_owner_decision
printf '0001_foundation.sql\n0002_identity.sql\n' > "$FAKE/applied"
touch "$FAKE/migrate_fail"
P_PLAN="additive:$(hash_of 0003_evidence.sql)"
run deploy
common owner_decision
check 'has "KAWALYS_FAIL reason=migrate_failed"' "FAIL reason=migrate_failed"
check 'has_re "^KAWALYS_OWNER_DECISION "' "OWNER_DECISION line"
check '! called "^up "' "no up after a failed migration"

setup auto_revert_fired_first
echo revert_fires > "$FAKE/ready_mode"
run deploy
common rolled_back
check 'has "KAWALYS_FAIL reason=auto_revert_fired"' "a fired auto-revert wins the claim"

setup earlier_revert_armed
touch "$FAKE/earlier_revert"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=earlier_auto_revert_armed"' "refuses while an earlier auto-revert is armed"
check '! called "checkout"' "no checkout"

setup concurrent_run_blocked_by_lock
touch "$FAKE/lock_held"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=lock_busy"' "FAIL reason=lock_busy"
check '[[ "$(grep -vc "^flock " "$FAKE/calls.log")" = "0" ]]' "nothing but flock ran"
check 'release_env_unchanged' "release.env untouched"

setup plan_mode_read_only
printf '0001_foundation.sql\n0002_identity.sql\n' > "$FAKE/applied"
P_WEB="" P_PLAN=""
find "$ROOT" -type f -exec sha256sum {} + | sort > "$T/tree.before"
run plan
common planned
check 'has "KAWALYS_PLAN bff=$OLD_BFF web=$OLD_WEB ready=true agent=unknown status_image=current"' "PLAN line with the current digests and status_image=current"
check 'has "KAWALYS_APPLIED name=0001_foundation.sql"' "APPLIED line 1"
check 'has "KAWALYS_APPLIED name=0002_identity.sql"' "APPLIED line 2"
check 'has "KAWALYS_RESTORE_POINT time=2026-11-29T10:00:00.123Z lsn=0/16B3748"' "RESTORE_POINT (information only)"
check '[[ "$(line_no "^KAWALYS_DONE")" -gt "$(line_no "^KAWALYS_APPLIED")" ]]' "DONE after APPLIED"
find "$ROOT" -type f -exec sha256sum {} + | sort > "$T/tree.after"
check 'cmp -s "$T/tree.before" "$T/tree.after"' "plan changed a file under the host root"
check '[[ ! -e "$STATE" ]]' "plan wrote to the state dir"
check '! called "^(git .* checkout|flock|systemd-run|docker .* (up|migrate))"' "plan ran a writing command"
# BACK-203: plan proves the SHA is on origin/main (fetch moves only remote-tracking refs) and reports every check.
check 'called "^git .* fetch --quiet origin$"' "plan fetched to prove the release is on main"
check 'called "^git .* status --porcelain$"' "plan checked the checkout is clean"
check '! has_re "result=(fail|skip)$"' "every prerequisite check passed"
for c in tools host revert_unit repo release preflight github migrator; do
  check 'has "KAWALYS_CHECK name=$c result=pass"' "plan reports check $c"
done
check '[[ "$(line_no "^KAWALYS_GATE name=prereqs result=pass")" -lt "$(line_no "^KAWALYS_PLAN ")" ]]' "prerequisites before the PLAN line"
# A one-click deploy already ran (release.env exists): status runs with the CURRENTLY deployed image, which has
# db-admin status; no candidate code runs before the approval, and nothing is pulled.
check 'called "^status using KAWALYS_BFF_IMAGE=$OLD_BFF KAWALYS_WEB_IMAGE=$OLD_WEB"' "plan ran status with the current image"
check '! called "^docker .* pull"' "plan pulls nothing when release.env exists"
check '! called "NEW_BFF|$NEW_BFF"' "the candidate image is never named to docker"
check '! has_re "name=pull "' "no pull gate when release.env exists"
# Readiness is one probe in plan mode (time budget), not the deploy loop.
check '[[ "$(grep -c "^curl " "$FAKE/calls.log")" = "1" ]]' "plan probes readiness exactly once"

setup plan_mode_not_ready_still_plans
echo never > "$FAKE/ready_mode"
printf '#!/usr/bin/env bash\necho "SSM Agent version: 3.3.2746.0"\n' > "$FAKE/bin/amazon-ssm-agent"
chmod +x "$FAKE/bin/amazon-ssm-agent"
run plan
common planned
check 'has_re "^KAWALYS_PLAN .* ready=false agent=3\.3\.2746\.0 status_image=current$"' "PLAN reports ready=false and the parsed agent version"
check '[[ "$(grep -c "^curl " "$FAKE/calls.log")" = "1" ]]' "a not-ready host is probed once, not in a loop"

setup admin_credentials_present_refuses_before_status
# compose.managed.yml passes these from .env.pilot into ops; S1 refuses both forms at once, so the host fails closed first.
printf 'KAWALYS_ROLE_PASSWORD_APP=%s\n' "$PILOT_SECRET" >> "$ROOT/.env.pilot"
printf '0001_foundation.sql\n0002_identity.sql\n' > "$FAKE/applied"
P_PLAN="additive:$(hash_of 0003_evidence.sql)"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=admin_credentials_present"' "refuses when an admin variable is set in .env.pilot"
check '! called " ops "' "no ops call"
check '! called "^up "' "no up"
check '[[ "$(cat "$FAKE/head")" = "$OLD_SHA" ]]' "previous checkout restored"

setup admin_variable_empty_is_fine
printf 'KAWALYS_ADMIN_DATABASE_URL=\n' >> "$ROOT/.env.pilot"
printf '0001_foundation.sql\n0002_identity.sql\n' > "$FAKE/applied"
P_PLAN="additive:$(hash_of 0003_evidence.sql)"
run deploy
common deployed

setup plan_refuses_admin_credentials
printf 'KAWALYS_ADMIN_DATABASE_URL="postgresql://neondb_owner:%s@ep-x.example.test/kawalys"\n' "$PILOT_SECRET" >> "$ROOT/.env.pilot"
run plan
common refused
check 'has "KAWALYS_FAIL reason=admin_credentials_present"' "plan refuses when an admin variable is set"
check '! called " ops "' "no ops call"

setup migrator_url_without_verify_full
printf 'KAWALYS_MIGRATOR_DATABASE_URL=postgresql://kawalys_migrator:%s@ep-x.example.test/kawalys?sslmode=require\n' "$MIGRATOR_SECRET" > "$ROOT/.env.migrator"
run plan
common refused
check 'has "KAWALYS_FAIL reason=migrator_env_invalid"' "refuses a migrator URL without sslmode=verify-full"

setup plan_without_release_env_reports_none
rm -f "$ROOT/release.env"
run plan
common planned
check 'has "KAWALYS_PLAN bff=none web=none ready=true agent=unknown status_image=candidate"' "PLAN reports none and status_image=candidate before the first one-click deploy"

setup plan_bootstrap_without_release_env_uses_candidate
rm -f "$ROOT/release.env"
run plan
common planned
# Bootstrap: no one-click deploy yet, so the running image may predate db-admin status (#228): pull the CANDIDATE bff
# image and run status with it; the web digest stays the current one. Only bff is pulled.
check 'called "^pull using KAWALYS_BFF_IMAGE=$NEW_BFF KAWALYS_WEB_IMAGE=$OLD_WEB"' "bootstrap plan pulled the candidate bff image"
check 'called "^docker .* pull bff$"' "plan pulls bff only"
check 'called "^status using KAWALYS_BFF_IMAGE=$NEW_BFF KAWALYS_WEB_IMAGE=$OLD_WEB"' "first plan (no release.env) runs status with the candidate image"
check '[[ "$(grep -n "^pull using" "$FAKE/calls.log" | head -n 1 | cut -d: -f1)" -lt "$(grep -n "^status using" "$FAKE/calls.log" | head -n 1 | cut -d: -f1)" ]]' "pull before status"
check 'has "KAWALYS_GATE name=pull result=pass"' "plan reports the pull gate"
check '[[ ! -e "$ROOT/release.env" ]] && [[ ! -e "$STATE" ]]' "bootstrap plan wrote neither release.env nor the state dir"

setup plan_invalid_bff_image
P_BFF="ghcr.io/kemetra-labs/kawalys-bff:latest"
run plan
common refused
check 'has "KAWALYS_FAIL reason=bff_image_invalid"' "plan refuses a BffImage that is not a digest"
check '! called "^docker "' "no docker call"

setup plan_pull_failure
rm -f "$ROOT/release.env"
touch "$FAKE/pull_fail"
run plan
common refused
check 'has "KAWALYS_GATE name=pull result=fail"' "plan pull gate fails"
check 'has "KAWALYS_FAIL reason=pull_failed"' "FAIL reason=pull_failed"
check '! called " ops "' "no status after a failed pull"

setup plan_without_migrator_env
rm -f "$ROOT/.env.migrator"
run plan
common refused
check 'has "KAWALYS_FAIL reason=migrator_env_missing"' "plan refuses without .env.migrator"

setup bad_mode_argument
run nonsense
common refused

# ------------------------------------------------------------------ BACK-52 GitHub source
gh_settings() { # app inst source arn [deployment environments] [refresh minutes]
  printf '# test\nKAWALYS_GITHUB_APP_ID=%s\nKAWALYS_GITHUB_INSTALLATION_ID=%s\nKAWALYS_APPROVED_SOURCES=%s\nKAWALYS_GITHUB_KEY_SECRET_ARN=%s\n' \
    "$1" "$2" "$3" "$4" > "$ROOT/repo/deploy/pilot/github-source.env"
  if [[ $# -ge 5 ]]; then printf 'KAWALYS_GITHUB_DEPLOYMENT_ENVIRONMENTS=%s\n' "$5" >> "$ROOT/repo/deploy/pilot/github-source.env"; fi
  if [[ $# -ge 6 ]]; then printf 'KAWALYS_GITHUB_REFRESH_MINUTES=%s\n' "$6" >> "$ROOT/repo/deploy/pilot/github-source.env"; fi
}

setup github_off_without_settings_file
run deploy
common deployed
check '! called "^aws "' "no aws call without a settings file"
check '! called "^GHENV "' "no GitHub variable reaches any process"

setup github_off_with_empty_arn
gh_settings 5978049 187128514 "$GH_SOURCE" ""
run deploy
common deployed
check '! called "^aws "' "no aws call when the secret ARN is empty"
check '! called "^GHENV "' "no GitHub variable reaches any process"

setup github_on_deploy
gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN"
run deploy
common deployed
check 'called "^aws secretsmanager get-secret-value --region eu-central-1 --secret-id $GH_ARN --query SecretString --output text$"' \
  "the key is read once from the configured secret in its region"
check 'called "^aws sts get-caller-identity --region eu-central-1 --query Arn --output text$"' "the node identity is checked"
check '[[ "$(grep -c "^aws " "$FAKE/calls.log")" = "2" ]]' "exactly two aws calls (identity, then the key)"
check '[[ "$(grep -n "^aws sts" "$FAKE/calls.log" | cut -d: -f1)" -lt "$(grep -n "^aws secretsmanager" "$FAKE/calls.log" | cut -d: -f1)" ]]' \
  "the identity is checked before the key is read"
check '[[ "$(grep -c "^GHENV " "$FAKE/calls.log")" = "1" ]]' "only the one up call sees the key"
check 'called "^GHENV docker keymatch=yes app=5978049 inst=187128514 src=$GH_SOURCE refresh= deploy=unset :: "' \
  "up gets the stored key, both ids and the pinned source, and no refresh interval"
check '[[ "$(grep -n "^aws secretsmanager" "$FAKE/calls.log" | cut -d: -f1)" -lt "$(grep -n "^pull using" "$FAKE/calls.log" | head -n 1 | cut -d: -f1)" ]]' \
  "the key is read before pull, so a failure leaves the live release untouched"

setup github_key_unreadable
gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN"
touch "$FAKE/aws_fail"
run deploy
common refused
check 'has "KAWALYS_GATE name=preflight result=fail"' "preflight gate fails"
check 'has "KAWALYS_FAIL reason=github_key_unavailable"' "FAIL reason=github_key_unavailable"
check '! called "pull"' "refused before pull"
check 'release_env_unchanged' "release.env untouched"
check '[[ "$(cat "$FAKE/head")" = "$OLD_SHA" ]]' "previous checkout restored"

setup github_secret_not_a_key
gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN"
touch "$FAKE/aws_not_key"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=github_key_unavailable"' "a value that is not a PEM key refuses"
check '! called "pull"' "refused before pull"

setup github_two_sources_deploy
GH_TWO="$GH_SOURCE,retail-tower=github:kemetra-labs/retail-tower-erp#1430288487"
gh_settings 5978049 187128514 "$GH_TWO" "$GH_ARN"
run deploy
common deployed
check 'called "^GHENV docker keymatch=yes app=5978049 inst=187128514 src=$GH_TWO refresh= deploy=unset :: "' \
  "two pinned sources (BACK-204) reach up unchanged"

setup github_three_sources_refused
gh_settings 5978049 187128514 "$GH_TWO,third=github:kemetra-labs/third#7" "$GH_ARN"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=github_settings_invalid"' "more than two sources refuses"
check '! called "^aws "' "no aws call for invalid settings"

setup github_second_source_unpinned_refused
gh_settings 5978049 187128514 "$GH_SOURCE,retail-tower=github:kemetra-labs/retail-tower-erp" "$GH_ARN"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=github_settings_invalid"' "a second source without a pinned id refuses"

setup github_trailing_comma_refused
gh_settings 5978049 187128514 "$GH_SOURCE," "$GH_ARN"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=github_settings_invalid"' "an empty second entry refuses"

setup github_unpinned_source_refused
gh_settings 5978049 187128514 "backstage-os=github:kemetra-labs/backstage-os" "$GH_ARN"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=github_settings_invalid"' "a source without a pinned repository id refuses"

setup github_bad_arn_refused
gh_settings 5978049 187128514 "$GH_SOURCE" 'arn:aws:secretsmanager:eu-central-1:431988153035:secret:x;touch /tmp/pwn'
run deploy
common refused
check 'has "KAWALYS_FAIL reason=github_settings_invalid"' "an ARN with shell characters refuses"
check '! called "^aws "' "no aws call"

# The 512-character name bound is a length check (musl regex refuses bounds over 255): 512 reads the key, 513 refuses.
NAME512="$(printf 'k%.0s' {1..512})"
setup github_arn_name_512_accepted
gh_settings 5978049 187128514 "$GH_SOURCE" "arn:aws:secretsmanager:eu-central-1:431988153035:secret:$NAME512"
run deploy
check '! has "KAWALYS_FAIL reason=github_settings_invalid"' "a 512-character secret name is accepted"
check 'called "^aws secretsmanager get-secret-value "' "the key is read"

setup github_arn_name_513_refused
gh_settings 5978049 187128514 "$GH_SOURCE" "arn:aws:secretsmanager:eu-central-1:431988153035:secret:${NAME512}k"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=github_settings_invalid"' "a 513-character secret name refuses"
check '! called "^aws "' "no aws call"

setup github_conflict_with_env_pilot
gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN"
printf 'KAWALYS_GITHUB_REFRESH_MINUTES=15\n' >> "$ROOT/.env.pilot"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=github_settings_conflict"' "a GitHub variable already set in .env.pilot refuses"
check '! called "^aws "' "no aws call on a conflict"

setup github_deployments_on_deploy
GH_ENVS='aws-lab,release-backend-core,release-pos'
gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN" "$GH_ENVS"
run deploy
common deployed
check 'called "^GHENV docker keymatch=yes app=5978049 inst=187128514 src=$GH_SOURCE refresh= deploy=$GH_ENVS :: "' \
  "the deployment environments (BACK-204) reach up with the other settings"

setup github_deployments_empty_stays_unset
gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN" ""
run deploy
common deployed
check 'called "^GHENV docker keymatch=yes app=5978049 inst=187128514 src=$GH_SOURCE refresh= deploy=unset :: "' \
  "an empty value is not exported: deployments stay off"

i=0
for bad in 'ci-gate' 'aws-lab,production' 'aws-lab,' 'release-' 'release-pos;touch /tmp/pwn' 'aws-lab,release-a,release-b,release-c,release-d,release-e,release-f,release-g,release-h'; do
  i=$((i + 1))
  setup "github_deployments_invalid_refused_$i"
  gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN" "$bad"
  run deploy
  common refused
  check 'has "KAWALYS_FAIL reason=github_settings_invalid"' "deployment environments '$bad' refuse"
  check '! called "^aws "' "no aws call for invalid deployment environments"
done

setup github_deployments_conflict_with_env_pilot
gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN" "aws-lab"
printf 'KAWALYS_GITHUB_DEPLOYMENT_ENVIRONMENTS=aws-lab\n' >> "$ROOT/.env.pilot"
run deploy
common refused
check 'has "KAWALYS_FAIL reason=github_settings_conflict"' "the deployment environments set in .env.pilot refuse"

# BACK-227: the refresh interval comes from the release's github-source.env, never from .env.pilot.
setup github_refresh_on_deploy
gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN" "" 15
run deploy
common deployed
check 'called "^GHENV docker keymatch=yes app=5978049 inst=187128514 src=$GH_SOURCE refresh=15 deploy=unset :: "' \
  "the refresh interval (BACK-227) reaches up with the other settings"

setup github_refresh_upper_bound_accepted
gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN" "" 10080
run deploy
common deployed
check 'called "^GHENV docker keymatch=yes app=5978049 inst=187128514 src=$GH_SOURCE refresh=10080 deploy=unset :: "' \
  "one week, the BFF's upper bound, is accepted"

setup github_refresh_empty_stays_unset
gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN" "" ""
run deploy
common deployed
check 'called "^GHENV docker keymatch=yes app=5978049 inst=187128514 src=$GH_SOURCE refresh= deploy=unset :: "' \
  "an empty interval is not exported: no scheduler"

i=0
for bad in '14' '10081' '015' '15m' '-1' '0' '1e2' '15 ' '99999999999999999999' '15;touch /tmp/pwn'; do
  i=$((i + 1))
  setup "github_refresh_invalid_refused_$i"
  gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN" "" "$bad"
  run deploy
  common refused
  check 'has "KAWALYS_FAIL reason=github_settings_invalid"' "refresh interval '$bad' refuses"
  check '! called "^aws "' "no aws call for an invalid refresh interval"
  check '! called "pull"' "refused before pull"
done

setup plan_refuses_an_invalid_refresh_interval
gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN" "" 5
run plan
check 'has "KAWALYS_FAIL reason=github_settings_invalid"' "plan reports the invalid interval like deploy"

setup github_rollback_starts_previous_release_without_github
gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN"
echo old_only > "$FAKE/ready_mode"
run deploy
common rolled_back
check '[[ "$(grep -c "^up using" "$FAKE/calls.log")" = "2" ]]' "up, then the rollback up"
check '[[ "$(grep -c "^GHENV " "$FAKE/calls.log")" = "1" ]]' "the rollback up runs without the GitHub key"
check 'release_env_is "$OLD_BFF" "$OLD_WEB"' "previous digests restored"

# ------------------------------------------------------------------ BACK-203 prerequisite parity (plan == deploy)
# Every prerequisite the deploy refuses on before `up` is also reported by plan: each fixture runs in both modes, and
# both must name the same reason. Plan must also report it on its KAWALYS_CHECK line and end refused at gate prereqs.
parity_fixture() { # <name>: break exactly one prerequisite in the current case tree
  case "$1" in
    compose_missing) touch "$FAKE/no_compose" ;;
    host_contract_files_missing) mv "$ROOT/.env.pilot" "$T/env.pilot.saved" ;;
    site_address_invalid) sed -i 's/^KAWALYS_SITE_ADDRESS=.*/KAWALYS_SITE_ADDRESS=not_a_host/' "$ROOT/.env.pilot" ;;
    current_digests_invalid) printf 'KAWALYS_BFF_IMAGE=ghcr.io/kemetra-labs/kawalys-bff:latest\n' > "$ROOT/release.env" ;;
    revert_unit_query_failed) touch "$FAKE/systemctl_fail" ;;
    earlier_auto_revert_armed) touch "$FAKE/earlier_revert" ;;
    repo_unreadable) touch "$FAKE/head_unreadable" ;;
    repo_dirty) touch "$FAKE/dirty" ;;
    fetch_failed) touch "$FAKE/fetch_fail" ;;
    release_not_on_main) touch "$FAKE/not_on_main" ;;
    preflight_failed) sed -i '/^KAWALYS_ALLOWED_HOSTS=/d' "$ROOT/.env.pilot" ;;
    github_settings_conflict) gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN"; printf 'KAWALYS_GITHUB_APP_ID=1\n' >> "$ROOT/.env.pilot" ;;
    github_settings_invalid) gh_settings 5978049 187128514 "backstage-os=github:kemetra-labs/backstage-os" "$GH_ARN" ;;
    aws_missing) gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN"; rm -f "$FAKE/bin/aws"; touch "$FAKE/no_aws" ;;
    aws_identity_invalid) gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN"; echo "arn:aws:iam::431988153035:user/Test-1" > "$FAKE/identity" ;;
    aws_no_credentials) gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN"; touch "$FAKE/identity_fail" ;;
    github_key_unavailable) gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN"; touch "$FAKE/aws_fail" ;;
    admin_credentials_present) printf 'KAWALYS_ADMIN_DATABASE_URL=postgresql://neondb_owner:%s@ep-x.example.test/k\n' "$PILOT_SECRET" >> "$ROOT/.env.pilot" ;;
    migrator_env_missing) rm -f "$ROOT/.env.migrator" ;;
    migrator_env_invalid) printf 'KAWALYS_MIGRATOR_DATABASE_URL=x\nKAWALYS_MIGRATOR_DATABASE_URL=y\n' > "$ROOT/.env.migrator" ;;
  esac
}
# fixture | reason | plan check name
PARITY=(
  "compose_missing host_tool_missing tools"
  "host_contract_files_missing host_contract_files_missing host"
  "site_address_invalid site_address_invalid host"
  "current_digests_invalid current_digests_invalid host"
  "revert_unit_query_failed revert_unit_query_failed revert_unit"
  "earlier_auto_revert_armed earlier_auto_revert_armed revert_unit"
  "repo_unreadable repo_unreadable repo"
  "repo_dirty repo_dirty repo"
  "fetch_failed fetch_failed release"
  "release_not_on_main release_not_on_main release"
  "preflight_failed preflight_failed preflight"
  "github_settings_conflict github_settings_conflict github"
  "github_settings_invalid github_settings_invalid github"
  "aws_missing host_tool_missing github"
  "aws_identity_invalid aws_identity_invalid github"
  "aws_no_credentials aws_identity_invalid github"
  "github_key_unavailable github_key_unavailable github"
  "admin_credentials_present admin_credentials_present migrator"
  "migrator_env_missing migrator_env_missing migrator"
  "migrator_env_invalid migrator_env_invalid migrator"
)
for entry in "${PARITY[@]}"; do
  read -r fx reason cname <<<"$entry"
  for mode in deploy plan; do
    setup "parity_${mode}_$fx"
    parity_fixture "$fx"
    run "$mode"
    # common checks .env.pilot is unchanged: put back the one this fixture moved away.
    [[ ! -f "$T/env.pilot.saved" ]] || mv "$T/env.pilot.saved" "$ROOT/.env.pilot"
    common refused
    check 'has "KAWALYS_FAIL reason=$reason"' "$mode refuses with $reason"
    check '! called "^docker .* (pull|up)"' "$mode pulled or started nothing"
    check '[[ "$(cat "$FAKE/head")" = "$OLD_SHA" ]]' "$mode left the checkout at the previous commit"
    if [[ "$mode" = "plan" ]]; then
      check 'has "KAWALYS_CHECK name=$cname result=fail"' "plan reports check $cname as failed"
      check 'has "KAWALYS_GATE name=prereqs result=fail"' "plan fails gate prereqs"
      check '! has_re "^KAWALYS_PLAN "' "no PLAN line after a failed prerequisite"
      check '! called " ops "' "no status after a failed prerequisite"
    fi
  done
done

setup plan_reports_every_failure_at_once
# The BACK-52 attempts of 2026-12-02 each found one missing prerequisite per deploy. One plan now reports all the
# independent failures together.
touch "$FAKE/earlier_revert"
gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN"
printf 'KAWALYS_GITHUB_REFRESH_MINUTES=15\n' >> "$ROOT/.env.pilot"
rm -f "$ROOT/.env.migrator"
run plan
common refused
check 'has "KAWALYS_FAIL reason=earlier_auto_revert_armed"' "reports the armed revert"
check 'has "KAWALYS_FAIL reason=github_settings_conflict"' "reports the GitHub conflict"
check 'has "KAWALYS_FAIL reason=migrator_env_missing"' "reports the missing migrator env"
check '[[ "$(printf "%s\n" "$OUT" | grep -c "^KAWALYS_FAIL ")" = "3" ]]' "exactly the three failures"
check 'has "KAWALYS_CHECK name=tools result=pass"' "unaffected checks still pass"
check '! called "^aws "' "no aws call after the conflict"

setup plan_skips_checks_behind_a_failed_one
touch "$FAKE/not_on_main"
gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN"
run plan
common refused
check 'has "KAWALYS_CHECK name=release result=fail"' "release fails"
check 'has "KAWALYS_CHECK name=preflight result=skip"' "preflight is skipped: the release is not proven on main"
check 'has "KAWALYS_CHECK name=github result=skip"' "github is skipped: its settings come from the release"
check '! called "^git .* show "' "nothing is read from an unproven SHA"
check '! called "^aws "' "no aws call"

setup plan_reads_github_settings_from_the_release_and_drops_the_key
gh_settings 5978049 187128514 "$GH_SOURCE" "$GH_ARN"
run plan
common planned
check 'called "^git .* show $SHA:deploy/pilot/github-source.env$"' "settings read from the release SHA"
check 'called "^git .* show $SHA:deploy/pilot/preflight-deploy.sh$"' "preflight script read from the release SHA"
check 'called "^aws secretsmanager get-secret-value "' "plan proves the node can read the key"
check '! called "^GHENV "' "no process receives the key in plan"
check 'has "KAWALYS_CHECK name=github result=pass"' "github check passes"

setup plan_github_off_when_the_release_has_no_settings
run plan
common planned
check 'has "KAWALYS_CHECK name=github result=pass"' "GitHub off is a pass"
check '! called "^aws "' "no aws call"

setup plan_reports_snap_agent_version
printf '#!/usr/bin/env bash\nprintf "Name              Version     Rev\\namazon-ssm-agent  3.3.4793.0  11320\\n"\n' > "$FAKE/bin/snap"
chmod +x "$FAKE/bin/snap"
run plan
common planned
check 'has_re "^KAWALYS_PLAN .* agent=3\.3\.4793\.0 status_image=current$"' "the snap agent version is reported"

# ------------------------------------------------------------------ SSM documents
CASE=ssm_document_timeouts
# Plan: one readiness probe, maybe a pull, status: 900 s. Deploy: 1500 s (the budget in kawalys-deploy.sh).
if grep -q 'timeoutSeconds: "900"' "$HERE/../ssm/KawalysDeployPlan.yaml" && grep -q 'timeoutSeconds: "1500"' "$HERE/../ssm/KawalysDeploy.yaml"; then ok; else fail "document timeouts are not plan 900 s and deploy 1500 s"; fi

CASE=ssm_documents_match_the_script
if bash "$HERE/../ssm/build-documents.sh" --check >"$WORK/build.out" 2>&1; then ok; else fail "SSM documents drifted from kawalys-deploy.sh: $(cat "$WORK/build.out")"; fi

echo "test-kawalys-deploy: $PASSED passed, $FAILED failed"
[[ "$FAILED" = "0" ]]

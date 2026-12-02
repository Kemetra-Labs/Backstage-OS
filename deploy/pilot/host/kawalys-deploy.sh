#!/usr/bin/env bash
# Kawalys one-click deploy, host side (BACK-174 S2). Usage: kawalys-deploy.sh plan|deploy
#
# Runs as root on the single pilot host, started ONLY by the owner-uploaded SSM documents KawalysDeployPlan (plan)
# and KawalysDeploy (deploy), which embed this file verbatim (deploy/pilot/ssm/build-documents.sh). Editing this
# file changes nothing on the host until the owner uploads regenerated documents.
#
# Provenance (ADAPT): Kemetra-Labs/Retail-Tower-Erp at 4573548051746f755aeb9f9481696853f40a84c5,
#   services/backend-core/deploy/lab/ssm/RT-BackendLabDeploy.yaml (ENV_VAR parameters re-validated in the script,
#   the `exec 3>&1 >>"$LOG"` stdout discipline, flock, gates, the systemd-run auto-revert with its atomic mkdir
#   outcome claim) and .github/release/ssm-run.sh (strict stdout lines for the caller). Dropped: release bundles,
#   backups, grants, catch-ups, Datadog, legacy slugs. Kept: the MAX_SECONDS_BEFORE_START budget, sized so the
#   15-minute revert fires and finishes inside the document's 1500 s execution timeout.
#
# Spec: the BACK-174 S1-S3 deploy contract. Parameters arrive only as SSM_* environment variables. Stdout carries
# only KAWALYS_* contract lines (KAWALYS_DONE always last; exit 0 only for planned|deployed). Everything else goes
# to the root-only log under /var/log/kawalys-deploy. Env files are parsed with grep, never sourced, and no value
# from them is printed or put in argv. The migrator URL reaches only the ops container, through the environment.
# The KAWALYS_DEPLOY_* overrides below exist for test-kawalys-deploy.sh; the SSM documents run this with `env -i`.
set -euo pipefail
export LC_ALL=C
umask 077

MODE="${1:-}"
ROOT="${KAWALYS_DEPLOY_ROOT:-/opt/kawalys}"
STATE_DIR="${KAWALYS_DEPLOY_STATE_DIR:-/var/lib/kawalys-deploy}"
LOG_DIR="${KAWALYS_DEPLOY_LOG_DIR:-/var/log/kawalys-deploy}"
TMP_DIR="${KAWALYS_DEPLOY_RUN_DIR:-/run}"
# Readiness: up to 40 probes of at most 5 s, 3 s apart, so at most 40 x 8 = 320 s (about 120 s of waiting plus the
# probes). Budget: the revert is armed at most 480 s after the start (MAX_SECONDS_BEFORE_START below); `up` plus readiness
# (about 350 s) ends by about 830 s, before the 900 s revert fires; a rollback (claim, up, readiness again, about 350 s)
# ends by about 1180 s, inside the 1500 s document timeout.
READY_ATTEMPTS="${KAWALYS_DEPLOY_READY_ATTEMPTS:-40}"
READY_INTERVAL="${KAWALYS_DEPLOY_READY_INTERVAL:-3}"
REPO="$ROOT/repo"
ENV_PILOT="$ROOT/.env.pilot"
ENV_MIGRATOR="$ROOT/.env.migrator"
RELEASE_ENV="$ROOT/release.env"
PROJECT=kawalys-pilot
COMPOSE_FILES=(-f deploy/pilot/compose.managed.yml -f deploy/pilot/compose.deploy.yml -f deploy/pilot/compose.origin-cert.yml)
REVERT_AFTER=15min
REVERT_SECONDS=900
EXEC_TIMEOUT_SECONDS=1500
REVERT_RUN_MARGIN_SECONDS=120
MAX_SECONDS_BEFORE_START="${KAWALYS_DEPLOY_MAX_SECONDS_BEFORE_START:-$((EXEC_TIMEOUT_SECONDS - REVERT_SECONDS - REVERT_RUN_MARGIN_SECONDS))}"
# Budget with a migration (no auto-revert once one ran): params, checkout, preflight and pull (typically under 120 s),
# status and the restore point (seconds), migrate (each statement at most 300 s: the runner's statement_timeout, each
# lock wait at most 5 s), up (seconds), readiness (at most 320 s, typically under 120 s). A one-statement migration
# fits 1500 s: 120 + 300 + 30 + 320 = 770 s. A file with several long statements, or several files, can exceed it;
# then SSM stops the script, on_exit sees the migration ran and the run ends owner_decision (never reversed).
ADMIN_VARS=(KAWALYS_ADMIN_DATABASE_URL KAWALYS_ROLE_PASSWORD_MIGRATOR KAWALYS_ROLE_PASSWORD_APP KAWALYS_ROLE_PASSWORD_AUTH)
# BACK-52 GitHub read-only source: public settings in the checked-out commit, the App key in AWS Secrets Manager.
GITHUB_SETTINGS_REL=deploy/pilot/github-source.env
GITHUB_VARS=(KAWALYS_APPROVED_SOURCES KAWALYS_GITHUB_APP_ID KAWALYS_GITHUB_INSTALLATION_ID KAWALYS_GITHUB_APP_PRIVATE_KEY KAWALYS_GITHUB_REFRESH_MINUTES
  KAWALYS_GITHUB_DEPLOYMENT_ENVIRONMENTS)

SHA_RE='^[0-9a-f]{40}$'
BFF_RE='^ghcr\.io/kemetra-labs/kawalys-bff@sha256:[0-9a-f]{64}$'
WEB_RE='^ghcr\.io/kemetra-labs/kawalys-web@sha256:[0-9a-f]{64}$'
# MigrationPlan (S6 policy v2): additive and risky run the same way here (restore point, migrate, never reversed); the
# class is decided and shown before the approval in CI. destructive never reaches the host.
PLAN_RE='^(none|(additive|risky):([0-9a-f]{64}))$'
REF_RE='^[a-z0-9./_-]+@sha256:[0-9a-f]{64}$'
SITE_RE='^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
MIG_RE='^[0-9]{4}_[a-z0-9_]+\.sql$'
LSN_RE='^[0-9A-F]{1,8}/[0-9A-F]{1,8}$'
TIME_RE='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?Z$'
NUM_RE='^[0-9]+$'
GH_ID_RE='^[1-9][0-9]{0,14}$'
# One or two pinned GitHub entries, comma-separated: <project-key>=github:<owner>/<repo>#<repository id>. Two since BACK-204
# (owner decision Q1, 2026-12-01: Kawalys itself plus the Retail-Tower-Erp registry pilot); a third needs a new decision.
GH_ENTRY='[a-z0-9][a-z0-9-]{0,62}=github:[a-z0-9][a-z0-9-]{0,38}/[a-z0-9._-]{1,100}#[1-9][0-9]{0,14}'
GH_SOURCE_RE="^${GH_ENTRY}(,${GH_ENTRY})?\$"
# BACK-204: optional, comma-separated GitHub deployment environments (aws-lab or release-*, at most 8). Empty keeps
# deployments off: the BFF then mints without deployments:read. Set only once the App holds deployments:read.
GH_DEPLOY_ENV='(aws-lab|release-[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?)'
GH_DEPLOY_ENVS_RE="^${GH_DEPLOY_ENV}(,${GH_DEPLOY_ENV}){0,7}\$"
GH_ARN_RE='^arn:aws:secretsmanager:([a-z]{2}(-[a-z]+)+-[0-9]):[0-9]{12}:secret:[A-Za-z0-9/_+=.@-]{1,512}$'

# fd 3 keeps the real stdout for KAWALYS_* lines, opened first so on_exit can always print KAWALYS_DONE; other output
# goes to stderr until the root-only log is open, then to the log.
exec 3>&1 1>&2
RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)-$$"
RELEASE_OUT=unknown
[[ "${SSM_ReleaseSha:-}" =~ $SHA_RE ]] && RELEASE_OUT="$SSM_ReleaseSha"
GATE=params
DONE_SENT=no
CHECKED_OUT=no
PREV_HEAD=""
MIGRATION_RAN=no
STARTED=no
REVERT_ARMED=no
UNIT=""
RUN_DIR=""
PREFLIGHT_TMP=""
PLAN_RELENV=""
RP_TIME=""
RP_LSN=""
MIGRATOR_URL=""
GH_SETTINGS=()
GH_KEY=""

say() { printf '%s\n' "$*" >&3; }
gate() { say "KAWALYS_GATE name=$1 result=$2"; }
finish() {
  DONE_SENT=yes
  say "KAWALYS_DONE release=$RELEASE_OUT outcome=$1"
  exit "$2"
}
# Every git call trusts only this checkout, per invocation (no global config): root otherwise refuses a checkout
# owned by another user ("dubious ownership").
repo_git() { git -c safe.directory="$REPO" -C "$REPO" "$@"; }
restore_checkout() {
  if [[ "$CHECKED_OUT" = "yes" ]] && [[ -n "$PREV_HEAD" ]]; then
    CHECKED_OUT=no
    repo_git checkout --quiet --detach "$PREV_HEAD" </dev/null || echo "could not restore the previous checkout $PREV_HEAD"
  fi
}
# Before anything starts: nothing on the host changed except the checkout, which goes back.
refuse() {
  echo "refused at gate $GATE: $1"
  gate "$GATE" fail
  say "KAWALYS_FAIL reason=$1"
  restore_checkout
  finish refused 1
}
on_exit() {
  local rc=$?
  [[ -z "$PREFLIGHT_TMP" ]] || rm -f "$PREFLIGHT_TMP"
  [[ -z "$PLAN_RELENV" ]] || rm -f "$PLAN_RELENV"
  if [[ "$DONE_SENT" = "no" ]]; then
    echo "unexpected exit (status $rc) at gate $GATE"
    trap - TERM INT HUP
    if [[ "$MIGRATION_RAN" = "yes" ]] || [[ "$STARTED" = "yes" ]] || [[ "$REVERT_ARMED" = "yes" ]]; then
      # After a migration: owner decision. Otherwise claim the armed revert, stop its timer and roll back now
      # (fail_after_start ends the run with its own KAWALYS_DONE).
      fail_after_start unexpected_error
    fi
    say "KAWALYS_FAIL reason=unexpected_error"
    DONE_SENT=yes
    restore_checkout
    say "KAWALYS_DONE release=$RELEASE_OUT outcome=refused"
    rc=1
  fi
  exit "$rc"
}
trap on_exit EXIT
trap 'exit 143' TERM INT HUP

mkdir -p "$LOG_DIR"
chmod 0700 "$LOG_DIR"
LOG="$LOG_DIR/run-$RUN_ID.log"
exec >>"$LOG" 2>&1

# Last assignment wins (as in an env file); CR and one pair of surrounding quotes are stripped. Never printed.
env_value() {
  { grep -E "^$2=" "$1" 2>/dev/null || true; } | tail -n 1 | sed -e "s/^$2=//" -e 's/\r$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}
compose() {
  local relenv="$1"
  shift
  local files=(--env-file "$ENV_PILOT")
  [[ -z "$relenv" ]] || files+=(--env-file "$relenv")
  (cd "$REPO" && docker compose -p "$PROJECT" "${COMPOSE_FILES[@]}" "${files[@]}" "$@" </dev/null)
}
# The migrator URL comes from .env.migrator (exactly one line) and reaches only the ops docker call, by environment.
# compose.managed.yml passes the admin variables from .env.pilot into ops; db-admin refuses both forms at once,
# so the host fails closed first (names checked, values never printed). Runs in this shell, never in $(...).
load_migrator_url() {
  local var count
  for var in "${ADMIN_VARS[@]}"; do
    [[ -z "$(env_value "$ENV_PILOT" "$var")" ]] || refuse admin_credentials_present
  done
  [[ -f "$ENV_MIGRATOR" ]] || refuse migrator_env_missing
  count="$({ grep -cE '^KAWALYS_MIGRATOR_DATABASE_URL=' "$ENV_MIGRATOR" || true; })"
  [[ "$count" = "1" ]] || refuse migrator_env_invalid
  MIGRATOR_URL="$(env_value "$ENV_MIGRATOR" KAWALYS_MIGRATOR_DATABASE_URL)"
  [[ "$MIGRATOR_URL" =~ ^postgres(ql)?://kawalys_migrator:[^[:space:]]+\?([^[:space:]]*&)?sslmode=verify-full(&[^[:space:]]*)?$ ]] \
    || refuse migrator_env_invalid
}
ops_run() {
  local relenv="$1"
  shift
  [[ -n "$MIGRATOR_URL" ]] || return 1
  KAWALYS_MIGRATOR_DATABASE_URL="$MIGRATOR_URL" compose "$relenv" --profile ops run --rm -e KAWALYS_MIGRATOR_DATABASE_URL ops "$@"
}
# BACK-52: the optional GitHub read-only source. The public settings come from the checked-out release commit (on
# origin/main); the App private key comes from AWS Secrets Manager with the node role, read once per deploy into a
# shell variable. No settings file, or no secret ARN in it: GitHub stays off and aws is never called. Anything
# invalid, a conflicting value in .env.pilot, or an unreadable key refuses BEFORE pull, so the live release is
# untouched. The key is never printed, logged, written to a file or put in argv; only `up` sees it (start_with_github).
load_github() {
  local file="$REPO/$GITHUB_SETTINGS_REL" arn app inst src envs region var
  [[ -f "$file" ]] || return 0
  arn="$(env_value "$file" KAWALYS_GITHUB_KEY_SECRET_ARN)"
  [[ -n "$arn" ]] || return 0
  for var in "${GITHUB_VARS[@]}"; do
    [[ -z "$(env_value "$ENV_PILOT" "$var")" ]] || refuse github_settings_conflict
  done
  app="$(env_value "$file" KAWALYS_GITHUB_APP_ID)"
  inst="$(env_value "$file" KAWALYS_GITHUB_INSTALLATION_ID)"
  src="$(env_value "$file" KAWALYS_APPROVED_SOURCES)"
  envs="$(env_value "$file" KAWALYS_GITHUB_DEPLOYMENT_ENVIRONMENTS)"
  [[ "$app" =~ $GH_ID_RE ]] && [[ "$inst" =~ $GH_ID_RE ]] && [[ "$src" =~ $GH_SOURCE_RE ]] || refuse github_settings_invalid
  [[ -z "$envs" || "$envs" =~ $GH_DEPLOY_ENVS_RE ]] || refuse github_settings_invalid
  [[ "$arn" =~ $GH_ARN_RE ]] || refuse github_settings_invalid
  region="${BASH_REMATCH[1]}"
  command -v aws >/dev/null || refuse host_tool_missing
  echo "github: reading the App key from Secrets Manager ($arn)"
  GH_KEY="$(aws secretsmanager get-secret-value --region "$region" --secret-id "$arn" --query SecretString --output text \
    </dev/null 2>/dev/null)" || GH_KEY=""
  if [[ "$GH_KEY" != "-----BEGIN "*"PRIVATE KEY-----"* ]]; then
    GH_KEY=""
    refuse github_key_unavailable
  fi
  GH_SETTINGS=("KAWALYS_GITHUB_APP_ID=$app" "KAWALYS_GITHUB_INSTALLATION_ID=$inst" "KAWALYS_APPROVED_SOURCES=$src")
  [[ -z "$envs" ]] || GH_SETTINGS+=("KAWALYS_GITHUB_DEPLOYMENT_ENVIRONMENTS=$envs")
  echo "github: settings and key loaded (app $app, installation $inst, deployments ${envs:-off})"
}
# `up` for the new release, with the GitHub settings and key exported in a subshell only (shell values override the
# env files in compose interpolation). Rollbacks and the auto-revert start the previous release without them: GitHub off.
start_with_github() {
  (
    if [[ -n "$GH_KEY" ]]; then
      export "${GH_SETTINGS[@]}"
      export KAWALYS_GITHUB_APP_PRIVATE_KEY="$GH_KEY"
    fi
    compose "$RELEASE_ENV" up -d bff web
  )
}
# db-admin status: applied=<name> lines, lsn=, time=. Every value is re-validated before it can reach stdout.
read_status() {
  local relenv="$1" out line
  APPLIED=()
  load_migrator_url
  RP_TIME=""
  RP_LSN=""
  out="$(ops_run "$relenv" status)" || refuse status_failed
  printf '%s\n' "$out"
  while IFS= read -r line; do
    case "$line" in
      applied=*) [[ "${line#applied=}" =~ $MIG_RE ]] || refuse status_output_invalid; APPLIED+=("${line#applied=}") ;;
      lsn=*) [[ "${line#lsn=}" =~ $LSN_RE ]] || refuse status_output_invalid; RP_LSN="${line#lsn=}" ;;
      time=*) [[ "${line#time=}" =~ $TIME_RE ]] || refuse status_output_invalid; RP_TIME="${line#time=}" ;;
      *) ;;
    esac
  done <<<"$out"
  [[ -n "$RP_LSN" ]] && [[ -n "$RP_TIME" ]] || refuse status_output_invalid
}
# One readiness probe per attempt, as the runbook gate does: https://<site>/api/health must answer "ready":true.
# wait_ready [attempts]: the plan probes once (its 900 s document budget); deploy uses READY_ATTEMPTS.
wait_ready() {
  local i=0 start=$SECONDS body attempts="${1:-$READY_ATTEMPTS}"
  while [[ "$i" -lt "$attempts" ]]; do
    i=$((i + 1))
    body="$(curl -fsS --proto '=https' --max-time 5 "https://$SITE/api/health" </dev/null)" || body=""
    if [[ "$body" == *'"ready":true'* ]]; then
      READY_SECONDS=$((SECONDS - start))
      return 0
    fi
    [[ "$i" -ge "$attempts" ]] || sleep "$READY_INTERVAL"
  done
  return 1
}
in_list() {
  local x="$1" y
  shift
  for y in "$@"; do [[ "$x" = "$y" ]] && return 0; done
  return 1
}
# Atomic install of a digests file as release.env (0644, not secret).
install_release_env() {
  cp "$1" "$RELEASE_ENV.tmp.$$" && chmod 0644 "$RELEASE_ENV.tmp.$$" && mv -f "$RELEASE_ENV.tmp.$$" "$RELEASE_ENV"
}
# The outcome claim shared with revert.sh: whoever creates the directory first decides.
claim() { mkdir "$RUN_DIR/outcome" 2>/dev/null && echo "$1" > "$RUN_DIR/outcome/by"; }
stop_revert_timer() { systemctl stop "$UNIT.timer" </dev/null || echo "could not stop $UNIT.timer (the claim makes it a no-op)"; }

common_setup() {
  [[ "$READY_ATTEMPTS" =~ $NUM_RE ]] && [[ "$READY_INTERVAL" =~ $NUM_RE ]] && [[ "$MAX_SECONDS_BEFORE_START" =~ ^-?[0-9]+$ ]] \
    || refuse host_contract_invalid
  [[ -f "$ENV_PILOT" ]] && [[ -d "$REPO" ]] || refuse host_contract_files_missing
  SITE="$(env_value "$ENV_PILOT" KAWALYS_SITE_ADDRESS | tr 'A-Z' 'a-z')"
  [[ "$SITE" =~ $SITE_RE ]] || refuse site_address_invalid
  # Current digests: release.env overrides .env.pilot, as in the compose command.
  CUR_RELENV=""
  [[ -f "$RELEASE_ENV" ]] && CUR_RELENV="$RELEASE_ENV"
  CUR_BFF="$(env_value "$ENV_PILOT" KAWALYS_BFF_IMAGE)"
  CUR_WEB="$(env_value "$ENV_PILOT" KAWALYS_WEB_IMAGE)"
  if [[ -n "$CUR_RELENV" ]]; then
    local b w
    b="$(env_value "$RELEASE_ENV" KAWALYS_BFF_IMAGE)"
    w="$(env_value "$RELEASE_ENV" KAWALYS_WEB_IMAGE)"
    [[ -z "$b" ]] || CUR_BFF="$b"
    [[ -z "$w" ]] || CUR_WEB="$w"
  fi
  [[ "$CUR_BFF" =~ $REF_RE ]] && [[ "$CUR_WEB" =~ $REF_RE ]] || refuse current_digests_invalid
}

# ------------------------------------------------------------------------------------------------ plan (read-only)
# Status runs with the CURRENTLY deployed image when release.env exists: a one-click deploy ran, so that image has
# `db-admin status`, and no candidate code runs before the approval. Only at bootstrap (no release.env; the running
# image may predate #228) is the CANDIDATE bff image (BffImage) pulled and used; its digests live only in a temp file
# under /run (deleted on exit). release.env and the state dir are never written. KAWALYS_PLAN says which
# (status_image=current|candidate). Readiness is a single probe here (900 s document budget).
run_plan() {
  GATE=params
  [[ "${SSM_ReleaseSha:-}" =~ $SHA_RE ]] || refuse release_sha_invalid
  local bff="${SSM_BffImage:-}"
  [[ "$bff" =~ $BFF_RE ]] || refuse bff_image_invalid
  gate params pass
  GATE=host
  common_setup
  gate host pass
  local ready=false agent name status_image=candidate
  [[ -z "$CUR_RELENV" ]] || status_image=current
  wait_ready 1 && ready=true
  agent="$({ amazon-ssm-agent --version 2>/dev/null || true; } | grep -Eo '[0-9]+(\.[0-9]+)+' | head -n 1 || true)"
  [[ -n "$agent" ]] || agent=unknown
  # No release.env yet: no one-click deploy has run, so there is no recorded release to report.
  local plan_bff=none plan_web=none
  if [[ -n "$CUR_RELENV" ]]; then plan_bff="$CUR_BFF"; plan_web="$CUR_WEB"; fi
  say "KAWALYS_PLAN bff=$plan_bff web=$plan_web ready=$ready agent=$agent status_image=$status_image"
  local status_env="$CUR_RELENV"
  if [[ "$status_image" = "candidate" ]]; then
    GATE=pull
    PLAN_RELENV="$(mktemp "$TMP_DIR/kawalys-plan.XXXXXX")" || refuse pull_failed
    printf 'KAWALYS_BFF_IMAGE=%s\nKAWALYS_WEB_IMAGE=%s\n' "$bff" "$CUR_WEB" > "$PLAN_RELENV"
    compose "$PLAN_RELENV" pull bff || refuse pull_failed
    gate pull pass
    status_env="$PLAN_RELENV"
  fi
  GATE=status
  read_status "$status_env"
  for name in "${APPLIED[@]}"; do say "KAWALYS_APPLIED name=$name"; done
  say "KAWALYS_RESTORE_POINT time=$RP_TIME lsn=$RP_LSN"
  gate status pass
  finish planned 0
}

# ------------------------------------------------------------------------------------------------ deploy
# After `up`: a migration ran -> owner decision, no revert; otherwise roll back to the previous digests and checkout.
fail_after_start() {
  echo "failed after start at gate $GATE: $1"
  gate "$GATE" fail
  say "KAWALYS_FAIL reason=$1"
  if [[ "$MIGRATION_RAN" = "yes" ]]; then
    say "KAWALYS_OWNER_DECISION restore_time=$RP_TIME restore_lsn=$RP_LSN"
    finish owner_decision 1
  fi
  if [[ "$REVERT_ARMED" = "yes" ]]; then
    if ! claim rollback; then
      say "KAWALYS_FAIL reason=auto_revert_fired"
      finish rolled_back 1
    fi
    stop_revert_timer
  fi
  install_release_env "$RUN_DIR/previous.release.env" || { say "KAWALYS_FAIL reason=rollback_failed"; finish rolled_back 1; }
  restore_checkout
  compose "$RELEASE_ENV" up -d bff web || { say "KAWALYS_FAIL reason=rollback_failed"; finish rolled_back 1; }
  say "KAWALYS_ROLLED_BACK bff=$CUR_BFF web=$CUR_WEB"
  wait_ready || say "KAWALYS_FAIL reason=rollback_not_ready"
  finish rolled_back 1
}

arm_revert() {
  UNIT="kawalys-deploy-revert-$RUN_ID"
  {
    echo '#!/bin/bash'
    echo '# BACK-174 auto-revert (app-only, never after a migration): previous digests and checkout, then up.'
    echo 'set -euo pipefail'
    printf 'mkdir %q 2>/dev/null || exit 0\n' "$RUN_DIR/outcome"
    printf 'echo revert > %q\n' "$RUN_DIR/outcome/by"
    printf 'exec >>%q 2>&1\n' "$LOG_DIR/revert-$RUN_ID.log"
    printf 'cp %q %q && chmod 0644 %q && mv -f %q %q\n' "$RUN_DIR/previous.release.env" "$RELEASE_ENV.revert" \
      "$RELEASE_ENV.revert" "$RELEASE_ENV.revert" "$RELEASE_ENV"
    printf 'git -c safe.directory=%q -C %q checkout --quiet --detach %q </dev/null\n' "$REPO" "$REPO" "$PREV_HEAD"
    printf 'cd %q && docker compose -p %q' "$REPO" "$PROJECT"
    printf ' %q' "${COMPOSE_FILES[@]}" --env-file "$ENV_PILOT" --env-file "$RELEASE_ENV" up -d bff web
    printf ' </dev/null\n'
  } > "$RUN_DIR/revert.sh"
  chmod 0700 "$RUN_DIR/revert.sh"
  systemd-run --unit="$UNIT" --on-active="$REVERT_AFTER" --timer-property=AccuracySec=1s /bin/bash "$RUN_DIR/revert.sh" </dev/null \
    || refuse auto_revert_not_armed
  REVERT_ARMED=yes
}

run_deploy() {
  GATE=lock
  mkdir -p "$STATE_DIR"
  chmod 0700 "$STATE_DIR"
  exec 9>"$STATE_DIR/deploy.lock"
  flock -n 9 || refuse lock_busy
  gate lock pass

  GATE=params
  local sha="${SSM_ReleaseSha:-}" bff="${SSM_BffImage:-}" web="${SSM_WebImage:-}" plan="${SSM_MigrationPlan:-}"
  [[ "$sha" =~ $SHA_RE ]] || refuse release_sha_invalid
  [[ "$bff" =~ $BFF_RE ]] || refuse bff_image_invalid
  [[ "$web" =~ $WEB_RE ]] || refuse web_image_invalid
  [[ "$plan" =~ $PLAN_RE ]] || refuse migration_plan_invalid
  local plan_hash="${BASH_REMATCH[3]}"
  echo "deploy $sha bff=$bff web=$web plan=$plan"
  gate params pass

  GATE=host
  local tool
  for tool in docker git curl flock systemd-run systemctl sha256sum; do command -v "$tool" >/dev/null || refuse host_tool_missing; done
  common_setup
  local armed
  armed="$(systemctl list-units --all --plain --no-legend --state=active,activating,reloading 'kawalys-deploy-revert-*' </dev/null)" \
    || refuse revert_unit_query_failed
  [[ -z "$armed" ]] || refuse earlier_auto_revert_armed
  PREV_HEAD="$(repo_git rev-parse HEAD </dev/null)" || refuse repo_unreadable
  [[ "$PREV_HEAD" =~ $SHA_RE ]] || refuse repo_unreadable
  RUN_DIR="$STATE_DIR/runs/$RUN_ID"
  mkdir -p "$RUN_DIR"
  chmod 0700 "$STATE_DIR/runs" "$RUN_DIR"
  printf 'KAWALYS_BFF_IMAGE=%s\nKAWALYS_WEB_IMAGE=%s\n' "$CUR_BFF" "$CUR_WEB" > "$RUN_DIR/previous.release.env"
  cp "$RUN_DIR/previous.release.env" "$STATE_DIR/previous.release.env"
  echo "$PREV_HEAD" > "$RUN_DIR/previous.head"
  gate host pass

  # The checkout supplies the compose files and preflight that run as root: only a commit on origin/main.
  GATE=checkout
  [[ -z "$(repo_git status --porcelain </dev/null)" ]] || refuse repo_dirty
  repo_git fetch --quiet origin </dev/null || refuse fetch_failed
  repo_git merge-base --is-ancestor "$sha" origin/main </dev/null || refuse release_not_on_main
  CHECKED_OUT=yes
  repo_git checkout --quiet --detach "$sha" </dev/null || refuse checkout_failed
  [[ "$(repo_git rev-parse HEAD </dev/null)" = "$sha" ]] || refuse head_mismatch
  gate checkout pass

  # The candidate stays in the state dir until `up`: a refused run never changes the live release.env.
  GATE=preflight
  local candidate="$RUN_DIR/candidate.release.env"
  printf 'KAWALYS_BFF_IMAGE=%s\nKAWALYS_WEB_IMAGE=%s\n' "$bff" "$web" > "$candidate"
  chmod 0644 "$candidate"
  PREFLIGHT_TMP="$(mktemp "$TMP_DIR/kawalys-preflight.XXXXXX")" || refuse preflight_failed
  { cat "$ENV_PILOT"; printf '\n'; cat "$candidate"; } > "$PREFLIGHT_TMP"
  bash "$REPO/deploy/pilot/preflight-deploy.sh" "$PREFLIGHT_TMP" </dev/null || { rm -f "$PREFLIGHT_TMP"; refuse preflight_failed; }
  rm -f "$PREFLIGHT_TMP"
  PREFLIGHT_TMP=""
  load_github
  gate preflight pass

  GATE=pull
  compose "$candidate" pull bff web || refuse pull_failed
  gate pull pass

  # Always checked, plan or none: the approval can come hours after the plan. Status runs the candidate image (its
  # db-admin is the one that would migrate). Pending = repo migrations at the SHA minus applied, in LC_ALL=C order.
  GATE=migration_plan
  local f n files=() pending=() actual
  for f in "$REPO"/server/migrations/*.sql; do
    [[ -e "$f" ]] || continue
    n="${f##*/}"
    [[ "$n" =~ $MIG_RE ]] || refuse migration_file_name_invalid
    files+=("$n")
  done
  read_status "$candidate"
  for n in "${APPLIED[@]}"; do
    in_list "$n" "${files[@]}" || refuse database_ahead_of_release
  done
  for n in "${files[@]}"; do
    in_list "$n" "${APPLIED[@]}" || pending+=("$n")
  done
  if [[ "$plan" = "none" ]]; then
    [[ "${#pending[@]}" = "0" ]] || refuse migration_plan_mismatch
  else
    if [[ "${#pending[@]}" = "0" ]]; then
      actual="$(printf '' | sha256sum | cut -d' ' -f1)"
    else
      actual="$(printf '%s\n' "${pending[@]}" | sort | sha256sum | cut -d' ' -f1)"
    fi
    [[ "$actual" = "$plan_hash" ]] || refuse migration_plan_mismatch
  fi
  gate migration_plan pass

  if [[ "${#pending[@]}" != "0" ]]; then
    say "KAWALYS_RESTORE_POINT time=$RP_TIME lsn=$RP_LSN"
    GATE=migrate
    MIGRATION_RAN=yes
    if ! ops_run "$candidate" migrate --apply; then
      gate migrate fail
      say "KAWALYS_FAIL reason=migrate_failed"
      say "KAWALYS_OWNER_DECISION restore_time=$RP_TIME restore_lsn=$RP_LSN"
      finish owner_decision 1
    fi
    say "KAWALYS_MIGRATED count=${#pending[@]}"
    gate migrate pass
  fi

  # Time budget (RT's MAX_SECONDS_BEFORE_START): the 15-minute revert must fire, and finish, inside the document's
  # 1500 s execution timeout, so it is armed no later than EXEC_TIMEOUT - REVERT - margin seconds after the start.
  GATE=start
  if [[ "$MIGRATION_RAN" = "no" ]]; then
    [[ "$SECONDS" -le "$MAX_SECONDS_BEFORE_START" ]] || refuse too_little_time_left
    arm_revert
  fi
  # From here the start is under way: any failure goes through fail_after_start (owner decision or rollback).
  STARTED=yes
  install_release_env "$candidate" || fail_after_start release_env_write_failed
  start_with_github || { GH_KEY=""; fail_after_start up_failed; }
  GH_KEY=""
  gate start pass

  GATE=ready
  wait_ready || fail_after_start not_ready
  say "KAWALYS_READY seconds=$READY_SECONDS"
  if [[ "$REVERT_ARMED" = "yes" ]]; then
    if ! claim cancel; then
      gate ready fail
      say "KAWALYS_FAIL reason=auto_revert_fired"
      finish rolled_back 1
    fi
    stop_revert_timer
  fi
  gate ready pass
  finish deployed 0
}

case "$MODE" in
  plan) run_plan ;;
  deploy) run_deploy ;;
  *) refuse mode_invalid ;;
esac

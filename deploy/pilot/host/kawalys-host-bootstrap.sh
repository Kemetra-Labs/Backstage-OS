#!/usr/bin/env bash
# Kawalys pilot host bootstrap (BACK-203 A3). Usage: kawalys-host-bootstrap.sh [check|apply]
#
# check (default) is read-only: it reports every host prerequisite the deploy needs that is a property of the host
# rather than of a release (tools, state and log directories, env file ownership and mode, env file conflicts,
# checkout ownership and cleanliness, an armed auto-revert). apply makes only the safe, repeatable fixes below, each
# skipped when already correct, so a second apply on a correct host changes nothing:
#   - create /var/lib/kawalys-deploy and /var/log/kawalys-deploy, root-owned, mode 0700;
#   - chown root:root and chmod 0600 the two env files (their content is never changed);
#   - chown -R root:root the checkout /opt/kawalys/repo.
# Everything else is reported for the owner to fix: it never creates or edits an env file, never removes a line
# (.env.pilot holds credentials), never installs software (the AWS CLI stays a separate procedure), never touches
# git state, Docker or systemd units. No value from an env file is printed: conflicts are reported by variable name.
#
# Run by the owner as root through SSM Run Command (AWS-RunShellScript), from a reviewed commit; see
# deploy/pilot/ssm/README.md "Host bootstrap". It is not part of the deploy documents.
#
# Provenance: REFERENCE. Retail Tower has no host bootstrap script (a documented prerequisite list plus a G-Host gate);
# the checks mirror kawalys-deploy.sh (check_tools, common_setup, check_repo, load_migrator_url, load_github).
#
# Output: one `KAWALYS_BOOTSTRAP item=<name> result=ok|fixed|fail [detail]` line per item, then
# `KAWALYS_BOOTSTRAP_DONE mode=<mode> result=ok|fail fixed=<n> failed=<n>`. Exit 0 only when nothing failed.
# The KAWALYS_BOOTSTRAP_* / KAWALYS_DEPLOY_* overrides exist for test-kawalys-host-bootstrap.sh only.
set -euo pipefail
export LC_ALL=C
umask 077

MODE="${1:-check}"
ROOT="${KAWALYS_DEPLOY_ROOT:-/opt/kawalys}"
STATE_DIR="${KAWALYS_DEPLOY_STATE_DIR:-/var/lib/kawalys-deploy}"
LOG_DIR="${KAWALYS_DEPLOY_LOG_DIR:-/var/log/kawalys-deploy}"
OWNER_UID="${KAWALYS_BOOTSTRAP_OWNER_UID:-0}"
OWNER_GID="${KAWALYS_BOOTSTRAP_OWNER_GID:-0}"
REPO="$ROOT/repo"
ENV_PILOT="$ROOT/.env.pilot"
ENV_MIGRATOR="$ROOT/.env.migrator"
# Keep in step with kawalys-deploy.sh.
ADMIN_VARS=(KAWALYS_ADMIN_DATABASE_URL KAWALYS_ROLE_PASSWORD_MIGRATOR KAWALYS_ROLE_PASSWORD_APP KAWALYS_ROLE_PASSWORD_AUTH)
GITHUB_VARS=(KAWALYS_APPROVED_SOURCES KAWALYS_GITHUB_APP_ID KAWALYS_GITHUB_INSTALLATION_ID KAWALYS_GITHUB_APP_PRIVATE_KEY
  KAWALYS_GITHUB_REFRESH_MINUTES KAWALYS_GITHUB_DEPLOYMENT_ENVIRONMENTS)

FIXED=0
FAILED=0
report() { # <item> <ok|fixed|fail> [detail]
  local item="$1" result="$2"
  shift 2
  case "$result" in fixed) FIXED=$((FIXED + 1)) ;; fail) FAILED=$((FAILED + 1)) ;; esac
  echo "KAWALYS_BOOTSTRAP item=$item result=$result${*:+ $*}"
}
# Non-empty last assignment (as kawalys-deploy.sh reads it). The value stays in this function.
env_set() {
  local v
  v="$({ grep -E "^$2=" "$1" 2>/dev/null || true; } | tail -n 1 | sed -e "s/^$2=//" -e 's/\r$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/")"
  [[ -n "$v" ]]
}
owner_mode() { stat -c '%u:%g %a' "$1" 2>/dev/null; }

case "$MODE" in check | apply) ;; *)
  echo "usage: kawalys-host-bootstrap.sh [check|apply]" >&2
  exit 2
  ;;
esac
[[ "$(id -u)" = "$OWNER_UID" ]] || { echo "KAWALYS_BOOTSTRAP_DONE mode=$MODE result=fail fixed=0 failed=1 reason=not_root"; exit 1; }

# ---------------------------------------------------------------------------------------------------- tools (report)
missing=()
for tool in docker git curl flock systemd-run systemctl sha256sum; do
  command -v "$tool" >/dev/null || missing+=("$tool")
done
if command -v docker >/dev/null && ! docker compose version </dev/null >/dev/null 2>&1; then missing+=(docker-compose-v2); fi
if [[ ${#missing[@]} -eq 0 ]]; then report tools ok; else report tools fail "missing=$(IFS=,; echo "${missing[*]}")"; fi
# The AWS CLI is needed only when the release turns GitHub on; it is installed by its own procedure, never here.
if command -v aws >/dev/null; then report aws_cli ok "path=$(command -v aws)"; else report aws_cli fail "missing (BACK-52 E2 procedure)"; fi

# ----------------------------------------------------------------------------------------- state and log directories
for pair in "state_dir:$STATE_DIR" "log_dir:$LOG_DIR"; do
  item="${pair%%:*}"
  dir="${pair#*:}"
  if [[ -L "$dir" ]] || { [[ -e "$dir" ]] && [[ ! -d "$dir" ]]; }; then
    report "$item" fail "not a plain directory: $dir"
  elif [[ "$(owner_mode "$dir")" = "$OWNER_UID:$OWNER_GID 700" ]]; then
    report "$item" ok
  elif [[ "$MODE" = apply ]]; then
    install -d -m 0700 -o "$OWNER_UID" -g "$OWNER_GID" "$dir" && chown "$OWNER_UID:$OWNER_GID" "$dir" && chmod 0700 "$dir" \
      && report "$item" fixed "$dir root 0700" || report "$item" fail "could not set $dir root 0700"
  else
    report "$item" fail "$dir must exist, root-owned, mode 0700 (apply fixes this)"
  fi
done

# ----------------------------------------------------------------------- env files: ownership and mode, never content
for pair in "env_pilot:$ENV_PILOT" "env_migrator:$ENV_MIGRATOR"; do
  item="${pair%%:*}"
  file="${pair#*:}"
  if [[ -L "$file" ]] || { [[ -e "$file" ]] && [[ ! -f "$file" ]]; }; then
    report "$item" fail "not a regular file: $file"
  elif [[ ! -e "$file" ]]; then
    report "$item" fail "missing: $file (owner creates it; see deploy/pilot/ssm/README.md)"
  elif [[ "$(owner_mode "$file")" = "$OWNER_UID:$OWNER_GID 600" ]]; then
    report "$item" ok
  elif [[ "$MODE" = apply ]]; then
    chown "$OWNER_UID:$OWNER_GID" "$file" && chmod 0600 "$file" && report "$item" fixed "$file root 0600" \
      || report "$item" fail "could not set $file root 0600"
  else
    report "$item" fail "$file must be root-owned, mode 0600 (apply fixes this)"
  fi
done

# -------------------------------------------------------------------------- env file content: reported by name only
if [[ -f "$ENV_PILOT" ]] && [[ ! -L "$ENV_PILOT" ]]; then
  found=()
  for var in "${ADMIN_VARS[@]}"; do env_set "$ENV_PILOT" "$var" && found+=("$var"); done
  if [[ ${#found[@]} -eq 0 ]]; then report env_pilot_admin ok; else
    report env_pilot_admin fail "remove from .env.pilot (owner): $(IFS=,; echo "${found[*]}")"
  fi
  found=()
  for var in "${GITHUB_VARS[@]}"; do env_set "$ENV_PILOT" "$var" && found+=("$var"); done
  if [[ ${#found[@]} -eq 0 ]]; then report env_pilot_github ok; else
    report env_pilot_github fail "remove from .env.pilot (owner; the release's github-source.env owns them): $(IFS=,; echo "${found[*]}")"
  fi
fi
if [[ -f "$ENV_MIGRATOR" ]] && [[ ! -L "$ENV_MIGRATOR" ]]; then
  count="$({ grep -cE '^KAWALYS_MIGRATOR_DATABASE_URL=' "$ENV_MIGRATOR" || true; })"
  if [[ "$count" = "1" ]]; then report env_migrator_lines ok; else
    report env_migrator_lines fail "needs exactly one KAWALYS_MIGRATOR_DATABASE_URL line, found $count"
  fi
fi

# ------------------------------------------------------------------------------------------------------ the checkout
if [[ -L "$REPO" ]] || [[ ! -d "$REPO/.git" ]]; then
  report repo_owner fail "no git checkout at $REPO"
else
  if [[ -z "$(find "$REPO" \( ! -user "$OWNER_UID" -o ! -group "$OWNER_GID" \) -print -quit 2>/dev/null)" ]]; then
    report repo_owner ok
  elif [[ "$MODE" = apply ]]; then
    chown -R -P "$OWNER_UID:$OWNER_GID" "$REPO" && report repo_owner fixed "$REPO root:root" \
      || report repo_owner fail "could not chown $REPO"
  else
    report repo_owner fail "$REPO has files not owned by root (apply fixes this)"
  fi
  # --no-optional-locks: status never rewrites the index, so check stays read-only.
  if ! dirty="$(git -c safe.directory="$REPO" -C "$REPO" --no-optional-locks status --porcelain </dev/null 2>/dev/null)"; then
    report repo_clean fail "git status failed"
  elif [[ -z "$dirty" ]]; then
    report repo_clean ok
  else
    report repo_clean fail "local changes in $REPO (owner reviews them; apply never discards them)"
  fi
fi

# ------------------------------------------------------------------------------------------- armed auto-revert units
if command -v systemctl >/dev/null; then
  if ! armed="$(systemctl list-units --all --plain --no-legend --state=active,activating,reloading 'kawalys-deploy-revert-*' </dev/null 2>/dev/null)"; then
    report revert_unit fail "systemctl query failed"
  elif [[ -z "$armed" ]]; then
    report revert_unit ok
  else
    report revert_unit fail "an auto-revert from an earlier deploy is still armed; wait for it to finish"
  fi
fi

result=ok
[[ "$FAILED" -eq 0 ]] || result=fail
echo "KAWALYS_BOOTSTRAP_DONE mode=$MODE result=$result fixed=$FIXED failed=$FAILED"
[[ "$result" = ok ]]

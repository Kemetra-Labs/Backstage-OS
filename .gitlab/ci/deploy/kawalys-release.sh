#!/usr/bin/env bash
# GitLab port of .github/workflows/deploy-kawalys.yml (BACK-221): the same preflight, plan and deploy, the same SSM
# documents (deploy/pilot/ssm, the security boundary on the host), the same runner (.github/scripts/kawalys-ssm-run.sh)
# and migration admission (.github/scripts/deploy-admission.mjs). The GitHub workflow stays as the rollback path.
#
#   kawalys-release.sh preflight   exact SHA, the two images built and verified in THIS pipeline, planned ledger
#   kawalys-release.sh plan        GitLab OIDC -> plan role, KawalysDeployPlan, migration admission, plan ledger
#   kawalys-release.sh deploy      GitLab OIDC -> deploy role, KawalysDeploy, live ledger and the Jira comment
#
# What GitLab gives natively and is therefore not re-checked here: the pipeline runs for exactly $CI_COMMIT_SHA on the
# protected default branch; `gate` (the required-check equivalent) is a `needs` of every release job, so no release job
# starts unless it passed in this pipeline; the deploy job's protected environment holds it for the owner's approval.
# Images and the migration plan travel as artifact files (never variables) and are re-validated here; image build inputs
# are interpolated from component inputs at config load, so a pipeline variable cannot change them either.
# Every output written here is non-secret. Public log lines carry only the strict KAWALYS_* lines (kawalys-ssm-run.sh).
set -euo pipefail

STEP="${1:-}"
OUT_DIR=release # fixed: the uploaded artifact path; never holds the ID token
REGISTRY_IMAGE_PIN='registry.gitlab.com/qanater-group2/kawalys'
# To stderr: a refusal inside $(...) must still reach the job log.
fail() { echo "[FAIL] $STEP: $*" >&2; [ -d "$OUT_DIR" ] && echo "$*" > "$OUT_DIR/$STEP-failure.txt"; exit 1; }

# --- common guards ---------------------------------------------------------------------------------------------------
guard() {
  # Defence in depth (the control is "no one may set pipeline variables"): refuse code-injection and credential-override
  # variables that would run code in, or redirect, a job holding an AWS role.
  local v
  for v in BASH_ENV ENV NODE_OPTIONS LD_PRELOAD LD_LIBRARY_PATH AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN \
    AWS_PROFILE AWS_CONFIG_FILE AWS_SHARED_CREDENTIALS_FILE AWS_ENDPOINT_URL AWS_ENDPOINT_URL_SSM AWS_ENDPOINT_URL_STS AWS_CA_BUNDLE; do
    [ -z "${!v:-}" ] || fail "$v is set: refused (pipeline variables must not reach release jobs)"
  done
  [ "${CI_SERVER_URL:-}" = "https://gitlab.com" ] && [ "${CI_REGISTRY:-}" = "registry.gitlab.com" ] \
    || fail "unexpected CI_SERVER_URL or CI_REGISTRY"
  [ "${CI_REGISTRY_IMAGE:-}" = "$REGISTRY_IMAGE_PIN" ] || fail "CI_REGISTRY_IMAGE is not $REGISTRY_IMAGE_PIN"
  [ "${CI_PIPELINE_SOURCE:-}" = "web" ] || fail "release jobs run only in a web pipeline"
  [ -n "${CI_DEFAULT_BRANCH:-}" ] && [ "${CI_COMMIT_BRANCH:-}" = "$CI_DEFAULT_BRANCH" ] || fail "must run on the default branch"
  [ "${CI_COMMIT_REF_PROTECTED:-}" = "true" ] || fail "the default branch must be protected"
  [[ "${CI_COMMIT_SHA:-}" =~ ^[0-9a-f]{40}$ ]] || fail "CI_COMMIT_SHA is not 40 lowercase hex"
  [[ "${CI_PIPELINE_ID:-}" =~ ^[0-9]+$ ]] || fail "CI_PIPELINE_ID is not a number"
  case "${KAWALYS_RELEASE:-}" in depot | native) ;; *) fail "KAWALYS_RELEASE must be depot or native" ;; esac
}

image_re() { printf '^%s/images/%s@sha256:[0-9a-f]{64}$' "${REGISTRY_IMAGE_PIN//./\\.}" "$1"; }

# Reads one verified image reference (one line, this project's registry, the right slot).
read_ref() { # name file
  local name="$1" file="$2" ref
  [ -f "$file" ] || fail "no $file: the $name image was not built and verified in this pipeline"
  [ "$(wc -l < "$file")" -eq 1 ] || fail "$file must hold exactly one line"
  ref="$(head -n 1 "$file")"
  [[ "$ref" =~ $(image_re "$name") ]] || fail "$file does not hold a $name image of $REGISTRY_IMAGE_PIN by digest"
  printf '%s' "$ref"
}

# The tag this pipeline's builder pushed must still name the same digest (the artifact was not swapped).
registry_digest() { # name tag
  local repo="${CI_REGISTRY_IMAGE#"$CI_REGISTRY"/}/images/$1" tok
  tok="$(curl -fsS --max-time 20 -u "$CI_REGISTRY_USER:$CI_REGISTRY_PASSWORD" \
    "$CI_SERVER_URL/jwt/auth?service=container_registry&scope=repository:$repo:pull" | jq -r '.token // empty')" || true
  [ -n "$tok" ] || fail "no registry bearer token"
  curl -fsS --max-time 30 -I -H "Authorization: Bearer $tok" \
    -H 'Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json' \
    "https://$CI_REGISTRY/v2/$repo/manifests/$2" | tr -d '\r' | awk -F': ' 'tolower($1)=="docker-content-digest"{print $2}'
}

# GitLab OIDC -> AWS: the CLI's native web-identity variables; no stored key. Prints only non-secret claims.
assume_role() { # role-arn-variable-name expected-tier session-prefix
  local arn="${!1:-}" tier="$2" claims
  [[ "$arn" =~ ^arn:aws:iam::[0-9]{12}:role/[A-Za-z0-9+=,.@_/-]{1,128}$ ]] \
    || fail "$1 is unset or not an IAM role ARN (environment-scoped CI/CD variable; docs/DEPLOY-KAWALYS-GITLAB.md)"
  [[ "${AWS_REGION:-}" =~ ^[a-z]{2}(-[a-z]+)+-[0-9]$ ]] || fail "AWS_REGION is unset or not a region name"
  [[ "${KAWALYS_SSM_NODE_TAG:-}" =~ ^[A-Za-z0-9_.:/-]{1,64}=[A-Za-z0-9_.:/-]{1,64}$ ]] || fail "KAWALYS_SSM_NODE_TAG is unset or not Key=Value"
  [ -n "${AWS_ID_TOKEN:-}" ] || fail "id_tokens did not provide AWS_ID_TOKEN"
  claims="$(printf '%s' "$AWS_ID_TOKEN" | cut -d. -f2 | tr '_-' '/+' | { b="$(cat)"; while [ $((${#b} % 4)) -ne 0 ]; do b="$b="; done; printf '%s' "$b"; } \
    | base64 -d 2>/dev/null)" || fail "the ID token payload does not decode"
  jq -r '"claims: sub=\(.sub) aud=\(.aud) ref=\(.ref) ref_protected=\(.ref_protected) environment=\(.environment) environment_protected=\(.environment_protected) deployment_tier=\(.deployment_tier)"' <<<"$claims" \
    || fail "the ID token payload is not JSON"
  # AWS STS decides; these only refuse early, before any AWS call, when the job is not where the trust expects it.
  [ "$(jq -r .environment_protected <<<"$claims")" = "true" ] || fail "the job's environment is not protected"
  [ "$(jq -r .deployment_tier <<<"$claims")" = "$tier" ] || fail "the job's environment tier is not $tier"
  # Outside the project directory, so no artifact path can pick it up, even if the job is killed first.
  TOKEN_DIR="$(umask 077 && mktemp -d)"
  trap 'rm -rf "$TOKEN_DIR"' EXIT
  (umask 077 && printf '%s' "$AWS_ID_TOKEN" > "$TOKEN_DIR/web-identity")
  export AWS_ROLE_ARN="$arn" AWS_WEB_IDENTITY_TOKEN_FILE="$TOKEN_DIR/web-identity" \
    AWS_ROLE_SESSION_NAME="$3-$CI_PIPELINE_ID" AWS_DEFAULT_REGION="$AWS_REGION"
}

ssm_run() { # document outcome limit interval params-json live-dir
  export DOCUMENT="$1" EXPECT_OUTCOME="$2" LIMIT="$3" INTERVAL="$4" LIVE="$6" RELEASE_SHA="$CI_COMMIT_SHA" \
    NODE_TAG="$KAWALYS_SSM_NODE_TAG" RUN_ID="$CI_PIPELINE_ID"
  mkdir -p "$LIVE"
  printf '%s' "$5" > "$LIVE/params.json"
  PARAMS="$LIVE/params.json" bash .github/scripts/kawalys-ssm-run.sh
}

released() { # sets BFF_IMAGE WEB_IMAGE from the preflight output, re-validated
  [ "$(cat "$OUT_DIR/release-sha" 2>/dev/null)" = "$CI_COMMIT_SHA" ] || fail "preflight was for another commit"
  BFF_IMAGE="$(read_ref bff "$OUT_DIR/bff.ref")"
  WEB_IMAGE="$(read_ref web "$OUT_DIR/web.ref")"
}

run_url() { printf '%s/-/pipelines/%s' "$CI_PROJECT_URL" "$CI_PIPELINE_ID"; }

# --- preflight ---------------------------------------------------------------------------------------------------------
preflight() {
  mkdir -p "$OUT_DIR"
  [ "$(git rev-parse HEAD)" = "$CI_COMMIT_SHA" ] || fail "the checkout is not CI_COMMIT_SHA"
  local name ref tag digest
  for name in bff web; do
    ref="$(read_ref "$name" "image-$name.ref")"
    tag="release-$KAWALYS_RELEASE-pipeline-$CI_PIPELINE_ID"
    digest="$(registry_digest "$name" "$tag")"
    [ -n "$digest" ] && [ "$ref" = "$CI_REGISTRY_IMAGE/images/$name@$digest" ] \
      || fail "the $name image of this pipeline ($tag) does not resolve to the verified digest"
    printf '%s\n' "$ref" > "$OUT_DIR/$name.ref"
  done
  printf '%s\n' "$CI_COMMIT_SHA" > "$OUT_DIR/release-sha"
  local pr
  # GitHub squash subject "(#N)", or GitLab's "See merge request <path>!N" trailer.
  pr="$(git log -1 --format=%s "$CI_COMMIT_SHA" | sed -nE 's/.*\(#([0-9]{1,6})\)$/\1/p')"
  [ -n "$pr" ] || pr="$(git log -1 --format=%B "$CI_COMMIT_SHA" | sed -nE 's/^See merge request [^ ]*!([0-9]{1,6})$/!\1/p' | tail -n 1)"
  git ls-tree --name-only "$CI_COMMIT_SHA" server/migrations/ | sed 's#.*/##' | grep -E '\.sql$' | LC_ALL=C sort \
    > "$OUT_DIR/migrations.txt" || true
  jq -n --arg sha "$CI_COMMIT_SHA" --arg pr "${pr:-none}" --arg bff "$(cat "$OUT_DIR/bff.ref")" --arg web "$(cat "$OUT_DIR/web.ref")" \
    --arg actor "${GITLAB_USER_LOGIN:-unknown}" --arg run "$(run_url)" --arg builder "$KAWALYS_RELEASE" \
    --rawfile mig "$OUT_DIR/migrations.txt" '{
      schemaVersion: 1, kind: "kawalys-deploy-planned-ledger", source: "gitlab", outcome: "planned",
      releaseSha: $sha, pr: $pr, actor: $actor, runUrl: $run, generatedAt: (now | todate), builder: $builder,
      images: {bff: $bff, web: $web}, requiredCheck: "pass (gate, same pipeline)", environmentGate: "gitlab-protected-environment",
      releaseMigrations: ($mig | split("\n") | map(select(length > 0)))
    }' > "$OUT_DIR/planned-ledger.json"
  echo "Release $CI_COMMIT_SHA (PR ${pr:-none}), builder $KAWALYS_RELEASE:"
  cat "$OUT_DIR/bff.ref" "$OUT_DIR/web.ref"
}

# --- plan --------------------------------------------------------------------------------------------------------------
plan() {
  released
  assume_role KAWALYS_PLAN_ROLE_ARN other kawalys-plan
  local live="$OUT_DIR/plan-live" rc=0 plan_value=""
  ssm_run KawalysDeployPlan planned 960 10 \
    "$(jq -n --arg s "$CI_COMMIT_SHA" --arg b "$BFF_IMAGE" '{ReleaseSha: [$s], BffImage: [$b]}')" "$live" || rc=$?
  if [ "$rc" -eq 0 ]; then
    sed -n 's/^KAWALYS_APPLIED name=//p' "$live/lines" > "$live/applied.txt"
    plan_value="$(node .github/scripts/deploy-admission.mjs --classifier server/src/db/migration-risk.ts \
      --applied "$live/applied.txt" --migrations-dir server/migrations --summary "$live/migration-summary.json")" || rc=$?
    if [ "$rc" -eq 0 ] && [[ "$plan_value" =~ ^(none|additive:[0-9a-f]{64}|risky:[0-9a-f]{64})$ ]]; then
      printf '%s\n' "$plan_value" > "$OUT_DIR/migration-plan"
    else
      rc=1; plan_value=""; echo "admission gave no plan" >> "$live/failure.txt"
    fi
  fi
  plan_ledger "$live" "$plan_value"
  [ "$rc" -eq 0 ] || fail "plan failed (see the plan ledger)"
}

plan_ledger() { # live plan
  local live="$1"
  mkdir -p "$live"
  touch "$live/lines" "$live/failure.txt"
  jq -e 'type == "array"' "$live/migration-summary.json" > /dev/null 2>&1 || echo '[]' > "$live/migration-summary.json"
  jq -n --arg sha "$CI_COMMIT_SHA" --arg bff "$BFF_IMAGE" --arg web "$WEB_IMAGE" --arg run "$(run_url)" --arg plan "$2" \
    --rawfile lines "$live/lines" --rawfile failure "$live/failure.txt" --slurpfile migrations "$live/migration-summary.json" '
    def kv: split(" ")[1:] | map(capture("^(?<key>[^=]+)=(?<value>.*)$")) | from_entries;
    ($lines | split("\n") | map(select(length > 0))) as $all
    | {
        schemaVersion: 1, kind: "kawalys-deploy-plan-ledger", source: "gitlab", releaseSha: $sha, runUrl: $run,
        generatedAt: (now | todate), candidate: {bff: $bff, web: $web},
        current: ([$all[] | select(startswith("KAWALYS_PLAN ")) | kv] | first),
        applied: [$all[] | select(startswith("KAWALYS_APPLIED ")) | kv | .name],
        restorePointInfo: ([$all[] | select(startswith("KAWALYS_RESTORE_POINT ")) | kv] | first),
        gates: [$all[] | select(startswith("KAWALYS_GATE ")) | kv],
        checks: [$all[] | select(startswith("KAWALYS_CHECK ")) | kv],
        failReasons: [$all[] | select(startswith("KAWALYS_FAIL ")) | kv | .reason],
        migrationPlan: (if $plan == "" then null else $plan end),
        pendingMigrations: $migrations[0],
        failure: ($failure | rtrimstr("\n") | if . == "" then null else . end)
      }
    | .imagesChange = {bff: (.current.bff != $bff), web: (.current.web != $web)}' > "$OUT_DIR/plan-ledger.json"
  echo "Migration plan: ${2:-none admitted}"
  # The per-file summary (author text) goes to the ledger artifact only, never to this log.
  [ "$(jq 'length' "$live/migration-summary.json")" -eq 0 ] \
    || echo "Pending migrations: $(jq 'length' "$live/migration-summary.json"); class and risk note per file in plan-ledger.json (approve only after reading it)."
}

# --- deploy ------------------------------------------------------------------------------------------------------------
deploy() {
  released
  local plan_value live="$OUT_DIR/deploy-live" rc=0
  plan_value="$(cat "$OUT_DIR/migration-plan" 2>/dev/null || true)"
  [[ "$plan_value" =~ ^(none|additive:[0-9a-f]{64}|risky:[0-9a-f]{64})$ ]] || fail "no admitted migration plan"
  assume_role KAWALYS_DEPLOY_ROLE_ARN production kawalys-deploy
  # KawalysDeploy's executionTimeout (S2) stays below this 30-minute poll, or the run ends in_doubt.
  ssm_run KawalysDeploy deployed 1800 15 "$(jq -n --arg s "$CI_COMMIT_SHA" --arg b "$BFF_IMAGE" --arg w "$WEB_IMAGE" \
    --arg m "$plan_value" '{ReleaseSha: [$s], BffImage: [$b], WebImage: [$w], MigrationPlan: [$m]}')" "$live" || rc=$?
  live_ledger "$live" "$plan_value" "$rc"
  [ "$rc" -eq 0 ] || fail "deploy did not end deployed (see the live ledger)"
}

live_ledger() { # live plan rc
  local live="$1" outcome restore migrated pr
  mkdir -p "$live"
  touch "$live/lines" "$live/failure.txt"
  if [ ! -s "$live/failure.txt" ] && [ "$3" -ne 0 ]; then echo "the job stopped before or during the SSM run" > "$live/failure.txt"; fi
  pr="$(jq -r '.pr // "none"' "$OUT_DIR/planned-ledger.json" 2>/dev/null || echo none)"
  jq -n --arg sha "$CI_COMMIT_SHA" --arg pr "$pr" --arg bff "$BFF_IMAGE" --arg web "$WEB_IMAGE" --arg mig "$2" \
    --arg actor "${GITLAB_USER_LOGIN:-unknown}" --arg run "$(run_url)" --rawfile lines "$live/lines" --rawfile failure "$live/failure.txt" '
    def kv: split(" ")[1:] | map(capture("^(?<key>[^=]+)=(?<value>.*)$")) | from_entries;
    ($lines | split("\n") | map(select(length > 0))) as $all
    | def one($p): [$all[] | select(startswith($p + " ")) | kv] | first;
    ($failure | rtrimstr("\n")) as $f
    | (one("KAWALYS_DONE")) as $done
    | {
        schemaVersion: 1, kind: "kawalys-deploy-live-ledger", source: "gitlab", mode: "deploy", releaseSha: $sha, pr: $pr,
        actor: $actor, runUrl: $run, generatedAt: (now | todate), images: {bff: $bff, web: $web}, migrationPlan: $mig,
        outcome: (if $f == "" and $done.outcome == "deployed" then "deployed"
                  elif $done.outcome != null then $done.outcome
                  elif ($f | startswith("KawalysDeploy: in_doubt")) then "in_doubt" else "failed" end),
        gates: [$all[] | select(startswith("KAWALYS_GATE ")) | kv],
        restorePoint: one("KAWALYS_RESTORE_POINT"), migrated: one("KAWALYS_MIGRATED"), ready: one("KAWALYS_READY"),
        rolledBack: one("KAWALYS_ROLLED_BACK"), ownerDecision: one("KAWALYS_OWNER_DECISION"), fail: one("KAWALYS_FAIL"),
        failure: (if $f == "" then null else $f end)
      }' > "$OUT_DIR/live-ledger.json"
  outcome="$(jq -r .outcome "$OUT_DIR/live-ledger.json")"
  restore="$(jq -r 'if .restorePoint then "time=\(.restorePoint.time) lsn=\(.restorePoint.lsn)" else "none taken" end' "$OUT_DIR/live-ledger.json")"
  migrated="$(jq -r '.migrated.count // "0"' "$OUT_DIR/live-ledger.json")"
  {
    echo "Kawalys deploy $outcome"
    echo "PR: #$pr"
    echo "Release SHA: $CI_COMMIT_SHA"
    echo "BFF: $BFF_IMAGE"
    echo "Web: $WEB_IMAGE"
    echo "Migrations: plan $2, applied $migrated"
    echo "Restore point: $restore"
    echo "Outcome: $outcome"
    echo "Run: $(run_url)"
  } | tee "$OUT_DIR/jira-comment.txt"
}

case "$STEP" in
  preflight | plan | deploy) guard; "$STEP" ;;
  *) echo "usage: kawalys-release.sh preflight|plan|deploy"; exit 2 ;;
esac

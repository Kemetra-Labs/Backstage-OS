#!/usr/bin/env bash
# Tests for the Deploy Kawalys guards (BACK-174 S3): kawalys-ci-check-gate.cjs (the exact-SHA required-check guard) and
# kawalys-oidc-claims.cjs (the print-only OIDC claim check). Fixture JSON only; no network.
# Usage: bash .github/scripts/test-deploy-guards.sh   (exit 0 = all cases pass)
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GATE="$HERE/kawalys-ci-check-gate.cjs"
CLAIMS="$HERE/kawalys-oidc-claims.cjs"
PASS=0
FAIL=0
ok() { PASS=$((PASS + 1)); }
bad() { FAIL=$((FAIL + 1)); echo "FAIL: $*" >&2; }

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
REPO=Kemetra-Labs/Backstage-OS
SHA=0123456789abcdef0123456789abcdef01234567
OTHER=89abcdef0123456789abcdef0123456789abcdef
NAME='Playwright (chromium + webkit)'

# --- kawalys-ci-check-gate.cjs -------------------------------------------------------------------------------------
# write_evidence [jq filter applied to {checks, runs, jobs}]
write_evidence() {
  jq -n --arg sha "$SHA" --arg repo "$REPO" --arg name "$NAME" '{
    checks: [{id: 501, name: $name, status: "completed", conclusion: "success", slug: "github-actions",
              started_at: "2026-11-29T10:00:00Z", head_sha: $sha,
              details_url: ("https://github.com/" + $repo + "/actions/runs/77/job/501")}],
    runs: [{id: 77, path: ".github/workflows/ci.yml", event: "push", head_branch: "main", head_sha: $sha,
            repository: $repo, head_repository: $repo}],
    jobs: [{id: 501, run_id: 77, name: $name, status: "completed", conclusion: "success", head_sha: $sha,
            check_run_url: ("https://api.github.com/repos/" + $repo + "/check-runs/501")}]
  }' | jq "${1:-.}" >"$TMP/ev.json"
  jq .checks "$TMP/ev.json" >"$TMP/checks.json"
  jq .runs "$TMP/ev.json" >"$TMP/runs.json"
  jq .jobs "$TMP/ev.json" >"$TMP/jobs.json"
}
gate() { # gate <want 0|1> <case> [jq filter]
  local want="$1" name="$2" code
  write_evidence "${3:-.}"
  node "$GATE" --checks "$TMP/checks.json" --runs "$TMP/runs.json" --jobs "$TMP/jobs.json" --sha "$SHA" --repo "$REPO" >"$TMP/out" 2>&1
  code=$?
  [[ "$code" -eq "$want" ]] && ok || bad "gate: $name: want exit $want got $code: $(cat "$TMP/out")"
}
gate 0 "green push run on main"
gate 0 "green workflow_dispatch run on main" '.runs[0].event = "workflow_dispatch"'
gate 1 "pull_request run sharing the SHA" '.runs[0].event = "pull_request"'
gate 1 "run on another branch" '.runs[0].head_branch = "feature"'
gate 1 "run of another workflow" '.runs[0].path = ".github/workflows/images.yml"'
gate 1 "check for another SHA" ".checks[0].head_sha = \"$OTHER\""
gate 1 "check from another app" '.checks[0].slug = "some-app"'
gate 1 "failed check" '.checks[0].conclusion = "failure" | .jobs[0].conclusion = "failure"'
gate 1 "check still running" '.checks[0].status = "in_progress" | .checks[0].conclusion = null | .jobs[0].status = "in_progress" | .jobs[0].conclusion = null'
gate 1 "no check at all" '.checks = [] | .jobs = []'
gate 1 "check run not made for the job (Checks API forgery)" '.jobs[0].check_run_url = "https://api.github.com/repos/x/y/check-runs/9"'
gate 1 "newer red re-run beside an older green" ".checks += [.checks[0] | .id = 502 | .started_at = \"2026-11-29T11:00:00Z\" | .conclusion = \"failure\" | .details_url = \"https://github.com/$REPO/actions/runs/77/job/502\"] | .jobs += [.jobs[0] | .id = 502 | .conclusion = \"failure\" | .check_run_url = \"https://api.github.com/repos/$REPO/check-runs/502\"]"
gate 1 "run from a fork" '.runs[0].head_repository = "someone/Backstage-OS"'
node "$GATE" --checks "$TMP/checks.json" --runs "$TMP/runs.json" --jobs "$TMP/jobs.json" --sha HEAD --repo "$REPO" >/dev/null 2>&1
[[ $? -eq 1 ]] && ok || bad "gate: malformed SHA must refuse"
node "$GATE" --checks "$TMP/checks.json" >/dev/null 2>&1
[[ $? -eq 2 ]] && ok || bad "gate: missing arguments must be a usage error"

# --- kawalys-oidc-claims.cjs ---------------------------------------------------------------------------------------
b64url() { base64 | tr -d '\n=' | tr '+/' '-_'; }
token() { # token <sub> [environment] [job_workflow_ref]
  local env="${2:-kawalys-pilot}" ref="${3:-$REPO/.github/workflows/deploy-kawalys.yml@refs/heads/main}"
  printf '%s.%s.sig' "$(printf '{"alg":"RS256"}' | b64url)" "$(jq -cn --arg sub "$1" --arg env "$env" --arg ref "$ref" --arg repo "$REPO" \
    '{iss: "https://token.actions.githubusercontent.com", aud: "sts.amazonaws.com", sub: $sub, repository: $repo,
      environment: $env, ref: "refs/heads/main", job_workflow_ref: $ref}' | b64url)"
}
claims() { # claims <want> <case> <token> [args...]
  local want="$1" name="$2" tok="$3" code; shift 3
  printf '%s' "$tok" | node "$CLAIMS" "$@" >"$TMP/out" 2>&1
  code=$?
  [[ "$code" -eq "$want" ]] && ok || bad "claims: $name: want exit $want got $code: $(cat "$TMP/out")"
}
claims 0 "plain subject" "$(token "repo:$REPO:environment:kawalys-pilot")" --environment kawalys-pilot
claims 0 "immutable subject form" "$(token "repo:Kemetra-Labs@340160100/Backstage-OS@123456:environment:kawalys-plan" kawalys-plan)" --environment kawalys-plan
claims 1 "subject for another environment" "$(token "repo:$REPO:environment:kawalys-plan")" --environment kawalys-pilot
claims 1 "another workflow file" "$(token "repo:$REPO:environment:kawalys-pilot" kawalys-pilot "$REPO/.github/workflows/other.yml@refs/heads/main")" --environment kawalys-pilot
claims 1 "another repository in the subject" "$(token "repo:Kemetra-Labs/Retail-Tower-Erp:environment:kawalys-pilot")" --environment kawalys-pilot
claims 2 "unknown environment argument" "$(token x)" --environment aws-lab
claims 2 "not a JWT" "not-a-token" --environment kawalys-pilot
TOK="$(token "repo:$REPO:environment:kawalys-pilot")"
printf '%s' "$TOK" | node "$CLAIMS" --environment kawalys-pilot 2>&1 | grep -qF "$TOK" && bad "claims: the token was printed" || ok

echo "test-deploy-guards: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]

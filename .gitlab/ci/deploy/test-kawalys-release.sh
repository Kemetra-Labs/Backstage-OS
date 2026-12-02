#!/usr/bin/env bash
# Tests for .gitlab/ci/deploy/kawalys-release.sh (BACK-221): every guard that must refuse BEFORE any AWS call, and a good
# preflight. curl is stubbed (the registry); git is real, in a throwaway repository. No network, no AWS.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/kawalys-release.sh"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
PASSED=0 FAILED=0
ok() { PASSED=$((PASSED + 1)); }
bad() { FAILED=$((FAILED + 1)); echo "FAIL [$CASE]: $*"; }

GL=registry.gitlab.com/qanater-group2/kawalys/images
D1="sha256:$(printf 'a%.0s' {1..64})" D2="sha256:$(printf 'b%.0s' {1..64})"

mkdir -p "$T/bin" "$T/repo/server/migrations"
cat > "$T/bin/curl" <<'EOF'
#!/usr/bin/env bash
# jwt/auth -> a token; HEAD manifests/<tag> -> Docker-Content-Digest from $FAKE_DIR/<bff|web>.digest
for a in "$@"; do url="$a"; done
case "$url" in
  */jwt/auth*) echo '{"token":"t"}' ;;
  */images/bff/manifests/*) printf 'HTTP/2 200\r\ndocker-content-digest: %s\r\n\r\n' "$(cat "$FAKE_DIR/bff.digest")" ;;
  */images/web/manifests/*) printf 'HTTP/2 200\r\ndocker-content-digest: %s\r\n\r\n' "$(cat "$FAKE_DIR/web.digest")" ;;
  *) exit 22 ;;
esac
EOF
chmod +x "$T/bin/curl"
git -C "$T/repo" init -q
git -C "$T/repo" config user.email ci@example.invalid
git -C "$T/repo" config user.name ci
echo "select 1;" > "$T/repo/server/migrations/0001_init.sql"
git -C "$T/repo" add -A && git -C "$T/repo" commit -qm "release (#42)"
SHA="$(git -C "$T/repo" rev-parse HEAD)"

reset() { # case
  CASE="$1"
  rm -rf "$T/repo/release" "$T/repo"/image-*.ref "$T/fake"; mkdir -p "$T/fake"
  echo "$D1" > "$T/fake/bff.digest"; echo "$D2" > "$T/fake/web.digest"
  echo "$GL/bff@$D1" > "$T/repo/image-bff.ref"; echo "$GL/web@$D2" > "$T/repo/image-web.ref"
  ENVV=(CI_SERVER_URL=https://gitlab.com CI_REGISTRY=registry.gitlab.com CI_REGISTRY_IMAGE=registry.gitlab.com/qanater-group2/kawalys
    CI_PIPELINE_SOURCE=web CI_DEFAULT_BRANCH=main CI_COMMIT_BRANCH=main CI_COMMIT_REF_PROTECTED=true CI_COMMIT_SHA="$SHA"
    CI_PIPELINE_ID=1234 KAWALYS_RELEASE=depot CI_REGISTRY_USER=u CI_REGISTRY_PASSWORD=p CI_PROJECT_URL=https://gitlab.com/x/y)
}
run() { # step [VAR=value ...]
  local step="$1"; shift
  OUT="$(cd "$T/repo" && env -i PATH="$T/bin:$PATH" HOME="$T" FAKE_DIR="$T/fake" "${ENVV[@]}" "$@" bash "$SCRIPT" "$step" 2>&1)"
  RC=$?
}
want_fail() { # message-regex
  if [ "$RC" -ne 0 ] && grep -qE -- "$1" <<<"$OUT"; then ok; else bad "want a refusal matching '$1', got rc=$RC: $OUT"; fi
}

# --- good preflight
reset good_preflight
run preflight
if [ "$RC" -eq 0 ] && [ "$(cat "$T/repo/release/bff.ref")" = "$GL/bff@$D1" ] && [ "$(cat "$T/repo/release/web.ref")" = "$GL/web@$D2" ] \
  && [ "$(cat "$T/repo/release/release-sha")" = "$SHA" ] \
  && [ "$(jq -r '.pr + " " + .images.web + " " + (.releaseMigrations | join(","))' "$T/repo/release/planned-ledger.json")" = "42 $GL/web@$D2 0001_init.sql" ]; then
  ok
else bad "good preflight: rc=$RC $OUT"; fi

# --- a GitLab merge commit: the MR number comes from the "See merge request" trailer
git -C "$T/repo" commit -q --allow-empty -m "Merge branch 'x' into 'main'" -m "See merge request qanater-group2/kawalys!77"
SHA2="$(git -C "$T/repo" rev-parse HEAD)"
reset gitlab_merge_request_number
run preflight CI_COMMIT_SHA="$SHA2"
if [ "$RC" -eq 0 ] && [ "$(jq -r .pr "$T/repo/release/planned-ledger.json")" = '!77' ]; then ok; else bad "want pr !77: rc=$RC $OUT"; fi
git -C "$T/repo" reset -q --hard "$SHA"

# --- guards (refuse before any registry or AWS call)
reset not_a_web_pipeline;      run preflight CI_PIPELINE_SOURCE=push;            want_fail "only in a web pipeline"
reset not_the_default_branch;  run preflight CI_COMMIT_BRANCH=feature;           want_fail "default branch"
reset unprotected_branch;      run preflight CI_COMMIT_REF_PROTECTED=false;      want_fail "must be protected"
reset release_switch_off;      run preflight KAWALYS_RELEASE=none;               want_fail "KAWALYS_RELEASE must be"
reset redirected_server;       run preflight CI_SERVER_URL=https://evil.example; want_fail "unexpected CI_SERVER_URL"
reset other_project_registry;  run preflight CI_REGISTRY_IMAGE=registry.gitlab.com/other/kawalys; want_fail "is not registry.gitlab.com/qanater-group2/kawalys"
# (LD_PRELOAD is guarded too, but setting it here would break the test's own bash before the script starts.)
for v in BASH_ENV NODE_OPTIONS AWS_ACCESS_KEY_ID AWS_PROFILE AWS_ENDPOINT_URL_SSM; do
  reset "injected_$v"; run preflight "$v=x";                                     want_fail "$v is set: refused"
done
reset checkout_not_the_commit; run preflight CI_COMMIT_SHA="$(printf '0%.0s' {1..40})"; want_fail "checkout is not CI_COMMIT_SHA"

# --- image files (artifacts of this pipeline's builder jobs)
reset no_web_image;            rm "$T/repo/image-web.ref"; run preflight;        want_fail "no image-web.ref"
reset other_namespace;         echo "registry.gitlab.com/other/kawalys/images/bff@$D1" > "$T/repo/image-bff.ref"; run preflight; want_fail "does not hold a bff image"
reset web_image_in_bff_slot;   echo "$GL/web@$D1" > "$T/repo/image-bff.ref"; run preflight; want_fail "does not hold a bff image"
reset tag_not_digest;          echo "$GL/bff:latest" > "$T/repo/image-bff.ref"; run preflight; want_fail "does not hold a bff image"
reset two_lines;               printf '%s\n%s\n' "$GL/bff@$D1" "$GL/bff@$D1" > "$T/repo/image-bff.ref"; run preflight; want_fail "exactly one line"
reset registry_tag_moved;      echo "$D2" > "$T/fake/bff.digest"; run preflight; want_fail "does not resolve to the verified digest"

# --- plan and deploy refuse before AWS
reset plan_without_preflight;  run plan;                                          want_fail "preflight was for another commit"
reset deploy_without_plan;     run preflight; run deploy;                         want_fail "no admitted migration plan"
reset plan_role_unset;         run preflight; run plan;                           want_fail "KAWALYS_PLAN_ROLE_ARN is unset"
token() { printf 'h.%s.s' "$(printf '%s' "$1" | base64 | tr -d '=\n' | tr '/+' '_-')"; }
ARN=arn:aws:iam::123456789012:role/kawalys-plan-role
reset plan_unprotected_env;    run preflight; run plan KAWALYS_PLAN_ROLE_ARN=$ARN AWS_REGION=eu-central-1 KAWALYS_SSM_NODE_TAG=Role=kawalys-pilot \
  AWS_ID_TOKEN="$(token '{"sub":"s","environment":"kawalys-plan","environment_protected":"false","deployment_tier":"other"}')"
want_fail "environment is not protected"
reset plan_wrong_tier;         run preflight; run plan KAWALYS_PLAN_ROLE_ARN=$ARN AWS_REGION=eu-central-1 KAWALYS_SSM_NODE_TAG=Role=kawalys-pilot \
  AWS_ID_TOKEN="$(token '{"sub":"s","environment":"kawalys-pilot","environment_protected":"true","deployment_tier":"production"}')"
want_fail "tier is not other"
reset deploy_tier_other;       run preflight; echo none > "$T/repo/release/migration-plan"
run deploy KAWALYS_DEPLOY_ROLE_ARN=$ARN AWS_REGION=eu-central-1 KAWALYS_SSM_NODE_TAG=Role=kawalys-pilot \
  AWS_ID_TOKEN="$(token '{"sub":"s","environment":"kawalys-plan","environment_protected":"true","deployment_tier":"other"}')"
want_fail "tier is not production"
reset unknown_step; run nope; [ "$RC" -eq 2 ] && ok || bad "unknown step must exit 2"

echo "test-kawalys-release: $PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]

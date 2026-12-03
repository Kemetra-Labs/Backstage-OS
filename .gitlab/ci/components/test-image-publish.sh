#!/bin/sh
# Tests for image_preflight in image-publish.sh (BACK-221): the arguments (component inputs) win over same-named
# variables, and every input that is expanded into the build command is validated. POSIX sh, no network.
HERE="$(cd "$(dirname "$0")" && pwd)"
PASSED=0 FAILED=0

# case: expect(ok|fail) name registry_path platform build_arg [extra env assignments...]
check() {
  want="$1" label="$2"; shift 2
  name="$1" path="$2" platform="$3" arg="$4"; shift 4
  out="$(env -i PATH="$PATH" CI_SERVER_URL=https://gitlab.com CI_REGISTRY=registry.gitlab.com \
    CI_REGISTRY_IMAGE=registry.gitlab.com/qanater-group2/kawalys CI_PIPELINE_ID=9 DEPOT_OIDC_TOKEN=t "$@" \
    sh -c '. "$1"; image_preflight depot "$2" "$3" "$4" "$5" && echo "RESULT $IMAGE_PLATFORM|$IMAGE_BUILD_ARG|$IMAGE"' \
    _ "$HERE/image-publish.sh" "$name" "$path" "$platform" "$arg" 2>&1)"
  rc=$?
  if [ "$want" = ok ] && [ "$rc" -eq 0 ]; then PASSED=$((PASSED + 1)); LAST="$out"; return; fi
  if [ "$want" = fail ] && [ "$rc" -ne 0 ]; then PASSED=$((PASSED + 1)); return; fi
  FAILED=$((FAILED + 1)); echo "FAIL [$label]: want $want, rc=$rc: $out"
}

check ok   good_web            web images/web linux/amd64 VITE_X=abc
case "$LAST" in *"RESULT linux/amd64|VITE_X=abc|registry.gitlab.com/qanater-group2/kawalys/images/web:depot-pipeline-9"*)
  PASSED=$((PASSED + 1)) ;; *) FAILED=$((FAILED + 1)); echo "FAIL [good_web result]: $LAST" ;; esac
check ok   hostile_vars_ignored web images/web linux/arm64 '' IMAGE_PLATFORM=linux/evil 'IMAGE_BUILD_ARG=A=$(id)'
case "$LAST" in *"RESULT linux/arm64||"*) PASSED=$((PASSED + 1)) ;; *) FAILED=$((FAILED + 1)); echo "FAIL [hostile_vars result]: $LAST" ;; esac
check fail bad_platform        web images/web windows/amd64 ''
check fail arg_substitution    web images/web linux/amd64 'A=$(id)'
check fail arg_space           web images/web linux/amd64 'A=b c'
check fail arg_two_equals      web images/web linux/amd64 'A=b=c'
check fail arg_lowercase_key   web images/web linux/amd64 'a=b'
check fail arg_no_value_sign   web images/web linux/amd64 'ABC'
check fail name_upper          Web images/web linux/amd64 ''
check fail path_dotdot         web images/../x linux/amd64 ''
check fail path_empty          web '' linux/amd64 ''
check fail tag_prefix          web images/web linux/amd64 '' IMAGE_TAG_PREFIX=Rel1
check fail redirected_server   web images/web linux/amd64 '' CI_SERVER_URL=https://evil.example
check fail static_depot_token  web images/web linux/amd64 '' DEPOT_TOKEN=x

# provenance_revision and image_source_revision (A3): the provenance must name the checked-out commit.
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
REV=0123456789abcdef0123456789abcdef01234567
md='https://mobyproject.org/buildkit@v1#metadata'
printf '{"predicateType":"https://slsa.dev/provenance/v0.2","predicate":{"metadata":{"%s":{"vcs":{"source":"https://gitlab.com/x","revision":"%s"}}}}}' "$md" "$REV" > "$T/v02.json"
printf '{"predicateType":"https://slsa.dev/provenance/v1","predicate":{"runDetails":{"metadata":{"%s":{"vcs":{"revision":"%s"}}}}}}' "$md" "$REV" > "$T/v1.json"
printf '{"predicateType":"https://slsa.dev/provenance/v0.2","predicate":{"metadata":{"%s":{}}}}' "$md" > "$T/none.json"
prov() { sh -c '. "$1"; provenance_revision "$2"' _ "$HERE/image-publish.sh" "$1"; }
expect() { if [ "$2" = "$3" ]; then PASSED=$((PASSED + 1)); else FAILED=$((FAILED + 1)); echo "FAIL [$1]: want '$3', got '$2'"; fi; }
expect provenance_v02  "$(prov "$T/v02.json")"  "$REV"
expect provenance_v1   "$(prov "$T/v1.json")"   "$REV"
expect provenance_none "$(prov "$T/none.json")" ""
srcrev() { (cd "$1" && sh -c '. "$1"; image_source_revision' _ "$HERE/image-publish.sh" 2>/dev/null); }
mkdir "$T/repo" "$T/plain"
git -C "$T/repo" init -q && git -C "$T/repo" -c user.name=t -c user.email=t@t commit -q --allow-empty -m t
expect source_rev_repo "$(srcrev "$T/repo")" "$(git -C "$T/repo" rev-parse HEAD)"
if srcrev "$T/plain" >/dev/null; then FAILED=$((FAILED + 1)); echo "FAIL [source_rev_not_repo]: succeeded"; else PASSED=$((PASSED + 1)); fi

echo "test-image-publish: $PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]

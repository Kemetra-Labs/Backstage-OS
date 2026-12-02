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

echo "test-image-publish: $PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]

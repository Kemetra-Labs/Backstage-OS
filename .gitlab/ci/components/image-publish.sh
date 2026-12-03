# Shared steps of the image-build component (.gitlab/ci/components/image-build.gitlab-ci.yml). Sourced, not executed: the job's
# script lines run in one shell, so the variables set here stay visible to the later lines. POSIX sh (alpine ash). Needs curl, jq.
#
#   image_preflight <depot|native> <name> <registry path> <platform> [<KEY=VALUE build arg>]
#                                    (arguments from the component inputs, never from variables); refuse a redirected server or registry; for depot, refuse a static token and a missing ID token
#   image_auth                       write ~/.docker/config.json with the job's own ephemeral registry credential
#   image_source_revision            print the checked-out commit (git rev-parse HEAD), the revision the build must record
#   image_verify                     registry digest == build digest, then SBOM (spdx) and provenance (slsa) attestations
#                                    present and the provenance records the checked-out commit; writes image-<name>.ref
#   provenance_revision <file>       print the git revision recorded in a provenance attestation (in-toto statement)
#
# Sets IMAGE_NAME, IMAGE_REGISTRY_PATH (repository under $CI_REGISTRY_IMAGE), IMAGE_PLATFORM and IMAGE_BUILD_ARG from the
# preflight arguments, overwriting any variable of the same name; image_verify also reads
# /tmp/meta.json (the build's metadata file with "containerimage.digest"). Optional IMAGE_TAG_PREFIX (a-z). Sets IMAGE_TAG
# ([<prefix>-]<builder>-pipeline-<id>), REPO_PATH and IMAGE.

image_preflight() {
  builder="$1" IMAGE_NAME="$2" IMAGE_REGISTRY_PATH="$3" IMAGE_PLATFORM="$4" IMAGE_BUILD_ARG="${5:-}"
  echo "builder=$builder ref=$CI_COMMIT_REF_NAME protected=$CI_COMMIT_REF_PROTECTED source=$CI_PIPELINE_SOURCE"
  # Web and API pipelines accept pipeline variables, which override predefined ones: never send the job credential elsewhere.
  test "$CI_SERVER_URL" = "https://gitlab.com" && test "$CI_REGISTRY" = "registry.gitlab.com" \
    || { echo "[FAIL] unexpected CI_SERVER_URL or CI_REGISTRY"; exit 1; }
  # The tag is derived here, not read from a variable: a pipeline variable must not overwrite another run's evidence.
  case "${IMAGE_TAG_PREFIX:-}" in *[!a-z]*) echo "[FAIL] invalid IMAGE_TAG_PREFIX"; exit 1 ;; esac
  IMAGE_TAG="${IMAGE_TAG_PREFIX:+$IMAGE_TAG_PREFIX-}$builder-pipeline-$CI_PIPELINE_ID"
  case "${IMAGE_REGISTRY_PATH:-}" in
    ''|*..*|*[!a-z0-9/_.-]*|[!a-z0-9]*) echo "[FAIL] invalid IMAGE_REGISTRY_PATH"; exit 1 ;;
  esac
  case "${IMAGE_NAME:-}" in
    ''|*[!a-z0-9-]*|[!a-z0-9]*) echo "[FAIL] invalid IMAGE_NAME"; exit 1 ;;
  esac
  case "${IMAGE_PLATFORM:-}" in
    linux/amd64|linux/arm64) ;;
    *) echo "[FAIL] invalid IMAGE_PLATFORM"; exit 1 ;;
  esac
  # One optional public build argument, KEY=VALUE, no space or shell character: it is expanded unquoted into the command.
  case "${IMAGE_BUILD_ARG:-}" in
    '') ;;
    [!A-Z_]*|*[!A-Za-z0-9_=.-]*|*=*=*) echo "[FAIL] invalid IMAGE_BUILD_ARG"; exit 1 ;;
    [A-Z_]*=*) ;;
    *) echo "[FAIL] invalid IMAGE_BUILD_ARG"; exit 1 ;;
  esac
  if [ "$builder" = depot ]; then
    # A static token would bypass OIDC.
    test -z "${DEPOT_TOKEN:-}" || { echo "[FAIL] DEPOT_TOKEN is set; remove it so OIDC is used"; exit 1; }
    test -n "${DEPOT_OIDC_TOKEN:-}" || { echo "[FAIL] id_tokens did not provide DEPOT_OIDC_TOKEN"; exit 1; }
  fi
  REPO_PATH="${CI_REGISTRY_IMAGE#$CI_REGISTRY/}/$IMAGE_REGISTRY_PATH"
  IMAGE="$CI_REGISTRY/$REPO_PATH:$IMAGE_TAG"
  export IMAGE_TAG REPO_PATH IMAGE IMAGE_NAME IMAGE_PLATFORM IMAGE_BUILD_ARG
  echo "image: $IMAGE"
}

image_auth() {
  mkdir -p ~/.docker
  printf '{"auths":{"%s":{"auth":"%s"}}}' "$CI_REGISTRY" \
    "$(printf '%s:%s' "$CI_REGISTRY_USER" "$CI_REGISTRY_PASSWORD" | base64 | tr -d '\n')" > ~/.docker/config.json
}

# Run a build command with its log redacted (no JWT-shaped string) and fail closed on a non-zero exit. No fallback credential.
image_run_build() {
  set +e
  "$@" > /tmp/build.log 2>&1
  rc=$?
  set -e
  sed -E 's/eyJ[A-Za-z0-9_.-]+/[JWT-REDACTED]/g' /tmp/build.log | tail -n 80
  echo "build exit code: $rc"
  [ "$rc" -eq 0 ] || { echo "[FAILED] build or push failed (see log above)"; exit 1; }
}

# The commit is read from the checkout, not from CI_COMMIT_SHA: a pipeline variable can override a predefined one.
image_source_revision() {
  rev=$(git rev-parse HEAD 2>/dev/null) || rev=""
  case "$rev" in
    [0-9a-f]*) [ "${#rev}" -eq 40 ] && { printf '%s\n' "$rev"; return 0; } ;;
  esac
  echo "[FAIL] cannot read the checked-out commit (git missing or not a repository)" >&2
  return 1
}

# BuildKit records the source in its own provenance metadata as vcs.revision (SLSA v0.2 under predicate.metadata, v1 under
# predicate.runDetails.metadata). Search for it rather than hard-coding one layout; print nothing when it is absent.
provenance_revision() {
  jq -r '[.. | objects | select(has("vcs")) | .vcs | objects | .revision // empty] | first // empty' "$1"
}

# The GitLab registry does not accept the job credential as basic auth on /v2 (BACK-221 V2b), so exchange it for a short-lived
# pull-scope bearer token at $CI_SERVER_URL/jwt/auth (the flow of the passing verification job, pipeline 3138829025).
image_verify() {
  build_digest=$(jq -r '."containerimage.digest" // empty' /tmp/meta.json)
  echo "build digest:    $build_digest"
  [ -n "$build_digest" ] || { echo "[FAIL] no containerimage.digest in the build metadata"; exit 1; }
  tok=$(curl -fsS -u "$CI_REGISTRY_USER:$CI_REGISTRY_PASSWORD" \
    "$CI_SERVER_URL/jwt/auth?service=container_registry&scope=repository:$REPO_PATH:pull" | jq -r '.token // empty')
  [ -n "$tok" ] || { echo "[FAIL] no registry bearer token"; exit 1; }
  hdr='Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json'
  reg_digest=$(curl -fsS -I -H "Authorization: Bearer $tok" -H "$hdr" "https://$CI_REGISTRY/v2/$REPO_PATH/manifests/$IMAGE_TAG" \
    | tr -d '\r' | awk -F': ' 'tolower($1)=="docker-content-digest"{print $2}')
  echo "registry digest: $reg_digest"
  [ -n "$reg_digest" ] && [ "$reg_digest" = "$build_digest" ] || { echo "[FAIL] registry digest does not equal the build digest"; exit 1; }
  curl -fsS -H "Authorization: Bearer $tok" -H "$hdr" "https://$CI_REGISTRY/v2/$REPO_PATH/manifests/$build_digest" > /tmp/index.json
  echo "pull by digest: $(jq -r '.mediaType' /tmp/index.json), $(jq '.manifests | length' /tmp/index.json) manifests"
  atts=$(jq -r '.manifests[]? | select(.annotations["vnd.docker.reference.type"] == "attestation-manifest") | .digest' /tmp/index.json)
  [ -n "$atts" ] || { echo "[FAIL] no attestation manifests (SBOM and provenance missing)"; exit 1; }
  : > /tmp/predicates.txt
  : > /tmp/provenance-layers.txt
  for att in $atts; do
    curl -fsS -H "Authorization: Bearer $tok" -H "$hdr" "https://$CI_REGISTRY/v2/$REPO_PATH/manifests/$att" > /tmp/att.json
    jq -r '.layers[]?.annotations["in-toto.io/predicate-type"] // empty' /tmp/att.json >> /tmp/predicates.txt
    jq -r '.layers[]? | select((.annotations["in-toto.io/predicate-type"] // "") | test("slsa.dev/provenance")) | .digest' \
      /tmp/att.json >> /tmp/provenance-layers.txt
  done
  echo "attestation predicate types: $(sort -u /tmp/predicates.txt | tr '\n' ' ')"
  grep -qi spdx /tmp/predicates.txt && grep -qi 'slsa.dev/provenance' /tmp/predicates.txt \
    || { echo "[FAIL] SBOM (spdx) or provenance (slsa) attestation missing"; exit 1; }
  # The provenance must name the commit that was checked out (BACK-221 cp3 / A3): every provenance layer, no exception.
  want_rev=$(image_source_revision) || exit 1
  for layer in $(cat /tmp/provenance-layers.txt); do
    curl -fsSL -H "Authorization: Bearer $tok" "https://$CI_REGISTRY/v2/$REPO_PATH/blobs/$layer" > /tmp/provenance.json
    got_rev=$(provenance_revision /tmp/provenance.json)
    echo "provenance revision: ${got_rev:-<none>} (checked out: $want_rev)"
    [ "$got_rev" = "$want_rev" ] || { echo "[FAIL] provenance does not record the checked-out commit"; exit 1; }
  done
  echo "[OK] $IMAGE: registry digest equals the build digest; SBOM and provenance attestations present; provenance names $want_rev"
  # Handed to release jobs as an artifact file (never a dotenv report: a pipeline variable would override that).
  printf '%s\n' "$CI_REGISTRY/$REPO_PATH@$build_digest" > "image-$IMAGE_NAME.ref"
}

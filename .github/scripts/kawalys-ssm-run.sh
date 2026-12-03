#!/usr/bin/env bash
# Runs ONE owner-uploaded Kawalys SSM document on the single Online Kawalys node (BACK-174 S3).
# Provenance: ADAPTED from Kemetra-Labs/Retail-Tower-Erp .github/release/ssm-run.sh (origin/main, RT-1031): the same
# send, poll and strict-output logic, with Kawalys names and a stricter filter. No Retail Tower name, role or ARN.
#
# Inputs (environment, set by the workflow step; none is a secret):
#   DOCUMENT        KawalysDeployPlan | KawalysDeploy
#   NODE_TAG        Key=Value of the owner-set tag that finds the node (vars.KAWALYS_SSM_NODE_TAG)
#   PARAMS          a file holding the document parameters as JSON
#   RELEASE_SHA     the 40-hex release; EXPECT_OUTCOME planned | deployed (the only successful outcomes)
#   LIMIT, INTERVAL seconds to poll and between polls; LIVE the result directory; RUN_ID for the command comment
#
# The raw SSM output never reaches the public log. A line is kept only when it is one of the contract lines
# (deploy-contract S1-S3, "Output contract") AND every value has that key's exact shape, so a value such as a database
# URL can never pass. Writes $LIVE/status, $LIVE/lines (kept lines) and, only when the document ended Success and its
# last kept line is `KAWALYS_DONE release=<RELEASE_SHA> outcome=<EXPECT_OUTCOME>`, $LIVE/ok. Any failure is recorded
# in $LIVE/failure.txt and exits 1. A poll that ends while the command still runs is recorded as in_doubt: the host may
# still be deploying.
set -euo pipefail

: "${DOCUMENT:?}" "${NODE_TAG:?}" "${PARAMS:?}" "${RELEASE_SHA:?}" "${EXPECT_OUTCOME:?}" "${LIMIT:?}" "${INTERVAL:?}" "${LIVE:?}" "${RUN_ID:?}"
mkdir -p "$LIVE"
rm -f "$LIVE/ok" "$LIVE/failure.txt"
fail() { echo "::error::$DOCUMENT: $*"; echo "$DOCUMENT: $*" >"$LIVE/failure.txt"; exit 1; }

[[ "$DOCUMENT" =~ ^(KawalysDeployPlan|KawalysDeploy)$ ]] || fail "unknown document"
[[ "$NODE_TAG" =~ ^[A-Za-z0-9_.:/-]{1,64}=[A-Za-z0-9_.:/-]{1,64}$ ]] || fail "NODE_TAG must be Key=Value"
[[ "$RELEASE_SHA" =~ ^[0-9a-f]{40}$ ]] || fail "RELEASE_SHA must be 40 lowercase hex"
[[ "$EXPECT_OUTCOME" =~ ^(planned|deployed)$ ]] || fail "EXPECT_OUTCOME must be planned or deployed"
[[ "$LIMIT" =~ ^[0-9]+$ && "$INTERVAL" =~ ^[0-9]+$ ]] || fail "LIMIT and INTERVAL must be whole seconds"
[[ "$RUN_ID" =~ ^[0-9]+$ ]] || fail "RUN_ID must be a number"
[[ -f "$PARAMS" ]] || fail "no parameters file"

# --- the strict output filter --------------------------------------------------------------------------------------
# GHCR (GitHub Images, the rollback path) or this GitLab project's registry (BACK-221); each slot accepts only its own image.
DIGEST_BFF='(ghcr\.io/kemetra-labs/kawalys-bff|registry\.gitlab\.com/qanater-group2/kawalys/images/bff)@sha256:[0-9a-f]{64}'
DIGEST_WEB='(ghcr\.io/kemetra-labs/kawalys-web|registry\.gitlab\.com/qanater-group2/kawalys/images/web)@sha256:[0-9a-f]{64}'
ISO='[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?Z'
LSN='[0-9A-F]{1,8}/[0-9A-F]{1,8}'
# Gate names and fail reasons are the tokens the host scripts (S2, the trust boundary) define; any other is dropped.
GATES='(lock|params|prereqs|host|checkout|preflight|pull|migration_plan|migrate|start|ready|status)'
REASONS='(admin_credentials_present|auto_revert_fired|auto_revert_not_armed|aws_identity_invalid|bff_image_invalid'
REASONS+='|checkout_failed'
REASONS+='|current_digests_invalid|database_ahead_of_release|earlier_auto_revert_armed|fetch_failed'
REASONS+='|github_key_unavailable|github_settings_conflict|github_settings_invalid|head_mismatch'
REASONS+='|host_contract_files_missing|host_contract_invalid|host_tool_missing|lock_busy|migrate_failed'
REASONS+='|migration_file_name_invalid|migration_plan_invalid|migration_plan_mismatch|migrator_env_invalid'
REASONS+='|migrator_env_missing|mode_invalid|not_ready|preflight_failed|pull_failed|release_env_write_failed'
REASONS+='|release_not_on_main|release_sha_invalid|repo_dirty|repo_unreadable|revert_unit_query_failed|rollback_failed'
REASONS+='|rollback_not_ready|site_address_invalid|status_failed|status_output_invalid|too_little_time_left'
REASONS+='|unexpected_error|up_failed|web_image_invalid)'
# BACK-203: the plan's prerequisite check names (KAWALYS_CHECK lines).
CHECKS='(tools|host|revert_unit|repo|release|preflight|github|migrator)'
CONTRACT='^KAWALYS_[A-Z_]+( [a-z_]+=[^ ]*)*$'
ALLOWED=(
  "^KAWALYS_GATE name=$GATES result=(pass|fail)\$"
  "^KAWALYS_CHECK name=$CHECKS result=(pass|fail|skip)\$"
  "^KAWALYS_PLAN bff=($DIGEST_BFF|none) web=($DIGEST_WEB|none) ready=(true|false) agent=(unknown|[0-9]{1,6}(\.[0-9]{1,6}){1,3}) status_image=(current|candidate)\$"
  "^KAWALYS_APPLIED name=[0-9]{4}_[a-z0-9_]{1,80}\.sql\$"
  "^KAWALYS_RESTORE_POINT time=$ISO lsn=$LSN\$"
  "^KAWALYS_MIGRATED count=[0-9]{1,4}\$"
  "^KAWALYS_READY seconds=[0-9]{1,5}\$"
  "^KAWALYS_ROLLED_BACK bff=$DIGEST_BFF web=$DIGEST_WEB\$"
  "^KAWALYS_OWNER_DECISION restore_time=$ISO restore_lsn=$LSN\$"
  "^KAWALYS_FAIL reason=$REASONS\$"
  "^KAWALYS_DONE release=[0-9a-f]{40} outcome=(planned|deployed|rolled_back|refused|owner_decision)\$"
)
keep_line() {
  local line="$1" re
  # 400: a KAWALYS_PLAN line with two GitLab-registry digests is about 330 characters (GHCR ones about 290).
  [[ "${#line}" -le 400 ]] && [[ "$line" =~ $CONTRACT ]] || return 1
  for re in "${ALLOWED[@]}"; do [[ "$line" =~ $re ]] && return 0; done
  return 1
}
filter_output() {
  local line
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    if keep_line "$line"; then printf '%s\n' "$line"; fi
  done
}

# --- BACK-203 A4: the uploaded documents are the ones built from this commit -------------------------------------------
# Before every plan (a deploy runs only after its plan in the same run or pipeline), each document's DEFAULT version must
# be Active and its AWS-reported SHA-256 must equal deploy/pilot/ssm/<name>.yaml in this checkout. A merged host-script
# change that was not uploaded yet refuses here, before anything is sent. Needs ssm:DescribeDocument on both documents
# (read-only). SSM_DOC_DIR exists for the tests.
DOC_DIR="${SSM_DOC_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../../deploy/pilot/ssm" && pwd)}"
if [[ "$DOCUMENT" == KawalysDeployPlan ]]; then
  for doc in KawalysDeployPlan KawalysDeploy; do
    [[ -f "$DOC_DIR/$doc.yaml" ]] || fail "no deploy/pilot/ssm/$doc.yaml in this checkout"
    want="$(sha256sum "$DOC_DIR/$doc.yaml" | cut -d' ' -f1)"
    got="$(aws ssm describe-document --name "$doc" --document-version '$DEFAULT' \
      --query 'Document.[HashType,Hash,Status,DocumentVersion]' --output text 2>/dev/null)" \
      || fail "describe-document $doc failed (AWS error not shown): the plan role needs ssm:DescribeDocument on both documents"
    read -r htype hash status ver <<<"$got"
    [[ "$htype" == Sha256 && "$status" == Active && "$hash" =~ ^[0-9a-f]{64}$ && "$ver" =~ ^[0-9]{1,6}$ ]] \
      || fail "$doc: the default version is not an Active Sha256 document"
    [[ "$hash" == "$want" ]] || fail "$doc default version $ver (sha256 ${hash:0:12}) differs from deploy/pilot/ssm/$doc.yaml \
at this commit (sha256 ${want:0:12}): upload the regenerated documents first (deploy/pilot/ssm/README.md)"
    echo "$doc: default version $ver matches this commit"
  done
fi

# --- one Online node, found by its owner-set tag ------------------------------------------------------------------
# DescribeInstanceInformation refuses a tag filter mixed with another filter key, so Online is a client-side query.
# AWS CLI errors (account ids, ARNs) go to /dev/null: the public log gets a fixed message, and the node id is not printed.
NODE="$(aws ssm describe-instance-information --filters "Key=tag:${NODE_TAG%%=*},Values=${NODE_TAG#*=}" \
  --query "InstanceInformationList[?PingStatus=='Online'].InstanceId" --output text 2>/dev/null)" \
  || fail "describe-instance-information failed (AWS error not shown; see CloudTrail)"
[[ "$NODE" =~ ^mi-[0-9a-f]{17}$ ]] || fail "no single Online SSM node tagged $NODE_TAG"

CMD="$(aws ssm send-command --instance-ids "$NODE" --document-name "$DOCUMENT" --document-version '$DEFAULT' \
  --parameters "file://$PARAMS" --timeout-seconds 600 --comment "deploy-kawalys run $RUN_ID" \
  --query Command.CommandId --output text 2>/dev/null)" || fail "send-command was refused (AWS error not shown; see CloudTrail)"
[[ "$CMD" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || fail "no command ID"
echo "$DOCUMENT: command $CMD sent to the tagged node"

# --- poll until a terminal status or the deadline ------------------------------------------------------------------
DEADLINE=$(($(date +%s) + LIMIT))
while :; do
  STATUS="$(aws ssm get-command-invocation --command-id "$CMD" --instance-id "$NODE" \
    --query Status --output text 2>/dev/null || echo Pending)"
  case "$STATUS" in Success | Failed | Cancelled | TimedOut | Undeliverable | Terminated) break ;; *) ;; esac
  [[ "$(date +%s)" -lt "$DEADLINE" ]] || break
  sleep "$INTERVAL"
done
[[ "$STATUS" =~ ^[A-Za-z]{1,20}$ ]] || STATUS=Unknown
echo "$STATUS" >"$LIVE/status"

aws ssm get-command-invocation --command-id "$CMD" --instance-id "$NODE" \
  --query StandardOutputContent --output text 2>/dev/null | filter_output >"$LIVE/lines" || true
cat "$LIVE/lines"

# BACK-203: a plan that found missing prerequisites names all of them, so one dry run lists everything to fix.
if [[ "$EXPECT_OUTCOME" == planned ]] && grep -qE '^KAWALYS_CHECK name=[a-z_]+ result=fail$' "$LIVE/lines"; then
  fail "host prerequisites failed: $(sed -nE 's/^KAWALYS_FAIL reason=([a-z_]+)$/\1/p' "$LIVE/lines" | sort -u | tr '\n' ' ')(see the job summary)"
fi
case "$STATUS" in
  Success) ;;
  Failed | Cancelled | TimedOut | Undeliverable | Terminated) fail "the document ended $STATUS" ;;
  *) fail "in_doubt: the command was still $STATUS when polling stopped; the host may still be changing (check the node log)" ;;
esac
LAST="$(tail -n 1 "$LIVE/lines")"
[[ "$LAST" == "KAWALYS_DONE release=$RELEASE_SHA outcome=$EXPECT_OUTCOME" ]] \
  || fail "the document did not end with KAWALYS_DONE release=$RELEASE_SHA outcome=$EXPECT_OUTCOME"
# A failed gate fails the run even when the document still ends planned (the plan job is the read-only check).
! grep -qE '^KAWALYS_GATE name=[a-z_]+ result=fail$' "$LIVE/lines" || fail "a host gate failed"
# A plan must report the host's current state in exactly one KAWALYS_PLAN line: a line the filter dropped (an
# unexpected token) must fail the plan, not leave the ledger without its current digests.
if [[ "$EXPECT_OUTCOME" == planned ]]; then
  [[ "$(grep -c '^KAWALYS_PLAN ' "$LIVE/lines" || true)" == 1 ]] || fail "the plan did not report exactly one KAWALYS_PLAN line"
fi
: >"$LIVE/ok"

#!/usr/bin/env bash
# Tests for kawalys-ssm-run.sh (BACK-174 S3) with a fake `aws` first on PATH: no AWS call is made.
# Covers node lookup, the send, the poll, the strict output filter (non-contract and secret-looking lines never reach
# the log) and the completion rule (KAWALYS_DONE last, this release, the outcome the job expects).
# Usage: bash .github/scripts/test-kawalys-ssm-run.sh   (exit 0 = all cases pass)
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN="$HERE/kawalys-ssm-run.sh"
export DOCS="$HERE/../../deploy/pilot/ssm"
PASS=0
FAIL=0
ok() { PASS=$((PASS + 1)); }
bad() { FAIL=$((FAIL + 1)); echo "FAIL: $*" >&2; }

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"
# The fake aws answers from files in $FAKE: node, status, stdout. It records every call in $FAKE/calls.
cat >"$TMP/bin/aws" <<'EOF'
#!/usr/bin/env bash
echo "$*" >>"$FAKE/calls"
case "$*" in
  *describe-instance-information*)
    if [[ -f "$FAKE/describe_fail" ]]; then echo "LEAKED-ERR arn:aws:iam::123456789012:role/x" >&2; exit 254; fi
    cat "$FAKE/node" ;;
  *send-command*)
    if [[ -f "$FAKE/send_fail" ]]; then echo "LEAKED-ERR AccessDenied arn:aws:ssm:eu-central-1:123456789012:x" >&2; exit 254; fi
    echo 0123abcd-0123-4567-89ab-0123456789ab ;;
  *describe-document*)
    # BACK-203 A4: the default version's hash; by default the committed file's, so it matches.
    [[ -f "$FAKE/doc_describe_fail" ]] && { echo "LEAKED-ERR AccessDenied" >&2; exit 254; }
    name="$(sed -E 's/.*--name ([A-Za-z]+) .*/\1/' <<<"$*")"
    hash="$(sha256sum "$DOCS/$name.yaml" | cut -d' ' -f1)"
    [[ -f "$FAKE/doc_stale_$name" ]] && hash="$(printf '0%.0s' {1..64})"
    status=Active; [[ -f "$FAKE/doc_inactive" ]] && status=Updating
    printf 'Sha256\t%s\t%s\t3\n' "$hash" "$status" ;;
  *"--query Status"*) cat "$FAKE/status" ;;
  *StandardOutputContent*) cat "$FAKE/stdout" ;;
  *) exit 9 ;;
esac
EOF
chmod +x "$TMP/bin/aws"

SHA=0123456789abcdef0123456789abcdef01234567
OTHER=89abcdef0123456789abcdef0123456789abcdef
BFF="ghcr.io/kemetra-labs/kawalys-bff@sha256:$(printf 'a%.0s' {1..64})"
WEB="ghcr.io/kemetra-labs/kawalys-web@sha256:$(printf 'b%.0s' {1..64})"
# BACK-221: this GitLab project's registry is accepted per slot; GL_WEB in the bff slot is not.
GL_BFF="registry.gitlab.com/qanater-group2/kawalys/images/bff@sha256:$(printf 'c%.0s' {1..64})"
GL_WEB="registry.gitlab.com/qanater-group2/kawalys/images/web@sha256:$(printf 'd%.0s' {1..64})"
GOOD_PLAN="KAWALYS_GATE name=checkout result=pass
KAWALYS_PLAN bff=$BFF web=$WEB ready=true agent=3.3.2746.0 status_image=current
KAWALYS_APPLIED name=0001_init.sql
KAWALYS_APPLIED name=0007_evidence_access_log.sql
KAWALYS_RESTORE_POINT time=2026-11-29T10:00:00Z lsn=0/16B3748
KAWALYS_DONE release=$SHA outcome=planned"
NOISE="docker compose pull: Pulling bff ... done
KAWALYS_FAIL reason=postgresql://kawalys_migrator:hunter2@db.example/kawalys
KAWALYS_GATE name=checkout result=pass password=hunter2
KAWALYS_PLAN bff=ghcr.io/evil/x@sha256:00 web=$WEB ready=true agent=3.3.2746.0 status_image=current
KAWALYS_PLAN bff=registry.gitlab.com/other-group/kawalys/images/bff@sha256:$(printf 'c%.0s' {1..64}) web=$WEB ready=true agent=3.3.2746.0 status_image=current
KAWALYS_PLAN bff=$GL_WEB web=$WEB ready=true agent=3.3.2746.0 status_image=current
KAWALYS_PLAN bff=$BFF web=$WEB ready=true agent=3.3.2746.0 status_image=other
KAWALYS_SECRET value=abc
KAWALYS_APPLIED name=../../etc/shadow
  KAWALYS_READY seconds=3
KAWALYS_READY seconds=3 token=ghp_abc
::add-mask::x
KAWALYS_DONE release=$SHA outcome=planned extra=1"

# run_case <want: ok|fail> <case> <status> <stdout> [VAR=value ...]   sets $OUT (combined output) and $LIVE
run_case() {
  local want="$1" name="$2" status="$3" stdout="$4" code; shift 4
  export FAKE="$TMP/fake-$PASS-$FAIL"; rm -rf "$FAKE"; mkdir -p "$FAKE"
  LIVE="$FAKE/live"
  echo "mi-0123456789abcdef0" >"$FAKE/node"
  echo "$status" >"$FAKE/status"
  printf '%s\n' "$stdout" >"$FAKE/stdout"
  echo '{"ReleaseSha":["'"$SHA"'"]}' >"$FAKE/params.json"
  OUT="$(env PATH="$TMP/bin:$PATH" DOCUMENT=KawalysDeployPlan NODE_TAG=Role=kawalys-pilot PARAMS="$FAKE/params.json" \
    RELEASE_SHA="$SHA" EXPECT_OUTCOME=planned LIMIT=5 INTERVAL=0 LIVE="$LIVE" RUN_ID=42 "$@" bash "$RUN" 2>&1)"
  code=$?
  if [[ "$want" == ok ]]; then
    [[ "$code" -eq 0 && -f "$LIVE/ok" ]] && ok || bad "$name: want success, got exit $code: $OUT"
  else
    [[ "$code" -ne 0 && ! -f "$LIVE/ok" && -s "$LIVE/failure.txt" ]] && ok || bad "$name: want failure with failure.txt, got exit $code: $OUT"
  fi
}
no_secret() { # the output and the kept lines never carry what the filter must drop
  local name="$1" f
  for f in hunter2 ghp_abc evil 'etc/shadow' 'KAWALYS_SECRET' 'docker compose' 'add-mask' 'extra=1'; do
    if grep -qF -- "$f" <<<"$OUT" || grep -qF -- "$f" "$LIVE/lines" 2>/dev/null; then bad "$name: '$f' reached the log or the kept lines"; return; fi
  done
  ok
}

# --- success, with noise interleaved -------------------------------------------------------------------------------
MIXED="$(paste -d'\n' <(printf '%s\n' "$GOOD_PLAN" | head -5) <(printf '%s\n' "$NOISE" | head -5))
$(printf '%s\n' "$NOISE" | tail -n +6)
KAWALYS_DONE release=$SHA outcome=planned"
run_case ok "plan success with noise" Success "$MIXED"
no_secret "plan success with noise"
[[ "$(cat "$LIVE/lines")" == "$GOOD_PLAN" ]] && ok || bad "kept lines: want exactly the six contract lines, got: $(cat "$LIVE/lines")"
grep -q 'send-command.*--document-name KawalysDeployPlan' "$FAKE/calls" && ok || bad "send-command did not name KawalysDeployPlan"
grep -q 'describe-instance-information.*Key=tag:Role,Values=kawalys-pilot' "$FAKE/calls" && ok || bad "node not looked up by the configured tag"
[[ "$(cat "$LIVE/status")" == Success ]] && ok || bad "status file: want Success"

run_case ok "deploy success" Success "KAWALYS_GATE name=preflight result=pass
KAWALYS_RESTORE_POINT time=2026-11-29T10:00:00.123Z lsn=1A/FF00
KAWALYS_MIGRATED count=1
KAWALYS_READY seconds=12
KAWALYS_DONE release=$SHA outcome=deployed" DOCUMENT=KawalysDeploy EXPECT_OUTCOME=deployed

# --- completion rule -----------------------------------------------------------------------------------------------
run_case fail "missing DONE" Success "$(printf '%s\n' "$GOOD_PLAN" | head -5)"
no_secret "missing DONE"
run_case fail "DONE not the last kept line" Success "KAWALYS_DONE release=$SHA outcome=planned
KAWALYS_GATE name=ready result=pass"
run_case fail "DONE for another release" Success "KAWALYS_DONE release=$OTHER outcome=planned"
run_case fail "outcome deployed when planned expected" Success "KAWALYS_DONE release=$SHA outcome=deployed"
run_case fail "rolled back" Failed "KAWALYS_FAIL reason=not_ready
KAWALYS_ROLLED_BACK bff=$BFF web=$WEB
KAWALYS_DONE release=$SHA outcome=rolled_back" DOCUMENT=KawalysDeploy EXPECT_OUTCOME=deployed
grep -q '^KAWALYS_ROLLED_BACK ' "$LIVE/lines" && ok || bad "rolled back: the contract lines must still be kept for the ledger"
[[ "$(cat "$LIVE/status")" == Failed ]] && ok || bad "rolled back: status file must say Failed"
run_case fail "DONE but the document did not end Success" Failed "KAWALYS_DONE release=$SHA outcome=planned"
run_case fail "still running at the deadline" InProgress "KAWALYS_GATE name=checkout result=pass" LIMIT=0
grep -q 'in_doubt' "$LIVE/failure.txt" && ok || bad "still running: failure.txt must say in_doubt"

# --- inputs and node lookup (no command is sent) -------------------------------------------------------------------
run_case fail "unknown document" Success "$GOOD_PLAN" DOCUMENT=AWS-RunShellScript
grep -q send-command "$FAKE/calls" 2>/dev/null && bad "unknown document: a command was sent" || ok
run_case fail "malformed node tag" Success "$GOOD_PLAN" NODE_TAG='Role=x,Values=y'
run_case fail "malformed release sha" Success "$GOOD_PLAN" RELEASE_SHA=HEAD
run_case fail "unknown expected outcome" Success "$GOOD_PLAN" EXPECT_OUTCOME=rolled_back
export FAKE="$TMP/two"; rm -rf "$FAKE"; mkdir -p "$FAKE"; printf 'mi-0123456789abcdef0\tmi-0123456789abcdef1\n' >"$FAKE/node"
echo Success >"$FAKE/status"; printf '%s\n' "$GOOD_PLAN" >"$FAKE/stdout"; echo '{}' >"$FAKE/params.json"
env PATH="$TMP/bin:$PATH" DOCUMENT=KawalysDeployPlan NODE_TAG=Role=kawalys-pilot PARAMS="$FAKE/params.json" RELEASE_SHA="$SHA" \
  EXPECT_OUTCOME=planned LIMIT=5 INTERVAL=0 LIVE="$FAKE/live" RUN_ID=42 bash "$RUN" >/dev/null 2>&1 \
  && bad "two Online nodes: want failure" || ok
grep -q send-command "$FAKE/calls" && bad "two Online nodes: a command was sent" || ok
: >"$FAKE/node"; rm -f "$FAKE/calls"
env PATH="$TMP/bin:$PATH" DOCUMENT=KawalysDeployPlan NODE_TAG=Role=kawalys-pilot PARAMS="$FAKE/params.json" RELEASE_SHA="$SHA" \
  EXPECT_OUTCOME=planned LIMIT=5 INTERVAL=0 LIVE="$FAKE/live" RUN_ID=42 bash "$RUN" >/dev/null 2>&1 \
  && bad "no Online node: want failure" || ok

# --- agreed token allowlist (contract S1-S3): other gate names and fail reasons are dropped --------------------------
PLAN_LINE="KAWALYS_PLAN bff=$BFF web=$WEB ready=true agent=3.3.2746.0 status_image=current"
run_case ok "unknown gate name and fail reason dropped" Success "KAWALYS_GATE name=checkout result=pass
KAWALYS_GATE name=made_up result=pass
$PLAN_LINE
KAWALYS_FAIL reason=something_else
KAWALYS_DONE release=$SHA outcome=planned"
[[ "$(cat "$LIVE/lines")" == "KAWALYS_GATE name=checkout result=pass
$PLAN_LINE
KAWALYS_DONE release=$SHA outcome=planned" ]] && ok || bad "allowlist: unknown tokens kept: $(cat "$LIVE/lines")"
for G in lock params prereqs host checkout preflight pull migration_plan migrate start ready status; do
  run_case ok "gate name $G kept" Success "KAWALYS_GATE name=$G result=pass
$PLAN_LINE
KAWALYS_DONE release=$SHA outcome=planned"
done
for R in admin_credentials_present auto_revert_fired auto_revert_not_armed aws_identity_invalid bff_image_invalid checkout_failed \
  current_digests_invalid database_ahead_of_release earlier_auto_revert_armed fetch_failed github_key_unavailable \
  github_settings_conflict github_settings_invalid head_mismatch \
  host_contract_files_missing host_contract_invalid host_tool_missing lock_busy migrate_failed migration_file_name_invalid \
  migration_plan_invalid migration_plan_mismatch migrator_env_invalid migrator_env_missing mode_invalid not_ready \
  preflight_failed pull_failed release_env_write_failed release_not_on_main release_sha_invalid repo_dirty repo_unreadable \
  revert_unit_query_failed rollback_failed rollback_not_ready site_address_invalid status_failed status_output_invalid \
  too_little_time_left unexpected_error up_failed web_image_invalid; do
  run_case fail "fail reason $R" Failed "KAWALYS_FAIL reason=$R
KAWALYS_DONE release=$SHA outcome=refused"
  grep -qx "KAWALYS_FAIL reason=$R" "$LIVE/lines" && ok || bad "fail reason $R was not kept"
done

# --- the filter and the host declare one reason set: deploy/pilot/ssm/README.md is the source of truth ------------------
README_REASONS="$(grep -E '^- Fail reasons: `' "$HERE/../../deploy/pilot/ssm/README.md" | sed -e 's/^- Fail reasons: `//' -e 's/`$//' | tr ' ' '\n' | LC_ALL=C sort)"
FILTER_REASONS="$(sed -n "s/^REASONS+\{0,1\}='\(.*\)'$/\1/p" "$RUN" | tr -d '()' | tr '|' '\n' | sed '/^$/d' | LC_ALL=C sort)"
[[ -n "$README_REASONS" && "$README_REASONS" == "$FILTER_REASONS" ]] && ok \
  || bad "fail reasons differ between ssm/README.md and kawalys-ssm-run.sh: $(diff <(echo "$README_REASONS") <(echo "$FILTER_REASONS") | grep '^[<>]' | tr '\n' ' ')"

# --- the gate and check names too (BACK-203): README is the source of truth for every token set ----------------------
README_FILE="$HERE/../../deploy/pilot/ssm/README.md"
for SET in Gate:GATES Check:CHECKS; do
  LABEL="${SET%%:*}"; VAR="${SET#*:}"
  WANT="$(grep -E "^- $LABEL names: \`" "$README_FILE" | sed -e "s/^- $LABEL names: \`//" -e 's/`$//' | tr ' ' '\n' | LC_ALL=C sort)"
  HAVE="$(sed -n "s/^$VAR='(\(.*\))'\$/\1/p" "$RUN" | tr '|' '\n' | LC_ALL=C sort)"
  [[ -n "$WANT" && "$WANT" == "$HAVE" ]] && ok || bad "${LABEL,,} names differ between ssm/README.md and kawalys-ssm-run.sh: $(diff <(echo "$WANT") <(echo "$HAVE") | grep '^[<>]' | tr '\n' ' ')"
done

# --- BACK-203: the plan's prerequisite checks --------------------------------------------------------------------------
for C in tools host revert_unit repo release preflight github migrator; do
  for RES in pass fail skip; do
    run_case fail "check line $C $RES" Failed "KAWALYS_CHECK name=$C result=$RES
KAWALYS_DONE release=$SHA outcome=refused"
    grep -qx "KAWALYS_CHECK name=$C result=$RES" "$LIVE/lines" && ok || bad "check line $C $RES was not kept"
  done
done
run_case fail "unknown check name or result dropped" Failed "KAWALYS_CHECK name=made_up result=pass
KAWALYS_CHECK name=tools result=maybe
KAWALYS_CHECK name=tools result=pass extra=1
KAWALYS_DONE release=$SHA outcome=refused"
[[ "$(cat "$LIVE/lines")" == "KAWALYS_DONE release=$SHA outcome=refused" ]] && ok || bad "check allowlist kept: $(cat "$LIVE/lines")"
run_case fail "a plan with failed prerequisites names every reason" Failed "KAWALYS_GATE name=params result=pass
KAWALYS_FAIL reason=host_tool_missing
KAWALYS_CHECK name=tools result=fail
KAWALYS_CHECK name=host result=pass
KAWALYS_FAIL reason=github_settings_conflict
KAWALYS_CHECK name=github result=fail
KAWALYS_GATE name=prereqs result=fail
KAWALYS_DONE release=$SHA outcome=refused"
grep -q "host prerequisites failed: github_settings_conflict host_tool_missing" "$LIVE/failure.txt" && ok \
  || bad "the failure does not list every failed prerequisite: $(cat "$LIVE/failure.txt")"

# --- S2 failure sequences: kept for the ledger, never a successful deploy ------------------------------------------
run_case fail "rollback that did not get ready" Failed "KAWALYS_ROLLED_BACK bff=$BFF web=$WEB
KAWALYS_FAIL reason=rollback_not_ready
KAWALYS_DONE release=$SHA outcome=rolled_back" DOCUMENT=KawalysDeploy EXPECT_OUTCOME=deployed
[[ "$(wc -l <"$LIVE/lines")" -eq 3 ]] && ok || bad "rollback_not_ready: all three lines must be kept"
run_case fail "owner_decision without an OWNER_DECISION line" Failed "KAWALYS_FAIL reason=unexpected_error
KAWALYS_DONE release=$SHA outcome=owner_decision" DOCUMENT=KawalysDeploy EXPECT_OUTCOME=deployed
grep -qx "KAWALYS_DONE release=$SHA outcome=owner_decision" "$LIVE/lines" && ok || bad "owner_decision: DONE line not kept"
run_case ok "plan of a host without release.env" Success "KAWALYS_PLAN bff=none web=none ready=false agent=3.3.2746.0 status_image=candidate
KAWALYS_DONE release=$SHA outcome=planned"
grep -q '^KAWALYS_PLAN bff=none web=none ready=false agent=3.3.2746.0 status_image=candidate$' "$LIVE/lines" && ok || bad "bff=none web=none status_image=candidate was not kept"
# BACK-221: a host running GitLab-registry images, and a rollback from them to GHCR ones, keep their lines.
run_case ok "plan with GitLab-registry images" Success "KAWALYS_PLAN bff=$GL_BFF web=$GL_WEB ready=true agent=3.3.2746.0 status_image=current
KAWALYS_DONE release=$SHA outcome=planned"
grep -qx "KAWALYS_PLAN bff=$GL_BFF web=$GL_WEB ready=true agent=3.3.2746.0 status_image=current" "$LIVE/lines" \
  && ok || bad "a GitLab-registry KAWALYS_PLAN line was not kept"
run_case fail "rollback to GHCR images is reported" Failed "KAWALYS_ROLLED_BACK bff=$BFF web=$WEB
KAWALYS_DONE release=$SHA outcome=rolled_back" DOCUMENT=KawalysDeploy EXPECT_OUTCOME=deployed
grep -qx "KAWALYS_ROLLED_BACK bff=$BFF web=$WEB" "$LIVE/lines" && ok || bad "a GHCR rollback line was not kept"

# --- the host reports agent=unknown when the SSM agent is not on the document's PATH (snap install) -----------------
run_case ok "plan with agent=unknown" Success "KAWALYS_PLAN bff=none web=none ready=true agent=unknown status_image=candidate
KAWALYS_DONE release=$SHA outcome=planned"
grep -qx "KAWALYS_PLAN bff=none web=none ready=true agent=unknown status_image=candidate" "$LIVE/lines" \
  && ok || bad "agent=unknown PLAN line was dropped"
run_case fail "agent token other than a version or unknown" Success "KAWALYS_PLAN bff=none web=none ready=true agent=unknownx status_image=candidate
KAWALYS_DONE release=$SHA outcome=planned"

# --- a plan must report exactly one KAWALYS_PLAN line (a dropped line must not pass silently) -----------------------
run_case fail "plan without a KAWALYS_PLAN line" Success "KAWALYS_GATE name=status result=pass
KAWALYS_DONE release=$SHA outcome=planned"

# --- a failed gate fails the plan even when it ends planned ---------------------------------------------------------
run_case fail "plan with a failed gate" Success "KAWALYS_GATE name=checkout result=pass
KAWALYS_GATE name=host result=fail
KAWALYS_DONE release=$SHA outcome=planned"

# --- AWS CLI errors and the node id never reach the log ------------------------------------------------------------
run_case ok "the node id is not printed" Success "$GOOD_PLAN"
grep -qF mi-0123456789abcdef0 <<<"$OUT" && bad "the managed node id reached the log" || ok
export FAKE="$TMP/err"
for MODE in describe_fail send_fail; do
  rm -rf "$FAKE"; mkdir -p "$FAKE"; echo mi-0123456789abcdef0 >"$FAKE/node"; echo Success >"$FAKE/status"
  printf '%s\n' "$GOOD_PLAN" >"$FAKE/stdout"; echo '{}' >"$FAKE/params.json"; : >"$FAKE/$MODE"
  OUT="$(env PATH="$TMP/bin:$PATH" DOCUMENT=KawalysDeployPlan NODE_TAG=Role=kawalys-pilot PARAMS="$FAKE/params.json" RELEASE_SHA="$SHA" \
    EXPECT_OUTCOME=planned LIMIT=5 INTERVAL=0 LIVE="$FAKE/live" RUN_ID=42 bash "$RUN" 2>&1)" && bad "$MODE: want failure" || ok
  grep -qF LEAKED-ERR <<<"$OUT" && bad "$MODE: the AWS CLI error reached the log: $OUT" || ok
  grep -qF LEAKED-ERR "$FAKE/live/failure.txt" && bad "$MODE: the AWS CLI error reached failure.txt" || ok
done

# --- BACK-203 A4: the uploaded documents must match this commit -------------------------------------------------------
run_case ok "plan with both documents matching this commit" Success "$GOOD_PLAN"
grep -q "describe-document --name KawalysDeployPlan --document-version \$DEFAULT" "$FAKE/calls" \
  && grep -q "describe-document --name KawalysDeploy --document-version \$DEFAULT" "$FAKE/calls" && ok \
  || bad "the plan did not check both documents' default versions"
grep -q "KawalysDeploy: default version 3 matches this commit" <<<"$OUT" && ok || bad "no match line for KawalysDeploy"
for D in KawalysDeployPlan KawalysDeploy; do
  export FAKE="$TMP/stale-$D"; rm -rf "$FAKE"; mkdir -p "$FAKE"; LIVE="$FAKE/live"
  echo mi-0123456789abcdef0 >"$FAKE/node"; echo Success >"$FAKE/status"; printf '%s\n' "$GOOD_PLAN" >"$FAKE/stdout"
  echo '{}' >"$FAKE/params.json"; : >"$FAKE/doc_stale_$D"
  OUT="$(env PATH="$TMP/bin:$PATH" DOCUMENT=KawalysDeployPlan NODE_TAG=Role=kawalys-pilot PARAMS="$FAKE/params.json" RELEASE_SHA="$SHA" \
    EXPECT_OUTCOME=planned LIMIT=5 INTERVAL=0 LIVE="$LIVE" RUN_ID=42 bash "$RUN" 2>&1)" && bad "stale $D: want failure" || ok
  grep -q "$D default version 3 (sha256 000000000000) differs from deploy/pilot/ssm/$D.yaml" "$LIVE/failure.txt" && ok \
    || bad "stale $D: failure does not name the document: $(cat "$LIVE/failure.txt" 2>/dev/null)"
  ! grep -q "send-command" "$FAKE/calls" && ok || bad "stale $D: a command was sent"
done
for M in doc_describe_fail doc_inactive; do
  export FAKE="$TMP/$M"; rm -rf "$FAKE"; mkdir -p "$FAKE"; LIVE="$FAKE/live"
  echo mi-0123456789abcdef0 >"$FAKE/node"; echo Success >"$FAKE/status"; printf '%s\n' "$GOOD_PLAN" >"$FAKE/stdout"
  echo '{}' >"$FAKE/params.json"; : >"$FAKE/$M"
  OUT="$(env PATH="$TMP/bin:$PATH" DOCUMENT=KawalysDeployPlan NODE_TAG=Role=kawalys-pilot PARAMS="$FAKE/params.json" RELEASE_SHA="$SHA" \
    EXPECT_OUTCOME=planned LIMIT=5 INTERVAL=0 LIVE="$LIVE" RUN_ID=42 bash "$RUN" 2>&1)" && bad "$M: want failure" || ok
  ! grep -q "send-command" "$FAKE/calls" && ok || bad "$M: a command was sent"
  ! grep -qF LEAKED-ERR <<<"$OUT" && ok || bad "$M: the AWS error reached the log"
done
run_case ok "deploy does not re-check the documents (its plan did, same run)" Success "KAWALYS_GATE name=ready result=pass
KAWALYS_DONE release=$SHA outcome=deployed" DOCUMENT=KawalysDeploy EXPECT_OUTCOME=deployed
! grep -q "describe-document" "$FAKE/calls" && ok || bad "deploy called describe-document"

echo "test-kawalys-ssm-run: $PASS passed, $FAIL failed"
[[ "$FAIL" -eq 0 ]]

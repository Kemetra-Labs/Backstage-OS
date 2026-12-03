# Kawalys SSM documents (BACK-174 S2)

Two SSM Run Command documents let CI deploy the pilot host with one click. Neither ever receives a credential.

Each document embeds `deploy/pilot/host/kawalys-deploy.sh` verbatim. The embedding is deliberate: the host never runs a script from the checkout, so a merged change does nothing on the host until the owner uploads a new document version.

## Documents

| Document | Mode | Effect |
|---|---|---|
| `KawalysDeployPlan` | `plan` | Read-only. First runs every prerequisite check the deploy makes before `up` and reports all of them (BACK-203, below), then reports the current digests and readiness (one probe), then runs `db-admin status` for the applied migrations and a restore point: with the currently deployed image when `release.env` exists, otherwise (bootstrap) with the pulled candidate bff image (`BffImage`). Writes only its log and, at bootstrap, a temp digests file under `/run` (deleted on exit). 900 s timeout. |
| `KawalysDeploy` | `deploy` | Runs these steps in order: flock, validate, `git fetch` and a detached checkout of `ReleaseSha` (which must be on `origin/main`), preflight, `pull`, the planned migration (if any), then `up -d bff web` and the readiness gate. On failure it rolls back, or stops for the owner. |

**Parameters.** Each one is `String`, has a strict `allowedPattern`, and uses `interpolationType: ENV_VAR`, so it reaches the script as `SSM_<name>`; the script re-validates it. ENV_VAR needs SSM Agent 3.3.2746.0 or newer.
- `ReleaseSha` (both documents): `^[0-9a-f]{40}$`
- `BffImage` (both documents, S6): `^(ghcr\.io/kemetra-labs/kawalys-bff|registry\.gitlab\.com/qanater-group2/kawalys/images/bff)@sha256:[0-9a-f]{64}$` (GHCR or this GitLab project's registry, BACK-221)
- `WebImage`: `^(ghcr\.io/kemetra-labs/kawalys-web|registry\.gitlab\.com/qanater-group2/kawalys/images/web)@sha256:[0-9a-f]{64}$`
- `MigrationPlan`: `^(none|additive:[0-9a-f]{64}|risky:[0-9a-f]{64})$`. The hex is the sha256 of the pending migration names, each followed by `\n`, sorted. The host runs additive and risky the same way (restore point, migrate, never reversed); the class is shown before the approval in CI (policy v2, `server/migrations/README.md`). There is no destructive value.

**Output.** Stdout carries only the contract lines below; everything else goes to the root-only `/var/log/kawalys-deploy/`. `KAWALYS_DONE` is always last, and the exit code is 0 only for `planned` or `deployed`.
```
KAWALYS_GATE name=<token> result=pass|fail        KAWALYS_FAIL reason=<token>
KAWALYS_CHECK name=<token> result=pass|fail|skip   (plan only)
KAWALYS_PLAN bff=<ref> web=<ref> ready=true|false agent=<version>|unknown status_image=current|candidate
KAWALYS_APPLIED name=<NNNN_name.sql>              KAWALYS_RESTORE_POINT time=<ISO8601Z> lsn=<X/Y>
KAWALYS_MIGRATED count=<n>                        KAWALYS_READY seconds=<n>
KAWALYS_ROLLED_BACK bff=<ref> web=<ref>           KAWALYS_OWNER_DECISION restore_time=<ISO8601Z> restore_lsn=<X/Y>
KAWALYS_DONE release=<sha> outcome=planned|deployed|rolled_back|refused|owner_decision
```
Token sets: the harness asserts that every emitted token is one of these.
- Gate names: `lock params prereqs host checkout preflight pull migration_plan migrate start ready status`
- Check names: `tools host revert_unit repo release preflight github migrator`
- Fail reasons: `admin_credentials_present auto_revert_fired auto_revert_not_armed aws_identity_invalid bff_image_invalid checkout_failed current_digests_invalid database_ahead_of_release earlier_auto_revert_armed fetch_failed github_key_unavailable github_settings_conflict github_settings_invalid head_mismatch host_contract_files_missing host_contract_invalid host_tool_missing lock_busy migrate_failed migration_file_name_invalid migration_plan_invalid migration_plan_mismatch migrator_env_invalid migrator_env_missing mode_invalid not_ready preflight_failed pull_failed release_env_write_failed release_not_on_main release_sha_invalid repo_dirty repo_unreadable revert_unit_query_failed rollback_failed rollback_not_ready site_address_invalid status_failed status_output_invalid too_little_time_left unexpected_error up_failed web_image_invalid`

Plan mode never ends `planned` after a failed gate: any failed check ends `refused`.

**Prerequisite checks (BACK-203).** Plan runs the same check functions the deploy runs before `up`, but does not stop at the first failure: it prints one `KAWALYS_CHECK` line per check, plus a `KAWALYS_FAIL reason=` line for each failure, then ends `refused` at gate `prereqs` if any failed. One dry run therefore lists every missing prerequisite. A check that depends on a failed one prints `result=skip`.

| Check | Deploy reasons it covers |
|---|---|
| `tools` | `host_tool_missing` (docker, docker compose v2, git, curl, flock, systemd-run, systemctl, sha256sum) |
| `host` | `host_contract_invalid host_contract_files_missing site_address_invalid current_digests_invalid` |
| `revert_unit` | `revert_unit_query_failed earlier_auto_revert_armed` |
| `repo` | `repo_unreadable repo_dirty` |
| `release` | `fetch_failed release_not_on_main` |
| `preflight` | `preflight_failed` (the release's `preflight-deploy.sh`, candidate bff and current web digest) |
| `github` | `github_settings_conflict github_settings_invalid host_tool_missing` (aws) `aws_identity_invalid github_key_unavailable` |
| `migrator` | `admin_credentials_present migrator_env_missing migrator_env_invalid` |

Plan reads the release's `preflight-deploy.sh` and `github-source.env` with `git show <sha>:<path>` after `git fetch` proves the SHA is on `origin/main`. "Read-only" for plan means: no checkout, no change to any file under `/opt/kawalys` or the state directory; `git fetch` only adds objects and moves the remote-tracking refs. When GitHub is on, plan reads the App key from Secrets Manager exactly as the deploy does (owner decision 2026-12-02), keeps it in memory only and drops it at once; it is never passed to any process. Not checked by plan (run-time or deploy-only): `lock_busy`, the web image and migration plan parameters, checkout, pull (except the bootstrap pull), the migration plan match, and the time budget.

Both modes also check that the host's AWS identity is a role session of the managed node (`assumed-role/<role>/mi-...`), never an IAM user or other static keys (`aws_identity_invalid`), before reading the key.

**Failure handling.**
- **Before `up`** (`refused`): the checkout goes back to the previous commit. `release.env` is not touched, because the candidate digests stay in the state directory until `up`.
- **After `up`, with no migration** (`rolled_back`): the previous digests and the previous checkout are restored, then `up -d` runs and readiness is re-checked.
  - A 15-minute `systemd-run` auto-revert covers the script dying mid-run.
  - It shares one atomic `mkdir` claim with the in-script rollback and the cancel step.
  - A new deploy is refused while an earlier revert unit is still active.
- **After a migration** (`owner_decision`): nothing is reverted; the database is never downgraded. Use the printed restore point for a Neon point-in-time restore if needed.

## Host prerequisites (owner, once)
- **`/opt/kawalys/.env.migrator`** (root, 0600) holds exactly one line: `KAWALYS_MIGRATOR_DATABASE_URL=postgresql://kawalys_migrator:...@<direct host>/<db>?sslmode=verify-full`. It is needed by both documents. The URL reaches only the `ops` container, through the environment and never through argv.
- **`.env.pilot` must not set any admin variable to a non-empty value**: `KAWALYS_ADMIN_DATABASE_URL` or any `KAWALYS_ROLE_PASSWORD_*`. Otherwise the run stops with `KAWALYS_FAIL reason=admin_credentials_present`, because db-admin refuses both forms at once.
- **The checkout `/opt/kawalys/repo` must be clean, and should be owned by root.**
  - Every git call runs as root with `-c safe.directory=/opt/kawalys/repo`, set per call, with no global config change.
  - Root's `fetch` and `checkout` leave root-owned objects behind. On a checkout owned by another user, that user's later git commands would then fail.
  - To make the checkout root-owned: `sudo chown -R root:root /opt/kawalys/repo`.
- **`.env.migrator` is needed by every run.** `deploy` always runs `status` with the candidate image and refuses `migration_plan_mismatch` when the pending set (repo migrations at the SHA minus applied, `LC_ALL=C` sorted) differs from the plan. `none` means nothing is pending.
- **Bootstrap (S6):** when `release.env` exists (a one-click deploy ran, so the deployed image has `db-admin status`), `plan` runs `status` with that image and runs no candidate code before the approval (`status_image=current`). Only when there is no `release.env` does it pull the candidate bff image (`BffImage`) and run `status` with it (`status_image=candidate`), so the first plan works on a host still running an image without `db-admin status` (before PR #228). The candidate digests (candidate bff, current web) live only in a 0600 temp file under `/run`, deleted on exit; `release.env` and the state directory are never written. Before any one-click deploy has run there is no `release.env`, and `plan` prints `bff=none web=none`.
- **Re-upload after S6:** the S6 change adds `BffImage` to `KawalysDeployPlan` and `risky:` to `KawalysDeploy`'s `MigrationPlan` pattern. S5 (the first upload) is not done yet; whenever the owner uploads, upload both regenerated documents. A workflow that sends `BffImage` to an older `KawalysDeployPlan` version fails at SSM parameter validation (fail closed).
- **Time budget:** `KawalysDeployPlan` has a 900 s timeout (S3 polls 900 s) and probes readiness once. `KawalysDeploy` has a 1500 s execution timeout, below the 1800 s that S3 polls. With a migration: pull and checks, the restore point, migrate (each statement at most 300 s, each lock wait 5 s), `up` and readiness fit for a one-statement migration (about 770 s); a longer run that SSM stops ends `owner_decision`, never reversed (arithmetic in `kawalys-deploy.sh`). The auto-revert is armed only within 480 s of the start (1500 − 900 − 120 margin); later than that, the run refuses with `too_little_time_left`. Readiness waits up to 40 probes, 3 s apart.
  - An unexpected stop after the start of `up` claims the armed revert, stops its timer and rolls back at once. After a migration it ends `owner_decision` instead.
- **AWS CLI v2 when GitHub is on (BACK-52):** `aws` must be on the clean `PATH` (`/usr/local/bin`, not a snap), and its identity must be the node role session from the hybrid activation. No other AWS credentials go on the host. Plan reports both under check `github`.
- **`agent=` reads `unknown`** when the agent version can be read neither from `amazon-ssm-agent` on the clean `PATH` nor from `snap list amazon-ssm-agent` (BACK-203 fallback; a snap install lives in `/snap/bin`). Only that report field is affected.
- **`/opt/kawalys/release.env`** (0644, digests only) is written by the deploy. Compose reads it as a second `--env-file`.

## Host bootstrap (owner, BACK-203 A3)
`../host/kawalys-host-bootstrap.sh` checks the host-scoped prerequisites above in one run, and can fix the safe ones.
- `check` (the default) is read-only. It prints one `KAWALYS_BOOTSTRAP item=<name> result=ok|fail` line per item and ends with `KAWALYS_BOOTSTRAP_DONE`; exit 0 only when nothing failed. Items: `tools`, `aws_cli`, `state_dir`, `log_dir`, `env_pilot`, `env_migrator`, `env_pilot_admin`, `env_pilot_github`, `env_migrator_lines`, `repo_owner`, `repo_clean`, `revert_unit`.
- `apply` fixes only these, each skipped when already correct (a second `apply` reports `fixed=0`): the state and log directories (created, root, 0700), the two env files (root, 0600; content never changed), and the checkout (`chown -R -P root:root`).
- Everything else is reported for the owner: a missing env file, a non-empty admin variable or any GitHub variable in `.env.pilot` (by name, never by value; remove the line yourself), a wrong number of migrator lines, local changes in the checkout, an armed auto-revert, a missing tool. It never installs software (the AWS CLI keeps its own procedure), never edits or removes a line, never touches git state, Docker or systemd.
- Run it as root with SSM Run Command (`AWS-RunShellScript`, from the owner's admin identity, never a CI role), with the script taken from a reviewed commit on `main` so the checkout is not moved:
  ```bash
  set -euo pipefail
  SHA=<40-hex commit on main>
  G="git -c safe.directory=/opt/kawalys/repo -C /opt/kawalys/repo"
  $G fetch --quiet origin && $G merge-base --is-ancestor "$SHA" origin/main
  $G show "$SHA:deploy/pilot/host/kawalys-host-bootstrap.sh" > /run/kawalys-host-bootstrap.sh
  rc=0; bash /run/kawalys-host-bootstrap.sh check || rc=$?; rm -f /run/kawalys-host-bootstrap.sh; exit $rc
  ```
  Run `check` first, read the output, then run it again with `apply` if the fixes are wanted, then `check` once more.
- Tests: `bash deploy/pilot/host/test-kawalys-host-bootstrap.sh` (no root, no Docker).

## Owner upload (S5; CI can never create or update a document)
1. Regenerate the documents and check them: `bash deploy/pilot/ssm/build-documents.sh --check`. It must print nothing and exit 0. `bash deploy/pilot/host/test-kawalys-deploy.sh` must pass.
2. Create the documents, then for later versions update them and set the new default:
   - Create: `aws ssm create-document --name KawalysDeploy --document-type Command --document-format YAML --content file://deploy/pilot/ssm/KawalysDeploy.yaml`. Do the same for `KawalysDeployPlan`.
   - Later versions: `aws ssm update-document --name KawalysDeploy --content file://... --document-version '$LATEST'`, then `aws ssm update-document-default-version`.
3. Every plan now checks the upload (BACK-203 A4). `kawalys-ssm-run.sh` refuses unless each document's default version is `Active` and has the SHA-256 of the committed YAML. So upload in the same change window as the merge, and give the plan role `ssm:DescribeDocument` on both documents (docs/DEPLOY-KAWALYS.md, section 3).
4. Grant the CI role `ssm:SendCommand` only on these two documents and the tagged pilot instance. Never grant it `AWS-RunShellScript`, a session, or document write access.

## Files
- `build-documents.sh`: generates both YAML files from the script. `--check` fails on drift, and the test harness runs it.
- `../host/kawalys-deploy.sh`: the host script.
- `../host/test-kawalys-deploy.sh`: tests in pure bash with fake `docker`, `git`, `curl`, `flock` and `systemd-run`.

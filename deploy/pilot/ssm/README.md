# Kawalys SSM documents (BACK-174 S2)

Two SSM Run Command documents let CI deploy the pilot host with one click. Neither ever receives a credential.

Each document embeds `deploy/pilot/host/kawalys-deploy.sh` verbatim. The embedding is deliberate: the host never runs a script from the checkout, so a merged change does nothing on the host until the owner uploads a new document version.

## Documents

| Document | Mode | Effect |
|---|---|---|
| `KawalysDeployPlan` | `plan` | Read-only. Reports the current digests and readiness (one probe), then runs `db-admin status` for the applied migrations and a restore point: with the currently deployed image when `release.env` exists, otherwise (bootstrap) with the pulled candidate bff image (`BffImage`). Writes only its log and, at bootstrap, a temp digests file under `/run` (deleted on exit). 900 s timeout. |
| `KawalysDeploy` | `deploy` | Runs these steps in order: flock, validate, `git fetch` and a detached checkout of `ReleaseSha` (which must be on `origin/main`), preflight, `pull`, the planned migration (if any), then `up -d bff web` and the readiness gate. On failure it rolls back, or stops for the owner. |

**Parameters.** Each one is `String`, has a strict `allowedPattern`, and uses `interpolationType: ENV_VAR`, so it reaches the script as `SSM_<name>`; the script re-validates it. ENV_VAR needs SSM Agent 3.3.2746.0 or newer.
- `ReleaseSha` (both documents): `^[0-9a-f]{40}$`
- `BffImage` (both documents, S6): `^ghcr\.io/kemetra-labs/kawalys-bff@sha256:[0-9a-f]{64}$`
- `WebImage`: `^ghcr\.io/kemetra-labs/kawalys-web@sha256:[0-9a-f]{64}$`
- `MigrationPlan`: `^(none|additive:[0-9a-f]{64}|risky:[0-9a-f]{64})$`. The hex is the sha256 of the pending migration names, each followed by `\n`, sorted. The host runs additive and risky the same way (restore point, migrate, never reversed); the class is shown before the approval in CI (policy v2, `server/migrations/README.md`). There is no destructive value.

**Output.** Stdout carries only the contract lines below; everything else goes to the root-only `/var/log/kawalys-deploy/`. `KAWALYS_DONE` is always last, and the exit code is 0 only for `planned` or `deployed`.
```
KAWALYS_GATE name=<token> result=pass|fail        KAWALYS_FAIL reason=<token>
KAWALYS_PLAN bff=<ref> web=<ref> ready=true|false agent=<version>|unknown status_image=current|candidate
KAWALYS_APPLIED name=<NNNN_name.sql>              KAWALYS_RESTORE_POINT time=<ISO8601Z> lsn=<X/Y>
KAWALYS_MIGRATED count=<n>                        KAWALYS_READY seconds=<n>
KAWALYS_ROLLED_BACK bff=<ref> web=<ref>           KAWALYS_OWNER_DECISION restore_time=<ISO8601Z> restore_lsn=<X/Y>
KAWALYS_DONE release=<sha> outcome=planned|deployed|rolled_back|refused|owner_decision
```
Token sets: the harness asserts that every emitted token is one of these.
- Gate names: `lock params host checkout preflight pull migration_plan migrate start ready status`
- Fail reasons: `admin_credentials_present auto_revert_fired auto_revert_not_armed bff_image_invalid checkout_failed current_digests_invalid database_ahead_of_release earlier_auto_revert_armed fetch_failed github_key_unavailable github_settings_conflict github_settings_invalid head_mismatch host_contract_files_missing host_contract_invalid host_tool_missing lock_busy migrate_failed migration_file_name_invalid migration_plan_invalid migration_plan_mismatch migrator_env_invalid migrator_env_missing mode_invalid not_ready preflight_failed pull_failed release_env_write_failed release_not_on_main release_sha_invalid repo_dirty repo_unreadable revert_unit_query_failed rollback_failed rollback_not_ready site_address_invalid status_failed status_output_invalid too_little_time_left unexpected_error up_failed web_image_invalid`

Plan mode never ends `planned` after a failed gate: any failed check ends `refused`.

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
- **`agent=` reads `unknown`** when `amazon-ssm-agent` is not on the clean `PATH` (a snap install lives in `/snap/bin`). Only that report field is affected.
- **`/opt/kawalys/release.env`** (0644, digests only) is written by the deploy. Compose reads it as a second `--env-file`.

## Owner upload (S5; CI can never create or update a document)
1. Regenerate the documents and check them: `bash deploy/pilot/ssm/build-documents.sh --check`. It must print nothing and exit 0. `bash deploy/pilot/host/test-kawalys-deploy.sh` must pass.
2. Create the documents, then for later versions update them and set the new default:
   - Create: `aws ssm create-document --name KawalysDeploy --document-type Command --document-format YAML --content file://deploy/pilot/ssm/KawalysDeploy.yaml`. Do the same for `KawalysDeployPlan`.
   - Later versions: `aws ssm update-document --name KawalysDeploy --content file://... --document-version '$LATEST'`, then `aws ssm update-document-default-version`.
3. Grant the CI role `ssm:SendCommand` only on these two documents and the tagged pilot instance. Never grant it `AWS-RunShellScript`, a session, or document write access.

## Files
- `build-documents.sh`: generates both YAML files from the script. `--check` fails on drift, and the test harness runs it.
- `../host/kawalys-deploy.sh`: the host script.
- `../host/test-kawalys-deploy.sh`: tests in pure bash with fake `docker`, `git`, `curl`, `flock` and `systemd-run`.

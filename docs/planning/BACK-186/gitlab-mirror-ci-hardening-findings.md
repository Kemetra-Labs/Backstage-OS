# BACK-186 (GL-A01): GitLab mirror and CI configuration, findings

Parent: BACK-185. Read-only reconciliation done 2026-11-29 (about 16:45 Africa/Cairo). The audit phase changed nothing. The owner-approved GitLab changes made afterwards are under "Applied" below. GitHub and AWS were never touched.

## Source identity

| Item | Value |
|---|---|
| GitLab project | `qanater-group2/Backstage-OS`, id `89623748`, private, created 2026-11-29T12:15Z |
| GitLab group | `qanater-group2`, id `148952866`, private, top level |
| Canonical source | GitHub `Kemetra-Labs/Backstage-OS` `main` |
| GitLab `main` | `12bcc70c54cff4702341a5a77aa10452c75b9cec`, identical to GitHub `origin/main` at reconciliation time |
| Config branch | `gitlab-security-baseline` at `88f630220673594b2885e44873a109afd48e9f7e`. Two commits on top of `be91fc2` (an older `main` commit), adding `.gitlab-ci.yml` (manual or API baseline) and `gitlab-security-continuous.yml` (continuous) |
| CI config path | `gitlab-security-continuous.yml@qanater-group2/Backstage-OS:gitlab-security-baseline` |
| Reader identity | GitLab user `Qanater` (id 44950184, Owner), through `glab api` GET calls and the GitLab MCP. |

Evidence method: GitLab REST GET only (`projects/:id`, `protected_branches`, `protected_tags`, `remote_mirrors`, `mirror/pull`, `job_token_scope`, `job_token_scope/allowlist`, `job_token_scope/groups_allowlist`, `runners`, `push_rule`, `deploy_keys`, `deploy_tokens`, `access_tokens`, `variables`, `hooks`, `members/all`, `approval_rules`, group equivalents). Raw responses stayed in the session scratchpad and are not committed. The credential in the pull-mirror URL is redacted below and was never printed.

## Findings and disposition

| # | Area | Evidence (redacted) | Risk | Disposition |
|---|---|---|---|---|
| F1 | **Config branch is unprotected** | `protected_branches` lists only `main`. `gitlab-security-baseline` reports `protected=false`. The project reads its CI config from that branch. Note: `developers_can_push=false` on an unprotected branch does not mean Developers can't push. It only describes protected-branch rules, so on this branch any Developer+ member can push. | **High (in principle).** Anyone with Developer access can change what runs on every mirrored `main` commit. Today that is the Owner and the `duo-code-review-qanater-group` bot (Developer, 30). Those pipelines run as `Qanater` (Owner, the mirror user). Mitigation: no CI/CD variables, deploy keys, deploy tokens, project access tokens or webhooks at project or group level, and no AWS trust (F7). | **Fix: H1** (protect the branch) |
| F2 | **Open MR !231 `gitlab-security-baseline` → `main`** | MR !231, state `opened`, author `Qanater`. The baseline `.gitlab-ci.yml` header says not to merge it into the GitHub-mirrored main. | **Medium.** Merging it on GitLab makes GitLab `main` diverge from GitHub. With `mirror_overwrites_diverged_branches=false` the mirror would then stop updating `main`: GitHub stops being reflected and no error shows anywhere outside GitLab. | **Fix: H2** (close the MR without merging) |
| F3 | Mirror direction and scope | `remote_mirrors=[]` (no push mirror to GitHub). Pull mirror: `enabled=true`, `mirror_branch_regex=^main$`, `only_mirror_protected_branches=false`, `mirror_overwrites_diverged_branches=false`, `mirror_trigger_builds=true`, `mirror_user_id=44950184`, `update_status=finished`, `last_error=null`, last success 2026-11-29T14:34:38Z. URL `https://<redacted>@github.com/Kemetra-Labs/Backstage-OS.git`. | Low. GitLab has no configured path that writes to GitHub. Only `main` is pulled, so the mirror can never overwrite the config branch. | **Accept** |
| F4 | GitHub credential inside the pull mirror | Userinfo exists in the mirror URL (redacted). GitLab does not report the token type or scope, and the GitHub MCP is down (expired token), so it was not checked from GitHub either. | **Unknown.** If it is a classic PAT or a write-capable token, GitLab holds a write path to GitHub even with no push mirror. | **Escalate: Q1** (owner checks the token) |
| F5 | Protected `main` on GitLab | Push and merge: Maintainers (40). `allow_force_push=false`. No code-owner approval. Group default protection: Maintainer push and merge, no force push. | Low. The only Maintainer+ is the Owner. A direct push to GitLab `main` would freeze the mirror (F2 effect). | **Accept.** Optional tightening of push to "No one" is listed under H5. It would have to be checked against pull-mirror updates first. |
| F6 | CI job token | `job_token_scope`: `inbound_enabled=true`, `outbound_enabled=false`. Inbound allowlist: only the project itself (89623748). Group allowlist empty. `ci_push_repository_for_job_token_allowed=false`. | Low. Other projects can't use their job tokens here, and jobs can't push with `CI_JOB_TOKEN`. Our understanding is that the outbound flag is GitLab's legacy setting, replaced by the inbound allowlist (unverified against GitLab docs). | **Accept** |
| F7 | Deployment and provider trust | AWS deploy roles trust only `token.actions.githubusercontent.com`, with `sub` pinned to `repo:Kemetra-Labs/Backstage-OS:environment:…` (`.github/scripts/kawalys-oidc-claims.cjs`, `docs/DEPLOY-KAWALYS.md`). GitLab has no CI variables and no deploy tokens. The GitLab `id_token` sub claim is `project_path, ref_type, ref`. | Low. A GitLab job can't assume the deploy roles. Not checked against live AWS IAM, by design (no production access). | **Accept** (repo evidence only) |
| F8 | Runners | 20 runners are visible, all `instance_type` GitLab.com SaaS. There are no project or group runners (the group list is identical). The latest `main` pipeline #3128959638 ran 5 jobs on `saas-linux-small-amd64`. | Low. There is no self-hosted runner to trust or harden. Ephemeral SaaS runners. | **Accept** |
| F9 | Pipeline variables and overrides | `ci_pipeline_variables_minimum_override_role=no_one_allowed`, `restrict_user_defined_variables=true`, `protect_merge_request_pipelines=true`, `ci_separated_caches=true`. | Low | **Accept** |
| F10 | Members and ownership | Project: `Qanater` Owner (50, inherited from the group) and `duo-code-review-qanater-group` Developer (30). Group: `Qanater` Owner only. MR authors `Kemetra_placeholder_*` are GitHub-import placeholder users with no membership. | Bus factor of 1, and the human owner is also the mirror user and the pipeline identity. The Duo bot's Developer role is what makes F1 reachable. | **Accept** for now. Writers are documented below. |
| F11 | Forking and fork pipelines | `forking_access_level=enabled`, `ci_allow_fork_pipelines_to_run_in_parent_project=true`, group `prevent_forking_outside_group=false`. | Low (private project, one human member) | **Optional: H3** |
| F12 | Job visibility | `public_jobs=true` (private project, so this covers members with Guest+ access only) | Low | **Optional: H3** |
| F13 | Secret push protection and push rules | `secret_push_protection_enabled=false`, push rule all empty (`prevent_secrets=false`, `member_check=false`) | Medium in general. For the mirror, though, pull-mirror updates are not pushes, so these protect only direct GitLab pushes. | **Defer** to BACK-188 (A03) and BACK-189 (A04) |
| F14 | Group 2FA | `require_two_factor_authentication=false` | Depends on whether the Owner account has personal 2FA, which the API does not show | **Escalate: Q2** |
| F15 | Imported stale branches | 105 branches. 104 are copies of GitHub branches from the initial import, none protected. The mirror updates only `main`. | Low. The workflow rule runs only on the default branch and the config is external, so these branches start no pipelines. | **Accept.** Optional cleanup is the owner's call (deletion). |
| F16 | Automatic trigger | Pipelines #6 (`e2d54a5`) and #7 (`12bcc70`, id 3128959638; `#` is the per-project number, the id is global) have `source=push` on `main`, created right after mirror updates, and succeeded. | Evidence only. The parent epic said the automatic trigger was not yet demonstrated, and these two pipelines demonstrate it. | **Evidence** |
| F17 | Scanner `allow_failure`, findings | — | — | **Out of scope:** BACK-187 |

## Authorized writers (as of 2026-11-29)

| Asset | Who can write today | Proposed after H1 |
|---|---|---|
| GitLab `main` | Only the pull mirror (as `Qanater`) by design. Maintainers+ could push directly (`Qanater` only). | Unchanged. GitHub `main` is the only source; nobody writes GitLab `main` directly. |
| `gitlab-security-baseline` (CI config) | Any Developer+: `Qanater`, `duo-code-review-qanater-group` | Nobody pushes directly. Changes go by MR, merged by a Maintainer+ (today `Qanater`). Only Maintainers+ can unprotect it, which today means only the Owner (GitLab refused Owner-only, see Applied). |
| Project and CI settings | Owner (`Qanater`) | Unchanged. Configuration owner: Ahmed Shaaban (`Qanater`). |
| GitHub (from GitLab) | None configured (no push mirror). Credential scope unknown (Q1). | Unchanged, pending Q1 |

## Applied 2026-11-29 (owner approved H1, H2 and H4)

| Step | Result |
|---|---|
| H1 | `gitlab-security-baseline` protected (protected-branch id `352472616`): push **No one**, merge **Maintainers**, force push **off**, unprotect **Maintainers**. GitLab refused `unprotect_access_level=50` (Owner) with HTTP 400 "does not have a valid value", so Maintainers (40) was used. The only member at Maintainer or above is the Owner, so the effective writer set is unchanged. |
| H2 | MR !231 closed, not merged (`merged_at=null`). GitLab `main` still `12bcc70c54cff4702341a5a77aa10452c75b9cec`. |
| H4 | At 2026-11-29T14:50:45Z the Owner (`Qanater`, access 50) attempted a direct commit to `gitlab-security-baseline` through `POST projects/89623748/repository/commits`, adding the inert file `back-186-negative-probe.txt` with `[skip ci]`. Response **HTTP 403 "You are not allowed to push into this branch"**. Branch SHA before and after: `88f630220673594b2885e44873a109afd48e9f7e`. The probe file does not exist (404). The test shows that "No one" also binds the Owner, so the Developer-token fallback was not needed. |

The authorized-writers table's "Proposed after H1" column is now the current state.

## Proposed hardening (H1, H2, H4 applied above; H3 and H5 still open)

None of these touch GitHub, deployment or provider authorization. All are GitLab project settings on `qanater-group2/Backstage-OS`.

- **H1. Protect `gitlab-security-baseline`.** Allowed to push: No one. Allowed to merge: Maintainers. Force push: off. Allowed to unprotect: Owners (superseded: applied as Maintainers, see Applied). The CI config can then change only through a reviewed MR into that branch.
- **H2. Close MR !231 without merging.** Its own config file says never to merge it into `main`.
- **H3 (optional, lean).** Set forking to disabled and fork pipelines in the parent project to off. Set `public_jobs` to false.
- **H4. Negative test (the acceptance criterion).** After H1, attempt a direct commit as the Owner to `gitlab-security-baseline` through the API. It must carry a harmless dummy path and `[skip ci]` (`POST projects/89623748/repository/commits`, branch `gitlab-security-baseline`). Expected result: HTTP 403 "You are not allowed to push into this branch". Record the branch SHA before and after; it must stay `88f6302…`. If the commit is unexpectedly accepted, it only adds an inert file. Remove it with a follow-up MR and record the failed test. Fallback if "No one" does not bind the Owner on GitLab.com: repeat with a short-lived Developer-role project access token, revoked right after. That creates an identity, so it needs its own separate yes.
- **H5 (optional, needs a check first).** Set GitLab `main` push to "No one" so that only the mirror writes it. Apply only after confirming that pull-mirror updates still land on a branch with that setting (GitLab docs and one observed mirror cycle). Otherwise keep F5 as is.

Not proposed here: secret push protection and push rules (BACK-188/189), scanner gating (BACK-187), a pipeline execution policy project (BACK-189).

## Open question from the ticket: does a protected ref with policies support an external CI config?

**Yes, for this setup.** GitLab's custom CI config path accepts `file@group/project:ref`. The project already uses it, which keeps every GitLab CI file out of the GitHub-mirrored `main`. GitLab does not require the referenced ref to be protected (observed here: the project ran `main` pipelines from the unprotected config branch). It reads the file from whatever that ref holds when a pipeline is created, and the pipeline then runs with the triggering ref's privileges (`main`, protected). So the control has to be ours: protecting the config branch (H1) makes it a protected ref with documented writers. That is a sound pattern here, because the mirror pulls only `^main$` and can never overwrite the config branch.

Stronger option if config ownership should move out of the code project: GitLab Ultimate **pipeline execution policies**, stored in a separate security-policy project, inject jobs that project members cannot remove. That is the BACK-189 (A04) pilot. Its exact behavior on a pull-mirrored project should be checked against the GitLab docs before relying on it.

## Escalated questions

- **Q1 (owner).** What is the GitHub credential in the pull mirror? It should be a fine-grained token limited to `Kemetra-Labs/Backstage-OS` with Contents read-only and Metadata read-only, with an expiry. If it is a classic PAT or write-capable, rotate it to that. Without this, "the mirror stays read-only from GitHub" is proven only for configuration (no push mirror), not for the credential.
- **Q2 (owner).** Does the `Qanater` account have 2FA? If so, consider requiring it at group level (no effect on the only member). This is the owner's account setting.

## Guardrail statement

The audit used read-only GitLab API calls under the Owner's existing CLI session. The only GitLab writes were H1, H2 and the refused H4 probe, each approved by the owner. No production credentials, no AWS calls, no GitHub calls, no new spend, no merge, no deployment.

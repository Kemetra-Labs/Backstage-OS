# BACK-221 solo-developer operating model and simplified cutover (DRAFT for owner decision, 2026-12-03, rev 3)

Status: **PROPOSED. Nothing here is ratified or authorized.** Rev 3 adds the isolated rehearsal (section 4A) on a throwaway private subgroup `qanater-group2/rehearsal`. **No live resource was changed:** no credential, permission, Jira, Confluence, GitHub or mirror setting on `qanater-group2/Kawalys` (89677826), group 148952866, or any other project (live project read only). This is not a cutover authorization (Constitution D26; BACK-221 "no automatic source switch"). It requests **no D20 exception** as written (section 6). **Scope narrowed 2026-12-03 (owner): the cutover itself is now in `cutover-pack.md`**, which supersedes section 10 here; credential isolation (D3), the group SHA setting, re-authentication and the other hardening are follow-up, not gates; the existing authentication setup stays and MFA is owner-managed. Owner direction 2026-12-03: D1 and D2 approved **in principle** (effective when the amendment in section 7 is posted); D3 and D4 open (section 9).

It revises the pre-cutover readiness plan (M1 to M9) of the archived session "GitLab workflow migration preflight" (`local_d2b9d44e`). Live-API readings credited to it were **observed 2026-12-03 in that session and not re-read here**; re-read each at setup. Product-behaviour claims about GitLab cite docs.gitlab.com (permissions table, protected branches, merge requests API, retrieved 2026-12-03) and are marked UNVERIFIED where the docs did not settle them.

## 1. Model

Lean solo developer, Qanater is the only human. Agent merges are **per-MR** and **explicitly delegated by the owner** (D17 L2). Human approval stays for deployment, security changes and infrastructure changes. Required: 2FA, trusted CI gates, no direct `main` pushes, no unauthorized bypass. No second human account and no mandatory human-only MR approval for ordinary changes.

Controls fall in two classes. Keep them apart in every record.

| Class | Controls | Holds against the agent? |
|---|---|---|
| **A. Bound by GitLab or AWS, whoever holds the token** | Push to `main` = No one (BACK-186 H4: also binds the Owner); no force-push; fork pipelines off; AWS trust conditions; CI fail-closed gate logic; permissions the agent's role lacks (section 2); the group setting "Require a commit SHA on the merge requests API" and the project setting "Require user re-authentication to approve", **against the bot only**: the bot cannot switch either off (403, section 4A) and the platform refuses its unpinned merge (400) and its self-approval (401) | **Yes, against the bot** |
| **B. Procedural** (only the agent's discipline or the harness stops it) | Anything the agent's identity is permitted to do but should not. **Against an Owner token (rehearsed): a protected-environment deployment can be approved with no re-authentication (201); the re-authentication setting can be switched off with one call and the approval then goes through; the SHA setting is one group call away (permissions table, not exercised).** While both settings stay on, an Owner token's unpinned merge is refused (400) and its token-only approval is refused (401), but nothing stops it turning them off | **No** |

The agent's identity decides which controls are class A. That is the whole question below. Section 4A shows the O3 bot is refused every item in class B's last column.

## 2. Agent identity: options compared

"Bypass CI" means merging without the mandatory gate, or removing the gate. Rows marked "doc" come from the GitLab permissions table; a Developer is only able to run protected-branch jobs if allowed to merge or push there, and only able to run a protected-environment deployment if allowed to deploy to that environment.

| | O1. Qanater PAT, `api` | O2. Qanater PAT, `read_api` + `write_repository` | **O3. Project access token, Developer, `api`** | O4. Project access token, Maintainer | O5. No merge credential |
|---|---|---|---|---|---|
| Delegated merge works? | Yes | **No**: merging needs `api`; `main` push is No one | **Yes**, if `main` "Allowed to merge" includes it (doc: merge via MR can be allowed while push stays No one) | Yes | **No**: owner clicks merge (human merge) |
| Bypass CI | Yes: can edit "pipelines must succeed", approval rules, protection; can approve its own gate-removal MR | n/a (cannot merge) | **Not by settings** (Maintainer-only, doc). **Yes by MR**: it can author and merge an MR that edits `.gitlab-ci.yml` unless CODEOWNERS approval is required on those paths (section 3, condition b). **Rehearsed (section 4A):** a head commit with `[skip ci]` (pipeline status `skipped`) does not merge under "pipelines must succeed" with "allow merge on skipped pipeline" off (405, `ci_must_pass`). **Not exercised (docs only):** "Allowed to merge" also lets it create protected branches, so no wildcard protection rule (for example `pilot/*`) may match, since Depot OIDC trusts any protected ref. **Procedural only (class B):** retrying a failed gate job until it goes green (a D13 violation) | Yes (settings) | No |
| Change security settings (protection, approvals, variables, environments, mirror, OIDC) | Yes | No | **No** (doc: Maintainer/Owner only) | Yes | No |
| Deploy | Yes: play `kawalys-plan`/`kawalys-deploy`, approve its own deployment, flip `KAWALYS_RELEASE` | No | **No**: not allowed on the protected environments (owner-only deploy access), not an approver, cannot edit the protected variable, pipeline variable override is `no_one_allowed`. It **can** run non-environment manual jobs on `main` (e.g. the manual Depot image job: spends Depot minutes, publishes a main-SHA image, deploys nothing) and push to the registry path (deploy guide: any Developer can push; the boundary is the artifact chain plus role trust) | Yes | No |
| Second human account? | No | No | No: a **bot user**, non-billable (doc), cannot be removed from or added to other projects | No | No |
| Attribution agent vs human | None (same account) | None | **Yes**: merges and notes show the bot user (audit-event detail UNVERIFIED) | Yes | n/a |
| Matches BACK-221 stop condition "no broad owner tokens" | **Violates** | Complies | **Complies** (not an Owner token) | Violates in spirit (Maintainer, same as the circleci tokens, M3) | Complies |
| Verdict | Reject: it is the broad Owner PAT exception you asked me not to request first | Reject: cannot merge | **Recommend** | Reject | Fallback if O3 conditions are refused |

Project access tokens need Premium or Ultimate and **exclude trial licenses** (doc). The Ultimate subscription is owner-verified to 2027-11-29 and two project tokens already exist, so this is expected to work; confirm at creation. Creating or rotating the token needs Maintainer or Owner, so it is an owner action (set an expiry of 30 days or less). **Rotate, never recreate**: rotation keeps the same bot user; a new token makes a new bot user, which would silently drop a user-specific "Allowed to merge" entry.

## 3. Recommendation: O3, with three conditions

O3 turns most class B into class A. It does so **only if all three hold**; otherwise do not adopt it. Before the mirror flip the bot exists **only on the throwaway rehearsal pair**; (a) and (b) are applied to the live project at flip step 4 and not earlier (a bot merge on a pull-mirrored `main` would make it diverge, and the mirror then silently stops updating it, BACK-186 F2).

- **(a) Merge right to the bot only.** On `main`: "Allowed to merge" = the bot only (rehearsed: the protected-branch API accepts a single user entry with `merge_access_level` 0, and the protection then lists "No one" plus the bot; the fallback of Developers + Maintainers is not needed); "Allowed to push and merge" = No one. If the role is used, remove the existing `duo-code-review-qanater-group` Developer, or it also gains merge right. Required approvals stay **0** (a required approval plus "prevent author approval" would deadlock a solo MR flow). Merge checks: pipelines must succeed and threads resolved (both on today, archived reading). Approval settings, **as rehearsed**: "prevent approval by author" **on** (API `merge_requests_author_approval=false`), so the bot cannot approve its own MR (401 in section 4A; this keeps checkpoint 1's "deny bot self-approval" evidenced); "prevent approvals by users who add commits" **off**, so Qanater can add a fix commit to a bot MR and still approve it (approvals reset on every push). **Consequence:** an MR that Qanater authors on a protected path cannot be approved by Qanater, so protected-path changes are authored by the bot (the normal case) or land through the GitHub PR before the flip. An earlier draft said "prevent approval by author stays off"; that would have allowed the bot's self-approval to be recorded (not rehearsed) and is withdrawn.
- **(b) CODEOWNERS on protected paths.** A new file at **`.gitlab/CODEOWNERS`** (GitLab reads root, `docs/`, then `.gitlab/`, first found wins; GitHub does not read `.gitlab/`, so `@Qanater` is not parsed there; docs-confirmed). It is itself a protected path. It assigns Qanater to the paths the agent may never change alone: `.gitlab-ci.yml`, `.gitlab/**`, `.github/**`, `deploy/**`, `.claude/**`, `server/src/auth/**`, `app/src/live/http.ts`, `app/src/live/session.ts`, `app/src/live/signIn*`, plus `server/src/governance/**` and `server/src/audit/**` if you want them (owner fills in or edits this list; paths without an entry need no approval). Before the flip the file reaches GitLab `main` only through a GitHub PR; it has no effect until Code Owner approval is enabled at flip step 4. Enable "Require approval from Code Owners" on `main`. The bot is never a Code Owner, so it cannot satisfy that rule. This is the human approval for **security and infrastructure changes** that you asked to keep, applied only to those paths. It adds no approval step for ordinary MRs. Not present today (no CODEOWNERS file in the repo). Needs your decision (section 9, D2).
- **(c) Owner credential out of the agent's reach.** The bot's limits are real only if agent sessions cannot act as Qanater. Today they can (`glab` keyring, Git Credential Manager and the claude.ai GitLab connector are all signed in as Qanater). **Isolation findings, tested 2026-12-03 with the existing Qanater setup left in place (no sign-out, nothing changed):**
  - *Environment layer works only for the default path.* `GLAB_CONFIG_DIR` and `GH_CONFIG_DIR` pointed at empty directories, plus `git -c credential.helper=`, make `glab`, `gh` and `git` run with no credential while the variables are set.
  - *It is not a boundary.* Same OS user: with the variables unset, or with a direct call to the keyring or the credential manager, the Qanater and Kemetra credentials are reachable (the credential manager returned a 64-character credential for gitlab.com). Effectiveness verdict: **fails as a boundary**; keep it only as defence in depth.
  - *Account-wide switches rejected.* The claude.ai connector toggle is account-wide (every session), and Claude permission rules can be edited by the same session. Neither is project-scoped.
  - *Mechanisms that would be a real boundary, not done because each changes the machine or the account (owner approval needed):* (i) a **separate Windows user** that runs the agent sessions and holds only the bot token; (ii) a **cloud session** whose environment holds only the bot token (also needs the separate M8 dispatch decision); (iii) a WSL distro with `automount` and `interop` disabled is **not** offered: the app lists no WSL start target, so the agent could not run there. Acceptance test for (i) or (ii), run by the agent after setup: Qanater and Kemetra credentials are not readable (`git credential fill` for gitlab.com and github.com returns nothing; `glab` and `gh` report no login), the bot token works, and the bot is refused the section 4A denials.
  - Until one of them is verified, (c) is **not met**, and the residual in section 6 stands. Residual that stays even then: a browser session you are signed in to and anything else readable by the same OS user.

Also recommended and now **rehearsed**: group setting **"Require a commit SHA on the merge requests API"** (API attribute `require_sha_for_merge`). An API merge without a pinned head SHA gets 400 "SHA must be provided when merging", and it applies to the Owner token as well. Without it the SHA check in section 4 is only the agent's discipline.

**Before the mirror flip** `main` on GitLab is a pull mirror: a bot merge there would diverge from GitHub, so merges stay on GitHub under the existing workflow. Today's GitHub `main` requires only one check, has no push restriction and `enforce_admins=false`; which GitHub identity `gh` uses is UNVERIFIED. The GitHub analogue of O3 is a fine-grained token limited to this one repository with Contents and Pull requests write and no Administration, Actions or secrets scope; whether it still bypasses protection for an admin user is UNVERIFIED, so `enforce_admins` stays on the deferred settings list.

## 4. Per-MR merge protocol (D17 L2, draft envelope)

- **Grantor / recipient:** owner (Qanater) / agent sessions using the O3 bot.
- **Trigger:** the owner says "merge" **in the context of one specific MR that has been shown as reviewed**. No MR in context, more than one MR in context, or a different topic since: ask, do not merge. "Merge on green" is not delegation.
- **Two SHAs, recorded and compared.** When reporting a review, the agent states and records the **reviewed SHA** (MR note: "reviewed at `<sha>`"). On "merge", before acting, it reads the live MR and verifies, all on the **same head SHA**: (1) live head == reviewed SHA; (2) the head pipeline's SHA == that SHA and it is `success` for every mandatory job; (3) no unresolved threads; (4) an independent review is clean at that SHA (author does not review its own change; agent agreement is not proof, D14); (5) the changed-file list touches **no protected path** (those need Qanater's Code Owner approval, section 3b); (6) target is `main` and the MR is mergeable. Any mismatch: stop and report; the word "merge" is void.
- **Execute pinned, on whichever platform holds `main`.** Post the note first ("merging !N / #N at `<sha>` on owner instruction `<UTC time>`"), then merge with the head pinned so the platform refuses if it moved. **GitLab:** merge API `sha=<sha>`. **GitHub (every merge until the flip):** `gh pr merge <N> --match-head-commit <sha>` (flag present in the installed gh 2.89.0) or the REST merge `sha` field. Read back the merged state, merge commit and target SHA, and record them. On failure stop; never retry with a changed SHA.
- **Read the head from the branch, not from the MR.** Rehearsed: right after a push the MR's `sha` field still showed the old head, while the platform correctly refused the old SHA. Read the source branch head (repository API or `git ls-remote`) and the head pipeline's SHA, and require both to equal the recorded SHA.
- **After the merge, until the flip's mirror is trusted:** read the target `main` SHA on both platforms and confirm they match, and that the push mirror is not `failed`. A mismatch is a stop, not a retry.
- **Single-use.** One approval, one MR, one SHA. A new commit voids it.
- **Excluded from delegation (L3, human):** deployment and its approval, cutover, settings, protection, credentials, spend, and the protected paths above.
- **Revocation:** withhold the word, or revoke the bot token. In-flight MRs stay unmerged.
- **Ledger:** chat is approval evidence, not the ledger (D26); the MR note is.

## 4A. Rehearsal evidence (2026-12-03, throwaway pair, nothing live)

Setup: private subgroup `qanater-group2/rehearsal` (149358466); `rehearsal-src` (89814527), the stand-in for GitHub; `rehearsal-kawalys` (89814539), the stand-in for the live project, created as a **pull mirror** of the first, then flipped per section 8. Same group, so the same Ultimate license. Agent bot: project access token, Developer, scope `api`, user 45110971. Mirror bot: Developer, repository scopes only, user 45110932. Tiny CI: a `gate` job that reads `gate.txt`, and a manual no-op `deploy-rehearsal` job in protected environment `rehearsal-pilot` (owner-only deploy, 1 approval; no `id_tokens`, no cloud access). All tokens were revoked at the end (`401` confirmed) and the push mirror removed. MRs !1 to !6 on `rehearsal-kawalys`. **GitLab to GitLab mechanics only; the GitHub side is not proven (section 11).** Early runs of rollback delivery and divergence were invalid (150 s wait too short; a token without `api` scope) and were rerun; only the valid results follow.

| Area | Test (as the agent bot unless stated) | Result |
|---|---|---|
| SHA | Merge without `sha` | 400 "SHA must be provided when merging" |
| SHA | Merge with a wrong SHA | 409 "SHA does not match HEAD of source branch" |
| SHA | Head moved after review (reviewed `dd7b007`, head `eaa72d9`), merge pinned to the old SHA | 409; the MR `sha` field was stale right after the push (section 4) |
| SHA | Green head pipeline for the same SHA, threads resolved, merge pinned to the head | 200, state merged, merged by the bot user, merge commit `284fd9f`; the same SHA appeared on `rehearsal-src` `main`; only `main` was mirrored (no `agent/*` branches) |
| SHA | **Owner token**, no `sha`, on an MR in the same group | 400 (the setting binds the Owner token) |
| Denials | Direct commit to `main` | 403 "not allowed to push into this branch" |
| Denials | Delete `main` protection; edit protection; turn off "pipelines must succeed"; add an approval rule; create a protected variable; edit the protected environment | 403 each |
| Denials | Edit the push mirror | 401 |
| Denials | Create an access token; change the group SHA setting; raise own role to Owner | 400 "User does not have permission"; 403; 403 (role stays Developer) |
| Denials | Pipeline variable override on `main` | 400 "Insufficient permissions to set pipeline variables" (`no_one_allowed`) |
| Denials | Play the manual deploy job (stays `manual`); approve the blocked deployment | 403; 400 "You don't have permission to approve this deployment" (stays `blocked`) |
| Denials | Force-push; fork pipelines | Not exercised as a push; both settings read back off |
| CI gate | `gate.txt` = fail, merge pinned to the correct head | pipeline `failed`; 405, `ci_must_pass` |
| CI gate | Head commit `[skip ci]` | pipeline `skipped`; 405, `ci_must_pass` |
| CODEOWNERS | MR changing `.gitlab-ci.yml` (benign comment), pipeline green; the bot approves its own MR; the bot merges. **Ran with "prevent approval by author" on** (`merge_requests_author_approval=false`), "prevent approvals by committers" off, approvals reset on push | 401; 405, `not_approved` (rule `.gitlab-ci.yml`, type code_owner). With author approval allowed this denial was not tested |
| CODEOWNERS | **Owner token** approves with re-authentication on | 401, 0 approvals (the token alone cannot approve) |
| CODEOWNERS | Re-authentication off, Owner approves, then the bot merges pinned | 201; 200 merged; propagated to the source |
| CODEOWNERS | Ordinary-path MR (!1) | merged with 0 approvals (no extra step for ordinary work) |
| Deploy | **Owner token** plays the deploy job, then approves the deployment | job runs only after the owner's approval; the approval call needed no re-authentication (201). **Class B evidence for D3** |
| Cutover | Same SHA both sides; pull mirror off; `main` push No one, merge bot only, Code Owner approval on; push mirror (protected branches only, keep divergent refs) | all as set; merges propagate |
| Rollback | Remove the bot's merge right, same-SHA check, remove the push mirror, pull mirror on with overwrite diverged off, remove the source push bypass | **Pull FAILED while `main` push was "No one":** `import_error` "You are not allowed to push code to protected branches on this project". After relaxing only the push level to Maintainers it delivered (390 s; latency is minutes, not seconds) |
| Re-flip | Pull off, protections and push mirror back | works, same SHA |
| Divergence | A real out-of-band commit on the source `main` (pushed by the one identity allowed to), then a bot merge on the new `main` | push mirror `failed`, "Some refs have diverged and have not been updated on the remote: refs/heads/main"; the source `main` stayed on the out-of-band commit. Loud and fail-closed; a SHA compare also shows it |

## 5. Constitution reconciliation (conflicts before execution)

| # | Conflict | Status under O3 + (a)(b)(c) |
|---|---|---|
| G1 | BACK-221 checkpoint 1 requires "deny bot self-approval, protected-main writes and production privileges" and "human merge" | **Blocks until you post the amendment** (section 7). I may not edit it (D14). Only "human merge" conflicts. The three denials stay **verbatim** and are now provable against the bot (its approval cannot satisfy Code Owner approval; push to `main` is No one; no protected-environment deploy access). "Human merge" is replaced by per-MR delegation for ordinary MRs; human approval stays on protected paths. |
| G2 | D16: authority at trusted boundaries, not agent instructions alone | **Resolved for settings and deploy** if (c) holds: those are now class A. Residual R1 only (section 6). |
| G3 | D17: agent merge is a reviewed-merge L2 action needing a written envelope | **Does not block** once section 4 is recorded on BACK-221. |
| G4 | `CLAUDE.md` and the 2026-11-28 memory: approval before every merge | **Resolved: per-merge approval.** Both stay unchanged; no standing grant. |
| G5 | Author, reviewer and merger are one operator | Independent review required in section 4(4). Does not block. |
| G6 | GitHub `main`: no push restriction, `enforce_admins=false`; GitLab `main` allows Maintainer push | Deferred settings (section 8); not a conflict. The one authorized bypass after the flip is the push-mirror identity. |
| G7 | BACK-221 stop condition "no broad owner tokens" | **Dissolved**: O3 is not an Owner token. Creating it is still an owner action. |
| G8 | Deploy guide pins `sub` by project path; the AWS review recommends `project_id` and `namespace_id` (the project already moved from 89623748 to 89677826) | Gates deploys only. Decide at AWS setup; condition-key support UNVERIFIED. |
| G9 | Constitution G2 adoption is planning only, execution on hold | Keep "PROPOSED"; separate approvals per D17 and D30. |
| G10 | The requirement "2FA" is not met: the API reports `two_factor_enabled=false` for Qanater (read 2026-12-03; group-level enforcement not checked) | **Blocks the flip** (pre-flip gate 2). Owner action; also confirm the owner has a password or SSO that satisfies "re-authenticate to approve", or protected-path approvals in the UI will not work (UNVERIFIED). |
| G11 | `docs/DEPLOY-KAWALYS-GITLAB.md` section 6 rollback step 3 ("turn the pull mirror back on") omits a precondition found in the rehearsal: a pull mirror cannot update a `main` whose push level is "No one" | Correct the runbook before the flip: relax `main` push to Maintainers (or remove protection) first, then turn the pull mirror on, then wait minutes for delivery. Not edited here (owner approval for runbook changes). |

## 6. Residual risk (no blanket exception)

No D20 exception is requested for class B in general. After O3 and (a)(b)(c) the bot can: merge reviewed, CI-green, non-protected-path MRs; push non-protected branches; open and edit MRs and comments; run non-environment manual jobs on `main` (Depot cost); push to the registry path. Those are the delegated L2 scope or bounded and visible.

**R1, the one named residual:** while Qanater's credential is reachable from an agent session (today the keyring and credential manager; a signed-in browser; same-OS-user secrets), that session can act as Owner. **Rehearsed bounds:** while the two settings stay on, such a session cannot merge without a pinned SHA or approve an MR with a token alone; but it **can** switch either off with one call (re-authentication off rehearsed), **can** approve a deployment (201, no re-authentication) and, by the permissions table, edit protection, variables, environments and the mirror. So R1 is, in practice: deployment approval and settings edits. **If (c) is done and verified, R1 is limited to the browser and same-OS-user secrets.** Only if you choose to accept R1, record this narrow exception (D20 fields, draft, **not approved**):
- Rule: D16 and BACK-221 checkpoint 1. Scope: Owner credential reachability from agent sessions on this machine, Kawalys on GitLab. No other class B.
- Residual risk: a misdirected or compromised agent session could approve a deployment or change a setting as Qanater. Compensating: (c), 2FA, CloudTrail alert on deploy-role `AssumeRoleWithWebIdentity` before any GitLab deploy, Claude Code ask/deny rules on `glab`/`api` calls for job play, deployment approval, protection, variables and the mirror (defence in depth, editable by the same session, not a boundary).
- Expiry: 90 days or at cutover, whichever is first; no automatic renewal. Resolution: second human or credential isolation via a separate OS user retires it. Authority: owner (L3).

## 7. BACK-221 checkpoint 1 amendment (ready to post; the owner posts it, not applied)

> **Amendment proposal, solo operating model (2026-12-03).** Proposed by the agent; **effective only when the owner publishes it** (D14, D30). Checkpoint 1 keeps "deny bot self-approval, protected-main writes and production privileges" **verbatim**. It replaces only the words "human merge" with the following requirements, all of which must be evidenced, none waived as PASS:
> 1. **Agent identity.** One project access token (bot user, Developer role, minimum scope `api`, expiry 30 days or less) is the only credential agent sessions use on GitLab. It is not an Owner token and is not a second human account.
> 2. **Delegated merge.** The agent merges only on the owner's per-MR "merge", recorded on the MR note with the reviewed SHA and the live head SHA, pinned in the merge call, under the section 4 protocol. Merge-on-green is not delegation.
> 3. **Denials proven (negative tests, run as the bot).** Direct push to `main`; force-push; delete a protected branch; edit protected branches, approval rules, variables, environments or the mirror; play `kawalys-plan` or `kawalys-deploy`; approve a deployment; pipeline variable override; the bot approves its own MR on a CODEOWNERS-protected path and that MR is still blocked; an MR on such a path cannot merge without the owner's Code Owner approval; a merge with no SHA, a wrong SHA, or a head that moved is refused; a failing gate, and a head commit with `[skip ci]`, do not merge. Each shows the setting or SHA unchanged. **Evidence:** all of these except force-push were exercised on a throwaway pair on 2026-12-03 (section 4A of the planning document `docs/planning/BACK-221/solo-operating-model.md`); they are **re-run on the live project at flip step 4** and recorded here before the first live bot merge.
> 4. **Human approval retained** for deployment, security changes and infrastructure changes: protected-environment approval and Code Owner approval on protected paths, by Qanater through the web UI.
> 5. **2FA** on Qanater, enforced at the group; the circleci tokens at Maintainer level are revoked or downgraded; "Require a commit SHA on the merge requests API" and "Require user re-authentication to approve" are on; Owner credentials are not reachable from agent sessions (verified by the acceptance test in section 3c), or the narrow R1 exception is recorded with expiry.
> 6. **Changed by owner decision:** ordinary MRs move from human merge to per-MR delegated merge (item 2); human approval is **not** removed for protected paths (item 4). Nothing else in checkpoint 1 is waived. Cloud dispatch remains the separate owner decision (M8).
> 7. **Unchanged:** GitHub stays canonical until the separately approved ADR and cutover; per-product GO/HOLD/NO-GO and deployment authorization remain human (L3).

## 8. Simplified cutover checklist (no configuration changes yet)

**Pre-flip gates (owner, in order)**
1. Decide section 9 (D1 to D4). Post the amendment (section 7) and the envelope (section 4) on BACK-221.
2. 2FA on Qanater with recovery codes saved, then the group requirement (M1).
3. Revoke or downgrade the two `circleci-pipeline-triggers` tokens (M3).
4. Create the O3 bot **on the throwaway pair only**; do (c). (a), (b) and the SHA-required group setting go onto the live project at flip step 4, not before; (b)'s `.gitlab/CODEOWNERS` file lands earlier through a GitHub PR.
5. **Rehearsal: DONE for GitLab to GitLab** (section 4A: flip, rollback, divergence, pinned-SHA bot merge, moved-head refusal). **Still open: the GitHub side** (ruleset bypass for the push-mirror identity), see section 11. Do not call M6 closed until that is proven on a public throwaway GitHub repository (needs your OK to create it).
6. One real-suite MR (selected suites green), then one deliberately failing suite turns the gate red; close unmerged (M7).
7. ADR, per-product GO/HOLD/NO-GO, Claude cloud-dispatch decision, cutover authorized separately (M8, M9).

**The flip (owner-started, at most six steps)**
1. `main` on both sides at the same SHA, no GitHub merges in flight, `KAWALYS_RELEASE=none`.
2. Pull mirror off.
3. Push mirror: protected branches only, divergent refs kept (fails closed, never force-pushes).
4. Create the live O3 bot token; apply `main` rules: push No one, merge per (a), approvals 0, Code Owner approval on, pipelines-must-succeed, threads resolved; set the SHA-required group setting.
5. GitHub: restrict `main` pushes to the push-mirror bypass actor, set `enforce_admins`, stop merging PRs there.
6. Merge a docs-only MR with the bot, confirm the same SHA on GitHub, run a GitHub **Deploy Kawalys** `dry-run`.

**Rollback:** abort if SHAs differ, the mirror errors or a push is rejected; follow `docs/DEPLOY-KAWALYS-GITLAB.md` section 6, with the added precondition from G11 (relax `main` push to Maintainers before the pull mirror goes back on; allow minutes for delivery). No history is rewritten.

**After cutover (not gates):** narrow the two Depot GitHub trust relationships; decide G8; decommission GitHub CI after 30 days without rollback.

## 9. Minimum remaining decisions

| # | Decision | Status and recommendation |
|---|---|---|
| D1 | Adopt a project access token bot (O3) as the agent identity instead of a Qanater PAT. | **Approved in principle (2026-12-03).** Rehearsed: works as designed (section 4A). |
| D2 | Require Qanater's Code Owner approval on protected paths only (section 3b), and confirm the path list. **Side effects:** it adds a new `.gitlab/CODEOWNERS` file via a GitHub PR, and "prevent approval by author" stays **on** (the rehearsed setting; Qanater cannot approve an MR Qanater authored). | **Approved in principle (2026-12-03).** Rehearsed: bot cannot satisfy it, ordinary MRs unaffected. **Still to confirm: the path list** (section 3b). |
| D3 | How to keep Qanater's credentials out of agent reach **without signing out globally and without a security exception** (your constraints). The environment layer was verified **not** to be a boundary (section 3c). | **Open, needs you.** Pick one real boundary: (i) a separate Windows user for agent sessions, or (ii) a cloud session with the bot token only (needs the M8 decision). Recommended: (i) for local work. I cannot verify either without a machine or account change; the acceptance test is written (section 3c). If neither is wanted, section 6 R1 stays and, as you said, no exception is accepted, so protected-environment and settings authority would remain with agent discipline alone. |
| D4 | Post the section 7 amendment on BACK-221. | **Prepared** with the rehearsal evidence. Post it after D3 is decided: item 5 of the amendment ("not reachable") cannot be evidenced before then. You post it, I do not (D14). |

## 10. Shortest path to the live migration

After D3 is decided. Owner-only steps are marked **O**; the rest the agent does under the section 4 protocol.
1. **O:** 2FA on Qanater with recovery codes, then the group requirement; confirm a password or SSO exists for "re-authenticate to approve" (G10).
2. **O:** revoke or downgrade the two `circleci-pipeline-triggers` tokens.
3. **O:** D3 (separate user or cloud session) and the agent runs the acceptance test (section 3c). Skippable only by recording the R1 exception, which you have said not to accept.
4. **O:** post the section 7 amendment and the section 4 envelope on BACK-221 (D4); confirm the CODEOWNERS path list (D2).
5. GitHub PR (merged on GitHub with `--match-head-commit`) adding `.gitlab/CODEOWNERS`; correct runbook section 6 (G11). One real-suite MR with green suites and one with a deliberately failing suite, closed unmerged (M7). Note: BACK-221 says cutover only "after successful parity"; this document keeps M7 as the parity evidence and does not restate the original plan's 10-merge soak. **Confirm that is what you want.**
6. **Only open rehearsal item:** the GitHub side of the push mirror (section 11 list). Needs your OK to create one public throwaway GitHub repository and one deploy key, or you accept a one-time flip with the rollback ready.
7. **O:** ADR, per-product GO/HOLD/NO-GO, cutover authorization (M8, M9). Then the six-step flip in section 8, rerunning the section 4A denials on the live project before the first live bot merge.

Nothing in 1 to 6 changes the live mirror or deploys anything.

## 11. UNVERIFIED (settle before relying on them)

- **GitHub side of the push mirror:** whether a deploy key can be a ruleset bypass actor on a protected `main` (docs list actor type `DeployKey`; Kemetra-Labs is on the GitHub Free plan, where private-repository protection is unavailable and Backstage-OS is public; a live proof needs a public throwaway repository). `gh pr merge --match-head-commit` on GitHub was not exercised.
- Whether an actual force-push is refused for the bot (setting read back off; no push attempted); whether "Allowed to merge" lets the bot create protected branches (docs only).
- Whether the owner's UI approval satisfies re-authentication (password or SSO) on this account.
- Isolation boundary (i) or (ii): untested by design (section 3c).
- Audit-event detail for bot merges. Pull-mirror delivery latency was 6.5 minutes in the rehearsal; the flip's step 6 must wait for it.
- Live state of every archived-session reading and of the live project's mirror and protection settings; re-read at setup (the live project was read only here).

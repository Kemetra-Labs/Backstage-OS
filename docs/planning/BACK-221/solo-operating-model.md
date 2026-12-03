# BACK-221 solo-developer operating model and simplified cutover (DRAFT for owner decision, 2026-12-03, rev 2)

Status: **PROPOSED. Nothing here is executed, ratified or authorized.** No credential, permission, Jira, Confluence or mirror setting was changed. This is not a cutover authorization (Constitution D26; BACK-221 "no automatic source switch"). It requests **no D20 exception** as written (section 6).

It revises the pre-cutover readiness plan (M1 to M9) of the archived session "GitLab workflow migration preflight" (`local_d2b9d44e`). Live-API readings credited to it were **observed 2026-12-03 in that session and not re-read here**; re-read each at setup. Product-behaviour claims about GitLab cite docs.gitlab.com (permissions table, protected branches, merge requests API, retrieved 2026-12-03) and are marked UNVERIFIED where the docs did not settle them.

## 1. Model

Lean solo developer, Qanater is the only human. Agent merges are **per-MR** and **explicitly delegated by the owner** (D17 L2). Human approval stays for deployment, security changes and infrastructure changes. Required: 2FA, trusted CI gates, no direct `main` pushes, no unauthorized bypass. No second human account and no mandatory human-only MR approval for ordinary changes.

Controls fall in two classes. Keep them apart in every record.

| Class | Controls | Holds against the agent? |
|---|---|---|
| **A. Bound by GitLab or AWS, whoever holds the token** | Push to `main` = No one (BACK-186 H4: also binds the Owner); no force-push; fork pipelines off; AWS trust conditions; CI fail-closed gate logic; permissions the agent's role lacks (section 2); group setting "Require a commit SHA on the merge requests API" (UNVERIFIED that it binds an Owner token) | **Yes** |
| **B. Procedural** (only the agent's discipline or the harness stops it) | Anything the agent's identity is permitted to do but should not | **No** |

The agent's identity decides which controls are class A. That is the whole question below.

## 2. Agent identity: options compared

"Bypass CI" means merging without the mandatory gate, or removing the gate. Rows marked "doc" come from the GitLab permissions table; a Developer is only able to run protected-branch jobs if allowed to merge or push there, and only able to run a protected-environment deployment if allowed to deploy to that environment.

| | O1. Qanater PAT, `api` | O2. Qanater PAT, `read_api` + `write_repository` | **O3. Project access token, Developer, `api`** | O4. Project access token, Maintainer | O5. No merge credential |
|---|---|---|---|---|---|
| Delegated merge works? | Yes | **No**: merging needs `api`; `main` push is No one | **Yes**, if `main` "Allowed to merge" includes it (doc: merge via MR can be allowed while push stays No one) | Yes | **No**: owner clicks merge (human merge) |
| Bypass CI | Yes: can edit "pipelines must succeed", approval rules, protection; can approve its own gate-removal MR | n/a (cannot merge) | **Not by settings** (Maintainer-only, doc). **Yes by MR**: it can author and merge an MR that edits `.gitlab-ci.yml` unless CODEOWNERS approval is required on those paths (section 3, condition b). **Checks, not verdicts (UNVERIFIED):** a head commit with `[skip ci]` or an MR with no pipeline must not merge under "pipelines must succeed"; "Allowed to merge" also lets it create protected branches, so no wildcard protection rule (for example `pilot/*`) may match, since Depot OIDC trusts any protected ref. **Procedural only (class B):** retrying a failed gate job until it goes green (a D13 violation) | Yes (settings) | No |
| Change security settings (protection, approvals, variables, environments, mirror, OIDC) | Yes | No | **No** (doc: Maintainer/Owner only) | Yes | No |
| Deploy | Yes: play `kawalys-plan`/`kawalys-deploy`, approve its own deployment, flip `KAWALYS_RELEASE` | No | **No**: not allowed on the protected environments (owner-only deploy access), not an approver, cannot edit the protected variable, pipeline variable override is `no_one_allowed`. It **can** run non-environment manual jobs on `main` (e.g. the manual Depot image job: spends Depot minutes, publishes a main-SHA image, deploys nothing) and push to the registry path (deploy guide: any Developer can push; the boundary is the artifact chain plus role trust) | Yes | No |
| Second human account? | No | No | No: a **bot user**, non-billable (doc), cannot be removed from or added to other projects | No | No |
| Attribution agent vs human | None (same account) | None | **Yes**: merges and notes show the bot user (audit-event detail UNVERIFIED) | Yes | n/a |
| Matches BACK-221 stop condition "no broad owner tokens" | **Violates** | Complies | **Complies** (not an Owner token) | Violates in spirit (Maintainer, same as the circleci tokens, M3) | Complies |
| Verdict | Reject: it is the broad Owner PAT exception you asked me not to request first | Reject: cannot merge | **Recommend** | Reject | Fallback if O3 conditions are refused |

Project access tokens need Premium or Ultimate and **exclude trial licenses** (doc). The Ultimate subscription is owner-verified to 2027-11-29 and two project tokens already exist, so this is expected to work; confirm at creation. Creating or rotating the token needs Maintainer or Owner, so it is an owner action (set an expiry of 30 days or less). **Rotate, never recreate**: rotation keeps the same bot user; a new token makes a new bot user, which would silently drop a user-specific "Allowed to merge" entry.

## 3. Recommendation: O3, with three conditions

O3 turns most class B into class A. It does so **only if all three hold**; otherwise do not adopt it. Before the mirror flip the bot exists **only on the throwaway rehearsal pair**; (a) and (b) are applied to the live project at flip step 4 and not earlier (a bot merge on a pull-mirrored `main` would make it diverge, and the mirror then silently stops updating it, BACK-186 F2).

- **(a) Merge right to the bot only.** On `main`: "Allowed to merge" = the bot (if the UI offers a user entry; UNVERIFIED) or Developers + Maintainers; "Allowed to push and merge" = No one. If the role is used, remove the existing `duo-code-review-qanater-group` Developer, or it also gains merge right. Required approvals stay **0** (a required approval plus "prevent author approval" would deadlock a solo MR flow). Merge checks: pipelines must succeed and threads resolved (both on today, archived reading). The approval settings "prevent approval by author" and "prevent approvals by users who add commits" **stay off**, or Code Owner approval would block Qanater on any protected-path MR they authored or pushed to; the bot is always the author of its own MRs.
- **(b) CODEOWNERS on protected paths.** A new file at **`.gitlab/CODEOWNERS`** (GitLab reads root, `docs/`, then `.gitlab/`, first found wins; GitHub does not read `.gitlab/`, so `@Qanater` is not parsed there; docs-confirmed). It is itself a protected path. It assigns Qanater to the paths the agent may never change alone: `.gitlab-ci.yml`, `.gitlab/**`, `.github/**`, `deploy/**`, `.claude/**`, `server/src/auth/**`, `app/src/live/http.ts`, `app/src/live/session.ts`, `app/src/live/signIn*`, plus `server/src/governance/**` and `server/src/audit/**` if you want them (owner fills in or edits this list; paths without an entry need no approval). Before the flip the file reaches GitLab `main` only through a GitHub PR; it has no effect until Code Owner approval is enabled at flip step 4. Enable "Require approval from Code Owners" on `main`. The bot is never a Code Owner, so it cannot satisfy that rule. This is the human approval for **security and infrastructure changes** that you asked to keep, applied only to those paths. It adds no approval step for ordinary MRs. Not present today (no CODEOWNERS file in the repo). Needs your decision (section 9, D2).
- **(c) Owner credential out of the agent's reach.** The bot's limits are real only if agent sessions cannot act as Qanater. Today they can (archived reading: `glab` keyring, git credential, claude.ai GitLab connector all signed in as Qanater). Close it by signing `glab` and the git credential out of Qanater for this machine, disabling the claude.ai GitLab connector for agent sessions, and having the agent use the bot token only; you act through the web UI. Residual that cannot be closed on one machine: a browser session you are signed in to (Claude in Chrome) and secrets readable by the same OS user. That residual is class B and is the only thing section 6 would cover.

Also recommended: group setting **"Require a commit SHA on the merge requests API"** so an API merge without a pinned head SHA is refused by GitLab (merge endpoint takes `sha`; docs list the 400 "SHA must be provided when merging"). Without it the SHA check in section 4 is only the agent's discipline.

**Before the mirror flip** `main` on GitLab is a pull mirror: a bot merge there would diverge from GitHub, so merges stay on GitHub under the existing workflow. Today's GitHub `main` requires only one check, has no push restriction and `enforce_admins=false`; which GitHub identity `gh` uses is UNVERIFIED. The GitHub analogue of O3 is a fine-grained token limited to this one repository with Contents and Pull requests write and no Administration, Actions or secrets scope; whether it still bypasses protection for an admin user is UNVERIFIED, so `enforce_admins` stays on the deferred settings list.

## 4. Per-MR merge protocol (D17 L2, draft envelope)

- **Grantor / recipient:** owner (Qanater) / agent sessions using the O3 bot.
- **Trigger:** the owner says "merge" **in the context of one specific MR that has been shown as reviewed**. No MR in context, more than one MR in context, or a different topic since: ask, do not merge. "Merge on green" is not delegation.
- **Two SHAs, recorded and compared.** When reporting a review, the agent states and records the **reviewed SHA** (MR note: "reviewed at `<sha>`"). On "merge", before acting, it reads the live MR and verifies, all on the **same head SHA**: (1) live head == reviewed SHA; (2) the head pipeline's SHA == that SHA and it is `success` for every mandatory job; (3) no unresolved threads; (4) an independent review is clean at that SHA (author does not review its own change; agent agreement is not proof, D14); (5) the changed-file list touches **no protected path** (those need Qanater's Code Owner approval, section 3b); (6) target is `main` and the MR is mergeable. Any mismatch: stop and report; the word "merge" is void.
- **Execute pinned, on whichever platform holds `main`.** Post the note first ("merging !N / #N at `<sha>` on owner instruction `<UTC time>`"), then merge with the head pinned so the platform refuses if it moved. **GitLab:** merge API `sha=<sha>`. **GitHub (every merge until the flip):** `gh pr merge <N> --match-head-commit <sha>` (flag present in the installed gh 2.89.0) or the REST merge `sha` field. Read back the merged state, merge commit and target SHA, and record them. On failure stop; never retry with a changed SHA.
- **Single-use.** One approval, one MR, one SHA. A new commit voids it.
- **Excluded from delegation (L3, human):** deployment and its approval, cutover, settings, protection, credentials, spend, and the protected paths above.
- **Revocation:** withhold the word, or revoke the bot token. In-flight MRs stay unmerged.
- **Ledger:** chat is approval evidence, not the ledger (D26); the MR note is.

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

## 6. Residual risk (no blanket exception)

No D20 exception is requested for class B in general. After O3 and (a)(b)(c) the bot can: merge reviewed, CI-green, non-protected-path MRs; push non-protected branches; open and edit MRs and comments; run non-environment manual jobs on `main` (Depot cost); push to the registry path. Those are the delegated L2 scope or bounded and visible.

**R1, the one named residual:** while Qanater's credential is reachable from an agent session (a signed-in browser, same-OS-user secrets), that session can act as Owner, including approving a deployment. **If (c) is done and verified, R1 is limited to the browser and same-OS-user secrets.** Only if you choose to accept R1, record this narrow exception (D20 fields, draft, **not approved**):
- Rule: D16 and BACK-221 checkpoint 1. Scope: Owner credential reachability from agent sessions on this machine, Kawalys on GitLab. No other class B.
- Residual risk: a misdirected or compromised agent session could approve a deployment or change a setting as Qanater. Compensating: (c), 2FA, CloudTrail alert on deploy-role `AssumeRoleWithWebIdentity` before any GitLab deploy, Claude Code ask/deny rules on `glab`/`api` calls for job play, deployment approval, protection, variables and the mirror (defence in depth, editable by the same session, not a boundary).
- Expiry: 90 days or at cutover, whichever is first; no automatic renewal. Resolution: second human or credential isolation via a separate OS user retires it. Authority: owner (L3).

## 7. BACK-221 checkpoint 1 amendment (ready to post; the owner posts it, not applied)

> **Amendment proposal, solo operating model (2026-12-03).** Proposed by the agent; **effective only when the owner publishes it** (D14, D30). Checkpoint 1 keeps "deny bot self-approval, protected-main writes and production privileges" **verbatim**. It replaces only the words "human merge" with the following requirements, all of which must be evidenced, none waived as PASS:
> 1. **Agent identity.** One project access token (bot user, Developer role, minimum scope `api`, expiry 30 days or less) is the only credential agent sessions use on GitLab. It is not an Owner token and is not a second human account.
> 2. **Delegated merge.** The agent merges only on the owner's per-MR "merge", recorded on the MR note with the reviewed SHA and the live head SHA, pinned in the merge call, under the section 4 protocol. Merge-on-green is not delegation.
> 3. **Denials proven (negative tests, run as the bot).** Direct push to `main`; force-push; delete a protected branch; edit protected branches, approval rules, variables, environments or the mirror; play `kawalys-plan` or `kawalys-deploy`; approve a deployment; pipeline variable override; the bot approves its own MR on a CODEOWNERS-protected path and that MR is still blocked; an MR on such a path cannot merge without the owner's Code Owner approval; a merge whose head moved is refused; a head commit with `[skip ci]` or an MR with no pipeline does not merge. Each shows the setting or SHA unchanged.
> 4. **Human approval retained** for deployment, security changes and infrastructure changes: protected-environment approval and Code Owner approval on protected paths, by Qanater through the web UI.
> 5. **2FA** on Qanater, enforced at the group; the circleci tokens at Maintainer level are revoked or downgraded; Owner credentials are not reachable from agent sessions, or the narrow R1 exception is recorded with expiry.
> 6. **Changed by owner decision:** ordinary MRs move from human merge to per-MR delegated merge (item 2); human approval is **not** removed for protected paths (item 4). Nothing else in checkpoint 1 is waived. Cloud dispatch remains the separate owner decision (M8).
> 7. **Unchanged:** GitHub stays canonical until the separately approved ADR and cutover; per-product GO/HOLD/NO-GO and deployment authorization remain human (L3).

## 8. Simplified cutover checklist (no configuration changes yet)

**Pre-flip gates (owner, in order)**
1. Decide section 9 (D1 to D4). Post the amendment (section 7) and the envelope (section 4) on BACK-221.
2. 2FA on Qanater with recovery codes saved, then the group requirement (M1).
3. Revoke or downgrade the two `circleci-pipeline-triggers` tokens (M3).
4. Create the O3 bot **on the throwaway pair only**; do (c). (a), (b) and the SHA-required group setting go onto the live project at flip step 4, not before; (b)'s `.gitlab/CODEOWNERS` file lands earlier through a GitHub PR.
5. Rehearse the flip, a deliberate divergence and rollback on a **throwaway private GitLab and GitHub pair**, including the bot merge with a pinned SHA and a moved-head refusal (M6).
6. One real-suite MR (selected suites green), then one deliberately failing suite turns the gate red; close unmerged (M7).
7. ADR, per-product GO/HOLD/NO-GO, Claude cloud-dispatch decision, cutover authorized separately (M8, M9).

**The flip (owner-started, at most six steps)**
1. `main` on both sides at the same SHA, no GitHub merges in flight, `KAWALYS_RELEASE=none`.
2. Pull mirror off.
3. Push mirror: protected branches only, divergent refs kept (fails closed, never force-pushes).
4. Create the live O3 bot token; apply `main` rules: push No one, merge per (a), approvals 0, Code Owner approval on, pipelines-must-succeed, threads resolved; set the SHA-required group setting.
5. GitHub: restrict `main` pushes to the push-mirror bypass actor, set `enforce_admins`, stop merging PRs there.
6. Merge a docs-only MR with the bot, confirm the same SHA on GitHub, run a GitHub **Deploy Kawalys** `dry-run`.

**Rollback:** abort if SHAs differ, the mirror errors or a push is rejected; follow `docs/DEPLOY-KAWALYS-GITLAB.md` section 6. No history is rewritten.

**After cutover (not gates):** narrow the two Depot GitHub trust relationships; decide G8; decommission GitHub CI after 30 days without rollback.

## 9. Minimum remaining decisions

| # | Decision | Recommendation |
|---|---|---|
| D1 | Adopt a project access token bot (O3) as the agent identity instead of a Qanater PAT. | Yes. It is a non-human, non-billable bot, not an Owner token. |
| D2 | Require Qanater's Code Owner approval on protected paths only (section 3b), and confirm the path list. **Side effects:** it adds a new `.gitlab/CODEOWNERS` file via a GitHub PR, and "prevent approval by author" stays off. | Yes. It is the technical form of "human approval for security and infrastructure" and adds nothing for ordinary MRs. If no, those paths are class B and need the section 6 exception. |
| D3 | Remove Qanater's credentials from agent reach (section 3c), or accept the narrow R1 exception. **Side effect:** signing `glab`, the git credential manager and the claude.ai GitLab connector out of Qanater affects every repository and session on this machine, including your other GitLab projects, not only Kawalys. | Remove them. You use the web UI. |
| D4 | Post the section 7 amendment on BACK-221. | Yes, after D1 to D3. |

## 10. UNVERIFIED (settle before relying on them)

- Whether `main` "Allowed to merge" accepts a single bot user (otherwise role Developers + Maintainers and remove the Duo bot).
- Whether "Require a commit SHA on the merge requests API" binds an Owner token.
- That a Developer bot is refused every action listed in section 7 item 3 on this project (the docs say so; the rehearsal proves it).
- Audit-event detail for bot merges; whether the project tokens' bot users are accepted under the current license (existing tokens suggest yes).
- Which GitHub identity `gh` uses today; GitHub-side 2FA; whether a deploy key can be a ruleset bypass actor (M5).
- Live state of every archived-session reading; re-read at setup.

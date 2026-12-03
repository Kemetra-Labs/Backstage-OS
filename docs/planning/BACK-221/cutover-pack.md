# BACK-221 cutover pack (final draft for the owner's approval gate, 2026-12-03)

Status: **PROPOSED. The live mirror has not been flipped and nothing live was changed** (the live project and GitHub were only read). This pack does **not** claim BACK-221 compliance: section 4 lists what is proven, partial and not run. Evidence is reused from `solo-operating-model.md` section 4A and is not repeated here.

## 1. What blocks the flip (all owner actions; each is a FAIL in `cutover.py preflight` today)

| # | Blocker | What clears it |
|---|---|---|
| B1 | **GitHub PR #284** (BACK-225) is open. | Nothing to merge. It stays open and unmerged; its branch is already on GitLab at the PR head (`1afe3d1e`, checked by preflight P4b). Pass `--ack-open-prs` and run `preserve-prs` after the flip (section 3). |
| B2 | **No `.gitlab/CODEOWNERS` on `main`** (P9). | Merge the PR that carries this pack; it includes the file. Confirm the path list in it first. |
| B3 | **GitHub push token** (P10). | Owner creates it (section 6). |
| B4 | **Governance record.** BACK-221 checkpoint 1 still says "human merge"; the agent may not edit it (D14). | Owner posts the amendment (`solo-operating-model.md` section 7) and chooses the R1 disposition (section 5). Needed before the cutover is authorized (D26), not to run `preflight`. |

Open question, not a blocker: BACK-221 says cutover is "after successful parity". The repo holds no record of the original plan's 10-merge soak. The existing evidence (phase 0 acceptance, WebKit 1,435 of 1,435, the 2026-12-03 rehearsal) plus one real-suite MR is treated as parity. Say so if you want the soak instead.

## 2. Mirror compatibility (GitLab to GitHub)

- **Read only:** GitHub `main` requires the check `Playwright (chromium + webkit)`, `enforce_admins=false`, no push restriction, no rulesets; the repo is public; the Kemetra-Labs org is on the Free plan; no `pilot/depot-oidc` branch exists on GitHub. `pilot/depot-oidc` is 9 ahead and 20 behind `main` on GitLab, so the script mirrors **`main` only** (`mirror_branch_regex ^main$`, `only_protected_branches` off, divergent refs kept) rather than "protected branches", which would create that branch on GitHub.
- **Rehearsed (GitLab to GitLab):** push-mirror propagation, loud divergence with no overwrite, rollback.
- **Not proven against GitHub:** that GitHub accepts the admin token's push past the required check, and `mirror_branch_regex` (Premium feature, not in the rehearsal). **The first sync after the flip is the proof.** The failure mode is safe: a rejected push leaves GitHub unchanged and shows the mirror `failed`. Do not merge on GitLab until `verify` is green.

## 3. Parity and open work (read 2026-12-03)

- `main`: GitHub `94a277b707` equals GitLab `94a277b707`. No tags on either side.
- 29 GitHub branches, all present on GitLab (147 there). Two differ because GitHub history was rewritten (`claude/back156-c2-plans`, `claude/project-thread-n92mgi`). Nothing is lost: GitLab kept its tips, GitHub kept its own, and the main-only push mirror touches neither.
- **PR #284, continuation on GitLab (not forced):** the flip never merges, closes or comments on it. After the flip, `cutover.py preserve-prs --yes` opens one GitLab MR from the PR branch (only if the GitLab branch is at the PR head; otherwise it stops), records the PR URL and head SHA in the MR description, and leaves the GitHub PR untouched. Review and merge the MR on GitLab under the normal rules. **Do not merge #284 on GitHub after the flip**: GitHub `main` would then diverge from GitLab and the mirror would fail. When the MR merges and the mirror delivers, close the GitHub PR with a pointer if GitHub has not marked it merged itself.
- GitLab MRs **!242 to !246** are stale import copies (GitHub #242, #243, #245, #246 merged, #244 closed unmerged). Close them after the flip (section 7, step 3).

## 4. BACK-221 acceptance reconciliation (no compliance claimed)

Source: the BACK-221 text and comments, read 2026-12-03. "Rehearsed" means a throwaway GitLab pair, not the live project.

| Checkpoint | State | Basis and gap |
|---|---|---|
| 1 Claude and repository continuity | **NOT RUN on live. Rehearsed only.** | Rehearsed: pinned-SHA delegated merge, bot self-approval and settings/deployment denials, protected-main writes, CODEOWNERS gate, final sync, rollback and divergence. **Gap:** "human merge" is amended by the owner's post (B4), not by the agent. Cloud dispatch not evidenced. Live protected-main behaviour starts only after the flip. |
| 2 Native GitLab CI/security | **PARTIAL** | Trusted-MR gate negatives rehearsed (failing gate, skipped pipeline, not approved give 405). The full native suite and security jobs on the live project are not re-evidenced in this pack. |
| 3 CircleCI and Depot (optional acceleration) | **PARTIAL, optional** | Not part of the cutover; two `circleci-pipeline-triggers` tokens remain (section 8). |
| 4 Release and evidence continuity | **NOT RUN** | OIDC denials, human-only deploy approval on live, health and rollback, and staging with a synthetic database all wait for deployment setup (`DEPLOY-KAWALYS-GITLAB.md` sections 1 to 5). Owner-setup items such as the OIDC `sub` and `ci_forward_deployment_rollback_allowed` are still open. |
| 5 Integrated decision | **PENDING THE OWNER** | One evidence matrix or ADR, mandatory gates PASS with no waiver counted as PASS, an owner GO, HOLD or NO-GO, and a separate cutover authorization. Nothing here is a GO. No automatic source switch: `flip --yes` runs only on the owner's explicit word. |

Stop conditions from BACK-221 and where this pack stands: no broad owner tokens (the one new token is single-repository, section 6); no mirror disconnect without separate approval (the flip is that approval); rollback preserves new commits and metadata (`rollback` refuses to continue if the SHAs differ and never forces).

## 5. Unresolved security risks (recorded, not mitigated; not compliance)

You chose to keep the current authentication setup and to manage MFA separately.

- **R1 (named residual):** Qanater's `glab` keyring login, Git Credential Manager and the claude.ai GitLab connector are reachable from agent sessions (tested). A session can act as Owner: approve a deployment (rehearsed, no re-authentication), edit protection, variables, environments and the mirror, and switch off the SHA and re-authentication settings. The real boundaries (separate Windows user, cloud session) are not being built.
- **R2:** the GitHub push token sits in the GitLab mirror configuration. Bounded by one repository, Contents only, and an expiry; it can push to GitHub `main` past the required check by design. Revoke it at rollback.
- **R3:** the agent bot token (optional) is a file you hold: Developer, `api`, 30-day expiry, refused every settings and deployment action in the rehearsal. The script creates the file outside the repo, exclusively, and revokes the token if it cannot store it. A repeat `flip` reuses an existing bot but cannot recover its token (rotate by hand). Without the bot, merging stays with Maintainers.
- **R4:** MFA on Qanater is owner-managed (the API read `two_factor_enabled=false` today; recorded as a fact, not gated).
- **R5:** `flip --yes`, `rollback --yes` and `preserve-prs --yes` have never been executed on any project; only their steps were rehearsed and their dry runs run against live.
- **R6:** the first sync to GitHub is unproven (section 2).

**Governance disposition for R1 (B4), your choice:** (a) post the narrow D20 record (draft, **not approved**): rules D16 and BACK-221 checkpoint 1; scope Owner-credential reachability from agent sessions on this machine, Kawalys on GitLab only; compensating controls per-MR delegated merge with a pinned SHA, Code Owner approval on protected paths, protected-environment approval, a CloudTrail alert on deploy-role `AssumeRoleWithWebIdentity` before any GitLab deploy; expiry 90 days or the first GitLab deploy, whichever is first; authority owner (L3). Or (b) decline, in which case the cutover waits for isolation work you have ruled out. The agent cannot choose (a) for you and the Constitution is unchanged.

## 6. Create the GitHub mirror token (owner steps, about two minutes)

You must be an owner of the Kemetra-Labs organization. Never paste the token into chat, the repo or a ticket.

1. Open this pre-filled form (signed in as the account that has admin on `Kemetra-Labs/Backstage-OS`): `https://github.com/settings/personal-access-tokens/new?name=kawalys-gitlab-mirror&description=BACK-221+GitLab+to+GitHub+push+mirror+for+Backstage-OS+only&target_name=Kemetra-Labs&expires_in=90&contents=write`
   Or go by hand: GitHub, your avatar, Settings, Developer settings, Personal access tokens, **Fine-grained tokens**, Generate new token.
2. **Token name** `kawalys-gitlab-mirror`. **Resource owner** `Kemetra-Labs` (not your personal account). **Expiration** 90 days (an org policy may cap it).
3. **Repository access:** *Only select repositories*, then `Kemetra-Labs/Backstage-OS`. Nothing else.
4. **Repository permissions:** *Contents*: **Read and write**. Leave every other permission at *No access* (Metadata read is added automatically). No organization permissions.
5. Generate. Copy the token once. If the page says the token is *pending* organization approval, an org owner approves it under the organization's Settings, Personal access tokens, Pending requests.
6. In your own PowerShell window run the first command in section 7. It asks for the token with hidden input and keeps it only in that window's environment.
7. Run `preflight` (section 7). P10 must show PASS or a WARN about admin: a WARN means the API does not list admin for the token, and whether it can push past the required check is then proven only by the first sync.
8. At rollback or when done, delete the token on the same GitHub page.

## 7. Cutover commands (run by the owner; the agent does not run `--yes` without your explicit go)

`cutover.py` uses your existing `glab` and `gh` logins and adds no credential store. Default is read only; `flip` and `rollback` can be re-run after a partial failure.

```powershell
$s = Read-Host "GitHub fine-grained token" -AsSecureString; $env:KAWALYS_GH_MIRROR_TOKEN = [System.Net.NetworkCredential]::new('', $s).Password
```
```powershell
python docs/planning/BACK-221/cutover.py preflight --ack-open-prs
```
Dry run (prints what it would do, then preflight):
```powershell
python docs/planning/BACK-221/cutover.py flip --ack-open-prs --bot-token-file "$HOME\kawalys-agent-bot.token"
```
**The flip (live, hard to reverse; needs your explicit go):**
```powershell
python docs/planning/BACK-221/cutover.py flip --yes --ack-open-prs --bot-token-file "$HOME\kawalys-agent-bot.token"
```
Omit `--bot-token-file` to keep merging with Maintainers; add `--no-codeowners` only if B2 is not landed. In order: preflight (stops on any FAIL with nothing changed), pull mirror off, bot (Developer, `api`, 30 days; token file must not exist), `main` protected (push No one, no force-push, merge by the bot only, Code Owner approval; the old rule is restored if the new one fails), merge checks (pipeline must succeed, threads resolved, no merge on skipped pipeline, author cannot self-approve), push mirror to GitHub (`main` only), then waits up to 15 minutes for the same SHA on both sides.

Then:
1. Merge one docs-only MR under the per-MR protocol, then run `verify`:
```powershell
python docs/planning/BACK-221/cutover.py verify
```
2. Continue PR #284 on GitLab:
```powershell
python docs/planning/BACK-221/cutover.py preserve-prs --yes
```
3. Close the stale imported MRs:
```powershell
foreach ($n in 242,243,244,245,246) { glab mr close $n -R qanater-group2/Kawalys }
```
4. Run a GitHub **Deploy Kawalys** `dry-run` on a GHCR release (`docs/DEPLOY-KAWALYS-GITLAB.md` section 5, step 2).

**Rollback** (abort if `verify` fails, a push is rejected or the SHAs differ):
```powershell
python docs/planning/BACK-221/cutover.py rollback --yes
```
It relaxes `main` push to Maintainers, refuses to continue if the SHAs differ (no force, GitHub is never overwritten), removes only the GitHub push mirror, turns the pull mirror back on with overwrite off, and waits (about 7 minutes in the rehearsal). Then revoke the GitHub token and the bot token by hand.

## 8. Moved to follow-up (optional hardening, not cutover gates)

Group setting "Require a commit SHA on the merge requests API" (affects every project in the group); "Require re-authentication to approve" (check the owner's password or SSO first); Qanater credential isolation; revoking or downgrading the two `circleci-pipeline-triggers` tokens; a GitHub-side throwaway proof of the push; narrowing the Depot GitHub trust relationships; the AWS `sub` pin; decommissioning GitHub CI after 30 days without rollback. No ticket was created or edited here.

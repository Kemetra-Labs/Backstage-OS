# BACK-119 (VIE-01) preflight: Visual Intelligence Engine

Status: **planning and docs only, ends at an owner approval gate.** Prepared 28 Nov 2026 against `origin/main` `7c9d087`. No code, package, asset, source access, spending or deployment. No Jira or Confluence write.

Evidence tags: **TESTED** (a command was run), **SOURCE-VERIFIED** (read in the named file, ticket or page), **REPORTED** (stated by a record, not re-checked), **NOT RUN**, **UNKNOWN**.

## 1. Workshop and decision provenance (BACK-119 Q1)

**Result: the durable record of the eight VIE workshops and the 55 decisions was not found. It is MISSING, and nothing here reconstructs it.**

| Item | Status | Evidence |
| --- | --- | --- |
| Eight VIE workshop pages (VIE-01..VIE-08) | **MISSING** | No page in Confluence `KMC`/`RETAIL` matched "VIE", "Visual Intelligence Engine", "VIE-08" or "Code Review Room" as a workshop record. The Module Workshop Hub ([83525714](https://rahmaqanater.atlassian.net/wiki/spaces/KMC/pages/83525714)) and the Central Decision Register ([82772030](https://rahmaqanater.atlassian.net/wiki/spaces/KMC/pages/82772030)) were both last edited 22 Nov and list M01..M14 and X-series only. SOURCE-VERIFIED |
| 55 decision IDs | **MISSING** | None listed in either page, nor in BACK-118..126. SOURCE-VERIFIED |
| VIE-08 D05 | **MISSING** | Not found. SOURCE-VERIFIED |
| VIE-08 D06 (multidimensional acceptance) | **Quoted only** | Appears as text in [BACK-125](https://rahmaqanater.atlassian.net/browse/BACK-125). No decision record. SOURCE-VERIFIED |
| VIE-08 D07 (progressive evolution) | **Quoted only** | Appears as text in [BACK-126](https://rahmaqanater.atlassian.net/browse/BACK-126). No decision record. SOURCE-VERIFIED |
| Five strategic recommendations | **MISSING** | Referred to in [BACK-118](https://rahmaqanater.atlassian.net/browse/BACK-118) ("strategy GO, full Software Factory NO-GO for now") without a source link. SOURCE-VERIFIED |
| Statement that approvals exist | REPORTED | BACK-118/119 say approvals are "recorded in owner conversation" and that durable links must be verified, never invented. |

Corroboration: `docs/planning/BACK-184/capability-matrix.md` line 35 and `decision-brief.md` line 61 already record "no durable record in repo or Jira". SOURCE-VERIFIED. The Confluence "Kawalys — Start here" page ([96731192](https://rahmaqanater.atlassian.net/wiki/spaces/KMC/pages/96731192)) sends readers to BACK-119 for the visual-engine preflight and names no workshop page. SOURCE-VERIFIED.

**Custodian question (BACK-119 Q1), for the owner:** who holds the authentic eight-workshop record, and where (a chat export, a local file, a Confluence draft, another space)? If it cannot be produced, say so explicitly. The conversation approvals stay "REPORTED" and BACK-120 may still proceed on Jira text alone only if the owner accepts that, see section 7.

Consequence: every statement below about VIE scope comes from the BACK-118..126 text, not from workshop authority. No ticket in this chain should cite a decision ID until Q1 is answered.

## 2. Current main and deployment state

- `origin/main` is `7c9d087` and this worktree starts there. `7c9d087` descends from the checkpoint `ba2f1ed` named in the tickets. TESTED (`git fetch`, `git merge-base --is-ancestor`).
- Deployed pilot is **release 6**: checkout `0b8300f`, images from run 46144075460, bff `sha256:157b14c3…`, web `sha256:d448dfc9…`, deployed 28 Nov 2026 12:23 UTC, `/api/health` ready. REPORTED (`docs/planning/BACK-117/execution-plan.md` section 12; not re-checked against the host).
- Release 6 contains BACK-131 #173, BACK-127 #174, BACK-172 #178, BACK-148 L/L2 #181, BACK-52 slice A #182 (**inactive**) and the `/sign-in` font fix #183. No migration. REPORTED (same file).
- Still open per that record: the owner's sign-in check on release 6, secret custody (BACK-58 shape, 0600 env file), rotation of two database passwords seen in chat (BACK-128), AWS access still root (BACK-116). REPORTED.
- Jira status today: BACK-52, 49, 51, 64, 117, 128, 131, 172 are **To Do**; BACK-56, 58, 127 are **Done**. SOURCE-VERIFIED (Jira search). Note BACK-131 and BACK-172 are To Do although their first slices are in release 6, so their remaining acceptance is open. REPORTED.
- Nothing connects to GitHub or any provider live. Live mode and the BFF are not yet fed by a real source. REPORTED (BACK-52 text, execution plan).

## 3. Dependency map: BACK-120..126

Chain (hard, Jira "Blocks" links): BACK-119 → 120 → 121 → 122 → 123 → 124 → 125 → 126. SOURCE-VERIFIED. BACK-126 is additionally blocked by BACK-51, 64 and 117; BACK-120 is additionally blocked by BACK-52, 49 and 56.

| Ticket | Hard prerequisites | Soft relations | Can prepare now (no gate) | Activates only later |
| --- | --- | --- | --- | --- |
| **120** VIE-02 real PR evidence path | 119 accepted; BACK-52 (real consented read); BACK-49 (portfolio on real evidence); BACK-56 (done) | BACK-131 consent/revoke policy, BACK-128 custody, BACK-127 sign-in (done), BACK-172 host hardening, BACK-58 (done); BACK-143 optional review/check fields | Contract and negative-test plan for the per-project read (section 5) | Any real GitHub App install, token, repository read |
| **121** VIE-03 Code Review Room | 120 for live proof | BACK-136 architecture explorer (complementary, not required) | Evidence UI on fixtures, visibly labelled fixture, in the existing app | Integrated acceptance with real evidence |
| **122** VIE-04 pure scene model | 121 validated value | none | Pure projection design and tests over authorized records | Nothing live needed; waits on 121 value |
| **123** VIE-05 WebGL2 foundation | 122; explicit dependency approval | Three.js / R3F versions, licences | Dependency and licence review (read-only) | Install, any scene code |
| **124** VIE-06 visual state continuity | 123 | none | Equivalence checklist across 3D/2D/list/Inspector | Everything else |
| **125** VIE-07 quality gate | 124 | CI/Depot reuse | Device, network and workload definition (section 6) | Measurement on real devices |
| **126** VIE-08 next slice planning | 125 accepted | BACK-51, 64, 117 govern rollout only; BACK-103, 142, 164..169 | Capability disposition ledger | Choosing the next Software Factory slice |

Gate summary:
- **Hard for any real-evidence proof (120):** BACK-52 and BACK-49 delivered with a real consented repo; BACK-56 (done). SOURCE-VERIFIED (BACK-120 links).
- **Soft but binding for access (per ticket text):** BACK-131 policy, BACK-128 custody, BACK-172 host hardening before provider access. The ticket calls BACK-51 a later release gate, not a prerequisite to the bounded proof. REPORTED (BACK-120, BACK-52 text).
- **Rollout only (126, any admission of users):** BACK-51, BACK-64, BACK-117. SOURCE-VERIFIED.

## 4. What the repo already gives (reuse map)

Reuse the existing single app. No V3, no parallel app, no new backend, no GPU infrastructure, no assets.

| Need | Existing piece | Evidence |
| --- | --- | --- |
| App shell | `app/src/shell/AppShell.tsx`, `Sidebar.tsx`, `TopBar.tsx` | SOURCE-VERIFIED (listing) |
| Flight Deck | `app/src/screens/AgentFlightDeckLens.tsx`, `app/src/lenses/screens/AgentFlightDeck.tsx` | SOURCE-VERIFIED (listing) |
| Mission Map | `app/src/screens/MissionMap.tsx`, `MissionMapLens.tsx` | SOURCE-VERIFIED (listing) |
| Portfolio and project views | `app/src/screens/Portfolio.tsx`, `Project.tsx`, `portfolio/GitHubReads.tsx` | SOURCE-VERIFIED (listing) |
| Live transport | `app/src/live/http.ts` (only module naming a request API), `reads.ts` | SOURCE-VERIFIED; CLAUDE.md |
| Dependency graph library | `@xyflow/react` 13.0.2, React 19.3.1 | SOURCE-VERIFIED (`app/package.json`) |
| Portfolio API | `server/src/portfolio/portfolio.controller.ts` | SOURCE-VERIFIED |
| Three.js / R3F | **not present** in `app/package.json` | SOURCE-VERIFIED |

Gap found: `app/src/live/reads.ts` exposes `readPortfolio` for `GET /api/portfolio` only. No client function calls `GET /api/portfolio/:projectId`. SOURCE-VERIFIED (grep of `app/src` and `app/src/live/reads.ts`). BACK-121 therefore needs one small client read function through `http.ts` and no new server route. The server returns the bare project object, while `parsePortfolio` (`app/src/api/portfolio.ts` line 139) expects `{ projects: [project] }`, so that function must wrap the response first (SOURCE-VERIFIED, reviewer-confirmed). That is app code and needs its own approval.

Reuse-before-build strategy for the epic: **REFERENCE and ADAPT** existing app code, **BUILD** only the pure projection (BACK-122) and the optional scene (BACK-123, gated). Retail Tower is not a dependency. Remaining risk: no Retail Tower inventory re-read for this preflight (NOT RUN); the policy says not to redo the audit per task.

## 5. One concrete PR-inspection question for the Code Review Room

Question (fixed at preflight, to be confirmed by the owner):

> **For the one consented repository, which open pull requests are there, which are drafts, how long has each gone without an update, and can I trust that the list is complete as of when it was read?**

Answered by `GET /portfolio/:projectId` on the BFF (the browser calls it as `/api/portfolio/:projectId`; the dev proxy strips `/api`, `app/vite.config.ts` line 19, SOURCE-VERIFIED; the production reverse-proxy mapping was not checked, NOT RUN; database mode only, needs a live session and `evidence.read`; an unknown or invisible project is a uniform 404). SOURCE-VERIFIED (`portfolio.controller.ts`).

Fields available per PR item: `evidenceId`, `kind`, `number`, `title`, `state`, `draft`, `updatedAt`, `url`. Per source: `state`, `reason`, `lastReadAt`, and `lists.pullRequests.{state, reason, count, complete}`. SOURCE-VERIFIED (`portfolio.model.ts`).
- "How long without an update" = `lastReadAt` minus `updatedAt`, computed in the client and only when `lastReadAt` is non-null (null means never read); the server does not compute `stale`. SOURCE-VERIFIED (model header comment).
- "Complete" = `lists.pullRequests.complete`: `true` whole list, `false` lower bound (a full page came back), `null` unknown. SOURCE-VERIFIED.
- A failed or never-read source shows `unknown` / `never_read` or the failure, never healthy. SOURCE-VERIFIED.

Explicitly **not answerable** and must render as "unavailable": review status, CI checks, diff, commits, author, merge state beyond `state`. They are not in the payload. SOURCE-VERIFIED. BACK-143 owns any later addition.

## 6. Proposed reference device, network and workload budgets (Q3)

**All figures below are proposals for owner decision. 30 FPS, ≤5 MB and ≤3 s are provisional design targets and are NOT verified; no measurement has been run (NOT RUN).**

| Dimension | Proposal | Status |
| --- | --- | --- |
| Reference device A | The owner's own Windows 11 laptop that runs the app today, in Chromium. Exact CPU/GPU/RAM to be recorded by the owner before any run | UNKNOWN specs |
| Reference device B | One mid-range Android phone chosen by the owner, Chrome. Model to be named by the owner | UNKNOWN |
| Fallback check | The same pages on WebKit (CI already runs chromium + webkit) | REPORTED (CLAUDE.md) |
| Network | Throttled profile of about 9 Mbps down, 170 ms RTT, cold cache, through Cloudflare to the pilot host. Real access path from Egypt is UNKNOWN | provisional |
| Workload | One repo, at most 20 PRs per read (`PAGE_SIZE = 20`, `server/src/connectors/github/github.observer.ts` line 18, SOURCE-VERIFIED), so the list is a single page and `complete` may be false for busy repos; a scene with 20 nodes is a very small workload and says little about larger repos | proposal |
| Frame rate | Median at least 30 FPS over a 60 s scripted interaction on device A; 60 FPS stretch | provisional |
| Transfer | Scene chunk plus assets at most 5 MB transferred (compressed), lazy-loaded, 2D/list fallback does not wait for it | provisional |
| Load | At most 3 s from navigation to an interactive Code Review Room (2D) on cold cache; the scene may arrive later | provisional |
| Always | WebGL2 absent, context loss, reduced motion and an access revoke mid-session all fall back to the 2D/list view | proposal |

Report each as PASS, FAIL, BLOCKED or NOT RUN, per BACK-125. No universal claim is made from these numbers.

## 7. Owner approvals required to begin BACK-120

None of these is granted by this document or by approving the coordination queue.

1. **Accept section 1.** Either supply the workshop record (Q1) or accept that BACK-118..126 text is the only authority and the workshop record stays MISSING.
2. **Accept BACK-119** (this preflight, including the question in section 5 and the budgets in section 6, or amend them) and close it.
3. **Exact repository:** name one repository and its immutable GitHub repository ID (owner/repo alone is not proof). Name the GitHub App and its read-only scopes.
4. **Separate approval for real access:** installation of the App on that repository and handling of its token, after BACK-131 policy and BACK-128 custody are satisfied (and BACK-172 host checks) as BACK-52 requires.
5. **Environment for the proof:** local only, or the deployed release-6 pilot. Real sign-in on the pilot is BACK-127 (Done) but the owner's release-6 sign-in check is still open. REPORTED.
6. **Scope of code:** approval to write the bounded code and PR for BACK-120, including the one client read function noted in section 4. No new route, dependency, schema, auth or CI change.
7. **Spending:** none requested. Confirm none.
8. **Commit, push and PR** for this document and for later work, each separately.

If the owner prefers to wait: BACK-121 can still start on fixtures (section 3), visibly labelled as fixture.

## 8. Exclusions and stop conditions

- No V3, parallel app, new backend, GPU hosting, WebGPU, paid assets, Blender pipeline or dependency installation.
- Stop if a step needs shared schema, auth or evidence-contract changes, or any code before approval.
- This preflight did not read or modify provider access of any kind. NOT RUN: any measurement, any browser run, any CI run.

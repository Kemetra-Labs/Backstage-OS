# BACK-126 (VIE-08) — Software Factory MVP & Personal Alpha Readiness Plan

**Status:** **Read-Only Planning Deliverable (No Implementation, Deployment, or Spend Authorized)**  
**Baseline `origin/main` SHA:** `938c9d2f466014c8009d303d851d2e1453e6e300`  
**Upstream Quality Gate:** [BACK-125 Quality Gate Report](../BACK-125/quality-gate-report.md) (**CONDITIONAL PASS** on Fixture Technical Preview; **BLOCKED** for live PR evidence on `BACK-120`)  
**Date:** 30 Nov 2026 · **Role:** VIE Engineering Lead · **Principle:** *Design for Scale, Build Lean*

> **Provenance Note (`BACK-119 Q1`):** As documented in [BACK-119 preflight](../BACK-119/preflight.md#L7-L25), the durable 8-workshop / 55-decision record remains **MISSING** from the repository, Jira, and Confluence. Progressive evolution (`VIE-08 D07`) is quoted from `BACK-126` Jira text only; no unverified workshop decision IDs are invented here.

---

## 1. Progressive Evolution & Rollout Separation (`VIE-08 D07`)

Kawalys strictly separates operational rollout readiness from optional visual capability and future product horizons:

| Stage | Scope & Surface | Governing Gates | Current State (`938c9d2`) |
| --- | --- | --- | --- |
| **Stage A — Bounded Fixture Technical Preview** | Opt-in WebGL2 Code Review Room (`?scene=webgl2` / `List \| 3D scene` toggle) inside the single React app (`app/src/screens/ReviewRoom.tsx`), consuming only the pure `BACK-122` branded `Scene`. | `BACK-122` (Done), `BACK-123` (Merged PR #240), `BACK-124` (Merged PR #246), `BACK-125` Device A & CI gates (`PASS`). | **READY (Fixture Only).** Default 2D `/review` unchanged. |
| **Stage B — Base Operational Personal Alpha** | Core operational BFF + React live mode (`VITE_KAWALYS_LIVE=1`), Descope owner sign-in (`/sign-in`), portfolio & investigation reads. Independent of the 3D visual engine. | `BACK-51` (To Do), `BACK-64` (In Progress), `BACK-117` (Done), `BACK-52` (In Progress), `BACK-49` (In Progress). | **In Progress / Independent.** Not blocked by VIE. |
| **Stage C — Visual Personal Alpha (Owner-Only)** | Real consented GitHub PR evidence flowing through `GET /api/portfolio/:projectId` into the existing Code Review Room (2D list + optional WebGL2 scene). | `BACK-120` (To Do) + `BACK-52`/`BACK-49`/`BACK-131`/`BACK-172` + `BACK-125` Reference Device B (Android) + `BACK-51`/`64`/`117` + explicit owner sign-off. | **BLOCKED on `BACK-120`** (live read transport) and **Device B** check. |
| **Stage D — Private Beta, Commercial & Campus** | Small-team delivery, external integrations, broader Software Factory simulation, Digital Technology Campus. | `BACK-3`, `BACK-170`/`171`, `BACK-175..179` + customer demand & security/operating gates. | **Deferred / Uncommitted.** No dates or spend. |

---

## 2. Recommended Next Smallest Software Factory Slice

### 2.1 Immediate Prerequisite Before Any Visual Expansion: `BACK-120` (VIE-02)
Before adding any new Software Factory domain, the existing Code Review Room must prove real operational value on **one consented GitHub repository**:
- **Transport Reuse:** Add one read-only client helper `readPortfolioProject(projectId)` in `app/src/live/reads.ts` calling the existing `GET /api/portfolio/:projectId` route (wrapping the response into `{ projects: [project] }` for `parsePortfolio`). Zero new backend routes, schemas, or client secrets.
- **Security Prerequisites:** `BACK-52` (In Progress), `BACK-49` (In Progress), `BACK-131` (consent/revocation, In Progress), `BACK-172` (HTTP hardening, In Progress), and `BACK-51` (To Do, pilot release gate).

### 2.2 Next Smallest Validated Slice (Review Domain): `BACK-143` (Review & CI Check Observations)
Once `BACK-120` proves real PR metadata in the Code Review Room, the highest-leverage next slice across the Software Factory journey (`Dev → Review → Test → Release`) is **read-only PR Review & CI Check Status** under **`BACK-143`** (`To Do`):
- **Why this slice first:** Today, `ReviewInspector` (`app/src/screens/review/ReviewInspector.tsx`) explicitly reports `review`, `checks`, `diff`, `commits`, and `author` as `"Not read"`, and `HealthTriad` stays `"unknown"` (`verdictNote`: *"No review or check was read"*). Turning `review` and `checks` into source-backed observations directly answers *"can this PR merge safely?"* without inventing a new room, AI reviewer, or provider write path.
- **Reuse Contract:** Keep `app/src/screens/ReviewRoom.tsx`, `app/src/view/scene.ts` (`Scene` brand), `app/src/screens/review/reviewMeta.tsx`, `ReviewInspector.tsx`, and the lazy `ReviewWebglCanvas.tsx` (`frameloop="demand"`). Any unobserved field (`diff`, `commits`, `author`) remains explicitly `"Not read"`.

### 2.3 Parallel Existing Surfaces Reused (Zero Duplication)
No duplicate agent rosters, timelines, or telemetry engines will be built:
- **Agent Oversight / Flight Deck:** Reuse `app/src/screens/AgentFlightDeckLens.tsx` and `app/src/lenses/screens/AgentFlightDeck.tsx` (`BACK-167`, *In Progress* — observe one authorized live agent-run source). Never animate fake agent avatars or motion in the 3D scene.
- **Timeline & Replay:** Reuse `app/src/screens/ReplayLens.tsx` and `app/src/lenses/screens/MissionReplay.tsx` (`BACK-142`, *To Do* — connect replay to scoped real evidence).
- **Sources & Cognitive Core:** Reuse `app/src/screens/SourceObservatoryLens.tsx` (`SourceObservatory.tsx`), `app/src/screens/Shadow.tsx`, and `BACK-103` (*In Progress* — Cognitive Core).

---

## 3. Capability Disposition Ledger (`BACK-126` W5 / W7)

Every reviewed future concept carries an explicit disposition, accountable Jira ticket, workshop provenance note (`MISSING — tracked under BACK-119`), and re-entry trigger:

| Future Outcome / Capability | Accountable Ticket | Current Status | Disposition | Owner | Workshop Source | Explicit Re-Entry Trigger |
| --- | --- | --- | --- | --- | --- | --- |
| **Home / Attention Mission Brief & proposal-only Mission Radar** | `BACK-126` | Planning | **Evidence-needed** (compose existing `Home.tsx` / `Portfolio.tsx` only; no autonomous mission creation) | Product Owner | `MISSING` (tracked `BACK-119`) | Owner selects a bounded user need backed by real `BACK-120`/portfolio evidence and approves composition scope. |
| **Goal Pulse / objectives & outcome linkage** | `BACK-158` | Scoped | **Evidence-needed** (source-supported objectives only; zero fabricated progress %) | Product Owner | `MISSING` (tracked `BACK-119`) | Verified objective source exists and owner approves bounded read-only metric surface. |
| **Context continuity, dynamic workspace & Mission Room composition** | `BACK-126` | Scoped | **Reuse now** (existing hash routing + `AppShell` + `ReviewRoom` URL continuity); **Defer** persistent custom layouts | VIE / Frontend Lead | `MISSING` (tracked `BACK-119`) | Real operator workflow demonstrates URL-based context continuity is insufficient. |
| **Universal Command, saved templates, widgets/SDK & marketplace** | `BACK-126` | Deferred | **Defer** (no new platform/SDK before validated operational need) | Product Owner | `MISSING` (tracked `BACK-119`) | Repeated customer evidence requiring user-authored widgets or cross-screen command palette. |
| **Company / Project / Mission DNA & Context Capsule** | `BACK-126` | Deferred | **Defer** (policy/context candidates cannot grant permissions; authority stays local) | Security / Product Owner | `MISSING` (tracked `BACK-119`) | Explicit multi-project policy need after `BACK-131` consent lifecycle is proven in production. |
| **Replay & agent oversight** | `BACK-142` | `To Do` | **Reuse now** (existing `ReplayLens.tsx` / `MissionReplay.tsx` synthetic UI); **Conditional next slice** for real event stream | Backend / Flight Deck Lead | `MISSING` (tracked `BACK-119`) | Real authorized event stream exists (no fabricated events) and `BACK-120`/`BACK-167` prove operational value. |
| **Multi-Mission traffic control & scheduling** | `BACK-97` | Deferred | **Defer** (evaluate against existing dependency rules; no parallel solver or global task queue) | Product Owner | `MISSING` (tracked `BACK-119`) | Confirmed multi-repo bottleneck exceeding existing dependency-aware views. |
| **Agent handoff, bounded execution & hosted coding clients** | `BACK-166` / `BACK-167` / `BACK-168` / `BACK-169` | `BACK-167` In Progress; `166/168/169` To Do | **Conditional next slice** (`BACK-167` read-only observation in Flight Deck); **Defer** actual execution (`BACK-169`) and MCP (`BACK-168`) | Agent / Security Leads | `MISSING` (tracked `BACK-119`) | Separate exact-action security & isolation approval (`BACK-166`/`169`) after `BACK-167` read-only observation succeeds. |
| **AI explanations in existing views** | `BACK-164` / `BACK-165` | `To Do` | **Defer** (policy & evaluation gate `BACK-164` before any explanation `BACK-165`) | Cognition / Product Owner | `MISSING` (tracked `BACK-119`) | `BACK-164` evaluation gates accepted and cited real evidence available. |
| **Software Factory expansion, richer 3D simulation & Digital Technology Campus** | `BACK-126` / `BACK-143` | `BACK-143` To Do | **Conditional next slice** (`BACK-143` PR review + CI checks in Code Review Room); **Defer** Campus & full factory sim | VIE Lead / Product Owner | `MISSING` (tracked `BACK-119`) | `BACK-120` live PR proof accepted + Device B tested + owner selects `BACK-143` as the next bounded slice. |
| **Small-team pilot, commercial offering & enterprise requests** | `BACK-3`, `BACK-170`..`179` | Uncommitted | **Defer** (single-owner Personal Alpha first; do not invent SSO/SCIM/residency mandates) | Product Owner | `MISSING` (tracked `BACK-119`) | Base & Visual Personal Alpha accepted (`BACK-51`/`64`/`117`) plus validated team/commercial customer demand. |

---

## 4. Evidence, Permissions, Budget & Owner Approval Gates

This plan grants **no** code change, credential access, provider write, deployment, or expenditure (`$0` requested). Separate owner sign-off is required at each gate:

1. **Gate 1 — Complete `BACK-120` Live PR Proof:** Owner approval of exact consented GitHub repo ID, GitHub App read-only scopes, `BACK-131`/`BACK-128`/`BACK-172` security completion, and the `readPortfolioProject` client read in `app/src/live/reads.ts`.
2. **Gate 2 — Reference Device B (Android) Validation (`BACK-125` Closure):** Run the `?scene=webgl2` preview on the owner's physical mid-range Android Chrome device and record actual load/FPS/touch metrics alongside `Device A`.
3. **Gate 3 — Authorize Visual Personal Alpha (`BACK-51` / `BACK-64` / `BACK-117`):** Owner-only rollout of live-backed Code Review Room (2D + opt-in WebGL2) after Base Operational Personal Alpha is signed off.
4. **Gate 4 — Authorize Next Software Factory Slice (`BACK-143`):** Explicit owner approval before modifying server connectors/models or extending `ReviewScene` / `ReviewInspector` to observe GitHub PR review and CI check states.

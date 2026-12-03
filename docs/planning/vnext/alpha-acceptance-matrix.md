# Living Intelligence Alpha: acceptance matrix (LI-B03)

Release: Living Intelligence Alpha (Jira version 10033). Work package: RP-09 Integrated Alpha Verification
(BACK-51, BACK-125, BACK-174, BACK-226). Definitions: KAWALYS-VNEXT-MASTER-PACK-R1, Annex F (Confluence KMC 105971713).

**Pinned revision: GitLab `qanater-group2/Kawalys` `main` `5b12a4cd`** (2026-12-03 21:50Z). Prepared 2026-12-03 ~22:10Z.
Docs only: no test was run for this document, nothing here is new acceptance evidence, and no status changes because of it.

## How to read this

Each row gets exactly one value:

- **PASS**: a real (non-synthetic, non-fixture) proof ran at the pinned SHA. Test name and SHA are given.
- **NOT VERIFIED**: the capability exists in `main`, but the real proof at this SHA is missing. The row names what is missing.
- **GAP**: the capability the row needs is not implemented in `main` yet. The row names the owning ticket.

Rules applied (constitutional D14, Master Pack section 5, FC-09, FR-05):
- Synthetic upstream data, committed fixtures and the demo build never make a row PASS. They are listed as supporting CI evidence only.
- Evidence from another SHA is not carried over. The PASS rows in the LI-A01 ledger (`docs/planning/BACK-120/li-a01-evidence.md`)
  are judgments at GitHub `94a277b`, the pilot runtime, and stay there.
- A scoped or conditional result is not PASS. NOT RUN or BLOCKED is NOT VERIFIED. A failing governing test would be BLOCK (none observed).
- LI-A01 live rows stay NOT VERIFIED until the owner's pilot check (`LI-A01/owner-pilot-check.md` in the project files, not in this repository) is recorded on BACK-120.
- AJ-04 stays NOT VERIFIED or GAP until a real case exists (FC-06). No fake case is created.

## Why no row is PASS at `5b12a4cd`

GitLab `main` push pipelines run classification and the security scanners only. Observed:
pipeline [3150814330](https://gitlab.com/qanater-group2/Kawalys/-/pipelines/3150814330) at `5b12a4cd` (classify success, scanners
running at time of writing) and [3150697727](https://gitlab.com/qanater-group2/Kawalys/-/pipelines/3150697727) at `bc133102`
(classify + scanners, success). The functional suites (app unit/typecheck, app e2e chromium/webkit, live e2e, server on PostgreSQL,
pilot smoke) run in MR pipelines, at MR head SHAs, with the heavy browser suite on CircleCI since !267. Those heads are not the
`main` merge commits, so their results do not transfer (D14).

The Alpha experiences themselves (Living City, Product Workspace as a consolidated home, Mission Control on a real case) are not
implemented at `5b12a4cd` (see `docs/planning/BACK-231/m7-retirement-inventory.md`), so most journey rows are GAP regardless of CI.

## AJ: integrated Alpha acceptance scenario

| ID | Requirement (Annex F) | Existing tests and evidence in `main` (kind) | Value at `5b12a4cd` | Owner | What turns it PASS |
|---|---|---|---|---|---|
| AJ-01 | Real permitted source → first verified insight in Living City | Live Portfolio GitHub reads and the scoped BFF path (`server/test/portfolio/portfolio-db.spec.ts`, `app/e2e-live/project-observations.spec.ts`: synthetic upstream). Pilot reads of the consented repo are reported in BACK-227, not in a city | **GAP**: no Living City | BACK-230 (N01 profiles), BACK-42 | City slice merged, then an owner-run pilot observation of the real source at an exact SHA |
| AJ-02 | City and list agree on permitted facts | Parity pattern exists for other lenses: `app/e2e/lens-parity.spec.ts`, `server/test/portfolio/portfolio-parity.spec.ts` (fixture) | **GAP**: no city to compare | BACK-230 | City/list parity test plus a live run on the same evidence |
| AJ-03 | City → Workspace → Evidence preserves identity, revision, context | LI-A01 Portfolio → Code Review Room hop keeps project and language (live e2e walk added in !266, synthetic upstream); LI-A02 pure identity contract (!268) | **GAP**: no city or consolidated Workspace; context continuity (LI-B01) and curated identity loader (LI-A05) not merged | BACK-124 (LI-B01), BACK-138 (LI-A05) | Both merged, then a live walk City → Workspace → Inspector at an exact SHA |
| AJ-04 | Real case and human decision path separates facts, hypotheses, decisions | Investigation and decision paths exist: `app/e2e/investigation.spec.ts`, `investigation-integration.spec.ts`, `decisions.spec.ts` (fixture); `app/e2e-live/decision-retry.spec.ts`, `gate-path.spec.ts` (synthetic); `server/test/investigations/*-db.spec.ts`, `server/test/evidence/decisions-db.spec.ts` | **GAP**: no real case (FC-06) | BACK-50 (RP-07), BACK-121, BACK-144 | A real case on real evidence, recorded by the owner, or an explicit owner scope narrowing |
| AJ-05 | Unavailable source shown without fake live data | `app/e2e/sources.spec.ts`, `source-observatory.spec.ts` (fixture); `app/e2e-live/negatives.spec.ts`, `capped.spec.ts` (synthetic); "Unknown is never Healthy" hard rule | **NOT VERIFIED**: no real unavailable-source run; truthful state vocabulary (LI-A04) in flight | BACK-132 (LI-A04) | LI-A04 merged, then a real stale/unavailable state observed on the pilot |
| AJ-06 | Revoke during use: deny and invalidate affected state | BACK-228 pilot proof (real grant, real GitHub): revoke → refresh refused with zero calls to the revoked repo → reconnect only after fresh sign-in. CI: `review-real-path.spec.ts` (revoked fails closed after reload), `capped.spec.ts`, `session-lock.spec.ts` (synthetic). LI-A01 ledger row 3: bound is the next read | **NOT VERIFIED**: the real proof covers ingestion only, not in-session UI, cache and derived-state invalidation (EV-02); the BACK-228 run is not at this SHA | BACK-131 (LI-B02 revocation proof in flight), BACK-141 (derived purge) | LI-B02 proof merged, then an authorized live revoke of an open view at an exact SHA |
| AJ-07 | Forbidden or nonexistent entity nondisclosure | `app/e2e/nondisclosure.spec.ts`, `lens-nondisclosure.spec.ts`, `leaks.spec.ts` (fixture); `review-real-path.spec.ts` foreign project = not found (synthetic); server uniform 404 in `portfolio-db.spec.ts`, RLS in `server/test/db/rls-coverage.invariant.spec.ts` | **NOT VERIFIED**: no real-source run at this SHA | BACK-120 (live check), RP-09 | Live foreign/nonexistent probe on the pilot at an exact SHA |
| AJ-08 | WebGL failure or reduced motion keeps full basic function | Review Room: `app/e2e/review-webgl.spec.ts`, `review-sim.spec.ts`; reduced motion in `mission-map.spec.ts`, `lens-interactions.spec.ts`, `mission-replay.spec.ts` (fixture) | **GAP**: no city renderer to degrade; Review Room part is fixture only | BACK-230 | City with DOM/list fallback, tested, plus one live run with WebGL disabled |
| AJ-09 | Brain timeout or failure: base journey stays available | Server bounds: `server/test/reasoning/reasoning.limits.spec.ts`, `server/test/cognition/read-slots.spec.ts`, `cognition.guard.spec.ts`. No app test makes the Brain fail and walks the base journey | **GAP**: no journey-level failure test | BACK-154 | A live e2e that forces cognition timeout and completes the base journey, then a real run |
| AJ-10 | New release failure: compatible safe recovery | `deploy/pilot/smoke.sh` (CI `pilot-smoke`), `server/test/ops/restore-rehearsal.spec.ts`, BACK-64 runbook, BACK-221 rollback runbook | **NOT VERIFIED**: no failed-release recovery drill recorded; the pilot still deploys from the GitHub mirror (`94a277b`) | BACK-174, BACK-221 | A recorded release-failure and rollback drill on the pilot, owner-approved (pilot deploys are reserved) |

## QG: unified quality gates

| ID | Gate (Annex F trace) | Existing tests and evidence in `main` | Value at `5b12a4cd` | Owner | What turns it PASS |
|---|---|---|---|---|---|
| QG-01 | Scope & Traceability (MG-01, W04 register, W05-04) | This matrix; `docs/planning/BACK-231/m7-retirement-inventory.md`; Reuse Register R1 (Confluence 105381916); LI-A01 ledger | **NOT VERIFIED**: full annex archive HOLD; W02.5 60 criteria and W03 artifacts MISSING IN ARCHIVE; VIE 8 workshops / 55 decisions MISSING | BACK-119 | Archive recovered or the owner narrows the trace baseline |
| QG-02 | Functional Value (W02, RP-06..08) | Existing screens and their suites; FC-01 same-evidence comparison not run | **GAP** | BACK-230, BACK-42, BACK-50 | RP-06..08 slices merged, FC-01 comparison recorded |
| QG-03 | Evidence Integrity (REM-D03, MG-03) | LI-A01 ledger criteria 1–2; BACK-143 field states; `server/test/evidence/*` (DB, synthetic) | **NOT VERIFIED**: owner pilot check pending | BACK-120 | Owner check recorded with PR #284 identity, read age, Not read fields |
| QG-04 | Security & Privacy (X02/X04, MG-04, EV-01/02) | BACK-228 real pilot revoke; `server/test/auth/*`, `no-bypass.spec.ts`, `db-security.spec.ts`, `rls-coverage.invariant.spec.ts`, `http/host-check.spec.ts`, `origin-check.spec.ts`; MR scanners | **NOT VERIFIED**: EV-02 derived invalidation unproven; CircleCI token isolation is an accepted temporary risk (owner, 2026-12-03 17:37Z), canary required before any second developer | BACK-131, BACK-141, BACK-172 | LI-B02 merged and live revoke proof; isolation canary before onboarding |
| QG-05 | Live/Demo Isolation (MG-03, CS-AC-08) | `app/e2e-live/demo-separation.spec.ts` (synthetic); `app/e2e/css-isolation.spec.ts` (fixture); LI-A01 ledger row 4 (PASS at `94a277b` on CI only) | **NOT VERIFIED**: no live check at this SHA | BACK-120 | Owner check: live mark, no demo badge, at an exact SHA |
| QG-06 | Identity & Context (INT-D01/D04, MG-02) | LI-A02 identity contract (!268) with server tests; `server/test/portfolio/product-map.spec.ts`; `app/e2e/canonical-overlap.spec.ts` | **GAP**: curated loader and context continuity not merged | BACK-138 (LI-A05), BACK-124 (LI-B01), BACK-230 (LI-A03) | Those slices merged with their tests green at an exact SHA, then live use |
| QG-07 | Visual Intelligence (VI-01..10, MG-05, R3) | Review Room WebGL (BACK-123); design direction files only; RP-05 held for the owner (GitHub #284) | **GAP** | BACK-225, BACK-230 | RP-05 visual foundation and city merged, VI checks recorded |
| QG-08 | Accessibility & Localization (cross-screen UX, MG-06) | `app/e2e/a11y.spec.ts`, `arabic-copy.spec.ts`, `reflow-focus.spec.ts`, `scroll-regions.spec.ts` (fixture); BACK-223 live EN/AR | **GAP**: manual accessibility and bilingual acceptance not done | BACK-226 | BACK-226 manual pass on the shipped journeys at an exact SHA |
| QG-09 | Performance & Efficiency (BACK-125/154, MG-06) | `docs/planning/BACK-125/quality-gate-report.md` (fixture preview, software WebGL, simulated network); `*.measure.ts` scripts | **GAP**: no city workload defined; physical Android and real Egypt → pilot network NOT RUN | BACK-125, BACK-154 | Device/workload and budgets defined, then measured on a real device and network |
| QG-10 | Intelligence Governance (COG-01..12, W04-D03) | Learning dormant: `server/test/learning/learning.guard.spec.ts`, `learning.hardening.spec.ts`; `cognitive-core.guard.spec.ts`; `query-privacy.spec.ts` | **NOT VERIFIED**: CI only, not at this SHA; Brain-failure journey is AJ-09 | BACK-154 | Exact-SHA functional run plus AJ-09 |
| QG-11 | Engineering Regression (MG-02/05/08, EP-06) | Full suites exist (CI section above); MR head pipelines green per merged MR | **NOT VERIFIED**: no functional run at `5b12a4cd` (main push pipelines run classify + scanners only) | RP-09 (BACK-51) | One full functional pipeline at the exact candidate SHA (a manual run selects every suite) |
| QG-12 | Release & Recovery (MG-07/08, BACK-51/174) | `deploy/pilot/smoke.sh`, BACK-64 runbook, BACK-221 cutover pack and rollback runbook, `restore-rehearsal.spec.ts` | **NOT VERIFIED**: GitLab `main` is not deployed; pilot runs `94a277b` from the mirror | BACK-174, BACK-51, BACK-221 | Owner-approved deploy of an exact SHA, smoke and rollback drill recorded |

## Totals at `5b12a4cd`

| | PASS | NOT VERIFIED | GAP |
|---|---|---|---|
| AJ-01..AJ-10 | 0 | 4 (AJ-05, 06, 07, 10) | 6 (AJ-01, 02, 03, 04, 08, 09) |
| QG-01..QG-12 | 0 | 7 (QG-01, 03, 04, 05, 10, 11, 12) | 5 (QG-02, 06, 07, 08, 09) |

The Alpha is **not accepted**. This is expected at this stage: Alpha-specific slices are still in flight or queued.

## Cheapest next evidence (in order)

1. **Owner pilot check for LI-A01** (`LI-A01/owner-pilot-check.md` in the project files, not in this repository). Moves QG-03 and QG-05 toward PASS at `94a277b` (the pilot SHA,
   not GitLab `main`). About 30–45 minutes of owner time, no CI, no deploy.
2. **One full functional pipeline at an exact `main` SHA** before any release candidate is named. Needed for QG-11 and QG-10.
   Cost is one full run (about 2,000 CircleCI credits for the heavy browser suite, per the CI state of 2026-12-03). Run it once
   per candidate SHA, not per docs merge.
3. Merge the in-flight slices that own GAP rows: LI-A03/BACK-230, LI-A04/BACK-132, LI-B01/BACK-124, LI-B02/BACK-131, LI-A05/BACK-138.
4. Owner-reserved steps, to batch into one decision brief: pilot deploy of a GitLab SHA (QG-12, AJ-10), live revoke of an open
   view (AJ-06), real case or scope narrowing (AJ-04).

## Reservations kept

VIE eight workshops / 55 decisions MISSING (BACK-119). W02.5 supplemental 60 criteria (LC/PW/MC/OBS/RP-01..12) and W03 detailed
artifacts MISSING IN ARCHIVE; this matrix does not reconstruct them and does not replace W02, W02.5, W03 or REL-01 gates.
Android device and the real Egypt network remain NOT RUN (BACK-125). The prior VIE acceptance sequence (Review Room → accepted
preview → Factory slice) is preserved, not superseded.

Update this file when a row's evidence changes: re-pin the SHA and re-judge every row, since no row carries over to a new SHA.

# BACK-231 (LI-M7) Phase A: retirement inventory for T01–T03

**Pinned revision:** GitLab `qanater-group2/Kawalys` main
[`bc1331026ec1be43ffce636feea385274d0e299c`](https://gitlab.com/qanater-group2/Kawalys/-/commit/bc1331026ec1be43ffce636feea385274d0e299c) (bc133102).
**Register:** [Execution Coverage & Reuse Register R1](https://rahmaqanater.atlassian.net/wiki/spaces/KMC/pages/105381916), rows T01, T02, T03; Master Pack R1 Annex C/D, MG-08, EV-08, EP-06.
**Status of this document:** preparation only. Nothing here removes, redirects or changes code. Every removal, redirect and contraction listed under
"Phase B" stays an owner decision per accepted replacement (BACK-231 Phase B). No deletion is authorized by this file.

## Summary

No T01–T03 item is retirement-ready at bc133102: none of the target experiences that would replace them exists yet. The work that can start now
without an owner gate is test coverage (debt item D1) and one rename (D7); everything else waits for its replacement or for Phase B approval.

| Group | Items | Retirement-ready at bc133102 |
|---|---|---|
| T01 | Home, Portfolio, Mission Map (+ fixed Project→RT entry) | 0 — no Living City or Workspace Anatomy yet |
| T02 | Review, Evidence Inspector, Access, Deployments, Sources, Investigation, Decisions | 0 — Observatory and Replay views exist (partial), contextual placement not built |
| T03 | 3 exact-duplicate token groups, 3 equivalent-role groups, 8 component groups | 0 — semantic layer exists but unused; design direction (BACK-225) open |

## How this was produced

- Read at bc133102. The tree was compared against the GitHub mirror at `7049b07` by git object id: `app/src/App.tsx`, `nav/`, `shell/`,
  `components/`, `lenses/`, `bridge/` and every screen file are byte-identical. The only differing `app/src` subtrees are the four paths changed
  by `cf1a8138` (LI-A01, !266): `screens/portfolio/GitHubReads.tsx`, `live/reads.ts`, `i18n/screens/portfolio.ts`, `styles/screens/portfolio.css`.
  That delta is included below (per-project Code Review Room link on the Portfolio).
- Static inventory: route parser, sidebar, screen imports, inbound `hrefFor` references, CSS custom properties and component imports
  (grep counts, test files excluded unless stated). No test was run for this document; nothing here is acceptance evidence.
- D14 vocabulary: PASS, BLOCK, REVIEW REQUIRED, NOT VERIFIED, NOT APPLICABLE. No target experience (Living City, Product Workspace,
  Mission Control, Observatory as the consolidated home, Replay beyond the demo case) is implemented at bc133102, so **no item has parity
  PASS and no item is retirement-ready.**

## Shared mechanics (apply to every route row)

| Concern | At bc133102 |
|---|---|
| Router | Hash routes, no router library. `app/src/nav/routes.ts`: `parseHash()` (hash to `Route`), `hrefFor()` (route to hash), `sectionOf()` (sidebar highlight). Unknown paths return `notFound`, never a guess. `?persona=&lang=` live in the search part and survive every hash change (`App.tsx` URL sync). |
| Screen switch | `app/src/App.tsx` `screenFor()` maps each `Route['name']` to one screen component. |
| Primary entries | `app/src/shell/Sidebar.tsx`: `MAIN` = home, portfolio, map, project (fixed to `RT`), investigation (fixed to `INV-DEMO-7`), decisions, access, deployments; then the fixture project list; then `DEMO` = agents, sources. Labels: `app/src/i18n` `shell.nav.*` (EN/AR). |
| Lens bridge | `app/src/bridge/lensState.ts` (+ `lenses/navigation/route.ts`, the retired standalone lens URL shape) maps lens state to host routes `map`, `sources`, `agents`, `investigation`. `app/src/screens/hostNav.ts` `navigate()`/`replace()` are the lens's only way to move. |
| Demo search | `app/src/nav/search.ts` (top bar `DemoSearch`) indexes `project`, `investigation`, `evidence`, `decision` routes over the fixture world. |
| Route tests | `app/src/nav/routes.test.ts`, `nav/useRoute.test.ts`; e2e cross-screen list `app/e2e/lens-helpers.ts` `SCREENS` (used by `convergence`, `capture`, `a11y`, `reflow-focus`). |
| Old-link compatibility (all rows) | Removing a `parseHash` case turns every bookmark of that path into the NotFound screen. Therefore **the rule for Phase B is: alias first, remove last.** A retired path must keep a `parseHash` case that returns the replacement `Route` (as `#/home` already aliases `#/`), with a `routes.test.ts` case and an e2e Back/Forward check, before its sidebar entry or screen goes. |
| Rollback (all rows) | Static build, no data or schema involved in any T01–T03 item. Rollback of a future Phase B change = `git revert` of that one MR on main, then the normal pipeline and the BACK-174 release/restore path for any deployed image. Each Phase B MR must be single-purpose so its revert is clean. |

**Test gap found:** `SCREENS` in `app/e2e/lens-helpers.ts` does not include `/access`, `/deployments`, `/review` or `/shadow`. The cross-screen
convergence/a11y/reflow gates therefore do not cover the T02 utilities that M7 would move. Close this before any T02 Phase B change.

## T01 — separate Home / Portfolio / Mission Map primary entries

Target: **Living City** (city + complete accessible list) for Home and Portfolio; **Workspace Anatomy** inside Product Workspace for the Mission Map's
architecture and dependency functions (register A04, A05, N01/BACK-230). Candidate homes: BACK-42, BACK-139, BACK-225, BACK-125, BACK-226, BACK-174.

### T01.1 Home (`#/`, alias `#/home`)

| Field | Value |
|---|---|
| Path | `app/src/screens/Home.tsx` (`Home`, `Signals`), `screens/home/` (`AttentionList`, `Activity`, `SideLists` = `InvestigationPreviews`/`ProposalPreviews`, `SourceHealth`, `EvidenceChips`); view `app/src/view` `homeView()`; styles `styles/screens/home.css`; copy `HOME_COPY`. |
| Functions | Five-signal summary (products, products needing attention of total, open investigations, proposed decisions, sources not current of total, warn tone when any not current); attention list with links to project/investigation/decision; open-investigation previews; proposal previews with note; source-health panel with link to `#/sources`; recent activity. Persona-specific lede. Fixture world only (no live read). |
| Target experience | Living City (attention overview and signals as the city's first read; complete list as the accessible alternative). |
| Parity status | NOT VERIFIED — no Living City at bc133102. Every function above must appear in city and list. Unique: the "sources not current" signal (hard rule: Unknown never Healthy, stale shown on every source-reading screen) and the activity feed. |
| Permission / data parity | Fixture `authorizedWorld(WORLD, persona)`; persona is a display switch, not authorization. Live Living City must apply grant filtering before projection (register K03, MG-04). NOT VERIFIED. |
| Old-link compatibility | `#/`, `#/home`, and `hrefFor({name:'home'})` (fallback target of `notFound`). Must keep resolving: Phase B maps both to the Living City route. |
| Inbound references | `shell/Sidebar.tsx`, `screens/Evidence.tsx`, `screens/investigation/SummaryRoom.tsx` (breadcrumb/back links); `hrefFor` `notFound` case. |
| Tests | `app/e2e/home.spec.ts`; generic: `SCREENS` `'/'` (convergence, capture, a11y, reflow-focus), `flow.spec.ts`. Unit: `view/homeView.test.ts`. |
| Rollback | See shared mechanics. |

### T01.2 Portfolio (`#/portfolio`)

| Field | Value |
|---|---|
| Path | `app/src/screens/Portfolio.tsx` (`Portfolio`), `screens/portfolio/` (`ProductEntry`, `AttentionEvidence` with a local `EvidenceItem`, `GitHubReads`); view `portfolioView()`; styles `styles/screens/portfolio.css`; copy `PORTFOLIO_COPY`. |
| Functions | Product filter (`Segmented`: all / per product); one entry per product with link to `#/project/<id>`; evidence-linked attention list with links to evidence (`?from=<investigation>`), investigation and decision; **live mode only:** GitHub reads panel (`GitHubReads`, BACK-49/120) via `live/reads.ts`, with stale/unavailable/revoked states, and since `cf1a8138` (LI-A01, !266) a per-project Code Review Room link `?project=<uuid>#/review` built by `reviewSearchFor()` for UUIDs only, outside the reads panel, keeping lang/persona; fixture mode: one generic Code Review Room entry (`portfolio-review-entry`). |
| Target experience | Living City (product discovery, attention) + Product Workspace entry (per-product drill-down; Review moves to Workspace Delivery, see T02.1). |
| Parity status | NOT VERIFIED. This is the **only T01 entry with a real-source read** (GitHub, live mode). Living City must reproduce the reads panel's states (current, stale, unavailable, revoked, capped) and the per-project room link before Portfolio can lose primary status. LI-A01 operational acceptance itself is still NOT VERIFIED (owner pilot check open). |
| Permission / data parity | Live: server session + source grant (BACK-131/228); revoked source shows no link (tested in `review-real-path.spec.ts`). Living City must keep deny-before-projection. NOT VERIFIED. |
| Old-link compatibility | `#/portfolio`; `?project=<uuid>#/review` links (owned by the review route, T02.1). Phase B: alias `#/portfolio` to Living City list view. |
| Inbound references | `shell/Sidebar.tsx`; `screens/Evidence.tsx` (3), `InvestigationRoom.tsx`, `Project.tsx`, `ReviewRoom.tsx` (back link), `investigation/SummaryRoom.tsx` (4), `project/MapPanel.tsx`, `project/ProjectNotFound.tsx`, `sources/DimensionsPanel.tsx`; `sectionOf()` maps `review` to `portfolio`. |
| Tests | `app/e2e/portfolio.spec.ts` (incl. LI-A01 keyboard entry), `project.spec.ts`, `flow.spec.ts`, `evidence.spec.ts`, `investigation-integration.spec.ts`, `capture.spec.ts`, `nondisclosure.spec.ts`; live: 11 of 12 `app/e2e-live` specs open `/portfolio` as their entry or a step (`capped`, `decision-retry`, `demo-separation`, `gate-path`, `local-walk`, `negatives`, `project-observations`, `review-live`, `session-lock`, `session-rate-limit`, `shadow-live`), plus `review-real-path` (LI-A01 journey); unit `live/reads.test.ts`, `view/portfolioView.test.ts`. |
| Rollback | See shared mechanics. Note: retiring Portfolio changes the live e2e entry path, so Phase B must move those specs' `openLive(page, '/portfolio')` steps in the same MR. |

### T01.3 Mission Map (`#/map`, `#/map/<scope>`, `#/map/<scope>/<node>`)

| Field | Value |
|---|---|
| Path | `app/src/screens/MissionMap.tsx` (lazy route wrapper with `LensBoundary` failure state), `screens/MissionMapLens.tsx`, `lenses/screens/MissionMapBC.tsx`, `lenses/bc/` (`Canvas`, `Inspector`, `Panels`, `Tables`, `atoms`, `shared`, `state`), `lenses/logic/` (`bc.ts`, `graph.ts`, `evidence.ts`, `status.ts`, `orbit*.ts`), `lenses/styles/{map,bc}.css` via `screens/lensStyles.ts`. Scopes: `MAP_SCOPES` = all, retail-tower, khepri, seshat-bi. |
| Functions | B+C map of products/services/components with map and list modes (phones open on the list); scope and node selection held in the URL; node inspector with evidence and truth labels; INV-DEMO-7 overlap (canonical model, BACK-83); lazy chunk that fails closed without breaking other screens. Synthetic demo only. |
| Target experience | Workspace Anatomy (Product Workspace) for architecture/dependency; city-level geography to Living City (N01/BACK-230 profiles). |
| Parity status | NOT VERIFIED. Overlap: Product Workspace already has its own dependency graph (`screens/project/MapPanel.tsx`: `DepGraph`/`DepTable`, opt-in React Flow `components/flow/DepFlow*`). Two graph renderers for one function is a T03 component duplicate (see T03.C6); Workspace Anatomy must pick one and keep the list/table alternative. |
| Permission / data parity | Fixture + persona redaction; restricted ids checked by `lens-nondisclosure.spec.ts`, `canonical-overlap.spec.ts`. NOT VERIFIED for live. |
| Old-link compatibility | All three shapes; `#/map/<unknown-scope>` is notFound by design. Phase B aliases must map scope/node to the Workspace Anatomy equivalent (product id + component id), not drop the node. |
| Inbound references | `shell/Sidebar.tsx`, `bridge/lensState.ts` (lens navigation). |
| Tests | `mission-map.spec.ts`, `bc-capture.spec.ts`, `lens-interactions.spec.ts`, `lens-parity.spec.ts`, `lens-nondisclosure.spec.ts`, `canonical-overlap.spec.ts`, `convergence.spec.ts`, `scroll-regions.spec.ts`, `a11y.spec.ts`, `arabic-copy.spec.ts`, `css-isolation.spec.ts`; unit `lenses/logic/*.test.ts`, `bridge/lensState.test.ts`, `lenses/scope.test.ts`. |
| Rollback | See shared mechanics. |

### T01.4 Related primary entries (not in T01, recorded so they are not lost)

- **Project (`#/project/<id>[/<component>]`)**, `screens/Project.tsx` + `screens/project/` (Status, Delivery, Risks, Map, Component panels). This **is** the
  Product Workspace seed (KEEP/ADAPT, not retire). Only the sidebar's fixed `project → RT` primary entry is a duplicate of the per-project list below
  it; that single entry is a T01 candidate. Inbound refs: 16 files incl. `nav/search.ts`, `bridge/mapContext.ts`. Tests: `project.spec.ts`,
  `project-flow.spec.ts`, `nondisclosure.spec.ts`.

## T02 — scattered primary utilities

Target: contextual placement inside the five experiences (register A06, A07, A08, A10, A11). Candidate homes: BACK-121, BACK-50, BACK-132,
BACK-183, BACK-225, BACK-125, BACK-226. Rule: retire redundant **entry points** only; the functions stay.

| # | Utility (route) | Path and functions | Target | Parity | Old links | Inbound refs | Tests |
|---|---|---|---|---|---|---|---|
| T02.1 | **Code Review Room** `#/review`, `#/review/<sourceId>/<number>`, live `?project=<uuid>#/review` | `screens/ReviewRoom.tsx`, `screens/review/` (`ReviewList`, `ReviewInspector`, `reviewDomRenderer`, `reviewWebglRenderer`, `webgl/`, `SimDeliveryList`, `SimTimelineBar`, `simWebglHost`). Read-only PR list + inspector, check runs and review state (BACK-143), 2D list ⇄ lazy WebGL2 scene (BACK-122/123/124), clears on lock; fixture synthetic body or live `GET /api/portfolio/:projectId`. No sidebar entry: reached from Portfolio; `sectionOf` highlights Portfolio. | Product Workspace › Delivery (A06) | NOT VERIFIED (no Workspace Delivery tab). Already contextual (not a primary entry), so T02 work here is a **move**, not a retirement. | All three shapes; `?project=` links are being created by LI-A01 and must keep working. | `review/ReviewList.tsx`, `reviewWebglRenderer.tsx`, `webgl/ReviewWebglCanvas.tsx`, `Portfolio.tsx`, `portfolio/GitHubReads.tsx` | `review-room`, `review-webgl`, `review-sim`, `nondisclosure`; live `review-live`, `review-real-path` |
| T02.2 | **Evidence Inspector / Explorer** `#/evidence/<id>[?from=<case>]` | `screens/Evidence.tsx` (`EvidenceHeader`, `Evidence`), `screens/evidence/` (`ExplorerDetails`, `Related` = `Siblings`/`Supporting`); in-room drawer `components/EvidenceDrawer.tsx`; list `components/EvidenceList.tsx`. Also separate inspectors: lens `lenses/bc/Inspector.tsx` (map node), `screens/review/ReviewInspector.tsx` (PR). | Shared contextual utility across all five (A07) | NOT VERIFIED. Three inspector implementations exist (see T03.C5). | Both shapes; 10 in-app link sites. | `InvestigationRoom`, `agents/ActivityHistory`, `decisions/ObservedPanel`, `evidence/Related`, `investigation/{ConflictPanel,EvidenceLinks,TimelinePanel}`, `portfolio/AttentionEvidence`, `project/ComponentPanel`, `nav/search.ts` | `evidence`, `leaks`, `verdict-evidence`, `nondisclosure`, `flow`; live `capped`, `local-walk`, `negatives`, `project-observations` |
| T02.3 | **Access** `#/access` (primary sidebar entry) | `screens/Access.tsx` (`FixtureAccess`, `LiveAccess` via `readAccess()`): what Kawalys can read and the evidence access log, owner only (BACK-183). Live read. | Contextual in Observatory / Sources & Trust (A10) | NOT VERIFIED. Owner-only semantics must survive the move (K05 audit/read-log integrity). | `#/access` | `shell/Sidebar.tsx` only | `access.spec.ts`; live `demo-separation`. **Not in `SCREENS`.** |
| T02.4 | **Deployments (operations)** `#/deployments` (primary sidebar entry) | `screens/Deployments.tsx`: deployment registry, committed synthetic fixture, no request (BACK-204 H0); sha/digest/time isolation for RTL. | Observatory › Operations (A11) | NOT VERIFIED. | `#/deployments` | `shell/Sidebar.tsx` only | `deployments.spec.ts`. **Not in `SCREENS`.** |
| T02.5 | **Sources** `#/sources`, `#/sources/observatory[/<provider>]` (DEMO sidebar group) | `screens/Sources.tsx` (`StatePanel`, `DimensionsPanel`, `IntegrationsPanel`, `ProductTable`), lens view `SourceObservatoryLens.tsx` → `lenses/screens/SourceObservatory.tsx`. | Observatory (A10) — the target view **already exists** as `#/sources/observatory` (BACK-88). | REVIEW REQUIRED: target view exists; Access and Deployments not yet integrated into it; table view still the default. | All shapes; Home links `#/sources`. | `Home.tsx`, `bridge/lensState.ts`, `Sidebar.tsx` | `sources`, `source-observatory`, `convergence`, `lens-*`, `a11y` |
| T02.6 | **Investigation** `#/investigation/<id>[/replay[/<event>]]` (primary entry fixed to INV-DEMO-7) | `screens/InvestigationRoute.tsx` → `InvestigationRoom.tsx` (full room for INV-DEMO-7) or `investigation/SummaryRoom.tsx`; panels `investigation/*` incl. `RecordDecision`, `ServerRecords` (live real records, BACK-50/148); Replay view `ReplayLens.tsx` → `lenses/screens/MissionReplay.tsx`. | Mission Control (A08); Replay (A13) | NOT VERIFIED. Replay target view already exists (BACK-89) for the demo case only. The fixed `INV-DEMO-7` sidebar entry is the T02 candidate; the room and real-record paths are KEEP. | All shapes; 14 in-app link sites. | 14 files incl. `nav/search.ts`, `bridge/lensState.ts` | `investigation`, `investigation-integration`, `correlation`, `mission-replay`, `flow`; live `gate-path`, `local-walk`, `decision-retry`, `negatives`, `session-lock` |
| T02.7 | **Decisions** `#/decisions`, `#/decisions/<id>` (primary entry) | `screens/Decisions.tsx`, `DecisionDetail.tsx`, `screens/decisions/` (`ObservedPanel`, `OptionsPanel`, `FuturePanel`, `DecisionRowItem`, `Notice`). Human decision path. | Mission Control (A08) | NOT VERIFIED. K05: decision/audit integrity is KEEP; only the entry point may move. | Both shapes | 7 files incl. `home/AttentionList`, `home/SideLists`, `portfolio/AttentionEvidence`, `nav/search.ts` | `decisions`, `nondisclosure`; live `decision-retry`, `local-walk`, `negatives`, `session-lock` |

Not in T02, recorded for completeness: **Agents** `#/agents[/deck[/<msn>]]` (A09, demo only, Mission Control later horizon) and
**Shadow** `#/shadow` (`screens/Shadow.tsx`, cognitive-core read-only view, live plan/search reads; no sidebar entry). Shadow is the "Brain is shared,
not a new primary app" case: no retirement candidate, keep reachable. `#/shadow` is also missing from `SCREENS`.

## T03 — duplicate equivalent tokens and components

Target: one shared design system after design parity (A02, BACK-86 semantic layer). Candidate homes: BACK-86, BACK-225, BACK-226, BACK-125.
BACK-219 (root prototype) is separate. Rule: converge equivalent **roles** only; the host and lens identities (gold vs cyan accent, Inter vs
Manrope) are distinct by design and are **not** duplicates.

### Token sets at bc133102

| Set | File | Count | Loaded by |
|---|---|---|---|
| Host | `app/src/styles/tokens.css` (`--bg`, `--surface*`, `--ink*`, `--gold*`, `--green`, `--amber`, `--coral`, `--blue`, `--violet-ink`, `--unk`, truth `--obs/--cor/--hyp/--pro/--apr`, `--r-*`, `--f-*`, `--ease`) | 36 | main bundle |
| Lens (B+C) | `app/src/lenses/styles/tokens.css` (`--kv2-*`) | 64 | lazy lens chunk via `screens/lensStyles.ts` |
| Semantic roles | `app/src/styles/semantic.css` (`--sem-*`, `:root` = host values, `.kv2-scope` = lens values; BACK-86 S4) | 23 per scope | lazy lens chunk via `lensStyles.ts` |

**Finding:** the `--sem-*` role layer is the intended convergence point but has **no consumer** in any `.css` or `.tsx` at bc133102; it is
referenced only by `styles/isolation.test.ts` and `e2e/css-isolation.spec.ts`. T03 convergence should route shared components through it rather
than invent a third set.

### Equivalent token pairs

| ID | Host | Lens | Equal value? | Disposition (proposal, Phase B gated) |
|---|---|---|---|---|
| T03.T1 | `--r-sm/md/lg` 6/10/14px | `--kv2-r-sm/md/lg` 6/10/14px | Yes | True duplicate → one radius set via `--sem-radius-*`. |
| T03.T2 | `--ease` | `--kv2-ease` | Yes (same cubic-bezier) | True duplicate → `--sem-ease`. |
| T03.T3 | `--f-mono` | `--kv2-f-mono` | Yes (same stack) | True duplicate. |
| T03.T4 | `--obs/--cor/--hyp/--pro` | `--kv2-obs/cor/hyp/pro` | Same meaning, different hues | Equivalent role, keep both values; consume through `--sem-truth-*`. |
| T03.T5 | `--green/--amber/--coral/--unk` | `--kv2-green/amber/red/unk` | Same meaning, different hues | Equivalent role; `--sem-health-*` (Unknown ≠ Healthy asserted by `isolation.test.ts`). |
| T03.T6 | `--bg/--surface/--surface-2/--ink/--ink-2/--muted/--line` | `--kv2-bg/panel/panel-hi/ink/ink-2/muted/line-2` | Close, not equal | Equivalent role; depends on the design direction decision (BACK-225), not a mechanical merge. |
| — | `--gold*` accent, `--f-ui` Inter | `--kv2-cyan*` accent, `--kv2-f-ui` Manrope, `--kv2-t-*` type scale, alpha/bloom/gradient steps | No | **Unique**, not duplicates. Keep until a design decision says otherwise. |

### Duplicate components (importing files, tests excluded)

| ID | Host component | Lens / other | Use (host / other) | Note |
|---|---|---|---|---|
| T03.C1 | `components/Panel.tsx` | `lenses/components/ui.tsx` `Panel` | 40 / 4 | Same role (titled region). |
| T03.C2 | `components/Segmented.tsx` | `ui.tsx` `Seg`, `TabBar` | 6 / 3, 3 | Same role (segmented control). |
| T03.C3 | `components/TruthChip.tsx` | `ui.tsx` `TruthChip`, `ToneChip` | 19 / 4, 3 | Same truth vocabulary; must stay text + colour. |
| T03.C4 | `components/Text.tsx` (`Text`), `L.tsx` | `ui.tsx` `Tx`, `T`, `Lt` | 51 / 6 | Bidi/RTL isolation helpers; both must keep LTR isolation of ids in Arabic. |
| T03.C5 | `components/EvidenceList.tsx`, `EvidenceDrawer.tsx`, `screens/evidence/*` | `lenses/components/evidence.tsx` `EvidenceItem` (4 lens screens), `lenses/bc/Inspector.tsx`, `screens/review/ReviewInspector.tsx`, local `EvidenceItem` in `screens/portfolio/AttentionEvidence.tsx` | 3, 1 / 4 lens users, 1, 2, 1 | Four evidence-row renderings and three inspectors; A07 shared inspector is the convergence home. Name collision `EvidenceItem` (lens vs Portfolio local). |
| T03.C6 | `components/DepGraph.tsx` (`DepGraph`, `DepTable`) + `components/flow/DepFlow*` (React Flow, opt-in) | `lenses/bc/Canvas.tsx` (Mission Map) | 4 / 1 | Two dependency-graph renderers; Workspace Anatomy (A05/K11) picks one, keeps the table/list alternative. |
| T03.C7 | `components/HealthTriad.tsx`, `SourceChip.tsx`, `screens/home/SourceHealth.tsx` | `lenses/components/SourceRows.tsx` (used by `MissionReplay` only) | 10, 1, 1 / 1 | Source-state rendering; must keep stale/unavailable visible. |
| T03.C8 | — | `lenses/components/ui.tsx` `Kpi`, `Bar`, `Cosmos`; `Icon.tsx` | — / 4, –, –, many | Lens-only; Home `Signals` is the nearest host equivalent (Kpi ↔ home signal). |

Tests guarding T03: `styles/isolation.test.ts` (semantic layer shape, Unknown ≠ Healthy, focus tokens), `e2e/css-isolation.spec.ts` (lens sheets
cannot restyle a host screen, Chromium + WebKit, EN/AR), `lens-parity.spec.ts`, `convergence.spec.ts`, `capture.spec.ts`/`bc-capture.spec.ts`
(visual captures), `arabic-copy.spec.ts`, `a11y.spec.ts`. Any token/component contraction must keep `css-isolation` green or replace it with an
equivalent proof in the same MR.

## Debt register (prioritized)

Scored with Priority = (Impact + Risk) × (6 − Effort), each 1–5. Scores are this inventory's judgement, not measured data.
"Gate" says whether the fix needs Phase B owner approval (it does whenever an entry, route, token or component is removed).

| ID | Debt | Type | Impact | Risk | Effort | Priority | Gate | Why it matters |
|---|---|---|---|---|---|---|---|---|
| D1 | `SCREENS` omits `/access`, `/deployments`, `/review`, `/shadow` | Test | 3 | 4 | 1 | 35 | None (adds coverage only) | T02 moves would ship without the cross-screen leak, a11y and Back/Forward gates. |
| D2 | Sidebar primary entries fixed to fixture ids (`project → RT`, `investigation → INV-DEMO-7`) | Code | 2 | 3 | 1 | 25 | Phase B (entry change) | In live mode they lead to fixture records; duplicates the per-project list. |
| D3 | Four evidence-row renderings, three inspectors (T03.C5) | Code | 4 | 4 | 4 | 16 | Phase B per removal | Same evidence can render with different facts or states per screen; A07 needs one inspector. |
| D4 | `--sem-*` role layer unused; exact token duplicates T03.T1–T3 | Code | 2 | 2 | 2 | 16 | Phase B for token removal; adoption alone is not removal | Every restyle (BACK-225) must touch two token sets. |
| D5 | Host vs lens primitives (Panel, Segmented, TruthChip, Text; T03.C1–C4) | Code | 3 | 2 | 3 | 15 | Phase B per removal | Two implementations of RTL isolation and truth chips to keep correct. |
| D6 | Two dependency-graph renderers (T03.C6) | Architecture | 3 | 3 | 4 | 12 | Phase B | Workspace Anatomy would otherwise inherit both. |
| D8 | `bridge/lensState.ts` adapts host routes into the retired standalone lens route model (`LensRoute`, `DEFAULT_ROUTE` from `lenses/navigation/route.ts`) | Code | 2 | 1 | 2 | 12 | Phase B | A second route model beside `nav/routes.ts` that every lens change must keep in step. |
| D7 | Name collision `EvidenceItem` (lens component vs Portfolio local function) | Code | 1 | 1 | 1 | 10 | None (rename) | Confuses search and future convergence. |

### Phased plan (alongside feature work)

1. **Now, no gate:** D1 (extend `SCREENS`, run the affected specs), D7 (rename the Portfolio local). One small MR each.
2. **With the RP-05 visual foundation (BACK-225/226):** route new and touched components through `--sem-*` (D4 adoption) and pick the shared primitive per
   role (D5). Removal of the losing token/component waits for Phase B.
3. **With Workspace Anatomy and the shared inspector (A05, A07):** D3 and D6 converge as part of building the replacement, then Phase B retires the rest.
4. **Phase B, per accepted replacement:** D2, D8 and every T01/T02 entry, alias first and remove last (see preconditions).

## Phase B preconditions (per item, owner-gated)

1. The replacement experience is merged **and accepted** (D14 PASS at an exact revision), not just implemented.
2. Function-by-function parity: every function in the rows above is reachable in the target, EN/AR RTL, keyboard, 320/375/768/1440, reduced motion,
   WebGL fallback where applicable; same permitted facts in city/list/inspector; no leakage in counts, ARIA, search or history.
3. Old links: a `parseHash` alias for every retired path, with unit and e2e Back/Forward proof, merged **before** the entry is removed.
4. `SCREENS` extended to the target routes and to `/access`, `/deployments`, `/review`, `/shadow` before any T02 change.
5. An explicit retirement diff, exact-revision regression and a demonstrated revert, approved by the owner. One item per MR; no big-bang deletion.

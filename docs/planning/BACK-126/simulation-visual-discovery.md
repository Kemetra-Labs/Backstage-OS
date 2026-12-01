# BACK-126 — Simulation & Visual Asset Discovery Brief

**Parent Epic:** `BACK-118` · **Planning Authority:** `BACK-126` ([software-factory-mvp-plan.md](./software-factory-mvp-plan.md))  
**Status:** Read-Only Discovery Brief · **Baseline `origin/main` SHA:** `58866af` (`PR #252`)  
**Date:** 30 Nov 2026 · **Principle:** *Design for Scale, Build Lean*

> **Evidence tags:** `SOURCE-VERIFIED` (inspected in repository/Jira/Confluence) · `LIVE-VERIFIED` (queried via `git`/`gh`/`twg`/web search) · `NOT RUN` · `MISSING`.

---

## 1. Phase 1 Audit Summary & Reuse Inventory

- **Repository state (`LIVE-VERIFIED`):** `origin/main` at `58866af`, `0` open PRs. All foundational VIE deliverables (`BACK-123` `#240`, `BACK-124` `#246`, `BACK-125` `#249`, `BACK-126` `#250`, `BACK-120` client seam `#251`) are merged.
- **Workshop provenance (`BACK-119 Q1`):** The 8-workshop / 55-decision VIE archive remains **MISSING** from repo, Jira, and Confluence (`KMC`/`RETAIL`); Jira `BACK-118`–`126` text and merged `main` code remain binding authority. Confluence module workshops (`83525714`, `82837565`, `M06`–`M09`, `M14`) are **Draft / Planning Baseline** and explicitly keep external engines behind Kawalys-owned capability ports.
- **Approved vs. Proposed:**
  - *Approved:* Single React app (`app/`), canonical authorized views/scenes, progressive rollout (`Stage A`–`D`), `three@0.187.0` + `@react-three/fiber@9.8.2` (`MIT`), `frameloop="demand"`, `prefers-reduced-motion` and `webglcontextlost` 2D fallback, native-first read-only observation (`BACK-166`/`167`), and enforcing `deploy/pilot/Caddyfile` CSP (`default-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'`).
  - *Proposed (Slice 1 `SIM-01`–`SIM-03`):* Pure event-sourced simulation kernel (`app/src/sim/`), synchronized 2D/3D Delivery Bay extending `ReviewRoom.tsx` behind an explicit `SIMULATED SCENARIO` toggle, zero new runtime deps, and zero CSP changes.

### Reuse Strategy
| Capability | Existing Source | Strategy |
| --- | --- | --- |
| Authorized scene & continuity | `app/src/view/{scene,scenePort,sceneLayout,reviewContinuity,authorize}.ts` | **REUSE / PARALLEL BRAND** (`FactoryScene` beside `Scene`) |
| 2D/WebGL2 Room host & inspector | `app/src/screens/ReviewRoom.tsx`, `review/ReviewInspector.tsx`, `review/webgl/ReviewWebglCanvas.tsx` | **REUSE & EXTEND** (same `SessionContext`, fallback shell, lazy WebGL2 chunk) |
| Virtual replay clock | `app/src/lenses/logic/replay.ts` | **REUSE** (`SPEEDS`, `advance`, `indexAt`, `msOfIndex`, `totalMs`) |
| Agent & dependency taxonomy | `app/src/contract/world.ts`, `server/src/reasoning/reasoning.types.ts` | **REFERENCE / ALIGN** (`AgentStatus`, `EdgeKind`, `TaskState`) |
| Codex & PR observations | `docs/planning/BACK-167/p0-codex-exec-mapping/contract.md`, `BACK-143` | **ALIGN** (`outcomeVerification` separate from agent self-report) |

---

## 2. Phase 2 — Simulation Architecture Comparison

Recommended pattern: **Native pure TypeScript event-sourced reducer + FSM transition rules + virtual replay clock** (`app/src/sim/`), zero React/DOM/WebGL imports and zero new dependencies:

| Candidate | Size (gz) | License | Verdict | Rationale |
| --- | --- | --- | --- | --- |
| **Pure TS reducer + `replay.ts` clock** | `0 KB` | In-repo | **GO (Slice 1)** | Matches `scene.ts` purity guards & `BACK-105`/`166` `init + apply(state, event)` semantics; 100% deterministic unit tests. |
| **Zustand v5** | ~1–3 KB | MIT | **DEFER** | Only needed if multiple distant React/R3F subtrees must share frame-rate refs; unnecessary inside `ReviewRoom`. |
| **XState v5** | ~15 KB | MIT | **NO-GO (Slice 1)** | Heavyweight for read-only projection/replay; revisit only if `BACK-169` adds multi-actor execution orchestration. |
| **Yuka (`0.7.8`) / Recast WASM** | 40–300+ KB | MIT / Zlib | **NO-GO** | `yuka` low activity (Sep 2022); `recast` WASM blocked by enforcing CSP; deterministic 4-station rails need only `CatmullRomCurve3` (`0 KB`). |

---

## 3. Phase 3 — Open-Source Visual Ecosystem Matrix

Evaluated against `react@19.3.1`, `@react-three/fiber@9.8.2`, `three@0.187.0`, `≤ 5 MB` cold budget, and `deploy/pilot/Caddyfile#L46` CSP (**no `'wasm-unsafe-eval'`, no `worker-src blob:`, no `img-src blob:`, no external CDNs**):

| Candidate | License / Attribution | Runtime / CSP Finding | Recommendation |
| --- | --- | --- | --- |
| **Kenney.nl** *(Space/Industrial/UI 3D)* | **CC0 1.0** (commercial OK, attribution optional) | Embedded GLB textures create `blob:` URLs blocked by `img-src 'self' data:`; **flat-material / vertex-color GLBs with 0 embedded images load cleanly under current CSP**. | **STRONGEST PROP CANDIDATE (`SIM-04` gated)** |
| **Quaternius** *(Modular Low-Poly Kits)* | **CC0 1.0** (commercial OK, attribution optional) | Same GLB embedded-texture CSP rule: strip/bake textures to materials or export `.gltf` + `/assets/*.webp`. | **CANDIDATE (`SIM-04` gated)** |
| **Poly Haven** *(HDRIs / PBR / Models)* | **CC0 1.0** (commercial OK, attribution optional) | High-res textures/HDRIs threaten `≤ 5 MB` & SwiftShader/Android budgets; must self-host (`connect-src 'self'`). | **DEFER** |
| **Blender + glTF 2.0 Exporter** | **GPLv3** tool (outputs unencumbered) | Offline asset normalization (scale, pivots, vertex colors, zero embedded textures). `0 B` runtime. | **RECOMMENDED (Offline Pipeline)** for `SIM-04` |
| **`gltf-transform` CLI** | **MIT** (`dedup/prune/weld/quantize`) | **CRITICAL:** `draco`, `meshopt` WASM, and `ktx2` require `'wasm-unsafe-eval'` + `worker-src blob:` (**blocked by current CSP**). Non-WASM passes (`dedup`, `prune`, `weld`, `simplify`, `quantize`) need zero runtime decoders or CSP edits. | **RECOMMENDED (Build-Time Non-WASM Only)** |
| **`@react-three/drei` v10.7+** | **MIT** | React 19 + R3F v9 compatible, but `<Environment preset>` fetches external CDN (blocked) and `<Text>` (troika) spawns `blob:` workers (blocked unless `useWorker: false`). | **DEFER** (use native `OrbitControls` from `three/examples/jsm`) |
| **`@react-three/postprocessing` v3.2+** | **MIT + Zlib** | Adds offscreen render passes threatening `≥ 30 FPS` on SwiftShader & Device B Android. | **NO-GO** until Device B headroom proven |

---

## 4. Phase 4 — First Simulation Slice & Gated Backlog (`SIM-01`–`SIM-05`)

- **First Scene ("Delivery Bay" in `ReviewRoom.tsx`):** Four architectural stations (`Dev desk` → `Review bay` → `Verification bench` → `Merge gate`), curved guide rails, authored/provisional dependency conduits, simulated Agent Beacons, bounded `450 ms` demand-rendered transitions (`frameloop="demand"` drops to `0` idle frames), and strict `SIMULATED SCENARIO — NOT LIVE ACTIVITY` separation (never shown in `LIVE` mode).
- **Ticket Sequence:**
  1. `SIM-01` Pure Event-Sourced Kernel & Provenance Firewall *(Slice 1 — zero new deps, zero CSP changes)*.
  2. `SIM-02` Synchronized Timeline Scrubber & 2D Delivery Bay Parity *(Slice 1 — reuses `replay.ts`)*.
  3. `SIM-03` 3D Delivery Bay Renderer *(Slice 1 — procedural-first, bounded `OrbitControls`, demand-animated)*.
  4. `SIM-04` Kenney CC0 flat-material GLB props + `PROVENANCE.md`. **Started 2026-12-01** on the owner's instruction, without waiting for Device B. Device B (mid-range Android Chrome) remains **NOT RUN**. Props are optional: a refused file leaves the box pad. No CSP change and no new runtime dependency.
  5. `SIM-05` *(Gated on `BACK-143` + `BACK-167`)* Observed Live Delivery Adapter (`mode: 'observed'`).
- **Decision Verdict:** **CONDITIONAL GO** for procedural-first Slice 1 (`SIM-01`–`SIM-03`) on a feature branch; **NO-GO** for WASM decoders, heavy postprocessing, CSP changes, or Stage D Campus expansion.

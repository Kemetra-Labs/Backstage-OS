# BACK-125 (VIE-07) — Technical Preview & Multidimensional Acceptance Gate

**Status:** **CONDITIONAL PASS (Fixture Technical Preview Ready)** · **Live Integration:** **BLOCKED on `BACK-120`**  
**Evaluated Against `origin/main` SHA:** `938c9d2f466014c8009d303d851d2e1453e6e300` (includes PR #240 `BACK-123` and PR #246 `BACK-124`)  
**Date:** 30 Nov 2026 · **Role:** VIE Engineering Lead  
**Authority:** `BACK-125` (VIE-07), `BACK-118`, [BACK-119 preflight](../BACK-119/preflight.md) (honest reporting: `PASS` / `FAIL` / `BLOCKED` / `NOT RUN`; provisional budgets scoped strictly to measured workload and devices)

---

## 1. Exact Checkpoints, CI & Upstream Status

| Artifact / Gate | Verified Reference | Status |
| --- | --- | --- |
| **Evaluated `main` Commit** | `938c9d2f466014c8009d303d851d2e1453e6e300` (`feat: BACK-124 visual state, interaction and evidence continuity (VIE-06) (#246)`) | **TESTED** |
| **PR #240 (`BACK-123` VIE-05)** | Merged `2026-11-30T16:03:50Z` · CI Run [46448745064](https://github.com/Kemetra-Labs/Backstage-OS/actions/runs/46448745064) (Depot Chromium + WebKit `11m43s`, `live-e2e`, `app-typecheck`, SonarCloud, Gate) | **PASS** (GitHub Actions) |
| **PR #246 (`BACK-124` VIE-06)** | Merged `2026-11-30T17:02:34Z` · CI Run [46466021614](https://github.com/Kemetra-Labs/Backstage-OS/actions/runs/46466021614) (Depot Chromium + WebKit `11m25s`, `live-e2e`, `server`, `app-typecheck`, SonarCloud, Gate) | **PASS** (GitHub Actions) |
| **Upstream Live Evidence Gate** | Jira: `BACK-120` **To Do** · `BACK-52` **In Progress** · `BACK-49` **In Progress** · `BACK-131` **In Progress** · `BACK-172` **In Progress** | **BLOCKED** (source-verified via `twg`) |

---

## 2. Reference Devices, Network & Workload Scope

Per [BACK-119 §6](../BACK-119/preflight.md#L89-L105), measurements below apply **only** to this scoped workload and environment—no universal performance claim is made:

- **Reference Device A (Measured):**
  - **OS / Runtime:** Microsoft Windows 11 Pro (`10.0.26300`), Node.js `v24.21.0`, headless Playwright Chromium (`v159.0.8154.6`).
  - **CPU / RAM:** AMD Ryzen 7 9800X3D (8 cores / 16 threads), `61.6 GB` RAM.
  - **Host GPUs / Measured WebGL2 Renderer:** Host has AMD Radeon RX 9070 XT (`32.0.32029.2010`) + AMD Radeon Graphics (`32.0.21045.29003`); headless Playwright Chromium executed WebGL2 via **SwiftShader CPU software rasterizer** (`ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`).
- **Reference Device B (Mid-Range Android Phone / Chrome):** **NOT RUN** (owner physical device test pending).
- **Real Network (Egypt → Cloudflare → Pilot Host):** **NOT RUN** (simulated locally with Chromium CDP throttling: `9 Mbps` download, `170 ms` RTT, cold cache).
- **Workload:** Fixture Code Review Room (`2` repositories, `22` PR monoliths total: `kemetra-labs/demo-checkout` with `2` PRs + `kemetra-labs/demo-checkout-api` with `20` PRs). Larger repository counts are not yet benchmarked.

---

## 3. Multidimensional Acceptance Scorecard (`BACK-125`)

| Dimension | Verdict | Measured / Observed Evidence at `938c9d2` |
| --- | --- | --- |
| **1. Visual Usefulness & Design Coherence (Fixture Preview)** | **PASS** *(awaiting owner sign-off)* | Verified in local Chromium screenshots across EN, AR/RTL, `?github=stale`, `?github=error`, and `375×812` mobile. Dark `#060B13` stage, gold `#DDAA57` selection ring, muted amber stale state, coral empty bay on down state, zero green/healthy cues for `unknown`. *(Minor pre-existing UI detail: `.demo` badge inside `<ScreenHeader>` wraps on `375px` width.)* |
| **2. Source Truth — Fixture vs. Live GitHub PR** | **PASS (Fixture)** / **BLOCKED (Live)** | Fixture path renders exact read states, draft states, idle durations, and `Whole list` / `At least 20` / `Not read` caps identically across 2D and 3D; unobserved `review`, `checks`, `diff`, `commits`, `author` stay `"Not read"`. **Live PR proof is BLOCKED on `BACK-120` / `BACK-52` / `BACK-49` / `BACK-131` / `BACK-172`** (`app/src/live/reads.ts` still has no `GET /api/portfolio/:projectId` client read). |
| **3. Authorization, Revocation & Non-Disclosure** | **PASS** | `scene.ts` brand/purity guards + `reviewContinuity.ts` (`100%` coverage) + `127/127` Vitest tests across 10 core/guard suites + `79/79` Playwright `nondisclosure.spec.ts` tests. `sceneViewFor` collapses locked/ended/signed-out sessions to `unavailable` and unmounts `<Canvas>`. |
| **4. Dependency, License & CSP Security Audit** | **PASS** | Exact MIT dependencies only: `three@0.187.0` (MIT), `@react-three/fiber@9.8.2` (MIT), `@types/three@0.187.0` (MIT). `@react-three/drei` not installed. `npm audit --omit=dev`: **0 vulnerabilities** (`220` total packages, `51` prod). Zero external CDN fetches; compatible with strict `deploy/pilot/Caddyfile` CSP (`script-src 'self'; connect-src 'self'`). |
| **5. Bundle & Transfer Size (`≤ 5 MB` target)** | **PASS (Device A / 22 PRs)** | `vite build` (`2.68 s`): default 2D `/review` transfers **`169,241 B` (`165.3 KB`)** compressed (`0 B` WebGL chunk). Lazy `ReviewWebglCanvas` + `vanilla` transfers **`253,629 B` (`247.7 KB` = `0.24 MB`)** compressed (`940.03 kB` raw); full 3D route cold transfer **`422,870 B` (`413.0 KB` = `0.40 MB`)** — **12× under the `≤ 5 MB` budget**. |
| **6. Cold-Cache Load Time (`≤ 3 s` target)** | **PASS (Device A + 9 Mbps/170 ms)** | **Local (`127.0.0.1`):** 2D ready in **`99 ms`**; 3D shell `h1` in **`102 ms`**, WebGL2 stage ready in **`910 ms`**. **CDP Throttled (`9 Mbps down / 170 ms RTT`):** 2D ready in **`578 ms` (`0.58 s`)**; 3D shell `h1` in **`618 ms`**, WebGL2 stage ready in **`1,420 ms` (`1.42 s`)** — well within `≤ 3 s`. |
| **7. Frame Rate & Demand Rendering (`≥ 30 FPS` target)** | **PASS (Device A / SwiftShader)** | Over `10 s` scripted interaction (`42` PR selections, `607` sampled frames) on software SwiftShader WebGL2: **median `59.9 FPS` (`16.7 ms`)**, **p95 `59.9 FPS` (`16.7 ms`)**, **max frame `16.8 ms`**, **`0` console errors**. Uses `frameloop="demand"` (`0` continuous RAF loop). |
| **8. Accessibility, EN/AR/RTL, Fallback & Regressions** | **PASS** | Local Chromium + CI/Depot Chromium & WebKit suites green (`review-room.spec.ts` `18/18`, `review-webgl.spec.ts` `16/16`, `nondisclosure.spec.ts` `79/79`, `verdict-evidence.spec.ts` `16/16`): `axe-core` WCAG 2.0/2.1/2.2 A/AA `0` violations in EN & AR at `1280×900` and `375×812`; `prefers-reduced-motion` skips WebGL chunk; `webglcontextlost` falls back cleanly with opt-in retry. |
| **9. Reference Device B (Android) & Live Pilot Host** | **NOT RUN** | Mid-range Android Chrome physical device benchmark and real Egypt → Cloudflare → pilot host run remain **NOT RUN** (no live host/user rollout authorized in `BACK-125`). |

---

## 4. Gate Decision & Next Boundaries

- **Technical Preview Recommendation:** **GO** for the **bounded, opt-in, fixture-backed Technical Preview** (`?scene=webgl2` / `List | 3D scene` toggle) inside the existing Kawalys application.
- **Live Integration & User Rollout:** **NO-GO / DEFERRED.** Live GitHub PR evidence remains blocked on `BACK-120` (`BACK-52` / `BACK-49` / `BACK-131` / `BACK-172`), and owner-only Personal Alpha / user admission remains gated on `BACK-51`, `BACK-64`, and `BACK-117`.
- **Next Gate (`BACK-126`):** Upon owner acceptance of this `BACK-125` scorecard and preview screenshots, `BACK-126` (VIE-08) may proceed with next-slice Software Factory planning (read-only planning, no deployment or spend authorized).

# Kawalys — synthetic frontend (BACK-6, BACK-10..13)

React + TypeScript frontend of Kawalys (Kemetra Mission Control), built against the accepted UX Blueprint v4 (BACK-5).
It started as the S1 Investigation Room (`INV-DEMO-7`, the simulated Retail Tower CI failure). It now has a shared
shell and every screen, all reading **one** synthetic world:

| Route | Screen |
| --- | --- |
| `#/` | Command Home |
| `#/portfolio` | Portfolio / Mission Overview (BACK-11) |
| `#/project/RT[/stock-sync]` | Project Intelligence with dependency map and table (BACK-12) |
| `#/investigation/INV-DEMO-7` | Investigation Room (BACK-6), plus the `INV-DEMO-9` summary case |
| `#/evidence/E-1?from=INV-DEMO-7` | Evidence Explorer |
| `#/decisions[/DEC-DEMO-3]` | Decision Inbox and detail, display only (BACK-13) |
| `#/agents`, `#/sources` | Agent activity and Source health, demo only |
| `#/map` | Mission map |
| `#/shadow`, `#/access` | Shadow and Access screens |
| `#/deployments` | Deployment registry, demo screen (BACK-204 H0, PR #259) |
| `#/review[/<sourceId>/<number>]` | Code Review Room: PR check runs and review state (BACK-143, PR #256); live mode reads the real PR path (BACK-120, PR #255) |

Review seed: `?persona=owner|technical|nontechnical&lang=en|ar`, kept in the URL across navigation.
Portfolio forced connector error (BACK-62): `?github=error|denied|timeout|malformed|empty` shows the GitHub reads panel for that
failure form, built in memory from the synthetic fixture (nothing is requested).
The Investigation Room's "Server-shaped demo records" panel (BACK-57) reads the committed synthetic `GET /investigations/:id`
and `GET /decisions` fixtures through `src/api`, with no request; Owner and Technical only.

**Demo data by default.** The default build has no backend, auth, real API, credentials, AI calls or agents, and makes no
request. Every link is inert.

## Live mode (BACK-51 P1)

The app calls the server only in live mode, same origin, through `src/live/http.ts` (owner decisions D1 (a) and D2 (a),
2026-11-26). `src/live/live.guard.test.ts` refuses a request API in any other file, and an import of `src/live/http` anywhere
but `src/live/reads.ts`.

- **Switch.** Build or serve with `VITE_KAWALYS_LIVE=1` (exactly `1`). Without it, the build is the fixture demo above.
- **Transport.** Relative `/api/...` paths only, `credentials: 'same-origin'`, JSON. `vite.config.ts` proxies `/api` to the
  BFF at `http://127.0.0.1:8787` with the prefix stripped (`server.proxy` and `preview.proxy`). No CORS: the session cookie
  is `__Host-`, `SameSite=Strict`.
- **Results.** 401 or 404 → not found (identical on purpose). 400 → invalid. 429 → rate limited. A network failure, or a
  502/503/504 from the proxy → unavailable. Any other failure, or a 2xx body that is not JSON → error. Every one is said in
  words through `StateBlock`, never as an empty list and never as healthy.
- **Reads.** Portfolio reads `GET /portfolio`. The Investigation Room reads `GET /investigations/:id` and
  `GET /decisions?investigationId=:id` for the case named by `?investigation=<uuid>` (`npm run local:up` in `server/`
  prints one). With no id it reads `GET /investigations` and opens the newest case this session can see, and says so in a
  note; an id in the address always wins. Both go through the same `src/api` adapters as the fixtures. Live panels show "Live: read from the Kawalys
  server" in place of the demo marker, and the `?github=` review seeds are ignored.
- **Sign-in (live only).** `/sign-in` (`src/live/signInPage.tsx`, BACK-117 D3(a)) loads the Descope web component by dynamic import, runs the magic-link flow, makes one exchange to `POST /api/auth/session`, then logs out of the SDK. The Kawalys session cookie is the only session. Without a session the server answers not found. Customers never sign in.
- **Decisions.** Recording a decision from the Investigation Room is covered by the live suite (`e2e-live/`) and by `npm run walk:local`. Demo builds only display decisions.

```bash
cd server && npm run local:up          # loopback Postgres + synthetic seed; prints the investigation id
cd server && npm run start             # BFF on 127.0.0.1:8787
cd app && VITE_KAWALYS_LIVE=1 npx vite  # or: VITE_KAWALYS_LIVE=1 npx vite build && npx vite preview
```

## Decision note: tooling (BACK-6 scope item 1, historical)

The versions below are the ones decided at BACK-6 and are kept as the decision record. They are superseded: the
current pins are in the table after this note.

The Product Definition leaves the bundler and UI library open. For this slice: **Vite 5 + React 18 + TypeScript
(strict)**, unit tests with **Vitest**, browser checks with **Playwright**. Vite gives a static build with no server
runtime, which fits a mock-only slice and keeps hosting open. React 18.3 is the current stable line most libraries
support. Vitest shares Vite's config and runs the contract rules in plain Node, so the rules stay pure functions with
no DOM test library. Playwright is already on GitHub main for the prototype (BACK-4); this app reuses that install
(same version 1.65.1, resolved from the repo root) instead of adding a second copy. **No UI component library and no
router**: the slice is one screen, and the design tokens come from the prototype's `css/app.css`. Any of these choices
can be revisited before S2.

| Package | Version | Why |
| --- | --- | --- |
| react, react-dom | 18.3.1 | UI runtime |
| vite | 5.4.21 | Dev server and static build |
| @vitejs/plugin-react | 4.3.4 | JSX transform for Vite |
| typescript | 5.6.3 | Strict type checking (`tsc --noEmit`) |
| @types/react, @types/react-dom | 18.3.12, 18.3.1 | React typings |
| vitest, @vitest/coverage-v8 | 2.1.9 | Unit tests and coverage |
| @playwright/test | 1.65.1 (repo root, not added here) | Browser smoke tests |

### Current pins (`app/package.json`, checked 2026-12-01)

| Package | Version | Note |
| --- | --- | --- |
| react, react-dom | 19.3.1 | UI runtime |
| vite | 6.4.6 | Dev server and static build (bumped in PR #262) |
| @vitejs/plugin-react | 4.3.4 | JSX transform for Vite |
| typescript | 5.6.3 | Strict type checking (`tsc --noEmit`) |
| vitest, @vitest/coverage-v8 | 4.1.12 | Unit tests and coverage |
| @playwright/test | 1.65.1 | Browser tests, a devDependency of `app/` |
| three, @react-three/fiber, @xyflow/react | 0.187.0, 9.8.2, 13.0.2 | 3D and graph views |
| @descope/web-component | 4.6.3 | Live-mode sign-in page only, loaded by dynamic import |

Versions are exact in `package.json` and locked in `package-lock.json`. Fonts are self-hosted: `src/lenses/styles/embed-fonts.css`
loads woff2 files bundled under `src/lenses/assets/fonts`, so the app makes no font request to a third party.

## Run

`app/` has its own lockfile and `@playwright/test` as a devDependency, so there is no repo-root install step.

```bash
cd app
npm ci
npm run check     # tsc --noEmit + unit tests with coverage
npm run build     # static build to app/dist
npm run e2e       # Playwright smoke (builds, then serves on 127.0.0.1:4178)
```

### Live end-to-end suite (BACK-51 P4)

```bash
(cd server && npm ci) && cd app && npm ci   # both package trees: the BFF test entry compiles from server/
npx playwright install chromium             # once per machine
npm run e2e:live                            # needs Docker running; Chromium only
```

`playwright.live.config.ts` starts two servers. First, the test-only BFF (`npm run e2e:serve` in `server/`): the real
`createApp` on a disposable Testcontainers PostgreSQL, a synthetic seed and a fake identity verifier (no Descope, no
secrets). Second, a live-mode build (`VITE_KAWALYS_LIVE=1`, into `dist-live/`) behind `vite preview` on 127.0.0.1:4178,
which proxies `/api` to the BFF on 127.0.0.1:8787. The tests in `e2e-live/` run the whole gate path (sign in, Portfolio,
Investigation, record a decision, see it with its creator, sign out) plus the negative, Arabic and privacy cases. The
first run pulls the Postgres image, so allow a few minutes. In CI this is the `live-e2e` job; it uploads
`live-e2e-test-results` on failure. The default `npm run e2e` never picks up `e2e-live/`.

## Structure

```
src/contract/   display contract types and pure rules (blueprint §8); world.ts types the shared synthetic world
src/fixture/    the one synthetic world (world.ts) and the INV-DEMO-7 case, with an integrity test
src/view/       pure persona views; evidence.ts is the single redaction allowlist for evidence on every screen
src/nav/        hash routes (no router library), route hook, demo search index
src/api/        adapters that return the fixture data or, in live mode, the server's read results
src/live/       live mode only: http.ts (the only module that names a request API), reads.ts, sign-in page and flow
src/app/        AppContext: persona, language, copy, route
src/shell/      top bar, sidebar, demo search, AppShell (the one <main>)
src/i18n/       EN/AR copy; shell.ts, strings.ts (S1) and screens/*; {braces} mark left-to-right tokens
src/components/ shared building blocks: truth/source chips, HealthTriad, StateBlock, Panel, DepGraph/DepTable,
                Timeline, Breadcrumbs, ScreenHeader, drawer, stage map
src/screens/    one module per screen, sub-parts in screens/<screen>/
src/styles/     tokens, app, shell, components; screens/*.css per screen
e2e/            Playwright: per-screen specs, flow.spec.ts (every route × persona × language), capture.spec.ts
```

Screenshots for owner review: `CAPTURE=1 ../node_modules/.bin/playwright test -c playwright.config.ts
e2e/capture.spec.ts --project=chromium` (after `npm run build`) writes to `docs/qa/kawalys-frontend/screens/`.

## Not in this build

Real data sources, AI calls and production identity. The default build has no request and no sign-in; live mode is opt-in and
reads only the synthetic BFF (see the live section above). Server-side redaction: persona views are presentation only.
Comparison against the owner's five reference images (not in the repo). The static prototype was removed (PR #257).

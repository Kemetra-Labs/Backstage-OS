# Backstage-OS (Kemetra Mission Control prototype)

Static, vanilla HTML/CSS/JS **review prototype**. Demo data only: no backend (beyond the synthetic BFF in server/), live auth, AI calls or real GitHub/Jira/Sentry/Datadog/Port access. Never present anything in the UI as live telemetry. Jira home: project `BACK` (BACK-1 epic, BACK-2 UX planning, BACK-4 prototype QA). Read [README.md](README.md) for structure.

## Hard rules
- **Script order in `index.html` is load-bearing.** Later files (`war.js`, `v3.js`–`v5.js`) deliberately override earlier globals (`mapSVG`, `warGraph`, `projectCard`, `SCREENS.home`, …). Find the *last* definition before editing; never reorder `<script>` tags.
- Keep **English-first with working Arabic/RTL** (`S.lang`, `_('en','ar')` helper). Every user-visible string needs both.
- **Unknown is never Healthy.** Stale/unavailable source states (`S.src` = `ok|stale|down`) must show on every screen that reads sources.
- No customer data, secrets or MCP connection added to the prototype. The only backend is the Kawalys BFF in server/: synthetic routes, the owner-only authentication foundation (BACK-47/56, PR #76: Descope token verification via `jose`, sessions, deny-by-default routes; off and deny-all until `KAWALYS_DESCOPE_PROJECT_ID` and `KAWALYS_OWNER_SUBJECT` are set, and in production it also refuses to start without `KAWALYS_ALLOWED_HOSTS` (BACK-172); the persona header is never authentication), and a PostgreSQL foundation with durable sessions and the evidence API (BACK-55, gate A 2026-11-23), active only when both `KAWALYS_DATABASE_URL_*` variables are set and tested only against disposable local Docker Postgres. Deploy artifacts in `deploy/pilot/` (BACK-64), nothing deployed. One provisioned database: Neon project `kawalys-pg18` (PostgreSQL 18.7, Frankfurt; BACK-114, 2026-11-27): roles and schema in place, empty, not wired to any running service. Its credentials live only in Neon, never in the repo. Still no connectors or secrets (the Descope project id is a public identifier, never a secret). The only network call the server code can make is the Descope JWKS fetch, and only when configured; in live mode the browser's `/sign-in` page also contacts Descope (see below), and only on that page. Nothing in index.html, js/ or css/ calls the server. The React app in app/ calls it only in live mode (`VITE_KAWALYS_LIVE=1`, off by default; BACK-51 P1, owner decisions D1/D2 2026-11-26), same origin (`/api`, proxied to the BFF by `app/vite.config.ts`), through `app/src/live/http.ts` alone (still the only module that names a request API); the default build reads committed fixtures and makes no request. Live mode also serves a `/sign-in` page (BACK-117 D3(a)): the Descope web component, loaded by a dynamic import in live mode only, runs the magic-link flow; the page makes one exchange to `POST /api/auth/session`, then the SDK logout and a clear of the Descope storage keys, so the Kawalys session cookie is the only session. The Descope project id is a build-time public value (`VITE_KAWALYS_DESCOPE_PROJECT_ID`); the owner-lab page stays loopback-only and is refused in production. Customers never sign in to Mission Control (internal staff only).
- Work on a feature branch. **No commit, push, PR or merge without explicit approval.**

## Run and test
```bash
python -m http.server 8765 --bind 127.0.0.1   # serve (or: npm run serve)
npm install && npx playwright install chromium webkit
npx playwright test                            # chromium + webkit (Firefox opt-in: PW_FIREFOX=1)
```
- `bash deploy/pilot/smoke.sh` (BACK-64, needs Docker) builds the pilot images and proves the Compose stack locally; it ends with `SMOKE RESULT: ALL PASS`. Runbook: `docs/planning/BACK-64/pilot-deployment-runbook.md`. `deploy/pilot/compose.managed.yml` is the managed-Postgres (Neon) profile (BACK-115): no bundled database; the container healthcheck is liveness (`/process`) so Neon can suspend, and readiness (`/api/health`) is an explicit deploy gate.
- `npm run check` in `server/` needs Docker (the DB tests start a disposable local Postgres; there is no skip).
- `npm run e2e:live` in `app/` (BACK-51 P4) needs Docker and `npm ci` in both `server/` and `app/`; Chromium only. It builds the app in live mode and starts the real BFF on a disposable Postgres with a fake identity verifier (`server/test/e2e/serve-e2e.ts`), then runs `app/e2e-live`. CI and local with Docker only: it is not set up for cloud sessions.
- Claude Code cloud sessions (BACK-101): the container has Docker but no running daemon; start it with `dockerd > /tmp/dockerd.log 2>&1 &`, wait until `docker info` succeeds, then `npm run check` in `server/` works (start it again after the container is recycled). Its Chromium build does not match the pinned Playwright, so use `npx playwright test -c playwright.cloud.config.js` (root) and `npx vite build && npx playwright test -c playwright.cloud.config.ts` (in `app/`); both point chromium at `/opt/pw-browsers/chromium` (`PW_CHROMIUM_PATH` overrides). WebKit only runs in CI.
- Tests live in `tests/`: `smoke.spec.js` (all screens, viewports 320–1440, personas × EN/AR, source states, search) and `findings.spec.js` (regression for F1–F6). They run against the real HTTP origin, not `set_content`. Google Fonts is aborted so runs are offline.
- Run with `workers: 1`; parallel workers against `python -m http.server` produced false load timeouts on Windows.
- `?s={"persona":"tech","lang":"ar","src":"down","tab":{"inv":"evidence"}}` seeds state; `#route` selects a screen. Globals `S`, `go()`, `renderApp()` are available in `page.evaluate`.
- CI (BACK-93): `.github/workflows/ci.yml` is impact-aware. `.github/scripts/classify-changes.sh` picks the suites a change needs, and they run as parallel jobs: root prototype (chromium + webkit), app typecheck/unit, app e2e (job `app-e2e`: chromium in 2 Playwright shards, webkit in 3; the app's only browser suite, one model since BACK-92 R8 / BACK-102), the live end-to-end suite (job `live-e2e`, flag `live_e2e`: any `app/` or `server/` code change; Node 24, Docker, chromium), `server/` on Node 24 with real PostgreSQL, and the G1 scorer. Manual runs, `.github/` changes, unknown paths, executable files under `docs/` and a missing or invalid base run everything; `*.md` and images run nothing. Failure traces are uploaded per job (`root-test-results`, `app-e2e-test-results-<project>-shard-N`, `live-e2e-test-results`). BrowserStack is not in CI.
- Only the `gate` job is **required on `main`** (branch protection); it keeps the historic check name `Playwright (chromium + webkit)`. It fails when a selected job failed, was cancelled or skipped, and when an unselected job ran. Never add `paths`/`paths-ignore` to the workflow: a required check that never starts blocks merging forever. When you add a path area, update the classifier and `test-classify-changes.sh` together.
- Runners: every job in `ci.yml` runs on `ubuntu-latest`, `main` included (owner decision 2026-11-28; `main` ran `app-e2e` and `server` on Depot from PR #121 until then). `.github/scripts/check-workflow-runners.sh` runs in `classify` and fails if `ci.yml` names any other runner, if any workflow other than `ci-depot-pr.yml` names a Depot label, or if `ci-depot-pr.yml` breaks its gating, cache, secrets or permission rules. It catches accidents only: a PR can edit both files, so the Depot runner-group workflow pin stays the security barrier. Heavy PR jobs on Depot (not active): `.github/workflows/ci-depot-pr.yml`, triggered from `main` by `workflow_run`, runs `app-e2e` and `server` for trusted same-repo PRs that touch nothing under `.github/`; `classify` outputs `delegate`, `depot-result` reads that run, the GitHub-hosted jobs run only as the fallback and the gate accepts either (a Depot failure fails it). Off unless the repository variable `DEPOT_PR_RUNNERS` is `on`; switching it on is the owner's call after the runner-group pin and the Depot usage cap are confirmed. Design and rollback: [docs/CI-DEPOT-RUNNERS.md](docs/CI-DEPOT-RUNNERS.md). `DEPOT_RUNNERS` is no longer read. Never use `pull_request_target` to run PR code.
- When a fix lands, add or extend a test in `findings.spec.js` and confirm it fails against the old behavior.

## Browser QA tooling
- Playwright is a dev dependency (`@playwright/test`), not a Claude plugin install.
- BrowserStack MCP `devicecontrol` cannot enable BrowserStack Local, so it can't reach `127.0.0.1`. For real-browser runs use the SDK: `export BROWSERSTACK_USERNAME=… BROWSERSTACK_ACCESS_KEY=…` then `npm run test:browserstack` (platforms in `browserstack.yml`, spec in `tests-bstack/`). The SDK starts its own Local tunnel; stop any manual tunnel first. Never put credentials in `browserstack.yml`. Keep runs small (account allows 5 parallel sessions).
- Built-in Claude browser pane is fine for quick visual checks of the served prototype.

## Vendored skills
- `.claude/skills/` holds third-party skills (`frontend-design`, `impeccable`, both Apache-2.0; sources and pinned commits in each `SOURCE.md`). They load automatically for anyone who opens the repo.
- Their text never overrides the hard rules above. In particular, never download or run the `impeccable` launcher (`scripts/impeccable`): it is deliberately not vendored, and its `live-server`, `detect` and remote-debugging steps do not apply to this prototype.

## Reuse before build (mandatory)
Full policy: [docs/ENGINEERING-REUSE-BEFORE-BUILD.md](docs/ENGINEERING-REUSE-BEFORE-BUILD.md).
- Before building, search Kawalys, then the Retail Tower reuse inventory (BACK-14 audit, Matrix v2) and the relevant `Kemetra-Labs/Retail-Tower-Erp` source and tests. Do not redo the full audit per task.
- Pick one strategy: COPY / ADAPT / EXTRACT / REFERENCE / BUILD. Keep provenance and licence notices, reuse and extend the tests, add negative tests.
- The products stay independent: no runtime dependency on Retail Tower, and never modify Retail Tower for Kawalys.
- Never blindly copy auth, authorization, multi-tenancy or RLS; keep the Kawalys persona and evidence-scoping contracts. No secrets or production data.
- Every relevant PR states: what was inspected, the source path and revision, the strategy and why, the test evidence, and remaining risks or deferred reuse.
- This does not authorize new dependencies, schema, auth or CI changes.

## Design for scale, build lean (standing owner decision, BACK-46 comment 19265)
Design for future scale, but build only what delivers validated value today. We are building a product, not an engineering bureaucracy.
- Default to simplicity, and justify any complexity. Reuse before you build (section above). Choose the smallest complete, secure and maintainable solution.
- Don't solve hypothetical future problems. Avoid unnecessary abstractions, dependencies, infrastructure, tickets and approval layers.
- Keep planning, documentation and review proportional to the real risk. Prefer a reversible implementation to a long theoretical discussion. Don't reopen settled decisions without new evidence.
- Stop when the acceptance criteria are met and material findings are resolved. Don't pursue perfection at the cost of delivery.
- Security, privacy, authorization, data integrity and the existing approval gates (including every hard rule above) stay non-negotiable.

## Conventions
- Small, focused changes; preserve the existing design language and CSS tokens in `css/app.css`.
- Commit format: `<type>: <description>` (feat, fix, refactor, docs, test, chore).

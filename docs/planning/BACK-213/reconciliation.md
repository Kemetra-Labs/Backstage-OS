# BACK-213: architecture documentation reconciliation (docs only)

Date: 2026-12-01. Base: `origin/main` c67dd26 (PR #262). Ticket: AR-05 [DOCS ONLY] in Jira BACK-213.
Strategy: EDIT in place (existing docs corrected, planning history kept as is). No code, config, dependency,
CI, schema or infrastructure change. Status: for owner review. Not committed or pushed until approved.

## Claims corrected

| File | Was | Now | Evidence |
| --- | --- | --- | --- |
| `README.md` | "No backend ... no live authentication"; BFF "has no database, connectors or secrets" | Default build makes no request; live mode is opt-in; BFF foundations listed, each off until configured; nothing deployed | `app/src/live/`, `server/src/config/`, `server/src/create-app.ts` |
| `README.md` | Authentication and permissions listed as out of scope | Only production authentication is out of scope | `server/src/auth/` |
| `server/README.md` | "nothing is provisioned"; "nothing in the prototype or app/ calls the server" | Neon `kawalys-pg18` noted (BACK-114, not wired); legacy prototype removed (PR #257); app calls the server in live mode only | `CLAUDE.md`; commit `21a6ee2` |
| `server/README.md` | BACK-52 mapper: "no transport, no network, no token, no GitHub App" | Fetch transport, App-token and refresh scheduler exist; inactive without DB, App settings and `KAWALYS_GITHUB_REFRESH_MINUTES`; the mapper is called by `github.runner.ts` | `server/src/connectors/github/`, `server/src/create-app.ts` |
| `server/README.md` | CI "in the required job" | The `server` job of `ci.yml`; the `gate` job reads its result | `.github/workflows/ci.yml` |
| `app/README.md` | Route table without map, shadow, access, deployments, review | Rows added (deployments is a demo screen, PR #259; review room PR #255/#256) | `app/src/App.tsx` |
| `app/README.md` | "Not yet: no sign-in (P2)... no decision form (P3)" | `/sign-in` exists (BACK-117 D3(a)); decisions are covered by the live suite | `app/src/live/signInPage.tsx`, `app/e2e-live/` |
| `app/README.md` | BACK-6 tooling table read as current (React 18, Vite 5, Vitest 2) | Marked historical; current-pins table added (React 19.3.1, Vite 6.4.6, Vitest 4.1.12) | `app/package.json` |
| `app/README.md` | Playwright from repo root; `npm install` at root | `@playwright/test` is an `app/` devDependency; `npm ci` in `app/` | `app/package.json`; no root `package.json` |
| `app/README.md` | "Fonts not fetched from any CDN; local font stack" | Self-hosted woff2 fonts | `app/src/lenses/styles/embed-fonts.css` |
| `app/README.md` | "The static prototype is unchanged" | Prototype removed (PR #257) | commit `21a6ee2` |
| `CLAUDE.md` | "Demo data only ... live auth ... real GitHub access" | Demo by default; live opt-in; gated foundations listed | `app/vite.config.ts`, `server/src/` |
| `CLAUDE.md` | "The only network call ... is the Descope JWKS fetch"; "still no connectors" | Also the gated GitHub App token and read-only GET transport; no connector is active | `server/src/connectors/github/` |
| `docs/DEPLOY-KAWALYS.md` | "Nothing here is set up yet" with no date | Dated status: nothing deployed; BACK-128 reported done, not verified in the repo | BACK-213 description |

## Checked, already correct (no change)

- `CLAUDE.md` CI paragraph: job names match `ci.yml` (`app-check`, `app-e2e`, `server`, `live-e2e`, `g1`, `pilot-smoke`, `gate`). Every job runs on `ubuntu-latest`.
- `docs/CI-DEPOT-RUNNERS.md` already carries a current-state status line since PR-A.
- `deploy/pilot/compose*.yml` `cap_drop: [ALL]` is present on the services (PR #261).
- `server/README.md` versions (NestJS 12.6.0, TypeScript 6.0.3, Jest 30.5.2) match `server/package.json`.

## Not changed: needs evidence or owner input

- **BACK-52 real manual read** (listed in BACK-213 as done): no artifact in the repo. `docs/planning/BACK-52/` is not edited and nothing is claimed.
- **BACK-128 key rotation**: no rotation record or secret status in the repo. Reported, not verified.
- **Neon `kawalys-pg18`**: taken from `CLAUDE.md`. Not re-checked against Neon in this session.
- **Jira, Confluence and Atlassian modules** under `server/src/connectors/`: no network call found by grep, and their wiring was not traced. Not described beyond the GitHub note above.
- **Release 7 and S5 owner steps**: status not verifiable from the repo.
- **`docs/planning/`**: kept as history (ADR retention). Dated claims there (for example BACK-184 "inactive") are not edited.

## Validation

| Check | Result | Note |
| --- | --- | --- |
| Relative Markdown links in the five edited files resolve | PASS | Scripted check, 0 broken |
| Claims in the table above against source files | PASS | Each row cites its evidence |
| `app` typecheck, unit and e2e; `server` checks | NOT RUN | Docs-only change, no code touched |
| Live or deployed behaviour | NOT RUN | No deployment access; nothing deployed |

Remaining risk: the tree moves. Re-check this list against `main` before the PR is merged.

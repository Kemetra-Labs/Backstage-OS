# Local run with no credentials (BACK-61)

Proves the owner workflow on a clean checkout with synthetic data only: Portfolio, open an investigation, record a decision, read it back with its audit row. No Descope, GitHub, Jira or any other real credential is used.

## Prerequisites
- Node 24 and Docker running (the database is a disposable local Postgres started by Testcontainers).
- Chromium for Playwright.

## One command
```bash
(cd server && npm ci) && (cd app && npm ci && npx playwright install chromium && npm run walk:local)
```
`walk:local` (`app/package.json`) builds the app in live mode, starts the real BFF on a throwaway Postgres seeded by the same code as `npm run local:up`, signs the owner in with a fake token, and runs `app/e2e-live/local-walk.spec.ts`. It ends with `1 passed`. The container is removed when the run ends.

## What the walk proves
1. Portfolio lists the seeded project and nothing from another workspace.
2. The seeded investigation opens with its records.
3. A decision recorded from the UI, citing a record, is stored.
4. `GET /api/decisions` returns it with the cited record and its creator.
5. The audit row (`decision.recorded`) written in the same transaction names the same user and carries a request id.

## Why this cannot become a production auth bypass
The fake identity verifier lives only under `server/test/` and is wired only by `server/test/e2e/serve-e2e.ts`. Nothing in `src/` can select it:
- `buildAuth` throws when `NODE_ENV=production` and any override is passed; `src/main.ts` passes none.
- The test entry refuses `NODE_ENV=production` and an already configured database.
- The build compiles `src/` only; the pilot image copies `src/` and `migrations/` only.
- `server/test/auth/no-bypass.spec.ts` fails if any of these change; `server/test/evidence/source-callers.guard.spec.ts` fails if `src/` imports test code.

## Limits
- This is the supported credential-less path. Browsing the seeded data by hand is not possible: the browser sign-in page talks to Descope, and `npm run local:up` seeds a synthetic owner no real token matches (see `server/README.md`).
- CI runs this walk inside the `live-e2e` job. Local runs need Docker.

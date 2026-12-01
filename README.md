# Backstage-OS · Kemetra Mission Control (prototype)

Internal review prototype of Kemetra Labs' Unified Mission Control: portfolio, investigation, decisions and agent
visibility for authorized Kemetra staff (Owner, Technical, Non-Technical personas).

**Everything shown in the default build is demo data.** The default build makes no request. Live mode
(`VITE_KAWALYS_LIVE=1`, off by default) reads the synthetic Kawalys BFF in `server/`, which is not deployed. No
Jira/Sentry/Datadog/Port access is active, no AI calls run, and there is no customer or tenant data. The owner-only
sign-in is a foundation that stays off until it is configured. Nothing in the UI is live production telemetry.

Product name is "BackStage / Mission Control". A future brand is not decided.

## Run locally

The app is the React/Vite app in `app/` (see [app/README.md](app/README.md)):

```bash
cd app && npm ci && npm run dev
```

The default build reads committed synthetic fixtures and makes no request. Fonts are self-hosted.

## Structure

```
app/      the Kawalys React app (the only UI): screens, lenses, fixtures, unit tests and Playwright e2e
server/   synthetic NestJS BFF, auth foundation and PostgreSQL evidence API (see server/README.md)
deploy/   pilot deployment artifacts (nothing deployed)
docs/     planning, QA and decision records
```

The earlier static vanilla prototype (`index.html`, `js/`, `css/`, with its own Playwright suite) was retired; it
remains in git history before the retirement commit.

## Scope

Prototype only. Out of scope for now: a production control plane, live source-system adapters (the GitHub read-only
transport in server/ is implemented but inactive, see BACK-52 in server/README.md), AI provider calls, agent execution,
production authentication and permissions, and deployment.

## Synthetic BFF (server/)

`server/` holds a NestJS service (the Kawalys BFF). Its routes return synthetic data (BACK-69, T0). `app/` calls it
only in live mode. Several parts stay off until they are configured through `KAWALYS_*` variables:

- an owner-only Descope authentication foundation (BACK-47/BACK-56), which denies everything until its settings are set;
- a PostgreSQL foundation and evidence API (BACK-55), active only when both `KAWALYS_DATABASE_URL_*` variables are set;
- a GitHub read-only transport (BACK-52), inactive without the GitHub App settings and a refresh interval.

Nothing is deployed. It needs Node 24. See [server/README.md](server/README.md) for commands, routes, error behaviour and rollback.

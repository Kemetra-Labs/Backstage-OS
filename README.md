# Backstage-OS · Kemetra Mission Control (prototype)

Internal review prototype of Kemetra Labs' Unified Mission Control: portfolio, investigation, decisions and agent
visibility for authorized Kemetra staff (Owner, Technical, Non-Technical personas).

**Everything shown is demo data.** No backend, no real GitHub/Jira/Sentry/Datadog/Port access, no AI calls, no
live authentication, and no customer or tenant data. Nothing in the UI is live production telemetry.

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

Prototype only. Out of scope: backend or control plane (the synthetic BFF in server/ is the only exception; see server/README.md), source-system adapters (MCP/REST/webhooks), AI provider
calls, agent execution, authentication and permissions, deployment.

## Synthetic BFF (server/)

`server/` holds a small NestJS service that returns synthetic data only (BACK-69, T0). It has no database, connectors or secrets, and `app/` calls it only in live mode (off by default). It carries an
owner-only Descope authentication foundation (BACK-47/BACK-56) that does nothing until Kawalys Descope configuration is set.
It needs Node 24. See [server/README.md](server/README.md) for commands, routes, error behaviour and rollback.

# BACK-138 LI-A05: curated identity map file and loader

Status: implemented on a merge request. Not deployed. No real mappings yet.

## Decision it implements

Owner decision on BACK-138 Q2/Q3 (2026-12-03): curated product identity records live in a versioned file in the repository,
curated only by the owner through a reviewed merge request. The server runs `validateMap` on it at startup and fails closed.
There is no migration and no new persistence authority. Real mapping content goes in a separate merge request that the owner
approves.

## What is in place

| Piece | File | Role |
|---|---|---|
| Curated file | `server/src/portfolio/curated-product-map.ts` | Version 1 data, empty (`workspaces: []`). The shape is documented in the file header. |
| Loader | `server/src/portfolio/product-map-file.ts` | `loadCuratedProductMap`: strict parse, then `validateMap` per workspace. `identityView`: joins records to the portfolio rows. |
| Startup | `server/src/create-app.ts` | Loads the file next to the other fail-closed configuration, with or without a database. |
| Read path | `server/src/portfolio/portfolio.repository.ts` | `identity(workspaceId, user)` returns the reader's `VisibleMap` from the same rows as the portfolio list, with `capped` as on the list. |

The file is a TypeScript module exporting `unknown`, not a JSON file. The server image copies only `server/src`, so a JSON file
elsewhere would not ship. Typing it `unknown` keeps the loader as the only gate: a hand edit cannot skip a check.

## Rules

- **Strict parse.** Every object must have exactly its keys, so a misspelt or extra key is an error. Ids are lower-case UUIDs
  (the database returns lower-case text and lookups are exact), unique across the whole file, and never `schema:` ids (those
  belong to the database adapter). Status is `verified`, `unresolved` or `ambiguous`. Provenance has
  `by`, `at` (an ISO date whose calendar day exists) and `basis`, and the loader stamps it `origin: 'curated'`.
- **Startup validation.** Projects and sources live in the database, so each referenced id stands in as a placeholder row. That
  checks every rule that does not need live rows: ids, product keys, paths, supersede chains, duplicates, case collisions, and
  one product per project. Any issue is a `ConfigError`, and `main.ts` exits before listening. The message names the rule and the
  record id, nothing else.
- **Read.** The rows are the portfolio read: projects the reader can see through a granted GitHub source, at most
  `PROJECT_LIMIT`, ordered by key. They are both the live rows and the reader scope. `scopeMap` then cuts the curated records to
  that scope and validates the cut again. A curated record never adds a project or a source, and records that clash with the
  live rows (for example, repeating a home mapping) make the view `unavailable`, never partial. When the reader can see more than
  `PROJECT_LIMIT` projects, `identity()` returns `capped: true`, so a cut view is never presented as the whole map. Jira and
  Confluence sources are outside the portfolio read, so curated mappings to them drop out.
- **No route yet.** `identity()` is not exposed. Exposing it changes the API shape, so it needs the app parity fixture and the
  UI slice (BACK-230 scope item 2).

## Test evidence

- `server/test/portfolio/product-map-file.spec.ts`: 54 tests. These cover the committed file, the strict parse (25 refusals),
  `validateMap` at startup (17 refusals and the issue cap), and `identityView` (scoping, no leaks, a clash gives unavailable, candidates).
- `server/test/portfolio/product-map-file-db.spec.ts`: 6 tests on disposable Postgres. They cover the owner view, a partially
  granted reader, a reader with no grant, a revoked grant, no curated records, and a clash that leaves the portfolio list unchanged.
- `server/test/portfolio/portfolio-cap-db.spec.ts`: the identity view reads the same capped rows (`PROJECT_LIMIT`) and reports `capped`.
- Full `server` `npm run check` (typecheck and every suite, Docker Postgres) passed locally before the review fixes; the changed
  suites passed again after them.
- Mutation check: disabling the startup throw fails 15 tests.
- Reviews: /simplify (four angles), /code-review at high effort, /security-review (no findings). Code review: two important
  findings fixed (`capped`, lower-case ids) and two nits fixed (impossible dates, an id reused across workspaces). Two nits sit
  in LI-A02's product-map.ts and are left for that module: `byKey` sorts with `localeCompare` while SQL orders by collation
  (they can differ for some keys with `-`), and `resolveSource` / `resolveLocation` have no caller yet.

## Remaining and gated

- Real mapping content: a separate merge request that the owner approves.
- A route and UI for the identity view: BACK-230 scope item 2 (accessible list, EN/AR), with the app parity fixture.
- Districts (documented groups) stay `unknown` until a group record exists.

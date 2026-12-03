# BACK-124 · LI-B01 · View context continuity (RP-02/A01, QG-06, AJ-03)

Status: contract and host continuity implemented. No screen reads the context yet.

## What it is

One typed `ViewContext` (`app/src/nav/context.ts`) says what the user is looking at inside a screen. The route says
which screen. The context travels in the search part of the hash, beside the route:

```
#/project/RT/stock-sync?product=RT&component=stock-sync&case=INV-DEMO-7&at=2026-12-01T09:00:00Z
```

| Field       | URL key            | Shape                                                    |
|-------------|--------------------|----------------------------------------------------------|
| `product`   | `product`          | id (`[A-Za-z0-9._-]{1,64}`, the routes.ts id shape)      |
| `component` | `component`        | id; only together with `product`                         |
| `case`      | `case`             | investigation id                                         |
| `evidence`  | `evidence`         | evidence id                                              |
| `at`        | `rev` **or** `at`  | a revision id, or a second-precision UTC instant (`Z`)   |
| `filter`    | `filter`           | id-shaped token; each screen owns its vocabulary         |

The keys never collide with the evidence route's `from` or the page's `?persona=&lang=` (those live before the hash).

## Contract

- The route path wins where both name the same thing (`#/project/RT?product=KH` is project RT). An adopting screen
  reports the disagreeing field as an `invalid` fallback; it never lets the context override the path.
- `readContext(hash)` returns the well-formed parts and a list of `fallbacks`. A malformed value, a component without
  its product, or both `rev` and `at` (two points in time) is an `invalid` fallback. Nothing is guessed or repaired.
- A key given twice (`product=RT&product=KH`, `rev=a&rev=b`) is an `invalid` fallback too: two requests, pick neither.
- `formatContext(ctx)` writes keys in one fixed order, never writes a value `readContext` would refuse, and writes
  values unescaped (they are URL-safe), so a generated link and a hand-typed one are the same string.
- `hrefWithContext(route, ctx)` is `hrefFor(route)` plus the context, after the route's own parameter (evidence
  `from`). With no context it is exactly `hrefFor(route)`. `routes.ts` only gained two exports, `isId` and
  `searchOf`, so both modules share one id shape and one way to read a hash's search part.
- `hrefCarrying(currentHash, next)` carries the current well-formed context to the next screen. Fields the next path
  names (project: product and component; investigation: case; evidence: evidence, and case when `from` is set) are
  left to the path, and `filter` stays with the screen that owns its vocabulary.
- `resolveContext(read, policy)` applies what the viewer may see. The policy is one check per field. A field with no
  check is not applied (fail closed). Each removed part is reported as `unavailable`:
  - `unavailable` covers both "not there" and "not permitted", so a fallback never confirms that a hidden record
    exists (no existence oracle).
  - A policy check that throws counts as "not permitted" (same `unavailable` reason).
  - A component falls back with its product, and is checked only together with a permitted product.
  - **No silent time switch.** When `at` falls back, the screen shows the present and must say that the requested
    point in history is not shown.

## Tests

- `app/src/nav/context.test.ts`: read/format, malformed values (impossible dates, offsets, milliseconds, over-long
  ids), repeated keys, the `rev`/`at` conflict, the component-without-product rule, round trip through `hrefFor`
  and `parseHash` for eleven route shapes and four contexts, carrying and path-owned fields, fail-closed policy,
  a throwing policy check, time fallback, no existence oracle.
- `app/e2e/context-continuity.spec.ts`: a deep link with a context opens its screen and keeps the context; the
  evidence `from` parameter coexists; Back and Forward restore each screen with its own context; a reload and the
  persona and language switches keep it; a malformed context never turns a screen into "not found".
- `src/nav/context.ts` is on the `vite.config.ts` coverage `include` list, so the 80% gate measures it.

## Not in this slice (next slices adopt it screen by screen)

- No screen reads or writes the context yet. In-screen links (`hostNav.navigate`/`replace`, `MapPanel`,
  `MissionMapLens`, search results) still build hrefs without it, so following a link inside a screen drops the
  context today. Each adopting screen switches to `hrefCarrying`/`hrefWithContext` and renders `fallbacks` in EN and AR.
- The visible fallback notice (copy in `app/src/i18n`, both languages) and its e2e proof belong to the first adopting
  screen, since the i18n tables are owned by a parallel slice.

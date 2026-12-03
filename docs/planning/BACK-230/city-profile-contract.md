# BACK-230 (LI-A03, N01): Living City architectural profile contract

Status: **implemented as a pure contract**, scope item 1 of BACK-230. Not wired to any route, app screen or database. City
projection (scope item 2) stays gated on RP-03/04/05, and live wiring stays gated on the BACK-138 Q2/Q3 owner decisions.

## What it is

`server/src/portfolio/city-profile.ts` exports `cityProfile(view)`. Its only input is the reader-scoped identity view that
`scopeMap` returns (`server/src/portfolio/product-map.ts`, LI-A02 / BACK-138, MR !268). It returns one deterministic profile.

| W03-D02 term | Projected from | Rule |
|---|---|---|
| City | the reader's scoped view | An unavailable view gives `{ state: 'unavailable' }`, never a partial city. |
| Building | a visible product with at least one verified, visible project | Sorted by key, then id. |
| District | documented group | No group record exists yet, so every district is `'unknown'`. Never guessed from names or keys. |
| Floor | a known component: a project with a verified membership in that product | Carries its verified repository locations and topology. |
| Bridge | an evidenced link | Two buildings that share at least one verified repository source. The shared source ids are the evidence. |
| Satellite | contextual mission | Not projected: no identity record exists for it. |

Everything unresolved goes to `unknown`:

- projects with no verified product (unresolved, ambiguous, retracted or missing membership);
- granted sources that no verified mapping places in a visible project;
- every unresolved or ambiguous repository candidate.

A Jira or Confluence source stays linked context. It is never a repository on a floor and never bridge evidence.

## Guarantees and their tests (`server/test/portfolio/city-profile.spec.ts`)

| Acceptance (BACK-230) | Test |
|---|---|
| Same reader scope gives byte-identical output (EV-01) | Same input twice, and every record list reversed, serialize to the same bytes. |
| Hidden sources cannot change counts, order or text (AJ-07) | A narrow reader gets the same bytes with and without hidden projects, ungranted sources, a hidden bridge and a broken hidden record. |
| Nothing derived from names; unresolved is Unknown | Renaming products, projects and refs to collide changes only the name fields. Unverified memberships and candidates land in `unknown`. |
| Form never encodes health or value (EP-04) | The output's field set is pinned to identity and structure fields: no status, score, activity or size metric. |

Not covered here (later slices of BACK-230): visual rendering, the accessible list, AJ-02/AJ-08 parity, the FC-01 comparison,
and EN/AR strings. This module produces no user-visible text, so it adds no i18n entries.

## Reuse

- REFERENCE/EXTEND: `scopeMap` and its `VisibleLocation` / `VisibleProject` types are reused as is. Scoping, validation and the
  verified-only rule are not reimplemented; this module only reshapes an already-scoped view.
- Test fixtures follow `server/test/portfolio/product-map.spec.ts`.
- No new dependency, schema, route, app change or CI change.

## Remaining risks

- Districts stay `'unknown'` until a documented group record is ratified and persisted (BACK-138 Q3).
- Bridges use only shared repository sources. Other evidenced links (for example cross-project dependencies) need their own
  verified records before they can appear.

## Local test evidence

`server/`: `jest test/portfolio/city-profile.spec.ts`: 10/10 passed (Node 22 in a cloud session, against the main `product-map.ts` at bc133102; CI runs Node 24).
A mutation that lists every granted source as Unknown made 3 tests fail, so the suite detects that regression.

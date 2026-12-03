# BACK-230 (LI-A03, N01): Living City architectural profile contract

Status: **implemented as a pure contract**, scope item 1 of BACK-230. Not wired to any route, app screen or database. City
projection (scope item 2) stays gated on RP-03/04/05, and live wiring stays gated on the BACK-138 Q2/Q3 owner decisions.

## What it is

`server/src/portfolio/city-profile.ts` exports `cityProfile(view)`. Its only input is the reader-scoped identity view that
`scopeMap` returns (`server/src/portfolio/product-map.ts`, LI-A02 / BACK-138, MR !268). It returns one deterministic profile.

| W03-D02 term | Projected from | Rule |
|---|---|---|
| City | the reader's scoped view | An unavailable view, or one that does not hold together (repeated ids, a product and project that disagree, a location naming a source outside the view), gives `{ state: 'unavailable' }`, never a partial city. |
| Building | a visible product with at least one verified, visible project | Sorted by key, then id. |
| District | documented group | No group record exists yet, so every district is `'unknown'`. Never guessed from names or keys. |
| Floor | a known component: a project with a verified membership in that product | Carries its verified repository locations, its linked Jira/Confluence sources and its topology. |
| Bridge | an evidenced link | Two buildings whose verified paths overlap in one repository source (the whole source, or one path inside the other). Disjoint subtrees of a monorepo are neighbours, not a link. The source ids are the evidence. |
| Satellite | contextual mission | Not projected: no identity record exists for it. |

Everything unresolved goes to `unknown`:

- projects with no verified product (unresolved, ambiguous, retracted or missing membership);
- granted sources that no placed floor holds (unmapped, or mapped only to projects with no verified product);
- every unresolved or ambiguous repository candidate.

A Jira or Confluence source stays linked context (`linkedSources`). It is never a repository on a floor and never bridge evidence.
Every list is sorted by code-unit order on keys and ids, never by a name or locale, so renaming a repository reorders nothing.

## Guarantees and their tests (`server/test/portfolio/city-profile.spec.ts`)

| Acceptance (BACK-230) | Test |
|---|---|
| Same reader scope gives byte-identical output (EV-01) | Same input twice, every record list reversed, and a reordered scoped view all serialize to the same bytes. |
| Hidden sources cannot change counts, order or text (AJ-07) | A narrow reader gets the same bytes with and without hidden projects, ungranted sources, a hidden bridge and a broken hidden record. |
| Nothing derived from names; unresolved is Unknown | Renaming products, projects and refs to collide changes only the name fields. Unverified memberships and candidates land in `unknown`. |
| Form never encodes health or value (EP-04) | The field set of every output object (building, floor, location, bridge, unknown entry) is pinned: no health, score, activity or size metric. The only `status` is identity status on an Unknown candidate. |

Not covered here (later slices of BACK-230): visual rendering, the accessible list, AJ-02/AJ-08 parity, the FC-01 comparison,
and EN/AR strings. This module produces no user-visible text, so it adds no i18n entries.

## Reuse

- REFERENCE/EXTEND: `scopeMap` and its `VisibleLocation` / `VisibleProject` types are reused as is. Scoping, validation and the
  verified-only rule are not reimplemented; this module only reshapes an already-scoped view.
- Test fixtures follow `server/test/portfolio/product-map.spec.ts` (LI-A02, on main since !268).
- No new dependency, schema, route, app change or CI change.

## Remaining risks

- Districts stay `'unknown'` until a documented group record is ratified and persisted (BACK-138 Q3).
- Bridges use only overlapping paths in shared repository sources. Other evidenced links (for example cross-project dependencies)
  need their own verified records before they can appear.
- Deferred to scopeMap (not changed in this slice): its own sort uses `localeCompare` and orders sources by ref, so this module
  re-sorts; and `holdsTogether` does not cross-check a location's provider/ref against the source list (all data still comes
  from the reader's view).

## Review and test evidence

- `server/`: `jest test/portfolio/city-profile.spec.ts`: 12/12 passed (Node 22 in a cloud session, against the main
  `product-map.ts` at bc133102; CI runs Node 24). Two mutations (every granted source listed as Unknown; building sort removed)
  each made the suite fail.
- Code review (medium, then high), a simplify pass and a security review ran before merge. Fixed: bridges now need overlapping
  paths, every granted source shows on a floor or as Unknown, inconsistent views are unavailable, order never follows names,
  and the EP-04 test pins each object's fields. The security review found no exploitable issue.

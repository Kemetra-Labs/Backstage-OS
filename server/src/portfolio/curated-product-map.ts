// BACK-138 Q2/Q3 (owner decision 2026-12-03): the curated product identity records, kept in this versioned file instead of the
// database. Only the owner curates it, through a reviewed merge request; a change to real content needs the owner's approval.
// The server checks it at startup and refuses to start when it is malformed (product-map-file.ts). It is typed `unknown` on
// purpose: the loader trusts nothing here, so a hand edit can never skip the checks.
//
// Shape (version 1). Ids are UUIDs; `workspaces[].id` is the Kawalys workspace the records belong to.
// {
//   "version": 1,
//   "workspaces": [{
//     "id": "<workspace uuid>",
//     "company": null | { "id": "<uuid>", "name": "..." },
//     "products": [{ "id": "<uuid>", "key": "kawalys", "name": "Kawalys" }],
//     "memberships": [{ "id": "<uuid>", "productId": "<uuid>", "projectId": "<projects.id>", "status": "verified",
//                       "provenance": { "by": "...", "at": "2026-12-03", "basis": "..." }, "supersedes": null, "retract": false }],
//     "mappings": [{ "id": "<uuid>", "projectId": "<projects.id>", "sourceId": "<sources.id>", "path": "apps/web", "status": "verified",
//                    "provenance": { "by": "...", "at": "2026-12-03", "basis": "..." }, "supersedes": null, "retract": false }]
//   }]
// }
// Records are append-only: correct one with a new record whose `supersedes` names it, withdraw one with `retract: true`.
// A project's home source (`sources.project_id`) is already a mapping; do not repeat it here.
//
// First real content (owner decisions 2026-12-04: both products, owner provenance, Unknown districts): the pilot workspace holds two
// projects, each with one GitHub home source, and each is its own product. There is no extra mapping (a home source is already a
// mapping), no company record and no group, so every district reads Unknown. Nothing here is inferred from a name.
export const CURATED_PRODUCT_MAP: unknown = {
  version: 1,
  workspaces: [
    {
      id: '5c41621a-e0f7-49a4-9ccc-49a7b5a94410',
      company: null,
      products: [
        { id: '2103e241-de30-4d89-9bcc-f430f43102eb', key: 'kawalys', name: 'Kawalys' },
        { id: 'fb36a0e1-bf59-40ad-af54-3862dc44307c', key: 'retail-tower', name: 'Retail Tower' },
      ],
      memberships: [
        {
          id: '9b6c1da4-c662-4edb-a90a-d194cd94203d',
          productId: '2103e241-de30-4d89-9bcc-f430f43102eb',
          projectId: '5d1eebcb-bf36-4d30-b9ec-018466f73055',
          status: 'verified',
          provenance: { by: 'owner', at: '2026-12-04', basis: 'Pilot source aa6cf372 (backstage-os) is the Kawalys codebase; BACK-228 proof' },
          supersedes: null,
          retract: false,
        },
        {
          id: '10da139c-dde3-4132-ab55-a8606ed6fc8b',
          productId: 'fb36a0e1-bf59-40ad-af54-3862dc44307c',
          projectId: '92221cb9-b9d7-48a5-a134-da9b9af386a9',
          status: 'verified',
          provenance: { by: 'owner', at: '2026-12-04', basis: 'Pilot source 7eaefa77 (retail-tower) is the Retail Tower codebase; BACK-228 proof' },
          supersedes: null,
          retract: false,
        },
      ],
      mappings: [],
    },
  ],
};

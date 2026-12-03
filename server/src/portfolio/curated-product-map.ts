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
export const CURATED_PRODUCT_MAP: unknown = {
  version: 1,
  workspaces: [],
};

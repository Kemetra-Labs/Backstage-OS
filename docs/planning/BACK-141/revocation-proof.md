# LI-B02: revocation clears derived data (BACK-141, BACK-131, RP-03)

Status: implemented as tests only. No source change was needed. Not deployed. Owner acceptance not claimed.

## Question

Does revoking a source grant in the middle of a live session deny every API read, and stop the memory,
retrieval, plan and evidence projections from showing anything derived from that source? The LI-A01
preflight marked "in-session revoke is bounded by the next read" as REVIEW REQUIRED.

## Finding

The server keeps no derived data between requests. Every read route re-applies the active-grant rule
(`source_grants.revoked_at IS NULL`) inside the statement that reads the rows:

| Surface | Where the grant is applied |
| --- | --- |
| Evidence list/get, decisions | `VISIBLE` / `GRANTED` in `src/evidence/evidence.repository.ts` (a decision is hidden when any cited row is) |
| Investigations, portfolio, cognition 404 | `PROJECT_VISIBLE` in `src/evidence/visibility.ts` |
| Memory projection (search and plan read it) | `granted` CTE in `src/memory/memory.sql.ts`; one statement, one snapshot |
| Retrieval search, plan readiness | pure functions over that projection (`src/retrieval`, `src/plans`), never stored |
| Governance access log / read scope | entries shown only when the evidence passes `VISIBLE` |
| Writes and idempotent replays | `visibleProject` / `visibleInvestigationProject` / `visibleCitations` re-checked before a replay returns its id |

The only in-process maps are rate limiters, the session store and the GitHub App installation token
(ingest side, which itself requires an active grant). None holds evidence or a projection, so there is
no cache to invalidate. `learning_*` tables exist but nothing in `src` reads them yet (BACK-157).

### The bound, made precise

Server side, a revoke takes effect at the first database statement that starts after the revoke commits.
An uncommitted revoke changes nothing and blocks no read; a read already running when the commit lands
answers from its own snapshot. There is no longer window: no restart, re-sign-in or reload of the server
is needed. Client side, a page already open keeps what it last rendered until it reads again (no push,
by design); the live e2e `review-real-path.spec.ts` proves it fails closed on that next read. This
resolves the LI-A01 REVIEW REQUIRED item as **accepted by design, bound = next read**; changing it (push
or polling) would be a product decision, not a fix.

## Proof

`server/test/revocation/revocation-db.spec.ts` (17 cases, disposable Docker Postgres, real Nest app,
real GitHub and Jira mappers over synthetic transports). One owner session cookie and one app process
for the whole file:

1. Before any revoke, every surface shows both sources.
2. Partial revoke (Jira grant withdrawn mid-session through `disconnectSource`, the production path): Jira evidence 404, the decision citing it hidden,
   the GitHub decision kept; memory built only from GitHub; search finds no Jira item; plan has no task;
   the access log hides Jira reads; a note or decision citing Jira evidence is refused and writes nothing.
3. Bound: a revoke held open in a transaction changes nothing; the first request after COMMIT is 404.
   This phase revokes the last (GitHub) grant with the same `UPDATE` that `disconnectSource` runs, issued
   from a test transaction so the uncommitted window can be observed; it does not write the
   `source.disconnected` audit row. The production path is exercised by the partial revoke.
4. Full revoke: memory read null, search and plan 404, evidence and decisions empty or 404,
   investigations gone, portfolio 404, access log empty for both sources, read scope reports both grants
   revoked with no read data; every write is refused; a pre-revoke idempotent decision replays as 404
   without its id; connecting the same source again is refused, and `reconnectSource` with a sign-in
   older than `REAUTH_MAX_AGE_MS` is refused; the session itself stays live.
5. Control (runs last): `reconnectSource` with a fresh sign-in restores the GitHub data only; nothing
   derived from the still-revoked Jira source returns.

The memory checks read through the app's own `MemoryRepository` instance (the one the search and plan
routes use), so state kept on that instance would show in them directly.

Negative controls (run locally, then reverted, not committed):

- Dropping `revoked_at IS NULL` from `memory.sql.ts` and `GRANTED`: 8 of 17 cases fail.
- Adding a per-instance memo to `MemoryRepository.readCollapsed`: 5 of 17 cases fail (partial memory,
  bound, full memory, refused reconnect, reconnect control).

## Out of scope, unchanged

Physical purge, erasure, retention horizons and backups stay with BACK-141's gated questions Q1 to Q4.
Revocation hides; it does not erase. Live pilot revoke of the Review Room stays a separate owner-run
step (BACK-228 proved revoke and reconnect on the pilot for ingest).

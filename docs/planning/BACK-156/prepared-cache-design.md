# BACK-156 Q3(a): the prepared memory cache — design and migration plan

Status: **design for independent database review and the owner's go. Nothing is built and no migration file exists.** The owner approved the direction on 2026-11-30 (BACK-156 Q3 = (a), DEC-2 option A). The draft SQL in section 9 lives only in this document: it is **not** in `server/migrations/`, because `npm run check` applies that directory to every database test. It moves there only after the review in section 11 and the owner's go on the exact file.

Inputs (read them for the reasons behind each rule):
- [BACK-105 cog-02-cache-proposal.md](../BACK-105/cog-02-cache-proposal.md) (option A, sections 3 to 5);
- [cog-02-decisions.md](../BACK-105/cog-02-decisions.md) (DEC-1 to DEC-5);
- [cog-02-s3-measurements.md](../BACK-105/cog-02-s3-measurements.md) ("Option A prototype");
- [BACK-154 Kawalys volume measurements](../BACK-154/2026-11-28-kawalys-volume-measurements.md);
- the read itself: `server/src/memory/memory.sql.ts`, `memory.collapse.ts`, `memory.runs.ts`, `memory.projector.ts`, and `EvidenceRepository.ingest()`.

## 1. What it is, and what it is not

- **It is** a non-canonical, droppable summary of `evidence`: the runs per item, the read markers, and the per-item aggregates the projector needs over the full set. It is maintained inside `ingest()`, in the same transaction as the evidence rows (DEC-3).
- **It is not** a stored projection. Grants, time (`evaluationAt`, TTL) and the reader are applied at read time, exactly as today (D4). A revoke or a re-grant therefore needs no invalidation, and the cache holds no per-reader data.
- **`evidence` stays the only truth.** The S2 statement (`MEMORY_READ_SQL`) stays as the oracle in a differential test and as the fallback read.
- **Goal:** the live memory read (search and the BACK-156 plan) meets **500 ms p95** at Kawalys volume with 180 days of history (DEC-1, interactive bar). The route's **2 s** work budget stays the hard limit: over it, the read fails closed as it does today. Both numbers are reported; neither is dropped.

## 2. Tables

Four tables, all with `workspace_id`, forced RLS and composite keys that include `workspace_id` (as in 0003: foreign-key checks bypass RLS, so a row can never point into another workspace).

| Table | One row per | Holds |
| --- | --- | --- |
| `memory_cache_sources` | cached source | `policy_version` the rows were built under, `state` (`building`, `ready`, `invalid`), `rebuilt_at`. It is also the **per-source lock** row. |
| `memory_identities` | item (`source_id`, `source_ref`, `kind`) | The full-set aggregates (D3a): `runs_total`, `last_run_no`, `unreadable_runs`, `top_order_key`, `top_effective_max`. |
| `memory_runs` | run of an item | What `RunRecord` holds: first and last evidence id, observed and received times, count, states, last state and last payload, plus the run's content signature `sig` and its `order_key`. |
| `memory_markers` | marker key | The newest `failure` and `list_page` row per ref, the newest `scope_item` per scope root, and every `ambiguous` GitHub batch, exactly as the S2 CTEs select them. |

Not cached: `retained` and the purge horizon (section 6), and any read with `knownAt` or `effectiveAt` in the past (section 5).

## 3. How the read uses it (the index bound)

One statement, so grants, headers, runs and markers come from one snapshot (READ COMMITTED, as D3 requires):

1. `granted` as today (the reader's active grants on the project's sources).
2. **Header check in the same statement.** If any granted source has no header, or a header that is not `ready`, or one built under another `MEMORY_POLICY_VERSION`, or the source has a recorded purge horizon, the statement returns a single `fallback` row and the repository runs the S2 statement instead (which fails closed at volume, as today). All or nothing per read: no answer mixes the two.
3. **Identities:** `memory_identities` by primary-key prefix `(workspace_id, source_id)` for each granted source.
4. **Runs, bounded by the index:** per identity, a `LATERAL (… ORDER BY run_no DESC LIMIT $cap)` over the `memory_runs` primary key (a backward index scan that touches at most `cap` rows), **plus** the runs at `top_order_key` (the conflict rule in `currentOf` looks at every run holding the top key, not only the newest ones). This is the fix the prototype named and did not measure (s3-measurements, result 3).
5. **Markers:** `memory_markers` by primary-key prefix.
6. The aggregates travel with the runs, and the projector uses them instead of counting what it receives: `runsTotal = runs_total`, and `unreadable_runs > 0` gives `unreadable` exactly as `currentOf` does over the full set. If `top_effective_max` is after the read's effective time (a provider time in the future, so the top key is not yet effective), the read falls back to S2. That case is rare, and the fallback keeps the answer exact.

The response is bounded at `cap × identities` runs, plus the top-key runs. The plan read only needs current revisions, so it can ask for a smaller `historyCap` than search does.

## 4. How it is filled and kept current

**Rebuild (fill, repair, policy change).** An operator command, `npm run memory:cache:rebuild -- --source <id>` (`src/ops`, like `source:refresh`), works one source at a time, as `kawalys_app` inside the workspace context:
1. Insert or lock the header (`FOR UPDATE`) and set it to `building`.
2. Delete that source's identities, runs and markers.
3. Insert them from the S2 statement's own CTEs without the grant join. These are the statements the prototype used (`materializeRunsSql`, `materializeMarkersSql` in `test/memory/memory.measure.ts`), moved into `src/memory`.
4. Set the header to `ready` with the current policy version.

The prototype rebuilt 4.25 million evidence rows in 76 to 79 s. The migration itself does **no backfill**: it runs under a 5-minute statement timeout, and Neon is empty today.

**Maintenance in `ingest()` (DEC-3).** After the evidence inserts, in the same transaction:
1. Lock the headers of the affected sources, `SELECT … FOR UPDATE`, in source-id order (two ingests over overlapping sources cannot deadlock). A source with no `ready` header is skipped; its cache is built by the rebuild.
2. **Fast path (the normal poll).** A row whose `(observed_at, received_at, id)` sorts after the identity's last row:
   - **Same `sig` as the last run:** update that run (count, last row fields, states, `last_rcv`).
   - **Different `sig`:** insert run `last_run_no + 1`, and update the aggregates.
   - This is set-based: one statement per kind of change for the whole batch, not one round trip per row.
3. **Slow path (out of order).** A row that sorts before the identity's last row (a lagging read, or two ingests on one source committing out of order), or one that ties it exactly. The identity is recomputed from its own evidence rows inside the same transaction. This is what needs the identity index on `evidence` (section 9, file 0009). Without it, the recompute scans every row of the source, which is about 3 million rows for BACK at 180 days.
4. **Markers:** upsert by marker key when the new row is newer under the S2 ordering for that role. For `ambiguous`, compare against the source's other repository-level rows at the same `(received_at, observed_at)` milliseconds, found through `evidence_by_source`.
5. A rolled-back ingest leaves nothing behind (same transaction). The grant `FOR SHARE` lock that `ingest()` already takes is unchanged.

**Invalidation.**
- **Grants:** none needed (section 1).
- **Policy change:** a `MEMORY_POLICY_VERSION` bump (C1 makes it `memory-v7`) changes the content signature. Headers built under the old version stop being served (section 3, step 2) until a rebuild. The deploy notes for any policy bump must include the rebuild.
- **Purge:** see section 6.
- **Rollback:** an operator command sets every header to `invalid`. Reads then use S2 at once, ingest stops maintaining the cache, and nothing in `evidence` changes. Dropping the tables later is a separate, manual, destructive migration (expand/contract, `server/migrations/README.md`).

## 5. Reads the cache never serves

- `knownAt` in the past, or `effectiveAt` in the past: these stay on S2, with `replay: 'best-effort'` (D3). The cache holds the latest state only.
- A source with a recorded purge horizon (section 6).
- A header that is not `ready`, or one built under another policy version.

## 6. Purge horizon

`retained` (an observation older than the source's purge horizon) is an input to run boundaries, so a horizon-agnostic cache would be wrong after a purge. No purge mechanism exists yet (DEC-4: still open). **Rule for v1: a source with a recorded horizon is never served from the cache.** The purge procedure, when it is designed, must also rebuild that source's cache, and only then may it be served again.

## 7. Concurrency and failure

- **One writer per source at a time:** the header row lock, held to the end of the ingest transaction.
- **A reader never blocks on it:** the read is a plain `SELECT` under MVCC, and sees either the state before an ingest or the state after it, never half of one.
- **Ingest cost** is the price of this design: every poll now writes about 441 cache rows at Kawalys volume. It is measured before the migration (section 8, M2) and has a stated budget.

## 8. Re-measurement at Kawalys volume (before the migration)

DEC-2 requires the index-bounded read to be measured in the hot case **before** the migration. Nothing here needs the migration: the harness builds the draft tables in its disposable database, as the prototype did.

- **Harness:** add `MEASURE_VARIANT=prepared-cache` to `server/test/memory/memory.measure.ts`. It creates the section 9 tables from this draft through the superuser pool, fills them with the rebuild statements, and swaps in the cache read (the LATERAL bound, top-key runs, aggregates, markers, header check).
- **Scenarios:** `kawalys-7d`, `kawalys-30d`, `kawalys-90d`, `kawalys-180d`, and `retention-180d-hot` (every item edited every 4 hours).

| Measurement | Bar |
| --- | --- |
| **M1, read.** Cold read, then rounds of 4 concurrent reads (`COGNITION_READS_IN_FLIGHT`) under the 2 s budget, as the route runs them. Report p50, p95 and p99, `EXPLAIN (ANALYZE, BUFFERS)`, and rows and KB returned. | **≤ 500 ms p95 at `kawalys-180d` and in the hot case**, and 0 over-budget reads. |
| **M2, ingest.** One Kawalys poll (441 observations) through `ingest()` with maintenance against 180 days of history, measured three ways: fast path only; with 1 % of the rows out of order (slow path, with and without the identity index); and against the same poll with no cache. | Maintenance adds **≤ 1 s p95** per poll, and the slow path stays per-identity, not per-source. |
| **M3, equality.** For every scenario, the cached read's projection equals the S2 projection **in full**, fingerprint and `historyInfo` included (the prototype only reached "equal except `historyInfo`", because it had no aggregates). | Exact equality. |
| **M4, rebuild time** for one source at 180 days. | Recorded. |

Output: a dated results file next to this one (`2026-12-xx-prepared-cache-measurements.md`), with the method table the BACK-154 file uses, and a NOT RUN list.

**If M1 misses 500 ms but stays under 2 s,** the owner decides whether 2 s is acceptable for the plan read (it is a person waiting). If M2 misses its bar, the fallback is DEC-3's alternative (refresh outside `ingest()`), which brings back option B's sequence column.

## 9. Migration draft (for review; not in `server/migrations/`)

Two files, so the risky part is reviewed on its own. Both carry the BACK-174 risk header.

**`0008_memory_cache.sql`** (additive: new objects only, plus grants on them; `migration-risk.spec.ts` must agree)

```sql
-- migration-class: additive
-- 0008_memory_cache.sql: the prepared memory cache (BACK-156 Q3(a), DEC-2 option A).
-- Non-canonical and droppable: evidence stays the truth. Maintained inside ingest(); grants are applied at read time.

CREATE TABLE memory_cache_sources (
  workspace_id    uuid NOT NULL,
  project_id      uuid NOT NULL,
  source_id       uuid NOT NULL,
  policy_version  text NOT NULL CHECK (length(policy_version) BETWEEN 1 AND 40),
  state           text NOT NULL CHECK (state IN ('building', 'ready', 'invalid')),
  rebuilt_at      timestamptz,
  PRIMARY KEY (workspace_id, source_id),
  FOREIGN KEY (workspace_id, project_id, source_id) REFERENCES sources (workspace_id, project_id, id)
);

CREATE TABLE memory_identities (
  workspace_id       uuid NOT NULL,
  source_id          uuid NOT NULL,
  source_ref         text NOT NULL CHECK (length(source_ref) BETWEEN 1 AND 500),
  kind               text NOT NULL CHECK (kind IN ('pull_request', 'issue', 'jira_issue', 'confluence_page', 'repository')),
  runs_total         integer NOT NULL CHECK (runs_total >= 1),
  last_run_no        integer NOT NULL CHECK (last_run_no >= 1),
  unreadable_runs    integer NOT NULL DEFAULT 0 CHECK (unreadable_runs >= 0),
  top_order_key      jsonb,
  top_effective_max  timestamptz,
  PRIMARY KEY (workspace_id, source_id, source_ref, kind),
  FOREIGN KEY (workspace_id, source_id) REFERENCES memory_cache_sources (workspace_id, source_id)
);

CREATE TABLE memory_runs (
  workspace_id   uuid NOT NULL,
  source_id      uuid NOT NULL,
  source_ref     text NOT NULL,
  kind           text NOT NULL,
  run_no         integer NOT NULL CHECK (run_no >= 1),
  sig            jsonb NOT NULL,
  order_key      jsonb,
  first_id       uuid NOT NULL,
  first_obs      timestamptz NOT NULL,
  first_row_rcv  timestamptz NOT NULL,
  last_id        uuid NOT NULL,
  last_obs       timestamptz NOT NULL,
  last_row_rcv   timestamptz NOT NULL,
  first_rcv      timestamptz NOT NULL,
  last_rcv       timestamptz NOT NULL,
  n              integer NOT NULL CHECK (n >= 1),
  states         text[] NOT NULL CHECK (cardinality(states) BETWEEN 1 AND 5),
  last_state     text NOT NULL CHECK (last_state IN ('ok', 'stale', 'unknown', 'denied', 'error')),
  last_payload   jsonb NOT NULL CHECK (jsonb_typeof(last_payload) = 'object' AND octet_length(last_payload::text) <= 65536),
  PRIMARY KEY (workspace_id, source_id, source_ref, kind, run_no),
  FOREIGN KEY (workspace_id, source_id, source_ref, kind) REFERENCES memory_identities (workspace_id, source_id, source_ref, kind) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, first_id) REFERENCES evidence (workspace_id, id),
  FOREIGN KEY (workspace_id, last_id) REFERENCES evidence (workspace_id, id)
);
-- The top-key runs of an identity (section 3, step 4).
CREATE INDEX memory_runs_by_order_key ON memory_runs (workspace_id, source_id, source_ref, kind, order_key);

CREATE TABLE memory_markers (
  workspace_id  uuid NOT NULL,
  source_id     uuid NOT NULL,
  role          text NOT NULL CHECK (role IN ('failure', 'list_page', 'scope_item', 'ambiguous')),
  -- failure, list_page: the source_ref; scope_item: the scope root; ambiguous: the batch's received and observed times.
  marker_key    text NOT NULL CHECK (length(marker_key) BETWEEN 1 AND 500),
  evidence_id   uuid NOT NULL,
  source_ref    text NOT NULL CHECK (length(source_ref) BETWEEN 1 AND 500),
  kind          text,
  state         text NOT NULL CHECK (state IN ('ok', 'stale', 'unknown', 'denied', 'error')),
  obs           timestamptz NOT NULL,
  rcv           timestamptz NOT NULL,
  payload       jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 65536),
  PRIMARY KEY (workspace_id, source_id, role, marker_key),
  FOREIGN KEY (workspace_id, source_id) REFERENCES memory_cache_sources (workspace_id, source_id),
  FOREIGN KEY (workspace_id, evidence_id) REFERENCES evidence (workspace_id, id)
);

ALTER TABLE memory_cache_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE memory_cache_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY memory_cache_sources_scope ON memory_cache_sources
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
ALTER TABLE memory_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE memory_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY memory_identities_scope ON memory_identities
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
ALTER TABLE memory_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE memory_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY memory_runs_scope ON memory_runs
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());
ALTER TABLE memory_markers ENABLE ROW LEVEL SECURITY;
ALTER TABLE memory_markers FORCE ROW LEVEL SECURITY;
CREATE POLICY memory_markers_scope ON memory_markers
  USING (workspace_id = current_workspace_id()) WITH CHECK (workspace_id = current_workspace_id());

-- The app role maintains the cache inside ingest() and the rebuild command. No TRUNCATE; no DELETE on headers.
GRANT SELECT ON memory_cache_sources TO kawalys_app;
GRANT INSERT (workspace_id, project_id, source_id, policy_version, state, rebuilt_at) ON memory_cache_sources TO kawalys_app;
GRANT UPDATE (policy_version, state, rebuilt_at) ON memory_cache_sources TO kawalys_app;
GRANT SELECT, DELETE ON memory_identities TO kawalys_app;
GRANT INSERT (workspace_id, source_id, source_ref, kind, runs_total, last_run_no, unreadable_runs, top_order_key, top_effective_max)
  ON memory_identities TO kawalys_app;
GRANT UPDATE (runs_total, last_run_no, unreadable_runs, top_order_key, top_effective_max) ON memory_identities TO kawalys_app;
GRANT SELECT, DELETE ON memory_runs TO kawalys_app;
GRANT INSERT ON memory_runs TO kawalys_app;
GRANT UPDATE (last_id, last_obs, last_row_rcv, last_rcv, n, states, last_state, last_payload) ON memory_runs TO kawalys_app;
GRANT SELECT, DELETE ON memory_markers TO kawalys_app;
GRANT INSERT ON memory_markers TO kawalys_app;
GRANT UPDATE (evidence_id, source_ref, kind, state, obs, rcv, payload) ON memory_markers TO kawalys_app;
```

**`0009_evidence_by_identity.sql`** (risky: a plain index on the existing `evidence` table)

```sql
-- migration-class: risky
-- migration-risk: builds an index on evidence (plain CREATE INDEX blocks evidence inserts while it builds; evidence is empty on Neon today)
-- 0009_evidence_by_identity.sql: per-item lookup for the cache's out-of-order recompute (BACK-156 Q3(a), section 4).
CREATE INDEX evidence_by_identity ON evidence (workspace_id, source_id, source_ref, observed_at, received_at, id);
```

## 10. Tests before the migration merges

From the proposal (section 5), made concrete. Every test runs in PostgreSQL as `kawalys_app` (not the superuser, which bypasses RLS).

- **Differential, both directions:** the cached read equals the S2 read on the S1 fixtures, the S3 seed and a randomized ingest sequence: rows, projection, fingerprint and `historyInfo`.
- **Grants and isolation:** revoke, re-grant, a second project and a second workspace. Hidden sources change nothing, including counts and completeness flags. A cache row of another workspace is invisible and cannot be written (RLS `WITH CHECK`).
- **Ingest order:** out-of-order rows; duplicate rows; A → B → A content; a lagging read; equal-timestamp conflicts (D2); two concurrent ingests on one source; an ingest rolled back after a partial cache update leaves no trace.
- **Rebuild:** a rebuild from `evidence` reproduces the maintained cache exactly. Setting the headers to `invalid` makes every read equal to S2 at once.
- **Policy and purge:** a header under an older policy version is not served; a source with a purge horizon is not served.
- **Migration:** applies on an empty database and on a populated one; `migration-risk.spec.ts` agrees with both headers; `rls-coverage.invariant.spec.ts` covers the four new tables.

## 11. Order of work and gates

| Step | What | Gate |
| --- | --- | --- |
| R | Independent database review of sections 2 to 9 (`database-reviewer`, given this document and the sources only). | Findings resolved or answered here. |
| M | Measurement (section 8) in the harness. No migration. | M1 to M3 bars, or an owner decision. |
| G | The owner sees the exact 0008/0009 files. | **Owner's go.** |
| S1 | Migration + rebuild command + `ingest()` maintenance + the section 10 tests. The read does not use the cache yet. | `npm run check`, security review of the write path (BACK-55 territory). |
| S2 | The read switch (section 3) behind the header check. | Differential tests green; M1 re-run on the real code. |

## 12. Questions for the reviewer and the owner

1. The app role gains `UPDATE` and `DELETE` on four non-canonical tables. Is that acceptable, given that the S2 oracle, the rebuild and the `invalid` switch exist?
2. Is the 0009 index (write amplification on every evidence insert) acceptable, or should the slow path mark the identity and leave the repair to a background rebuild?
3. Foreign keys from the cache to `evidence` (`first_id`, `last_id`, `evidence_id`) add a check on every maintenance write. They also make a future purge delete cache rows first. Keep them?
4. Is 2 s acceptable for the plan read if 500 ms is missed (section 8)?

## 13. Reuse before build

| | |
| --- | --- |
| Inspected | `server/migrations/0003_evidence.sql` (composite keys, RLS, grants, append-only triggers); `server/migrations/README.md` (risk classes, timeouts); `src/memory/memory.sql.ts`, `memory.collapse.ts`, `memory.runs.ts`, `memory.projector.ts`; `EvidenceRepository.ingest()`; the option A prototype in `test/memory/memory.measure.ts` (`materializeRunsSql`, `materializeMarkersSql`, `runsTableSql`). |
| Strategy | ADAPT the prototype's tables and fill statements (Kawalys, same repository). The Retail Tower reuse inventory (BACK-14, Matrix v2) is **not yet searched** for an equivalent summary table maintained in a write transaction; that search is part of S1, before code. |
| New dependency | None. |

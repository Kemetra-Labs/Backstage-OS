# BACK-156 Q3(a): the prepared memory cache — design and migration plan

Status: **design, independently reviewed on 2026-11-30 (section 14; every finding taken), waiting on the owner's go. Nothing is built and no migration file exists.** The owner approved the direction on 2026-11-30 (BACK-156 Q3 = (a), DEC-2 option A). The draft SQL in section 9 lives only in this document: it is **not** in `server/migrations/`, because `npm run check` applies that directory to every database test. It moves there only after the review in section 11 and the owner's go on the exact file.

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
| `memory_identities` | item (`source_id`, `source_ref`, `kind`) | The full-set aggregates (D3a): `runs_total`, `unreadable_runs`, `top_order_key`, `top_effective_ms`, and for the repository kind `last_first_obs` and `runs_touching_last`. |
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
6. The aggregates travel with the runs, and the projector uses them instead of counting what it receives: `runsTotal = runs_total`, and `unreadable_runs > 0` gives `unreadable` exactly as `currentOf` does over the full set. If `top_effective_ms` is after the read's effective time (a provider time in the future, so the top key is not yet effective), the read falls back to S2. That case is rare, and the fallback keeps the answer exact.

The response is bounded at `cap × identities` runs, plus the top-key runs. The plan read only needs current revisions, so it can ask for a smaller `historyCap` than search does.

## 4. How it is filled and kept current

**Rebuild (fill, repair, policy change).** An operator command, `npm run memory:cache:rebuild -- --source <id>` (`src/ops`, like `source:refresh`), works one source at a time, as `kawalys_app` inside the workspace context:
1. Insert or lock the header (`FOR UPDATE`) and set it to `building`.
2. Delete that source's identities, runs and markers.
3. Insert them from the S2 statement's own CTEs without the grant join. These are the statements the prototype used (`materializeRunsSql`, `materializeMarkersSql` in `test/memory/memory.measure.ts`), moved into `src/memory`.
4. Set the header to `ready` with the current policy version.

The prototype rebuilt 4.25 million evidence rows in 76 to 79 s. The migration itself does **no backfill**: it runs under a 5-minute statement timeout, and Neon is empty today.

**Maintenance in `ingest()` (DEC-3).** After the evidence inserts, in the same transaction:
1. Take the per-source lock for every affected source, in source-id order, **whatever the header state** (section 14, H2), then read the headers. A source with no `ready` header is not maintained; its cache is built by the rebuild, which takes the same lock.
2. **Fast path (the normal poll).** A row whose `(observed_at, received_at, id)` sorts after the identity's last row:
   - **Same `sig` as the last run:** update that run (count, last row fields, states, `last_rcv`).
   - **Different `sig`:** insert run `runs_total + 1`, and update the aggregates.
   - This is set-based: one statement per kind of change for the whole batch, not one round trip per row.
3. **Slow path (out of order).** A row that sorts before the identity's last row (a lagging read, or two ingests on one source committing out of order), or one that ties it exactly. The identity is recomputed from its own evidence rows inside the same transaction. Only the affected suffix is recomputed, through `evidence_by_source` (section 14, question 2); past a bound the source is marked for rebuild.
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

Revised after the independent review (section 14). One file now. The identity index on `evidence` (the old 0009) is **dropped**: the slow path recomputes only the affected suffix through `evidence_by_source`, and 0009 comes back only if measurement M2 shows it is needed.

**`0008_memory_cache.sql`** (declared **risky**: `REFERENCES sources` takes a SHARE ROW EXCLUSIVE lock on the existing `sources` table until the file commits. `migration-risk.ts` detects a new table's foreign keys as additive, so the file declares the higher class itself; a follow-up asks the checker to detect `REFERENCES <existing table>`.)

```sql
-- migration-class: risky
-- migration-risk: new non-canonical memory cache tables; the foreign key to sources briefly locks sources (blocks source writes, not reads)
-- 0008_memory_cache.sql: the prepared memory cache (BACK-156 Q3(a), DEC-2 option A).
-- Non-canonical and droppable: evidence stays the truth. Maintained inside ingest(); grants are applied at read time.
-- No foreign key to evidence (review M3): it would lock evidence rows on every maintenance write and block ingest while
-- this file runs. Evidence ids in the cache are checked by the differential tests and the rebuild instead.

CREATE TABLE memory_cache_sources (
  workspace_id    uuid NOT NULL,
  project_id      uuid NOT NULL,
  source_id       uuid NOT NULL,
  policy_version  text NOT NULL CHECK (length(policy_version) BETWEEN 1 AND 40),
  -- The item kinds the cache was built for (the S2 read's $4): the read refuses the cache for any other list (review L4).
  item_kinds      text[] NOT NULL CHECK (cardinality(item_kinds) BETWEEN 1 AND 10),
  state           text NOT NULL CHECK (state IN ('building', 'ready', 'invalid')),
  rebuilt_at      timestamptz,
  -- The newest received_at the cache holds, truncated to ms as S2 does: a read whose known_at is earlier falls back (review M1).
  max_rcv         timestamptz,
  PRIMARY KEY (workspace_id, source_id),
  FOREIGN KEY (workspace_id, project_id, source_id) REFERENCES sources (workspace_id, project_id, id),
  CHECK (state <> 'ready' OR rebuilt_at IS NOT NULL)
) WITH (fillfactor = 50, autovacuum_vacuum_scale_factor = 0.02);

CREATE TABLE memory_identities (
  workspace_id       uuid NOT NULL,
  source_id          uuid NOT NULL,
  source_ref         text NOT NULL CHECK (length(source_ref) BETWEEN 1 AND 500),
  kind               text NOT NULL CHECK (kind IN ('pull_request', 'issue', 'jira_issue', 'confluence_page', 'repository')),
  -- runs_total is also the last run number (review L1: one column, not two).
  runs_total         integer NOT NULL CHECK (runs_total >= 1),
  unreadable_runs    integer NOT NULL DEFAULT 0 CHECK (unreadable_runs >= 0 AND unreadable_runs <= runs_total),
  -- Ordered kinds: the projector's numeric order key (memory.runs.ts orderKeyOf, computed in TypeScript, never in SQL; review H1).
  top_order_key      double precision,
  -- The latest effective time among the runs holding top_order_key, in ms since the epoch (review H1).
  top_effective_ms   bigint,
  -- Repository kind (review M2): the last run's first observation, and how many runs end at or after it.
  last_first_obs     timestamptz,
  runs_touching_last integer CHECK (runs_touching_last >= 1),
  PRIMARY KEY (workspace_id, source_id, source_ref, kind),
  FOREIGN KEY (workspace_id, source_id) REFERENCES memory_cache_sources (workspace_id, source_id)
) WITH (fillfactor = 70, autovacuum_vacuum_scale_factor = 0.02);

CREATE TABLE memory_runs (
  workspace_id   uuid NOT NULL,
  source_id      uuid NOT NULL,
  source_ref     text NOT NULL,
  kind           text NOT NULL,
  run_no         integer NOT NULL CHECK (run_no >= 1),
  sig            jsonb NOT NULL,
  -- Numeric, as the projector compares it (review H1). NULL: unreadable, counted in memory_identities.unreadable_runs.
  order_key      double precision,
  effective_ms   bigint,
  first_id       uuid NOT NULL,
  first_obs      timestamptz NOT NULL,
  first_row_rcv  timestamptz NOT NULL,
  last_id        uuid NOT NULL,
  last_obs       timestamptz NOT NULL,
  last_row_rcv   timestamptz NOT NULL,
  first_rcv      timestamptz NOT NULL,
  last_rcv       timestamptz NOT NULL,
  n              integer NOT NULL,
  states         text[] NOT NULL,
  last_state     text NOT NULL,
  last_payload   jsonb NOT NULL CHECK (jsonb_typeof(last_payload) = 'object' AND octet_length(last_payload::text) <= 65536),
  PRIMARY KEY (workspace_id, source_id, source_ref, kind, run_no),
  FOREIGN KEY (workspace_id, source_id, source_ref, kind) REFERENCES memory_identities (workspace_id, source_id, source_ref, kind) ON DELETE CASCADE,
  CHECK (first_obs <= last_obs AND first_rcv <= last_rcv),
  CHECK (states <@ ARRAY['denied', 'error', 'ok', 'stale', 'unknown'] AND cardinality(states) >= 1 AND last_state = ANY (states)),
  CHECK (n >= cardinality(states))
) WITH (fillfactor = 80, autovacuum_vacuum_scale_factor = 0.02);
-- The top-key runs of an identity (section 3, step 4).
CREATE INDEX memory_runs_by_order_key ON memory_runs (workspace_id, source_id, source_ref, kind, order_key);

CREATE TABLE memory_markers (
  workspace_id  uuid NOT NULL,
  source_id     uuid NOT NULL,
  role          text NOT NULL CHECK (role IN ('failure', 'list_page', 'scope_item', 'ambiguous')),
  -- failure, list_page: the source_ref; scope_item: the scope root; ambiguous: the constant 'latest' (only the newest
  -- ambiguous batch per source is kept: the projector reads only that one; review L2).
  marker_key    text NOT NULL CHECK (length(marker_key) BETWEEN 1 AND 500),
  evidence_id   uuid NOT NULL,
  source_ref    text NOT NULL CHECK (length(source_ref) BETWEEN 1 AND 500),
  kind          text NOT NULL CHECK (kind IN ('source_status', 'list_page', 'repository', 'pull_request', 'issue', 'jira_issue', 'confluence_page')),
  state         text NOT NULL CHECK (state IN ('ok', 'stale', 'unknown', 'denied', 'error')),
  obs           timestamptz NOT NULL,
  rcv           timestamptz NOT NULL,
  payload       jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 65536),
  PRIMARY KEY (workspace_id, source_id, role, marker_key),
  FOREIGN KEY (workspace_id, source_id) REFERENCES memory_cache_sources (workspace_id, source_id),
  CHECK (
    (role IN ('failure', 'list_page') AND marker_key = source_ref)
    OR (role = 'scope_item' AND marker_key = split_part(source_ref, '#', 1))
    OR (role = 'ambiguous' AND marker_key = 'latest')
  )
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
GRANT INSERT (workspace_id, project_id, source_id, policy_version, item_kinds, state, rebuilt_at, max_rcv) ON memory_cache_sources TO kawalys_app;
GRANT UPDATE (policy_version, item_kinds, state, rebuilt_at, max_rcv) ON memory_cache_sources TO kawalys_app;
GRANT SELECT, DELETE ON memory_identities TO kawalys_app;
GRANT INSERT (workspace_id, source_id, source_ref, kind, runs_total, unreadable_runs, top_order_key, top_effective_ms, last_first_obs, runs_touching_last)
  ON memory_identities TO kawalys_app;
GRANT UPDATE (runs_total, unreadable_runs, top_order_key, top_effective_ms, last_first_obs, runs_touching_last) ON memory_identities TO kawalys_app;
GRANT SELECT, DELETE ON memory_runs TO kawalys_app;
GRANT INSERT ON memory_runs TO kawalys_app;
GRANT UPDATE (last_id, last_obs, last_row_rcv, last_rcv, n, states, last_state, last_payload) ON memory_runs TO kawalys_app;
GRANT SELECT, DELETE ON memory_markers TO kawalys_app;
GRANT INSERT ON memory_markers TO kawalys_app;
GRANT UPDATE (evidence_id, source_ref, kind, state, obs, rcv, payload) ON memory_markers TO kawalys_app;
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
| G | The owner sees the exact 0008 file (section 9). | **Owner's go.** |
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

## 14. Independent database review (2026-11-30) and what changed

A `database-reviewer` agent (Opus) reviewed sections 2 to 9. It was given this document and the source paths only, not the author's conclusions. It found no critical issues and two high ones, both of which break the exactness claim (M3). Every finding is taken; section 9 above is the revised SQL. Where the table below and the earlier sections differ, **the table governs**.

| # | Finding | Resolution |
| --- | --- | --- |
| H1 | Order keys as `jsonb` compare as text. The projector compares `Date.parse` numbers, so `…00Z` and `…00.000Z` count as one key in the projector but as two in jsonb. A conflict could be missed or the wrong top key picked. | `order_key double precision`, `effective_ms bigint`, `top_order_key double precision`, `top_effective_ms bigint`. All are computed in TypeScript by the projector's own `orderKeyOf`/`toInfo` code, in the rebuild and in `ingest()`, never in SQL. |
| H2 | An ingest that skips a source with no `ready` header can commit rows the concurrent rebuild's snapshot missed. The header then says `ready` while the cache misses those rows, for good. | `ingest()` **always** takes the per-source lock first, `pg_advisory_xact_lock(hashtextextended(source_id::text, 0))`, and only then reads the header and decides whether to maintain. The rebuild takes the same lock. |
| M1 | S2 keeps rows with `rcv <= known_at`, and `known_at` is the reader's `now()`. An ingest that commits between that `now()` and the read is in the cache but not in S2. | The header gets `max_rcv`, set by `ingest()` under the lock. The read falls back to S2 when `max_rcv > known_at`. |
| M2 | The repository-kind rule (`currentRepository`) can look at runs older than the cap when many runs share one millisecond. | The identity gets `last_first_obs` and `runs_touching_last`. The read falls back when `last_first_obs > E` or `runs_touching_last > cap`. |
| M3 | Foreign keys to `evidence` lock evidence rows on every maintenance write, block ingest while the migration runs, and prove only the workspace, not the source. | Dropped. 0008 is declared `risky` (its `sources` foreign key locks `sources`). Follow-up: make `migration-risk.ts` detect `REFERENCES <existing table>`. |
| M4 | The prototype's fill statements filter by project, not by source. | The rebuild adds `e.source_id = $n` to `v` and to the marker CTEs. |
| M5 | A rebuild holds the source lock for the whole fill, about 76 s in the prototype. Ingest waits meanwhile, holding its grant `FOR SHARE`, so a revocation waits too. | The rebuild runs with that source's polling paused (the `source:refresh` runbook gains a step). `ingest()` takes the lock under `SET LOCAL lock_timeout = '2s'`; on timeout the poll fails and retries at the next interval, and nothing is lost because evidence is not written either. |
| M6 | One poll can hold several rows for one identity with the same `received_at`. | The fast path orders the batch by truncated (obs, rcv, id) with a window, compares each row with the previous one in the batch, and only the first with the stored last run. `ingest()` reads `received_at` back (`RETURNING`) and truncates times as S2 does. |
| L1 | Missing constraints. | Added: state set and `last_state ∈ states`, `n ≥ cardinality(states)`, time order, `unreadable_runs ≤ runs_total`, marker key shape, `ready ⇒ rebuilt_at`. `last_run_no` was dropped as redundant. |
| L2 | Ambiguous markers grow without limit, but the projector reads only the newest. | One `ambiguous` row per source (`marker_key = 'latest'`). |
| L3 | Update churn. | `fillfactor` 80 / 70 / 50 and `autovacuum_vacuum_scale_factor = 0.02`. `last_payload` gets a new TOAST value on every update; M2 measures the cost. |
| L4 | The cache assumes the S2 kind list. | The header stores `item_kinds`; the read refuses the cache for any other list. |
| L5 | The 0009 index gives the lookup, not the order, and lacks `kind`. | 0009 is dropped (see question 2 below). |

**Answers to section 12, as the review gave them and as adopted:**
1. App-role `UPDATE`/`DELETE` on the cache: acceptable. Confidentiality rests on the read-time grant join, which is unchanged.
2. No 0009 for now. The slow path recomputes only the affected suffix, from the first run that touches the late row's time, through `evidence_by_source`. If that window passes a bound, the source is marked for rebuild, and its reads go to S2, which fails closed at volume, until the rebuild. 0009 is added only if M2 fails.
3. No foreign keys to `evidence`.
4. 2 s p95 is not an acceptable target for the plan read: with 4 concurrent reads it would put p99 over the hard budget. **Revised bar if 500 ms is missed: at most 1 s p95, with 0 over-budget reads at p99**, using a smaller `historyCap` for the plan read. The owner still decides.

Still open: whether the owner wants the review re-run on the revised SQL before the go (recommended: yes, a short one on section 9 only).

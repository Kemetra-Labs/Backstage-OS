-- migration-class: risky
-- migration-risk: Two plain CREATE INDEX statements on evidence take a short write lock while they build; fine at pilot size, no data change.
-- 0008_evidence_latest_read_index.sql — BACK-49 portfolio latest-read path (decided 28 Nov 2026 under owner delegation).
-- Runs as kawalys_migrator, search_path = kawalys. No table, column, role, grant or policy change: two partial indexes.
--
-- The portfolio's latest-read query (server/src/portfolio/portfolio.repository.ts LATEST_READ) has two steps. Without
-- these indexes both read far more than they return, so the cost grew with all retained evidence (BACK-49 plan, sections
-- 7 and 8; measured on 246k rows: list p50 187 ms -> 42 ms, latest-read statement 113 ms -> 17 ms).
--
-- 1. The `latest` CTE: max(received_at) over each listed source's repository-level observations. The predicate below is
--    exactly the CTE's filter, so the planner reads one short index range per source instead of scanning the table.
CREATE INDEX evidence_latest_repository_read ON evidence (source_id, received_at DESC)
  WHERE type = 'Observation'
    AND (payload->>'kind' = 'repository'
         OR (payload->>'kind' = 'source_status' AND payload->>'endpoint' = 'repository'));

-- 2. The join back: every observation of a source stored with that exact received_at (one ingest batch). This replaces
--    walking the source's whole history through evidence_by_source (ordered by observed_at) and discarding the rest.
CREATE INDEX evidence_by_source_received ON evidence (source_id, received_at) WHERE type = 'Observation';
-- Both are read paths only. RLS still applies to every row read through them; evidence stays append-only.

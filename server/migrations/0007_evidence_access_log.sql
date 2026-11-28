-- 0007_evidence_access_log.sql — the evidence access log (BACK-183, DIFF-03; owner approved 2026-11-28, comment 19271).
-- Runs as kawalys_migrator, search_path = kawalys. Additive only: no new table, no role, no grant, no auth change.
--
-- Every evidence read is an `evidence.read` row in audit_events (0001): who (actor_user_id), which evidence
-- (target_id), when (occurred_at, set by the database alone) and the request (request_id). audit_events is already
-- append-only (UPDATE, DELETE and TRUNCATE refused for every role, triggers ENABLE ALWAYS), workspace-scoped by forced
-- RLS, and kawalys_app already holds the column-level INSERT and the SELECT it needs. So no new table is needed.

-- The log never holds evidence content: an evidence.read row names one evidence row and carries one label of how it
-- was read, and nothing else. Scoped to that action, so every other audit row is untouched. No evidence.read row
-- exists before this migration, so validating it takes no time.
ALTER TABLE audit_events ADD CONSTRAINT audit_events_evidence_read_shape CHECK (
  action <> 'evidence.read' OR (
    target_type = 'evidence'
    AND actor_user_id IS NOT NULL
    AND metadata ? 'via'
    AND (metadata - 'via') = '{}'::jsonb
    AND metadata->>'via' IN ('list', 'get', 'decisions', 'investigation', 'portfolio')
  )
);

-- Serves the owner's log page (GovernanceRepository.accessLog):
--   WHERE workspace_id = current_workspace_id()   -- the forced RLS policy
--     AND action = 'evidence.read'
--   ORDER BY occurred_at DESC, id DESC LIMIT n
-- Partial, so the other audit actions neither pay for it nor crowd it.
CREATE INDEX audit_events_evidence_reads
  ON audit_events (workspace_id, occurred_at DESC, id DESC)
  WHERE action = 'evidence.read';

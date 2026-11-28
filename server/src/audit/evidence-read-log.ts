// The evidence access log (BACK-183, DIFF-03). Every evidence record a person is shown through the API is recorded as
// one `evidence.read` row in audit_events: who, which evidence id, when (set by the database), the request id, and how
// it was read. Never the evidence content: the row names the record and nothing more, and the CHECK of migration 0007
// refuses any other metadata. Kawalys-owned BUILD on the BACK-55 audit table (no donor code fits).
//
// Failure mode (decided for BACK-183): the rows are written INSIDE the read's own workspace transaction, after the read
// query and before COMMIT, so a read whose log row cannot be written is refused (the transaction rolls back and the route
// answers 500). Like a HumanDecision without its audit row (BACK-100), an unlogged read never reaches the reader.
import type pg from 'pg';

/** How the evidence was read: the API route family that returned it. Mirrors the CHECK in migration 0007. */
export const READ_VIAS = ['list', 'get', 'decisions', 'investigation', 'portfolio', 'search'] as const;
export type ReadVia = (typeof READ_VIAS)[number];

export const EVIDENCE_READ_ACTION = 'evidence.read';

/** What a read route passes down so its repository records what it returned. */
export interface ReadLog {
  /** The server request id (BACK-172 G1). null when absent or not of the audit column's form: never coerced. */
  readonly requestId: string | null;
  readonly via: ReadVia;
}

/** The audit_events.request_id CHECK (migration 0001). */
const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

/** A ReadLog for one route. A request id the column would refuse becomes null, so a bad id can never deny a read. */
export function readLog(requestId: string | null | undefined, via: ReadVia): ReadLog {
  return { requestId: typeof requestId === 'string' && REQUEST_ID.test(requestId) ? requestId : null, via };
}

export type ReadLogWriter = (
  client: Pick<pg.PoolClient, 'query'>,
  workspaceId: string,
  actorUserId: string,
  evidenceIds: readonly string[],
  log: ReadLog,
) => Promise<void>;

/** One statement for every id, however many: the write stays one round trip on a 500-row list. */
const INSERT_SQL = `INSERT INTO audit_events (workspace_id, actor_user_id, action, target_type, target_id, request_id, metadata)
  SELECT $1, $2, '${EVIDENCE_READ_ACTION}', 'evidence', t.id, $3, jsonb_build_object('via', $4::text)
    FROM unnest($5::uuid[]) AS t(id)`;

/** Records the reads of `evidenceIds` (each once) in the caller's transaction. No ids, no row: an empty answer logs nothing. */
export const insertEvidenceReads: ReadLogWriter = async (client, workspaceId, actorUserId, evidenceIds, log) => {
  const ids = [...new Set(evidenceIds)];
  if (ids.length === 0) return;
  await client.query(INSERT_SQL, [workspaceId, actorUserId, log.requestId, log.via, ids]);
};

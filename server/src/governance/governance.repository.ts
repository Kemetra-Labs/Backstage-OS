// BACK-183 (DIFF-03): the evidence access log and the read scope, as the owner reads them. Kawalys-owned BUILD on the
// BACK-55 store; read-only. Every query runs in the workspace context (forced RLS), so another workspace is never seen.
//
// Non-disclosure (M05-D05-B): a log entry is returned only when the reader can see its evidence NOW, through the same
// VISIBLE rule as GET /evidence. An entry about evidence the reader holds no grant on, or no longer holds one on, is
// absent, and nothing counts the absent ones: `capped` is computed over the visible entries alone.
import type pg from 'pg';
import { EVIDENCE_READ_ACTION, type ReadVia } from '../audit/evidence-read-log';
import { runWithWorkspaceContext } from '../db/workspace-context';
import { VISIBLE } from '../evidence/evidence.repository';
import { worstState, type EvidenceState, type EvidenceType, type SourceProvider } from '../evidence/evidence.types';
import type { SourceApprovalPolicy } from '../evidence/source-approval';
import { PROJECT_VISIBLE } from '../evidence/visibility';

/** The newest entries the log page returns. No total is ever returned. */
export const ACCESS_LOG_LIMIT = 100;
/** The most source rows the read scope returns; `capped` says when it was cut. */
export const READ_SCOPE_LIMIT = 500;

export interface AccessLogEntry {
  readonly id: string;
  readonly evidenceId: string;
  readonly evidenceType: EvidenceType;
  /** The evidence's own reference (e.g. a pull request ref), never its payload. */
  readonly sourceRef: string;
  readonly projectId: string;
  /** null for a HumanDecision, which has no source. */
  readonly sourceId: string | null;
  readonly via: ReadVia;
  /** The read was made by the caller. */
  readonly byYou: boolean;
  readonly actorUserId: string;
  readonly requestId: string | null;
  readonly occurredAt: string;
}

export interface ScopeSource {
  /**
   * The project, or null on a revoked row whose project the caller can no longer see (no active grant on any of its
   * sources, PROJECT_VISIBLE): its current id, key and name are not shown (M05-D05-B). `classification` is null then too.
   */
  readonly projectId: string | null;
  readonly projectKey: string | null;
  readonly projectName: string | null;
  readonly sourceId: string;
  readonly provider: SourceProvider;
  readonly externalRef: string;
  readonly classification: 'internal' | 'restricted' | null;
  /** The caller's latest grant on this source. */
  readonly grant: 'active' | 'revoked';
  readonly grantedAt: string;
  readonly revokedAt: string | null;
  /** The identity is in KAWALYS_APPROVED_SOURCES for its project now (BACK-131 configuration). */
  readonly approved: boolean;
  /**
   * The latest read (received_at of the newest Observation batch) and the worst state in it. Active grants only: for a
   * revoked grant both are null, because that evidence is no longer the caller's to see. Never read: null and `unknown`.
   */
  readonly lastReadAt: string | null;
  readonly state: EvidenceState | null;
}

interface LogRow {
  id: string;
  target_id: string;
  type: EvidenceType;
  source_ref: string;
  project_id: string;
  source_id: string | null;
  via: ReadVia;
  actor_user_id: string;
  request_id: string | null;
  occurred_at: Date;
}

interface ScopeRow {
  project_id: string;
  project_key: string;
  project_name: string;
  source_id: string;
  provider: SourceProvider;
  external_ref: string;
  classification: 'internal' | 'restricted';
  granted_at: Date;
  revoked_at: Date | null;
  last_read_at: Date | null;
  last_states: EvidenceState[] | null;
  project_visible: boolean;
}

// The caller's latest grant per source (an earlier revoked row is history), with the latest read for active ones only.
const SCOPE_SQL = `
  WITH latest AS (
    SELECT DISTINCT ON (g.source_id) g.source_id, g.granted_at, g.revoked_at
      FROM source_grants g
     WHERE g.user_id = $1
     ORDER BY g.source_id, g.granted_at DESC, g.revoked_at DESC NULLS FIRST)
  SELECT p.id AS project_id, p.key AS project_key, p.name AS project_name,
         s.id AS source_id, s.provider, s.external_ref, s.classification,
         l.granted_at, l.revoked_at, r.at AS last_read_at, ${PROJECT_VISIBLE('p.id')} AS project_visible,
         CASE WHEN l.revoked_at IS NULL AND r.at IS NOT NULL THEN
           (SELECT array_agg(e.state) FROM evidence e WHERE e.source_id = s.id AND e.type = 'Observation' AND e.received_at = r.at)
         END AS last_states
    FROM latest l
    JOIN sources s ON s.id = l.source_id
    JOIN projects p ON p.id = s.project_id
    LEFT JOIN LATERAL (
      SELECT max(e.received_at) AS at FROM evidence e
       WHERE l.revoked_at IS NULL AND e.source_id = s.id AND e.type = 'Observation') r ON true
   ORDER BY p.key, s.provider, s.external_ref, s.id
   LIMIT $2`;

export class GovernanceRepository {
  constructor(
    private readonly pool: pg.Pool,
    private readonly policy: SourceApprovalPolicy,
    private readonly logLimit: number = ACCESS_LOG_LIMIT,
  ) {}

  /** The newest evidence reads the caller can see now, newest first, at most `logLimit`. */
  async accessLog(workspaceId: string, user: string): Promise<{ entries: AccessLogEntry[]; capped: boolean }> {
    return runWithWorkspaceContext(this.pool, workspaceId, async (c) => {
      // One more than the limit tells whether the list was cut, without a count. `e` is the alias VISIBLE expects.
      const { rows } = await c.query<LogRow>(
        `SELECT a.id, a.target_id, e.type, e.source_ref, e.project_id, e.source_id, a.metadata->>'via' AS via,
                a.actor_user_id, a.request_id, a.occurred_at
           FROM audit_events a
           JOIN evidence e ON e.id = a.target_id
          WHERE a.action = '${EVIDENCE_READ_ACTION}' AND a.target_type = 'evidence' AND ${VISIBLE}
          ORDER BY a.occurred_at DESC, a.id DESC
          LIMIT $2`,
        [user, this.logLimit + 1],
      );
      return {
        entries: rows.slice(0, this.logLimit).map((r) => ({
          id: r.id,
          evidenceId: r.target_id,
          evidenceType: r.type,
          sourceRef: r.source_ref,
          projectId: r.project_id,
          sourceId: r.source_id,
          via: r.via,
          byYou: r.actor_user_id === user,
          actorUserId: r.actor_user_id,
          requestId: r.request_id,
          occurredAt: r.occurred_at.toISOString(),
        })),
        capped: rows.length > this.logLimit,
      };
    });
  }

  /** Every source the caller holds or held a grant on, with its configuration and latest read. */
  async readScope(workspaceId: string, user: string): Promise<{ sources: ScopeSource[]; capped: boolean }> {
    return runWithWorkspaceContext(this.pool, workspaceId, async (c) => {
      const { rows } = await c.query<ScopeRow>(SCOPE_SQL, [user, READ_SCOPE_LIMIT + 1]);
      return { sources: rows.slice(0, READ_SCOPE_LIMIT).map((r) => this.toScope(r)), capped: rows.length > READ_SCOPE_LIMIT };
    });
  }

  private toScope(r: ScopeRow): ScopeSource {
    const active = r.revoked_at === null;
    // A revoked row keeps the caller's own grant history (source, provider, reference, times) but not the project's current
    // identity once the caller can see nothing of it.
    const shown = active || r.project_visible;
    const approved = this.policy.approvedIdentities(r.project_key).some((i) => i.provider === r.provider && i.externalRef === r.external_ref);
    return {
      projectId: shown ? r.project_id : null,
      projectKey: shown ? r.project_key : null,
      projectName: shown ? r.project_name : null,
      sourceId: r.source_id,
      provider: r.provider,
      externalRef: r.external_ref,
      classification: shown ? r.classification : null,
      grant: active ? 'active' : 'revoked',
      grantedAt: r.granted_at.toISOString(),
      revokedAt: r.revoked_at?.toISOString() ?? null,
      approved,
      lastReadAt: active ? (r.last_read_at?.toISOString() ?? null) : null,
      // worstState([]) is unknown: never read is unknown, never ok.
      state: active ? worstState(r.last_states ?? []) : null,
    };
  }
}

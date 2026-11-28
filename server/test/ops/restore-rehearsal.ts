// Restore rehearsal helpers (BACK-174 OPS-02), test-only. Disposable Docker Postgres and synthetic data only:
// no real database, no Neon, no credentials. The backup and restore follow runbook section 8 as written
// (docs/planning/BACK-64/pilot-deployment-runbook.md): pg_dump -Fc as the admin role, then on a freshly
// provisioned database pg_restore --clean --if-exists, before any migrate. Every timing here is LOCAL.
import pg from 'pg';
import { provisionDatabase } from '../../src/db/provision';
import { EvidenceRepository } from '../../src/evidence/evidence.repository';
import { PostgresSessionStore } from '../../src/auth/session/postgres-session-store';
import type { KawalysDb } from '../db/kawalys-db';

export const DUMP_PATH = '/tmp/kawalys-rehearsal.dump';

type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>;

async function run(db: KawalysDb, cmd: string[]): Promise<string> {
  const res = await db.container.exec(cmd);
  if (res.exitCode !== 0) throw new Error(`${cmd[0]} exited ${res.exitCode}: ${res.stderr || res.output}`);
  return res.stdout;
}

/** Runbook section 8 backup: a custom-format dump of `database`, taken by the admin (superuser) role. Returns its size in bytes. */
export async function backup(db: KawalysDb, database: string): Promise<number> {
  const user = db.container.getUsername();
  await run(db, ['pg_dump', '-U', user, '-d', database, '-Fc', '-f', DUMP_PATH]);
  return Number((await run(db, ['stat', '-c', '%s', DUMP_PATH])).trim());
}

/**
 * Runbook section 8 restore into a NEW database `target` of the same cluster (roles are cluster-level and are not in a
 * dump): create it, provision it (provisionDatabase is the database half of `provision --apply`), then
 * pg_restore --clean --if-exists. Returns an admin pool on the restored database.
 */
export async function restoreInto(db: KawalysDb, target: string): Promise<pg.Pool> {
  await db.admin.query(`CREATE DATABASE ${target}`);
  const admin = new pg.Pool({ connectionString: db.urlFor(db.container.getUsername(), db.container.getPassword(), target), max: 2 });
  await provisionDatabase(admin, target);
  await run(db, ['pg_restore', '-U', db.container.getUsername(), '-d', target, '--clean', '--if-exists', '--exit-on-error', DUMP_PATH]);
  return admin;
}

/** The URL of `pool` with its database name replaced by `database` (for the restored copy). */
export function onDatabase(pool: pg.Pool, database: string): string {
  const url = new URL((pool as unknown as { options: { connectionString: string } }).options.connectionString);
  url.pathname = `/${database}`;
  return url.toString();
}

/** What must be identical between the source database and a restore of it (structure and permissions, not data). */
export interface StructureSnapshot {
  readonly migrations: readonly string[];
  readonly rowSecurity: readonly string[];
  readonly triggers: readonly string[];
  readonly tablePrivileges: readonly string[];
  readonly columnPrivileges: readonly string[];
  readonly policies: readonly string[];
}

const lines = async (db: Queryable, sql: string): Promise<string[]> => (await db.query<{ l: string }>(sql)).rows.map((r) => r.l);

export async function structureOf(admin: Queryable): Promise<StructureSnapshot> {
  return {
    migrations: await lines(admin, `SELECT name || ' ' || checksum AS l FROM kawalys.schema_migrations ORDER BY name`),
    rowSecurity: await lines(
      admin,
      `SELECT c.relname || ' rls=' || c.relrowsecurity || ' force=' || c.relforcerowsecurity AS l
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'kawalys' AND c.relkind = 'r' ORDER BY c.relname`,
    ),
    // tgenabled 'A' = ENABLE ALWAYS: the append-only and decision-audit triggers must stay ALWAYS after a restore.
    triggers: await lines(
      admin,
      `SELECT c.relname || '.' || t.tgname || ' enabled=' || t.tgenabled::text AS l
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'kawalys' AND NOT t.tgisinternal ORDER BY 1`,
    ),
    tablePrivileges: await lines(
      admin,
      `SELECT grantee || ' ' || privilege_type || ' ' || table_name AS l FROM information_schema.role_table_grants
        WHERE table_schema = 'kawalys' AND grantee LIKE 'kawalys\\_%' ORDER BY 1`,
    ),
    columnPrivileges: await lines(
      admin,
      `SELECT grantee || ' ' || privilege_type || ' ' || table_name || '.' || column_name AS l FROM information_schema.column_privileges
        WHERE table_schema = 'kawalys' AND grantee LIKE 'kawalys\\_%' ORDER BY 1`,
    ),
    policies: await lines(admin, `SELECT tablename || ' ' || policyname || ' ' || coalesce(qual, '') AS l FROM pg_policies WHERE schemaname = 'kawalys' ORDER BY 1`),
  };
}

/** Row counts per kawalys table, read by the admin role (RLS does not apply to a superuser). */
export async function rowCounts(admin: Queryable): Promise<Record<string, number>> {
  const tables = await lines(
    admin,
    `SELECT c.relname AS l FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'kawalys' AND c.relkind = 'r' ORDER BY 1`,
  );
  const counts: Record<string, number> = {};
  for (const t of tables) counts[t] = Number((await admin.query<{ n: string }>(`SELECT count(*) AS n FROM kawalys.${t}`)).rows[0]!.n);
  return counts;
}

/**
 * Data consistency of a database, as lists of violations (empty = consistent): every HumanDecision has its
 * decision.recorded audit row, every citation resolves to evidence of the same project, every grant points at a
 * source of its own workspace, at most one active grant per (source, user), and every revoked grant is a history row
 * that a later grant may follow, never a deleted one.
 */
export async function consistencyViolations(admin: Queryable): Promise<string[]> {
  return lines(
    admin,
    `SELECT 'decision without audit ' || e.id AS l FROM kawalys.evidence e
      WHERE e.type = 'HumanDecision' AND NOT EXISTS (
        SELECT 1 FROM kawalys.audit_events a WHERE a.workspace_id = e.workspace_id AND a.target_type = 'evidence'
           AND a.target_id = e.id AND a.action = 'decision.recorded')
     UNION ALL
     SELECT 'dangling citation ' || c.decision_id || ' -> ' || c.evidence_id FROM kawalys.evidence_citations c
      WHERE NOT EXISTS (SELECT 1 FROM kawalys.evidence e WHERE e.id = c.evidence_id AND e.project_id = c.project_id AND e.workspace_id = c.workspace_id)
     UNION ALL
     SELECT 'grant on foreign source ' || g.id FROM kawalys.source_grants g
      WHERE NOT EXISTS (SELECT 1 FROM kawalys.sources s WHERE s.id = g.source_id AND s.workspace_id = g.workspace_id)
     UNION ALL
     SELECT 'more than one active grant ' || source_id || ' ' || user_id FROM kawalys.source_grants
      WHERE revoked_at IS NULL GROUP BY source_id, user_id HAVING count(*) > 1
     UNION ALL
     SELECT 'source event without grant history ' || a.target_id FROM kawalys.audit_events a
      WHERE a.action IN ('source.connected', 'source.reconnected', 'source.disconnected')
        AND NOT EXISTS (SELECT 1 FROM kawalys.source_grants g WHERE g.source_id = a.target_id AND g.user_id = a.actor_user_id)`,
  );
}

/** One revocation that took effect: this user's grant on this source was revoked. */
export interface GrantRevocation {
  readonly workspaceId: string;
  readonly sourceId: string;
  readonly userId: string;
  readonly revokedAt: string;
}

/**
 * The revocation ledger, exported from the SURVIVING side (the old primary, or a later point-in-time restore) before
 * the restored copy takes traffic: every (source, user) whose latest grant is revoked. Sessions are not in the ledger:
 * admission revokes every session (everyone signs in again), which needs no ledger.
 */
export async function revocationLedger(admin: Queryable): Promise<GrantRevocation[]> {
  const { rows } = await admin.query<{ workspace_id: string; source_id: string; user_id: string; revoked_at: Date }>(
    `SELECT g.workspace_id, g.source_id, g.user_id, max(g.revoked_at) AS revoked_at FROM kawalys.source_grants g
      GROUP BY g.workspace_id, g.source_id, g.user_id
     HAVING bool_and(g.revoked_at IS NOT NULL)
      ORDER BY 2, 3`,
  );
  return rows.map((r) => ({ workspaceId: r.workspace_id, sourceId: r.source_id, userId: r.user_id, revokedAt: r.revoked_at.toISOString() }));
}

/** What still blocks traffic on a restored database: ledger revocations that are active again, and live sessions. */
export interface AdmissionGaps {
  readonly revivedGrants: readonly GrantRevocation[];
  readonly activeSessions: number;
}

export async function admissionGaps(restoredAdmin: Queryable, ledger: readonly GrantRevocation[]): Promise<AdmissionGaps> {
  const revivedGrants: GrantRevocation[] = [];
  for (const r of ledger) {
    const { rowCount } = await restoredAdmin.query('SELECT 1 FROM kawalys.source_grants WHERE source_id = $1 AND user_id = $2 AND revoked_at IS NULL', [
      r.sourceId,
      r.userId,
    ]);
    if ((rowCount ?? 0) > 0) revivedGrants.push(r);
  }
  const sessions = await restoredAdmin.query<{ n: string }>('SELECT count(*) AS n FROM kawalys.sessions WHERE revoked_at IS NULL');
  return { revivedGrants, activeSessions: Number(sessions.rows[0]!.n) };
}

export const isAdmissible = (g: AdmissionGaps): boolean => g.revivedGrants.length === 0 && g.activeSessions === 0;

/**
 * The admission step (runbook section 8, "Restore admission"), through the product's own code paths and least-privilege
 * roles: each revived grant is revoked again with EvidenceRepository.disconnectSource (kawalys_app, writes a fresh
 * source.disconnected audit row), and every session of every user is revoked with PostgresSessionStore.revokeAllForUser
 * (kawalys_auth). Idempotent: a second run finds nothing to do.
 */
export async function admit(
  restored: { readonly repo: EvidenceRepository; readonly sessions: PostgresSessionStore; readonly admin: Queryable },
  ledger: readonly GrantRevocation[],
): Promise<{ grantsRevoked: number; sessionsRevoked: number }> {
  const gaps = await admissionGaps(restored.admin, ledger);
  for (const r of gaps.revivedGrants) await restored.repo.disconnectSource(r.workspaceId, r.userId, r.sourceId);
  const users = await lines(restored.admin, 'SELECT DISTINCT user_id::text AS l FROM kawalys.sessions WHERE revoked_at IS NULL');
  let sessionsRevoked = 0;
  for (const u of users) sessionsRevoked += await restored.sessions.revokeAllForUser(u);
  return { grantsRevoked: gaps.revivedGrants.length, sessionsRevoked };
}

/** Milliseconds taken by `work`, with its result. */
export async function timed<T>(work: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const start = performance.now();
  const value = await work();
  return { ms: Math.round(performance.now() - start), value };
}

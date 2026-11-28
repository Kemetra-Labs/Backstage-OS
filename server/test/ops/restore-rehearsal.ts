// Restore rehearsal helpers (BACK-174 OPS-02), test-only. Disposable Docker Postgres and synthetic data only:
// no real database, no Neon, no credentials. The backup and restore follow runbook section 8 as written
// (docs/planning/BACK-64/pilot-deployment-runbook.md): pg_dump -Fc as the admin role, then on a freshly
// provisioned database pg_restore --clean --if-exists, before any migrate. Every timing here is LOCAL.
import pg from 'pg';
import { provisionDatabase } from '../../src/db/provision';
import { EvidenceRepository } from '../../src/evidence/evidence.repository';
import { NotVisibleError } from '../../src/evidence/evidence.types';
import { PostgresSessionStore } from '../../src/auth/session/postgres-session-store';
import type { KawalysDb } from '../db/kawalys-db';

// Inside the disposable container, in the postgres home (not a world-writable directory).
export const DUMP_PATH = '/var/lib/postgresql/kawalys-rehearsal.dump';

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
  readonly relationAcl: readonly string[];
  readonly columnAcl: readonly string[];
  readonly schemaAcl: readonly string[];
  readonly functions: readonly string[];
  readonly policies: readonly string[];
  readonly constraints: readonly string[];
  readonly indexes: readonly string[];
}

const lines = async (db: Queryable, sql: string): Promise<string[]> => (await db.query<{ l: string }>(sql)).rows.map((r) => r.l);

// Raw ACL entries for every grantee, PUBLIC included (grantee 0), with grantor and grant option: a privilege leaked
// to PUBLIC or any other role by a restore shows up as a difference.
const ACL_ENTRY = `CASE a.grantee WHEN 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END || ' ' || a.privilege_type
  || ' grantable=' || a.is_grantable || ' by=' || a.grantor::regrole::text`;

export async function structureOf(admin: Queryable): Promise<StructureSnapshot> {
  return {
    migrations: await lines(admin, `SELECT name || ' ' || checksum AS l FROM kawalys.schema_migrations ORDER BY name`),
    rowSecurity: await lines(
      admin,
      `SELECT c.relname || ' kind=' || c.relkind::text || ' owner=' || c.relowner::regrole::text || ' rls=' || c.relrowsecurity
              || ' force=' || c.relforcerowsecurity AS l
         FROM pg_class c WHERE c.relnamespace = 'kawalys'::regnamespace AND c.relkind IN ('r', 'v', 'm', 'S') ORDER BY 1`,
    ),
    // Full definitions (timing, events, WHEN, DEFERRABLE) and tgenabled: 'A' = ENABLE ALWAYS must survive a restore.
    triggers: await lines(
      admin,
      `SELECT pg_get_triggerdef(t.oid) || ' enabled=' || t.tgenabled::text AS l
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relnamespace = 'kawalys'::regnamespace AND NOT t.tgisinternal ORDER BY 1`,
    ),
    relationAcl: await lines(
      admin,
      `SELECT c.relname || ' ' || ${ACL_ENTRY} AS l FROM pg_class c, aclexplode(c.relacl) a
        WHERE c.relnamespace = 'kawalys'::regnamespace ORDER BY 1`,
    ),
    columnAcl: await lines(
      admin,
      `SELECT c.relname || '.' || att.attname || ' ' || ${ACL_ENTRY} AS l
         FROM pg_attribute att JOIN pg_class c ON c.oid = att.attrelid, aclexplode(att.attacl) a
        WHERE c.relnamespace = 'kawalys'::regnamespace AND att.attacl IS NOT NULL ORDER BY 1`,
    ),
    schemaAcl: await lines(
      admin,
      `SELECT n.nspname || ' owner=' || n.nspowner::regrole::text || ' ' || coalesce((SELECT string_agg(${ACL_ENTRY}, ', ' ORDER BY 1)
                FROM aclexplode(n.nspacl) a), 'default') AS l
         FROM pg_namespace n WHERE n.nspname IN ('kawalys', 'public') ORDER BY 1`,
    ),
    // Owner, SECURITY DEFINER/INVOKER, volatility, pinned settings (search_path), body and EXECUTE grants.
    functions: await lines(
      admin,
      `SELECT p.oid::regprocedure::text || ' owner=' || p.proowner::regrole::text || ' secdef=' || p.prosecdef
              || ' vol=' || p.provolatile::text || ' cfg=' || coalesce(p.proconfig::text, '') || ' md5=' || md5(p.prosrc)
              || ' acl=' || coalesce(p.proacl::text, 'default') AS l
         FROM pg_proc p WHERE p.pronamespace = 'kawalys'::regnamespace ORDER BY 1`,
    ),
    policies: await lines(
      admin,
      `SELECT tablename || ' ' || policyname || ' ' || permissive || ' ' || cmd || ' ' || roles::text || ' using=' || coalesce(qual, '')
              || ' check=' || coalesce(with_check, '') AS l
         FROM pg_policies WHERE schemaname = 'kawalys' ORDER BY 1`,
    ),
    // Parentheses stripped: a restore re-deparses a nested AND with flatter parentheses (seen on 18.7), which is not a change.
    constraints: await lines(
      admin,
      `SELECT conrelid::regclass::text || ' ' || conname || ' ' || regexp_replace(pg_get_constraintdef(oid), '[()]', '', 'g')
              || ' validated=' || convalidated AS l
         FROM pg_constraint WHERE connamespace = 'kawalys'::regnamespace ORDER BY 1`,
    ),
    indexes: await lines(admin, `SELECT indexdef AS l FROM pg_indexes WHERE schemaname = 'kawalys' ORDER BY 1`),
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

/** An md5 of every row of every kawalys table (rows as text, sorted), so a changed or truncated row is caught, not only a count. */
export async function contentHashes(admin: Queryable): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {};
  for (const t of Object.keys(await rowCounts(admin))) {
    hashes[t] = (await admin.query<{ h: string }>(`SELECT md5(coalesce(string_agg(r::text, E'\\n' ORDER BY r::text), '')) AS h FROM kawalys.${t} r`)).rows[0]!.h;
  }
  return hashes;
}

/**
 * Data consistency of a database, as lists of violations (empty = consistent): every HumanDecision has its
 * decision.recorded audit row (the deferred trigger does not run during a data load, so this is a real check), every
 * source.* audit event has grant history for its actor, and every revoked grant has a source.disconnected audit row.
 * The citation, foreign-source and one-active-grant checks are defence in depth only: the composite foreign keys and
 * the source_grants_one_active index make pg_restore --exit-on-error fail first.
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
      WHERE a.action IN ('source.connected', 'source.reconnected', 'source.disconnected') AND a.actor_user_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM kawalys.source_grants g WHERE g.source_id = a.target_id AND g.user_id = a.actor_user_id)
     UNION ALL
     SELECT DISTINCT 'revoked grant without audit ' || g.source_id || ' ' || g.user_id FROM kawalys.source_grants g
      WHERE g.revoked_at IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM kawalys.audit_events a WHERE a.workspace_id = g.workspace_id AND a.action = 'source.disconnected'
           AND a.target_id = g.source_id AND a.actor_user_id = g.user_id)`,
  );
}

/** One revocation that took effect: this user's grants on this source are all revoked. */
export interface GrantRevocation {
  readonly workspaceId: string;
  readonly sourceId: string;
  readonly userId: string;
}

/**
 * The revocation ledger, exported from the SURVIVING side (the old primary with its writers stopped, or a later
 * point-in-time restore) before the restored copy takes traffic: every (source, user) whose grants are all revoked.
 * Sessions are not in the ledger: admission revokes every session (everyone signs in again), which needs no ledger.
 * Read as a superuser here. An operator runs it with `SET row_security = off` first (runbook 8a), so a role that RLS
 * would filter fails loudly instead of returning an empty ledger.
 */
export async function revocationLedger(admin: Queryable): Promise<GrantRevocation[]> {
  const { rows } = await admin.query<{ workspace_id: string; source_id: string; user_id: string }>(
    `SELECT g.workspace_id, g.source_id, g.user_id FROM kawalys.source_grants g
      GROUP BY g.workspace_id, g.source_id, g.user_id
     HAVING bool_and(g.revoked_at IS NOT NULL)
      ORDER BY 2, 3`,
  );
  return rows.map((r) => ({ workspaceId: r.workspace_id, sourceId: r.source_id, userId: r.user_id }));
}

/** What still blocks traffic on a restored database: ledger revocations that are active again, and live sessions. */
export interface AdmissionGaps {
  readonly revivedGrants: readonly GrantRevocation[];
  readonly activeSessions: number;
}

export async function admissionGaps(restoredAdmin: Queryable, ledger: readonly GrantRevocation[]): Promise<AdmissionGaps> {
  const revivedGrants: GrantRevocation[] = [];
  for (const r of ledger) {
    const { rowCount } = await restoredAdmin.query(
      'SELECT 1 FROM kawalys.source_grants WHERE workspace_id = $1 AND source_id = $2 AND user_id = $3 AND revoked_at IS NULL',
      [r.workspaceId, r.sourceId, r.userId],
    );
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
 * (kawalys_auth). Idempotent: a second run finds nothing to do. disconnectSource records the grant holder as the actor
 * and the restore time as the time (no schema change here); the operator records the reconciliation in the ticket.
 */
export async function admit(
  restored: { readonly repo: EvidenceRepository; readonly sessions: PostgresSessionStore; readonly admin: Queryable },
  ledger: readonly GrantRevocation[],
): Promise<{ grantsRevoked: number; sessionsRevoked: number }> {
  const gaps = await admissionGaps(restored.admin, ledger);
  let grantsRevoked = 0;
  for (const r of gaps.revivedGrants) {
    try {
      await restored.repo.disconnectSource(r.workspaceId, r.userId, r.sourceId);
      grantsRevoked += 1;
    } catch (err) {
      // Already revoked between the gap query and the update: the goal holds. Anything else is a real failure.
      if (!(err instanceof NotVisibleError)) throw err;
    }
  }
  const users = await lines(restored.admin, 'SELECT DISTINCT user_id::text AS l FROM kawalys.sessions WHERE revoked_at IS NULL');
  let sessionsRevoked = 0;
  for (const u of users) sessionsRevoked += await restored.sessions.revokeAllForUser(u);
  return { grantsRevoked, sessionsRevoked };
}

/** Milliseconds taken by `work`, with its result. */
export async function timed<T>(work: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const start = performance.now();
  const value = await work();
  return { ms: Math.round(performance.now() - start), value };
}

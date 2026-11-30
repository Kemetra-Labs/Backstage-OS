// BACK-174 (OPS-02) restore rehearsal, LOCAL and synthetic: disposable Docker Postgres 18.7, synthetic ids, no real
// database, no Neon, no credentials. Proves on real PostgreSQL that runbook section 8 (backup, restore into a freshly
// provisioned database, migrate as a no-op) keeps structure, permissions, citations and audit intact, that a
// pre-revocation backup DOES bring revoked access back (a revoked source grant and a signed-out session), that the
// admission gate detects it, and that the recorded admission step closes it before traffic. Run alone with
// `npm run rehearse:restore`; the report it prints is LOCAL timing, not a production recovery objective.
import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { jest } from '@jest/globals';
import pg from 'pg';
import { PostgresSessionStore } from '../../src/auth/session/postgres-session-store';
import type { TokenHash } from '../../src/auth/session/session.types';
import { runMigrations } from '../../src/db/migrate';
import { EvidenceRepository } from '../../src/evidence/evidence.repository';
import { approveAll } from '../evidence/approve-all-policy';
import { MIGRATIONS_DIR, startKawalysDb, stopKawalysDb, type KawalysDb } from '../db/kawalys-db';
import { inRolledBackTx } from '../db/pg-container';
import { makeWorkspace } from '../db/store-harness';
import {
  admissionGaps,
  admit,
  backup,
  consistencyViolations,
  contentHashes,
  isAdmissible,
  onDatabase,
  restoreInto,
  revocationLedger,
  rowCounts,
  structureOf,
  timed,
  type GrantRevocation,
} from './restore-rehearsal';

// Docker exec steps on a shared CI runner: generous per-test timeout (the steps depend on each other in order).
jest.setTimeout(120_000);

const RESTORED = 'kawalys_restore';
const owner = randomUUID();
const stranger = randomUUID();
const ws = randomUUID();
const otherWs = randomUUID();

let db: KawalysDb | undefined;
let live: EvidenceRepository;
let liveSessions: PostgresSessionStore;
// The restored side, on the least-privilege roles, exactly as the BFF would connect to it.
let restoredAdmin: pg.Pool | undefined;
let restoredApp: pg.Pool | undefined;
let restoredAuth: pg.Pool | undefined;
let restoredMigrator: pg.Pool | undefined;
let restored: EvidenceRepository;
let restoredSessions: PostgresSessionStore;

// Seed: project `kept` (source B stays granted) and project `revoked` (source A, revoked after the backup).
const ids = { projectA: '', sourceA: '', investigationA: '', obsA: '', decisionA: '', projectB: '', sourceB: '', investigationB: '', obsB: '', decisionB: '' };
const sessionToken = randomBytes(32) as TokenHash;
let ledger: GrantRevocation[] = [];
let hashesAtBackup: Record<string, string> = {};
const report: Record<string, unknown> = { label: 'LOCAL rehearsal on disposable Docker Postgres 18.7, synthetic data; not production RTO/RPO' };

const observation = (sourceId: string, investigationId: string, ref: string) => ({
  sourceId,
  investigationId,
  type: 'Observation' as const,
  state: 'ok' as const,
  sourceRef: ref,
  observedAt: new Date(),
  payload: {},
});

beforeAll(async () => {
  db = await startKawalysDb();
  await db.admin.query('INSERT INTO kawalys.users (id) VALUES ($1), ($2)', [owner, stranger]);
  await makeWorkspace(db, ws, owner);
  await makeWorkspace(db, otherWs, owner);
  live = new EvidenceRepository(db.app, approveAll());
  liveSessions = new PostgresSessionStore(db.auth);

  ids.projectA = await live.createProject(ws, owner, { key: 'revoked-project', name: 'Revoked after backup' });
  ids.sourceA = await live.connectSource(ws, owner, { projectId: ids.projectA, provider: 'github', externalRef: 'synthetic/revoked' });
  ids.investigationA = await live.createInvestigation(ws, owner, { projectId: ids.projectA, title: 'Synthetic incident A' });
  [ids.obsA] = (await live.ingest(ws, [observation(ids.sourceA, ids.investigationA, 'github:synthetic/revoked#pull/1')])) as [string];
  ids.decisionA = await live.recordDecision(ws, owner, { investigationId: ids.investigationA, decision: 'Roll back', rationale: 'Synthetic', evidenceIds: [ids.obsA] }, null);

  ids.projectB = await live.createProject(ws, owner, { key: 'kept-project', name: 'Kept' });
  ids.sourceB = await live.connectSource(ws, owner, { projectId: ids.projectB, provider: 'jira', externalRef: 'synthetic/kept' });
  ids.investigationB = await live.createInvestigation(ws, owner, { projectId: ids.projectB, title: 'Synthetic incident B' });
  [ids.obsB] = (await live.ingest(ws, [observation(ids.sourceB, ids.investigationB, 'jira:SYN-1')])) as [string];

  const now = Date.now();
  await liveSessions.create({
    tokenHash: sessionToken,
    userId: owner,
    subject: { providerKey: 'descope', issuer: 'https://synthetic.invalid', subject: 'synthetic-owner' },
    issuedAt: now,
    lastSeenAt: now,
    absoluteExpiresAt: now + 3_600_000,
  });
}, 240_000);

afterAll(async () => {
  for (const p of [restoredApp, restoredAuth, restoredMigrator, restoredAdmin]) await p?.end();
  await stopKawalysDb(db);
  if (Object.keys(report).length > 1) console.log(`BACK-174 restore rehearsal report\n${JSON.stringify(report, null, 2)}`);
}, 60_000);

describe('BACK-174 restore rehearsal (LOCAL, synthetic)', () => {
  it('backs up, then changes the source after the recovery point: a revocation, a decision, a sign-out', async () => {
    const dump = await timed(() => backup(db!, 'kawalys'));
    report.backupMs = dump.ms;
    report.dumpBytes = dump.value;
    report.rowsAtBackup = await rowCounts(db!.admin);
    hashesAtBackup = await contentHashes(db!.admin);

    await live.disconnectSource(ws, owner, ids.sourceA);
    ids.decisionB = await live.recordDecision(ws, owner, { investigationId: ids.investigationB, decision: 'Hold', rationale: 'Synthetic', evidenceIds: [ids.obsB] }, null);
    expect(await liveSessions.revoke(sessionToken)).toBe(true);

    expect(await live.hasActiveGrant(ws, owner, ids.sourceA)).toBe(false);
    expect(await live.get(ws, owner, ids.obsA)).toBeNull();
    expect(await liveSessions.get(sessionToken)).toBeNull();
    // The ledger is exported from the surviving side before the restore (see the runbook: without a surviving primary
    // or a later point-in-time copy there is no ledger, which is an owner item).
    ledger = await revocationLedger(db!.admin);
    expect(ledger.map((r) => r.sourceId)).toEqual([ids.sourceA]);
  });

  it('restores into a freshly provisioned database; migrate is a no-op and the structure is identical', async () => {
    const before = await structureOf(db!.admin);
    const restore = await timed(() => restoreInto(db!, RESTORED));
    restoredAdmin = restore.value;
    report.restoreMs = restore.ms;

    restoredMigrator = new pg.Pool({ connectionString: onDatabase(db!.migrator, RESTORED), max: 2 });
    const migrate = await timed(() => runMigrations(restoredMigrator!, MIGRATIONS_DIR));
    expect(migrate.value).toEqual([]);
    report.migrateNoopMs = migrate.ms;

    const after = await structureOf(restoredAdmin);
    expect(after).toEqual(before);
    // Every deployed migration is present, the learning tables (0006) included.
    // Read from the release's migrations directory, so a new migration does not need this list edited by hand.
    const released = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
    expect(released).toContain('0006_learning.sql');
    expect(after.migrations.map((m) => m.split(' ')[0])).toEqual(released);
    expect(after.rowSecurity.filter((r) => r.startsWith('learning_'))).toHaveLength(4);
    expect(after.triggers.filter((t) => !t.endsWith('enabled=A'))).toEqual([]);

    restoredApp = new pg.Pool({ connectionString: onDatabase(db!.app, RESTORED), max: 2 });
    restoredAuth = new pg.Pool({ connectionString: onDatabase(db!.auth, RESTORED), max: 2 });
    restored = new EvidenceRepository(restoredApp, approveAll());
    restoredSessions = new PostgresSessionStore(restoredAuth);
  });

  it('restores the data as of the backup: citations and audit consistent, writes after the recovery point absent', async () => {
    const verify = await timed(async () => ({ violations: await consistencyViolations(restoredAdmin!), counts: await rowCounts(restoredAdmin!) }));
    expect(verify.value.violations).toEqual([]);
    expect(verify.value.counts).toEqual(report.rowsAtBackup);
    // Not only the counts: every row of every table is byte-for-byte the row at the backup.
    expect(await contentHashes(restoredAdmin!)).toEqual(hashesAtBackup);
    report.verifyMs = verify.ms;

    const liveCounts = await rowCounts(db!.admin);
    report.lostAfterRecoveryPoint = Object.fromEntries(
      Object.entries(liveCounts).filter(([t, n]) => n !== verify.value.counts[t]).map(([t, n]) => [t, n - (verify.value.counts[t] ?? 0)]),
    );
    // The decision recorded after the backup is lost; its audit row is lost with it (never one without the other).
    const decisionB = await restoredAdmin!.query('SELECT 1 FROM kawalys.evidence WHERE id = $1', [ids.decisionB]);
    const auditB = await restoredAdmin!.query(`SELECT 1 FROM kawalys.audit_events WHERE target_id = $1`, [ids.decisionB]);
    expect([decisionB.rowCount, auditB.rowCount]).toEqual([0, 0]);
    expect((await restored.get(ws, owner, ids.decisionA))?.id).toBe(ids.decisionA);
  });

  it('DETECTS revival: the pre-revocation backup brings back the revoked grant and the signed-out session', async () => {
    // This is what a restore does without the admission step: access revoked after the backup is readable again.
    expect(await restored.hasActiveGrant(ws, owner, ids.sourceA)).toBe(true);
    expect((await restored.get(ws, owner, ids.obsA))?.id).toBe(ids.obsA);
    expect((await restored.recentDecisions(ws, owner, { limit: 10 })).items.map((d) => d.id)).toContain(ids.decisionA);
    expect((await restoredSessions.get(sessionToken))?.userId).toBe(owner);

    const gaps = await admissionGaps(restoredAdmin!, ledger);
    expect(gaps.revivedGrants.map((g) => g.sourceId)).toEqual([ids.sourceA]);
    expect(gaps.activeSessions).toBe(1);
    expect(isAdmissible(gaps)).toBe(false);
    report.gapsBeforeAdmission = { revivedGrants: gaps.revivedGrants.length, activeSessions: gaps.activeSessions };
  });

  it('CLOSES it: the admission step re-applies the ledger and ends every session; then the gate passes', async () => {
    const step = await timed(() => admit({ repo: restored, sessions: restoredSessions, admin: restoredAdmin! }, ledger));
    expect(step.value).toEqual({ grantsRevoked: 1, sessionsRevoked: 1 });
    report.admissionMs = step.ms;
    expect(isAdmissible(await admissionGaps(restoredAdmin!, ledger))).toBe(true);
    // Idempotent: a second run has nothing to do.
    expect(await admit({ repo: restored, sessions: restoredSessions, admin: restoredAdmin! }, ledger)).toEqual({ grantsRevoked: 0, sessionsRevoked: 0 });
    // The reconciliation is itself audited in the restored database.
    const audit = await restoredAdmin!.query(`SELECT 1 FROM kawalys.audit_events WHERE action = 'source.disconnected' AND target_id = $1`, [ids.sourceA]);
    expect(audit.rowCount).toBe(1);
  });

  it('after admission: permissions match the pre-incident state, citations stay consistent, isolation holds', async () => {
    // The revoked source, its evidence and the decision citing it are hidden again; the kept source is unaffected.
    expect(await restored.hasActiveGrant(ws, owner, ids.sourceA)).toBe(false);
    expect(await restored.get(ws, owner, ids.obsA)).toBeNull();
    expect(await restored.get(ws, owner, ids.decisionA)).toBeNull();
    const decisions = (await restored.recentDecisions(ws, owner, { limit: 10 })).items.map((d) => d.id);
    expect(decisions).not.toContain(ids.decisionA);
    expect((await restored.list(ws, owner, {})).map((e) => e.id)).toEqual([ids.obsB]);
    expect(await restored.hasActiveGrant(ws, owner, ids.sourceB)).toBe(true);
    // The same visible set as the live database after the revocation (minus the write lost after the recovery point).
    const liveVisible = (await live.list(ws, owner, {})).map((e) => e.id).filter((id) => id !== ids.decisionB);
    expect((await restored.list(ws, owner, {})).map((e) => e.id)).toEqual(liveVisible);
    // A stranger and another workspace see nothing; the session no longer authenticates.
    expect(await restored.list(ws, stranger, {})).toEqual([]);
    expect(await restored.list(otherWs, owner, {})).toEqual([]);
    expect(await restoredSessions.get(sessionToken)).toBeNull();
    // Re-access is only through the product's own path: reconnect needs a fresh sign-in (BACK-131), not the restore.
    expect(await consistencyViolations(restoredAdmin!)).toEqual([]);
    const history = await restoredAdmin!.query('SELECT revoked_at IS NOT NULL AS revoked FROM kawalys.source_grants WHERE source_id = $1', [ids.sourceA]);
    expect(history.rows).toEqual([{ revoked: true }]);
    // The checks are not vacuous: a grant revival or a grant-less source event written behind the product's back is caught.
    await inRolledBackTx(restoredAdmin!, async (c) => {
      await c.query(`INSERT INTO kawalys.audit_events (workspace_id, actor_user_id, action, target_type, target_id) VALUES ($1, $2, 'source.connected', 'source', $3)`, [
        ws,
        stranger,
        ids.sourceA,
      ]);
      await c.query('INSERT INTO kawalys.source_grants (workspace_id, source_id, user_id) VALUES ($1, $2, $3)', [ws, ids.sourceA, owner]);
      expect(await consistencyViolations(c)).toEqual([`source event without grant history ${ids.sourceA}`]);
      expect((await admissionGaps(c, ledger)).revivedGrants.map((g) => g.sourceId)).toEqual([ids.sourceA]);
    });
    report.recoveryMsLocal = ['restoreMs', 'migrateNoopMs', 'verifyMs', 'admissionMs'].reduce((sum, k) => sum + Number(report[k] ?? 0), 0);
  });
});

// BACK-183 (DIFF-03): the evidence access log and the read scope, on a disposable Postgres.
// - every evidence read through the repositories writes one evidence.read row per returned record, with the actor,
//   the request id and how it was read, and never the evidence content (the 0007 CHECK refuses it in the database);
// - a read whose log row cannot be written is refused (same transaction): fail closed;
// - the log is append-only;
// - a reader sees log entries only for evidence they can see now: another workspace, a source they hold no grant on,
//   and a grant they revoked all hide the entries, and no count says how many were hidden;
// - the read scope is generated from the database grants, the capability matrix and the approval policy.
import { randomUUID } from 'node:crypto';
import { capabilitiesFor } from '../../src/auth/capabilities';
import { insertEvidenceReads, readLog, type ReadLogWriter } from '../../src/audit/evidence-read-log';
import { runWithWorkspaceContext } from '../../src/db/workspace-context';
import { EvidenceRepository, type ObservationInput } from '../../src/evidence/evidence.repository';
import type { SourceApprovalPolicy } from '../../src/evidence/source-approval';
import { GovernanceRepository } from '../../src/governance/governance.repository';
import { InvestigationRepository } from '../../src/investigations/investigation.repository';
import { PortfolioRepository } from '../../src/portfolio/portfolio.repository';
import { sqlState } from '../db/pg-container';
import { startKawalysDb, stopKawalysDb, type KawalysDb } from '../db/kawalys-db';
import { approveAll } from '../evidence/approve-all-policy';

let db: KawalysDb | undefined;
let repo: EvidenceRepository;
let gov: GovernanceRepository;
const owner = randomUUID();
const other = randomUUID(); // same workspace, no grant on anything
const ws = randomUUID();
const ownerB = randomUUID();
const wsB = randomUUID();
let projectId = '';
let sourceId = '';
let restrictedSourceId = '';
let investigationId = '';
const REQ = '0b6c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d';

/** The configured policy as the server builds it: the main repository only, so the second source reads as not approved. */
const policy: SourceApprovalPolicy = {
  approvedIdentities: (key) => (key === 'backstage-os' ? [{ provider: 'github', externalRef: 'kemetra-labs/backstage-os' }] : []),
};

const obs = (over: Partial<ObservationInput> = {}): ObservationInput => ({
  sourceId,
  type: 'Observation',
  state: 'ok',
  sourceRef: 'github:Kemetra-Labs/Backstage-OS#pull/1',
  observedAt: new Date('2026-11-20T10:00:00Z'),
  payload: { kind: 'pull_request', number: 1, title: 'SECRET-TITLE-NEVER-LOGGED' },
  ...over,
});

interface LogRow {
  actor_user_id: string;
  target_type: string;
  target_id: string;
  request_id: string | null;
  metadata: Record<string, unknown>;
}

const readRows = (workspace: string): Promise<LogRow[]> =>
  runWithWorkspaceContext(db!.app, workspace, async (c) =>
    (await c.query<LogRow>(`SELECT actor_user_id, target_type, target_id, request_id, metadata FROM audit_events WHERE action = 'evidence.read' ORDER BY occurred_at, id`)).rows,
  );

async function workspace(id: string, user: string): Promise<void> {
  await db!.admin.query('INSERT INTO kawalys.users (id) VALUES ($1)', [user]);
  await runWithWorkspaceContext(db!.app, id, async (c) => {
    await c.query('INSERT INTO workspaces (id, owner_user_id) VALUES ($1, $2)', [id, user]);
    await c.query(`INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, [id, user]);
  });
}

beforeAll(async () => {
  db = await startKawalysDb();
  await workspace(ws, owner);
  await workspace(wsB, ownerB);
  await db.admin.query('INSERT INTO kawalys.users (id) VALUES ($1)', [other]);
  repo = new EvidenceRepository(db.app, approveAll());
  gov = new GovernanceRepository(db.app, policy);
  projectId = await repo.createProject(ws, owner, { key: 'backstage-os', name: 'Backstage OS' });
  sourceId = await repo.connectSource(ws, owner, { projectId, provider: 'github', externalRef: 'Kemetra-Labs/Backstage-OS' });
  restrictedSourceId = await repo.connectSource(ws, owner, { projectId, provider: 'github', externalRef: 'Kemetra-Labs/Retail-Tower-Erp' });
  investigationId = await repo.createInvestigation(ws, owner, { projectId, title: 'Build failures' });
}, 180_000);

afterAll(async () => {
  await stopKawalysDb(db);
}, 60_000);

describe('evidence reads are logged (who, which evidence, when, request)', () => {
  it('GET one record logs one row with the actor, the request id and via=get, and nothing of the content', async () => {
    const [id] = await repo.ingest(ws, [obs()]);
    const before = (await readRows(ws)).length;
    const record = await repo.get(ws, owner, id!, readLog(REQ, 'get'));
    expect(record?.id).toBe(id);
    const rows = (await readRows(ws)).slice(before);
    expect(rows).toEqual([{ actor_user_id: owner, target_type: 'evidence', target_id: id, request_id: REQ, metadata: { via: 'get' } }]);
    expect(JSON.stringify(rows)).not.toContain('SECRET-TITLE-NEVER-LOGGED');
  });

  it('a list logs one row per returned record, each once, in one write', async () => {
    await repo.ingest(ws, [obs({ sourceRef: 'github:x#pull/2' }), obs({ sourceRef: 'github:x#pull/3' })]);
    const before = (await readRows(ws)).length;
    const items = await repo.list(ws, owner, { sourceId }, readLog(REQ, 'list'));
    const rows = (await readRows(ws)).slice(before);
    expect(rows.map((r) => r.target_id).sort()).toEqual(items.map((i) => i.id).sort());
    expect(rows.every((r) => r.metadata['via'] === 'list' && r.actor_user_id === owner)).toBe(true);
  });

  it('a record that is absent or not visible, and an empty list, log nothing', async () => {
    const before = (await readRows(ws)).length;
    expect(await repo.get(ws, owner, randomUUID(), readLog(REQ, 'get'))).toBeNull();
    const [hidden] = await repo.ingest(ws, [obs()]);
    expect(await repo.get(ws, other, hidden!, readLog(REQ, 'get'))).toBeNull();
    expect(await repo.list(ws, other, {}, readLog(REQ, 'list'))).toEqual([]);
    expect(await repo.list(ws, owner, { projectId: randomUUID() }, readLog(REQ, 'list'))).toEqual([]);
    expect((await readRows(ws)).length).toBe(before);
  });

  it('decisions, the investigation evidence and the portfolio items are logged with their own via', async () => {
    const [cited] = await repo.ingest(ws, [obs({ investigationId })]);
    const decisionId = await repo.recordDecision(ws, owner, { investigationId, decision: 'Ship', rationale: 'Green', evidenceIds: [cited!] }, REQ);
    const before = (await readRows(ws)).length;
    const page = await repo.recentDecisions(ws, owner, { investigationId, limit: 10 }, readLog(REQ, 'decisions'));
    expect(page.items.map((d) => d.id)).toEqual([decisionId]);
    await repo.list(ws, owner, { investigationId }, readLog(REQ, 'investigation'));
    const rows = (await readRows(ws)).slice(before);
    expect(rows.filter((r) => r.metadata['via'] === 'decisions').map((r) => r.target_id)).toEqual([decisionId]);
    expect(rows.filter((r) => r.metadata['via'] === 'investigation').map((r) => r.target_id).sort()).toEqual([cited, decisionId].sort());

    await repo.ingest(ws, [
      obs({ sourceRef: 'github:repo', payload: { kind: 'repository' } }),
      obs({ sourceRef: 'github:pr/9', payload: { kind: 'pull_request', number: 9, title: 't', state: 'open', updatedAt: '2026-11-20T10:00:00Z', draft: false } }),
    ]);
    const portfolio = new PortfolioRepository(db!.app);
    const at = (await readRows(ws)).length;
    const [project] = await portfolio.list(ws, owner, { projectId, withItems: true }, readLog(REQ, 'portfolio'));
    const itemIds = project!.sources.flatMap((s) => s.items.map((i) => i.evidenceId));
    expect(itemIds.length).toBeGreaterThan(0);
    const logged = (await readRows(ws)).slice(at);
    expect(logged.map((r) => r.target_id).sort()).toEqual([...itemIds].sort());
    expect(logged.every((r) => r.metadata['via'] === 'portfolio')).toBe(true);
  });

  it('a read without a ReadLog (server-internal use) writes nothing', async () => {
    const before = (await readRows(ws)).length;
    await repo.list(ws, owner, { sourceId });
    expect((await readRows(ws)).length).toBe(before);
  });

  it('a request id the audit column would refuse is stored as null, never denying the read', () => {
    expect(readLog('bad id with spaces', 'get')).toEqual({ requestId: null, via: 'get' });
    expect(readLog(undefined, 'list')).toEqual({ requestId: null, via: 'list' });
    expect(readLog(REQ, 'list')).toEqual({ requestId: REQ, via: 'list' });
  });
});

describe('fail closed: a read whose log row cannot be written is refused', () => {
  it('the read rejects and returns nothing when the log write fails', async () => {
    const failing: ReadLogWriter = async () => {
      throw new Error('audit unavailable');
    };
    const strict = new EvidenceRepository(db!.app, approveAll(), undefined, undefined, failing);
    const [id] = await repo.ingest(ws, [obs()]);
    await expect(strict.get(ws, owner, id!, readLog(REQ, 'get'))).rejects.toThrow('audit unavailable');
    await expect(strict.list(ws, owner, { sourceId }, readLog(REQ, 'list'))).rejects.toThrow('audit unavailable');
  });

  it('the real writer runs inside the read transaction: a log row for another workspace rolls the read back', async () => {
    const wrong: ReadLogWriter = (c, _ws, actor, ids, log) => insertEvidenceReads(c, wsB, actor, ids, log);
    const strict = new EvidenceRepository(db!.app, approveAll(), undefined, undefined, wrong);
    const [id] = await repo.ingest(ws, [obs()]);
    const err = await strict.get(ws, owner, id!, readLog(REQ, 'get')).catch((e: unknown) => e);
    expect(sqlState(err)).toBe('42501');
  });
});

describe('the log never stores evidence content (migration 0007 CHECK)', () => {
  const insert = (metadata: string, targetType = 'evidence', actor: string | null = owner) =>
    runWithWorkspaceContext(db!.app, ws, (c) =>
      c.query(
        `INSERT INTO audit_events (workspace_id, actor_user_id, action, target_type, target_id, metadata) VALUES ($1, $2, 'evidence.read', $3, $4, $5::jsonb)`,
        [ws, actor, targetType, randomUUID(), metadata],
      ),
    ).catch((e: unknown) => e);

  it.each([
    ['an extra content key', '{"via":"get","title":"SECRET"}'],
    ['a payload copy', '{"via":"get","payload":{"x":1}}'],
    ['no via', '{}'],
    ['an unknown via', '{"via":"export"}'],
  ])('refuses %s', async (_label, metadata) => {
    expect(sqlState(await insert(metadata))).toBe('23514');
  });

  it('refuses another target type and a row with no actor', async () => {
    expect(sqlState(await insert('{"via":"get"}', 'source'))).toBe('23514');
    expect(sqlState(await insert('{"via":"get"}', 'evidence', null))).toBe('23514');
  });

  it('leaves every other audit action as it was', async () => {
    const ok = await runWithWorkspaceContext(db!.app, ws, (c) =>
      c.query(`INSERT INTO audit_events (workspace_id, action, target_type, target_id, metadata) VALUES ($1, 'other.event', 'workspace', $1, '{"any":"thing"}')`, [ws]),
    );
    expect(ok.rowCount).toBe(1);
  });
});

describe('the log is append-only', () => {
  it.each([
    `UPDATE audit_events SET metadata = '{"via":"list"}' WHERE action = 'evidence.read'`,
    `DELETE FROM audit_events WHERE action = 'evidence.read'`,
    'TRUNCATE audit_events',
  ])('refuses %s for the runtime role', async (sql) => {
    const err = await runWithWorkspaceContext(db!.app, ws, (c) => c.query(sql)).catch((e: unknown) => e);
    expect(sqlState(err)).toBe('42501');
  });

  it('refuses changes to evidence.read rows even for a superuser', async () => {
    for (const sql of [`UPDATE kawalys.audit_events SET request_id = NULL WHERE action = 'evidence.read'`, `DELETE FROM kawalys.audit_events WHERE action = 'evidence.read'`]) {
      const err = await db!.admin.query(sql).catch((e: unknown) => e);
      expect(sqlState(err)).toBe('42501');
    }
  });
});

describe('the access log as the owner reads it', () => {
  it('lists reads newest first with who, which evidence, when and how, and never the content', async () => {
    const [id] = await repo.ingest(ws, [obs({ sourceRef: 'github:log#1' })]);
    await repo.get(ws, owner, id!, readLog(REQ, 'get'));
    const { entries, capped } = await gov.accessLog(ws, owner);
    expect(capped).toBe(false);
    const first = entries[0]!;
    expect(first).toEqual({
      id: expect.any(String),
      evidenceId: id,
      evidenceType: 'Observation',
      sourceRef: 'github:log#1',
      projectId,
      sourceId,
      via: 'get',
      byYou: true,
      actorUserId: owner,
      requestId: REQ,
      occurredAt: expect.any(String),
    });
    expect(JSON.stringify(entries)).not.toContain('SECRET-TITLE-NEVER-LOGGED');
    const times = entries.map((e) => Date.parse(e.occurredAt));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('another workspace never sees these reads, and its own reads never show here', async () => {
    const pB = await repo.createProject(wsB, ownerB, { key: 'other', name: 'Other' });
    const sB = await repo.connectSource(wsB, ownerB, { projectId: pB, provider: 'github', externalRef: 'other/repo' });
    const [eB] = await repo.ingest(wsB, [obs({ sourceId: sB })]);
    await repo.get(wsB, ownerB, eB!, readLog(REQ, 'get'));
    const mine = await gov.accessLog(ws, owner);
    const theirs = await gov.accessLog(wsB, ownerB);
    expect(theirs.entries.map((e) => e.evidenceId)).toEqual([eB]);
    expect(mine.entries.some((e) => e.evidenceId === eB)).toBe(false);
    // The other workspace's owner asking about this workspace's log gets nothing at all.
    expect((await gov.accessLog(ws, ownerB)).entries).toEqual([]);
  });

  it('a reader without a grant sees no entry and no count for evidence they cannot see', async () => {
    const [id] = await repo.ingest(ws, [obs({ sourceId: restrictedSourceId, sourceRef: 'github:restricted#1' })]);
    await repo.get(ws, owner, id!, readLog(REQ, 'get'));
    const unscoped = await gov.accessLog(ws, other);
    expect(unscoped).toEqual({ entries: [], capped: false });
    expect(JSON.stringify(unscoped)).not.toContain('restricted');
  });

  it('a member granted one source of the project sees its entries, but none for a source or a decision they cannot see', async () => {
    const member = randomUUID();
    await db!.admin.query('INSERT INTO kawalys.users (id) VALUES ($1)', [member]);
    await runWithWorkspaceContext(db!.app, ws, (c) => c.query('INSERT INTO source_grants (workspace_id, source_id, user_id) VALUES ($1, $2, $3)', [ws, sourceId, member]));
    const [seen] = await repo.ingest(ws, [obs({ sourceRef: 'github:member#seen' })]);
    const [hidden] = await repo.ingest(ws, [obs({ sourceId: restrictedSourceId, sourceRef: 'github:restricted#member', investigationId })]);
    // A decision citing the hidden record is hidden from the member too (the VISIBLE citation rule).
    const decision = await repo.recordDecision(ws, owner, { investigationId, decision: 'Hold', rationale: 'Restricted', evidenceIds: [hidden!] }, REQ);
    await repo.get(ws, owner, seen!, readLog(REQ, 'get'));
    await repo.get(ws, owner, hidden!, readLog(REQ, 'get'));
    await repo.get(ws, owner, decision, readLog(REQ, 'get'));
    const ids = (await gov.accessLog(ws, member)).entries.map((e) => e.evidenceId);
    expect(ids).toContain(seen);
    expect(ids).not.toContain(hidden);
    expect(ids).not.toContain(decision);
    expect((await gov.accessLog(ws, member)).capped).toBe(false);
  });

  it('a revoked grant hides that source’s entries from then on, without a count', async () => {
    const [id] = await repo.ingest(ws, [obs({ sourceId: restrictedSourceId, sourceRef: 'github:restricted#2' })]);
    await repo.get(ws, owner, id!, readLog(REQ, 'get'));
    expect((await gov.accessLog(ws, owner)).entries.some((e) => e.evidenceId === id)).toBe(true);
    await repo.disconnectSource(ws, owner, restrictedSourceId);
    const after = await gov.accessLog(ws, owner);
    expect(after.entries.some((e) => e.sourceId === restrictedSourceId)).toBe(false);
    expect(Object.keys(after).sort()).toEqual(['capped', 'entries']);
  });

  it('caps the page and says so, counting visible entries only', async () => {
    const small = new GovernanceRepository(db!.app, policy, 2);
    const page = await small.accessLog(ws, owner);
    expect(page.entries).toHaveLength(2);
    expect(page.capped).toBe(true);
    expect((await small.accessLog(ws, other)).capped).toBe(false);
  });
});

describe('the read scope is generated from configuration', () => {
  let revokedSourceId = '';
  let goneSourceId = '';

  beforeAll(async () => {
    // Its own revoked grants, so these cases do not depend on the log tests above.
    revokedSourceId = await repo.connectSource(ws, owner, { projectId, provider: 'github', externalRef: 'Kemetra-Labs/Legacy' });
    await repo.ingest(ws, [obs({ sourceId: revokedSourceId, sourceRef: 'github:legacy#1' })]);
    await repo.disconnectSource(ws, owner, revokedSourceId);
    // A project whose only source was revoked: the caller can no longer see it.
    const gone = await repo.createProject(ws, owner, { key: 'gone-project', name: 'Gone Project' });
    goneSourceId = await repo.connectSource(ws, owner, { projectId: gone, provider: 'github', externalRef: 'gone/repo' });
    await repo.disconnectSource(ws, owner, goneSourceId);
  });

  it('lists the reader’s grants with status, approval and the latest read; a revoked grant shows no read data', async () => {
    const scope = await gov.readScope(ws, owner);
    expect(scope.capped).toBe(false);
    const main = scope.sources.find((s) => s.sourceId === sourceId)!;
    expect(main).toMatchObject({
      projectId, projectKey: 'backstage-os', projectName: 'Backstage OS',
      provider: 'github', externalRef: 'kemetra-labs/backstage-os', classification: 'internal',
      grant: 'active', revokedAt: null, approved: true, state: 'ok',
    });
    expect(Date.parse(main.lastReadAt!)).not.toBeNaN();
    const revoked = scope.sources.find((s) => s.sourceId === revokedSourceId)!;
    expect(revoked).toMatchObject({ projectKey: 'backstage-os', grant: 'revoked', approved: false, lastReadAt: null, state: null });
    expect(Date.parse(revoked.revokedAt!)).not.toBeNaN();
  });

  it('a revoked row of a project the reader can no longer see does not show the project', async () => {
    const gone = (await gov.readScope(ws, owner)).sources.find((s) => s.sourceId === goneSourceId)!;
    expect(gone).toMatchObject({ projectId: null, projectKey: null, projectName: null, classification: null, externalRef: 'gone/repo', grant: 'revoked', lastReadAt: null, state: null });
    expect(JSON.stringify(await gov.readScope(ws, owner))).not.toContain('Gone Project');
  });

  it('a granted source never read is unknown, never ok', async () => {
    const p = await repo.createProject(ws, owner, { key: 'never-read', name: 'Never read' });
    const s = await repo.connectSource(ws, owner, { projectId: p, provider: 'jira', externalRef: 'NEVER' });
    const entry = (await gov.readScope(ws, owner)).sources.find((x) => x.sourceId === s)!;
    expect(entry).toMatchObject({ grant: 'active', lastReadAt: null, state: 'unknown' });
  });

  it('the worst state of the latest read wins', async () => {
    const p = await repo.createProject(ws, owner, { key: 'mixed', name: 'Mixed' });
    const s = await repo.connectSource(ws, owner, { projectId: p, provider: 'github', externalRef: 'mixed/repo' });
    await repo.ingest(ws, [obs({ sourceId: s, state: 'ok' }), obs({ sourceId: s, state: 'error', payload: { reason: 'http_500' } })]);
    expect((await gov.readScope(ws, owner)).sources.find((x) => x.sourceId === s)?.state).toBe('error');
  });

  it('another reader and another workspace see none of these grants', async () => {
    expect((await gov.readScope(ws, other)).sources).toEqual([]);
    expect((await gov.readScope(wsB, ownerB)).sources.every((s) => s.projectKey === 'other')).toBe(true);
    expect((await gov.readScope(ws, ownerB)).sources).toEqual([]);
  });

  it('the capabilities shown are the configured matrix, not a hand-written list', () => {
    expect(capabilitiesFor('owner')).toContain('audit.read');
    expect(capabilitiesFor('owner')).not.toContain('evidence.ingest');
  });
});

describe('investigation reads go through the same log', () => {
  it('InvestigationRepository.get itself logs nothing: the case row is not evidence', async () => {
    const before = (await readRows(ws)).length;
    const inv = await new InvestigationRepository(db!.app).get(ws, owner, investigationId);
    expect(inv?.id).toBe(investigationId);
    expect((await readRows(ws)).length).toBe(before);
  });
});

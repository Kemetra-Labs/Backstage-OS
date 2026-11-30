// BACK-156 C3: GET /cognition/projects/:projectId/plan?scope=KEY over real Jira observations (synthetic, from the
// real mapper) in a disposable Docker Postgres. Security-negative first: no session, the persona header, identical
// 404s, a bad scope before any read, no source ids in the body, a revoked blocker source changing nothing visible
// but the blocked task's own outcome, the work budget, and the access log.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { observeJiraProjects, searchPath } from '../../src/connectors/jira/jira.observer';
import { COGNITION_READ_BUDGET_MS } from '../../src/cognition/cognition.controller';
import { blockedBy, issue, ok, ScriptedTransport } from '../connectors/jira/jira.fixture';
import { expectNotFound, expectSessionRequired, startOwnerApp, type OwnerApp } from '../db/owner-app';

let t: OwnerApp | undefined;
let projectId = '';
let backSource = '';
let secSource = '';
let unreadProject = '';
let otherWorkspaceProject = '';

const server = () => t!.app.getHttpServer();
const get = (path: string) => request(server()).get(path).set('Cookie', t!.cookie);
const stable = (body: { error: Record<string, unknown> }) => JSON.stringify({ ...body, error: { ...body.error, request_id: undefined } });
const plan = (project: string, scope = 'BACK') => get(`/cognition/projects/${project}/plan?scope=${encodeURIComponent(scope)}`);
const done = { status: { statusCategory: { key: 'done' } } };
const open = { status: { statusCategory: { key: 'new' } } };

beforeAll(async () => {
  t = await startOwnerApp();
  const { evidence, ws, owner, db } = t;
  projectId = await evidence.createProject(ws, owner, { key: 'kawalys', name: 'Kawalys' });
  backSource = await evidence.connectSource(ws, owner, { projectId, provider: 'jira', externalRef: 'kemetra-synthetic.atlassian.net' });
  secSource = await evidence.connectSource(ws, owner, { projectId, provider: 'jira', externalRef: 'second-synthetic.atlassian.net' });
  // Observed now, so nothing is stale when the route evaluates it.
  const now = new Date();
  const back = { issues: [issue('BACK-1', { issuelinks: [blockedBy('BACK-2')] }), issue('BACK-2', open), issue('BACK-3', { issuelinks: [blockedBy('SEC-1')] }), issue('BACK-4')] };
  await evidence.ingest(ws, await observeJiraProjects(new ScriptedTransport({ [searchPath('BACK')]: ok(back) }), { sourceId: backSource, site: 'https://kemetra-synthetic.atlassian.net', projectKeys: ['BACK'] }, now));
  await evidence.ingest(ws, await observeJiraProjects(new ScriptedTransport({ [searchPath('SEC')]: ok({ issues: [issue('SEC-1', done)] }) }), { sourceId: secSource, site: 'https://second-synthetic.atlassian.net', projectKeys: ['SEC'] }, now));
  unreadProject = await evidence.createProject(ws, owner, { key: 'no-sources', name: 'No sources' });
  const otherUser = randomUUID();
  const otherWs = randomUUID();
  otherWorkspaceProject = randomUUID();
  await db.admin.query('INSERT INTO kawalys.users (id) VALUES ($1)', [otherUser]);
  await db.admin.query('INSERT INTO kawalys.workspaces (id, owner_user_id) VALUES ($1, $2)', [otherWs, otherUser]);
  await db.admin.query(`INSERT INTO kawalys.projects (id, workspace_id, key, name) VALUES ($1, $2, 'theirs', 'Theirs')`, [otherWorkspaceProject, otherWs]);
}, 180_000);

afterAll(async () => {
  await t?.stop();
}, 60_000);

describe('access', () => {
  it('needs a session; the persona header grants nothing', async () => {
    await expectSessionRequired(t!.app, [`/cognition/projects/${projectId}/plan?scope=BACK`]);
  });

  it('every project the caller may not see answers the same 404 body', async () => {
    const bodies: string[] = [];
    for (const p of ['not-a-uuid', '00000000-0000-4000-8000-000000000000', unreadProject, otherWorkspaceProject]) {
      const res = await plan(p);
      expectNotFound(res);
      bodies.push(stable(res.body));
    }
    expect(new Set(bodies).size).toBe(1);
  });

  it('a missing, repeated or invalid scope is refused with 400, the same for a hidden project', async () => {
    for (const path of [`/cognition/projects/${projectId}/plan`, `/cognition/projects/${projectId}/plan?scope=back`, `/cognition/projects/${projectId}/plan?scope=BACK&scope=OPS`, `/cognition/projects/${otherWorkspaceProject}/plan?scope=${encodeURIComponent('BACK" OR 1=1')}`]) {
      expect((await get(path)).status).toBe(400);
    }
  });
});

describe('the plan', () => {
  it('answers readiness from declared Blocks links, citing evidence and naming no source id', async () => {
    const res = await plan(projectId);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ version: 'plan-v1', kind: 'recommended', refusal: null, next: 'BACK-2', parallel: ['BACK-2', 'BACK-4'], scopeComplete: false });
    const byKey = Object.fromEntries(res.body.tasks.map((x: { key: string }) => [x.key, x]));
    expect(byKey['BACK-1']).toMatchObject({ state: 'blocked', blockers: ['BACK-2'], sourceRef: 'jira:BACK#issue/BACK-1' });
    // SEC-1 lives in another Jira source: a key names no site, so it never resolves a blocker (security review M1).
    expect(byKey['BACK-3']).toMatchObject({ state: 'unknown', dependencies: [{ key: 'SEC-1', outcome: 'unknown', reason: 'dependency-missing', evidence: [] }] });
    expect(byKey['BACK-1'].evidence.length).toBeGreaterThan(0);
    const text = JSON.stringify(res.body);
    for (const id of [backSource, secSource, t!.ws, t!.owner]) expect(text).not.toContain(id);
    expect(text).not.toMatch(/identity|sourceId|grant|workspace/i);
  });

  it('logs every cited evidence id before answering (BACK-183)', async () => {
    const res = await plan(projectId);
    const cited = new Set<string>(res.body.tasks.flatMap((x: { evidence: string[]; dependencies: { evidence: string[] }[] }) => [...x.evidence, ...x.dependencies.flatMap((d) => d.evidence)]));
    const { rows } = await t!.db.admin.query<{ target_id: string }>(`SELECT DISTINCT target_id::text FROM kawalys.audit_events WHERE action = 'evidence.read' AND actor_user_id = $1`, [t!.owner]);
    const logged = new Set(rows.map((r) => r.target_id));
    expect(cited.size).toBeGreaterThan(0);
    for (const id of cited) expect(logged.has(id)).toBe(true);
  });

  it('another key in the same project is its own scope', async () => {
    const res = await plan(projectId, 'SEC');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ kind: 'no-ready-task', tasks: [], next: null });
  });
});

describe('work budget (DEC-1)', () => {
  it('a read past its budget answers the generic error, the same for a visible and a hidden project', async () => {
    const locker = await t!.db.admin.connect();
    try {
      await locker.query('BEGIN');
      await locker.query('LOCK TABLE kawalys.evidence IN ACCESS EXCLUSIVE MODE');
      const started = Date.now();
      const visible = await plan(projectId);
      expect(Date.now() - started).toBeGreaterThanOrEqual(COGNITION_READ_BUDGET_MS);
      const hidden = await plan(otherWorkspaceProject);
      for (const res of [visible, hidden]) {
        expect(res.status).toBe(500);
        expect(res.body.error.code).toBe('internal_error');
      }
      expect(stable(hidden.body)).toBe(stable(visible.body));
    } finally {
      await locker.query('ROLLBACK');
      locker.release();
    }
  }, 30_000);
});

describe('revocation (runs last: it disconnects a source)', () => {
  it('revoking another source changes nothing in the plan of this one but its fingerprint and clocks', async () => {
    const strip = (b: Record<string, unknown>) => JSON.stringify({ ...b, fingerprint: undefined, freshness: undefined });
    const before = await plan(projectId);
    await t!.evidence.disconnectSource(t!.ws, t!.owner, secSource);
    const res = await plan(projectId);
    expect(res.status).toBe(200);
    const back3 = res.body.tasks.find((x: { key: string }) => x.key === 'BACK-3');
    expect(back3).toMatchObject({ state: 'unknown', blockers: [], dependencies: [{ key: 'SEC-1', outcome: 'unknown', reason: 'dependency-missing', evidence: [] }] });
    expect(res.body).toMatchObject({ next: 'BACK-2', parallel: ['BACK-2', 'BACK-4'] });
    expect(strip(res.body)).toBe(strip(before.body));
    // The revoked source's scope now reads as nothing at all.
    expect((await plan(projectId, 'SEC')).body).toMatchObject({ tasks: [], next: null });
  });
});

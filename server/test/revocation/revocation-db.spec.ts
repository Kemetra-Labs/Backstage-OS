// LI-B02 (BACK-141, RP-03): revoking a source grant in the middle of a live session clears everything derived from it.
// One signed-in owner, one session cookie and one app process for the whole file: no re-sign-in, no restart, no reload.
// Every read route and every derived projection (memory, retrieval search, plan readiness, portfolio, evidence,
// decisions, investigations, the governance access log) is checked before and after a partial revoke (one of two
// sources) and a full revoke (the last one), and the write routes, idempotent replays included, are refused after it.
// The bound case pins down "takes effect at the next read": a revoke that has not committed changes nothing, and the
// first request after the commit is denied. Nothing is cached between reads, so there is nothing else to invalidate.
// Disposable Docker Postgres only; the GitHub and Jira batches come from the real mappers over synthetic transports.
import request from 'supertest';
import { observeRepository } from '../../src/connectors/github/github.observer';
import { observeJiraProjects, searchPath } from '../../src/connectors/jira/jira.observer';
import { COGNITION_MEMORY } from '../../src/cognition/cognition.controller';
import { Reauthorization, REAUTH_MAX_AGE_MS } from '../../src/evidence/source-approval';
import { NotVisibleError } from '../../src/evidence/evidence.types';
import type { MemoryRepository } from '../../src/memory/memory.repository';
import { happyScript, OWNER_REPO, REPO_ID, ScriptedTransport as GithubTransport } from '../connectors/github/github.fixture';
import { blockedBy, issue, ok, ScriptedTransport as JiraTransport } from '../connectors/jira/jira.fixture';
import { evidenceCount, expectNotFound, startOwnerApp, type OwnerApp } from '../db/owner-app';

let t: OwnerApp | undefined;
let projectId = '';
let githubSource = '';
let jiraSource = '';
let investigationId = '';
let githubObs = '';
let jiraObs = '';
let githubDecision = '';
let jiraDecision = '';
let replayedDecision = '';
/** The key and body of a decision recorded before any revoke, replayed after it. */
const REPLAY_KEY = 'li-b02-replay-0001';
const REPLAY_BODY = { decision: 'Ship the portfolio route', rationale: 'Checks green', evidenceIds: [] as string[] };

const server = () => t!.app.getHttpServer();
const get = (path: string) => request(server()).get(path).set('Cookie', t!.cookie);
const post = (path: string, body: object, key?: string) => {
  const r = request(server()).post(path).set('Cookie', t!.cookie).send(body);
  return key ? r.set('Idempotency-Key', key) : r;
};
const search = (q: string) => get(`/cognition/projects/${projectId}/search?q=${encodeURIComponent(q)}`);
const plan = (scope = 'BACK') => get(`/cognition/projects/${projectId}/plan?scope=${scope}`);
const ids = (items: { id: string }[]) => items.map((i) => i.id);
const sourceIds = (items: { sourceId: string | null }[]) => new Set(items.map((i) => i.sourceId));

/** The app's own memory repository instance, the one the search and plan routes use: any state it kept would show here. */
const memory = () => t!.app.get<MemoryRepository>(COGNITION_MEMORY);
const memoryInput = () => ({ workspaceId: t!.ws, userId: t!.owner, projectId });
const readMemory = () => memory().readVisible(memoryInput());
/** The sources the reader's memory read is built from: exactly the sources with an active grant now. */
const memorySources = async () => (await memory().readCollapsed(memoryInput())).sources.map((s) => s.sourceId).sort();

beforeAll(async () => {
  t = await startOwnerApp();
  const { evidence, ws, owner } = t;
  projectId = await evidence.createProject(ws, owner, { key: 'li-b02', name: 'Revocation proof' });
  githubSource = await evidence.connectSource(ws, owner, { projectId, provider: 'github', externalRef: OWNER_REPO });
  jiraSource = await evidence.connectSource(ws, owner, { projectId, provider: 'jira', externalRef: 'kemetra-synthetic.atlassian.net' });
  const now = new Date();
  await evidence.ingest(ws, await observeRepository(new GithubTransport(happyScript()), { sourceId: githubSource, externalRef: OWNER_REPO, repositoryId: REPO_ID }, now));
  const back = { issues: [issue('BACK-1', { issuelinks: [blockedBy('BACK-2')] }), issue('BACK-2'), issue('BACK-4')] };
  await evidence.ingest(ws, await observeJiraProjects(new JiraTransport({ [searchPath('BACK')]: ok(back) }), { sourceId: jiraSource, site: 'https://kemetra-synthetic.atlassian.net', projectKeys: ['BACK'] }, now));
  investigationId = await evidence.createInvestigation(ws, owner, { projectId, title: 'Revocation case' });
  [githubObs, jiraObs] = (await evidence.ingest(ws, [
    { sourceId: githubSource, investigationId, type: 'Observation', state: 'ok', sourceRef: 'github:kemetra-labs/backstage-os#pull/12', observedAt: now, payload: {} },
    { sourceId: jiraSource, investigationId, type: 'Observation', state: 'ok', sourceRef: 'jira:BACK#issue/BACK-1', observedAt: now, payload: {} },
  ])) as [string, string];
  // Decisions go through the route, as a user records them; the replayed one cites nothing, so only the
  // project's visibility decides it.
  const d1 = await post(`/investigations/${investigationId}/decisions`, { decision: 'Merge #12', rationale: 'Reviewed', evidenceIds: [githubObs] });
  const d2 = await post(`/investigations/${investigationId}/decisions`, { decision: 'Unblock BACK-1', rationale: 'BACK-2 owner agreed', evidenceIds: [jiraObs] });
  const d3 = await post(`/investigations/${investigationId}/decisions`, REPLAY_BODY, REPLAY_KEY);
  for (const r of [d1, d2, d3]) expect(r.status).toBe(201);
  githubDecision = d1.body.id;
  jiraDecision = d2.body.id;
  replayedDecision = d3.body.id;
}, 180_000);

afterAll(async () => {
  await t?.stop();
}, 60_000);

// The cases run in order: each phase revokes more than the one before. Nothing re-signs in between.
describe('before any revoke: every surface shows both sources', () => {
  it('evidence, decisions and the investigation', async () => {
    const list = await get(`/evidence?projectId=${projectId}`);
    expect(list.status).toBe(200);
    expect(sourceIds(list.body.items)).toEqual(new Set([githubSource, jiraSource, null]));
    for (const id of [githubObs, jiraObs]) expect((await get(`/evidence/${id}`)).status).toBe(200);
    const decisions = await get(`/decisions?investigationId=${investigationId}`);
    expect(ids(decisions.body.items)).toEqual(expect.arrayContaining([githubDecision, jiraDecision]));
    expect((await get(`/investigations/${investigationId}`)).status).toBe(200);
  });

  it('memory, retrieval and plan', async () => {
    expect(await readMemory()).not.toBeNull();
    expect(await memorySources()).toEqual([githubSource, jiraSource].sort());
    expect((await search('portfolio route')).body).toMatchObject({ outcome: 'match', totalMatches: 1 });
    const jira = await search('synthetic summary');
    expect(jira.status).toBe(200);
    expect(jira.body.totalMatches).toBeGreaterThan(0);
    const p = await plan();
    expect(p.status).toBe(200);
    expect(p.body.tasks.map((x: { key: string }) => x.key).sort()).toEqual(['BACK-1', 'BACK-2', 'BACK-4']);
  });

  it('the portfolio and the access log', async () => {
    const project = await get(`/portfolio/${projectId}`);
    expect(project.status).toBe(200);
    // The portfolio lists GitHub sources only; its Jira-free shape is covered by the full revoke below.
    expect(JSON.stringify(project.body)).toContain(githubSource);
    const log = await get('/governance/access-log');
    expect(log.status).toBe(200);
    expect(log.body.entries.some((e: { sourceId: string }) => e.sourceId === jiraSource)).toBe(true);
  });
});

describe('partial revoke: the Jira grant is withdrawn mid-session', () => {
  beforeAll(async () => {
    await t!.evidence.disconnectSource(t!.ws, t!.owner, jiraSource);
  });

  it('the Jira evidence is gone from the list and answers 404; the GitHub evidence is unchanged', async () => {
    const list = await get(`/evidence?projectId=${projectId}`);
    expect(list.status).toBe(200);
    expect(sourceIds(list.body.items).has(jiraSource)).toBe(false);
    expect(ids(list.body.items)).toContain(githubObs);
    expectNotFound(await get(`/evidence/${jiraObs}`));
    expect((await get(`/evidence/${githubObs}`)).status).toBe(200);
  });

  it('a decision citing Jira evidence is hidden; one citing only GitHub evidence is not', async () => {
    const decisions = await get(`/decisions?investigationId=${investigationId}`);
    expect(ids(decisions.body.items)).toContain(githubDecision);
    expect(ids(decisions.body.items)).not.toContain(jiraDecision);
    expectNotFound(await get(`/evidence/${jiraDecision}`));
  });

  it('the memory projection drops the Jira source, and search and plan derive nothing from it', async () => {
    expect(await memorySources()).toEqual([githubSource]);
    expect(JSON.stringify(await readMemory())).not.toContain(jiraSource);
    expect((await search('synthetic summary')).body).toMatchObject({ outcome: 'no-match', hits: [], totalMatches: 0 });
    expect((await search('portfolio route')).body).toMatchObject({ outcome: 'match', totalMatches: 1 });
    const p = await plan();
    expect(p.status).toBe(200);
    expect(p.body.tasks).toEqual([]);
    expect(JSON.stringify(p.body)).not.toMatch(/BACK-[0-9]/);
  });

  it('the portfolio still shows the GitHub source, and the access log no longer shows the Jira one', async () => {
    const project = await get(`/portfolio/${projectId}`);
    expect(project.status).toBe(200);
    expect(JSON.stringify(project.body)).toContain(githubSource);
    const log = await get('/governance/access-log');
    expect(log.status).toBe(200);
    expect(log.body.entries.some((e: { sourceId: string }) => e.sourceId === jiraSource)).toBe(false);
    // A decision's entry carries no source id: the hidden decision is checked by its own id.
    expect(log.body.entries.some((e: { evidenceId: string }) => e.evidenceId === jiraDecision)).toBe(false);
    expect(log.body.entries.some((e: { evidenceId: string }) => e.evidenceId === githubObs)).toBe(true);
  });

  it('a note citing the revoked evidence is refused and writes nothing', async () => {
    const before = await evidenceCount(t!.db, t!.ws, investigationId);
    expectNotFound(await post(`/investigations/${investigationId}/notes`, { type: 'Hypothesis', text: 'BACK-1 slipped', evidenceIds: [jiraObs] }));
    expectNotFound(await post(`/investigations/${investigationId}/decisions`, { decision: 'Reopen', rationale: 'x', evidenceIds: [jiraObs] }));
    expect(await evidenceCount(t!.db, t!.ws, investigationId)).toBe(before);
  });
});

describe('full revoke: the bound is the first read after the revoke commits', () => {
  it('an uncommitted revoke changes nothing; the first request after COMMIT is denied, with no re-sign-in', async () => {
    const revoker = await t!.db.admin.connect();
    try {
      await revoker.query('BEGIN');
      const res = await revoker.query('UPDATE kawalys.source_grants SET revoked_at = now() WHERE source_id = $1 AND user_id = $2 AND revoked_at IS NULL', [githubSource, t!.owner]);
      expect(res.rowCount).toBe(1);
      // Not yet committed: the reader still holds the grant, and no read waits on the revoking transaction.
      expect((await search('portfolio route')).status).toBe(200);
      expect((await get(`/evidence/${githubObs}`)).status).toBe(200);
      await revoker.query('COMMIT');
    } catch (e) {
      await revoker.query('ROLLBACK');
      throw e;
    } finally {
      revoker.release();
    }
    // The very next request, on the same cookie and process: nothing kept the earlier answer.
    expectNotFound(await search('portfolio route'));
    expectNotFound(await get(`/evidence/${githubObs}`));
  });
});

describe('after the full revoke: nothing derived from either source is readable', () => {
  it('the memory projection is null and search and plan answer 404', async () => {
    expect(await readMemory()).toBeNull();
    expect(await memorySources()).toEqual([]);
    expectNotFound(await search('portfolio route'));
    expectNotFound(await plan());
  });

  it('evidence, decisions and investigations are empty or 404', async () => {
    expect((await get(`/evidence?projectId=${projectId}`)).body).toEqual({ items: [], capped: false });
    expect((await get(`/evidence?investigationId=${investigationId}`)).body).toEqual({ items: [], capped: false });
    for (const id of [githubObs, jiraObs, githubDecision, jiraDecision]) expectNotFound(await get(`/evidence/${id}`));
    expect((await get(`/decisions?investigationId=${investigationId}`)).body.items).toEqual([]);
    const all = await get('/decisions');
    expect(all.status).toBe(200);
    for (const id of [githubDecision, jiraDecision, replayedDecision]) expect(ids(all.body.items)).not.toContain(id);
    expectNotFound(await get(`/investigations/${investigationId}`));
    expect(ids((await get(`/investigations?projectId=${projectId}`)).body.items)).toEqual([]);
    expect(ids((await get('/investigations')).body.items)).not.toContain(investigationId);
  });

  it('the portfolio no longer lists the project, and the access log shows none of its reads', async () => {
    expectNotFound(await get(`/portfolio/${projectId}`));
    const list = await get('/portfolio');
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain(projectId);
    // Every read in this workspace was of this project's evidence, so nothing is left to show.
    const log = await get('/governance/access-log');
    expect(log.status).toBe(200);
    expect(log.body.entries).toEqual([]);
  });

  it('the read scope reports both grants as revoked, with no read data', async () => {
    const scope = await get('/governance/read-scope');
    expect(scope.status).toBe(200);
    for (const s of [githubSource, jiraSource]) {
      const row = scope.body.sources.find((x: { sourceId: string }) => x.sourceId === s);
      expect(row).toMatchObject({ grant: 'revoked', lastReadAt: null, state: null, projectId: null });
    }
  });

  it('every write is refused and writes nothing, and a pre-revoke idempotent write replays as 404, not as its id', async () => {
    const before = await evidenceCount(t!.db, t!.ws, investigationId);
    const investigationsBefore = Number((await t!.db.admin.query('SELECT count(*) AS n FROM kawalys.investigations WHERE project_id = $1', [projectId])).rows[0].n);
    const replay = await post(`/investigations/${investigationId}/decisions`, REPLAY_BODY, REPLAY_KEY);
    expectNotFound(replay);
    expect(JSON.stringify(replay.body)).not.toContain(replayedDecision);
    expectNotFound(await post(`/investigations/${investigationId}/decisions`, { decision: 'Retry', rationale: 'x', evidenceIds: [] }));
    expectNotFound(await post(`/investigations/${investigationId}/notes`, { type: 'Correlation', text: 'x', evidenceIds: [githubObs] }));
    expectNotFound(await post('/investigations', { projectId, title: 'After revoke' }));
    expect(await evidenceCount(t!.db, t!.ws, investigationId)).toBe(before);
    expect(Number((await t!.db.admin.query('SELECT count(*) AS n FROM kawalys.investigations WHERE project_id = $1', [projectId])).rows[0].n)).toBe(investigationsBefore);
  });

  it('nothing silently restores the grant: connecting again is refused, and a reconnect with a stale sign-in is too', async () => {
    await expect(t!.evidence.connectSource(t!.ws, t!.owner, { projectId, provider: 'github', externalRef: OWNER_REPO })).rejects.toBeInstanceOf(NotVisibleError);
    const stale = Reauthorization.fromSessionIssuedAt(Date.now() - REAUTH_MAX_AGE_MS - 60_000);
    await expect(t!.evidence.reconnectSource(t!.ws, t!.owner, githubSource, stale)).rejects.toBeInstanceOf(NotVisibleError);
    expect(await memorySources()).toEqual([]);
    expectNotFound(await search('portfolio route'));
  });

  it('the session itself is still live: only the revoked data went away', async () => {
    const me = await get('/auth/me');
    expect(me.status).toBe(200);
  });

  it('runs last: only an explicit reconnect with a fresh sign-in brings the GitHub data back (control for the refusals above)', async () => {
    await t!.evidence.reconnectSource(t!.ws, t!.owner, githubSource, Reauthorization.fromSessionIssuedAt(Date.now()));
    expect(await memorySources()).toEqual([githubSource]);
    expect((await search('portfolio route')).body).toMatchObject({ outcome: 'match', totalMatches: 1 });
    // The Jira grant was not reconnected, so nothing derived from it returns.
    expect((await search('synthetic summary')).body.totalMatches).toBe(0);
    expectNotFound(await get(`/evidence/${jiraObs}`));
  });
});

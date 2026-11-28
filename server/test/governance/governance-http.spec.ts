// BACK-183 over HTTP, on the real auth layer and database: every evidence route (cognition search included) writes the
// access log with the server's request id, and the two owner-only governance routes (GET /governance/access-log,
// GET /governance/read-scope) need a session and the existing `audit.read` capability; nothing else changed in the auth model.
import request from 'supertest';
import { capabilitiesFor } from '../../src/auth/capabilities';
import { observeRepository } from '../../src/connectors/github/github.observer';
import { happyScript, OWNER_REPO, REPO_ID, ScriptedTransport } from '../connectors/github/github.fixture';
import { expectSessionRequired, startOwnerApp, type OwnerApp } from '../db/owner-app';

const COOKIE = '__Host-kawalys_session';

let t: OwnerApp | undefined;
let projectId = '';
let observationId = '';
let investigationId = '';

beforeAll(async () => {
  t = await startOwnerApp();
  const { evidence, ws, owner } = t;
  projectId = await evidence.createProject(ws, owner, { key: 'backstage-os', name: 'Backstage OS' });
  const sourceId = await evidence.connectSource(ws, owner, { projectId, provider: 'github', externalRef: OWNER_REPO });
  investigationId = await evidence.createInvestigation(ws, owner, { projectId, title: 'Build failures' });
  // The real GitHub read batch, so the cognitive core search has items to find (the COG-07 fixture).
  await evidence.ingest(ws, await observeRepository(new ScriptedTransport(happyScript()), { sourceId, externalRef: OWNER_REPO, repositoryId: REPO_ID }, new Date('2026-11-25T10:00:00Z')));
  [observationId] = (await evidence.ingest(ws, [
    { sourceId, investigationId, type: 'Observation', state: 'ok', sourceRef: 'github:case#1', observedAt: new Date(), payload: { title: 'SECRET-TITLE' } },
  ])) as [string];
}, 180_000);

afterAll(async () => {
  await t?.stop();
}, 60_000);

const get = (path: string) => request(t!.app.getHttpServer()).get(path).set('Cookie', t!.cookie);
const log = () => get('/governance/access-log');

describe('governance routes are owner-only through existing capabilities', () => {
  it('need a session: 404 without one, the persona header grants nothing, a forged cookie neither', async () => {
    await expectSessionRequired(t!.app, ['/governance/access-log', '/governance/read-scope']);
    for (const path of ['/governance/access-log', '/governance/read-scope']) {
      expect((await request(t!.app.getHttpServer()).get(path).set('Cookie', `${COOKIE}=${'a'.repeat(43)}`)).status).toBe(404);
    }
  });

  it('the owner reads the scope with the configured capabilities, as the matrix holds them', async () => {
    const res = await get('/governance/read-scope');
    expect(res.status).toBe(200);
    expect(res.body.capabilities).toEqual([...capabilitiesFor('owner')]);
    expect(res.body.sources).toEqual([expect.objectContaining({ externalRef: OWNER_REPO.toLowerCase(), grant: 'active' })]);
    expect(res.body.capped).toBe(false);
  });
});

describe('every evidence route writes the log, with the server request id', () => {
  it('GET /evidence/:id', async () => {
    const res = await get(`/evidence/${observationId}`);
    expect(res.status).toBe(200);
    expect((await log()).body.entries[0]).toMatchObject({ evidenceId: observationId, via: 'get', byYou: true, requestId: res.headers['x-request-id'] });
  });

  it('GET /evidence, GET /investigations/:id and GET /decisions', async () => {
    const list = await get(`/evidence?investigationId=${investigationId}`);
    expect((await log()).body.entries[0]).toMatchObject({ evidenceId: observationId, via: 'list', requestId: list.headers['x-request-id'] });
    const inv = await get(`/investigations/${investigationId}`);
    expect((await log()).body.entries[0]).toMatchObject({ evidenceId: observationId, via: 'investigation', requestId: inv.headers['x-request-id'] });
    const decided = await request(t!.app.getHttpServer())
      .post(`/investigations/${investigationId}/decisions`)
      .set('Cookie', t!.cookie)
      .send({ decision: 'Ship', rationale: 'Green', evidenceIds: [observationId] });
    expect(decided.status).toBe(201);
    const dec = await get(`/decisions?investigationId=${investigationId}`);
    expect((await log()).body.entries[0]).toMatchObject({ evidenceId: decided.body.id, via: 'decisions', requestId: dec.headers['x-request-id'] });
  });

  it('GET /cognition/projects/:id/search logs the evidence behind each returned hit', async () => {
    const res = await get(`/cognition/projects/${projectId}/search?q=${encodeURIComponent('portfolio route')}`);
    expect(res.status).toBe(200);
    expect(res.body.hits.length).toBeGreaterThan(0);
    const entries = (await log()).body.entries.filter((e: { requestId: string }) => e.requestId === res.headers['x-request-id']);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((e: { via: string; byYou: boolean }) => e.via === 'search' && e.byYou)).toBe(true);
  });

  it('a search that matches nothing logs nothing', async () => {
    const res = await get(`/cognition/projects/${projectId}/search?q=${encodeURIComponent('payments outage')}`);
    expect(res.body.hits).toEqual([]);
    expect((await log()).body.entries.some((e: { requestId: string }) => e.requestId === res.headers['x-request-id'])).toBe(false);
  });

  it('reading the log is not itself logged, and the log carries no evidence content', async () => {
    const a = (await log()).body.entries.length;
    const b = (await log()).body.entries.length;
    expect(b).toBe(a);
    expect(JSON.stringify((await log()).body)).not.toContain('SECRET-TITLE');
  });

  it('a 404 read logs nothing', async () => {
    const before = (await log()).body.entries.length;
    expect((await get('/evidence/00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await log()).body.entries.length).toBe(before);
  });
});

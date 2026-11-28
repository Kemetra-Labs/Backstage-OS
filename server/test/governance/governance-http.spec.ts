// BACK-183 over HTTP, on the real auth layer and database: the evidence routes write the access log with the server's
// request id, and the two owner-only governance routes (GET /governance/access-log, GET /governance/read-scope) need a
// session and the existing `audit.read` capability; nothing else changed in the auth model.
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { capabilitiesFor } from '../../src/auth/capabilities';
import { WorkspaceResolver } from '../../src/auth/workspace-resolver';
import { createApp } from '../../src/create-app';
import { EvidenceRepository } from '../../src/evidence/evidence.repository';
import { startKawalysDb, stopKawalysDb, type KawalysDb } from '../db/kawalys-db';
import { FakeIdentityVerifier, OWNER, TOKENS } from '../auth/_helpers';
import { approveAll } from '../evidence/approve-all-policy';

const ENV = { KAWALYS_DESCOPE_PROJECT_ID: 'PkawalysTest0001', KAWALYS_OWNER_SUBJECT: OWNER.subject };
const COOKIE = '__Host-kawalys_session';

let db: KawalysDb | undefined;
let app: INestApplication;
let appPool: pg.Pool;
let authPool: pg.Pool;
let cookie = '';
let me: { userId: string; workspaceId: string };
let observationId = '';
let investigationId = '';
const savedEnv: Record<string, string | undefined> = {};

beforeAll(async () => {
  for (const [k, v] of Object.entries(ENV)) {
    savedEnv[k] = process.env[k];
    process.env[k] = v;
  }
  db = await startKawalysDb();
  appPool = new pg.Pool({ connectionString: db.appUrl, max: 4 });
  authPool = new pg.Pool({ connectionString: db.authUrl, max: 4 });
  app = await createApp([], { verifier: new FakeIdentityVerifier() }, { database: { appPool, authPool } });
  const res = await request(app.getHttpServer()).post('/auth/session').set('Authorization', `Bearer ${TOKENS.owner}`);
  expect(res.status).toBe(200);
  cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? [])[0]!.split(';')[0]!;
  me = (await new WorkspaceResolver(db.app, db.auth).forUser(res.body.user.id as string))!;
  const repo = new EvidenceRepository(appPool, approveAll());
  const projectId = await repo.createProject(me.workspaceId, me.userId, { key: 'backstage-os', name: 'Backstage OS' });
  const sourceId = await repo.connectSource(me.workspaceId, me.userId, { projectId, provider: 'github', externalRef: 'Kemetra-Labs/Backstage-OS' });
  investigationId = await repo.createInvestigation(me.workspaceId, me.userId, { projectId, title: 'Build failures' });
  [observationId] = (await repo.ingest(me.workspaceId, [
    { sourceId, investigationId, type: 'Observation', state: 'ok', sourceRef: 'github:Kemetra-Labs/Backstage-OS#pull/3', observedAt: new Date(), payload: { title: 'SECRET-TITLE' } },
  ])) as [string];
}, 180_000);

afterAll(async () => {
  await app?.close();
  await Promise.all([appPool?.end(), authPool?.end()]);
  await stopKawalysDb(db);
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}, 60_000);

const server = () => app.getHttpServer();
const log = () => request(server()).get('/governance/access-log').set('Cookie', cookie);

describe('governance routes are owner-only through existing capabilities', () => {
  it('need a session: 404 without one, the persona header grants nothing', async () => {
    for (const path of ['/governance/access-log', '/governance/read-scope']) {
      expect((await request(server()).get(path)).status).toBe(404);
      expect((await request(server()).get(path).set('x-kawalys-demo-persona', 'owner')).status).toBe(404);
      expect((await request(server()).get(path).set('Cookie', `${COOKIE}=${'a'.repeat(43)}`)).status).toBe(404);
    }
  });

  it('the owner reads the scope with the configured capabilities, as the matrix holds them', async () => {
    const res = await request(server()).get('/governance/read-scope').set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(res.body.capabilities).toEqual([...capabilitiesFor('owner')]);
    expect(res.body.sources).toEqual([expect.objectContaining({ externalRef: 'kemetra-labs/backstage-os', grant: 'active', state: 'ok' })]);
    expect(res.body.capped).toBe(false);
  });
});

describe('every evidence route writes the log, with the server request id', () => {
  it('GET /evidence/:id', async () => {
    const res = await request(server()).get(`/evidence/${observationId}`).set('Cookie', cookie);
    expect(res.status).toBe(200);
    const entry = (await log()).body.entries[0];
    expect(entry).toMatchObject({ evidenceId: observationId, via: 'get', byYou: true, requestId: res.headers['x-request-id'] });
  });

  it('GET /evidence, GET /investigations/:id and GET /decisions', async () => {
    const list = await request(server()).get('/evidence').query({ investigationId }).set('Cookie', cookie);
    expect((await log()).body.entries[0]).toMatchObject({ evidenceId: observationId, via: 'list', requestId: list.headers['x-request-id'] });
    const inv = await request(server()).get(`/investigations/${investigationId}`).set('Cookie', cookie);
    expect((await log()).body.entries[0]).toMatchObject({ evidenceId: observationId, via: 'investigation', requestId: inv.headers['x-request-id'] });
    const decided = await request(server())
      .post(`/investigations/${investigationId}/decisions`)
      .set('Cookie', cookie)
      .send({ decision: 'Ship', rationale: 'Green', evidenceIds: [observationId] });
    expect(decided.status).toBe(201);
    const dec = await request(server()).get('/decisions').query({ investigationId }).set('Cookie', cookie);
    expect((await log()).body.entries[0]).toMatchObject({ evidenceId: decided.body.id, via: 'decisions', requestId: dec.headers['x-request-id'] });
  });

  it('reading the log is not itself logged, and the log carries no evidence content', async () => {
    const a = (await log()).body.entries.length;
    const b = (await log()).body.entries.length;
    expect(b).toBe(a);
    expect(JSON.stringify((await log()).body)).not.toContain('SECRET-TITLE');
  });

  it('a 404 read logs nothing', async () => {
    const before = (await log()).body.entries.length;
    expect((await request(server()).get('/evidence/00000000-0000-4000-8000-000000000000').set('Cookie', cookie)).status).toBe(404);
    expect((await log()).body.entries.length).toBe(before);
  });
});

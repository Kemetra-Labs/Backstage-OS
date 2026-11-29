// BACK-183 residual (security M2) over HTTP on the real store: the logged evidence reads share one budget of 120 requests
// per minute per user and workspace. The refused request answers the uniform 429, carries no evidence and writes no
// evidence.read row. Disposable Docker Postgres only. Per-user and per-workspace isolation is in
// test/audit/evidence-read-limit.spec.ts (there is only one signed-in owner here).
import request from 'supertest';
import { EVIDENCE_READS_PER_MINUTE } from '../../src/audit/evidence-read-limit';
import { runWithWorkspaceContext } from '../../src/db/workspace-context';
import { startOwnerApp, type OwnerApp } from '../db/owner-app';

let t: OwnerApp | undefined;
let now = 1_000_000;
let investigationId = '';
let observationId = '';

const server = () => t!.app.getHttpServer();
const get = (path: string) => request(server()).get(path).set('Cookie', t!.cookie);
const readRows = async (): Promise<number> =>
  runWithWorkspaceContext(t!.db.app, t!.ws, async (c) =>
    Number((await c.query<{ n: string }>(`SELECT count(*) AS n FROM audit_events WHERE action = 'evidence.read'`)).rows[0]!.n),
  );

beforeAll(async () => {
  t = await startOwnerApp({ writeClock: () => now });
  const { evidence, ws, owner } = t;
  const projectId = await evidence.createProject(ws, owner, { key: 'rl', name: 'Read limit' });
  const sourceId = await evidence.connectSource(ws, owner, { projectId, provider: 'github', externalRef: 'kemetra-labs/rl' });
  investigationId = await evidence.createInvestigation(ws, owner, { projectId, title: 'Limits' });
  [observationId] = (await evidence.ingest(ws, [
    { sourceId, investigationId, type: 'Observation', state: 'ok', sourceRef: 'github:kemetra-labs/rl#pull/1', observedAt: new Date(), payload: {} },
  ])) as [string];
}, 180_000);

afterAll(async () => {
  await t?.stop();
}, 60_000);

describe('shared evidence read budget', () => {
  it(`refuses the ${EVIDENCE_READS_PER_MINUTE + 1}st logged read with the uniform 429, no evidence and no log row, and resets with the window`, async () => {
    now += 120_000;
    const before = await readRows();
    for (let i = 0; i < EVIDENCE_READS_PER_MINUTE; i++) expect((await get(`/evidence/${observationId}`)).status).toBe(200);
    expect(await readRows()).toBe(before + EVIDENCE_READS_PER_MINUTE);
    const refused = await get(`/evidence/${observationId}`);
    expect(refused.status).toBe(429);
    expect(refused.body.error.code).toBe('rate_limited');
    expect(refused.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(refused.body)).not.toContain(observationId);
    // One budget: every other logged route is refused too, and still writes nothing.
    for (const path of [`/evidence?investigationId=${investigationId}`, `/decisions?investigationId=${investigationId}`, `/investigations/${investigationId}`]) {
      expect((await get(path)).status).toBe(429);
    }
    expect(await readRows()).toBe(before + EVIDENCE_READS_PER_MINUTE);
    // An unlogged read (the investigation list holds no evidence) is not part of the budget.
    expect((await get('/investigations')).status).toBe(200);
    now += 60_001;
    expect((await get(`/evidence/${observationId}`)).status).toBe(200);
    expect(await readRows()).toBe(before + EVIDENCE_READS_PER_MINUTE + 1);
  });
});

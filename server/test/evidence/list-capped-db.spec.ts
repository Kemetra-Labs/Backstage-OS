// BACK-223 (AR-13): GET /evidence, GET /investigations and GET /investigations/:id say when the cap cut the answer. `capped` is true
// exactly when more VISIBLE rows exist than the limit: a hidden row (revoked grant, no grant, other workspace) never moves it, and
// only the rows actually returned are written to the access log. Disposable Docker Postgres only.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { LIST_LIMIT, type ObservationInput } from '../../src/evidence/evidence.repository';
import { INVESTIGATION_LIMIT } from '../../src/investigations/investigation.repository';
import { startOwnerApp, type OwnerApp } from '../db/owner-app';

let t: OwnerApp | undefined;
let projectId = '';
let sourceId = '';
let investigationId = '';
let cookie = '';

const obs = (src: string, n: number, inv?: string): ObservationInput => ({
  sourceId: src,
  investigationId: inv,
  type: 'Observation',
  state: 'ok',
  sourceRef: `github:kemetra-labs/cap#actions/runs/${n}`,
  observedAt: new Date(Date.UTC(2026, 10, 25, 0, 0, 0) + n * 1000),
  payload: { kind: 'workflow_run' },
});
const server = () => t!.app.getHttpServer();
const get = (path: string) => request(server()).get(path).set('Cookie', cookie);
const addRows = async (src: string, from: number, count: number, inv?: string) => {
  await t!.evidence.ingest(t!.ws, Array.from({ length: count }, (_, i) => obs(src, from + i, inv)));
};
const readsLogged = async (): Promise<number> =>
  Number((await t!.db.admin.query("SELECT count(*) FROM kawalys.audit_events WHERE action = 'evidence.read' AND workspace_id = $1", [t!.ws])).rows[0].count);

beforeAll(async () => {
  t = await startOwnerApp();
  cookie = t.cookie;
  projectId = await t.evidence.createProject(t.ws, t.owner, { key: 'cap', name: 'Cap' });
  sourceId = await t.evidence.connectSource(t.ws, t.owner, { projectId, provider: 'github', externalRef: 'kemetra-labs/cap' });
  investigationId = await t.evidence.createInvestigation(t.ws, t.owner, { projectId, title: 'Cap case' });
}, 180_000);

afterAll(async () => {
  await t?.stop();
}, 60_000);

describe('GET /evidence and GET /investigations/:id: below, at and above the limit', () => {
  it('one below, at, and one above the limit: capped only above, and the extra row is neither returned nor logged', async () => {
    await addRows(sourceId, 0, LIST_LIMIT - 1, investigationId);
    for (const path of [`/evidence?sourceId=${sourceId}`, `/investigations/${investigationId}`]) {
      const below = await get(path);
      expect({ path, n: evidenceOf(below).length, capped: below.body.capped }).toEqual({ path, n: LIST_LIMIT - 1, capped: false });
    }
    await addRows(sourceId, LIST_LIMIT - 1, 1, investigationId);
    for (const path of [`/evidence?sourceId=${sourceId}`, `/investigations/${investigationId}`]) {
      const at = await get(path);
      expect({ path, n: evidenceOf(at).length, capped: at.body.capped }).toEqual({ path, n: LIST_LIMIT, capped: false });
    }
    await addRows(sourceId, LIST_LIMIT, 1, investigationId);
    const before = await readsLogged();
    const list = await get(`/evidence?sourceId=${sourceId}`);
    expect({ n: evidenceOf(list).length, capped: list.body.capped }).toEqual({ n: LIST_LIMIT, capped: true });
    expect(await readsLogged()).toBe(before + LIST_LIMIT);
    const room = await get(`/investigations/${investigationId}`);
    expect({ n: evidenceOf(room).length, capped: room.body.capped }).toEqual({ n: LIST_LIMIT, capped: true });
  }, 180_000);

  it('a malformed or repeated filter is an empty list that is not capped', async () => {
    for (const q of ['sourceId=nope', `sourceId=${sourceId}&sourceId=${sourceId}`, 'type=Rumour']) {
      const res = await get(`/evidence?${q}`);
      expect({ q, status: res.status, body: res.body as unknown }).toEqual({ q, status: 200, body: { items: [], capped: false } });
    }
  });

  it('hidden rows never move capped: a revoked source and a reader with no grant', async () => {
    // Trim to exactly the limit for this reader: a revoked-grant source adds newer rows that must not count.
    const hiddenSource = await t!.evidence.connectSource(t!.ws, t!.owner, { projectId, provider: 'github', externalRef: 'kemetra-labs/cap-hidden' });
    await addRows(hiddenSource, 10_000, 5);
    await t!.db.admin.query('UPDATE kawalys.source_grants SET revoked_at = now() WHERE source_id = $1 AND user_id = $2', [hiddenSource, t!.owner]);
    const hiddenOnly = await get(`/evidence?sourceId=${hiddenSource}`);
    expect(hiddenOnly.body).toEqual({ items: [], capped: false });
    // A reader without any grant on the project: nothing, and not capped, although 501+ rows exist.
    const stranger = randomUUID();
    await t!.db.admin.query('INSERT INTO kawalys.users (id) VALUES ($1)', [stranger]);
    const page = await t!.evidence.listPage(t!.ws, stranger, { projectId });
    expect(page).toEqual({ items: [], capped: false });
    // Another workspace sees nothing of it either.
    expect(await t!.evidence.listPage(randomUUID(), t!.owner, { projectId })).toEqual({ items: [], capped: false });
  }, 120_000);
});

describe('GET /investigations', () => {
  it('capped only when more visible investigations exist than the limit', async () => {
    for (let i = 0; i < INVESTIGATION_LIMIT - 1; i++) await t!.evidence.createInvestigation(t!.ws, t!.owner, { projectId, title: `Inv ${i}` });
    // The case from above plus these is exactly INVESTIGATION_LIMIT.
    const at = await get('/investigations');
    expect({ n: at.body.items.length, capped: at.body.capped }).toEqual({ n: INVESTIGATION_LIMIT, capped: false });
    await t!.evidence.createInvestigation(t!.ws, t!.owner, { projectId, title: 'One more' });
    const over = await get('/investigations');
    expect({ n: over.body.items.length, capped: over.body.capped }).toEqual({ n: INVESTIGATION_LIMIT, capped: true });
    for (const q of ['projectId=nope', `projectId=${projectId}&projectId=${projectId}`]) {
      expect((await get(`/investigations?${q}`)).body).toEqual({ items: [], capped: false });
    }
    const stranger = randomUUID();
    await t!.db.admin.query('INSERT INTO kawalys.users (id) VALUES ($1)', [stranger]);
    expect(await new (await import('../../src/investigations/investigation.repository')).InvestigationRepository(t!.db.app).listPage(t!.ws, stranger, {})).toEqual({ items: [], capped: false });
  }, 120_000);
});

function evidenceOf(res: request.Response): unknown[] {
  const b = res.body as { items?: unknown[]; evidence?: unknown[] };
  return b.items ?? b.evidence ?? [];
}

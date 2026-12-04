// BACK-230 item 2a: GET /portfolio/city over the real Nest app, the real scoped portfolio rows and the curated records.
// Real PostgreSQL, disposable. The identity view, its scoping and the cap are tested in product-map-file-db.spec.ts and
// portfolio-cap-db.spec.ts; this proves what the route says to a reader in each state, and that it says nothing more.
// The cases run in order and only ever narrow what the owner may read (a grant is revoked, never restored).
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { PROJECT_LIMIT } from '../../src/portfolio/portfolio.repository';
import { loadCuratedProductMap, NO_CURATED_MAP, type CuratedProductMap } from '../../src/portfolio/product-map-file';
import { expectSessionRequired, startOwnerApp, type OwnerApp } from '../db/owner-app';

let t: OwnerApp | undefined;
// The app is created before the workspace, projects and sources exist, so it reads the records through this holder.
let records: CuratedProductMap = NO_CURATED_MAP;
const product = randomUUID();
const otherProduct = randomUUID();
const provenance = { by: 'owner', at: '2026-12-04', basis: 'db test' };
const record = { status: 'verified', provenance, supersedes: null, retract: false };
const ids = { alpha: '', beta: '', alphaRepo: '', betaRepo: '', jira: '' };

const file = (ws: string, mappings: unknown[] = []) => ({
  version: 1,
  workspaces: [
    {
      id: ws,
      company: null,
      products: [
        { id: product, key: 'kawalys', name: 'Kawalys' },
        { id: otherProduct, key: 'retail-tower', name: 'Retail Tower' },
      ],
      memberships: [
        { id: randomUUID(), productId: product, projectId: ids.alpha, ...record },
        { id: randomUUID(), productId: otherProduct, projectId: ids.beta, ...record },
      ],
      mappings,
    },
  ],
});

const get = () => request(t!.app.getHttpServer()).get('/portfolio/city').set('Cookie', t!.cookie);
const revoke = (sourceId: string) =>
  t!.db.admin.query('UPDATE kawalys.source_grants SET revoked_at = now() WHERE source_id = $1 AND user_id = $2', [sourceId, t!.owner]);

beforeAll(async () => {
  t = await startOwnerApp({ curatedMap: { forWorkspace: (ws) => records.forWorkspace(ws) } });
  const { ws, owner, evidence } = t;
  ids.alpha = await evidence.createProject(ws, owner, { key: 'alpha', name: 'Alpha' });
  ids.beta = await evidence.createProject(ws, owner, { key: 'beta', name: 'Beta' });
  ids.alphaRepo = await evidence.connectSource(ws, owner, { projectId: ids.alpha, provider: 'github', externalRef: 'kemetra-labs/alpha' });
  ids.betaRepo = await evidence.connectSource(ws, owner, { projectId: ids.beta, provider: 'github', externalRef: 'kemetra-labs/beta' });
  ids.jira = await evidence.connectSource(ws, owner, { projectId: ids.alpha, provider: 'jira', externalRef: 'kemetra-synthetic.atlassian.net' });
  records = loadCuratedProductMap(file(ws));
}, 240_000);

afterAll(async () => {
  await t?.stop();
}, 60_000);

describe('GET /portfolio/city', () => {
  it('the owner gets the whole city: two buildings, no bridge, every district unknown, nothing else', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['bridges', 'buildings', 'company', 'limit', 'state', 'unknown']);
    expect(res.body).toMatchObject({ state: 'ok', limit: PROJECT_LIMIT, company: null, bridges: [] });
    expect(res.body.buildings.map((b: { key: string; district: string; floors: { key: string }[] }) => [b.key, b.district, b.floors.map((f) => f.key)])).toEqual([
      ['kawalys', 'unknown', ['alpha']],
      ['retail-tower', 'unknown', ['beta']],
    ]);
    expect(res.body.unknown).toEqual({ projects: [], sources: [], locations: [] });
    // The Jira source is not a GitHub repository, so it is not on the reader's rows and never appears.
    expect(JSON.stringify(res.body)).not.toContain(ids.jira);
    expect(JSON.stringify(res.body)).not.toMatch(/health|score|activity|severity/i);
  });

  it('without a session, or with only the persona header, it is the uniform 404', async () => {
    await expectSessionRequired(t!.app, ['/portfolio/city']);
  });

  it('records that clash with the live rows make the city unavailable: no reason, no content; fixing them brings it back', async () => {
    // A curated mapping that repeats alpha's home mapping does not hold together with the live rows.
    records = loadCuratedProductMap(file(t!.ws, [{ id: randomUUID(), projectId: ids.alpha, sourceId: ids.alphaRepo, path: '', ...record }]));
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ state: 'unavailable' });
    records = loadCuratedProductMap(file(t!.ws));
    expect((await get()).body.state).toBe('ok');
  });

  it('a grant revoked on one repository leaves the other building alone, and no id, key or name of the hidden one', async () => {
    await revoke(ids.betaRepo);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body.state).toBe('ok');
    expect(res.body.buildings.map((b: { key: string }) => b.key)).toEqual(['kawalys']);
    const text = JSON.stringify(res.body);
    for (const hidden of [ids.beta, ids.betaRepo, 'retail-tower', 'Retail Tower', 'Beta', 'kemetra-labs/beta', otherProduct]) expect(text).not.toContain(hidden);
  });

  it('with every repository revoked the city is empty and honest: no building, and no Unknown row about what is hidden', async () => {
    await revoke(ids.alphaRepo);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ state: 'ok', limit: PROJECT_LIMIT, company: null, buildings: [], bridges: [], unknown: { projects: [], sources: [], locations: [] } });
  });

  it('past the project limit it says capped and sends no city: never a partial one', async () => {
    const { ws, owner, evidence } = t!;
    // One more visible project than the limit; the owner holds a grant on every source they connect.
    for (let i = 0; i <= PROJECT_LIMIT; i++) {
      const p = await evidence.createProject(ws, owner, { key: `cap-${String(i).padStart(3, '0')}`, name: `Cap ${i}` });
      await evidence.connectSource(ws, owner, { projectId: p, provider: 'github', externalRef: `kemetra-labs/cap-${i}` });
    }
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ state: 'capped', limit: PROJECT_LIMIT });
  }, 240_000);
});

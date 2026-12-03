// LI-A05 (BACK-138 Q2/Q3): the curated identity records joined to the real portfolio read. A curated record never widens what a
// reader sees: the view holds only projects with a granted GitHub source, and products only through them. Disposable Docker
// Postgres only; no evidence is read, so nothing is ingested.
import { randomUUID } from 'node:crypto';
import { EvidenceRepository } from '../../src/evidence/evidence.repository';
import { PortfolioRepository } from '../../src/portfolio/portfolio.repository';
import { loadCuratedProductMap } from '../../src/portfolio/product-map-file';
import { startKawalysDb, stopKawalysDb, type KawalysDb } from '../db/kawalys-db';
import { makeWorkspace } from '../db/store-harness';
import { approveAll } from '../evidence/approve-all-policy';

let db: KawalysDb | undefined;
let evidence: EvidenceRepository;
const owner = randomUUID();
const reader = randomUUID();
const ws = randomUUID();
const product = randomUUID();
let alpha = '';
let beta = '';
let alphaRepo = '';
let alphaJira = '';
let betaRepo = '';

const provenance = { by: 'owner', at: '2026-12-03', basis: 'db test' };
const record = { status: 'verified', provenance, supersedes: null, retract: false };

/** Alpha and beta are both in the product; alpha also maps a subtree of beta's repository, and its own Jira source. */
const curatedFile = () => ({
  version: 1,
  workspaces: [
    {
      id: ws,
      company: { id: randomUUID(), name: 'Kemetra' },
      products: [{ id: product, key: 'kawalys', name: 'Kawalys' }],
      memberships: [
        { id: randomUUID(), productId: product, projectId: alpha, ...record },
        { id: randomUUID(), productId: product, projectId: beta, ...record },
      ],
      mappings: [
        { id: randomUUID(), projectId: alpha, sourceId: betaRepo, path: 'packages/alpha', ...record },
        { id: randomUUID(), projectId: alpha, sourceId: alphaJira, path: '', ...record },
      ],
    },
  ],
});

let portfolio: PortfolioRepository;

beforeAll(async () => {
  db = await startKawalysDb();
  await db.admin.query('INSERT INTO kawalys.users (id) VALUES ($1), ($2)', [owner, reader]);
  await makeWorkspace(db, ws, owner);
  evidence = new EvidenceRepository(db.app, approveAll());
  alpha = await evidence.createProject(ws, owner, { key: 'alpha', name: 'Alpha' });
  beta = await evidence.createProject(ws, owner, { key: 'beta', name: 'Beta' });
  alphaRepo = await evidence.connectSource(ws, owner, { projectId: alpha, provider: 'github', externalRef: 'kemetra-labs/alpha' });
  alphaJira = await evidence.connectSource(ws, owner, { projectId: alpha, provider: 'jira', externalRef: 'kemetra-synthetic.atlassian.net' });
  betaRepo = await evidence.connectSource(ws, owner, { projectId: beta, provider: 'github', externalRef: 'kemetra-labs/mono' });
  // The second reader holds a grant on alpha's repository only.
  await db.admin.query('INSERT INTO kawalys.source_grants (workspace_id, source_id, user_id) VALUES ($1, $2, $3)', [ws, alphaRepo, reader]);
  portfolio = new PortfolioRepository(db.app, loadCuratedProductMap(curatedFile()));
}, 180_000);

afterAll(async () => {
  await stopKawalysDb(db);
}, 60_000);

describe('the identity view over the real portfolio read', () => {
  it('the owner sees the product with both projects; GitHub sources only, so the Jira mapping drops out', async () => {
    const { view, capped } = await portfolio.identity(ws, owner);
    expect(capped).toBe(false);
    expect(view.state).toBe('ok');
    if (view.state !== 'ok') return;
    expect(view.company?.name).toBe('Kemetra');
    expect(view.products).toEqual([{ id: product, key: 'kawalys', name: 'Kawalys', projectIds: [alpha, beta] }]);
    expect(view.sources.map((s) => s.externalRef)).toEqual(['kemetra-labs/alpha', 'kemetra-labs/mono']);
    expect(JSON.stringify(view)).not.toContain(alphaJira);
    const a = view.projects.find((p) => p.id === alpha)!;
    expect(a).toMatchObject({ productId: product, topology: 'multi-repo', otherSources: [] });
    expect(view.sources.find((s) => s.id === betaRepo)!.layout).toBe('shared');
  });

  it('a reader granted only alpha\'s repository sees alpha alone: no beta, no mapping into beta\'s repository', async () => {
    const { view } = await portfolio.identity(ws, reader);
    expect(view.state).toBe('ok');
    if (view.state !== 'ok') return;
    expect(view.projects.map((p) => [p.id, p.topology])).toEqual([[alpha, 'single-repo']]);
    expect(view.products).toEqual([{ id: product, key: 'kawalys', name: 'Kawalys', projectIds: [alpha] }]);
    const text = JSON.stringify(view);
    for (const hidden of [beta, betaRepo, alphaJira, 'kemetra-labs/mono', 'packages/alpha']) expect(text).not.toContain(hidden);
  });

  it('a user with no grant gets an empty view: no product, no company', async () => {
    const stranger = randomUUID();
    await db!.admin.query('INSERT INTO kawalys.users (id) VALUES ($1)', [stranger]);
    expect(await portfolio.identity(ws, stranger)).toEqual({ capped: false, view: { state: 'ok', company: null, products: [], projects: [], sources: [] } });
  });

  it('a revoked grant removes the project and its product from that reader\'s view', async () => {
    await db!.admin.query('UPDATE kawalys.source_grants SET revoked_at = now() WHERE source_id = $1 AND user_id = $2', [alphaRepo, reader]);
    expect(await portfolio.identity(ws, reader)).toEqual({ capped: false, view: { state: 'ok', company: null, products: [], projects: [], sources: [] } });
  });

  it('without curated records the repository keeps its old meaning: home mappings only, no products', async () => {
    const { view } = await new PortfolioRepository(db!.app).identity(ws, owner);
    expect(view.state === 'ok' && view.products).toEqual([]);
    expect(view.state === 'ok' && view.projects.map((p) => [p.key, p.productId, p.topology])).toEqual([
      ['alpha', null, 'single-repo'],
      ['beta', null, 'single-repo'],
    ]);
  });

  it('curated records that clash with the live rows make the view unavailable, and the portfolio list is unaffected', async () => {
    const clash = loadCuratedProductMap({
      version: 1,
      workspaces: [{ id: ws, company: null, products: [], memberships: [], mappings: [{ id: randomUUID(), projectId: beta, sourceId: betaRepo, path: '', ...record }] }],
    });
    const repo = new PortfolioRepository(db!.app, clash);
    expect((await repo.identity(ws, owner)).view).toEqual({ state: 'error', reason: 'unavailable' });
    expect((await repo.listPortfolio(ws, owner)).projects.map((p) => p.key)).toEqual(['alpha', 'beta']);
  });
});

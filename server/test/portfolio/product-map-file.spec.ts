// LI-A05 (BACK-138 Q2/Q3): the curated identity file loader. No database: the strict parse, the startup validation that fails
// closed, and the join of curated records onto portfolio rows (identityView). The database path is product-map-file-db.spec.ts.
import { randomUUID } from 'node:crypto';
import { ConfigError } from '../../src/config/database-config';
import { CURATED_PRODUCT_MAP } from '../../src/portfolio/curated-product-map';
import { identityView, loadCuratedProductMap, NO_CURATED_MAP, type PortfolioSourceRow } from '../../src/portfolio/product-map-file';

const WS = randomUUID();
const PRODUCT = randomUUID();
const OTHER_PRODUCT = randomUUID();
const PROJECT = randomUUID();
const SOURCE = randomUUID();

const provenance = { by: 'owner', at: '2026-12-03', basis: 'owner review' };
const membership = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  productId: PRODUCT,
  projectId: PROJECT,
  status: 'verified',
  provenance,
  supersedes: null,
  retract: false,
  ...over,
});
const mapping = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  projectId: PROJECT,
  sourceId: SOURCE,
  path: 'apps/web',
  status: 'verified',
  provenance,
  supersedes: null,
  retract: false,
  ...over,
});
const workspace = (over: Record<string, unknown> = {}) => ({
  id: WS,
  company: null,
  products: [{ id: PRODUCT, key: 'kawalys', name: 'Kawalys' }],
  memberships: [membership()],
  mappings: [],
  ...over,
});
const file = (...workspaces: unknown[]) => ({ version: 1, workspaces });

/** The loader must refuse with a ConfigError whose message names the rule (and record id), never more. */
const refuses = (raw: unknown, message: RegExp) => {
  expect(() => loadCuratedProductMap(raw)).toThrow(ConfigError);
  expect(() => loadCuratedProductMap(raw)).toThrow(new RegExp(`^curated product map: .*${message.source}`));
};

describe('the committed file', () => {
  // The pilot workspace, projects and products of the owner-approved first content (2026-12-04). Any other workspace gets nothing.
  const PILOT = '5c41621a-e0f7-49a4-9ccc-49a7b5a94410';

  it('loads at startup with the pilot identity: two products, one verified owner membership each, no other mapping', () => {
    const records = loadCuratedProductMap().forWorkspace(PILOT);
    expect(records.company).toBeNull();
    expect(records.mappings).toEqual([]);
    expect(records.products.map((p) => `${p.key}:${p.name}`)).toEqual(['kawalys:Kawalys', 'retail-tower:Retail Tower']);
    expect(records.memberships.map((m) => [m.projectId, m.productId, m.status, m.retract, m.supersedes, m.provenance.origin, m.provenance.by])).toEqual([
      ['5d1eebcb-bf36-4d30-b9ec-018466f73055', '2103e241-de30-4d89-9bcc-f430f43102eb', 'verified', false, null, 'curated', 'owner'],
      ['92221cb9-b9d7-48a5-a134-da9b9af386a9', 'fb36a0e1-bf59-40ad-af54-3862dc44307c', 'verified', false, null, 'curated', 'owner'],
    ]);
  });

  it('applies to no other workspace', () => {
    expect(loadCuratedProductMap().forWorkspace(WS)).toEqual({ company: null, products: [], memberships: [], mappings: [] });
  });

  it('places each pilot project in its own product with no bridge between them, and every district stays unknown (no group record)', () => {
    const rows = [
      row('5d1eebcb-bf36-4d30-b9ec-018466f73055', 'aa6cf372-4ff4-4dc7-b532-2a8ce86b58a9', 'backstage-os', 'kemetra-labs/backstage-os'),
      row('92221cb9-b9d7-48a5-a134-da9b9af386a9', '7eaefa77-f9a6-4432-b07b-a090489126f6', 'retail-tower', 'kemetra-labs/retail-tower-erp'),
    ];
    const view = identityView(PILOT, rows, loadCuratedProductMap());
    expect(view.state).toBe('ok');
    if (view.state !== 'ok') return;
    expect(view.company).toBeNull();
    expect(view.products.map((p) => [p.key, p.projectIds])).toEqual([
      ['kawalys', ['5d1eebcb-bf36-4d30-b9ec-018466f73055']],
      ['retail-tower', ['92221cb9-b9d7-48a5-a134-da9b9af386a9']],
    ]);
    expect(view.sources.map((s) => s.layout)).toEqual(['single-project', 'single-project']);
    // A reader who holds only one grant sees only that product: the other product and its id are not in the view at all.
    const one = identityView(PILOT, [rows[1]!], loadCuratedProductMap());
    expect(one.state === 'ok' && one.products.map((p) => p.key)).toEqual(['retail-tower']);
    expect(JSON.stringify(one)).not.toMatch(/kawalys|2103e241|5d1eebcb/);
  });
});

describe('a valid file', () => {
  it('gives each workspace its own records, stamped curated and with the workspace id', () => {
    const other = randomUUID();
    const map = loadCuratedProductMap(file(workspace({ company: { id: randomUUID(), name: 'Kemetra' }, mappings: [mapping()] })));
    const records = map.forWorkspace(WS);
    expect(records.company?.name).toBe('Kemetra');
    expect(records.products).toEqual([{ id: PRODUCT, workspaceId: WS, key: 'kawalys', name: 'Kawalys' }]);
    expect(records.memberships[0]).toMatchObject({ workspaceId: WS, productId: PRODUCT, projectId: PROJECT, provenance: { origin: 'curated', by: 'owner' } });
    expect(records.mappings[0]).toMatchObject({ workspaceId: WS, sourceId: SOURCE, path: 'apps/web', provenance: { origin: 'curated' } });
    expect(map.forWorkspace(other)).toEqual({ company: null, products: [], memberships: [], mappings: [] });
  });

  it('accepts a full ISO instant', () => {
    expect(() => loadCuratedProductMap(file(workspace({ memberships: [membership({ provenance: { ...provenance, at: '2026-12-03T21:58:00.000Z' } })] })))).not.toThrow();
  });

  it('accepts a correction and a retraction chain', () => {
    const first = mapping({ path: '' });
    const fix = mapping({ path: 'apps', supersedes: first.id });
    const withdraw = mapping({ path: 'apps', supersedes: fix.id, retract: true });
    expect(() => loadCuratedProductMap(file(workspace({ mappings: [first, fix, withdraw] })))).not.toThrow();
  });
});

describe('the strict parse refuses (startup stops)', () => {
  it.each([
    ['a non-object file', null, /the file must be an object/],
    ['an array file', [], /the file must be an object/],
    ['another version', { version: 2, workspaces: [] }, /version must be 1/],
    ['an extra top-level key', { version: 1, workspaces: [], extra: 1 }, /exactly the keys/],
    ['workspaces that is not an array', { version: 1, workspaces: {} }, /workspaces must be an array/],
    ['a misspelt workspace key', file({ ...workspace(), mapping: [] }), /exactly the keys/],
    ['a workspace id that is not a UUID', file(workspace({ id: 'kemetra' })), /workspaces\[0\]\.id must be a lower-case UUID/],
    ['a company without a name', file(workspace({ company: { id: randomUUID(), name: ' ' } })), /company\.name/],
    ['a product with an extra key', file(workspace({ products: [{ id: PRODUCT, key: 'k', name: 'K', health: 'ok' }] })), /products\[0\] must have exactly/],
    ['a product key that is not a string', file(workspace({ products: [{ id: PRODUCT, key: 7, name: 'K' }] })), /key must be a string/],
    ['a schema: record id', file(workspace({ memberships: [membership({ id: `schema:${randomUUID()}` })] })), /memberships\[0\]\.id must be a lower-case UUID/],
    ['an unknown status', file(workspace({ memberships: [membership({ status: 'probable' })] })), /status must be one of/],
    ['a retract that is not a boolean', file(workspace({ memberships: [membership({ retract: 'no' })] })), /retract must be true or false/],
    ['provenance without basis', file(workspace({ memberships: [membership({ provenance: { by: 'owner', at: '2026-12-03' } })] })), /provenance must have exactly/],
    ['provenance with an origin', file(workspace({ memberships: [membership({ provenance: { ...provenance, origin: 'schema' } })] })), /provenance must have exactly/],
    ['a provenance date that is not ISO', file(workspace({ memberships: [membership({ provenance: { ...provenance, at: '03/12/2026' } })] })), /provenance\.at must be an ISO date/],
    ['an impossible date', file(workspace({ memberships: [membership({ provenance: { ...provenance, at: '2026-13-45' } })] })), /provenance\.at/],
    ['a day that does not exist', file(workspace({ memberships: [membership({ provenance: { ...provenance, at: '2026-02-30' } })] })), /provenance\.at must be an ISO date/],
    ['an hour that does not exist', file(workspace({ memberships: [membership({ provenance: { ...provenance, at: '2026-12-03T24:00Z' } })] })), /provenance\.at/],
    ['an upper-case id (it would never match a database id)', file(workspace({ id: WS.toUpperCase() })), /must be a lower-case UUID/],
    ['an upper-case reference', file(workspace({ memberships: [membership({ projectId: PROJECT.toUpperCase() })] })), /projectId must be a lower-case UUID/],
    ['an empty curator', file(workspace({ memberships: [membership({ provenance: { ...provenance, by: '' } })] })), /provenance\.by/],
    ['a supersedes that is not a UUID', file(workspace({ memberships: [membership({ supersedes: 'previous' })] })), /supersedes must be a lower-case UUID/],
    ['a path that is not a string', file(workspace({ mappings: [mapping({ path: null })] })), /path must be a string/],
    ['a source id that is not a UUID', file(workspace({ mappings: [mapping({ sourceId: 'acme/web' })] })), /sourceId must be a lower-case UUID/],
  ])('%s', (_name, raw, message) => refuses(raw, message));
});

describe('validateMap refuses at startup (fail closed)', () => {
  it.each([
    ['the same workspace twice', file(workspace(), workspace()), /listed twice/],
    ['one record id in two workspaces', (() => { const m = membership(); return file(workspace({ memberships: [m] }), workspace({ id: randomUUID(), products: [{ id: randomUUID(), key: 'k', name: 'K' }], memberships: [] , mappings: [{ ...mapping(), id: m.id }] })); })(), /used in more than one workspace/],
    ['an invalid product key', file(workspace({ products: [{ id: PRODUCT, key: 'Kawalys', name: 'K' }] })), /invalid_key/],
    ['two products with one key', file(workspace({ products: [{ id: PRODUCT, key: 'k', name: 'A' }, { id: OTHER_PRODUCT, key: 'k', name: 'B' }] })), /duplicate_key/],
    ['a membership to an unknown product', file(workspace({ memberships: [membership({ productId: OTHER_PRODUCT })] })), /unknown_reference/],
    ['a project in two products', file(workspace({ products: [{ id: PRODUCT, key: 'a', name: 'A' }, { id: OTHER_PRODUCT, key: 'b', name: 'B' }], memberships: [membership(), membership({ productId: OTHER_PRODUCT })] })), /multiple_products/],
    ['a record id reused', (() => { const m = membership(); return file(workspace({ memberships: [m, { ...m, projectId: randomUUID() }] })); })(), /duplicate_id/],
    ['an escaping path', file(workspace({ mappings: [mapping({ path: '../secrets' })] })), /invalid_path/],
    ['a trailing-slash path', file(workspace({ mappings: [mapping({ path: 'apps/' })] })), /invalid_path/],
    ['paths that differ only in case', file(workspace({ mappings: [mapping({ path: 'apps/web' }), mapping({ path: 'Apps' })] })), /path_case_collision/],
    ['the same mapping twice', file(workspace({ mappings: [mapping(), mapping()] })), /duplicate_association/],
    ['a dangling supersedes', file(workspace({ mappings: [mapping({ supersedes: randomUUID() })] })), /dangling_supersedes/],
    ['a retraction with no target', file(workspace({ mappings: [mapping({ retract: true })] })), /retract_without_target/],
    ['a correction that moves the link', (() => { const a = mapping(); return file(workspace({ mappings: [a, mapping({ sourceId: randomUUID(), supersedes: a.id })] })); })(), /correction_changes_subject/],
    ['two corrections of one record', (() => { const a = mapping(); return file(workspace({ mappings: [a, mapping({ path: 'x', supersedes: a.id }), mapping({ path: 'y', supersedes: a.id })] })); })(), /supersede_fork/],
    ['a supersede cycle', (() => { const a = randomUUID(); const b = randomUUID(); return file(workspace({ mappings: [mapping({ id: a, supersedes: b }), mapping({ id: b, supersedes: a })] })); })(), /supersede_cycle/],
  ])('%s', (_name, raw, message) => refuses(raw, message));

  it('names at most five issues and counts the rest', () => {
    const products = Array.from({ length: 7 }, () => ({ id: randomUUID(), key: 'BAD', name: 'x' }));
    refuses(file(workspace({ products, memberships: [] })), /\(and \d+ more\)$/);
  });
});

// ---- identityView: the portfolio rows plus the curated records -----------------------------------------------------------

const row = (projectId: string, sourceId: string, key = 'backstage-os', ref = 'kemetra-labs/backstage-os'): PortfolioSourceRow => ({
  project_id: projectId,
  project_key: key,
  project_name: 'Backstage OS',
  source_id: sourceId,
  provider: 'github',
  external_ref: ref,
});

describe('identityView', () => {
  it('with no curated records, each visible project is its home repository and has no product', () => {
    const view = identityView(WS, [row(PROJECT, SOURCE)], NO_CURATED_MAP);
    expect(view).toEqual({
      state: 'ok',
      company: null,
      products: [],
      projects: [
        {
          id: PROJECT,
          key: 'backstage-os',
          name: 'Backstage OS',
          productId: null,
          repositories: [{ sourceId: SOURCE, provider: 'github', externalRef: 'kemetra-labs/backstage-os', paths: [''] }],
          otherSources: [],
          topology: 'single-repo',
          candidates: [],
        },
      ],
      sources: [{ id: SOURCE, provider: 'github', externalRef: 'kemetra-labs/backstage-os', projects: [{ projectId: PROJECT, path: '' }], layout: 'single-project' }],
    });
  });

  it('a verified curated membership places the visible project in its product, with the company', () => {
    const curated = loadCuratedProductMap(file(workspace({ company: { id: randomUUID(), name: 'Kemetra' } })));
    const view = identityView(WS, [row(PROJECT, SOURCE)], curated);
    expect(view.state === 'ok' && view.products).toEqual([{ id: PRODUCT, key: 'kawalys', name: 'Kawalys', projectIds: [PROJECT] }]);
    expect(view.state === 'ok' && view.projects[0]!.productId).toBe(PRODUCT);
    expect(view.state === 'ok' && view.company?.name).toBe('Kemetra');
  });

  it('a curated subpath mapping on a visible source of another visible project that overlaps its home mapping makes a shared layout', () => {
    const second = randomUUID();
    const secondSource = randomUUID();
    const curated = loadCuratedProductMap(
      file(workspace({ memberships: [], mappings: [mapping({ projectId: second, sourceId: SOURCE, path: 'apps/web' })] })),
    );
    // Project 1 owns the whole source, project 2 maps a subtree of it: they overlap, so the layout is shared.
    const view = identityView(WS, [row(PROJECT, SOURCE), row(second, secondSource, 'web', 'kemetra-labs/web')], curated);
    expect(view.state).toBe('ok');
    if (view.state !== 'ok') return;
    expect(view.sources.find((s) => s.id === SOURCE)!.layout).toBe('shared');
    expect(view.projects.find((p) => p.id === second)!.topology).toBe('multi-repo');
  });

  it('records about projects or sources outside the rows add nothing and leak nothing', () => {
    const hiddenProject = randomUUID();
    const hiddenSource = randomUUID();
    const curated = loadCuratedProductMap(
      file(
        workspace({
          company: { id: randomUUID(), name: 'Kemetra' },
          memberships: [membership({ projectId: hiddenProject })],
          mappings: [mapping({ projectId: PROJECT, sourceId: hiddenSource }), mapping({ projectId: hiddenProject, sourceId: SOURCE })],
        }),
      ),
    );
    const view = identityView(WS, [row(PROJECT, SOURCE)], curated);
    expect(view).toEqual(identityView(WS, [row(PROJECT, SOURCE)], NO_CURATED_MAP));
    expect(JSON.stringify(view)).not.toMatch(new RegExp(`${hiddenProject}|${hiddenSource}|${PRODUCT}|Kemetra`));
  });

  it('another workspace\'s records never apply', () => {
    const curated = loadCuratedProductMap(file(workspace({ id: randomUUID() })));
    expect(identityView(WS, [row(PROJECT, SOURCE)], curated)).toEqual(identityView(WS, [row(PROJECT, SOURCE)], NO_CURATED_MAP));
  });

  it('a curated record that repeats the home mapping does not hold together with the live rows: unavailable, never partial', () => {
    const curated = loadCuratedProductMap(file(workspace({ mappings: [mapping({ path: '' })] })));
    expect(identityView(WS, [row(PROJECT, SOURCE)], curated)).toEqual({ state: 'error', reason: 'unavailable' });
  });

  it('no rows: an empty view, with no product and no company', () => {
    const curated = loadCuratedProductMap(file(workspace({ company: { id: randomUUID(), name: 'Kemetra' } })));
    expect(identityView(WS, [], curated)).toEqual({ state: 'ok', company: null, products: [], projects: [], sources: [] });
  });

  it('unresolved and ambiguous records stay candidates and never place a project', () => {
    const curated = loadCuratedProductMap(
      file(workspace({ memberships: [membership({ status: 'unresolved' })], mappings: [mapping({ status: 'ambiguous' })] })),
    );
    const view = identityView(WS, [row(PROJECT, SOURCE)], curated);
    expect(view.state === 'ok' && view.products).toEqual([]);
    expect(view.state === 'ok' && view.projects[0]).toMatchObject({ productId: null, topology: 'single-repo', candidates: [{ sourceId: SOURCE, path: 'apps/web', status: 'ambiguous' }] });
  });
});

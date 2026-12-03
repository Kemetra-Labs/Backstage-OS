// LI-A03 (BACK-230, N01): the Living City architectural profile over the scoped identity view. Pure, no database.
import { cityProfile, type CityProfile } from '../../src/portfolio/city-profile';
import { scopeMap, type ProductMap, type ProductMembership, type ReaderScope, type RepositoryMapping } from '../../src/portfolio/product-map';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const WS = u(1);
const OWNER = u(3);
// Products 10s, projects 20s, sources 30s, memberships 40s, mappings 50s+.
const [P_RETAIL, P_PLATFORM] = [u(10), u(11)];
const [J_WEB, J_API, J_DOCS, J_SECRET] = [u(20), u(21), u(22), u(23)];
const [S_MONO, S_API, S_JIRA, S_HIDDEN, S_SPARE] = [u(30), u(31), u(32), u(33), u(34)];

const curated = { origin: 'curated' as const, by: OWNER, at: '2026-12-03T20:00:00.000Z', basis: 'owner map' };
const member = (id: number, productId: string, projectId: string, over: Partial<ProductMembership> = {}): ProductMembership => ({
  id: u(id), workspaceId: WS, productId, projectId, status: 'verified', provenance: curated, supersedes: null, retract: false, ...over,
});
const mapping = (id: number, projectId: string, sourceId: string, path = '', over: Partial<RepositoryMapping> = {}): RepositoryMapping => ({
  id: u(id), workspaceId: WS, projectId, sourceId, path, status: 'verified', provenance: curated, supersedes: null, retract: false, ...over,
});

/** Retail Tower = web + api (a monorepo split, api also in its own repo); Platform = secret; docs has no product. */
const base = (): ProductMap => ({
  workspace: { id: WS, company: { id: u(4), name: 'Kemetra Labs' } },
  products: [
    { id: P_RETAIL, workspaceId: WS, key: 'retail-tower', name: 'Retail Tower' },
    { id: P_PLATFORM, workspaceId: WS, key: 'platform', name: 'Platform' },
  ],
  projects: [
    { id: J_WEB, workspaceId: WS, key: 'web', name: 'Web' },
    { id: J_API, workspaceId: WS, key: 'api', name: 'API' },
    { id: J_DOCS, workspaceId: WS, key: 'docs', name: 'Docs' },
    { id: J_SECRET, workspaceId: WS, key: 'secret', name: 'Secret' },
  ],
  sources: [
    { id: S_MONO, workspaceId: WS, provider: 'github', externalRef: 'kemetra-labs/mono' },
    { id: S_API, workspaceId: WS, provider: 'github', externalRef: 'kemetra-labs/api' },
    { id: S_JIRA, workspaceId: WS, provider: 'jira', externalRef: 'back' },
    { id: S_HIDDEN, workspaceId: WS, provider: 'github', externalRef: 'kemetra-labs/hidden' },
  ],
  memberships: [member(40, P_RETAIL, J_WEB), member(41, P_RETAIL, J_API), member(42, P_PLATFORM, J_SECRET)],
  mappings: [
    mapping(50, J_WEB, S_MONO, 'apps/web'),
    mapping(51, J_API, S_MONO, 'apps/api'),
    mapping(52, J_API, S_API),
    mapping(53, J_WEB, S_JIRA),
    mapping(54, J_SECRET, S_HIDDEN),
  ],
});

const everyone: ReaderScope = {
  workspaceId: WS,
  visibleProjectIds: new Set([J_WEB, J_API, J_DOCS, J_SECRET]),
  grantedSourceIds: new Set([S_MONO, S_API, S_JIRA, S_HIDDEN, S_SPARE]),
};
const reader = (projects: string[], sources: string[]): ReaderScope => ({ workspaceId: WS, visibleProjectIds: new Set(projects), grantedSourceIds: new Set(sources) });
const city = (m: ProductMap, s: ReaderScope = everyone) => cityProfile(scopeMap(m, s));
const ok = (c: CityProfile) => {
  if (c.state !== 'ok') throw new Error(`expected ok, got ${c.state}`);
  return c;
};
const bytes = (c: CityProfile) => JSON.stringify(c);
const shuffled = (m: ProductMap): ProductMap => ({
  ...m,
  products: [...m.products].reverse(),
  projects: [...m.projects].reverse(),
  sources: [...m.sources].reverse(),
  memberships: [...m.memberships].reverse(),
  mappings: [...m.mappings].reverse(),
});

describe('cityProfile: the W03-D02 projection', () => {
  it('projects products to buildings, known components to floors, and the rest to Unknown', () => {
    const c = ok(city(base()));
    expect(c.company).toEqual({ id: u(4), name: 'Kemetra Labs' });
    expect(c.buildings.map((b) => [b.key, b.district, b.floors.map((f) => f.key)])).toEqual([
      ['platform', 'unknown', ['secret']],
      ['retail-tower', 'unknown', ['api', 'web']],
    ]);
    const api = c.buildings[1].floors[0];
    expect(api.topology).toBe('multi-repo');
    expect(api.repositories.map((r) => [r.externalRef, r.paths])).toEqual([
      ['kemetra-labs/api', ['']],
      ['kemetra-labs/mono', ['apps/api']],
    ]);
    // A Jira source is linked context, never a repository on a floor.
    expect(c.buildings[1].floors[1].repositories.map((r) => r.externalRef)).toEqual(['kemetra-labs/mono']);
    // A monorepo shared inside one building is not a bridge.
    expect(c.bridges).toEqual([]);
    expect(c.unknown.projects).toEqual([{ projectId: J_DOCS, key: 'docs', name: 'Docs' }]);
    expect(c.unknown.sources).toEqual([]);
    expect(c.unknown.locations).toEqual([]);
  });

  it('draws a bridge only from a verified source shared by two buildings, with that source as its evidence', () => {
    const m = base();
    const c = ok(city({ ...m, mappings: [...m.mappings, mapping(60, J_SECRET, S_API, 'sdk')] }));
    expect(c.bridges).toEqual([{ productIds: [P_RETAIL, P_PLATFORM], sourceIds: [S_API] }]);
    // An unresolved or ambiguous candidate is Unknown, never a bridge or a repository on a floor.
    for (const status of ['unresolved', 'ambiguous'] as const) {
      const cand = ok(city({ ...m, mappings: [...m.mappings, mapping(60, J_SECRET, S_API, 'sdk', { status })] }));
      expect(cand.bridges).toEqual([]);
      expect(cand.buildings[0].floors[0].repositories.map((r) => r.sourceId)).toEqual([S_HIDDEN]);
      expect(cand.unknown.locations).toEqual([{ projectId: J_SECRET, sourceId: S_API, path: 'sdk', status }]);
    }
    // A shared source touching a project with no product draws no bridge; that project stays Unknown.
    const loose = ok(city({ ...m, mappings: [...m.mappings, mapping(60, J_DOCS, S_API)] }));
    expect(loose.bridges).toEqual([]);
    expect(loose.unknown.projects.map((p) => p.projectId)).toEqual([J_DOCS]);
  });

  it('keeps a granted source with no verified mapping as Unknown', () => {
    const m = base();
    const c = ok(city({ ...m, sources: [...m.sources, { id: S_SPARE, workspaceId: WS, provider: 'github', externalRef: 'kemetra-labs/spare' }] }));
    expect(c.unknown.sources).toEqual([{ sourceId: S_SPARE, provider: 'github', externalRef: 'kemetra-labs/spare' }]);
    expect(c.buildings.flatMap((b) => b.floors.flatMap((f) => f.repositories.map((r) => r.sourceId)))).not.toContain(S_SPARE);
  });

  it('places no project in a building without a verified membership', () => {
    const m = base();
    for (const status of ['unresolved', 'ambiguous'] as const) {
      const c = ok(city({ ...m, memberships: [member(40, P_RETAIL, J_WEB, { status }), member(41, P_RETAIL, J_API), member(42, P_PLATFORM, J_SECRET)] }));
      expect(c.buildings.find((b) => b.productId === P_RETAIL)!.floors.map((f) => f.projectId)).toEqual([J_API]);
      expect(c.unknown.projects.map((p) => p.projectId).sort()).toEqual([J_DOCS, J_WEB].sort());
    }
    // A retracted membership empties the building: a product with no visible floor is not a building.
    const retracted = ok(
      city({ ...m, memberships: [...m.memberships, member(43, P_PLATFORM, J_SECRET, { supersedes: u(42), retract: true })] }),
    );
    expect(retracted.buildings.map((b) => b.productId)).toEqual([P_RETAIL]);
    expect(retracted.unknown.projects.map((p) => p.projectId)).toEqual([J_DOCS, J_SECRET]);
  });

  it('infers nothing from names: renaming changes only the names', () => {
    const m = base();
    const renamed: ProductMap = {
      ...m,
      // The unplaced project now carries the product's name and key-like words; the product carries a repository's name.
      products: m.products.map((p) => (p.id === P_RETAIL ? { ...p, name: 'kemetra-labs/mono' } : p)),
      projects: m.projects.map((p) => (p.id === J_DOCS ? { ...p, name: 'Retail Tower' } : p.id === J_WEB ? { ...p, name: 'Platform' } : p)),
      sources: m.sources.map((s) => (s.id === S_HIDDEN ? { ...s, externalRef: 'kemetra-labs/retail-tower' } : s)),
    };
    const strip = (c: CityProfile) =>
      JSON.stringify(c, (k, v) => (k === 'name' || k === 'externalRef' ? undefined : v));
    expect(strip(city(renamed))).toBe(strip(city(m)));
    expect(ok(city(renamed)).unknown.projects).toEqual([{ projectId: J_DOCS, key: 'docs', name: 'Retail Tower' }]);
  });
});

describe('cityProfile: determinism and scope (EV-01, AJ-07)', () => {
  it('gives byte-identical output for the same reader scope, whatever the record order', () => {
    const m = base();
    expect(bytes(city(m))).toBe(bytes(city(m)));
    expect(bytes(city(shuffled(m)))).toBe(bytes(city(m)));
    const bridged = { ...m, mappings: [...m.mappings, mapping(60, J_SECRET, S_API, 'sdk'), mapping(61, J_SECRET, S_MONO, 'libs/core')] };
    expect(bytes(city(shuffled(bridged)))).toBe(bytes(city(bridged)));
    expect(ok(city(bridged)).bridges).toEqual([{ productIds: [P_RETAIL, P_PLATFORM], sourceIds: [S_MONO, S_API].sort() }]);
  });

  it('lets no hidden project or ungranted source change any count, order or text', () => {
    const m = base();
    const narrow = reader([J_WEB, J_API, J_DOCS], [S_MONO, S_API, S_JIRA]);
    // Without the hidden records at all.
    const without: ProductMap = {
      ...m,
      products: m.products.filter((p) => p.id === P_RETAIL),
      projects: m.projects.filter((p) => p.id !== J_SECRET),
      sources: m.sources.filter((s) => s.id !== S_HIDDEN),
      memberships: m.memberships.filter((x) => x.projectId !== J_SECRET),
      mappings: m.mappings.filter((x) => x.projectId !== J_SECRET),
    };
    const expected = bytes(city(without, narrow));
    expect(bytes(city(m, narrow))).toBe(expected);
    // A hidden project mapped into a visible source would bridge to its product; the reader sees no trace of it.
    expect(bytes(city({ ...m, mappings: [...m.mappings, mapping(60, J_SECRET, S_API, 'sdk')] }, narrow))).toBe(expected);
    // A visible project mapped into an ungranted source, or a broken hidden record, changes nothing either.
    expect(bytes(city({ ...m, mappings: [...m.mappings, mapping(61, J_WEB, S_HIDDEN, 'x')] }, narrow))).toBe(expected);
    expect(bytes(city({ ...m, mappings: [...m.mappings, mapping(62, J_SECRET, S_HIDDEN, '../escape')] }, narrow))).toBe(expected);
    const c = ok(city(m, narrow));
    expect(c.buildings.map((b) => b.productId)).toEqual([P_RETAIL]);
    expect(JSON.stringify(c)).not.toMatch(/secret|hidden|Platform/);
  });

  it('is unavailable, never partial, when the view is unavailable', () => {
    const m = base();
    expect(city(m, { ...everyone, workspaceId: u(2) })).toEqual({ state: 'unavailable' });
    expect(city({ ...m, mappings: [...m.mappings, mapping(60, J_WEB, S_MONO, '../escape')] })).toEqual({ state: 'unavailable' });
  });

  it('shows no company context without a building', () => {
    const m = base();
    const c = ok(city({ ...m, memberships: [] }));
    expect(c.company).toBeNull();
    expect(c.buildings).toEqual([]);
    expect(c.unknown.projects.map((p) => p.key)).toEqual(['api', 'docs', 'secret', 'web']);
  });
});

describe('cityProfile: form never encodes health or value (EP-04)', () => {
  it('carries identity and structure fields only', () => {
    const m = base();
    const c = ok(city({ ...m, mappings: [...m.mappings, mapping(60, J_SECRET, S_API, 'sdk')] }));
    const keys = new Set<string>();
    JSON.stringify(c, (k, v) => {
      if (k !== '' && Number.isNaN(Number(k))) keys.add(k);
      return v;
    });
    expect([...keys].sort()).toEqual(
      [
        'state', 'company', 'id', 'name', 'buildings', 'productId', 'key', 'district', 'floors', 'projectId', 'topology', 'repositories',
        'sourceId', 'provider', 'externalRef', 'paths', 'bridges', 'productIds', 'sourceIds', 'unknown', 'projects', 'sources', 'locations',
      ].sort(),
    );
  });
});

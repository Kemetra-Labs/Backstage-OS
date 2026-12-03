// LI-A02 (BACK-138 / RP-02): the canonical identity and mapping contract. Pure, no database.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  effective,
  isValidPath,
  mappingsFromSchema,
  pathCovers,
  readerScope,
  resolveLocation,
  resolveSource,
  scopeMap,
  validateMap,
  type MapIssueCode,
  type ProductMap,
  type ProductMembership,
  type RepositoryMapping,
  type ReaderScope,
  type VisibleMap,
} from '../../src/portfolio/product-map';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const WS = u(1);
const OTHER_WS = u(2);
const OWNER = u(3);
// Products 10s, projects 20s, sources 30s, memberships 40s, mappings 50s+.
const [P_RETAIL, P_PLATFORM] = [u(10), u(11)];
const [J_WEB, J_API, J_DOCS, J_SECRET] = [u(20), u(21), u(22), u(23)];
const [S_MONO, S_API, S_JIRA, S_HIDDEN] = [u(30), u(31), u(32), u(33)];

const curated = (basis: string) => ({ origin: 'curated' as const, by: OWNER, at: '2026-12-03T20:00:00.000Z', basis });
const member = (id: number, productId: string, projectId: string, over: Partial<ProductMembership> = {}): ProductMembership => ({
  id: u(id), workspaceId: WS, productId, projectId, status: 'verified', provenance: curated('owner map'), supersedes: null, retract: false, ...over,
});
const mapping = (id: number, projectId: string, sourceId: string, path = '', over: Partial<RepositoryMapping> = {}): RepositoryMapping => ({
  id: u(id), workspaceId: WS, projectId, sourceId, path, status: 'verified', provenance: curated('owner map'), supersedes: null, retract: false, ...over,
});

/** A company workspace: a monorepo split across two projects, one project spanning two repos, a Jira source, and a hidden project. */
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
  grantedSourceIds: new Set([S_MONO, S_API, S_JIRA, S_HIDDEN]),
};
const reader = (projects: string[], sources: string[]): ReaderScope => ({ workspaceId: WS, visibleProjectIds: new Set(projects), grantedSourceIds: new Set(sources) });
const ok = (v: VisibleMap) => {
  if (v.state !== 'ok') throw new Error(`expected ok, got ${v.state}/${v.reason}`);
  return v;
};
const codes = (m: ProductMap): MapIssueCode[] => validateMap(m).map((i) => i.code);
const project = (v: VisibleMap, id: string) => ok(v).projects.find((p) => p.id === id);

describe('paths', () => {
  it('accepts a path as written and rejects anything that would need normalizing', () => {
    for (const p of ['', 'apps', 'apps/web', 'Apps/Web', 'a.b/c-d_e']) expect(isValidPath(p)).toBe(true);
    for (const p of ['/apps', 'apps/', 'apps//web', './apps', 'apps/..', '..', '.', 'apps\\web', 'a\0b', 'x'.repeat(1025)]) expect(isValidPath(p)).toBe(false);
  });

  it('covers by whole segments only', () => {
    expect(pathCovers('apps/web', 'apps/web')).toBe(true);
    expect(pathCovers('apps/web', 'apps/web/src/index.ts')).toBe(true);
    expect(pathCovers('apps/web', 'apps/webhooks')).toBe(false);
    expect(pathCovers('apps/web', 'apps')).toBe(false);
    expect(pathCovers('', 'anything/at/all')).toBe(true);
    expect(pathCovers('apps/web', 'Apps/Web/x')).toBe(false);
  });
});

describe('validateMap (curator path)', () => {
  it('accepts the reference map', () => {
    expect(validateMap(base())).toEqual([]);
  });

  it('accepts a personal workspace with no company and no products', () => {
    const m: ProductMap = { ...base(), workspace: { id: WS, company: null }, products: [], memberships: [] };
    expect(validateMap(m)).toEqual([]);
  });

  it('rejects malformed paths and subpaths on a non-repository source', () => {
    expect(codes({ ...base(), mappings: [mapping(60, J_WEB, S_MONO, 'apps/../secret')] })).toEqual(['invalid_path']);
    expect(codes({ ...base(), mappings: [mapping(60, J_WEB, S_JIRA, 'board')] })).toEqual(['subpath_not_supported']);
  });

  it('rejects ids, keys and references that do not hold together', () => {
    const m = base();
    expect(codes({ ...m, sources: [...m.sources, { id: u(34), workspaceId: WS, provider: 'github', externalRef: 'kemetra-labs/api' }] })).toEqual(['duplicate_source_ref']);
    expect(codes({ ...m, sources: [...m.sources, { id: u(34), workspaceId: WS, provider: 'jira', externalRef: 'kemetra-labs/api' }] })).toEqual([]);
    expect(codes({ ...m, sources: [...m.sources, { id: u(34), workspaceId: WS, provider: 'github', externalRef: 'Kemetra-Labs/New' }] })).toEqual(['invalid_source_ref']);
    expect(codes({ ...m, sources: [...m.sources, { id: u(34), workspaceId: WS, provider: 'github', externalRef: '' }] })).toEqual(['invalid_source_ref']);
    expect(codes({ ...m, projects: [...m.projects, { id: 'web', workspaceId: WS, key: 'web2', name: 'x' }] })).toContain('invalid_id');
    expect(codes({ ...m, products: [...m.products, { id: u(12), workspaceId: WS, key: 'Retail Tower', name: 'x' }] })).toContain('invalid_key');
    expect(codes({ ...m, products: [...m.products, { id: u(12), workspaceId: WS, key: 'platform', name: 'x' }] })).toContain('duplicate_key');
    expect(codes({ ...m, mappings: [...m.mappings, mapping(60, u(99), S_MONO)] })).toContain('unknown_reference');
    expect(codes({ ...m, memberships: [...m.memberships, member(43, u(98), J_DOCS)] })).toContain('unknown_reference');
    expect(codes({ ...m, mappings: [...m.mappings, { ...mapping(60, J_DOCS, S_MONO), id: u(50) }] })).toContain('duplicate_id');
  });

  it('rejects any record of another workspace', () => {
    const m = base();
    expect(codes({ ...m, sources: [...m.sources, { id: u(34), workspaceId: OTHER_WS, provider: 'github', externalRef: 'x/y' }] })).toEqual(['foreign_workspace']);
    expect(codes({ ...m, mappings: [...m.mappings, mapping(60, J_DOCS, S_API, '', { workspaceId: OTHER_WS })] })).toEqual(['foreign_workspace']);
  });

  it('rejects duplicate associations instead of folding them', () => {
    const m = base();
    expect(codes({ ...m, mappings: [...m.mappings, mapping(60, J_WEB, S_MONO, 'apps/web')] })).toEqual(['duplicate_association']);
    expect(codes({ ...m, memberships: [...m.memberships, member(43, P_RETAIL, J_WEB)] })).toEqual(['duplicate_association']);
  });

  it('rejects a project placed in two products', () => {
    const m = base();
    expect(codes({ ...m, memberships: [...m.memberships, member(43, P_PLATFORM, J_WEB)] })).toEqual(['multiple_products']);
  });

  it('flags two paths that differ only by case instead of guessing which one was meant', () => {
    const m = base();
    expect(codes({ ...m, mappings: [...m.mappings, mapping(60, J_DOCS, S_MONO, 'Apps/Web')] })).toEqual(['path_case_collision']);
    expect(codes({ ...m, mappings: [...m.mappings, mapping(60, J_DOCS, S_MONO, 'Apps')] })).toEqual(['path_case_collision']);
    expect(codes({ ...m, mappings: [...m.mappings, mapping(60, J_DOCS, S_MONO, 'apps')] })).toEqual([]);
  });

  it('rejects broken correction chains', () => {
    const m = base();
    expect(codes({ ...m, mappings: [...m.mappings, mapping(60, J_WEB, S_API, '', { supersedes: u(97) })] })).toEqual(['dangling_supersedes']);
    expect(codes({ ...m, mappings: [...m.mappings, mapping(60, J_WEB, S_MONO, 'apps/a', { supersedes: u(50) }), mapping(61, J_WEB, S_MONO, 'apps/b', { supersedes: u(50) })] })).toEqual(['supersede_fork']);
    const cycle = [mapping(60, J_DOCS, S_API, '', { supersedes: u(61) }), mapping(61, J_DOCS, S_API, 'x', { supersedes: u(60) })];
    expect(codes({ ...m, mappings: [...m.mappings, ...cycle] })).toEqual(['supersede_cycle', 'supersede_cycle']);
    expect(codes({ ...m, mappings: [...m.mappings, mapping(60, J_DOCS, S_API, '', { retract: true })] })).toEqual(['retract_without_target']);
    // A correction keeps its subject: moving a link is a retraction plus a new record.
    expect(codes({ ...m, mappings: [...m.mappings, mapping(60, J_SECRET, S_HIDDEN, '', { supersedes: u(50) })] })).toEqual(['correction_changes_subject']);
    expect(codes({ ...m, mappings: [...m.mappings, mapping(60, J_DOCS, S_MONO, '', { supersedes: u(50), retract: true })] })).toEqual(['correction_changes_subject']);
    expect(codes({ ...m, memberships: [...m.memberships, member(43, P_PLATFORM, J_WEB, { supersedes: u(40) })] })).toEqual(['correction_changes_subject']);
    // A mapping cannot correct a membership.
    expect(codes({ ...m, mappings: [...m.mappings, mapping(60, J_DOCS, S_API, '', { supersedes: u(40) })] })).toEqual(['dangling_supersedes']);
  });
});

describe('corrections are traceable and append-only', () => {
  it('a correction replaces the record in force; the original stays in the map with its provenance', () => {
    const m = base();
    const fix = mapping(60, J_WEB, S_MONO, 'apps/site', { supersedes: u(50), provenance: curated('web moved to apps/site') });
    const corrected: ProductMap = { ...m, mappings: [...m.mappings, fix] };
    expect(validateMap(corrected)).toEqual([]);
    expect(effective(corrected.mappings).map((x) => x.id)).not.toContain(u(50));
    expect(corrected.mappings.find((x) => x.id === u(50))?.path).toBe('apps/web');
    expect(project(scopeMap(corrected, everyone), J_WEB)?.repositories.find((r) => r.sourceId === S_MONO)?.paths).toEqual(['apps/site']);
  });

  it('a retraction withdraws a link without asserting another', () => {
    const m = base();
    const retracted: ProductMap = { ...m, mappings: [...m.mappings, mapping(60, J_API, S_API, '', { supersedes: u(52), retract: true })] };
    expect(validateMap(retracted)).toEqual([]);
    expect(project(scopeMap(retracted, everyone), J_API)?.topology).toBe('single-repo');
  });

  it('never mutates its input (provider facts and curated records are read-only here)', () => {
    const m = base();
    const before = JSON.stringify(m);
    scopeMap(m, everyone);
    validateMap(m);
    expect(JSON.stringify(m)).toBe(before);
  });
});

describe('scopeMap: relationships for an authorized reader', () => {
  const v = () => ok(scopeMap(base(), everyone));

  it('derives monorepo, multi-repo and single-repo relationships from explicit records', () => {
    const view = v();
    expect(view.sources.find((s) => s.id === S_MONO)?.layout).toBe('monorepo');
    expect(view.sources.find((s) => s.id === S_API)?.layout).toBe('single-project');
    expect(project(view, J_API)?.topology).toBe('multi-repo');
    expect(project(view, J_API)?.repositories.map((r) => [r.externalRef, r.paths])).toEqual([['kemetra-labs/api', ['']], ['kemetra-labs/mono', ['apps/api']]]);
    expect(project(view, J_DOCS)?.topology).toBe('none');
    // A Jira source is linked context, not a repository: GitHub monorepo + Jira is still single-repo.
    expect(project(view, J_WEB)).toMatchObject({ topology: 'single-repo' });
    expect(project(view, J_WEB)?.repositories.map((r) => r.sourceId)).toEqual([S_MONO]);
    expect(project(view, J_WEB)?.otherSources.map((r) => r.sourceId)).toEqual([S_JIRA]);
  });

  it('one repository linked to several projects as a whole is shared, not a monorepo', () => {
    const m = base();
    const view = ok(scopeMap({ ...m, mappings: [...m.mappings, mapping(60, J_DOCS, S_API)] }, everyone));
    expect(view.sources.find((s) => s.id === S_API)?.layout).toBe('shared');
    expect(resolveLocation(view, S_API, 'src/x.ts')).toEqual({ kind: 'mapped', projectIds: [J_API, J_DOCS].sort() });
  });

  it('overlapping mappings resolve to every covering project, never deepest-wins', () => {
    const m = base();
    const view = ok(scopeMap({ ...m, mappings: [...m.mappings, mapping(60, J_DOCS, S_MONO)] }, everyone));
    expect(view.sources.find((s) => s.id === S_MONO)?.layout).toBe('shared');
    expect(resolveLocation(view, S_MONO, 'apps/web/src/a.ts')).toEqual({ kind: 'mapped', projectIds: [J_WEB, J_DOCS].sort() });
    expect(resolveLocation(view, S_MONO, 'tools/x')).toEqual({ kind: 'mapped', projectIds: [J_DOCS] });
  });

  it('resolves locations by segment and reports unmapped and invalid paths explicitly', () => {
    const view = v();
    expect(resolveLocation(view, S_MONO, 'apps/web/src/a.ts')).toEqual({ kind: 'mapped', projectIds: [J_WEB] });
    expect(resolveLocation(view, S_MONO, 'apps/webhooks/a.ts')).toEqual({ kind: 'unmapped' });
    expect(resolveLocation(view, S_MONO, 'Apps/Web/a.ts')).toEqual({ kind: 'unmapped' });
    expect(resolveLocation(view, S_MONO, '../etc')).toEqual({ kind: 'invalid_path' });
  });

  it('places projects in products and shows the company context only through a visible product', () => {
    const view = v();
    expect(view.products.map((p) => [p.key, p.projectIds])).toEqual([['platform', [J_SECRET]], ['retail-tower', [J_API, J_WEB]]]);
    expect(view.company).toEqual({ id: u(4), name: 'Kemetra Labs' });
    expect(project(view, J_DOCS)?.productId).toBeNull();
  });

  it('the company context changes no visibility or relationship', () => {
    const withCompany = v();
    const without = ok(scopeMap({ ...base(), workspace: { id: WS, company: null } }, everyone));
    expect({ ...without, company: withCompany.company }).toEqual(withCompany);
  });

  it('unresolved and ambiguous records are candidates: shown, never traversed or counted', () => {
    const m = base();
    const extra = [mapping(60, J_DOCS, S_API, '', { status: 'unresolved' }), mapping(61, J_DOCS, S_MONO, 'docs', { status: 'ambiguous' })];
    const view = ok(scopeMap({ ...m, mappings: [...m.mappings, ...extra] }, everyone));
    const docs = project(view, J_DOCS);
    expect(docs?.topology).toBe('none');
    expect(docs?.repositories).toEqual([]);
    expect(docs?.candidates.map((c) => c.status).sort()).toEqual(['ambiguous', 'unresolved']);
    expect(view.sources.find((s) => s.id === S_API)?.layout).toBe('single-project');
    expect(resolveLocation(view, S_MONO, 'docs/readme.md')).toEqual({ kind: 'unmapped' });
  });

  it('an unresolved product membership is no product', () => {
    const m = base();
    const view = ok(scopeMap({ ...m, memberships: [...m.memberships, member(43, P_PLATFORM, J_DOCS, { status: 'unresolved' })] }, everyone));
    expect(project(view, J_DOCS)?.productId).toBeNull();
    expect(view.products.find((p) => p.id === P_PLATFORM)?.projectIds).toEqual([J_SECRET]);
  });
});

describe('no identity from names', () => {
  it('a project named like a repository is not linked to it', () => {
    const m = base();
    const lookalike: ProductMap = {
      ...m,
      projects: [...m.projects, { id: u(24), workspaceId: WS, key: 'mono', name: 'kemetra-labs/mono' }],
      products: [...m.products, { id: u(12), workspaceId: WS, key: 'mono', name: 'Mono' }],
    };
    const view = ok(scopeMap(lookalike, { ...everyone, visibleProjectIds: new Set([...everyone.visibleProjectIds, u(24)]) }));
    expect(project(view, u(24))).toMatchObject({ topology: 'none', productId: null, repositories: [], candidates: [] });
    expect(view.products.map((p) => p.key)).not.toContain('mono');
  });

  it('resolves a provider reference only by exact provider and stored ref', () => {
    const view = ok(scopeMap(base(), everyone));
    expect(resolveSource(view, 'github', 'Kemetra-Labs/Mono')).toEqual({ kind: 'verified', id: S_MONO });
    expect(resolveSource(view, 'github', 'mono')).toEqual({ kind: 'foreign' });
    expect(resolveSource(view, 'jira', 'kemetra-labs/mono')).toEqual({ kind: 'foreign' });
  });

  it('a renamed repository keeps its mappings; a new source that takes the old name inherits nothing', () => {
    const m = base();
    const renamed: ProductMap = {
      ...m,
      sources: [...m.sources.map((s) => (s.id === S_MONO ? { ...s, externalRef: 'kemetra-labs/monorepo' } : s)), { id: u(35), workspaceId: WS, provider: 'github', externalRef: 'kemetra-labs/mono' }],
    };
    const view = ok(scopeMap(renamed, { ...everyone, grantedSourceIds: new Set([...everyone.grantedSourceIds, u(35)]) }));
    expect(view.sources.find((s) => s.id === S_MONO)).toMatchObject({ externalRef: 'kemetra-labs/monorepo', layout: 'monorepo' });
    expect(view.sources.find((s) => s.id === u(35))).toMatchObject({ layout: 'unmapped', projects: [] });
    expect(resolveSource(view, 'github', 'kemetra-labs/mono')).toEqual({ kind: 'verified', id: u(35) });
  });
});

describe('authorization boundary: scope before traversal, counts and layout', () => {
  it('a mapping never makes a project visible', () => {
    // J_DOCS gets a verified mapping to a granted source, but the reader cannot see J_DOCS.
    const m = base();
    const view = ok(scopeMap({ ...m, mappings: [...m.mappings, mapping(60, J_DOCS, S_API)] }, reader([J_WEB, J_API], [S_MONO, S_API, S_JIRA])));
    expect(view.projects.map((p) => p.id)).not.toContain(J_DOCS);
    expect(view.sources.find((s) => s.id === S_API)).toMatchObject({ layout: 'single-project', projects: [{ projectId: J_API, path: '' }] });
    expect(resolveLocation(view, S_API, 'x')).toEqual({ kind: 'mapped', projectIds: [J_API] });
  });

  it('an ungranted repository of a visible project is not listed or counted', () => {
    const view = ok(scopeMap(base(), reader([J_WEB, J_API], [S_MONO])));
    expect(project(view, J_API)).toMatchObject({ topology: 'single-repo' });
    expect(project(view, J_API)?.repositories.map((r) => r.sourceId)).toEqual([S_MONO]);
    expect(view.sources.map((s) => s.id)).toEqual([S_MONO]);
  });

  it('a revoked grant removes the source and everything derived from it', () => {
    // Home sources as in `sources.project_id`; visibility follows the PROJECT_VISIBLE rule through readerScope.
    const homes = [[S_MONO, J_WEB], [S_API, J_API], [S_JIRA, J_DOCS], [S_HIDDEN, J_SECRET]].map(([sourceId, projectId]) => ({ sourceId: sourceId!, projectId: projectId!, workspaceId: WS }));
    const before = ok(scopeMap(base(), readerScope(WS, homes, new Set([S_MONO, S_API]))));
    const after = ok(scopeMap(base(), readerScope(WS, homes, new Set([S_API]))));
    expect(before.sources.map((s) => s.id)).toContain(S_MONO);
    expect(after.sources.map((s) => s.id)).toEqual([S_API]);
    expect(after.projects.map((p) => p.id)).toEqual([J_API]);
    expect(project(after, J_API)?.topology).toBe('single-repo');
    expect(resolveLocation(after, S_MONO, 'apps/web')).toEqual({ kind: 'foreign' });
    expect(resolveSource(after, 'github', 'kemetra-labs/mono')).toEqual({ kind: 'foreign' });
  });

  it('a hidden project sharing a visible repository changes nothing the reader sees', () => {
    const m = base();
    const shared: ProductMap = { ...m, mappings: [...m.mappings, mapping(60, J_SECRET, S_API)] };
    const scope = reader([J_WEB, J_API], [S_MONO, S_API, S_JIRA]);
    expect(scopeMap(shared, scope)).toEqual(scopeMap(m, scope));
    expect(ok(scopeMap(shared, scope)).sources.find((s) => s.id === S_API)?.layout).toBe('single-project');
  });

  it('a hidden project or product is indistinguishable from one that never existed', () => {
    const scope = reader([J_WEB, J_API], [S_MONO, S_API, S_JIRA]);
    const m = base();
    const without: ProductMap = {
      ...m,
      products: m.products.filter((p) => p.id !== P_PLATFORM),
      projects: m.projects.filter((p) => p.id !== J_SECRET && p.id !== J_DOCS),
      sources: m.sources.filter((s) => s.id !== S_HIDDEN),
      memberships: m.memberships.filter((x) => x.projectId !== J_SECRET),
      mappings: m.mappings.filter((x) => x.projectId !== J_SECRET),
    };
    expect(scopeMap(m, scope)).toEqual(scopeMap(without, scope));
    expect(resolveSource(scopeMap(m, scope), 'github', 'kemetra-labs/hidden')).toEqual(resolveSource(scopeMap(m, scope), 'github', 'kemetra-labs/never'));
    expect(resolveLocation(scopeMap(m, scope), S_HIDDEN, '')).toEqual(resolveLocation(scopeMap(m, scope), u(96), ''));
  });

  it('broken records the reader cannot see change nothing the reader sees', () => {
    const m = base();
    const scope = reader([J_WEB, J_API], [S_MONO, S_API, S_JIRA]);
    const clean = scopeMap(m, scope);
    const broken: RepositoryMapping[][] = [
      [mapping(60, J_SECRET, S_HIDDEN)], // duplicate of a hidden record
      [mapping(60, J_SECRET, S_MONO, 'Apps/Web')], // case collision from a hidden project
      [mapping(60, J_SECRET, S_HIDDEN, '', { supersedes: u(50) })], // a hidden correction aimed at a visible record
      [mapping(60, J_WEB, S_HIDDEN, '../x')], // invalid path on an ungranted source
    ];
    for (const extra of broken) {
      const map = { ...m, mappings: [...m.mappings, ...extra] };
      expect(validateMap(map)).not.toEqual([]);
      expect(scopeMap(map, scope)).toEqual(clean);
    }
    const twoProducts = { ...m, memberships: [...m.memberships, member(43, P_RETAIL, J_SECRET)] };
    expect(codes(twoProducts)).toEqual(['multiple_products']);
    expect(scopeMap(twoProducts, scope)).toEqual(clean);
  });

  it('readerScope never makes a project visible through a curated mapping', () => {
    const scope = readerScope(WS, [{ sourceId: S_API, projectId: J_API, workspaceId: WS }, { sourceId: S_MONO, projectId: J_WEB, workspaceId: OTHER_WS }], new Set([S_API, S_MONO]));
    expect([...scope.visibleProjectIds]).toEqual([J_API]);
    expect([...scope.grantedSourceIds]).toEqual([S_API]);
    const m = base();
    const view = ok(scopeMap({ ...m, mappings: [...m.mappings, mapping(60, J_DOCS, S_API)] }, scope));
    expect(view.projects.map((p) => p.id)).toEqual([J_API]);
  });

  it('a product and the company context appear only through a visible project', () => {
    const view = ok(scopeMap(base(), reader([J_DOCS], [S_MONO])));
    expect(view.products).toEqual([]);
    expect(view.company).toBeNull();
  });

  it('a candidate on an ungranted source is not shown either', () => {
    const m = base();
    const view = ok(scopeMap({ ...m, mappings: [...m.mappings, mapping(60, J_DOCS, S_HIDDEN, '', { status: 'unresolved' })] }, reader([J_DOCS], [S_MONO])));
    expect(project(view, J_DOCS)?.candidates).toEqual([]);
  });

  it('reader output carries no provenance, basis or supersede pointer', () => {
    const m = base();
    const fix = mapping(60, J_WEB, S_MONO, 'apps/site', { supersedes: u(50), provenance: curated('private note') });
    const text = JSON.stringify(scopeMap({ ...m, mappings: [...m.mappings, fix] }, everyone));
    for (const leak of ['provenance', 'basis', 'supersedes', 'private note', OWNER, u(50), u(60)]) expect(text).not.toContain(leak);
  });

  it('another workspace or invalid records in scope show nothing at all, with one indistinguishable reason', () => {
    const unavailable = { state: 'error', reason: 'unavailable' };
    expect(scopeMap(base(), { ...everyone, workspaceId: OTHER_WS })).toEqual(unavailable);
    const m = base();
    expect(scopeMap({ ...m, mappings: [...m.mappings, mapping(60, J_WEB, S_MONO, 'apps/web')] }, everyone)).toEqual(unavailable);
    expect(resolveSource({ state: 'error', reason: 'unavailable' }, 'github', 'kemetra-labs/mono')).toEqual({ kind: 'foreign' });
  });
});

describe('compatibility with the current schema (BACK-49)', () => {
  // Proves shape parity for a GitHub-only workspace. The portfolio also filters to GitHub sources (PORTFOLIO_PROVIDER) and caps at
  // PROJECT_LIMIT; this contract is provider-neutral like PROJECT_VISIBLE, so wiring it into the portfolio must keep both.
  it('each source row becomes a verified whole-source mapping of its home project (GitHub-only portfolio shape)', () => {
    const rows = [
      { sourceId: S_MONO, projectId: J_WEB, workspaceId: WS },
      { sourceId: S_API, projectId: J_API, workspaceId: WS },
    ];
    const mappings = mappingsFromSchema(rows);
    expect(mappings.map((x) => [x.id, x.projectId, x.sourceId, x.path, x.status, x.provenance.origin, x.provenance.basis])).toEqual([
      [`schema:${S_MONO}`, J_WEB, S_MONO, '', 'verified', 'schema', 'sources.project_id'],
      [`schema:${S_API}`, J_API, S_API, '', 'verified', 'schema', 'sources.project_id'],
    ]);
    // Today's portfolio shape: no products, each project with its granted home sources, visible by PROJECT_VISIBLE.
    const m: ProductMap = { ...base(), products: [], memberships: [], mappings };
    expect(validateMap(m)).toEqual([]);
    const view = ok(scopeMap(m, reader([J_WEB, J_API], [S_MONO, S_API])));
    expect(view.products).toEqual([]);
    expect(view.company).toBeNull();
    expect(view.projects.map((p) => [p.key, p.productId, p.repositories.map((r) => r.externalRef)])).toEqual([
      ['api', null, ['kemetra-labs/api']],
      ['web', null, ['kemetra-labs/mono']],
    ]);
  });

  it('a curated correction can supersede a schema-derived mapping', () => {
    const [home] = mappingsFromSchema([{ sourceId: S_MONO, projectId: J_WEB, workspaceId: WS }]);
    const narrowed = mapping(60, J_WEB, S_MONO, 'apps/web', { supersedes: home!.id });
    const m: ProductMap = { ...base(), mappings: [home!, narrowed] };
    expect(validateMap(m)).toEqual([]);
    expect(effective(m.mappings).map((x) => x.id)).toEqual([u(60)]);
  });

  it('stays a pure contract: no database, network, provider or app import', () => {
    const src = readFileSync(join(process.cwd(), 'src/portfolio/product-map.ts'), 'utf8');
    const imports = [...src.matchAll(/\bfrom\s+'([^']+)'/g)].map((x) => x[1]);
    expect(imports).toEqual(['../evidence/evidence.types']);
    expect(src).not.toMatch(/\brequire\s*\(|\bimport\s*\(|^\s*import\s+'/m);
    expect(src).not.toMatch(/\b(pg|fetch|query|INSERT|UPDATE|DELETE)\b/);
  });
});

// LI-A02 (BACK-138 / RP-02): the canonical Workspace -> Product -> Project identity and its explicit repository mappings.
// Pure: no database, no I/O, no provider access, no persistence. It describes and checks a curated map; it stores nothing.
//
// Authority. This is the one live contract (Master Pack N02, EV-03). app/src/bridge/identity.ts stays the demo-fixture crosswalk
// (BACK-85, Master Pack R01 "preserve fixture") and is not a second authority over live data. Projects and sources are the existing
// `projects` / `sources` rows; a project's home source (`sources.project_id`) is adapted into a whole-repository mapping below, so
// the BACK-49 portfolio keeps its meaning. Products, the optional company context and extra curated mappings exist here only as
// types until a reviewed migration persists them (BACK-138 Q3).
//
// Rules (BACK-138 acceptance, EP-02, EP-03, AJ-07):
// - Nothing is matched by name. A product, project or repository is related only by an explicit record keyed on ids. A repository
//   keeps its mappings when renamed (they are keyed on the source id), and a source that later takes an old name inherits nothing.
// - Only 'verified' records are identities: they alone resolve, traverse or count. 'unresolved' / 'ambiguous' are kept candidates.
// - A mapping never grants access or visibility. The reader passes the visible project set (PROJECT_VISIBLE) and its active granted
//   source set; a record shows only when its project is visible AND its source is granted. Products are visible only through a
//   visible project, and the company context only through a visible product. Scoping runs before any traversal, count or layout,
//   and the reader output carries no provenance, no supersede pointers and no id the reader cannot see.
// - Curated records are append-only: a correction supersedes a record, a retraction withdraws one. Provider facts are never edited.
import { UUID } from '../evidence/evidence.types';

export type AssociationStatus = 'verified' | 'unresolved' | 'ambiguous';
export type SourceProvider = 'github' | 'jira' | 'confluence';

/** Same rule as `projects.key` (0003_evidence.sql). */
export const KEY = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const PATH_MAX = 1024;
/** Only repository sources have paths; Jira and Confluence sources are mapped whole. */
const SUBPATH_PROVIDERS: ReadonlySet<SourceProvider> = new Set(['github']);

export interface CompanyContext {
  readonly id: string;
  readonly name: string;
}

/** A personal workspace has no company; the company context lives here only, never on a product. */
export interface WorkspaceIdentity {
  readonly id: string;
  readonly company: CompanyContext | null;
}

export interface ProductIdentity {
  readonly id: string;
  readonly workspaceId: string;
  readonly key: string;
  readonly name: string;
}

/** A `projects` row. */
export interface ProjectIdentity {
  readonly id: string;
  readonly workspaceId: string;
  readonly key: string;
  readonly name: string;
}

/** A `sources` row: provider facts, never edited here. `externalRef` is stored lower-case. */
export interface SourceIdentity {
  readonly id: string;
  readonly workspaceId: string;
  readonly provider: SourceProvider;
  readonly externalRef: string;
}

export interface Provenance {
  /** 'schema': derived from `sources.project_id`; 'curated': recorded by a person. */
  readonly origin: 'schema' | 'curated';
  readonly by: string | null;
  readonly at: string | null;
  /** Why the record has its status. For reviewers and audit; never returned to a reader. */
  readonly basis: string;
}

interface CuratedRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly status: AssociationStatus;
  readonly provenance: Provenance;
  /** The record this one corrects or retracts. */
  readonly supersedes: string | null;
  /** true: this record withdraws `supersedes` and asserts nothing. */
  readonly retract: boolean;
}

export interface ProductMembership extends CuratedRecord {
  readonly productId: string;
  readonly projectId: string;
}

export interface RepositoryMapping extends CuratedRecord {
  readonly projectId: string;
  readonly sourceId: string;
  /** '' is the whole source; otherwise a relative path such as `apps/web` (case-sensitive). */
  readonly path: string;
}

export interface ProductMap {
  readonly workspace: WorkspaceIdentity;
  readonly products: readonly ProductIdentity[];
  readonly projects: readonly ProjectIdentity[];
  readonly sources: readonly SourceIdentity[];
  readonly memberships: readonly ProductMembership[];
  readonly mappings: readonly RepositoryMapping[];
}

export type MapIssueCode =
  | 'invalid_id'
  | 'duplicate_id'
  | 'invalid_key'
  | 'duplicate_key'
  | 'invalid_source_ref'
  | 'duplicate_source_ref'
  | 'foreign_workspace'
  | 'unknown_reference'
  | 'invalid_path'
  | 'subpath_not_supported'
  | 'dangling_supersedes'
  | 'supersede_fork'
  | 'supersede_cycle'
  | 'correction_changes_subject'
  | 'retract_without_target'
  | 'duplicate_association'
  | 'path_case_collision'
  | 'multiple_products';

export interface MapIssue {
  readonly code: MapIssueCode;
  readonly id: string;
}

// ---- Paths -----------------------------------------------------------------------------------------

/** A path is accepted as written or rejected; it is never normalized into another path. */
export function isValidPath(path: string): boolean {
  if (path === '') return true;
  if (path.length > PATH_MAX || /[\\\0]/.test(path)) return false;
  return path.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
}

/** Coverage is by whole segments: `apps/web` covers `apps/web/src`, never `apps/webhooks`. */
export function pathCovers(mapped: string, path: string): boolean {
  return mapped === '' || path === mapped || path.startsWith(`${mapped}/`);
}

// ---- Adapter from the current schema ---------------------------------------------------------------

/** Each existing source's home project (`sources.project_id`) as a verified whole-source mapping. */
export function mappingsFromSchema(rows: readonly { readonly sourceId: string; readonly projectId: string; readonly workspaceId: string }[]): RepositoryMapping[] {
  return rows.map((r) => ({
    id: `schema:${r.sourceId}`,
    workspaceId: r.workspaceId,
    projectId: r.projectId,
    sourceId: r.sourceId,
    path: '',
    status: 'verified',
    provenance: { origin: 'schema', by: null, at: null, basis: 'sources.project_id' },
    supersedes: null,
    retract: false,
  }));
}

// ---- Curator path: structural validation over the whole map ----------------------------------------

/** The records in force: not superseded by any other record, and not retractions. Assumes a valid chain. */
export function effective<T extends CuratedRecord>(records: readonly T[]): T[] {
  const superseded = new Set(records.flatMap((r) => (r.supersedes ? [r.supersedes] : [])));
  return records.filter((r) => !r.retract && !superseded.has(r.id));
}

/**
 * A correction or retraction keeps the subject of the record it replaces (the same project and source, or the same product and
 * project), so a whole chain sits inside one reader scope. Moving a link is a retraction plus a new record, never a correction.
 */
function chainIssues<T extends CuratedRecord>(records: readonly T[], subject: (r: T) => string): MapIssue[] {
  const byId = new Map(records.map((r) => [r.id, r]));
  const issues: MapIssue[] = [];
  const targets = new Map<string, number>();
  for (const r of records) {
    if (r.retract && !r.supersedes) issues.push({ code: 'retract_without_target', id: r.id });
    if (!r.supersedes) continue;
    const target = byId.get(r.supersedes);
    if (!target) issues.push({ code: 'dangling_supersedes', id: r.id });
    else if (subject(target) !== subject(r)) issues.push({ code: 'correction_changes_subject', id: r.id });
    targets.set(r.supersedes, (targets.get(r.supersedes) ?? 0) + 1);
  }
  for (const [target, n] of targets) if (n > 1) issues.push({ code: 'supersede_fork', id: target });
  for (const r of records) {
    const seen = new Set<string>([r.id]);
    for (let next = r.supersedes; next; next = byId.get(next)?.supersedes ?? null) {
      if (seen.has(next)) {
        issues.push({ code: 'supersede_cycle', id: r.id });
        break;
      }
      seen.add(next);
    }
  }
  return issues;
}

function entityIssues(map: ProductMap): MapIssue[] {
  const issues: MapIssue[] = [];
  const ws = map.workspace.id;
  const all = [...map.products, ...map.projects, ...map.sources, ...map.memberships, ...map.mappings];
  const seen = new Set<string>();
  for (const e of [map.workspace, ...all]) {
    const schemaId = e.id.startsWith('schema:') && UUID.test(e.id.slice('schema:'.length));
    if (!UUID.test(e.id) && !schemaId) issues.push({ code: 'invalid_id', id: e.id });
    if (seen.has(e.id)) issues.push({ code: 'duplicate_id', id: e.id });
    seen.add(e.id);
  }
  for (const e of all) if (e.workspaceId !== ws) issues.push({ code: 'foreign_workspace', id: e.id });
  // Same rules as `sources` (0003_evidence.sql): a non-empty lower-case ref, unique per provider.
  const refs = new Set<string>();
  for (const s of map.sources) {
    if (s.externalRef === '' || s.externalRef.length > 300 || s.externalRef !== s.externalRef.toLowerCase()) issues.push({ code: 'invalid_source_ref', id: s.id });
    const ref = `${s.provider}|${s.externalRef}`;
    if (refs.has(ref)) issues.push({ code: 'duplicate_source_ref', id: s.id });
    refs.add(ref);
  }
  for (const group of [map.products, map.projects]) {
    const keys = new Set<string>();
    for (const e of group) {
      if (!KEY.test(e.key)) issues.push({ code: 'invalid_key', id: e.id });
      if (keys.has(e.key)) issues.push({ code: 'duplicate_key', id: e.id });
      keys.add(e.key);
    }
  }
  return issues;
}

function referenceIssues(map: ProductMap): MapIssue[] {
  const issues: MapIssue[] = [];
  const products = new Set(map.products.map((p) => p.id));
  const projects = new Set(map.projects.map((p) => p.id));
  const sources = new Map(map.sources.map((s) => [s.id, s]));
  for (const m of map.memberships) if (!m.retract && (!products.has(m.productId) || !projects.has(m.projectId))) issues.push({ code: 'unknown_reference', id: m.id });
  for (const m of map.mappings) {
    if (m.retract) continue;
    const source = sources.get(m.sourceId);
    if (!source || !projects.has(m.projectId)) issues.push({ code: 'unknown_reference', id: m.id });
    if (!isValidPath(m.path)) issues.push({ code: 'invalid_path', id: m.id });
    else if (m.path !== '' && source && !SUBPATH_PROVIDERS.has(source.provider)) issues.push({ code: 'subpath_not_supported', id: m.id });
  }
  return issues;
}

function associationIssues(map: ProductMap): MapIssue[] {
  const issues: MapIssue[] = [];
  const mappingKeys = new Set<string>();
  const folded = new Map<string, string[]>();
  for (const m of effective(map.mappings)) {
    const key = `${m.projectId}|${m.sourceId}|${m.path}`;
    if (mappingKeys.has(key)) issues.push({ code: 'duplicate_association', id: m.id });
    mappingKeys.add(key);
    // Paths are case-sensitive, so `Apps/Web` and `apps/web` would be two places. Two such records are a curation error to fix,
    // never a guess about which one was meant.
    // Also a path that covers another only when case is ignored (`Apps` beside `apps/web`).
    const lower = m.path.toLowerCase();
    const collides = (folded.get(m.sourceId) ?? []).some(
      (o) => (pathCovers(o.toLowerCase(), lower) && !pathCovers(o, m.path)) || (pathCovers(lower, o.toLowerCase()) && !pathCovers(m.path, o)),
    );
    if (collides) issues.push({ code: 'path_case_collision', id: m.id });
    folded.set(m.sourceId, [...(folded.get(m.sourceId) ?? []), m.path]);
  }
  const productOf = new Map<string, string>();
  for (const m of effective(map.memberships).filter((x) => x.status === 'verified')) {
    const prior = productOf.get(m.projectId);
    if (prior === m.productId) issues.push({ code: 'duplicate_association', id: m.id });
    else if (prior !== undefined) issues.push({ code: 'multiple_products', id: m.id });
    productOf.set(m.projectId, m.productId);
  }
  return issues;
}

/** Every structural problem of the whole map, for the person curating it. Empty means the map is usable. */
export function validateMap(map: ProductMap): MapIssue[] {
  // Per kind: a mapping can never correct or retract a membership, or the reverse (it reads as dangling).
  const chain = [...chainIssues(map.memberships, (m) => `${m.productId}|${m.projectId}`), ...chainIssues(map.mappings, (m) => `${m.projectId}|${m.sourceId}`)];
  // Without a sound chain the records in force are undefined, so associations are not judged on top of it.
  return [...entityIssues(map), ...referenceIssues(map), ...chain, ...(chain.length ? [] : associationIssues(map))];
}

// ---- Reader path: scope first, then derive ---------------------------------------------------------

export interface ReaderScope {
  readonly workspaceId: string;
  /** Projects the reader may see, by the existing PROJECT_VISIBLE rule. */
  readonly visibleProjectIds: ReadonlySet<string>;
  /** Sources the reader holds an active (unrevoked) grant on. */
  readonly grantedSourceIds: ReadonlySet<string>;
}

export interface VisibleLocation {
  readonly sourceId: string;
  readonly provider: SourceProvider;
  readonly externalRef: string;
  /** Sorted; '' is the whole source. */
  readonly paths: readonly string[];
}

export interface VisibleCandidate {
  readonly sourceId: string;
  readonly path: string;
  readonly status: Exclude<AssociationStatus, 'verified'>;
}

export interface VisibleProject {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  /** null: no verified visible product. Never derived from the project's name. */
  readonly productId: string | null;
  /** Repository sources (github) only; `topology` counts these. */
  readonly repositories: readonly VisibleLocation[];
  /** Verified non-repository sources (Jira, Confluence): linked, never counted as repositories. */
  readonly otherSources: readonly VisibleLocation[];
  readonly topology: 'none' | 'single-repo' | 'multi-repo';
  /** Recorded candidates that are not identities: shown, never traversed or counted as repositories. */
  readonly candidates: readonly VisibleCandidate[];
}

export interface VisibleSource {
  readonly id: string;
  readonly provider: SourceProvider;
  readonly externalRef: string;
  readonly projects: readonly { readonly projectId: string; readonly path: string }[];
  /**
   * unmapped: no visible project; single-project: one; monorepo: several projects on disjoint subpaths; shared: several projects
   * whose mappings overlap (the whole source, or one path inside another).
   */
  readonly layout: 'unmapped' | 'single-project' | 'monorepo' | 'shared';
}

export interface VisibleProduct {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly projectIds: readonly string[];
}

export type VisibleMap =
  | {
      readonly state: 'ok';
      readonly company: CompanyContext | null;
      readonly products: readonly VisibleProduct[];
      readonly projects: readonly VisibleProject[];
      readonly sources: readonly VisibleSource[];
    }
  /**
   * Another workspace's map, or records inside the reader's scope that do not hold together: nothing is shown rather than a partial
   * or guessed view. One reason for both, so the result does not tell them apart.
   */
  | { readonly state: 'error'; readonly reason: 'unavailable' };

const byKey = <T extends { readonly key: string; readonly id: string }>(a: T, b: T) => a.key.localeCompare(b.key) || a.id.localeCompare(b.id);
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function sourceLayout(entries: readonly { projectId: string; path: string }[]): VisibleSource['layout'] {
  const projects = new Set(entries.map((e) => e.projectId));
  if (projects.size === 0) return 'unmapped';
  if (projects.size === 1) return 'single-project';
  const overlaps = entries.some((a) => entries.some((b) => a.projectId !== b.projectId && pathCovers(a.path, b.path)));
  return overlaps ? 'shared' : 'monorepo';
}

/**
 * The scope the existing rules give a reader: granted sources are the active grants, and a project is visible exactly when one of
 * its home sources (`sources.project_id`) is granted, as PROJECT_VISIBLE decides in SQL. A curated mapping never adds to either set.
 */
export function readerScope(
  workspaceId: string,
  homeSources: readonly { readonly sourceId: string; readonly projectId: string; readonly workspaceId: string }[],
  activeGrants: ReadonlySet<string>,
): ReaderScope {
  // Rows of another workspace never count, even if a caller passes them.
  const own = homeSources.filter((h) => h.workspaceId === workspaceId && activeGrants.has(h.sourceId));
  return { workspaceId, visibleProjectIds: new Set(own.map((h) => h.projectId)), grantedSourceIds: new Set(own.map((h) => h.sourceId)) };
}

/** The records one reader's scope holds: visible projects, granted sources, and only the records whose subject is inside both. */
function cut(map: ProductMap, scope: ReaderScope): ProductMap {
  const projects = map.projects.filter((p) => scope.visibleProjectIds.has(p.id));
  const projectIds = new Set(projects.map((p) => p.id));
  const memberships = map.memberships.filter((m) => projectIds.has(m.projectId));
  const productIds = new Set(memberships.map((m) => m.productId));
  return {
    workspace: map.workspace,
    products: map.products.filter((p) => productIds.has(p.id)),
    projects,
    sources: map.sources.filter((s) => scope.grantedSourceIds.has(s.id)),
    memberships,
    mappings: map.mappings.filter((m) => projectIds.has(m.projectId) && scope.grantedSourceIds.has(m.sourceId)),
  };
}

/**
 * The map as one reader may see it. Records are first cut to the reader's visible projects and granted sources, the cut alone is
 * validated, and everything (product membership, topology, layout, candidates) is derived from it. A hidden project or an
 * ungranted source, valid or not, changes nothing in the result. The full map is validated on the curator path (validateMap).
 */
export function scopeMap(map: ProductMap, scope: ReaderScope): VisibleMap {
  if (map.workspace.id !== scope.workspaceId) return { state: 'error', reason: 'unavailable' };
  const scoped = cut(map, scope);
  if (validateMap(scoped).length > 0) return { state: 'error', reason: 'unavailable' };
  const projects = scoped.projects;
  const sources = new Map(scoped.sources.map((s) => [s.id, s]));
  const mappings = effective(scoped.mappings);
  const verified = mappings.filter((m) => m.status === 'verified');
  const productOf = new Map(effective(scoped.memberships).filter((m) => m.status === 'verified').map((m) => [m.projectId, m.productId]));
  const products = scoped.products
    .map((p) => ({ id: p.id, key: p.key, name: p.name, projectIds: projects.filter((x) => productOf.get(x.id) === p.id).sort(byKey).map((x) => x.id) }))
    .filter((p) => p.projectIds.length > 0)
    .sort(byKey);
  return {
    state: 'ok',
    company: products.length > 0 ? map.workspace.company : null,
    products,
    projects: [...projects].sort(byKey).map((p) => visibleProject(p, verified, mappings, sources, productOf)),
    sources: [...sources.values()]
      .sort((a, b) => cmp(a.externalRef, b.externalRef) || cmp(a.id, b.id))
      .map((s) => {
        const entries = verified.filter((m) => m.sourceId === s.id).map((m) => ({ projectId: m.projectId, path: m.path }));
        entries.sort((a, b) => cmp(a.projectId, b.projectId) || cmp(a.path, b.path));
        return { id: s.id, provider: s.provider, externalRef: s.externalRef, projects: entries, layout: sourceLayout(entries) };
      }),
  };
}

function visibleProject(
  p: ProjectIdentity,
  verified: readonly RepositoryMapping[],
  mappings: readonly RepositoryMapping[],
  sources: ReadonlyMap<string, SourceIdentity>,
  productOf: ReadonlyMap<string, string>,
): VisibleProject {
  const own = verified.filter((m) => m.projectId === p.id);
  const linked = [...new Set(own.map((m) => m.sourceId))]
    .map((id) => sources.get(id)!)
    .sort((a, b) => cmp(a.externalRef, b.externalRef) || cmp(a.id, b.id))
    .map((s) => ({ sourceId: s.id, provider: s.provider, externalRef: s.externalRef, paths: own.filter((m) => m.sourceId === s.id).map((m) => m.path).sort(cmp) }));
  // Only repository providers are repositories; a Jira or Confluence source is linked context, never counted in the topology.
  const repositories = linked.filter((l) => SUBPATH_PROVIDERS.has(l.provider));
  const otherSources = linked.filter((l) => !SUBPATH_PROVIDERS.has(l.provider));
  const candidates = mappings
    .filter((m): m is RepositoryMapping & { status: VisibleCandidate['status'] } => m.projectId === p.id && m.status !== 'verified')
    .map((m) => ({ sourceId: m.sourceId, path: m.path, status: m.status }))
    .sort((a, b) => cmp(a.sourceId, b.sourceId) || cmp(a.path, b.path));
  const topology = repositories.length === 0 ? 'none' : repositories.length === 1 ? 'single-repo' : 'multi-repo';
  return { id: p.id, key: p.key, name: p.name, productId: productOf.get(p.id) ?? null, repositories, otherSources, topology, candidates };
}

// ---- Lookups over a scoped view (the BACK-85 Resolution vocabulary) --------------------------------

/**
 * The visible source a provider reference names. Exact match on provider and the stored lower-case ref only: a project or product
 * whose name resembles the repository is never a match. Anything not visible is 'foreign', the same as a reference that never existed.
 */
export function resolveSource(view: VisibleMap, provider: SourceProvider, externalRef: string): { kind: 'verified'; id: string } | { kind: 'foreign' } {
  if (view.state !== 'ok') return { kind: 'foreign' };
  const ref = externalRef.toLowerCase();
  const hit = view.sources.find((s) => s.provider === provider && s.externalRef === ref);
  return hit ? { kind: 'verified', id: hit.id } : { kind: 'foreign' };
}

export type LocationResolution =
  | { readonly kind: 'mapped'; readonly projectIds: readonly string[] }
  | { readonly kind: 'unmapped' }
  | { readonly kind: 'invalid_path' }
  | { readonly kind: 'foreign' };

/**
 * The visible projects a path of a visible source belongs to. Several projects is a legitimate many-to-many, not a conflict: no
 * deepest-mapping-wins rule picks one of them.
 */
export function resolveLocation(view: VisibleMap, sourceId: string, path: string): LocationResolution {
  if (view.state !== 'ok') return { kind: 'foreign' };
  const source = view.sources.find((s) => s.id === sourceId);
  if (!source) return { kind: 'foreign' };
  if (!isValidPath(path)) return { kind: 'invalid_path' };
  const projectIds = [...new Set(source.projects.filter((e) => pathCovers(e.path, path)).map((e) => e.projectId))].sort(cmp);
  return projectIds.length > 0 ? { kind: 'mapped', projectIds } : { kind: 'unmapped' };
}

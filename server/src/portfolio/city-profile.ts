// LI-A03 (BACK-230, N01 / W03-D02): the Living City architectural profile, projected from one reader's scoped identity.
// Pure and deterministic: no database, no I/O, no provider access, no route. Its only input is the `scopeMap` output of
// product-map.ts (LI-A02), so it can never see more than that reader may see.
//
// Vocabulary (W03-D02, REM-D02): city = authorized portfolio; building = product; district = documented group; floor = known
// component; bridge = evidenced link. Satellites (contextual missions) have no identity record yet and are not projected.
//
// Rules (BACK-230 acceptance, EV-01, EP-04, AJ-07):
// - Nothing is inferred from a name. Names are carried for display only; every relation comes from a verified id record.
// - Anything unresolved is Unknown, never guessed: a project without a verified product, a granted source that no placed floor
//   holds, and every unresolved or ambiguous candidate land in `unknown`. No group record exists yet, so every district is 'unknown'.
// - Scope first: the input is already cut to the reader, so a hidden project or ungranted source cannot change any count, order or
//   text here. An unavailable view yields an unavailable city, never a partial one.
// - Form never encodes health or value. The profile holds identity and structure only: no health status, score, activity or size metric.
// - Same input, byte-identical output: every list is sorted by code-unit order on keys and ids, never by locale or by a name.
import { pathCovers, type CompanyContext, type VisibleLocation, type VisibleMap, type VisibleProject } from './product-map';

export interface Floor {
  readonly projectId: string;
  readonly key: string;
  readonly name: string;
  readonly topology: VisibleProject['topology'];
  /** Verified repository locations of this component, sorted by source id. */
  readonly repositories: readonly VisibleLocation[];
  /** Verified non-repository sources (Jira, Confluence): linked context, never bridge evidence. Sorted by source id. */
  readonly linkedSources: readonly VisibleLocation[];
}

export interface Building {
  readonly productId: string;
  readonly key: string;
  readonly name: string;
  /** No documented group record exists yet (BACK-138 Q3), and a group is never guessed from names or keys. */
  readonly district: 'unknown';
  /** Sorted by project key, then id. */
  readonly floors: readonly Floor[];
}

/**
 * Two buildings whose verified mappings overlap inside the same repository source (the whole source, or one path inside the
 * other). Disjoint subtrees of one monorepo are neighbours, not a link. `productIds` is an ordered pair; `sourceIds` is the evidence.
 */
export interface Bridge {
  readonly productIds: readonly [string, string];
  readonly sourceIds: readonly string[];
}

export interface UnknownStructure {
  /** Visible projects with no verified product: not placed in any building. */
  readonly projects: readonly { readonly projectId: string; readonly key: string; readonly name: string }[];
  /** Granted sources that no placed floor holds: unmapped, or mapped only to projects with no verified product. */
  readonly sources: readonly { readonly sourceId: string; readonly provider: string; readonly externalRef: string }[];
  /** Recorded candidates that are not identities. */
  readonly locations: readonly { readonly projectId: string; readonly sourceId: string; readonly path: string; readonly status: 'unresolved' | 'ambiguous' }[];
}

export type CityProfile =
  | {
      readonly state: 'ok';
      readonly company: CompanyContext | null;
      readonly buildings: readonly Building[];
      readonly bridges: readonly Bridge[];
      readonly unknown: UnknownStructure;
    }
  | { readonly state: 'unavailable' };

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byKey = (a: { key: string; id: string }, b: { key: string; id: string }) => cmp(a.key, b.key) || cmp(a.id, b.id);
const bySource = (a: { sourceId: string }, b: { sourceId: string }) => cmp(a.sourceId, b.sourceId);

/**
 * A view that does not hold together shows nothing (never a partial or guessed city): ids are unique, a product lists exactly the
 * projects whose verified product it is, and every location names a source in the reader's view.
 */
function holdsTogether(view: Extract<VisibleMap, { state: 'ok' }>): boolean {
  const unique = (ids: readonly string[]) => new Set(ids).size === ids.length;
  const listed = view.products.flatMap((p) => p.projectIds);
  const ids = [view.products.map((p) => p.id), view.projects.map((p) => p.id), view.sources.map((s) => s.id), listed];
  if (!ids.every(unique)) return false;
  const projects = new Set(view.projects.map((p) => p.id));
  const sources = new Set(view.sources.map((s) => s.id));
  const productOf = new Map(view.products.flatMap((p) => p.projectIds.map((id) => [id, p.id] as const)));
  return (
    listed.every((id) => projects.has(id)) &&
    view.projects.every(
      (p) => (productOf.get(p.id) ?? null) === p.productId && [...p.repositories, ...p.otherSources, ...p.candidates].every((l) => sources.has(l.sourceId)),
    )
  );
}

/** The city one reader may see, projected from that reader's scoped identity view and nothing else. */
export function cityProfile(view: VisibleMap): CityProfile {
  if (view.state !== 'ok') return { state: 'unavailable' };
  if (!holdsTogether(view)) return { state: 'unavailable' };
  const projectById = new Map(view.projects.map((p) => [p.id, p]));
  // Once the view holds together, the listed projects are exactly the ones placed on a floor.
  const listed = new Set(view.products.flatMap((p) => p.projectIds));

  const buildings: Building[] = [...view.products]
    .sort(byKey)
    .map((product) => ({
      productId: product.id,
      key: product.key,
      name: product.name,
      district: 'unknown' as const,
      floors: product.projectIds
        .map((id) => projectById.get(id)!)
        .sort(byKey)
        .map((p) => ({
          projectId: p.id,
          key: p.key,
          name: p.name,
          topology: p.topology,
          repositories: [...p.repositories].sort(bySource),
          linkedSources: [...p.otherSources].sort(bySource),
        })),
    }))
    .filter((b) => b.floors.length > 0);

  // A bridge needs evidence: two buildings whose verified paths overlap in one repository source.
  const located = new Map<string, { productId: string; path: string }[]>();
  for (const b of buildings)
    for (const f of b.floors)
      for (const r of f.repositories) {
        let list = located.get(r.sourceId);
        if (!list) located.set(r.sourceId, (list = []));
        for (const path of r.paths) list.push({ productId: b.productId, path });
      }
  const evidence = new Map<string, { pair: [string, string]; sources: Set<string> }>();
  for (const [sourceId, entries] of located)
    for (const a of entries)
      for (const b of entries) {
        if (cmp(a.productId, b.productId) >= 0 || !(pathCovers(a.path, b.path) || pathCovers(b.path, a.path))) continue;
        const key = JSON.stringify([a.productId, b.productId]);
        const entry = evidence.get(key) ?? { pair: [a.productId, b.productId], sources: new Set<string>() };
        entry.sources.add(sourceId);
        evidence.set(key, entry);
      }
  const bridges: Bridge[] = [...evidence.values()]
    .map((e) => ({ productIds: e.pair, sourceIds: [...e.sources].sort(cmp) }))
    .sort((a, b) => cmp(a.productIds[0], b.productIds[0]) || cmp(a.productIds[1], b.productIds[1]));

  const held = new Set(buildings.flatMap((b) => b.floors.flatMap((f) => [...f.repositories, ...f.linkedSources].map((l) => l.sourceId))));
  const unknown: UnknownStructure = {
    projects: view.projects
      .filter((p) => !listed.has(p.id))
      .sort(byKey)
      .map((p) => ({ projectId: p.id, key: p.key, name: p.name })),
    sources: view.sources
      .filter((s) => !held.has(s.id))
      .map((s) => ({ sourceId: s.id, provider: s.provider, externalRef: s.externalRef }))
      .sort(bySource),
    locations: view.projects
      .flatMap((p) => p.candidates.map((c) => ({ projectId: p.id, sourceId: c.sourceId, path: c.path, status: c.status })))
      .sort((a, b) => cmp(a.projectId, b.projectId) || cmp(a.sourceId, b.sourceId) || cmp(a.path, b.path)),
  };

  return { state: 'ok', company: buildings.length > 0 ? view.company : null, buildings, bridges, unknown };
}

// BACK-230 item 2a: the Living City as the screen's one data shape, read from the server's GET /portfolio/city (live) or derived from
// the committed fixture (demo). Pure. The list-first screen and the 2b scene draw from this same value, so the city and the list
// can only agree: `cityFacts` is the one enumeration of what a reader may be told, and both are checked against it.
//
// Rules (BACK-230 acceptance, EP-04, AJ-02, AJ-07):
// - A live body that is not exactly the documented form is `unreadable`, never a partial city. `capped` and `unavailable` carry no
//   city at all: the server sends none, and nothing here builds one.
// - Nothing is inferred from a name. Every relation is an id the answer holds, and a bridge or floor that names an id the answer does
//   not hold makes the whole answer unreadable.
// - Form never encodes health or value: order is the server's (code-unit order on keys and ids), the demo derivation sorts the same
//   way, and no field here holds a state, score, count of activity or size.
// - Hidden equals missing: everything shown, counted or announced comes from this value, which holds only what the reader was sent.
import type { World } from '../contract/world';

export type CityProvider = 'github' | 'jira' | 'confluence';
export type CityTopology = 'none' | 'single-repo' | 'multi-repo';

export interface CityLocation {
  readonly sourceId: string;
  readonly provider: CityProvider;
  readonly externalRef: string;
  /** '' is the whole source. */
  readonly paths: readonly string[];
}

export interface CityFloor {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly topology: CityTopology;
  readonly repositories: readonly CityLocation[];
  readonly linkedSources: readonly CityLocation[];
}

export interface CityBuilding {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  /** No documented group record exists yet: every district is Unknown, never guessed. */
  readonly district: 'unknown';
  readonly floors: readonly CityFloor[];
}

export interface CityBridge {
  readonly productIds: readonly [string, string];
  readonly sourceIds: readonly string[];
}

export interface CityUnknown {
  readonly projects: readonly { readonly id: string; readonly key: string; readonly name: string }[];
  readonly sources: readonly { readonly id: string; readonly provider: string; readonly externalRef: string }[];
  readonly locations: readonly { readonly projectId: string; readonly sourceId: string; readonly path: string; readonly status: 'unresolved' | 'ambiguous' }[];
}

export type CityView =
  | {
      readonly state: 'ok';
      readonly origin: 'demo' | 'live';
      /** The server's project limit, so the screen can say what "all" means. null for the fixture. */
      readonly limit: number | null;
      readonly company: string | null;
      readonly buildings: readonly CityBuilding[];
      readonly bridges: readonly CityBridge[];
      readonly unknown: CityUnknown;
    }
  | { readonly state: 'capped'; readonly limit: number }
  | { readonly state: 'unavailable' }
  | { readonly state: 'unreadable' };

type Ok = Extract<CityView, { state: 'ok' }>;

const MAX_ITEMS = 1000;
const MAX_TEXT = 1024;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

class Unreadable extends Error {}
const bad = (): never => {
  throw new Unreadable();
};

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : bad());
const list = (v: unknown): readonly unknown[] => (Array.isArray(v) && v.length <= MAX_ITEMS ? v : bad());
const text = (v: unknown, empty = false): string => (typeof v === 'string' && v.length <= MAX_TEXT && (empty || v.trim() !== '') ? v : bad());
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T => (allowed.find((a) => a === v) ?? bad());

const PROVIDERS: readonly CityProvider[] = ['github', 'jira', 'confluence'];
const TOPOLOGIES: readonly CityTopology[] = ['none', 'single-repo', 'multi-repo'];

function location(v: unknown): CityLocation {
  const o = obj(v);
  return {
    sourceId: text(o.sourceId),
    provider: oneOf(o.provider, PROVIDERS),
    externalRef: text(o.externalRef),
    paths: list(o.paths).map((p) => text(p, true)),
  };
}

function unique(ids: readonly string[]): boolean {
  return new Set(ids).size === ids.length;
}

/** The server's answer as a CityView. Anything but the documented form is `unreadable`; nothing is repaired or guessed. */
export function cityViewFor(body: unknown): CityView {
  try {
    const o = obj(body);
    const state = oneOf(o.state, ['ok', 'capped', 'unavailable'] as const);
    if (state === 'unavailable') return { state };
    const limit = o.limit;
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100000) return bad();
    if (state === 'capped') return { state, limit };

    const company = o.company === null ? null : text(obj(o.company).name);
    const buildings: CityBuilding[] = list(o.buildings).map((b) => {
      const x = obj(b);
      oneOf(x.district, ['unknown'] as const);
      return {
        id: text(x.productId),
        key: text(x.key),
        name: text(x.name),
        district: 'unknown' as const,
        floors: list(x.floors).map((f) => {
          const y = obj(f);
          return {
            id: text(y.projectId),
            key: text(y.key),
            name: text(y.name),
            topology: oneOf(y.topology, TOPOLOGIES),
            repositories: list(y.repositories).map(location),
            linkedSources: list(y.linkedSources).map(location),
          };
        }),
      };
    });
    const buildingIds = new Set(buildings.map((b) => b.id));
    const bridges: CityBridge[] = list(o.bridges).map((b) => {
      const x = obj(b);
      const pair = list(x.productIds).map((p) => text(p));
      const sourceIds = list(x.sourceIds).map((s) => text(s));
      // A bridge is evidence between two buildings this answer holds, and has at least one source: nothing else is a bridge.
      if (pair.length !== 2 || pair[0] === pair[1] || !buildingIds.has(pair[0]!) || !buildingIds.has(pair[1]!) || sourceIds.length === 0) return bad();
      return { productIds: [pair[0]!, pair[1]!] as const, sourceIds };
    });
    const u = obj(o.unknown);
    const unknown: CityUnknown = {
      projects: list(u.projects).map((p) => {
        const x = obj(p);
        return { id: text(x.projectId), key: text(x.key), name: text(x.name) };
      }),
      sources: list(u.sources).map((s) => {
        const x = obj(s);
        return { id: text(x.sourceId), provider: text(x.provider), externalRef: text(x.externalRef) };
      }),
      locations: list(u.locations).map((l) => {
        const x = obj(l);
        return { projectId: text(x.projectId), sourceId: text(x.sourceId), path: text(x.path, true), status: oneOf(x.status, ['unresolved', 'ambiguous'] as const) };
      }),
    };
    const floorIds = buildings.flatMap((b) => b.floors.map((f) => f.id));
    if (!unique([...buildings.map((b) => b.id)]) || !unique(floorIds)) return bad();
    // A project is in a building or in Unknown, never both.
    if (unknown.projects.some((p) => floorIds.includes(p.id))) return bad();
    return { state: 'ok', origin: 'live', limit, company, buildings, bridges, unknown };
  } catch (e) {
    if (e instanceof Unreadable) return { state: 'unreadable' };
    throw e;
  }
}

/**
 * The demo city: the committed fixture, as the same shape. One building per fixture product and one floor per component it holds,
 * in code-unit order of the ids, so order tells nothing about health. The fixture records no repository, no documented group and no
 * cross-product evidence, so there is no repository, every district is Unknown and there is no bridge. Never mixed with a live answer.
 */
export function cityViewFromWorld(world: World): Ok {
  const buildings: CityBuilding[] = [...world.projects]
    .sort((a, b) => cmp(a.id, b.id))
    .map((p) => ({
      id: p.id,
      key: p.id,
      name: p.name,
      district: 'unknown' as const,
      floors: [...p.components]
        .sort((a, b) => cmp(a.id, b.id))
        .map((c) => ({ id: `${p.id}/${c.id}`, key: c.id, name: c.name, topology: 'none' as const, repositories: [], linkedSources: [] })),
    }));
  return { state: 'ok', origin: 'demo', limit: null, company: null, buildings, bridges: [], unknown: { projects: [], sources: [], locations: [] } };
}

/**
 * Every fact the city tells a reader, one string each, in the order they are shown. The list screen and the scene each derive this
 * from what they draw and are compared with it (AJ-02): same data, same facts. Empty for a state that carries no city.
 */
export function cityFacts(view: CityView): readonly string[] {
  if (view.state !== 'ok') return [];
  const facts: string[] = [];
  if (view.company) facts.push(`company:${view.company}`);
  for (const b of view.buildings) {
    facts.push(`building:${b.id}`, `district:${b.id}:unknown`);
    for (const f of b.floors) {
      facts.push(`floor:${b.id}/${f.id}`);
      for (const r of f.repositories) facts.push(`repository:${f.id}:${r.sourceId}:${[...r.paths].join('|')}`);
      for (const s of f.linkedSources) facts.push(`linked:${f.id}:${s.sourceId}`);
    }
  }
  for (const b of view.bridges) facts.push(`bridge:${b.productIds[0]}|${b.productIds[1]}:${b.sourceIds.join(',')}`);
  for (const p of view.unknown.projects) facts.push(`unknown-project:${p.id}`);
  for (const s of view.unknown.sources) facts.push(`unknown-source:${s.id}`);
  for (const l of view.unknown.locations) facts.push(`unknown-location:${l.projectId}:${l.sourceId}:${l.path}:${l.status}`);
  return facts;
}

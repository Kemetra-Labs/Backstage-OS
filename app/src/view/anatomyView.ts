// Workspace Anatomy, first slice: one building of the Living City as a page of its own. Pure, and a strict subset of the city: it is cut
// from the same CityView the Living City draws, so it can only say what the city already says about this product, never more.
//
// Rules (EP-04, AJ-02, AJ-07), the same as the city's:
// - Nothing is inferred from a name. A product that the answer does not hold is `null`, which the screen says in words, never an empty
//   anatomy and never a guess. Hidden equals missing.
// - Form never encodes health, activity or value: order is the city's, and nothing here holds a state, a score or a size.
// - A bridge is listed only for this product, with the other product and the evidence it holds. The district is Unknown until a
//   documented group record exists.
import type { CityBridge, CityBuilding, CityView } from './cityView';

type Ok = Extract<CityView, { state: 'ok' }>;

export interface AnatomyBridge {
  readonly other: { readonly id: string; readonly name: string };
  readonly sourceIds: readonly string[];
  readonly bridge: CityBridge;
}

export interface AnatomyView {
  readonly origin: 'demo' | 'live';
  readonly building: CityBuilding;
  readonly bridges: readonly AnatomyBridge[];
  /** The repository reference of every source the building's floors or bridges name, so evidence is shown as the repository, not an id. */
  readonly refOf: ReadonlyMap<string, string>;
  readonly counts: { readonly floors: number; readonly repositories: number; readonly linkedSources: number; readonly bridges: number };
}

/** The anatomy of one product in this city, or null when the answer holds no such product. */
export function anatomyFor(city: Ok, productId: string): AnatomyView | null {
  const building = city.buildings.find((b) => b.id === productId);
  if (!building) return null;
  const nameOf = new Map(city.buildings.map((b) => [b.id, b.name] as const));
  const bridges: AnatomyBridge[] = [];
  for (const bridge of city.bridges) {
    const [a, b] = bridge.productIds;
    if (a !== productId && b !== productId) continue;
    const otherId = a === productId ? b : a;
    bridges.push({ other: { id: otherId, name: nameOf.get(otherId) ?? '' }, sourceIds: bridge.sourceIds, bridge });
  }
  const refOf = new Map(city.buildings.flatMap((x) => x.floors.flatMap((f) => [...f.repositories, ...f.linkedSources].map((r) => [r.sourceId, r.externalRef] as const))));
  return {
    origin: city.origin,
    building,
    bridges,
    refOf,
    counts: {
      floors: building.floors.length,
      repositories: building.floors.reduce((n, f) => n + f.repositories.length, 0),
      linkedSources: building.floors.reduce((n, f) => n + f.linkedSources.length, 0),
      bridges: bridges.length,
    },
  };
}

/**
 * Every fact the anatomy tells, in the strings and the order cityFacts() gives them for this building and its bridges. The screen draws
 * exactly these and a test checks them against the city's own facts (AJ-02): a subset, in the city's order, never a new fact.
 */
export function anatomyFacts(a: AnatomyView): readonly string[] {
  const b = a.building;
  const facts: string[] = [`building:${b.id}`, `district:${b.id}:unknown`];
  for (const f of b.floors) {
    facts.push(`floor:${b.id}/${f.id}`);
    for (const r of f.repositories) facts.push(`repository:${f.id}:${r.sourceId}:${[...r.paths].join('|')}`);
    for (const s of f.linkedSources) facts.push(`linked:${f.id}:${s.sourceId}`);
  }
  for (const x of a.bridges) facts.push(`bridge:${x.bridge.productIds[0]}|${x.bridge.productIds[1]}:${x.sourceIds.join(',')}`);
  return facts;
}

/**
 * The floor a drawn band stands for. The Living City stacks floors from the ground up in the list's order (cityScene: floor k stands at
 * BASE + k * FLOOR), so band 0 (the lowest) is the first floor of the list. Out of range is null: a band that names no floor selects nothing.
 */
export function floorIdForBand(floorIds: readonly string[], band: number): string | null {
  return floorIds[band] ?? null;
}

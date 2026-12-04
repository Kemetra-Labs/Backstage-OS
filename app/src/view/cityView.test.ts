// BACK-230 item 2a: the city as the screen's one data shape. The server's answer is read strictly, the demo city is derived from
// the fixture, and cityFacts is the one enumeration the list (and the 2b scene) is compared with.
import { describe, expect, it } from 'vitest';
import { WORLD } from '../fixture/world';
import { cityFacts, cityViewFor, cityViewFromWorld } from './cityView';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PA = 'a1111111-1111-4111-8111-111111111111';
const PB = 'b2222222-2222-4222-8222-222222222222';
const SA = 'a3333333-3333-4333-8333-333333333333';
const SB = 'b4444444-4444-4444-8444-444444444444';
const SU = 'c5555555-5555-4555-8555-555555555555';
const loc = (sourceId: string, ref: string, paths: string[] = ['']) => ({ sourceId, provider: 'github', externalRef: ref, paths });
const floor = (projectId: string, key: string, repos: unknown[]) => ({ projectId, key, name: key.toUpperCase(), topology: 'single-repo', repositories: repos, linkedSources: [] });

/** The server's body (server/src/portfolio/city-read.ts), two buildings, no bridge, one unknown project and one candidate location. */
const body = () => ({
  state: 'ok',
  limit: 100,
  company: null,
  buildings: [
    { productId: A, key: 'kawalys', name: 'Kawalys', district: 'unknown', floors: [floor(PA, 'alpha', [loc(SA, 'kemetra-labs/alpha')])] },
    { productId: B, key: 'retail-tower', name: 'Retail Tower', district: 'unknown', floors: [floor(PB, 'beta', [loc(SB, 'kemetra-labs/beta')])] },
  ],
  bridges: [],
  unknown: { projects: [{ projectId: 'c6666666-6666-4666-8666-666666666666', key: 'gamma', name: 'Gamma' }], sources: [{ sourceId: SU, provider: 'github', externalRef: 'kemetra-labs/orphan' }], locations: [{ projectId: PA, sourceId: SU, path: 'apps/x', status: 'ambiguous' }] },
});

describe('cityViewFor: the server answer', () => {
  it('reads a whole city, live, with nothing added', () => {
    const v = cityViewFor(body());
    expect(v.state).toBe('ok');
    if (v.state !== 'ok') return;
    expect(v.origin).toBe('live');
    expect(v.limit).toBe(100);
    expect(v.buildings.map((b) => [b.key, b.district, b.floors.map((f) => f.key)])).toEqual([['kawalys', 'unknown', ['alpha']], ['retail-tower', 'unknown', ['beta']]]);
    expect(v.unknown.locations[0]).toMatchObject({ status: 'ambiguous', path: 'apps/x' });
  });

  it('capped and unavailable carry no city at all', () => {
    expect(cityViewFor({ state: 'capped', limit: 100 })).toEqual({ state: 'capped', limit: 100 });
    expect(cityViewFor({ state: 'unavailable' })).toEqual({ state: 'unavailable' });
    expect(cityFacts(cityViewFor({ state: 'capped', limit: 100 }))).toEqual([]);
    expect(cityFacts(cityViewFor({ state: 'unavailable' }))).toEqual([]);
  });

  it('a capped answer that smuggles a city in is still only the limit', () => {
    expect(cityViewFor({ ...body(), state: 'capped' })).toEqual({ state: 'capped', limit: 100 });
  });

  it.each<[string, (b: ReturnType<typeof body>) => unknown]>([
    ['not an object', () => 'ok'],
    ['null', () => null],
    ['an array', () => []],
    ['an unknown state', (b) => ({ ...b, state: 'partial' })],
    ['no limit', (b) => ({ ...b, limit: undefined })],
    ['a limit that is not a whole number', (b) => ({ ...b, limit: 1.5 })],
    ['a capped answer with no limit', () => ({ state: 'capped' })],
    ['a district that is not unknown', (b) => ({ ...b, buildings: [{ ...b.buildings[0], district: 'north' }] })],
    ['a topology outside the vocabulary', (b) => ({ ...b, buildings: [{ ...b.buildings[0], floors: [{ ...b.buildings[0]!.floors[0], topology: 'healthy' }] }] })],
    ['a provider outside the vocabulary', (b) => ({ ...b, buildings: [{ ...b.buildings[0], floors: [floor(PA, 'alpha', [{ ...loc(SA, 'x'), provider: 'sentry' }])] }] })],
    ['a building without a name', (b) => ({ ...b, buildings: [{ ...b.buildings[0], name: ' ' }] })],
    ['buildings that is not a list', (b) => ({ ...b, buildings: {} })],
    ['a bridge to a building the answer does not hold', (b) => ({ ...b, bridges: [{ productIds: [A, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'], sourceIds: [SA] }] })],
    ['a bridge from a building to itself', (b) => ({ ...b, bridges: [{ productIds: [A, A], sourceIds: [SA] }] })],
    ['a bridge with no evidence', (b) => ({ ...b, bridges: [{ productIds: [A, B], sourceIds: [] }] })],
    ['a building listed twice', (b) => ({ ...b, buildings: [b.buildings[0], b.buildings[0]] })],
    ['one floor in two buildings', (b) => ({ ...b, buildings: [b.buildings[0], { ...b.buildings[1], floors: [floor(PA, 'alpha', [])] }] })],
    ['a project both in a building and Unknown', (b) => ({ ...b, unknown: { ...b.unknown, projects: [{ projectId: PA, key: 'alpha', name: 'Alpha' }] } })],
    ['a candidate with a status outside the vocabulary', (b) => ({ ...b, unknown: { ...b.unknown, locations: [{ projectId: PA, sourceId: SU, path: '', status: 'verified' }] } })],
    ['more items than any reader holds', (b) => ({ ...b, buildings: Array.from({ length: 1001 }, () => b.buildings[0]) })],
  ])('%s is unreadable, never a partial city', (_name, mutate) => {
    expect(cityViewFor(mutate(body()))).toEqual({ state: 'unreadable' });
  });

  it('carries no health, score or activity: only what the answer holds', () => {
    const v = cityViewFor({ ...body(), health: 'ok', score: 9, activity: 4 });
    expect(JSON.stringify(v)).not.toMatch(/health|score|activity/i);
  });
});

describe('cityViewFromWorld: the demo city', () => {
  const v = cityViewFromWorld(WORLD);

  it('is one building per fixture product and one floor per component, marked demo, with no repository, group or bridge', () => {
    expect(v.origin).toBe('demo');
    expect(v.limit).toBeNull();
    expect(v.buildings.map((b) => b.id)).toEqual(WORLD.projects.map((p) => p.id).sort());
    for (const b of v.buildings) {
      const p = WORLD.projects.find((x) => x.id === b.id)!;
      expect(b.floors.map((f) => f.key)).toEqual(p.components.map((c) => c.id).sort());
      expect(b.district).toBe('unknown');
      expect(b.floors.every((f) => f.repositories.length === 0 && f.linkedSources.length === 0 && f.topology === 'none')).toBe(true);
    }
    expect(v.bridges).toEqual([]);
    expect(v.unknown).toEqual({ projects: [], sources: [], locations: [] });
  });

  it('floor order is code-unit order of ids, so it cannot follow health or position', () => {
    for (const b of v.buildings) expect(b.floors.map((f) => f.key)).toEqual([...b.floors.map((f) => f.key)].sort());
  });

  it('holds no state, health or position of the fixture', () => {
    expect(JSON.stringify(v)).not.toMatch(/health|freshness|"stale"|"pos":|"col":|"row":|"layer":|"environment":/);
  });
});

describe('cityFacts: the one enumeration the list and the scene are compared with', () => {
  it('lists every fact in the order they are shown, and only those', () => {
    const v = cityViewFor(body());
    expect(cityFacts(v)).toEqual([
      `building:${A}`, `district:${A}:unknown`, `floor:${A}/${PA}`, `repository:${PA}:${SA}:`,
      `building:${B}`, `district:${B}:unknown`, `floor:${B}/${PB}`, `repository:${PB}:${SB}:`,
      'unknown-project:c6666666-6666-4666-8666-666666666666', `unknown-source:${SU}`, `unknown-location:${PA}:${SU}:apps/x:ambiguous`,
    ]);
  });

  it('is deterministic: the same answer gives the same facts', () => {
    expect(cityFacts(cityViewFor(body()))).toEqual(cityFacts(cityViewFor(body())));
  });

  it('a bridge is a fact only when it has evidence between two held buildings', () => {
    const b = body();
    const v = cityViewFor({ ...b, bridges: [{ productIds: [A, B], sourceIds: [SA] }] });
    expect(cityFacts(v)).toContain(`bridge:${A}|${B}:${SA}`);
  });
});

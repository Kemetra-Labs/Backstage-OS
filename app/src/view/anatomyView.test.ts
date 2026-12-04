// Workspace Anatomy, first slice: the anatomy is a strict subset of the city, in the city's order, for this product alone.
import { describe, expect, it } from 'vitest';
import { WORLD } from '../fixture/world';
import { anatomyFacts, anatomyFor, floorIdForBand } from './anatomyView';
import { cityFacts, cityViewFor, cityViewFromWorld, type CityView } from './cityView';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const loc = (sourceId: string, externalRef: string, paths: string[], provider = 'github') => ({ sourceId, provider, externalRef, paths });
const answer = {
  state: 'ok', limit: 100, company: { id: 'c', name: 'Kemetra' },
  buildings: [
    { productId: A, key: 'a', name: 'Alpha', district: 'unknown', floors: [
      { projectId: 'p1', key: 'one', name: 'One', topology: 'multi-repo', repositories: [loc('s1', 'kemetra-labs/mono', ['', 'apps/web']), loc('s2', 'kemetra-labs/two', [''])], linkedSources: [loc('s3', 'kemetra.atlassian.net', [''], 'jira')] },
    ] },
    { productId: B, key: 'b', name: 'Beta', district: 'unknown', floors: [{ projectId: 'p2', key: 'two', name: 'Two', topology: 'single-repo', repositories: [loc('s1', 'kemetra-labs/mono', ['apps/web'])], linkedSources: [] }] },
    { productId: C, key: 'c', name: 'Gamma', district: 'unknown', floors: [] },
  ],
  bridges: [{ productIds: [A, B], sourceIds: ['s1'] }],
  unknown: { projects: [{ projectId: 'p9', key: 'z', name: 'Zed' }], sources: [{ sourceId: 's9', provider: 'github', externalRef: 'kemetra-labs/orphan' }], locations: [{ projectId: 'p1', sourceId: 's9', path: 'x', status: 'unresolved' }] },
};
const ok = (b: unknown): Extract<CityView, { state: 'ok' }> => {
  const v = cityViewFor(b);
  if (v.state !== 'ok') throw new Error('not ok');
  return v;
};

describe('anatomyFor', () => {
  const city = ok(answer);

  it('holds exactly one building, and says null for a product the answer does not hold', () => {
    expect(anatomyFor(city, A)?.building.name).toBe('Alpha');
    expect(anatomyFor(city, 'nope')).toBeNull();
    expect(anatomyFor(city, 'alpha')).toBeNull(); // never found by a name
  });

  it('tells only facts the city tells, in the city order (AJ-02)', () => {
    const all = cityFacts(city);
    for (const id of [A, B, C]) {
      const facts = anatomyFacts(anatomyFor(city, id)!);
      expect(facts.every((f) => all.includes(f)), id).toBe(true);
      expect(facts.map((f) => all.indexOf(f))).toEqual([...facts.map((f) => all.indexOf(f))].sort((x, y) => x - y));
    }
  });

  it('lists a bridge on both of its buildings, naming the other one, and on no third', () => {
    expect(anatomyFor(city, A)!.bridges.map((x) => [x.other.name, x.sourceIds])).toEqual([['Beta', ['s1']]]);
    expect(anatomyFor(city, B)!.bridges.map((x) => [x.other.name, x.sourceIds])).toEqual([['Alpha', ['s1']]]);
    expect(anatomyFor(city, C)!.bridges).toEqual([]);
  });

  it('counts what it shows and nothing else, and carries no state, score or size', () => {
    const a = anatomyFor(city, A)!;
    expect(a.counts).toEqual({ floors: 1, repositories: 2, linkedSources: 1, bridges: 1 });
    expect(Object.keys(a).sort()).toEqual(['bridges', 'building', 'counts', 'origin', 'refOf']);
  });

  it('is the same for the same city, byte for byte', () => {
    expect(JSON.stringify(anatomyFacts(anatomyFor(city, A)!))).toBe(JSON.stringify(anatomyFacts(anatomyFor(ok(answer), A)!)));
  });

  it('is a building with no known part for a zero-floor product, with its Unknown district', () => {
    const g = anatomyFor(city, C)!;
    expect(g.counts.floors).toBe(0);
    expect(anatomyFacts(g)).toEqual([`building:${C}`, `district:${C}:unknown`]);
  });

  it('works over the demo city too', () => {
    const demo = cityViewFromWorld(WORLD);
    const first = demo.buildings[0]!;
    const a = anatomyFor(demo, first.id)!;
    expect(a.origin).toBe('demo');
    expect(a.bridges).toEqual([]);
    expect(anatomyFacts(a).every((f) => cityFacts(demo).includes(f))).toBe(true);
  });
});

describe('floorIdForBand', () => {
  it('stacks from the ground up in the list\'s order, as the city scene does: the lowest band is the first floor', () => {
    const ids = ['f1', 'f2', 'f3'];
    expect(floorIdForBand(ids, 0)).toBe('f1');
    expect(floorIdForBand(ids, 1)).toBe('f2');
    expect(floorIdForBand(ids, 2)).toBe('f3');
  });
  it('names no floor for a band that is not one, and none for an empty building', () => {
    expect(floorIdForBand(['f1'], 1)).toBeNull();
    expect(floorIdForBand(['f1'], -1)).toBeNull();
    expect(floorIdForBand([], 0)).toBeNull();
  });
});

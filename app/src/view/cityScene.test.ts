// BACK-230 item 2b: the scene's layout is a pure function of the same CityView the list draws. It draws exactly the facts the data
// holds (AJ-02), gives the same form to the same facts, and takes nothing that could mean health, activity or value as input.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WORLD } from '../fixture/world';
import { cityFacts, cityViewFor, cityViewFromWorld, type CityView } from './cityView';
import { CAMERA_DIRECTION, FOOTPRINT, SCENE_COLORS, SCENE_FACT_KINDS, clampLabelAnchor, dashSegments, fitScene, heightFor, layoutCityScene, sceneFacts, screenOf } from './cityScene';

type Ok = Extract<CityView, { state: 'ok' }>;

const id = (c: string) => c.repeat(8) + '-' + c.repeat(4) + '-4' + c.repeat(3) + '-8' + c.repeat(3) + '-' + c.repeat(12);
const loc = (sourceId: string, ref: string) => ({ sourceId, provider: 'github', externalRef: ref, paths: [''] });
const floor = (projectId: string, key: string) => ({ projectId, key, name: key, topology: 'single-repo', repositories: [loc(`s-${key}`, `org/${key}`)], linkedSources: [] });
const building = (c: string, key: string, floors: string[]) => ({ productId: id(c), key, name: key.toUpperCase(), district: 'unknown', floors: floors.map((f) => floor(`p-${key}-${f}`, f)) });
const answer = (buildings: unknown[], bridges: unknown[] = []) => ({ state: 'ok', limit: 100, company: null, buildings, bridges, unknown: { projects: [], sources: [], locations: [] } });
const ok = (b: unknown): Ok => {
  const v = cityViewFor(b);
  if (v.state !== 'ok') throw new Error('not ok');
  return v;
};

const A = building('a', 'alpha', ['one', 'two']);
const B = building('b', 'beta', ['one']);
const C = building('c', 'gamma', []);
const D = building('d', 'delta', ['one', 'two', 'three']);

describe('layoutCityScene', () => {
  it('draws exactly the facts of the kinds it shows, in cityFacts order (AJ-02)', () => {
    const city = ok(answer([A, B, C], [{ productIds: [id('a'), id('b')], sourceIds: ['s-one'] }]));
    expect(sceneFacts(layoutCityScene(city, null), city)).toEqual(cityFacts(city).filter((f) => SCENE_FACT_KINDS.test(f)));
  });

  it('draws the demo city the same way, and holds only the fixture buildings and floors', () => {
    const city = cityViewFromWorld(WORLD);
    const layout = layoutCityScene(city, null);
    expect(sceneFacts(layout, city)).toEqual(cityFacts(city).filter((f) => SCENE_FACT_KINDS.test(f)));
    expect(layout.bridges).toEqual([]);
    expect(layout.buildings).toHaveLength(WORLD.projects.length);
  });

  it('gives every building the same footprint, and a height that is a function of its floor count only', () => {
    const layout = layoutCityScene(ok(answer([A, B, C, D])), null);
    expect(layout.buildings.map((b) => [b.floors.length, b.height])).toEqual([[2, heightFor(2)], [1, heightFor(1)], [0, heightFor(0)], [3, heightFor(3)]]);
    expect(heightFor(3)).toBeGreaterThan(heightFor(2));
    expect(FOOTPRINT).toBeGreaterThan(0);
    // The same number of floors is the same height, whatever the building is called or holds.
    const same = layoutCityScene(ok(answer([building('a', 'x', ['p', 'q']), building('b', 'y', ['r', 's'])])), null);
    expect(same.buildings[0]!.height).toBe(same.buildings[1]!.height);
  });

  it('places buildings by the answer order on a plain grid, so position cannot follow anything but that order', () => {
    const layout = layoutCityScene(ok(answer([A, B, C, D])), null);
    expect(layout.buildings.map((b) => [b.x, b.z])).toEqual([[-3.25, -3.25], [3.25, -3.25], [-3.25, 3.25], [3.25, 3.25]]);
    const one = layoutCityScene(ok(answer([A])), null);
    expect([one.buildings[0]!.x, one.buildings[0]!.z]).toEqual([0, 0]);
  });

  it('is deterministic, and selection marks a building without moving anything', () => {
    const city = ok(answer([A, B, C]));
    const none = layoutCityScene(city, null);
    expect(layoutCityScene(city, null)).toEqual(none);
    const picked = layoutCityScene(city, id('b'));
    expect(picked.buildings.map((b) => b.selected)).toEqual([false, true, false]);
    expect(picked.buildings.map((b) => [b.id, b.x, b.z, b.height])).toEqual(none.buildings.map((b) => [b.id, b.x, b.z, b.height]));
    expect(layoutCityScene(city, 'not-a-building').buildings.some((b) => b.selected)).toBe(false);
  });

  it('draws a bridge only for an evidenced link, between its two buildings', () => {
    const none = layoutCityScene(ok(answer([A, B])), null);
    expect(none.bridges).toEqual([]);
    const linked = layoutCityScene(ok(answer([A, B], [{ productIds: [id('a'), id('b')], sourceIds: ['s-one'] }])), null);
    expect(linked.bridges).toHaveLength(1);
    expect(linked.bridges[0]).toMatchObject({ productIds: [id('a'), id('b')], from: [linked.buildings[0]!.x, linked.buildings[0]!.z], to: [linked.buildings[1]!.x, linked.buildings[1]!.z] });
  });

  it('has one dashed district edge round every building, and an empty city still has a finite one', () => {
    const layout = layoutCityScene(ok(answer([A, B, C, D])), null);
    for (const b of layout.buildings) {
      expect(b.x).toBeGreaterThan(layout.district.minX);
      expect(b.x).toBeLessThan(layout.district.maxX);
      expect(b.z).toBeGreaterThan(layout.district.minZ);
      expect(b.z).toBeLessThan(layout.district.maxZ);
    }
    const empty = layoutCityScene(ok(answer([])), null);
    expect(Number.isFinite(empty.district.minX) && empty.district.maxX > empty.district.minX).toBe(true);
    expect(empty.buildings).toEqual([]);
  });

  it('takes nothing that could mean health, activity or value: its output holds only ids, names, positions and heights', () => {
    const layout = layoutCityScene(cityViewFromWorld(WORLD), null);
    expect(JSON.stringify(layout)).not.toMatch(/health|freshness|stale|score|activity|state"/i);
  });
});

describe('fitScene: the isometric fit shared by the canvas and the labels', () => {
  const layout = layoutCityScene(ok(answer([A, B, C, D])), null);

  it('keeps every building and the district edge inside the canvas, at any canvas size', () => {
    for (const [w, h] of [[320, 240], [800, 450], [1200, 400], [400, 900]] as const) {
      const fit = fitScene(layout, w, h);
      const d = layout.district;
      for (const x of [d.minX, d.maxX]) for (const z of [d.minZ, d.maxZ]) for (const y of [0, layout.maxHeight]) {
        const [px, py] = fit.project(x, y, z);
        expect(px, `${w}x${h}`).toBeGreaterThanOrEqual(0);
        expect(px).toBeLessThanOrEqual(w);
        expect(py).toBeGreaterThanOrEqual(0);
        expect(py).toBeLessThanOrEqual(h);
      }
    }
  });

  it('projects the camera target to the middle of the canvas', () => {
    const fit = fitScene(layout, 800, 450);
    const [px, py] = fit.project(...fit.target);
    expect([Math.round(px), Math.round(py)]).toEqual([400, 225]);
  });

  it('is isometric: a point to the right on the ground is right on screen, and higher is higher', () => {
    expect(screenOf(1, 0, -1)[0]).toBeGreaterThan(screenOf(0, 0, 0)[0]);
    expect(screenOf(0, 1, 0)[1]).toBeGreaterThan(screenOf(0, 0, 0)[1]);
    // Farther from the camera (smaller x + z) is higher on screen.
    expect(screenOf(-1, 0, -1)[1]).toBeGreaterThan(screenOf(1, 0, 1)[1]);
  });
});

describe('the district edge and the camera', () => {
  const layout = layoutCityScene(ok(answer([A, B, C, D])), null);

  it('draws the dashed edge only along the four sides of the district, with gaps', () => {
    const d = layout.district;
    const dashes = dashSegments(d);
    expect(dashes.length).toBeGreaterThan(20);
    for (const s of dashes) {
      const onX = s.axis === 'x' && (Math.abs(s.z - d.minZ) < 1e-9 || Math.abs(s.z - d.maxZ) < 1e-9) && s.x - s.length / 2 >= d.minX - 1e-9 && s.x + s.length / 2 <= d.maxX + 1e-9;
      const onZ = s.axis === 'z' && (Math.abs(s.x - d.minX) < 1e-9 || Math.abs(s.x - d.maxX) < 1e-9) && s.z - s.length / 2 >= d.minZ - 1e-9 && s.z + s.length / 2 <= d.maxZ + 1e-9;
      expect(onX || onZ).toBe(true);
    }
    // A dashed edge has gaps: along the first side the dashes do not touch.
    const top = dashes.filter((s) => s.axis === 'x' && Math.abs(s.z - d.minZ) < 1e-9).sort((a, b) => a.x - b.x);
    for (let i = 1; i < top.length; i += 1) expect(top[i]!.x - top[i]!.length / 2).toBeGreaterThan(top[i - 1]!.x + top[i - 1]!.length / 2);
  });

  it('puts the camera on the +x,+z side at the isometric elevation, as a unit vector', () => {
    const [x, y, z] = CAMERA_DIRECTION;
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 10);
    expect(x).toBeCloseTo(z, 10);
    expect(Math.asin(y) * (180 / Math.PI)).toBeCloseTo(30, 8);
  });
});

describe('scene colours and label anchors', () => {
  const tokens = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');
  const token = (name: string) => new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`).exec(tokens)?.[1]?.toUpperCase();

  it('keeps the V1 palette colours the scene uses equal to tokens.css, so a palette change cannot leave the scene behind', () => {
    expect(SCENE_COLORS.ground.toUpperCase()).toBe(token('--w03-slate'));
    expect(SCENE_COLORS.limestone.toUpperCase()).toBe(token('--w03-limestone'));
    expect(SCENE_COLORS.unknown.toUpperCase()).toBe(token('--w03-unknown'));
    expect(SCENE_COLORS.teal.toUpperCase()).toBe(token('--w03-teal'));
  });

  it('keeps a label anchor inside the stage, and leaves an anchor already inside untouched', () => {
    expect(clampLabelAnchor(400, 300, 800, 450)).toEqual([400, 300]);
    expect(clampLabelAnchor(-50, -10, 800, 450)).toEqual([80, 56]);
    expect(clampLabelAnchor(900, 600, 800, 450)).toEqual([720, 450]);
    // A stage narrower than a label still gets a finite, in-stage anchor.
    const [x, y] = clampLabelAnchor(10, 10, 100, 40);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x).toBeLessThanOrEqual(100);
    expect(y).toBeLessThanOrEqual(40);
  });
});

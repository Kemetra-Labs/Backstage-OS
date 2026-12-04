// BACK-230 item 2b: the Living City scene's geometry as one pure value, drawn from the same CityView the list draws (2a). Pure: no
// three, no DOM. The WebGL canvas and the DOM labels both read this layout, so the scene can only draw what the data holds.
//
// Rules (BACK-230 acceptance, AJ-02, AJ-08; the owner-approved refined reference):
// - Form follows facts and nothing else: one building per product, every building the same footprint, its height the count of its
//   known parts (floors) and nothing else. Size, light and colour never mean health, activity or value, so nothing here takes a
//   state, score, age or count of activity as input.
// - Placement is by the order the answer gives (the server's code-unit order of keys), on a plain grid: position tells nothing.
// - A bridge exists only for an evidenced link (CityBridge), between its two buildings. Every district is Unknown, so there is one
//   dashed district edge round the whole city, never a coloured or named district.
// - sceneFacts() is the one enumeration of what the scene draws. It is the fact kinds the scene shows (building, district, floor,
//   bridge) in cityFacts() order, so the scene and the list are compared on the same strings.
import type { CityView } from './cityView';

type Ok = Extract<CityView, { state: 'ok' }>;

/** World units. A footprint is square and the same for every building. */
export const FOOTPRINT = 2.6;
const PITCH = 6.5;
export const BASE = 0.35;
export const FLOOR = 0.62;
export const ROOF = 0.2;
export const LANTERN = 0.25;
const MARGIN = 2.3;
/** Camera elevation above the horizon, degrees; the azimuth is the isometric 45 degrees. */
export const ELEVATION_DEG = 30;

export interface SceneFloor {
  readonly id: string;
  readonly name: string;
  /** Height of the floor's glass band above the building's base, world units. */
  readonly y: number;
}

export interface SceneBuilding {
  readonly id: string;
  readonly name: string;
  readonly x: number;
  readonly z: number;
  readonly floors: readonly SceneFloor[];
  /** Total height, world units: a function of the number of floors only. */
  readonly height: number;
  readonly selected: boolean;
}

export interface SceneBridge {
  readonly productIds: readonly [string, string];
  readonly from: readonly [number, number];
  readonly to: readonly [number, number];
  /** Deck height, world units: the first floor's level. */
  readonly y: number;
}

export interface SceneDistrict {
  /** The one dashed edge round the whole city (every district is Unknown). */
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface SceneLayout {
  readonly buildings: readonly SceneBuilding[];
  readonly bridges: readonly SceneBridge[];
  readonly district: SceneDistrict;
  /** The tallest building, so the camera frames every building at its own height. */
  readonly maxHeight: number;
}

export const heightFor = (floors: number): number => BASE + floors * FLOOR + ROOF + LANTERN;

/** The scene for an answer. `selectedId` marks one building (or none); it moves nothing. */
export function layoutCityScene(city: Ok, selectedId: string | null): SceneLayout {
  const n = city.buildings.length;
  const cols = Math.max(1, Math.ceil(Math.sqrt(n)));
  const rows = Math.max(1, Math.ceil(n / cols));
  const buildings: SceneBuilding[] = city.buildings.map((b, i) => ({
    id: b.id,
    name: b.name,
    x: ((i % cols) - (cols - 1) / 2) * PITCH,
    z: (Math.floor(i / cols) - (rows - 1) / 2) * PITCH,
    floors: b.floors.map((f, k) => ({ id: f.id, name: f.name, y: BASE + k * FLOOR })),
    height: heightFor(b.floors.length),
    selected: b.id === selectedId,
  }));
  const at = new Map(buildings.map((b) => [b.id, b] as const));
  const bridges: SceneBridge[] = city.bridges.flatMap((b) => {
    const a = at.get(b.productIds[0]);
    const c = at.get(b.productIds[1]);
    // cityViewFor refuses a bridge to a building the answer does not hold, so this never drops one it was given.
    return a && c ? [{ productIds: b.productIds, from: [a.x, a.z] as const, to: [c.x, c.z] as const, y: BASE + FLOOR / 2 }] : [];
  });
  const xs = buildings.map((b) => b.x);
  const zs = buildings.map((b) => b.z);
  const half = FOOTPRINT / 2 + MARGIN;
  const district: SceneDistrict = n === 0
    ? { minX: -half, maxX: half, minZ: -half, maxZ: half }
    : { minX: Math.min(...xs) - half, maxX: Math.max(...xs) + half, minZ: Math.min(...zs) - half, maxZ: Math.max(...zs) + half };
  return { buildings, bridges, district, maxHeight: Math.max(heightFor(0), ...buildings.map((b) => b.height)) };
}

/** What the scene draws, as cityFacts() strings, in cityFacts() order: buildings with their district and floors, then bridges. */
export function sceneFacts(layout: SceneLayout, city: Ok): readonly string[] {
  const facts: string[] = [];
  for (const b of layout.buildings) {
    facts.push(`building:${b.id}`, `district:${b.id}:unknown`);
    for (const f of b.floors) facts.push(`floor:${b.id}/${f.id}`);
  }
  const sources = new Map(city.bridges.map((b) => [b.productIds.join('|'), b.sourceIds] as const));
  for (const b of layout.bridges) facts.push(`bridge:${b.productIds[0]}|${b.productIds[1]}:${(sources.get(b.productIds.join('|')) ?? []).join(',')}`);
  return facts;
}

/** The fact kinds the scene draws (the rest, such as repositories and Unknown items, are in the Inspector and the list). */
export const SCENE_FACT_KINDS = /^(building|district|floor|bridge):/;

/**
 * The scene's colours. The four that are V1 palette values are pinned to tokens.css by cityScene.test.ts (so a palette change cannot
 * leave the scene behind); the rest are scene-only tints of steel and glass chosen for the approved reference. No colour here means
 * health, activity or value: the same materials are used on every building.
 */
export const SCENE_COLORS = {
  ground: '#15212B', // --w03-slate
  limestone: '#E9E7E1', // --w03-limestone
  unknown: '#8796A5', // --w03-unknown
  teal: '#8BBDB5', // --w03-teal
  plate: '#1F303D',
  steel: '#5C7587',
  steelDark: '#46606F',
  glass: '#7FA6B3',
  glassCore: '#2E4656',
  shadow: '#060B13',
  grid: '#1C2C38',
} as const;

export interface OutlineSide {
  /** Centre of the side on the ground plane, world units. */
  readonly x: number;
  readonly z: number;
  readonly sx: number;
  readonly sz: number;
}

const OUTLINE_REACH = FOOTPRINT / 2 + 0.62;
const OUTLINE_WIDTH = 0.08;

/** The selection mark: a square outline round the selected building at plinth level, four equal sides. It adds no light and no height. */
export function selectionOutline(x: number, z: number): readonly OutlineSide[] {
  const long = 2 * OUTLINE_REACH + OUTLINE_WIDTH;
  return ([[0, 1], [0, -1], [1, 0], [-1, 0]] as const).map(([ax, az]) => ({
    x: x + ax * OUTLINE_REACH,
    z: z + az * OUTLINE_REACH,
    sx: ax === 0 ? long : OUTLINE_WIDTH,
    sz: ax === 0 ? OUTLINE_WIDTH : long,
  }));
}

export interface LabelBox {
  readonly id: string;
  /** Screen position of the building's roof, canvas pixels. */
  readonly ax: number;
  readonly ay: number;
  /** Measured size of the label, pixels. */
  readonly w: number;
  readonly h: number;
}

const EDGE = 6;
const LABEL_GAP = 6;

/**
 * Where each label sits: `gap` px above its roof, kept inside the stage, and lifted until no two labels touch. Placement moves
 * labels only, never buildings, and reads geometry alone (no state, order or count of activity), so it cannot mean anything.
 * Limit: a label lifted past the top edge is clamped to it without a second overlap check, so a very crowded stack there could touch;
 * with the handful of products a view holds this does not occur, and the list below carries every name regardless.
 */
export function placeLabels(items: readonly LabelBox[], width: number, gap: number): ReadonlyMap<string, readonly [number, number]> {
  const boxes = items
    .map((l) => ({ id: l.id, w: l.w, h: l.h, left: Math.max(0, Math.min(Math.max(EDGE, l.ax - l.w / 2), width - l.w - EDGE)), top: l.ay - gap - l.h }))
    .sort((a, c) => c.top - a.top || a.id.localeCompare(c.id));
  const placed: typeof boxes = [];
  for (const it of boxes) {
    for (let moved = true, guard = 0; moved && guard < boxes.length + 2; guard += 1) {
      moved = false;
      for (const o of placed) {
        const xo = it.left < o.left + o.w + LABEL_GAP && o.left < it.left + it.w + LABEL_GAP;
        const yo = it.top < o.top + o.h + LABEL_GAP && o.top < it.top + it.h + LABEL_GAP;
        if (xo && yo) { it.top = o.top - it.h - LABEL_GAP; moved = true; }
      }
    }
    it.top = Math.max(EDGE, it.top);
    placed.push(it);
  }
  return new Map(placed.map((p) => [p.id, [p.left, p.top] as const]));
}

// ---- isometric projection, shared by the canvas camera and the DOM labels so they cannot disagree ----

const RAD = Math.PI / 180;
const S2 = Math.SQRT2;

/** Screen-plane coordinates (right, up) of a world point under the fixed isometric camera. */
export function screenOf(x: number, y: number, z: number): readonly [number, number] {
  return [(x - z) / S2, y * Math.cos(ELEVATION_DEG * RAD) - (Math.sin(ELEVATION_DEG * RAD) * (x + z)) / S2];
}

export interface IsoFit {
  /** Pixels per world unit. */
  readonly zoom: number;
  /** The world point the camera looks at. */
  readonly target: readonly [number, number, number];
  /** World point to canvas pixels (origin top-left). */
  readonly project: (x: number, y: number, z: number) => readonly [number, number];
}

/** The fit of a layout in a canvas of `width` x `height` pixels: every building, bridge and the district edge inside, with a margin. */
export function fitScene(layout: SceneLayout, width: number, height: number): IsoFit {
  const d = layout.district;
  const target = [(d.minX + d.maxX) / 2, layout.maxHeight / 2, (d.minZ + d.maxZ) / 2] as const;
  const [tx, ty] = screenOf(...target);
  const corners: (readonly [number, number])[] = [];
  for (const x of [d.minX, d.maxX]) for (const z of [d.minZ, d.maxZ]) for (const y of [0, layout.maxHeight]) corners.push(screenOf(x, y, z));
  const halfW = Math.max(...corners.map(([sx]) => Math.abs(sx - tx)));
  const halfH = Math.max(...corners.map(([, sy]) => Math.abs(sy - ty)));
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const zoom = Math.min(w / (2 * halfW * 1.08), h / (2 * halfH * 1.08));
  return {
    zoom,
    target,
    project: (x, y, z) => {
      const [sx, sy] = screenOf(x, y, z);
      return [w / 2 + (sx - tx) * zoom, h / 2 - (sy - ty) * zoom];
    },
  };
}

// ---- the dashed district edge, as plain segments the canvas can draw without a line primitive ----

export interface DashSegment {
  /** Centre of the dash on the ground plane. */
  readonly x: number;
  readonly z: number;
  /** Length along `axis`, world units. */
  readonly length: number;
  readonly axis: 'x' | 'z';
}

const DASH = 0.7;
const GAP = 0.45;

/** The one dashed edge of the district as dashes along its four sides. Dashes never leave the edge. */
export function dashSegments(d: SceneDistrict): readonly DashSegment[] {
  const out: DashSegment[] = [];
  const side = (from: number, to: number, fixed: number, axis: 'x' | 'z') => {
    for (let t = from; t < to - 1e-9; t += DASH + GAP) {
      const end = Math.min(t + DASH, to);
      const mid = (t + end) / 2;
      out.push(axis === 'x' ? { x: mid, z: fixed, length: end - t, axis } : { x: fixed, z: mid, length: end - t, axis });
    }
  };
  side(d.minX, d.maxX, d.minZ, 'x');
  side(d.minX, d.maxX, d.maxZ, 'x');
  side(d.minZ, d.maxZ, d.minX, 'z');
  side(d.minZ, d.maxZ, d.maxX, 'z');
  return out;
}

/** Unit vector from the camera target towards the camera: elevation ELEVATION_DEG above the horizon, from the +x,+z side. */
export const CAMERA_DIRECTION: readonly [number, number, number] = [
  Math.cos(ELEVATION_DEG * RAD) / S2,
  Math.sin(ELEVATION_DEG * RAD),
  Math.cos(ELEVATION_DEG * RAD) / S2,
];

// BACK-123 (VIE-05): pure deterministic spatial projection from the BACK-122 authorized Scene to 3D bay/monolith geometry.
// Zero React, DOM, Three.js or WebGL imports: every coordinate derives strictly from already-authorized entities so non-disclosure
// holds across geometry, positions and counts (removing a withheld PR leaves no gap and matches a scene where it never existed).
import type { Health } from '../contract/types';
import type { DraftState } from './githubReadView';
import { prsOf, sourcesOf, type EntityState, type Scene } from './scene';

export type Vec3 = readonly [number, number, number];

export interface SourceBayLayout {
  readonly id: string;
  readonly sourceId: string;
  readonly externalRef: string;
  readonly state: EntityState;
  readonly position: Vec3;
  readonly size: Vec3;
  readonly prCount: number;
}

export interface PrNodeLayout {
  readonly id: string;
  readonly sourceId: string;
  readonly number: number;
  readonly title: string;
  readonly state: EntityState;
  readonly health: Health;
  readonly draft: DraftState;
  readonly open: boolean | null;
  readonly selected: boolean;
  readonly position: Vec3;
  readonly size: Vec3;
}

export interface SceneBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly center: Vec3;
  readonly span: number;
}

export interface ReviewSceneLayout {
  readonly bays: readonly SourceBayLayout[];
  readonly nodes: readonly PrNodeLayout[];
  readonly bounds: SceneBounds;
}

const COLS = 4;
const NODE_W = 0.85;
const NODE_D = 0.55;
const GAP_X = 0.35;
const GAP_Z = 0.35;
const BAY_H = 0.16;
const BAY_PAD = 0.6;
const BAY_GAP = 1.4;
const MIN_BAY_W = 2.4;
const MIN_BAY_D = 1.6;

const EMPTY_BOUNDS: SceneBounds = { minX: -2, maxX: 2, minZ: -2, maxZ: 2, center: [0, 0, 0], span: 4 };

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

function heightFor(draft: DraftState): number {
  if (draft === 'ready') return 0.65;
  if (draft === 'draft') return 0.38;
  return 0.5;
}

/**
 * Projects an authorized Scene into deterministic 3D coordinates for repository bays and PR monoliths.
 * Unavailable or empty scenes produce zero bays and zero nodes.
 */
export function layoutReviewScene(scene: Scene, selectedEntityId: string | null): ReviewSceneLayout {
  if (scene.availability !== 'available') {
    return { bays: [], nodes: [], bounds: EMPTY_BOUNDS };
  }
  const sources = sourcesOf(scene);
  if (sources.length === 0) {
    return { bays: [], nodes: [], bounds: EMPTY_BOUNDS };
  }

  const measured = sources.map((src) => {
    const prs = prsOf(scene, src.id);
    const cols = Math.max(1, Math.min(COLS, prs.length));
    const rows = Math.max(1, Math.ceil(prs.length / COLS));
    const width = prs.length === 0 ? MIN_BAY_W : Math.max(MIN_BAY_W, cols * NODE_W + (cols - 1) * GAP_X + BAY_PAD * 2);
    const depth = prs.length === 0 ? MIN_BAY_D : Math.max(MIN_BAY_D, rows * NODE_D + (rows - 1) * GAP_Z + BAY_PAD * 2);
    return { src, prs, cols, rows, width: round3(width), depth: round3(depth) };
  });

  const totalWidth = measured.reduce((sum, m) => sum + m.width, 0) + (measured.length - 1) * BAY_GAP;
  let cursorX = -totalWidth / 2;

  const bays: SourceBayLayout[] = [];
  const nodes: PrNodeLayout[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const m of measured) {
    const bayCenterX = round3(cursorX + m.width / 2);
    const bayCenterZ = 0;
    cursorX += m.width + BAY_GAP;

    bays.push({
      id: m.src.id,
      sourceId: m.src.sourceId,
      externalRef: m.src.externalRef,
      state: m.src.state,
      position: [bayCenterX, 0, bayCenterZ],
      size: [m.width, BAY_H, m.depth],
      prCount: m.prs.length,
    });

    minX = Math.min(minX, bayCenterX - m.width / 2);
    maxX = Math.max(maxX, bayCenterX + m.width / 2);
    minZ = Math.min(minZ, bayCenterZ - m.depth / 2);
    maxZ = Math.max(maxZ, bayCenterZ + m.depth / 2);

    const gridW = m.cols * NODE_W + (m.cols - 1) * GAP_X;
    const gridD = m.rows * NODE_D + (m.rows - 1) * GAP_Z;
    const startX = bayCenterX - gridW / 2 + NODE_W / 2;
    const startZ = bayCenterZ - gridD / 2 + NODE_D / 2;

    for (let i = 0; i < m.prs.length; i += 1) {
      const p = m.prs[i]!;
      const col = i % m.cols;
      const row = Math.floor(i / m.cols);
      const h = heightFor(p.draft);
      nodes.push({
        id: p.id,
        sourceId: p.sourceId,
        number: p.number,
        title: p.title,
        state: p.state,
        health: p.health,
        draft: p.draft,
        open: p.open,
        selected: p.id === selectedEntityId,
        position: [round3(startX + col * (NODE_W + GAP_X)), round3(BAY_H / 2 + h / 2), round3(startZ + row * (NODE_D + GAP_Z))],
        size: [NODE_W, h, NODE_D],
      });
    }
  }

  const centerX = round3((minX + maxX) / 2);
  const centerZ = round3((minZ + maxZ) / 2);
  const span = round3(Math.max(maxX - minX, maxZ - minZ, 4));
  return {
    bays,
    nodes,
    bounds: { minX: round3(minX), maxX: round3(maxX), minZ: round3(minZ), maxZ: round3(maxZ), center: [centerX, 0, centerZ], span },
  };
}

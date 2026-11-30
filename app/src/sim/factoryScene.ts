// SIM-01: Branded FactoryScene authorization boundary & deterministic 3D station/entity layout.
// Uses its own unique symbol (never forging `Scene` from `view/scene.ts`), clears completely on session revocation,
// and computes pure 3D coordinates with zero React, DOM, Three.js, or WebGL imports.
import { isSessionRevoked, type SessionGate } from '../view/reviewContinuity';
import type { Vec3 } from '../view/sceneLayout';
import type {
  SimAgent,
  SimDependency,
  SimItem,
  SimProvenance,
  SimSnapshot,
  SimSourceState,
  StationId,
} from './types';

declare const FACTORY_SCENE: unique symbol;

export const STATION_ORDER: readonly StationId[] = ['dev', 'review', 'verify', 'gate'];

export interface FactorySceneData {
  readonly availability: 'available' | 'unavailable';
  readonly provenance: SimProvenance;
  readonly stepIndex: number;
  readonly totalSteps: number;
  readonly sourceState: SimSourceState;
  readonly stations: readonly StationId[];
  readonly items: readonly SimItem[];
  readonly agents: readonly SimAgent[];
  readonly dependencies: readonly SimDependency[];
}

export type FactoryScene = FactorySceneData & { readonly [FACTORY_SCENE]: true };

const EMPTY_FACTORY: FactorySceneData = {
  availability: 'unavailable',
  provenance: 'simulated',
  stepIndex: 0,
  totalSteps: 0,
  sourceState: 'unknown',
  stations: [],
  items: [],
  agents: [],
  dependencies: [],
};

export function buildFactoryScene(snapshot: SimSnapshot | null, session: SessionGate | null): FactoryScene {
  if (!snapshot || isSessionRevoked(session)) {
    return EMPTY_FACTORY as FactoryScene;
  }
  const data: FactorySceneData = {
    availability: 'available',
    provenance: snapshot.provenance,
    stepIndex: snapshot.stepIndex,
    totalSteps: snapshot.totalSteps,
    sourceState: snapshot.sourceState,
    stations: STATION_ORDER,
    items: snapshot.items,
    agents: snapshot.agents,
    dependencies: snapshot.dependencies,
  };
  return data as FactoryScene;
}

export interface StationPadLayout {
  readonly id: StationId;
  readonly position: Vec3;
  readonly size: Vec3;
  readonly itemCount: number;
}

export interface FactoryItemLayout {
  readonly item: SimItem;
  readonly position: Vec3;
  readonly size: Vec3;
  readonly selected: boolean;
}

export interface FactoryAgentLayout {
  readonly agent: SimAgent;
  readonly position: Vec3;
}

export interface FactoryArcLayout {
  readonly id: string;
  readonly from: Vec3;
  readonly to: Vec3;
  readonly style: 'solid' | 'dashed' | 'rework';
}

export interface FactorySceneLayout {
  readonly pads: readonly StationPadLayout[];
  readonly items: readonly FactoryItemLayout[];
  readonly agents: readonly FactoryAgentLayout[];
  readonly rails: readonly FactoryArcLayout[];
  readonly arcs: readonly FactoryArcLayout[];
}

const STATION_X: Readonly<Record<StationId, number>> = {
  dev: -4.5,
  review: -1.5,
  verify: 1.5,
  gate: 4.5,
};

const PAD_SIZE: Vec3 = [2.2, 0.16, 2.4];

function itemHeight(item: SimItem): number {
  if (item.health === 'healthy') return 0.92;
  if (item.draft === 'ready') return 0.72;
  return 0.46;
}

export function layoutFactoryScene(scene: FactoryScene, selectedItemId: string | null): FactorySceneLayout {
  if (scene.availability !== 'available') {
    return { pads: [], items: [], agents: [], rails: [], arcs: [] };
  }

  const pads: StationPadLayout[] = scene.stations.map((id) => ({
    id,
    position: [STATION_X[id], 0, 0],
    size: PAD_SIZE,
    itemCount: scene.items.filter((i) => i.station === id).length,
  }));

  const rails: FactoryArcLayout[] = [];
  for (let i = 0; i < scene.stations.length - 1; i += 1) {
    const a = scene.stations[i]!;
    const b = scene.stations[i + 1]!;
    rails.push({
      id: `rail:${a}:${b}`,
      from: [STATION_X[a] + 1.1, 0.08, 0],
      to: [STATION_X[b] - 1.1, 0.08, 0],
      style: 'solid',
    });
  }

  const perStationSeen = new Map<StationId, number>();
  const items: FactoryItemLayout[] = scene.items.map((item) => {
    const slot = perStationSeen.get(item.station) ?? 0;
    perStationSeen.set(item.station, slot + 1);
    const h = itemHeight(item);
    const zOffset = (slot % 2 === 0 ? 1 : -1) * Math.ceil(slot / 2) * 0.7;
    return {
      item,
      position: [STATION_X[item.station], PAD_SIZE[1] / 2 + h / 2, zOffset],
      size: [0.85, h, 0.65],
      selected: item.id === selectedItemId,
    };
  });

  const agents: FactoryAgentLayout[] = scene.agents.map((agent, idx) => ({
    agent,
    position: [STATION_X[agent.station], 0.62, -1.45 - (idx % 2) * 0.35],
  }));

  const arcs: FactoryArcLayout[] = [];
  for (const item of scene.items) {
    if (item.reworkArc) {
      arcs.push({
        id: `rework:${item.id}`,
        from: [STATION_X[item.reworkArc.from], 0.55, 0.7],
        to: [STATION_X[item.reworkArc.to], 0.55, 0.7],
        style: 'rework',
      });
    }
  }
  for (const dep of scene.dependencies) {
    const ownerItem = items.find((i) => i.item.id === dep.itemId);
    if (!ownerItem) continue;
    arcs.push({
      id: `dep:${dep.itemId}:${dep.blockerKey}`,
      from: [ownerItem.position[0], 0.45, 0.55],
      to: [ownerItem.position[0], 0.45, 1.45],
      style: dep.kind === 'authored' && dep.outcome === 'satisfied' ? 'solid' : 'dashed',
    });
  }

  return { pads, items, agents, rails, arcs };
}

// SIM-03: Lazy-loaded procedural-first WebGL2 Software Factory Delivery Bay.
// Renders 4 station pads, curved guide rails, dashed rework/dependency conduits, demand-animated item monoliths,
// stylized simulated agent beacons, and bounded OrbitControls — settling cleanly back to 0 idle frames.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  BoxGeometry,
  CatmullRomCurve3,
  Color,
  Group,
  MathUtils,
  MeshStandardMaterial,
  OctahedronGeometry,
  RingGeometry,
  TubeGeometry,
  Vector3,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { useApp } from '../../../app/AppContext';
import { Panel } from '../../../components/Panel';
import { Text } from '../../../components/Text';
import { hostCopy } from '../../../i18n/host';
import {
  layoutFactoryScene,
  type FactoryAgentLayout,
  type FactoryArcLayout,
  type FactoryItemLayout,
  type FactoryScene,
  type StationPadLayout,
} from '../../../sim/factoryScene';
import type { SimItem, SimSourceState } from '../../../sim/types';
import { nextSelectionIndex } from '../../../view/reviewContinuity';
import type { Vec3 } from '../../../view/sceneLayout';
import { StationPropLayer, useStationPropGroups } from './props/StationProps';
import { useWebglContextGuard } from './useWebglContextGuard';

interface Props {
  readonly scene: FactoryScene;
  readonly selectedItemId: string | null;
  readonly onSelectItem: (id: string | null) => void;
  readonly onContextLost: () => void;
  readonly onUnsupported: () => void;
}

const BG_COLOR = '#060B13';

interface FactoryPool {
  readonly box: BoxGeometry;
  readonly dash: BoxGeometry;
  readonly ring: RingGeometry;
  readonly beacon: OctahedronGeometry;
  readonly padCurrent: MeshStandardMaterial;
  readonly padStale: MeshStandardMaterial;
  readonly trim: MeshStandardMaterial;
  readonly rail: MeshStandardMaterial;
  readonly rework: MeshStandardMaterial;
  readonly depDash: MeshStandardMaterial;
  readonly itemReady: MeshStandardMaterial;
  readonly itemDraft: MeshStandardMaterial;
  readonly itemFailing: MeshStandardMaterial;
  readonly itemVerified: MeshStandardMaterial;
  readonly itemStale: MeshStandardMaterial;
  readonly agentMat: MeshStandardMaterial;
  readonly selectedRing: MeshStandardMaterial;
  readonly dispose: () => void;
}

function createFactoryPool(): FactoryPool {
  const box = new BoxGeometry(1, 1, 1);
  const dash = new BoxGeometry(0.18, 0.04, 0.05);
  const ring = new RingGeometry(0.54, 0.68, 24);
  const beacon = new OctahedronGeometry(0.28, 0);
  const padCurrent = new MeshStandardMaterial({ color: '#132134', roughness: 0.85, metalness: 0.1 });
  const padStale = new MeshStandardMaterial({ color: '#2B2314', roughness: 0.88, metalness: 0.08 });
  const trim = new MeshStandardMaterial({ color: '#1F3452', roughness: 0.7, metalness: 0.2 });
  const rail = new MeshStandardMaterial({ color: '#2D486E', roughness: 0.55, metalness: 0.2 });
  const rework = new MeshStandardMaterial({ color: '#EF6572', emissive: new Color('#EF6572'), emissiveIntensity: 0.22, roughness: 0.5 });
  const depDash = new MeshStandardMaterial({ color: '#F4B64B', roughness: 0.6 });
  const itemReady = new MeshStandardMaterial({ color: '#5B9BF0', roughness: 0.5, metalness: 0.18 });
  const itemDraft = new MeshStandardMaterial({ color: '#F4B64B', roughness: 0.6, metalness: 0.12 });
  const itemFailing = new MeshStandardMaterial({ color: '#EF6572', roughness: 0.5, metalness: 0.15 });
  const itemVerified = new MeshStandardMaterial({ color: '#24C98B', roughness: 0.45, metalness: 0.2 });
  const itemStale = new MeshStandardMaterial({ color: '#9AA7B8', roughness: 0.75, metalness: 0.08 });
  const agentMat = new MeshStandardMaterial({ color: '#B7AAE8', emissive: new Color('#B7AAE8'), emissiveIntensity: 0.25, roughness: 0.4 });
  const selectedRing = new MeshStandardMaterial({
    color: '#DDAA57',
    emissive: new Color('#DDAA57'),
    emissiveIntensity: 0.45,
    roughness: 0.4,
  });

  const dispose = () => {
    box.dispose();
    dash.dispose();
    ring.dispose();
    beacon.dispose();
    [padCurrent, padStale, trim, rail, rework, depDash, itemReady, itemDraft, itemFailing, itemVerified, itemStale, agentMat, selectedRing].forEach((m) => m.dispose());
  };

  return {
    box, dash, ring, beacon, padCurrent, padStale, trim, rail, rework, depDash,
    itemReady, itemDraft, itemFailing, itemVerified, itemStale, agentMat, selectedRing, dispose,
  };
}

function itemMaterial(item: SimItem, sourceState: SimSourceState, pool: FactoryPool): MeshStandardMaterial {
  if (sourceState !== 'current') return pool.itemStale;
  if (item.health === 'healthy') return pool.itemVerified;
  if (item.health === 'degraded' || item.checks === 'failing') return pool.itemFailing;
  if (item.draft === 'draft') return pool.itemDraft;
  return pool.itemReady;
}

/** Bounded OrbitControls strictly inside R3F demand loop (`0` idle frames when user is not orbiting). */
function BoundedOrbit() {
  const { camera, gl, invalidate } = useThree();
  useEffect(() => {
    const controls = new OrbitControls(camera, gl.domElement);
    controls.enablePan = false;
    controls.enableDamping = false;
    controls.minPolarAngle = 0.35;
    controls.maxPolarAngle = Math.PI / 2.25;
    controls.minDistance = 5.5;
    controls.maxDistance = 17;
    controls.target.set(0, 0, 0);
    controls.update();
    const onChange = () => invalidate();
    controls.addEventListener('change', onChange);
    return () => {
      controls.removeEventListener('change', onChange);
      controls.dispose();
    };
  }, [camera, gl.domElement, invalidate]);
  return null;
}

function DampedCarrier({ target, children }: { readonly target: Vec3; readonly children: React.ReactNode }) {
  const groupRef = useRef<Group>(null);
  const initialized = useRef(false);
  const { invalidate } = useThree();

  useEffect(() => {
    if (!initialized.current && groupRef.current) {
      groupRef.current.position.set(target[0], target[1], target[2]);
      initialized.current = true;
    }
    invalidate();
  }, [target, invalidate]);

  useFrame((_state, delta) => {
    const g = groupRef.current;
    if (!g) return;
    const [tx, ty, tz] = target;
    const lambda = 11;
    const nx = MathUtils.damp(g.position.x, tx, lambda, delta);
    const ny = MathUtils.damp(g.position.y, ty, lambda, delta);
    const nz = MathUtils.damp(g.position.z, tz, lambda, delta);
    if (Math.abs(nx - tx) + Math.abs(ny - ty) + Math.abs(nz - tz) > 0.002) {
      g.position.set(nx, ny, nz);
      invalidate();
    } else if (g.position.x !== tx || g.position.y !== ty || g.position.z !== tz) {
      g.position.set(tx, ty, tz);
    }
  });

  return <group ref={groupRef}>{children}</group>;
}

function ArcTube({ arc, material }: { readonly arc: FactoryArcLayout; readonly material: MeshStandardMaterial }) {
  const geom = useMemo(() => {
    const midY = arc.style === 'rework' ? 1.15 : 0.08;
    const curve = new CatmullRomCurve3([
      new Vector3(arc.from[0], arc.from[1], arc.from[2]),
      new Vector3((arc.from[0] + arc.to[0]) / 2, midY, (arc.from[2] + arc.to[2]) / 2),
      new Vector3(arc.to[0], arc.to[1], arc.to[2]),
    ]);
    return new TubeGeometry(curve, 16, 0.032, 6, false);
  }, [arc.from, arc.to, arc.style]);
  useEffect(() => () => geom.dispose(), [geom]);
  return <mesh geometry={geom} material={material} />;
}

function DashedArc({ arc, dash, material }: { readonly arc: FactoryArcLayout; readonly dash: BoxGeometry; readonly material: MeshStandardMaterial }) {
  const samples = useMemo(() => {
    const curve = new CatmullRomCurve3([
      new Vector3(arc.from[0], arc.from[1], arc.from[2]),
      new Vector3((arc.from[0] + arc.to[0]) / 2, arc.style === 'rework' ? 1.25 : 0.72, (arc.from[2] + arc.to[2]) / 2),
      new Vector3(arc.to[0], arc.to[1], arc.to[2]),
    ]);
    return [0.15, 0.32, 0.5, 0.68, 0.85].map((t) => curve.getPoint(t));
  }, [arc.from, arc.to, arc.style]);

  return (
    <group>
      {samples.map((pt, i) => (
        <mesh key={i} position={[pt.x, pt.y, pt.z]} geometry={dash} material={material} />
      ))}
    </group>
  );
}

function FactoryContents({
  pads,
  items,
  agents,
  rails,
  arcs,
  sourceState,
  stationProps,
  onSelectItem,
  onHover,
}: {
  readonly pads: readonly StationPadLayout[];
  readonly items: readonly FactoryItemLayout[];
  readonly agents: readonly FactoryAgentLayout[];
  readonly rails: readonly FactoryArcLayout[];
  readonly arcs: readonly FactoryArcLayout[];
  readonly sourceState: SimSourceState;
  readonly stationProps: ReturnType<typeof useStationPropGroups>;
  readonly onSelectItem: (id: string | null) => void;
  readonly onHover: (id: string | null) => void;
}) {
  const pool = useMemo(() => createFactoryPool(), []);
  useEffect(() => () => pool.dispose(), [pool]);

  return (
    <>
      <color attach="background" args={[BG_COLOR]} />
      <ambientLight intensity={0.78} />
      <directionalLight position={[6, 10, 7]} intensity={0.92} />
      <directionalLight position={[-6, 5, -5]} intensity={0.38} />
      <BoundedOrbit />
      <StationPropLayer pads={pads} props={stationProps} sourceState={sourceState} />

      {pads.map((pad) => (
        <group key={pad.id} position={[pad.position[0], pad.position[1], pad.position[2]]}>
          <mesh scale={[pad.size[0], pad.size[1], pad.size[2]]} geometry={pool.box} material={sourceState === 'stale' ? pool.padStale : pool.padCurrent} />
          <mesh position={[0, -pad.size[1] / 2 - 0.02, 0]} scale={[pad.size[0] + 0.12, 0.04, pad.size[2] + 0.12]} geometry={pool.box} material={pool.trim} />
        </group>
      ))}

      {rails.map((r) => (
        <ArcTube key={r.id} arc={r} material={pool.rail} />
      ))}

      {arcs.map((arc) =>
        arc.style === 'solid' ? (
          <ArcTube key={arc.id} arc={arc} material={pool.rail} />
        ) : (
          <DashedArc key={arc.id} arc={arc} dash={pool.dash} material={arc.style === 'rework' ? pool.rework : pool.depDash} />
        ),
      )}

      {items.map((node) => (
        <DampedCarrier key={node.item.id} target={node.position}>
          <mesh
            scale={[node.size[0], node.size[1], node.size[2]]}
            geometry={pool.box}
            material={itemMaterial(node.item, sourceState, pool)}
            onClick={(e) => {
              e.stopPropagation();
              onSelectItem(node.item.id);
            }}
            onPointerOver={(e) => {
              e.stopPropagation();
              onHover(node.item.id);
              document.body.style.cursor = 'pointer';
            }}
            onPointerOut={() => {
              onHover(null);
              document.body.style.cursor = '';
            }}
          />
          {node.selected && (
            <mesh position={[0, -node.size[1] / 2 + 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} geometry={pool.ring} material={pool.selectedRing} />
          )}
        </DampedCarrier>
      ))}

      {agents.map((ag) => (
        <DampedCarrier key={ag.agent.id} target={ag.position}>
          <mesh geometry={pool.beacon} material={pool.agentMat} />
          <mesh position={[0, -0.32, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[0.72, 0.72, 0.72]} geometry={pool.ring} material={pool.agentMat} />
        </DampedCarrier>
      ))}
    </>
  );
}

export default function FactoryDeliveryCanvas({
  scene,
  selectedItemId,
  onSelectItem,
  onContextLost,
  onUnsupported,
}: Props) {
  const { lang } = useApp();
  const sim = hostCopy('PORTFOLIO_COPY', lang).review.sim;
  const sc = hostCopy('PORTFOLIO_COPY', lang).review.scene;
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const { canvasEl, setCanvasEl } = useWebglContextGuard(onContextLost);
  const chipRefs = useRef(new Map<string, HTMLButtonElement>());

  const stationProps = useStationPropGroups();
  const activeId = selectedItemId ?? scene.items[0]?.id ?? null;
  const layout = useMemo(() => layoutFactoryScene(scene, activeId), [scene, activeId]);
  const orderedIds = useMemo(() => scene.items.map((i) => i.id), [scene.items]);
  const activeItem = scene.items.find((i) => i.id === (hoveredId ?? activeId));
  const summary = sim.sceneLabel(layout.pads.length, layout.items.length, layout.agents.length);

  const onNavKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && selectedItemId !== null) {
      e.preventDefault();
      onSelectItem(null);
      return;
    }
    const active = document.activeElement;
    const focusedId = orderedIds.find((id) => chipRefs.current.get(id) === active) ?? activeId;
    const cur = focusedId ? orderedIds.indexOf(focusedId) : -1;
    const next = nextSelectionIndex(cur, e.key, orderedIds.length, lang === 'ar');
    if (next !== null) {
      e.preventDefault();
      const targetId = orderedIds[next]!;
      chipRefs.current.get(targetId)?.focus();
      onSelectItem(targetId);
    }
  };

  return (
    <Panel id="rv-sim-webgl-panel" title={sim.sceneTitle} tone="raised" testId="sim-webgl-panel">
      <div
        className="rv-webgl-stage"
        role="img"
        aria-label={summary}
        data-testid="review-webgl-stage"
        data-ready={canvasEl ? 'true' : 'false'}
        data-stations={layout.pads.length}
        data-nodes={layout.items.length}
        data-agents={layout.agents.length}
        data-props={stationProps.length}
      >
        <Canvas
          frameloop="demand"
          dpr={[1, 2]}
          gl={{ antialias: true, alpha: false, powerPreference: 'default' }}
          camera={{ position: [0, 6.2, 8.8], fov: 40, near: 0.1, far: 100 }}
          onCreated={({ gl }) => {
            if (!gl.capabilities.isWebGL2) {
              onUnsupported();
              return;
            }
            setCanvasEl(gl.domElement);
          }}
        >
          <FactoryContents
            pads={layout.pads}
            items={layout.items}
            agents={layout.agents}
            rails={layout.rails}
            arcs={layout.arcs}
            sourceState={scene.sourceState}
            stationProps={stationProps}
            onSelectItem={onSelectItem}
            onHover={setHoveredId}
          />
        </Canvas>
      </div>

      <div className="rv-webgl-readout" aria-live="polite" data-testid="review-webgl-readout">
        {activeItem ? (
          <>
            <strong><bdi dir="ltr">#{activeItem.number}</bdi> <bdi>{activeItem.title}</bdi></strong>
            <span className="rv-pr-meta">
              {sim.stations[activeItem.station]} · {sim.checks[activeItem.checks]} · {sim.taskStates[activeItem.taskState]}
            </span>
          </>
        ) : (
          <span className="rv-pr-meta">{sc.focusNone}</span>
        )}
      </div>

      <ul className="rv-webgl-legend" aria-label={sc.legendLabel}>
        <li><span className="rv-swatch rv-swatch-ready" aria-hidden="true" />{sim.legend.ready}</li>
        <li><span className="rv-swatch rv-swatch-draft" aria-hidden="true" />{sim.legend.draft}</li>
        <li><span className="rv-swatch rv-swatch-down" aria-hidden="true" />{sim.legend.failing}</li>
        <li><span className="rv-swatch rv-swatch-verified" aria-hidden="true" />{sim.legend.verified}</li>
        <li><span className="rv-swatch rv-swatch-stale" aria-hidden="true" />{sim.legend.stale}</li>
        <li><span className="rv-swatch rv-swatch-agent" aria-hidden="true" />{sim.legend.agent}</li>
      </ul>

      <p className="note rv-webgl-hint"><Text s={sim.keyboardHint} /></p>

      <nav className="rv-webgl-nav" aria-label={sim.boardTitle} onKeyDown={onNavKeyDown}>
        <ul className="rv-webgl-chips">
          {scene.items.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                ref={(el) => {
                  if (el) chipRefs.current.set(it.id, el);
                  else chipRefs.current.delete(it.id);
                }}
                className="rv-sim-chip-btn"
                aria-pressed={it.id === activeId}
                data-testid="sim-webgl-item-btn"
                onClick={() => onSelectItem(it.id)}
              >
                <bdi dir="ltr">#{it.number}</bdi> · {sim.stations[it.station]}
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </Panel>
  );
}

// BACK-230 item 2b: the Living City scene, drawn from layoutCityScene() (the same CityView the list draws). Lazy-loaded: with the
// Review Room's canvas, the only module that imports `three` and `@react-three/fiber`, so the default build fetches none of it.
// Form follows facts and nothing else: one limestone base, one glass floor per known part with a steel slab between, steel corner
// columns, a cantilevered roof and a lantern on every building alike; a glass bridge on a limestone deck only for an evidenced
// link; one dashed edge round the city because every district is Unknown. One even light, no colour, size or glow that means health,
// activity or value. The labels are DOM buttons placed by the same isometric fit as the camera, so they cannot disagree with it.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { BoxGeometry, Color, MeshStandardMaterial, RingGeometry } from 'three';
import { useApp } from '../../app/AppContext';
import type { CityCopy } from '../../i18n/screens/city';
import { nextSelectionIndex } from '../../view/reviewContinuity';
import { BASE, CAMERA_DIRECTION, FLOOR, FOOTPRINT, LANTERN, ROOF, SCENE_COLORS, clampLabelAnchor, dashSegments, fitScene, sceneFacts, type IsoFit, type SceneBridge, type SceneBuilding, type SceneLayout } from '../../view/cityScene';
import type { CityView } from '../../view/cityView';
import { useWebglContextGuard } from '../review/webgl/useWebglContextGuard';

type Ok = Extract<CityView, { state: 'ok' }>;

interface Props {
  readonly city: Ok;
  readonly layout: SceneLayout;
  readonly copy: CityCopy;
  readonly selectedId: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly onContextLost: () => void;
  readonly onUnsupported: () => void;
}

// The scene's colours live in view/cityScene.ts (SCENE_COLORS), where cityScene.test.ts pins the V1 palette ones to tokens.css.
const { ground: GROUND, plate: PLATE, limestone: LIMESTONE, steel: STEEL, steelDark: STEEL_DARK, glass: GLASS, unknown: UNKNOWN, teal: TEAL } = SCENE_COLORS;

interface Pool {
  readonly box: BoxGeometry;
  readonly ring: RingGeometry;
  readonly limestone: MeshStandardMaterial;
  readonly steel: MeshStandardMaterial;
  readonly steelDark: MeshStandardMaterial;
  readonly glass: MeshStandardMaterial;
  readonly plate: MeshStandardMaterial;
  readonly dash: MeshStandardMaterial;
  readonly select: MeshStandardMaterial;
  readonly dispose: () => void;
}

function createPool(): Pool {
  const box = new BoxGeometry(1, 1, 1);
  const ring = new RingGeometry(2.0, 2.2, 48);
  const limestone = new MeshStandardMaterial({ color: LIMESTONE, roughness: 0.9, metalness: 0 });
  const steel = new MeshStandardMaterial({ color: STEEL, roughness: 0.7, metalness: 0 });
  const steelDark = new MeshStandardMaterial({ color: STEEL_DARK, roughness: 0.7, metalness: 0 });
  const glass = new MeshStandardMaterial({ color: GLASS, roughness: 0.2, metalness: 0, transparent: true, opacity: 0.55 });
  const plate = new MeshStandardMaterial({ color: PLATE, roughness: 1, metalness: 0 });
  const dash = new MeshStandardMaterial({ color: UNKNOWN, roughness: 1, metalness: 0 });
  const select = new MeshStandardMaterial({ color: TEAL, emissive: new Color(TEAL), emissiveIntensity: 0.35, roughness: 0.5 });
  const mats = [limestone, steel, steelDark, glass, plate, dash, select];
  return { box, ring, limestone, steel, steelDark, glass, plate, dash, select, dispose: () => { box.dispose(); ring.dispose(); for (const m of mats) m.dispose(); } };
}

type Vec3 = readonly [number, number, number];
const Slab = ({ pool, material, position, size }: { readonly pool: Pool; readonly material: MeshStandardMaterial; readonly position: Vec3; readonly size: Vec3 }) => (
  <mesh position={[position[0], position[1], position[2]]} scale={[size[0], size[1], size[2]]} geometry={pool.box} material={material} />
);

function Building({ b, pool, onSelect, onHover }: { readonly b: SceneBuilding; readonly pool: Pool; readonly onSelect: (id: string) => void; readonly onHover: (id: string | null) => void }) {
  const n = b.floors.length;
  const top = BASE + n * FLOOR;
  const inset = FOOTPRINT / 2 - 0.07;
  return (
    <group
      position={[b.x, 0, b.z]}
      onClick={(e) => { e.stopPropagation(); onSelect(b.id); }}
      onPointerOver={(e) => { e.stopPropagation(); onHover(b.id); document.body.style.cursor = 'pointer'; }}
      onPointerOut={() => { onHover(null); document.body.style.cursor = ''; }}
    >
      <Slab pool={pool} material={pool.limestone} position={[0, BASE / 2, 0]} size={[FOOTPRINT, BASE, FOOTPRINT]} />
      {b.floors.map((f) => (
        <group key={f.id}>
          <Slab pool={pool} material={pool.steel} position={[0, f.y + 0.05, 0]} size={[FOOTPRINT, 0.1, FOOTPRINT]} />
          <Slab pool={pool} material={pool.glass} position={[0, f.y + 0.1 + (FLOOR - 0.1) / 2, 0]} size={[FOOTPRINT - 0.3, FLOOR - 0.1, FOOTPRINT - 0.3]} />
        </group>
      ))}
      {n > 0 && ([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const).map(([sx, sz]) => (
        <Slab key={`${sx}${sz}`} pool={pool} material={pool.steel} position={[sx * inset, BASE + (n * FLOOR) / 2, sz * inset]} size={[0.14, n * FLOOR, 0.14]} />
      ))}
      <Slab pool={pool} material={pool.steelDark} position={[0, top + ROOF / 2, 0]} size={[FOOTPRINT + 0.5, ROOF, FOOTPRINT + 0.5]} />
      <Slab pool={pool} material={pool.limestone} position={[0, top + ROOF + LANTERN / 2, 0]} size={[0.5, LANTERN, 0.5]} />
    </group>
  );
}

function Bridge({ b, pool }: { readonly b: SceneBridge; readonly pool: Pool }) {
  const dx = b.to[0] - b.from[0];
  const dz = b.to[1] - b.from[1];
  const length = Math.max(0.2, Math.hypot(dx, dz) - FOOTPRINT);
  const mid: Vec3 = [(b.from[0] + b.to[0]) / 2, 0, (b.from[1] + b.to[1]) / 2];
  const angle = Math.atan2(-dz, dx);
  return (
    <group position={[mid[0], 0, mid[2]]} rotation={[0, angle, 0]}>
      <Slab pool={pool} material={pool.limestone} position={[0, b.y - 0.05, 0]} size={[length, 0.1, 0.8]} />
      <Slab pool={pool} material={pool.glass} position={[0, b.y + 0.2, 0]} size={[length, 0.4, 0.6]} />
    </group>
  );
}

/** The isometric camera of fitScene(), applied: demand-rendered, never an animation loop. */
function Rig({ fit }: { readonly fit: IsoFit }) {
  const { camera, invalidate } = useThree();
  const size = useThree((s) => s.size);
  useEffect(() => {
    const [tx, ty, tz] = fit.target;
    const R = 80;
    camera.position.set(tx + CAMERA_DIRECTION[0] * R, ty + CAMERA_DIRECTION[1] * R, tz + CAMERA_DIRECTION[2] * R);
    camera.zoom = fit.zoom;
    camera.near = 0.1;
    camera.far = 400;
    camera.lookAt(tx, ty, tz);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, invalidate, fit, size]);
  return null;
}

function Contents({ layout, selectedId, fit, onSelect, onHover }: { readonly layout: SceneLayout; readonly selectedId: string | null; readonly fit: IsoFit; readonly onSelect: (id: string) => void; readonly onHover: (id: string | null) => void }) {
  const pool = useMemo(createPool, []);
  useEffect(() => () => pool.dispose(), [pool]);
  const d = layout.district;
  const dashes = useMemo(() => dashSegments(d), [d]);
  const picked = layout.buildings.find((b) => b.id === selectedId);
  return (
    <>
      <color attach="background" args={[GROUND]} />
      {/* One even light: nothing is lit more than anything else. */}
      <ambientLight intensity={2.2} />
      <directionalLight position={[8, 14, 6]} intensity={1.4} />
      <Rig fit={fit} />
      <Slab pool={pool} material={pool.plate} position={[(d.minX + d.maxX) / 2, -0.03, (d.minZ + d.maxZ) / 2]} size={[d.maxX - d.minX, 0.06, d.maxZ - d.minZ]} />
      {dashes.map((s, i) => (
        <Slab key={i} pool={pool} material={pool.dash} position={[s.x, 0.02, s.z]} size={s.axis === 'x' ? [s.length, 0.04, 0.1] : [0.1, 0.04, s.length]} />
      ))}
      {layout.bridges.map((b) => <Bridge key={b.productIds.join('|')} b={b} pool={pool} />)}
      {layout.buildings.map((b) => <Building key={b.id} b={b} pool={pool} onSelect={onSelect} onHover={onHover} />)}
      {picked && <mesh position={[picked.x, 0.04, picked.z]} rotation={[-Math.PI / 2, 0, 0]} geometry={pool.ring} material={pool.select} />}
    </>
  );
}

export default function CityWebglCanvas({ city, layout, copy, selectedId, onSelect, onContextLost, onUnsupported }: Props) {
  const { lang } = useApp();
  const sc = copy.scene;
  const stage = useRef<HTMLDivElement>(null);
  const labels = useRef(new Map<string, HTMLButtonElement>());
  const [box, setBox] = useState({ w: 800, h: 450 });
  const [hovered, setHovered] = useState<string | null>(null);
  const { canvasEl, setCanvasEl } = useWebglContextGuard(onContextLost);

  useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const read = () => setBox({ w: Math.max(1, el.clientWidth), h: Math.max(1, el.clientHeight) });
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The pointer cursor is set on the document while a building is hovered; never leave it behind when the scene goes away.
  useEffect(() => () => { document.body.style.cursor = ''; }, []);

  const fit = useMemo(() => fitScene(layout, box.w, box.h), [layout, box]);
  const facts = useMemo(() => sceneFacts(layout, city), [layout, city]);
  const order = layout.buildings.map((b) => b.id);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && selectedId !== null) {
      e.preventDefault();
      onSelect(null);
      return;
    }
    const focused = order.find((id) => labels.current.get(id) === document.activeElement) ?? selectedId;
    const next = nextSelectionIndex(focused ? order.indexOf(focused) : -1, e.key, order.length, lang === 'ar');
    if (next !== null) {
      e.preventDefault();
      labels.current.get(order[next]!)?.focus();
    }
  };

  return (
    <div
      className="city-stage"
      ref={stage}
      role="group"
      aria-label={sc.stageLabel}
      data-testid="city-scene-stage"
      data-ready={canvasEl ? 'true' : 'false'}
      data-buildings={layout.buildings.length}
      data-scene-facts={facts.join('\n')}
      onKeyDown={onKeyDown}
    >
      <div className="city-canvas" aria-hidden="true">
        <Canvas
          frameloop="demand"
          dpr={[1, 2]}
          orthographic
          gl={{ antialias: true, alpha: false, powerPreference: 'default' }}
          camera={{ position: [10, 10, 10], zoom: 40, near: 0.1, far: 400 }}
          onCreated={({ gl }) => {
            if (!gl.capabilities.isWebGL2) { onUnsupported(); return; }
            setCanvasEl(gl.domElement);
          }}
        >
          <Contents layout={layout} selectedId={selectedId} fit={fit} onSelect={onSelect} onHover={setHovered} />
        </Canvas>
      </div>
      {layout.buildings.map((b) => {
        const [px, py] = clampLabelAnchor(...fit.project(b.x, b.height + 0.3, b.z), box.w, box.h);
        return (
          <button
            key={b.id}
            type="button"
            ref={(el) => { if (el) labels.current.set(b.id, el); else labels.current.delete(b.id); }}
            className="city-label"
            style={{ left: px, top: py }}
            aria-pressed={b.selected}
            data-testid="city-scene-label"
            data-building={b.id}
            data-hover={hovered === b.id ? 'true' : undefined}
            onClick={() => onSelect(b.selected ? null : b.id)}
            onFocus={() => setHovered(b.id)}
            onBlur={() => setHovered((cur) => (cur === b.id ? null : cur))}
          >
            <bdi dir="ltr" className="city-label-name">{b.name}</bdi>
            <span className="city-label-meta">{sc.floorsLabel}: <bdi dir="ltr">{b.floors.length}</bdi></span>
          </button>
        );
      })}
    </div>
  );
}

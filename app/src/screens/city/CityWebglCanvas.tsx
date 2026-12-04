// BACK-230 item 2b: the Living City scene, drawn from layoutCityScene() (the same CityView the list draws). Lazy-loaded: with the
// Review Room's canvas, the only module that imports `three` and `@react-three/fiber`, so the default build fetches none of it.
// Form follows facts and nothing else: one limestone base, one glass floor per known part with a steel slab between, steel corner
// columns, a cantilevered roof and a lantern on every building alike; a glass bridge on a limestone deck only for an evidenced
// link; one dashed edge round the city because every district is Unknown. One even light, no colour, size or glow that means health,
// activity or value. The labels are DOM buttons placed by the same isometric fit as the camera, so they cannot disagree with it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { BoxGeometry, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry } from 'three';
import { useApp } from '../../app/AppContext';
import type { CityCopy } from '../../i18n/screens/city';
import { nextSelectionIndex } from '../../view/reviewContinuity';
import { BASE, CAMERA_DIRECTION, FLOOR, FOOTPRINT, LANTERN, ROOF, SCENE_COLORS, dashSegments, fitScene, placeLabels, sceneFacts, selectionOutline, type IsoFit, type SceneBridge, type SceneBuilding, type SceneLayout } from '../../view/cityScene';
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
const { ground: GROUND, plate: PLATE, limestone: LIMESTONE, steel: STEEL, steelDark: STEEL_DARK, glass: GLASS, glassCore: GLASS_INNER, shadow: SHADOW, grid: GRID, unknown: UNKNOWN, teal: TEAL } = SCENE_COLORS;

interface Pool {
  readonly box: BoxGeometry;
  readonly plane: PlaneGeometry;
  readonly core: MeshStandardMaterial;
  readonly shadow: MeshBasicMaterial;
  readonly grid: MeshBasicMaterial;
  readonly limestone: MeshStandardMaterial;
  readonly steel: MeshStandardMaterial;
  readonly steelDark: MeshStandardMaterial;
  readonly glass: MeshStandardMaterial;
  readonly plate: MeshStandardMaterial;
  readonly dash: MeshStandardMaterial;
  readonly select: MeshBasicMaterial;
  readonly dispose: () => void;
}

function createPool(): Pool {
  const box = new BoxGeometry(1, 1, 1);
  const plane = new PlaneGeometry(1, 1);
  const core = new MeshStandardMaterial({ color: GLASS_INNER, roughness: 0.8, metalness: 0 });
  const shadow = new MeshBasicMaterial({ color: SHADOW, transparent: true, opacity: 0.35, depthWrite: false });
  const grid = new MeshBasicMaterial({ color: GRID });
  const limestone = new MeshStandardMaterial({ color: LIMESTONE, roughness: 0.9, metalness: 0 });
  const steel = new MeshStandardMaterial({ color: STEEL, roughness: 0.7, metalness: 0 });
  const steelDark = new MeshStandardMaterial({ color: STEEL_DARK, roughness: 0.7, metalness: 0 });
  const glass = new MeshStandardMaterial({ color: GLASS, roughness: 0.25, metalness: 0, transparent: true, opacity: 0.42 });
  const plate = new MeshStandardMaterial({ color: PLATE, roughness: 1, metalness: 0 });
  const dash = new MeshStandardMaterial({ color: UNKNOWN, roughness: 1, metalness: 0 });
  const select = new MeshBasicMaterial({ color: TEAL });
  const mats = [limestone, steel, steelDark, glass, plate, dash, select, core, shadow, grid];
  return { box, plane, core, shadow, grid, limestone, steel, steelDark, glass, plate, dash, select, dispose: () => { box.dispose(); plane.dispose(); for (const m of mats) m.dispose(); } };
}

type Vec3 = readonly [number, number, number];
const Slab = ({ pool, material, position, size }: { readonly pool: Pool; readonly material: MeshStandardMaterial | MeshBasicMaterial; readonly position: Vec3; readonly size: Vec3 }) => (
  <mesh position={[position[0], position[1], position[2]]} scale={[size[0], size[1], size[2]]} geometry={pool.box} material={material} />
);

function Building({ b, pool, onSelect, onHover }: { readonly b: SceneBuilding; readonly pool: Pool; readonly onSelect: (id: string) => void; readonly onHover: (id: string | null) => void }) {
  const n = b.floors.length;
  const top = BASE + n * FLOOR;
  const F = FOOTPRINT;
  const col = F / 2 - 0.08;
  const glassW = F - 0.42;
  const mull = [-0.33, 0, 0.33].map((t) => t * glassW);
  return (
    <group
      position={[b.x, 0, b.z]}
      onClick={(e) => { e.stopPropagation(); onSelect(b.id); }}
      onPointerOver={(e) => { e.stopPropagation(); onHover(b.id); document.body.style.cursor = 'pointer'; }}
      onPointerOut={() => { onHover(null); document.body.style.cursor = ''; }}
    >
      {/* Contact shadow, away from the one upper-left light; the same for every building. */}
      <mesh geometry={pool.plane} material={pool.shadow} position={[0.55, 0.012, -0.55]} rotation={[-Math.PI / 2, 0, 0]} scale={[F + 0.7, F + 0.7, 1]} />
      {/* Limestone podium with entrance steps on the front face. */}
      <Slab pool={pool} material={pool.limestone} position={[0, BASE / 2, 0]} size={[F + 0.36, BASE, F + 0.36]} />
      <Slab pool={pool} material={pool.limestone} position={[-0.45, BASE * 0.3, F / 2 + 0.36]} size={[0.9, BASE * 0.6, 0.36]} />
      {b.floors.map((f) => (
        <group key={f.id}>
          {/* Steel spandrel, then one recessed glass floor with mullions. */}
          <Slab pool={pool} material={pool.steelDark} position={[0, f.y + 0.03, 0]} size={[F - 0.16, 0.06, F - 0.16]} />
          <Slab pool={pool} material={pool.core} position={[0, f.y + 0.06 + (FLOOR - 0.06) / 2, 0]} size={[glassW - 0.12, FLOOR - 0.06, glassW - 0.12]} />
          <Slab pool={pool} material={pool.glass} position={[0, f.y + 0.06 + (FLOOR - 0.06) / 2, 0]} size={[glassW, FLOOR - 0.06, glassW]} />
          {mull.map((m) => (
            <group key={m}>
              <Slab pool={pool} material={pool.steel} position={[m, f.y + FLOOR / 2 + 0.03, glassW / 2 + 0.01]} size={[0.035, FLOOR - 0.06, 0.03]} />
              <Slab pool={pool} material={pool.steel} position={[glassW / 2 + 0.01, f.y + FLOOR / 2 + 0.03, m]} size={[0.03, FLOOR - 0.06, 0.035]} />
            </group>
          ))}
        </group>
      ))}
      {n > 0 && ([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const).map(([sx, sz]) => (
        <Slab key={`${sx}${sz}`} pool={pool} material={pool.steel} position={[sx * col, BASE + (n * FLOOR) / 2, sz * col]} size={[0.1, n * FLOOR, 0.1]} />
      ))}
      {/* Cantilevered steel roof, a limestone parapet ring and a low glass lantern: the same cap on every building. */}
      <Slab pool={pool} material={pool.steelDark} position={[0, top + ROOF / 2, 0]} size={[F + 0.8, ROOF, F + 0.8]} />
      {([[0, 1], [0, -1], [1, 0], [-1, 0]] as const).map(([ax, az]) => (
        <Slab key={`p${ax}${az}`} pool={pool} material={pool.limestone} position={[ax * (F / 2 + 0.22), top + ROOF + 0.05, az * (F / 2 + 0.22)]} size={ax === 0 ? [F + 0.56, 0.1, 0.12] : [0.12, 0.1, F + 0.56]} />
      ))}
      <Slab pool={pool} material={pool.steel} position={[0, top + ROOF + LANTERN * 0.35, 0]} size={[0.9, LANTERN * 0.7, 0.9]} />
      <Slab pool={pool} material={pool.glass} position={[0, top + ROOF + LANTERN * 0.85, 0]} size={[0.8, LANTERN * 0.3, 0.8]} />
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
      <hemisphereLight args={['#E9E7E1', '#15212B', 1.3]} />
      <ambientLight intensity={0.5} />
      <directionalLight position={[-6, 16, 12]} intensity={2.1} />
      <Rig fit={fit} />
      <Slab pool={pool} material={pool.plate} position={[(d.minX + d.maxX) / 2, -0.03, (d.minZ + d.maxZ) / 2]} size={[d.maxX - d.minX, 0.06, d.maxZ - d.minZ]} />
      {Array.from({ length: Math.floor((d.maxX - d.minX) / 1.3) }, (_, i) => d.minX + (i + 1) * 1.3).map((x) => (
        <Slab key={`gx${x}`} pool={pool} material={pool.grid} position={[x, 0.005, (d.minZ + d.maxZ) / 2]} size={[0.025, 0.01, d.maxZ - d.minZ]} />
      ))}
      {Array.from({ length: Math.floor((d.maxZ - d.minZ) / 1.3) }, (_, i) => d.minZ + (i + 1) * 1.3).map((z) => (
        <Slab key={`gz${z}`} pool={pool} material={pool.grid} position={[(d.minX + d.maxX) / 2, 0.005, z]} size={[d.maxX - d.minX, 0.01, 0.025]} />
      ))}
      {dashes.map((s, i) => (
        <Slab key={i} pool={pool} material={pool.dash} position={[s.x, 0.02, s.z]} size={s.axis === 'x' ? [s.length, 0.04, 0.1] : [0.1, 0.04, s.length]} />
      ))}
      {layout.bridges.map((b) => <Bridge key={b.productIds.join('|')} b={b} pool={pool} />)}
      {layout.buildings.map((b) => <Building key={b.id} b={b} pool={pool} onSelect={onSelect} onHover={onHover} />)}
      {picked && selectionOutline(picked.x, picked.z).map((o, i) => <Slab key={`sel${i}`} pool={pool} material={pool.select} position={[o.x, 0.03, o.z]} size={[o.sx, 0.03, o.sz]} />)}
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
  const compact = box.w < 560;
  const GAP = compact ? 18 : 30;
  const anchors = useMemo(() => new Map(layout.buildings.map((b) => [b.id, fit.project(b.x, b.height + 0.05, b.z)] as const)), [layout, fit]);
  // Label placement: each label sits GAP px above its roof on a leader line; overlapping labels are lifted, and every label is kept
  // inside the stage. Placement moves labels only, never buildings, and depends on geometry alone.
  const [place, setPlace] = useState<ReadonlyMap<string, readonly [number, number]>>(new Map());
  // A label's width changes with the language and when the webfonts arrive, so placement is measured again then, not only on resize.
  const [fontTick, setFontTick] = useState(0);
  useEffect(() => {
    let alive = true;
    void document.fonts?.ready.then(() => { if (alive) setFontTick((t) => t + 1); });
    return () => { alive = false; };
  }, []);
  useLayoutEffect(() => {
    const items = layout.buildings.map((b) => {
      const el = labels.current.get(b.id);
      const [ax, ay] = anchors.get(b.id)!;
      return { id: b.id, ax, ay, w: el?.offsetWidth ?? 80, h: el?.offsetHeight ?? 44 };
    });
    setPlace(placeLabels(items, box.w, GAP));
  }, [anchors, layout, box.w, GAP, lang, fontTick]);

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
      <svg className="city-leaders" aria-hidden="true" width={box.w} height={box.h}>
        {layout.buildings.map((b) => {
          const a = anchors.get(b.id)!;
          const p = place.get(b.id);
          const el = labels.current.get(b.id);
          if (!p || !el) return null;
          const lx = Math.min(Math.max(a[0], p[0] + 8), p[0] + el.offsetWidth - 8);
          return <g key={b.id} data-selected={b.selected ? 'true' : undefined}><line x1={a[0]} y1={a[1]} x2={lx} y2={p[1] + el.offsetHeight} /><circle cx={a[0]} cy={a[1]} r="2.5" /></g>;
        })}
      </svg>
      {layout.buildings.map((b) => {
        const p = place.get(b.id);
        return (
          <button
            key={b.id}
            type="button"
            ref={(el) => { if (el) labels.current.set(b.id, el); else labels.current.delete(b.id); }}
            className="city-label"
            style={{ left: p?.[0] ?? -9999, top: p?.[1] ?? 0 }}
            aria-pressed={b.selected}
            data-testid="city-scene-label"
            data-building={b.id}
            data-compact={compact ? 'true' : undefined}
            data-hover={hovered === b.id ? 'true' : undefined}
            onClick={() => onSelect(b.selected ? null : b.id)}
            onFocus={() => setHovered(b.id)}
            onBlur={() => setHovered((cur) => (cur === b.id ? null : cur))}
          >
            <bdi dir="ltr" className="city-label-name">{b.name}</bdi>
            <span className="city-label-meta">{b.floors.length === 0 ? copy.noFloorsShort : <>{sc.floorsLabel}: <bdi dir="ltr">{b.floors.length}</bdi></>}</span>
          </button>
        );
      })}
    </div>
  );
}

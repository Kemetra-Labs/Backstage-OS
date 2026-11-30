// BACK-123 (VIE-05) + BACK-124 (VIE-06): lazy-loaded WebGL2 scene for the Code Review Room.
// The ONLY module in app/ that imports `three` and `@react-three/fiber`, so the default 2D/list build never fetches this chunk.
// Demand rendering (`frameloop="demand"`), deterministic geometry from layoutReviewScene(), shared disposable GPU resources,
// explicit webglcontextlost/restored lifecycle, 3D/2D source uncertainty parity, hover/focus readout, and RTL-aware keyboard nav.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { BoxGeometry, Color, MeshStandardMaterial, RingGeometry } from 'three';
import { useApp } from '../../../app/AppContext';
import { Panel } from '../../../components/Panel';
import { StateBlock } from '../../../components/StateBlock';
import { Text } from '../../../components/Text';
import type { CountView } from '../../../contract/rules';
import { hostCopy } from '../../../i18n/host';
import { hrefFor } from '../../../nav/routes';
import { nextSelectionIndex } from '../../../view/reviewContinuity';
import { prById, sourcesOf, type EntityState, type Scene } from '../../../view/scene';
import { layoutReviewScene, type PrNodeLayout, type SceneBounds, type SourceBayLayout } from '../../../view/sceneLayout';

interface Props {
  readonly scene: Scene;
  readonly selectedEntityId: string | null;
  readonly onSelect: (sourceId: string, number: number) => void;
  readonly onContextLost: () => void;
  readonly onUnsupported: () => void;
}

const BG_COLOR = '#060B13';

interface MaterialPool {
  readonly box: BoxGeometry;
  readonly ring: RingGeometry;
  readonly bay: Readonly<Record<EntityState, MeshStandardMaterial>>;
  readonly prReady: MeshStandardMaterial;
  readonly prDraft: MeshStandardMaterial;
  readonly prStale: MeshStandardMaterial;
  readonly prUnknown: MeshStandardMaterial;
  readonly selectedRing: MeshStandardMaterial;
  readonly dispose: () => void;
}

function createMaterialPool(): MaterialPool {
  const box = new BoxGeometry(1, 1, 1);
  const ring = new RingGeometry(0.56, 0.68, 24);
  const bay: Record<EntityState, MeshStandardMaterial> = {
    current: new MeshStandardMaterial({ color: '#132134', roughness: 0.85, metalness: 0.1 }),
    stale: new MeshStandardMaterial({ color: '#2B2314', roughness: 0.85, metalness: 0.08 }),
    down: new MeshStandardMaterial({ color: '#33171C', roughness: 0.9, metalness: 0.05 }),
    unknown: new MeshStandardMaterial({ color: '#18212D', roughness: 0.9, metalness: 0.05 }),
  };
  // Honest semantic palette from tokens.css: never green/healthy when health is unknown.
  const prReady = new MeshStandardMaterial({ color: '#5B9BF0', roughness: 0.55, metalness: 0.15 });
  const prDraft = new MeshStandardMaterial({ color: '#F4B64B', roughness: 0.6, metalness: 0.12 });
  const prStale = new MeshStandardMaterial({ color: '#A37B35', roughness: 0.75, metalness: 0.08 });
  const prUnknown = new MeshStandardMaterial({ color: '#9AA7B8', roughness: 0.75, metalness: 0.08 });
  const selectedRing = new MeshStandardMaterial({
    color: '#DDAA57',
    emissive: new Color('#DDAA57'),
    emissiveIntensity: 0.4,
    roughness: 0.4,
  });

  const dispose = () => {
    box.dispose();
    ring.dispose();
    for (const m of Object.values(bay)) m.dispose();
    prReady.dispose();
    prDraft.dispose();
    prStale.dispose();
    prUnknown.dispose();
    selectedRing.dispose();
  };

  return { box, ring, bay, prReady, prDraft, prStale, prUnknown, selectedRing, dispose };
}

function materialForNode(node: PrNodeLayout, pool: MaterialPool): MeshStandardMaterial {
  if (node.state === 'stale') return pool.prStale;
  if (node.state !== 'current') return pool.prUnknown;
  if (node.draft === 'draft') return pool.prDraft;
  if (node.draft === 'ready') return pool.prReady;
  return pool.prUnknown;
}

/** Static demand-rendered camera framing. Never runs a continuous animation loop. */
function CameraRig({ bounds }: { readonly bounds: SceneBounds }) {
  const { camera, invalidate } = useThree();
  useEffect(() => {
    const [cx, , cz] = bounds.center;
    const dist = Math.max(bounds.span * 1.22, 6.2);
    camera.position.set(cx, dist * 0.72, cz + dist * 0.88);
    camera.lookAt(cx, 0, cz);
    camera.updateProjectionMatrix();
    invalidate();
  }, [bounds, camera, invalidate]);
  return null;
}

function SceneContents({
  bays,
  nodes,
  bounds,
  onSelect,
  onHover,
}: {
  readonly bays: readonly SourceBayLayout[];
  readonly nodes: readonly PrNodeLayout[];
  readonly bounds: SceneBounds;
  readonly onSelect: (sourceId: string, number: number) => void;
  readonly onHover: (id: string | null) => void;
}) {
  const pool = useMemo(() => createMaterialPool(), []);
  useEffect(() => () => pool.dispose(), [pool]);

  return (
    <>
      <color attach="background" args={[BG_COLOR]} />
      <ambientLight intensity={0.75} />
      <directionalLight position={[6, 10, 8]} intensity={0.9} />
      <directionalLight position={[-6, 4, -6]} intensity={0.35} />
      <CameraRig bounds={bounds} />

      {bays.map((bay) => (
        <mesh
          key={bay.id}
          position={[bay.position[0], bay.position[1], bay.position[2]]}
          scale={[bay.size[0], bay.size[1], bay.size[2]]}
          geometry={pool.box}
          material={pool.bay[bay.state]}
        />
      ))}

      {nodes.map((node) => (
        <group key={node.id} position={[node.position[0], node.position[1], node.position[2]]}>
          <mesh
            scale={[node.size[0], node.size[1], node.size[2]]}
            geometry={pool.box}
            material={materialForNode(node, pool)}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(node.sourceId, node.number);
            }}
            onPointerOver={(e) => {
              e.stopPropagation();
              onHover(node.id);
              document.body.style.cursor = 'pointer';
            }}
            onPointerOut={() => {
              onHover(null);
              document.body.style.cursor = '';
            }}
          />
          {node.selected && (
            <mesh
              position={[0, -node.size[1] / 2 + 0.02, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
              geometry={pool.ring}
              material={pool.selectedRing}
            />
          )}
        </group>
      ))}
    </>
  );
}

export default function ReviewWebglCanvas({
  scene,
  selectedEntityId,
  onSelect,
  onContextLost,
  onUnsupported,
}: Props) {
  const { lang } = useApp();
  const pc = hostCopy('PORTFOLIO_COPY', lang);
  const g = pc.github;
  const r = pc.review;
  const sc = r.scene;

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null);
  const chipRefs = useRef(new Map<string, HTMLAnchorElement>());

  useEffect(() => {
    if (!canvasEl) return undefined;
    const onLost = (e: Event) => {
      e.preventDefault();
      onContextLost();
    };
    canvasEl.addEventListener('webglcontextlost', onLost, false);
    return () => {
      canvasEl.removeEventListener('webglcontextlost', onLost, false);
      document.body.style.cursor = '';
    };
  }, [canvasEl, onContextLost]);

  const layout = useMemo(() => layoutReviewScene(scene, selectedEntityId), [scene, selectedEntityId]);
  const sourcesById = useMemo(() => new Map(sourcesOf(scene).map((s) => [s.id, s])), [scene]);
  const orderedIds = useMemo(() => layout.nodes.map((n) => n.id), [layout.nodes]);
  const summary = sc.canvasLabel(layout.bays.length, layout.nodes.length);
  const activePr = prById(scene, hoveredId) ?? prById(scene, selectedEntityId);

  const complete = (c: CountView) =>
    c.kind === 'notRead' ? r.complete.notRead : c.kind === 'atLeast' ? r.complete.atLeast(c.value) : r.complete.exact(c.value);

  const onNavKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && selectedEntityId !== null) {
      e.preventDefault();
      window.location.hash = hrefFor({ name: 'review' });
      return;
    }
    const active = document.activeElement;
    const focusedId = orderedIds.find((id) => chipRefs.current.get(id) === active) ?? selectedEntityId;
    const cur = focusedId ? orderedIds.indexOf(focusedId) : -1;
    const next = nextSelectionIndex(cur, e.key, orderedIds.length, lang === 'ar');
    if (next !== null) {
      e.preventDefault();
      chipRefs.current.get(orderedIds[next]!)?.focus();
    }
  };

  return (
    <Panel id="rv-webgl-panel" title={sc.panelTitle} tone="raised" testId="review-webgl-panel">
      {scene.panel === 'unreadable' && <StateBlock kind="error" title={g.unreadable.title} body={g.unreadable.body} />}
      {scene.panel === 'empty' && <StateBlock kind="empty" title={g.empty.title} body={g.empty.body} />}
      {scene.panel === 'ok' && scene.incomplete && <p className="pf-gh-incomplete" role="status">{g.incomplete}</p>}
      {scene.project && <p className="rv-project"><bdi dir="ltr">{scene.project.name}</bdi></p>}

      {layout.bays.length > 0 && (
        <>
          <div
            className="rv-webgl-stage"
            role="img"
            aria-label={summary}
            data-testid="review-webgl-stage"
            data-ready={canvasEl ? 'true' : 'false'}
            data-bays={layout.bays.length}
            data-nodes={layout.nodes.length}
          >
            <Canvas
              frameloop="demand"
              dpr={[1, 2]}
              gl={{ antialias: true, alpha: false, powerPreference: 'default' }}
              camera={{ position: [0, 5, 7], fov: 40, near: 0.1, far: 100 }}
              onCreated={({ gl }) => {
                if (!gl.capabilities.isWebGL2) {
                  onUnsupported();
                  return;
                }
                setCanvasEl(gl.domElement);
              }}
            >
              <SceneContents
                bays={layout.bays}
                nodes={layout.nodes}
                bounds={layout.bounds}
                onSelect={onSelect}
                onHover={setHoveredId}
              />
            </Canvas>
          </div>

          <div className="rv-webgl-readout" aria-live="polite" data-testid="review-webgl-readout">
            {activePr ? (
              <>
                <strong><bdi dir="ltr">#{activePr.number}</bdi> <bdi>{activePr.title}</bdi></strong>
                <span className="rv-pr-meta">
                  {activePr.open !== true && <><span data-state={activePr.open === null ? 'unknown' : 'closed'}>{r.state[activePr.open === null ? 'unknown' : 'closed']}</span> · </>}
                  <span data-draft={activePr.draft}>{r.draft[activePr.draft]}</span> · <Text s={r.idle(activePr.idleMinutes)} />
                </span>
              </>
            ) : (
              <span className="rv-pr-meta">{sc.focusNone}</span>
            )}
          </div>

          <ul className="rv-webgl-legend" aria-label={sc.legendLabel}>
            <li><span className="rv-swatch rv-swatch-ready" aria-hidden="true" />{sc.legend.ready}</li>
            <li><span className="rv-swatch rv-swatch-draft" aria-hidden="true" />{sc.legend.draft}</li>
            <li><span className="rv-swatch rv-swatch-stale" aria-hidden="true" />{sc.legend.stale}</li>
            <li><span className="rv-swatch rv-swatch-down" aria-hidden="true" />{sc.legend.down}</li>
            <li><span className="rv-swatch rv-swatch-selected" aria-hidden="true" />{sc.legend.selected}</li>
          </ul>

          <p className="note rv-webgl-hint"><Text s={sc.keyboardHint} /></p>

          <nav className="rv-webgl-nav" aria-label={sc.keyboardNavLabel} data-testid="review-webgl-nav" onKeyDown={onNavKeyDown}>
            {layout.bays.map((bay) => {
              const src = sourcesById.get(bay.id);
              const bayNodes = layout.nodes.filter((n) => n.sourceId === bay.sourceId);
              return (
                <div key={bay.id} className="rv-webgl-bay" data-testid="review-webgl-bay" data-source={bay.sourceId} data-state={bay.state}>
                  <div className="rv-webgl-bay-head">
                    <span className="rv-webgl-bay-ref"><bdi dir="ltr">{bay.externalRef}</bdi></span>
                    {src && (
                      <span className="rv-webgl-bay-meta">
                        <span className="pf-gh-status" data-read={src.status}>{g.status[src.status]}</span>
                        {src.failure && <span className="pf-gh-failure"> · <Text s={g.failure[src.failure]} /></span>}
                        {src.ageMinutes !== null && <span className="pf-gh-age"> · <Text s={g.age(src.ageMinutes)} /></span>}
                      </span>
                    )}
                  </div>
                  {src && (
                    <p className="rv-complete" data-complete={src.pullRequests.kind}><Text s={complete(src.pullRequests)} /></p>
                  )}
                  {bayNodes.length === 0 && src?.pullRequests.kind !== 'notRead' && (
                    <span className="rv-none">{r.noPullRequests}</span>
                  )}
                  {bayNodes.length > 0 && (
                    <ul className="rv-webgl-chips">
                      {bayNodes.map((n) => (
                        <li key={n.id}>
                          <a
                            ref={(el) => {
                              if (el) chipRefs.current.set(n.id, el);
                              else chipRefs.current.delete(n.id);
                            }}
                            href={hrefFor({ name: 'review', sourceId: n.sourceId, number: n.number })}
                            aria-current={n.selected ? 'true' : undefined}
                            data-testid="review-webgl-pr"
                            data-draft={n.draft}
                            onFocus={() => setHoveredId(n.id)}
                            onBlur={() => setHoveredId((cur) => (cur === n.id ? null : cur))}
                          >
                            <bdi dir="ltr">#{n.number}</bdi>
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </nav>
        </>
      )}
    </Panel>
  );
}

// BACK-123 (VIE-05): lazy-loaded WebGL2 scene for the Code Review Room.
// The ONLY module in app/ that imports `three` and `@react-three/fiber`, so the default 2D/list build never fetches this chunk.
// Demand rendering (`frameloop="demand"`), deterministic geometry from layoutReviewScene(), shared disposable GPU resources,
// explicit webglcontextlost fallback, and zero synthetic motion or fabricated health colours.
import { useEffect, useMemo } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { BoxGeometry, Color, MeshStandardMaterial, RingGeometry } from 'three';
import { useApp } from '../../../app/AppContext';
import { Panel } from '../../../components/Panel';
import { StateBlock } from '../../../components/StateBlock';
import { hostCopy } from '../../../i18n/host';
import { hrefFor } from '../../../nav/routes';
import type { EntityState, Scene } from '../../../view/scene';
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

/** Binds WebGL2 verification and webglcontextlost listener to the active canvas element. */
function ContextGuard({ onContextLost, onUnsupported }: { readonly onContextLost: () => void; readonly onUnsupported: () => void }) {
  const { gl } = useThree();
  useEffect(() => {
    if (!gl.capabilities.isWebGL2) {
      onUnsupported();
      return undefined;
    }
    const dom = gl.domElement;
    const onLost = (e: Event) => {
      e.preventDefault();
      onContextLost();
    };
    dom.addEventListener('webglcontextlost', onLost, false);
    return () => {
      dom.removeEventListener('webglcontextlost', onLost, false);
      document.body.style.cursor = '';
    };
  }, [gl, onContextLost, onUnsupported]);
  return null;
}

function SceneContents({
  bays,
  nodes,
  bounds,
  onSelect,
  onContextLost,
  onUnsupported,
}: {
  readonly bays: readonly SourceBayLayout[];
  readonly nodes: readonly PrNodeLayout[];
  readonly bounds: SceneBounds;
  readonly onSelect: (sourceId: string, number: number) => void;
  readonly onContextLost: () => void;
  readonly onUnsupported: () => void;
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
      <ContextGuard onContextLost={onContextLost} onUnsupported={onUnsupported} />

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
              document.body.style.cursor = 'pointer';
            }}
            onPointerOut={() => {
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

export default function ReviewWebglCanvas({ scene, selectedEntityId, onSelect, onContextLost, onUnsupported }: Props) {
  const { lang } = useApp();
  const pc = hostCopy('PORTFOLIO_COPY', lang);
  const g = pc.github;
  const r = pc.review;
  const sc = r.scene;

  const layout = useMemo(() => layoutReviewScene(scene, selectedEntityId), [scene, selectedEntityId]);
  const summary = sc.canvasLabel(layout.bays.length, layout.nodes.length);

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
            data-bays={layout.bays.length}
            data-nodes={layout.nodes.length}
          >
            <Canvas
              frameloop="demand"
              dpr={[1, 2]}
              gl={{ antialias: true, alpha: false, powerPreference: 'default' }}
              camera={{ position: [0, 5, 7], fov: 40, near: 0.1, far: 100 }}
            >
              <SceneContents
                bays={layout.bays}
                nodes={layout.nodes}
                bounds={layout.bounds}
                onSelect={onSelect}
                onContextLost={onContextLost}
                onUnsupported={onUnsupported}
              />
            </Canvas>
          </div>

          <ul className="rv-webgl-legend" aria-label={sc.legendLabel}>
            <li><span className="rv-swatch rv-swatch-ready" aria-hidden="true" />{sc.legend.ready}</li>
            <li><span className="rv-swatch rv-swatch-draft" aria-hidden="true" />{sc.legend.draft}</li>
            <li><span className="rv-swatch rv-swatch-stale" aria-hidden="true" />{sc.legend.stale}</li>
            <li><span className="rv-swatch rv-swatch-down" aria-hidden="true" />{sc.legend.down}</li>
            <li><span className="rv-swatch rv-swatch-selected" aria-hidden="true" />{sc.legend.selected}</li>
          </ul>

          <nav className="rv-webgl-nav" aria-label={sc.keyboardNavLabel} data-testid="review-webgl-nav">
            {layout.bays.map((bay) => {
              const bayNodes = layout.nodes.filter((n) => n.sourceId === bay.sourceId);
              return (
                <div key={bay.id} className="rv-webgl-bay" data-testid="review-webgl-bay" data-source={bay.sourceId} data-state={bay.state}>
                  <span className="rv-webgl-bay-ref"><bdi dir="ltr">{bay.externalRef}</bdi></span>
                  {bayNodes.length === 0 ? (
                    <span className="rv-none">{r.noPullRequests}</span>
                  ) : (
                    <ul className="rv-webgl-chips">
                      {bayNodes.map((n) => (
                        <li key={n.id}>
                          <a
                            href={hrefFor({ name: 'review', sourceId: n.sourceId, number: n.number })}
                            aria-current={n.selected ? 'true' : undefined}
                            data-testid="review-webgl-pr"
                            data-draft={n.draft}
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

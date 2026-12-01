// SIM-04: Load the flat Kenney station props. A refused or failed file leaves that station as a box pad.
import { useEffect, useLayoutEffect, useState } from 'react';
import { useThree } from '@react-three/fiber';
import { FileLoader, Mesh, MeshStandardMaterial, type BufferGeometry, type Group, type Material } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { StationPadLayout } from '../../../../sim/factoryScene';
import type { SimSourceState, StationId } from '../../../../sim/types';
import { STATION_PROP_SOURCES } from './catalog';
import { fitPropToPad } from './fitProp';
import { isFlatMaterialGlb } from './glbFlat';
import { PROP_COLOR_CURRENT, stationPropColor } from './propColor';
import devUrl from './models/machine.glb?url';
import reviewUrl from './models/screen-wide.glb?url';
import verifyUrl from './models/scanner-high.glb?url';
import gateUrl from './models/door.glb?url';

const PROP_URL: Record<StationId, string> = {
  dev: devUrl,
  review: reviewUrl,
  verify: verifyUrl,
  gate: gateUrl,
};

export interface StationProp {
  readonly id: StationId;
  readonly root: Group;
  readonly material: MeshStandardMaterial;
}

function disposeProp(prop: StationProp): void {
  prop.root.traverse((obj) => {
    if (obj instanceof Mesh) {
      const geometry: BufferGeometry = obj.geometry;
      geometry.dispose();
    }
  });
  prop.material.dispose();
}

async function readPropBytes(url: string): Promise<ArrayBuffer | null> {
  const fileLoader = new FileLoader();
  fileLoader.setResponseType('arraybuffer');
  const data: unknown = await fileLoader.loadAsync(url);
  return data instanceof ArrayBuffer ? data : null;
}

async function loadProp(loader: GLTFLoader, id: StationId, url: string): Promise<StationProp | null> {
  try {
    const buffer = await readPropBytes(url);
    if (!buffer || !isFlatMaterialGlb(buffer)) return null;
    const gltf = await loader.parseAsync(buffer, '');
    const material = new MeshStandardMaterial({ color: PROP_COLOR_CURRENT, roughness: 0.72, metalness: 0.16 });
    const replaced = new Set<Material>();
    gltf.scene.traverse((obj) => {
      if (!(obj instanceof Mesh)) return;
      const previous = obj.material;
      const list = Array.isArray(previous) ? previous : [previous];
      for (const entry of list) {
        if (!replaced.has(entry)) {
          replaced.add(entry);
          entry.dispose();
        }
      }
      obj.material = material;
    });
    return { id, root: gltf.scene, material };
  } catch {
    return null;
  }
}

export function useStationPropGroups(): readonly StationProp[] {
  const [props, setProps] = useState<readonly StationProp[]>([]);
  useEffect(() => {
    const state = { cancelled: false, created: [] as StationProp[] };
    const loader = new GLTFLoader();
    void (async () => {
      const loaded = await Promise.all(
        STATION_PROP_SOURCES.map((spec) => loadProp(loader, spec.id, PROP_URL[spec.id])),
      );
      const next = loaded.filter((prop): prop is StationProp => prop !== null);
      if (state.cancelled) {
        next.forEach(disposeProp);
        return;
      }
      state.created = next;
      setProps(next);
    })();
    return () => {
      state.cancelled = true;
      state.created.forEach(disposeProp);
      state.created = [];
    };
  }, []);
  return props;
}

function FittedProp({ root, padSize }: { readonly root: Group; readonly padSize: StationPadLayout['size'] }) {
  const { invalidate } = useThree();
  useLayoutEffect(() => {
    fitPropToPad(root, padSize);
    invalidate();
  }, [root, padSize, invalidate]);
  return <primitive object={root} />;
}

export function StationPropLayer({
  pads,
  props,
  sourceState,
}: {
  readonly pads: readonly StationPadLayout[];
  readonly props: readonly StationProp[];
  readonly sourceState: SimSourceState;
}) {
  const { invalidate } = useThree();
  useEffect(() => {
    const color = stationPropColor(sourceState);
    for (const prop of props) prop.material.color.set(color);
    invalidate();
  }, [props, sourceState, invalidate]);

  return (
    <>
      {pads.map((pad) => {
        const prop = props.find((entry) => entry.id === pad.id);
        return prop ? (
          <group key={pad.id} position={[pad.position[0], pad.position[1], pad.position[2]]}>
            <FittedProp root={prop.root} padSize={pad.size} />
          </group>
        ) : null;
      })}
    </>
  );
}

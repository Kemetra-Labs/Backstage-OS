// SIM-04: Flat-material GLB contract. Image-bearing files are refused; stripped Kenney props are accepted.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { STATION_ORDER } from '../../../../sim/factoryScene';
import { STATION_PROP_SOURCES } from './catalog';
import { flatGlbRefusal, readGlb, stripToFlatGlb, writeGlb } from './glbFlat';

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function makeGlb(json: Record<string, unknown>, bin: Uint8Array): ArrayBuffer {
  return writeGlb(json, bin);
}

const MESH_JSON = {
  asset: { version: '2.0' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 1, type: 'VEC3' }],
  bufferViews: [{ buffer: 0, byteLength: 12 }],
  buffers: [{ byteLength: 12 }],
  materials: [{ name: 'flat', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.7 } }],
};

describe('SIM-04 flat GLB guard', () => {
  const bin = new Uint8Array(12);

  it('accepts a mesh whose only color is a baseColorFactor', () => {
    expect(flatGlbRefusal(makeGlb(MESH_JSON, bin))).toBeNull();
  });

  it('refuses an external colormap, and strip removes it without touching the geometry', () => {
    const textured = makeGlb(
      {
        ...MESH_JSON,
        materials: [{
          name: 'colormap',
          doubleSided: true,
          pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 },
        }],
        textures: [{ sampler: 0, source: 0 }],
        samplers: [{ magFilter: 9729, minFilter: 9729 }],
        images: [{ uri: 'Textures/colormap.png', name: 'colormap' }],
        extensionsUsed: ['KHR_texture_transform'],
      },
      bin,
    );
    expect(flatGlbRefusal(textured)).toBe('images');
    const flat = stripToFlatGlb(textured);
    expect(flatGlbRefusal(flat)).toBeNull();
    expect(Array.from(readGlb(flat)?.bin ?? [])).toEqual(Array.from(bin));
    const json = JSON.stringify(readGlb(flat)?.json);
    expect(json).not.toContain('colormap.png');
    expect(json).not.toContain('KHR_texture_transform');
  });

  it('refuses a blocked decoder extension and a file that is not a GLB', () => {
    const draco = makeGlb({ ...MESH_JSON, extensionsRequired: ['KHR_draco_mesh_compression'] }, bin);
    expect(flatGlbRefusal(draco)).toBe('blocked-extension');
    expect(flatGlbRefusal(new ArrayBuffer(8))).toBe('not-glb');
    expect(flatGlbRefusal(makeGlb({ asset: { version: '2.0' }, meshes: [] }, bin))).toBe('no-mesh');
  });

  it('refuses a GLB that still carries PNG bytes', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(flatGlbRefusal(makeGlb(MESH_JSON, png))).toBe('embedded-image-bytes');
  });

  it('vendors one flat Kenney prop for every station, and no other station', () => {
    expect(STATION_PROP_SOURCES.map((spec) => spec.id)).toEqual([...STATION_ORDER]);
    const dir = join(dirname(fileURLToPath(import.meta.url)), 'models');
    for (const spec of STATION_PROP_SOURCES) {
      const bytes = readFileSync(join(dir, spec.file));
      expect(flatGlbRefusal(toArrayBuffer(bytes)), spec.file).toBeNull();
    }
  });
});

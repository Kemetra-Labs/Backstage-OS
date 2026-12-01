// SIM-04: GLB inspection and offline texture strip. No React, DOM, or Three.js.
// A file is flat only when it cannot ask the browser for an image, a blob URL, or a WASM decoder.

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

const BLOCKED_EXTENSION = /draco|meshopt|ktx2|basisu|texture_basisu/i;

export type FlatGlbRefusal =
  | 'not-glb'
  | 'not-gltf2'
  | 'images'
  | 'textures'
  | 'samplers'
  | 'material-texture'
  | 'external-uri'
  | 'extensions'
  | 'blocked-extension'
  | 'no-mesh'
  | 'embedded-image-bytes';

export interface GlbParts {
  readonly json: Record<string, unknown>;
  readonly bin: Uint8Array;
}

function pad4(length: number): number {
  return (4 - (length % 4)) % 4;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function decodeJsonChunk(bytes: Uint8Array): string {
  let end = bytes.length;
  while (end > 0 && (bytes[end - 1] === 0x20 || bytes[end - 1] === 0)) end -= 1;
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, end));
}

export function readGlb(buffer: ArrayBuffer): GlbParts | null {
  if (buffer.byteLength < 20) return null;
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== GLB_MAGIC || view.getUint32(4, true) !== 2) return null;
  const length = view.getUint32(8, true);
  if (length !== buffer.byteLength || length < 20) return null;
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== JSON_CHUNK) return null;
  if (20 + jsonLength > buffer.byteLength) return null;
  let json: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(decodeJsonChunk(new Uint8Array(buffer, 20, jsonLength)));
    const record = asRecord(parsed);
    if (!record) return null;
    json = record;
  } catch {
    return null;
  }
  const binHeader = 20 + jsonLength;
  if (binHeader + 8 > buffer.byteLength) return null;
  const binChunkLength = view.getUint32(binHeader, true);
  if (view.getUint32(binHeader + 4, true) !== BIN_CHUNK) return null;
  if (binHeader + 8 + binChunkLength > buffer.byteLength) return null;
  const declared = asRecord(Array.isArray(json.buffers) ? json.buffers[0] : null);
  const declaredLength = typeof declared?.byteLength === 'number' ? declared.byteLength : binChunkLength;
  if (declaredLength < 0 || declaredLength > binChunkLength) return null;
  const bin = new Uint8Array(declaredLength);
  bin.set(new Uint8Array(buffer, binHeader + 8, declaredLength));
  return { json, bin };
}

function hasUri(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasUri);
  const record = asRecord(value);
  if (!record) return false;
  for (const [key, child] of Object.entries(record)) {
    if (key === 'uri' && typeof child === 'string' && child.length > 0) return true;
    if (hasUri(child)) return true;
  }
  return false;
}

function materialUsesTexture(material: unknown): boolean {
  const record = asRecord(material);
  if (!record) return false;
  if (record.normalTexture || record.occlusionTexture || record.emissiveTexture) return true;
  const pbr = asRecord(record.pbrMetallicRoughness);
  return Boolean(pbr?.baseColorTexture || pbr?.metallicRoughnessTexture);
}

function extensionNames(json: Record<string, unknown>): string[] {
  const used = Array.isArray(json.extensionsUsed) ? json.extensionsUsed : [];
  const required = Array.isArray(json.extensionsRequired) ? json.extensionsRequired : [];
  return [...used, ...required].filter((name): name is string => typeof name === 'string');
}

function hasEmbeddedImage(bytes: Uint8Array): boolean {
  const signatures = [
    [0x89, 0x50, 0x4e, 0x47],
    [0xff, 0xd8, 0xff],
    [0x47, 0x49, 0x46, 0x38],
  ];
  for (const signature of signatures) {
    for (let i = 0; i <= bytes.length - signature.length; i += 1) {
      if (signature.every((byte, offset) => bytes[i + offset] === byte)) return true;
    }
  }
  return false;
}

export function flatGlbRefusal(buffer: ArrayBuffer): FlatGlbRefusal | null {
  const parts = readGlb(buffer);
  if (!parts) return 'not-glb';
  const { json } = parts;
  const asset = asRecord(json.asset);
  if (asset?.version !== '2.0') return 'not-gltf2';
  if (Array.isArray(json.images) && json.images.length > 0) return 'images';
  if (Array.isArray(json.textures) && json.textures.length > 0) return 'textures';
  if (Array.isArray(json.samplers) && json.samplers.length > 0) return 'samplers';
  if (hasUri(json)) return 'external-uri';
  const names = extensionNames(json);
  if (names.some((name) => BLOCKED_EXTENSION.test(name))) return 'blocked-extension';
  if (names.length > 0 || json.extensions) return 'extensions';
  const materials = Array.isArray(json.materials) ? json.materials : [];
  if (materials.some(materialUsesTexture)) return 'material-texture';
  const meshes = Array.isArray(json.meshes) ? json.meshes : [];
  const hasPrimitive = meshes.some((mesh) => {
    const record = asRecord(mesh);
    return Array.isArray(record?.primitives) && record.primitives.length > 0;
  });
  if (!hasPrimitive) return 'no-mesh';
  if (hasEmbeddedImage(new Uint8Array(buffer))) return 'embedded-image-bytes';
  return null;
}

export function isFlatMaterialGlb(buffer: ArrayBuffer): boolean {
  return flatGlbRefusal(buffer) === null;
}

function flatMaterial(material: unknown): Record<string, unknown> {
  const record = asRecord(material) ?? {};
  const pbr = asRecord(record.pbrMetallicRoughness) ?? {};
  const factor = Array.isArray(pbr.baseColorFactor) ? pbr.baseColorFactor : [0.62, 0.68, 0.76, 1];
  return {
    name: typeof record.name === 'string' ? record.name : 'flat',
    doubleSided: record.doubleSided === true,
    pbrMetallicRoughness: {
      baseColorFactor: factor,
      metallicFactor: typeof pbr.metallicFactor === 'number' ? pbr.metallicFactor : 0,
      roughnessFactor: typeof pbr.roughnessFactor === 'number' ? pbr.roughnessFactor : 0.72,
    },
  };
}

export function writeGlb(json: Record<string, unknown>, bin: Uint8Array): ArrayBuffer {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = pad4(jsonBytes.length);
  const binPad = pad4(bin.length);
  const total = 12 + 8 + jsonBytes.length + jsonPad + 8 + bin.length + binPad;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonBytes.length + jsonPad, true);
  view.setUint32(16, JSON_CHUNK, true);
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.length, 20 + jsonBytes.length + jsonPad);
  const binHeader = 20 + jsonBytes.length + jsonPad;
  view.setUint32(binHeader, bin.length + binPad, true);
  view.setUint32(binHeader + 4, BIN_CHUNK, true);
  out.set(bin, binHeader + 8);
  return out.buffer;
}

/** Drop images, textures, samplers, animations, and extensions. Geometry bytes stay as they were. */
export function stripToFlatGlb(buffer: ArrayBuffer): ArrayBuffer {
  const parts = readGlb(buffer);
  if (!parts) throw new Error('not a glb');
  const json = structuredClone(parts.json);
  delete json.images;
  delete json.textures;
  delete json.samplers;
  delete json.animations;
  delete json.extensions;
  delete json.extensionsUsed;
  delete json.extensionsRequired;
  if (Array.isArray(json.materials)) {
    json.materials = json.materials.map(flatMaterial);
  }
  if (Array.isArray(json.meshes)) {
    for (const mesh of json.meshes) {
      const record = asRecord(mesh);
      if (!record || !Array.isArray(record.primitives)) continue;
      for (const primitive of record.primitives) {
        const prim = asRecord(primitive);
        if (prim) delete prim.extensions;
      }
    }
  }
  if (Array.isArray(json.nodes)) {
    for (const node of json.nodes) {
      const record = asRecord(node);
      if (record) delete record.extensions;
    }
  }
  const flat = writeGlb(json, parts.bin);
  const reason = flatGlbRefusal(flat);
  if (reason) throw new Error(`strip left a file that is still refused: ${reason}`);
  return flat;
}

// Offline SIM-04 step: download the pinned Kenney Factory Kit GLBs and write flat-material copies.
// Run from app/: npx vite-node scripts/strip-station-props.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KENNEY_MIRROR_COMMIT, STATION_PROP_SOURCES } from '../src/screens/review/webgl/props/catalog';
import { flatGlbRefusal, stripToFlatGlb } from '../src/screens/review/webgl/props/glbFlat';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '../src/screens/review/webgl/props/models');
mkdirSync(outDir, { recursive: true });

for (const spec of STATION_PROP_SOURCES) {
  const url = `https://raw.githubusercontent.com/shorepine/kenney/${KENNEY_MIRROR_COMMIT}/${spec.kitFile}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  const flat = stripToFlatGlb(await response.arrayBuffer());
  const reason = flatGlbRefusal(flat);
  if (reason) throw new Error(`${spec.file} still refused: ${reason}`);
  writeFileSync(join(outDir, spec.file), Buffer.from(flat));
  console.log(`${spec.file} ${flat.byteLength}`);
}

// BACK-221: completeness gate for a CircleCI browser suite. Fails unless every parallel node of the Playwright project left
// exactly one JUnit report (junit-<project>-<n>.xml, n = 1..nodes), the summed test count equals the Playwright inventory of
// this commit, and nothing failed or errored.
// Usage: node count-assert.mjs <project> <expected-total> <nodes> <junit-dir>     Node built-ins only.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [project, expectedArg, nodesArg, dir] = process.argv.slice(2);
const expected = Number(expectedArg);
const nodes = Number(nodesArg);
const fail = (msg) => { console.error(`[FAIL] ${msg}`); process.exit(1); };
if (!/^[a-z]+$/.test(project || '')) fail(`invalid project: ${project}`);
if (!Number.isInteger(expected) || expected <= 0) fail(`invalid expected total: ${expectedArg}`);
if (!Number.isInteger(nodes) || nodes <= 0) fail(`invalid node count: ${nodesArg}`);

const files = readdirSync(dir).filter((f) => new RegExp(`^junit-${project}-\\d+\\.xml$`).test(f)).sort();
const want = Array.from({ length: nodes }, (_, i) => `junit-${project}-${i + 1}.xml`).sort();
if (files.join() !== want.join()) fail(`reports ${files.join(',') || '(none)'} != ${want.join(',')}`);

const attr = (root, name) => {
  const m = root.match(new RegExp(`\\s${name}="(\\d+)"`));
  if (!m) fail(`missing ${name} attribute`);
  return Number(m[1]);
};
let tests = 0, failures = 0, errors = 0, skipped = 0;
for (const f of files) {
  const xml = readFileSync(join(dir, f), 'utf8');
  const root = xml.match(/<testsuites\b[^>]*>/);
  if (!root) fail(`${f}: no <testsuites> root`);
  const t = attr(root[0], 'tests'), fl = attr(root[0], 'failures'), e = attr(root[0], 'errors'), s = attr(root[0], 'skipped');
  console.log(`${f}: tests=${t} failures=${fl} errors=${e} skipped=${s}`);
  tests += t; failures += fl; errors += e; skipped += s;
}
console.log(`${project} total: tests=${tests} failures=${failures} errors=${errors} skipped=${skipped} expected=${expected}`);
if (tests !== expected) fail(`ran ${tests} tests, the inventory has ${expected}`);
if (failures || errors) fail(`${failures} failed, ${errors} errored`);
console.log(`[OK] ${project} complete and green`);

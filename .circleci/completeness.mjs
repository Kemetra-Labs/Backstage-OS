// BACK-221: completeness gate for a CircleCI browser suite, per Playwright project. Fails unless
//   - every parallel node left exactly one JSON report (report-<project>-<n>.json, n = 1..nodes) without global errors,
//   - every test of the inventory (`playwright test --list --reporter=json` of this commit) ran exactly once across the nodes,
//     and no test outside the inventory ran (matched by Playwright's test id, not by counts),
//   - every test passed as expected (a `test.fail` that fails counts as expected, as in the native suite), and
//   - every skipped test carries a skip/fixme annotation whose (spec file, reason) is approved in heavy-suite.json
//     `allowed_skips.<project>`. A test skipped for an unapproved reason, or with no reason (a worker crash or an interrupted
//     run marks the remaining tests skipped), fails the gate.
// Usage: node completeness.mjs <project> <nodes> <report-dir> <inventory.json> <heavy-suite.json>     Node built-ins only.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [project, nodesArg, dir, inventoryPath, configPath] = process.argv.slice(2);
const nodes = Number(nodesArg);
const problems = [];
const fail = (msg) => { console.error(`[FAIL] ${msg}`); process.exit(1); };
if (!/^[a-z]+$/.test(project || '')) fail(`invalid project: ${project}`);
if (!Number.isInteger(nodes) || nodes <= 0) fail(`invalid node count: ${nodesArg}`);
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch (e) { fail(`cannot read ${p}: ${e.message}`); } };

const allowed = readJson(configPath)?.allowed_skips?.[project];
if (!Array.isArray(allowed) || !allowed.every((a) => Array.isArray(a) && a.length === 2 && a.every((s) => typeof s === 'string' && s))) {
  fail(`heavy-suite.json allowed_skips.${project} must be a list of [spec file, reason] pairs`);
}
const allowedKeys = new Set(allowed.map(([file, reason]) => `${file}\u0000${reason}`));

// Every test of one project in a Playwright JSON report: [{ id, file, title, status, annotations }].
function testsOf(report, where) {
  if (!Array.isArray(report?.suites)) fail(`${where}: not a Playwright JSON report`);
  if (Array.isArray(report.errors) && report.errors.length) problems.push(`${where}: ${report.errors.length} global error(s): ${report.errors.map((e) => e.message).join(' | ').slice(0, 300)}`);
  const out = [];
  const walk = (suite, path) => {
    for (const spec of suite.specs || []) {
      for (const t of spec.tests || []) {
        if (t.projectName !== project) continue;
        out.push({ id: spec.id, file: spec.file, title: [...path, spec.title].join(' › '), status: t.status, annotations: t.annotations || [] });
      }
    }
    for (const s of suite.suites || []) walk(s, s.title && s.title !== s.file ? [...path, s.title] : path);
  };
  report.suites.forEach((s) => walk(s, [s.file || s.title]));
  return out;
}

const inventory = testsOf(readJson(inventoryPath), 'inventory');
if (!inventory.length) fail(`the inventory has no ${project} tests`);
const expected = new Map(inventory.map((t) => [t.id, t]));
if (expected.size !== inventory.length) fail('the inventory repeats a test id');

const files = readdirSync(dir).filter((f) => new RegExp(`^report-${project}-\\d+\\.json$`).test(f)).sort();
const want = Array.from({ length: nodes }, (_, i) => `report-${project}-${i + 1}.json`).sort();
if (files.join() !== want.join()) fail(`reports ${files.join(',') || '(none)'} != ${want.join(',')}`);

const seen = new Map();
const skippedBy = new Map();
let passed = 0;
for (const f of files) {
  const tests = testsOf(readJson(join(dir, f)), f);
  console.log(`${f}: ${tests.length} tests`);
  for (const t of tests) {
    const name = `${t.title} [${t.id}]`;
    seen.set(t.id, (seen.get(t.id) || 0) + 1);
    if (!expected.has(t.id)) { problems.push(`ran a test outside the inventory: ${name}`); continue; }
    if (t.status === 'expected') { passed++; continue; }
    if (t.status !== 'skipped') { problems.push(`${t.status}: ${name}`); continue; }
    const reasons = t.annotations.filter((a) => a.type === 'skip' || a.type === 'fixme');
    if (!reasons.length) { problems.push(`skipped without a reason (interrupted or crashed run?): ${name}`); continue; }
    const unapproved = reasons.filter((a) => !allowedKeys.has(`${t.file}\u0000${a.description ?? ''}`));
    if (unapproved.length) { problems.push(`skipped for an unapproved reason "${unapproved[0].description ?? ''}": ${name}`); continue; }
    const key = `${t.file}: ${reasons[0].description}`;
    skippedBy.set(key, (skippedBy.get(key) || 0) + 1);
  }
}
for (const [id, t] of expected) {
  const n = seen.get(id) || 0;
  if (n !== 1) problems.push(`${n === 0 ? 'missing' : `ran ${n} times`}: ${t.title} [${id}]`);
}

const skipped = [...skippedBy.values()].reduce((a, b) => a + b, 0);
console.log(`${project}: inventory=${expected.size} passed=${passed} approved-skips=${skipped}`);
for (const [k, n] of [...skippedBy].sort()) console.log(`  skipped ${n}: ${k}`);
if (problems.length) {
  console.error(`[FAIL] ${project}: ${problems.length} problem(s)`);
  for (const p of problems.slice(0, 50)) console.error(`  - ${p}`);
  if (problems.length > 50) console.error(`  ... and ${problems.length - 50} more`);
  process.exit(1);
}
console.log(`[OK] ${project} complete and green`);

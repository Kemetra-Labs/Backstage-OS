#!/usr/bin/env node
// Duration-balanced Playwright file split for the GitLab app-e2e shards (BACK-221 S1).
//
// Playwright's own --shard splits the file list in order by test count, so heavy files cluster: WebKit shard test times were
// 1078/496/484/1084/840 s in pipelines 3147220178 and 3143985578. This assigns whole spec files to shards by measured duration
// (longest first, each to the least-loaded shard; ties by name and lowest index, so the result is deterministic) and prints the
// files of one shard as anchored Playwright file filters. Every spec file lands in exactly one shard; a file missing from the
// timings table gets the median time, so a new spec can never be dropped. Test timeouts, ordering semantics (whole files,
// alphabetical inside a shard) and app/playwright.config.ts are unchanged.
//
//   node e2e-split.mjs list  --timings <tsv> --dir <spec dir> --shard <i>/<n>   files of shard i, one filter per line
//   node e2e-split.mjs check --timings <tsv> --dir <spec dir> --shards <n>      verify the partition, print the plan
//
// Timings file: "<spec file name>\t<seconds>" per line; blank lines and lines starting with # are ignored. An entry for a file
// that no longer exists fails both commands (keeps the table honest). Tests: .gitlab/ci/test-e2e-split.sh.
import { readFileSync, readdirSync } from 'node:fs';

const die = (msg) => { process.stderr.write(`e2e-split: FAIL: ${msg}\n`); process.exit(1); };

const [cmd, ...rest] = process.argv.slice(2);
const opts = {};
for (let i = 0; i < rest.length; i += 2) {
  if (!rest[i]?.startsWith('--') || rest[i + 1] === undefined) die(`bad arguments: ${rest.join(' ')}`);
  opts[rest[i].slice(2)] = rest[i + 1];
}
if (cmd !== 'list' && cmd !== 'check') die('usage: e2e-split.mjs list|check --timings <tsv> --dir <dir> (--shard i/n | --shards n)');
if (!opts.timings || !opts.dir) die('--timings and --dir are required');

const specs = readdirSync(opts.dir).filter((f) => f.endsWith('.spec.ts')).sort();
if (specs.length === 0) die(`no *.spec.ts files in ${opts.dir}`);

const timings = new Map();
readFileSync(opts.timings, 'utf8').split('\n').forEach((raw, i) => {
  const line = raw.replace(/\r$/, '').trim();
  if (line === '' || line.startsWith('#')) return;
  const [name, secs, extra] = line.split('\t');
  const t = Number(secs);
  if (!name || secs === undefined || extra !== undefined || !Number.isFinite(t) || t < 0) die(`timings line ${i + 1} is not "<file>\\t<seconds>": ${line}`);
  if (timings.has(name)) die(`timings lists ${name} twice`);
  timings.set(name, t);
});
const stale = [...timings.keys()].filter((f) => !specs.includes(f));
if (stale.length) die(`timings list files that do not exist in ${opts.dir}: ${stale.join(', ')}`);

const known = [...timings.values()].sort((a, b) => a - b);
const median = known.length ? known[Math.floor(known.length / 2)] : 60;

function plan(n) {
  if (!Number.isInteger(n) || n < 1) die(`shard count must be a positive integer, got ${n}`);
  if (n > specs.length) die(`${n} shards but only ${specs.length} spec files: a shard would be empty`);
  const items = specs.map((f) => ({ f, t: timings.has(f) ? timings.get(f) : median }))
    .sort((a, b) => b.t - a.t || (a.f < b.f ? -1 : 1));
  const shards = Array.from({ length: n }, () => ({ t: 0, files: [] }));
  for (const it of items) {
    let best = 0;
    for (let i = 1; i < n; i++) if (shards[i].t < shards[best].t) best = i;
    shards[best].t += it.t;
    shards[best].files.push(it.f);
  }
  shards.forEach((s) => s.files.sort());
  // The partition must cover every spec exactly once, whatever the timings say.
  const seen = shards.flatMap((s) => s.files).sort();
  if (seen.length !== specs.length || seen.some((f, i) => f !== specs[i])) die('internal: partition does not cover every spec exactly once');
  if (shards.some((s) => s.files.length === 0)) die('internal: empty shard');
  return shards;
}

// Anchored, escaped file filter: Playwright treats a CLI argument as a regular expression over the file path.
const filter = (f) => `${opts.dir.replace(/\/+$/, '')}/${f}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$';

if (cmd === 'list') {
  const m = /^(\d+)\/(\d+)$/.exec(opts.shard ?? '');
  if (!m) die(`--shard must be i/n, got '${opts.shard}'`);
  const [i, n] = [Number(m[1]), Number(m[2])];
  if (i < 1 || i > n) die(`shard ${i} is outside 1..${n}`);
  const shards = plan(n);
  process.stderr.write(`e2e-split: shard ${i}/${n}: ${shards[i - 1].files.length} files, about ${Math.round(shards[i - 1].t)} s of measured test time\n`);
  for (const f of shards[i - 1].files) process.stdout.write(`${filter(f)}\n`);
} else {
  const shards = plan(Number(opts.shards));
  const untimed = specs.filter((f) => !timings.has(f));
  shards.forEach((s, i) => console.log(`shard ${i + 1}/${shards.length}: ~${Math.round(s.t)} s, ${s.files.length} files: ${s.files.join(' ')}`));
  if (untimed.length) console.log(`untimed (median ${median} s each): ${untimed.join(' ')}`);
  console.log(`e2e-split: OK: ${specs.length} spec files in ${shards.length} shards, each exactly once`);
}

#!/usr/bin/env node
// Migration admission for the Deploy Kawalys workflow (BACK-174 S3). Kawalys BUILD; it judges nothing itself: the
// migration classes come from the B6 classifier (server/src/db/migration-risk.ts, checkMigration), loaded by path so
// this script does not depend on that module being on main yet.
//
//   node deploy-admission.mjs --classifier <module> --applied <file> --migrations-dir <dir>
//
// --applied: the migration names the host reports as applied (KAWALYS_APPLIED lines of KawalysDeployPlan), one per
// line. --migrations-dir: server/migrations at the release SHA. Pending = the release's *.sql files after the applied
// ones. The applied list must be an exact prefix of the release's sorted list: a gap, a reorder, a repeat or a name
// the release does not have (a downgrade) refuses.
//
// Prints exactly one line on stdout and exits 0 when admitted:
//   none                  nothing pending
//   additive:<sha256>     every pending file declared additive, detected additive, no problems; the hash is sha256 of
//                         the pending names sorted ascending (code-unit order, as LC_ALL=C sort), each followed by "\n"
// Anything else refuses (exit 1, nothing on stdout, the reason on stderr): a risky, destructive or undeclared pending
// file, or a classifier module that is missing, does not load, lacks checkMigration, throws or answers in another shape.
// The classifier is loaded even when nothing is pending: unknown is never healthy. Usage errors exit 2.
// A .ts classifier needs a Node that strips types (22.18+, 24); the workflow sets up Node 24.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const NAME_RE = /^[0-9]{4}_[a-z0-9_]+\.sql$/;
const CLASSES = new Set(['additive', 'risky', 'destructive']);

class Refusal extends Error {}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    if (!['--classifier', '--applied', '--migrations-dir'].includes(key) || argv[i + 1] === undefined) {
      throw new Refusal(`usage: deploy-admission.mjs --classifier <module> --applied <file> --migrations-dir <dir> (bad argument ${String(key).slice(0, 40)})`);
    }
    args[key.slice(2)] = argv[i + 1];
  }
  for (const k of ['classifier', 'applied', 'migrations-dir']) {
    if (!args[k]) throw new Refusal(`usage: --${k} is required`);
  }
  return args;
}

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function releaseMigrations(dir) {
  let files;
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.sql'));
  } catch {
    throw new Refusal(`cannot read the migrations directory ${dir}`);
  }
  const badName = files.find((f) => !NAME_RE.test(f));
  if (badName !== undefined) throw new Refusal(`release migration file name is not NNNN_name.sql: ${JSON.stringify(badName.slice(0, 80))}`);
  return files.sort(byCodeUnit);
}

function appliedList(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new Refusal(`cannot read the applied list ${file}`);
  }
  const names = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '');
  const badName = names.find((n) => !NAME_RE.test(n));
  if (badName !== undefined) throw new Refusal(`applied migration name is not NNNN_name.sql: ${JSON.stringify(badName.slice(0, 80))}`);
  return names;
}

/** The release's files after the applied prefix; refuses unless applied is exactly a prefix of the release list. */
function pendingAfter(release, applied) {
  if (applied.length > release.length) throw new Refusal('the host has applied more migrations than the release has (downgrade)');
  applied.forEach((name, i) => {
    if (release[i] !== name) {
      throw new Refusal(release.includes(name)
        ? `applied list is not a prefix of the release list: position ${i + 1} is ${name}, the release expects ${release[i]}`
        : `the host has applied ${name}, which the release does not have (downgrade)`);
    }
  });
  return release.slice(applied.length);
}

async function loadClassifier(path) {
  let mod;
  try {
    mod = await import(pathToFileURL(resolve(path)).href);
  } catch (err) {
    throw new Refusal(`cannot load the classifier ${path}: ${String(err?.code ?? err?.name ?? 'error')}`);
  }
  if (typeof mod.checkMigration !== 'function') throw new Refusal(`the classifier ${path} does not export checkMigration`);
  return mod.checkMigration;
}

function judge(checkMigration, dir, file) {
  let result;
  try {
    result = checkMigration(file, readFileSync(join(dir, file), 'utf8'));
  } catch {
    throw new Refusal(`the classifier failed on ${file}`);
  }
  const detected = result?.detected?.class;
  if (!CLASSES.has(detected) || !Array.isArray(result?.problems)) throw new Refusal(`the classifier answered in an unknown shape for ${file}`);
  if (result.problems.length > 0) throw new Refusal(`${file}: ${result.problems.map(String).join('; ').slice(0, 400)}`);
  if (result.declared === undefined) throw new Refusal(`${file}: undeclared migration class`);
  if (result.declared !== 'additive' || detected !== 'additive') {
    throw new Refusal(`${file}: declared ${String(result.declared)}, detected ${detected}; only additive migrations deploy automatically`);
  }
}

async function main(argv) {
  const args = parseArgs(argv);
  const release = releaseMigrations(args['migrations-dir']);
  const applied = appliedList(args.applied);
  const checkMigration = await loadClassifier(args.classifier);
  const pending = pendingAfter(release, applied);
  for (const file of pending) judge(checkMigration, args['migrations-dir'], file);
  if (pending.length === 0) return 'none';
  const hash = createHash('sha256').update(pending.map((n) => `${n}\n`).join('')).digest('hex');
  return `additive:${hash}`;
}

main(process.argv.slice(2)).then(
  (plan) => {
    process.stdout.write(`${plan}\n`);
  },
  (err) => {
    if (!(err instanceof Refusal)) {
      console.error('deploy-admission: REFUSED: unexpected error');
      process.exitCode = 1;
      return;
    }
    console.error(`deploy-admission: REFUSED: ${err.message}`);
    process.exitCode = err.message.startsWith('usage') ? 2 : 1;
  },
);

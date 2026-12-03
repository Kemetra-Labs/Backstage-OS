// BACK-221: CircleCI setup step. CircleCI runs the heavy browser suite only when GitLab will wait for it, so it never duplicates
// the native suite and never runs for a change Smart CI would not test:
//   1. .circleci/heavy-suite.json (committed, reviewed) must say executor=circleci; `native` (the default) ends here: GitLab runs
//      the suite on its own runners and CircleCI does nothing.
//   2. The canonical Smart CI classifier (.github/scripts/classify-changes.sh, the one GitLab's select-suites.sh runs) must select
//      app_e2e for this commit, with the same base GitLab uses: the merge base with the default branch for a merge request
//      branch, the previous revision for the default branch (none known: a full run, a superset of GitLab's selection).
//   3. Only then is the pipeline continued with .circleci/heavy.yml, sized by heavy-suite.json (validated here).
// A disagreement with GitLab's selection never passes silently: if GitLab selects the suite and CircleCI did not, GitLab's
// verifier finds no kawalys-heavy workflow and fails.
// Env: CIRCLE_BRANCH, BASE_REVISION (pipeline.git.base_revision), CIRCLE_CONTINUATION_KEY.
// Test hooks: HEAVY_CONFIG, CLASSIFIER, SELECT_BASE_REF (default origin/main, fetched first), SELECT_DRY_RUN=1 (print the
// continuation instead of calling CircleCI; the key is never printed). Tests: .circleci/test-select.sh. Node built-ins only.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const env = process.env;
const DEFAULT_BRANCH = 'main';
const fail = (msg) => { console.error(`[FAIL] ${msg}`); process.exit(1); };
const configPath = env.HEAVY_CONFIG || '.circleci/heavy-suite.json';
const continuationPath = '.circleci/heavy.yml';
const classifier = env.CLASSIFIER || '.github/scripts/classify-changes.sh';

let cfg;
try { cfg = JSON.parse(readFileSync(configPath, 'utf8')); } catch (e) { fail(`cannot read ${configPath}: ${e.message}`); }
const RESOURCE_CLASSES = ['medium', 'medium+', 'large', 'xlarge', '2xlarge'];
const int = (v, lo, hi, name) => {
  if (!Number.isInteger(v) || v < lo || v > hi) fail(`${name} must be an integer from ${lo} to ${hi}, got ${JSON.stringify(v)}`);
  return v;
};
if (!['native', 'circleci'].includes(cfg.executor)) fail(`executor must be native or circleci, got ${JSON.stringify(cfg.executor)}`);
if (!RESOURCE_CLASSES.includes(cfg.browser_resource_class)) {
  fail(`browser_resource_class must be one of ${RESOURCE_CLASSES.join(', ')}, got ${JSON.stringify(cfg.browser_resource_class)}`);
}
const parameters = {
  'browser-resource-class': cfg.browser_resource_class,
  workers: int(cfg.workers, 1, 4, 'workers'),
  'chromium-nodes': int(cfg.nodes?.chromium, 1, 10, 'nodes.chromium'),
  'webkit-nodes': int(cfg.nodes?.webkit, 1, 10, 'nodes.webkit'),
};
for (const p of ['chromium', 'webkit']) {
  const a = cfg.allowed_skips?.[p];
  if (!Array.isArray(a) || !a.every((x) => Array.isArray(x) && x.length === 2 && x.every((s) => typeof s === 'string' && s))) {
    fail(`allowed_skips.${p} must be a list of [spec file, reason] pairs`);
  }
}

if (cfg.executor !== 'circleci') {
  console.log('executor=native: GitLab runs the heavy suite on its own runners; CircleCI does nothing for this commit');
  process.exit(0);
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const branch = env.CIRCLE_BRANCH || fail('CIRCLE_BRANCH is not set');
let event, base;
if (branch === DEFAULT_BRANCH) {
  event = 'push';
  base = /^[0-9a-f]{40}$/.test(env.BASE_REVISION || '') ? env.BASE_REVISION : '';
} else {
  event = 'pull_request';
  const ref = env.SELECT_BASE_REF || `origin/${DEFAULT_BRANCH}`;
  if (ref === `origin/${DEFAULT_BRANCH}`) git('fetch', '--quiet', 'origin', `+refs/heads/${DEFAULT_BRANCH}:refs/remotes/origin/${DEFAULT_BRANCH}`);
  try { base = git('merge-base', 'HEAD', ref); } catch { fail(`no merge base between HEAD and ${ref}`); }
}
console.log(`Smart CI: event=${event} base=${base || '(none: full run)'} branch=${branch}`);
let out;
try { out = execFileSync('bash', [classifier, event, base, 'HEAD'], { encoding: 'utf8' }); } catch (e) { fail(`classifier failed: ${e.message}`); }
process.stdout.write(out);
const flags = out.split('\n').filter((l) => /^app_e2e=/.test(l));
if (flags.length !== 1 || !/^app_e2e=(true|false)$/.test(flags[0])) fail('the classifier must print app_e2e=true|false exactly once');
if (flags[0] === 'app_e2e=false') {
  console.log('app_e2e=false: this change does not need the browser suite; no CircleCI work');
  process.exit(0);
}

const body = { 'continuation-key': env.CIRCLE_CONTINUATION_KEY || '', configuration: readFileSync(continuationPath, 'utf8'), parameters };
if (env.SELECT_DRY_RUN === '1') {
  console.log(`CONTINUE ${JSON.stringify(parameters)}`);
  process.exit(0);
}
if (!body['continuation-key']) fail('CIRCLE_CONTINUATION_KEY is not set (is this a setup workflow?)');
const res = await fetch('https://circleci.com/api/v2/pipeline/continue', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
if (!res.ok) fail(`continuing the pipeline failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
console.log(`continued with kawalys-heavy: ${JSON.stringify(parameters)}`);

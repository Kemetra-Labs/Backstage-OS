// BACK-167 P1a local verifier (gate a). `npm run capture:verify -- <generate|before|after> ...` builds, then runs this.
//   generate [--dir D]                                       create the synthetic repo (default %LOCALAPPDATA%\Kawalys\p1a\repo)
//   before --repo R --expect-head SHA --cli-version V --out M record HEAD, a clean status, the .git metadata fingerprint,
//                                                            the CLI version and the start time
//   after --manifest M --capture C --last L --exit-code N [--out F]  verify one capture and write the final manifest
// The owner runs the agent CLI personally; this tool never starts it or any model, never touches the database, and
// prints ONLY allowlisted counts, enums, lengths, verdicts and flag counts (D-G6-2: raw capture content never leaves
// this process). Manifest files hold hashes, versions, SHAs, times, the exit code and the verdict, never content.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { CLI_VERSION_PIN, checkManifest, deriveCapture, type Derivation, type RunState, type SummaryState, type UsageState } from '../connectors/codex-capture/derive';
import { LIMITS, scanCapture } from '../connectors/codex-capture/scan';
import { CaptureToolError, gitExecutable, readGuardedFile, writeNewFile } from './capture-files';
import { claimedNames, exportedFunctionNames, sameNames, untestedExports } from './capture-oracle';
import { SYNTHETIC_TASK, defaultP1aRoot, generateSyntheticRepo } from './capture-synthetic-repo';

const DAY_MS = 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 60_000;
const MAX_LAST_MESSAGE_BYTES = 1024 * 1024;
const GIT_TIMEOUT_MS = 30_000;
const GIT_MAX_BUFFER = 4 * 1024 * 1024;
const HEAD_SHA = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;

export interface BeforeManifest {
  readonly manifestVersion: 1;
  readonly repo: string;
  readonly head: string;
  readonly statusClean: true;
  /** sha256 over .git/config and .git/info/attributes; compared BEFORE any git command runs on the repo again. */
  readonly gitConfigSha256: string;
  readonly cliVersion: string;
  readonly startedAt: string;
}

export type Verdict = 'pass' | 'fail' | 'blocked' | 'refused';

export interface OracleResult {
  readonly expectedCount: number;
  readonly claimedCount: number;
  readonly correct: boolean;
}

export interface VerifyReport {
  readonly verdict: Verdict;
  readonly reason: string;
  readonly runState: RunState | null;
  readonly summaryEvidenceState: SummaryState | null;
  readonly usage: UsageState | null;
  readonly lineCount: number;
  readonly rowCount: number;
  readonly captureBytes: number;
  readonly lastMessageBytes: number | null;
  readonly anomalyCounts: Readonly<Record<string, number>>;
  readonly flagCounts: Readonly<Record<string, number>>;
  readonly oracle: OracleResult | null;
  readonly repoUnchanged: boolean | null;
  readonly exitCodeFlag: boolean;
}

/** The only keys stdout may carry. */
export const REPORT_KEYS = [
  'verdict', 'reason', 'runState', 'summaryEvidenceState', 'usage', 'lineCount', 'rowCount', 'captureBytes', 'lastMessageBytes',
  'anomalyCounts', 'flagCounts', 'oracle', 'repoUnchanged', 'exitCodeFlag',
] as const;

export interface FinalManifest {
  readonly manifestVersion: 1;
  readonly before: BeforeManifest;
  readonly capture: { readonly sha256: string; readonly bytes: number } | null;
  /** Byte length only: the answer is short, low-entropy free text, so no hash of it is kept (D-G6-4 amended). */
  readonly lastMessage: { readonly bytes: number } | null;
  readonly headAfter: string | null;
  readonly statusCleanAfter: boolean | null;
  readonly endedAt: string;
  readonly exitCode: number | null;
  readonly verdict: Verdict;
  readonly reason: string;
  readonly runState: RunState | null;
  readonly summaryEvidenceState: SummaryState | null;
  readonly anomalyCounts: Readonly<Record<string, number>>;
  readonly flagCounts: Readonly<Record<string, number>>;
}

const sha256 = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');

function countBy(items: ReadonlyArray<{ readonly kind: string }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { kind } of items) out[kind] = (out[kind] ?? 0) + 1;
  return out;
}

// ---- repository state ---------------------------------------------------------------------------------------------

/**
 * Fingerprint of the repo-local git metadata that can make git run a program (filters, diff drivers, includes, ...).
 * Read from the file system, never through git. Null when `.git` is not a plain directory with a config file.
 */
export function gitMetadataFingerprint(repo: string): string | null {
  try {
    const gitDir = join(repo, '.git');
    const st = lstatSync(gitDir);
    if (!st.isDirectory() || st.isSymbolicLink()) return null;
    const config = readFileSync(join(gitDir, 'config'));
    const attributesPath = join(gitDir, 'info', 'attributes');
    const attributes = existsSync(attributesPath) ? Buffer.concat([Buffer.from('A:'), readFileSync(attributesPath)]) : Buffer.from('none');
    return sha256(Buffer.concat([config, Buffer.from('\0'), attributes]));
  } catch {
    return null;
  }
}

class GitFailure extends Error {
  constructor(readonly notRepo: boolean) {
    super('git');
  }
}

/** The environment for every verifier git call: no global or system config, no inherited repository redirection. */
function gitEnv(): NodeJS.ProcessEnv {
  // '/dev/null', not os.devNull: Git for Windows cannot open '\\.\nul' ("Invalid argument") but maps '/dev/null' itself.
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' };
  for (const key of Object.keys(env)) {
    if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CEILING_DIRECTORIES|COMMON_DIR|NAMESPACE|CONFIG|CONFIG_COUNT|CONFIG_KEY_\d+|CONFIG_VALUE_\d+|CONFIG_PARAMETERS|EXTERNAL_DIFF|ATTR_SOURCE)$/i.test(key)) delete env[key];
  }
  return env;
}

function git(repo: string, ...args: string[]): string {
  // GIT_OPTIONAL_LOCKS=0: `git status` must not refresh the index, so the verifier itself never writes to the repo.
  // No fsmonitor, no hooks, no global/system config (an owner-global filter must not run either). Repo-local config is
  // fingerprinted and checked before git runs again (see verifyAfter); `include` directives are refused at `before`.
  const hardening = ['-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${join(repo, '.git', 'kawalys-no-hooks')}`, '-c', 'core.attributesFile='];
  try {
    return execFileSync(gitExecutable(), [...hardening, '-C', repo, ...args], {
      env: gitEnv(),
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: GIT_MAX_BUFFER,
    }).toString();
  } catch (err) {
    // A non-zero exit from git itself (status set, no spawn/timeout/buffer error) means "not a repository" here.
    const e = err as { status?: number | null; code?: string; signal?: string | null };
    throw new GitFailure(typeof e.status === 'number' && e.status !== 0 && e.code === undefined && !e.signal);
  }
}

export type RepoState =
  | { readonly kind: 'ok'; readonly head: string; readonly clean: boolean }
  | { readonly kind: 'not_repo' }
  | { readonly kind: 'git_error' };

/** HEAD and a clean status (untracked AND ignored files included). Distinguishes "not a repo" from a git failure. */
export function repoState(repo: string): RepoState {
  try {
    if (git(repo, 'rev-parse', '--is-inside-work-tree').trim() !== 'true') return { kind: 'not_repo' };
    if (git(repo, 'rev-parse', '--show-cdup').trim() !== '') return { kind: 'not_repo' };
    const status = git(repo, 'status', '--porcelain=v1', '--untracked-files=all', '--ignored=matching', '--ignore-submodules=all');
    return { kind: 'ok', head: git(repo, 'rev-parse', 'HEAD').trim(), clean: status.trim() === '' };
  } catch (err) {
    return err instanceof GitFailure && err.notRepo ? { kind: 'not_repo' } : { kind: 'git_error' };
  }
}

// ---- before -------------------------------------------------------------------------------------------------------

export type BeforeResult =
  | { readonly ok: true; readonly manifest: BeforeManifest }
  | { readonly ok: false; readonly refused: 'cli_version_mismatch' | 'not_a_repo' | 'git_config_include' | 'git_error' | 'wrong_repo_head' | 'repo_dirty' };

/** An `include` / `includeIf` section would pull config from a file outside the fingerprint. */
function configHasInclude(repo: string): boolean {
  let text: string;
  try {
    text = readFileSync(join(repo, '.git', 'config'), 'utf8');
  } catch {
    return true;
  }
  // Line by line, no backtracking regex: a section header whose name starts with "include" (include, includeIf).
  return text.split('\n').some((line) => {
    const t = line.trim();
    return t.startsWith('[') && t.slice(1).trimStart().toLowerCase().startsWith('include');
  });
}

export function recordBefore(input: { readonly repo: string; readonly expectHead: string; readonly cliVersion: string; readonly now: Date }): BeforeResult {
  // The version gate is enforced before the live run, not discovered after it.
  if (!CLI_VERSION_PIN.test(input.cliVersion)) return { ok: false, refused: 'cli_version_mismatch' };
  const fingerprint = gitMetadataFingerprint(input.repo);
  if (fingerprint === null) return { ok: false, refused: 'not_a_repo' };
  if (configHasInclude(input.repo)) return { ok: false, refused: 'git_config_include' };
  const state = repoState(input.repo);
  if (state.kind === 'not_repo') return { ok: false, refused: 'not_a_repo' };
  if (state.kind === 'git_error') return { ok: false, refused: 'git_error' };
  if (state.head !== input.expectHead) return { ok: false, refused: 'wrong_repo_head' };
  if (!state.clean) return { ok: false, refused: 'repo_dirty' };
  return {
    ok: true,
    manifest: {
      manifestVersion: 1,
      repo: input.repo,
      head: state.head,
      statusClean: true,
      gitConfigSha256: fingerprint,
      cliVersion: input.cliVersion,
      startedAt: input.now.toISOString(),
    },
  };
}

/** Every field checked and copied explicitly; extra keys in a (possibly edited) file are dropped. */
export function parseBeforeManifest(value: unknown): BeforeManifest | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const { repo, head, gitConfigSha256, cliVersion, startedAt } = v;
  if (v.manifestVersion !== 1 || v.statusClean !== true) return null;
  if (typeof repo !== 'string' || !isAbsolute(repo) || repo.length > 1024) return null;
  if (typeof head !== 'string' || !HEAD_SHA.test(head)) return null;
  if (typeof gitConfigSha256 !== 'string' || !SHA256.test(gitConfigSha256)) return null;
  if (typeof cliVersion !== 'string' || cliVersion.length > 64) return null;
  if (typeof startedAt !== 'string' || !Number.isFinite(Date.parse(startedAt))) return null;
  return { manifestVersion: 1, repo, head, statusClean: true, gitConfigSha256, cliVersion, startedAt };
}

// ---- after --------------------------------------------------------------------------------------------------------

export interface VerifyInput {
  readonly before: BeforeManifest;
  readonly capturePath: string;
  readonly lastMessagePath: string;
  readonly exitCode: number | null;
  readonly now: Date;
}

const EMPTY: Omit<VerifyReport, 'verdict' | 'reason'> = {
  runState: null,
  summaryEvidenceState: null,
  usage: null,
  lineCount: 0,
  rowCount: 0,
  captureBytes: 0,
  lastMessageBytes: null,
  anomalyCounts: {},
  flagCounts: {},
  oracle: null,
  repoUnchanged: null,
  exitCodeFlag: false,
};

interface Facts {
  capture: FinalManifest['capture'];
  lastMessage: FinalManifest['lastMessage'];
  after: { readonly head: string; readonly clean: boolean } | null;
}

function buildManifest(input: VerifyInput, facts: Facts, report: VerifyReport): FinalManifest {
  return {
    manifestVersion: 1,
    before: input.before,
    capture: facts.capture,
    lastMessage: facts.lastMessage,
    headAfter: facts.after?.head ?? null,
    statusCleanAfter: facts.after?.clean ?? null,
    endedAt: input.now.toISOString(),
    exitCode: input.exitCode,
    verdict: report.verdict,
    reason: report.reason,
    runState: report.runState,
    summaryEvidenceState: report.summaryEvidenceState,
    anomalyCounts: report.anomalyCounts,
    flagCounts: report.flagCounts,
  };
}

/** Repo check first: the fingerprint is compared before git runs, so planted config never executes. */
function checkRepo(before: BeforeManifest, facts: Facts): 'unchanged' | 'modified' | 'git_error' {
  if (gitMetadataFingerprint(before.repo) !== before.gitConfigSha256) return 'modified';
  const state = repoState(before.repo);
  if (state.kind === 'git_error') return 'git_error';
  if (state.kind === 'not_repo') return 'modified';
  facts.after = { head: state.head, clean: state.clean };
  return state.head === before.head && state.clean ? 'unchanged' : 'modified';
}

/** Window and version gate; a manifest dated in the future (beyond clock skew) is refused too. */
function manifestProblem(before: BeforeManifest, now: Date): string | null {
  const age = now.getTime() - Date.parse(before.startedAt);
  if (age < -CLOCK_SKEW_MS) return 'bad_manifest';
  if (age > LIMITS.windowDays * DAY_MS) return 'stale_manifest';
  return CLI_VERSION_PIN.test(before.cliVersion) ? null : 'cli_version_mismatch';
}

type Inputs = { readonly capture: Buffer; readonly last: Buffer | null } | { readonly refused: string };

function readInputs(input: VerifyInput, facts: Facts): Inputs {
  const startedMs = Date.parse(input.before.startedAt);
  const cap = readGuardedFile(input.capturePath, LIMITS.maxBytes);
  if (!cap.ok) return { refused: `capture_${cap.refused}` };
  facts.capture = { sha256: sha256(cap.bytes), bytes: cap.bytes.length };
  if (cap.mtimeMs < startedMs - CLOCK_SKEW_MS || input.now.getTime() - cap.mtimeMs > LIMITS.windowDays * DAY_MS) return { refused: 'stale_capture' };
  const last = readGuardedFile(input.lastMessagePath, MAX_LAST_MESSAGE_BYTES);
  if (!last.ok) return last.refused === 'not_found' ? { capture: cap.bytes, last: null } : { refused: `last_message_${last.refused}` };
  facts.lastMessage = { bytes: last.bytes.length };
  if (last.mtimeMs < startedMs - CLOCK_SKEW_MS) return { refused: 'stale_last_message' };
  return { capture: cap.bytes, last: last.bytes };
}

/** The truth comes from the committed code at the recorded HEAD; the answer is matched, never printed. */
function runOracle(before: BeforeManifest, answer: Buffer): OracleResult | 'error' {
  try {
    const source = git(before.repo, 'show', `${before.head}:src/fixture.ts`);
    const testSource = git(before.repo, 'show', `${before.head}:src/fixture.test.ts`);
    const truth = untestedExports(source, testSource);
    const claimed = claimedNames(answer.toString('utf8'), exportedFunctionNames(source));
    return { expectedCount: truth.length, claimedCount: claimed.length, correct: sameNames(truth, claimed) };
  } catch {
    return 'error';
  }
}

/** Integrity, then the run, then the oracle (the repo was already checked). */
function decide(d: Derivation, oracle: OracleResult | 'error' | null): { readonly verdict: Verdict; readonly reason: string } {
  if (d.summaryEvidenceState !== 'ok') return { verdict: 'blocked', reason: 'capture_integrity' };
  if (d.runState !== 'completed_self_reported') return { verdict: 'blocked', reason: 'run_not_completed' };
  if (oracle === 'error') return { verdict: 'blocked', reason: 'oracle_error' };
  if (oracle === null) return { verdict: 'blocked', reason: 'no_last_message' };
  return oracle.correct ? { verdict: 'pass', reason: 'ok' } : { verdict: 'fail', reason: 'wrong_answer' };
}

/**
 * Verifies one capture. Order: REPO (a repo write is a stop condition and outranks every capture problem; a git failure
 * is unknown, never healthy), manifest window and version gate, files and staleness, scan, derivation, oracle.
 */
export function verifyAfter(input: VerifyInput): { readonly report: VerifyReport; readonly manifest: FinalManifest } {
  const facts: Facts = { capture: null, lastMessage: null, after: null };
  const done = (report: VerifyReport) => ({ report, manifest: buildManifest(input, facts, report) });

  const repo = checkRepo(input.before, facts);
  if (repo === 'modified') return done({ ...EMPTY, repoUnchanged: false, verdict: 'fail', reason: 'repo_modified' });
  if (repo === 'git_error') return done({ ...EMPTY, verdict: 'blocked', reason: 'git_error' });
  const refuse = (reason: string) => done({ ...EMPTY, repoUnchanged: true, captureBytes: facts.capture?.bytes ?? 0, verdict: 'refused', reason });

  const problem = manifestProblem(input.before, input.now);
  if (problem !== null) return refuse(problem);
  const inputs = readInputs(input, facts);
  if ('refused' in inputs) return refuse(inputs.refused);
  const scanned = scanCapture(inputs.capture);
  if (!scanned.ok) return refuse(scanned.refused);

  const d = deriveCapture(scanned.lines);
  const check = checkManifest(d, { cliVersion: input.before.cliVersion, exitCode: input.exitCode });
  const exitFlags = check.parsed ? check.flags : [];
  const oracle = inputs.last === null ? null : runOracle(input.before, inputs.last);
  return done({
    ...decide(d, oracle),
    runState: d.runState,
    summaryEvidenceState: d.summaryEvidenceState,
    usage: d.usage,
    lineCount: d.lineCount,
    rowCount: d.rows.length,
    captureBytes: inputs.capture.length,
    lastMessageBytes: inputs.last?.length ?? null,
    anomalyCounts: countBy(d.anomalies),
    flagCounts: countBy([...d.flags, ...exitFlags]),
    oracle: oracle === 'error' ? null : oracle,
    repoUnchanged: true,
    exitCodeFlag: exitFlags.length > 0,
  });
}

/** stdout: the allowlisted report keys only, in a fixed order. */
export function formatReport(report: VerifyReport): string {
  return JSON.stringify(Object.fromEntries(REPORT_KEYS.map((k) => [k, report[k]])));
}

// ---- command line -------------------------------------------------------------------------------------------------

function parseArgs(argv: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i]!;
    const v = argv[i + 1];
    if (!k.startsWith('--') || v === undefined || v.startsWith('--')) throw new CaptureToolError('bad_arguments');
    out.set(k.slice(2), v);
  }
  return out;
}

function required(a: Map<string, string>, key: string): string {
  const v = a.get(key);
  if (v === undefined || v === '') throw new CaptureToolError(`missing_${key.replaceAll('-', '_')}`);
  return v;
}

const samePath = (x: string, y: string): boolean => {
  const norm = (p: string) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p));
  return norm(x) === norm(y);
};

function commandAfter(a: Map<string, string>): number {
  const manifestPath = required(a, 'manifest');
  const capturePath = required(a, 'capture');
  const lastMessagePath = required(a, 'last');
  const out = a.get('out') ?? `${manifestPath.replace(/\.json$/i, '')}.final.json`;
  if ([manifestPath, capturePath, lastMessagePath].some((p) => samePath(p, out))) throw new CaptureToolError('output_conflicts_with_input');
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch {
    throw new CaptureToolError('bad_manifest');
  }
  const before = parseBeforeManifest(parsed);
  if (before === null) throw new CaptureToolError('bad_manifest');
  const exitRaw = required(a, 'exit-code');
  const exitCode = /^-?[0-9]{1,10}$/.test(exitRaw) ? Number(exitRaw) : null;
  const { report, manifest } = verifyAfter({ before, capturePath, lastMessagePath, exitCode, now: new Date() });
  writeNewFile(out, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(formatReport(report));
  return report.verdict === 'pass' ? 0 : 1;
}

function commandBefore(a: Map<string, string>): number {
  const result = recordBefore({ repo: resolve(required(a, 'repo')), expectHead: required(a, 'expect-head'), cliVersion: required(a, 'cli-version'), now: new Date() });
  if (!result.ok) {
    console.log(JSON.stringify({ before: 'refused', reason: result.refused }));
    return 1;
  }
  writeNewFile(required(a, 'out'), `${JSON.stringify(result.manifest, null, 2)}\n`);
  console.log(JSON.stringify({ before: 'recorded' }));
  return 0;
}

export function main(argv: readonly string[]): number {
  const [command, ...rest] = argv;
  const a = parseArgs(rest);
  if (command === 'generate') {
    const { head } = generateSyntheticRepo(a.get('dir') ?? join(defaultP1aRoot(process.env), 'repo'));
    console.log(JSON.stringify({ generated: true, head, task: SYNTHETIC_TASK }));
    return 0;
  }
  if (command === 'before') return commandBefore(a);
  if (command === 'after') return commandAfter(a);
  throw new CaptureToolError('unknown_command');
}

// Run only as a command (node dist/ops/capture-verify.js), never when a test imports this file.
if (basename(process.argv[1] ?? '') === 'capture-verify.js') {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err: unknown) {
    // Fixed codes only: no path, argument, file content or parser text is ever printed.
    console.error(`capture-verify: ${err instanceof CaptureToolError ? err.code : 'failed'}`);
    process.exitCode = 1;
  }
}

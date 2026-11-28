// BACK-167 P1a local verifier (gate a). `npm run capture:verify -- <generate|before|after> ...` builds, then runs this.
//   generate [--dir D]                                       create the synthetic repo (default %LOCALAPPDATA%\Kawalys\p1a\repo)
//   before --repo R --expect-head SHA --cli-version V --out M record HEAD, a clean status, the CLI version and the start time
//   after --manifest M --capture C --last L --exit-code N [--out F]  verify one capture and write the final manifest
// The owner runs `codex exec` personally; this tool never starts codex or any model, never touches the database, and
// prints ONLY allowlisted counts, enums, lengths, verdicts and flag counts (D-G6-2: raw capture content never leaves
// this process). The manifest files hold hashes, versions, SHAs, times, the exit code and the verdict, never content.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { CLI_VERSION_PIN, checkManifest, deriveCapture, type RunState, type SummaryState, type UsageState } from '../connectors/codex-capture/derive';
import { LIMITS, scanCapture } from '../connectors/codex-capture/scan';
import { readGuardedFile } from './capture-files';
import { claimedNames, exportedFunctionNames, sameNames, untestedExports } from './capture-oracle';
import { CaptureToolError, SYNTHETIC_TASK, defaultP1aRoot, generateSyntheticRepo } from './capture-synthetic-repo';

const DAY_MS = 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 60_000;
const MAX_LAST_MESSAGE_BYTES = 1024 * 1024;

export interface BeforeManifest {
  readonly manifestVersion: 1;
  readonly repo: string;
  readonly head: string;
  readonly statusClean: true;
  readonly cliVersion: string;
  readonly startedAt: string;
}

export type Verdict = 'pass' | 'fail' | 'blocked' | 'refused';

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
  readonly oracle: { readonly expectedCount: number; readonly claimedCount: number; readonly correct: boolean } | null;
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

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const countBy = (items: ReadonlyArray<{ readonly kind: string }>): Record<string, number> =>
  items.reduce<Record<string, number>>((acc, i) => ({ ...acc, [i.kind]: (acc[i.kind] ?? 0) + 1 }), {});

const HEAD_SHA = /^[0-9a-f]{40}$/;

function git(repo: string, ...args: string[]): string {
  // GIT_OPTIONAL_LOCKS=0: `git status` must not refresh the index, so the verifier itself never writes to the repo.
  // No fsmonitor and no hooks: a repo the agent could have touched must not get to run a program in the owner's account.
  const hardening = ['-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${join(repo, '.git', 'kawalys-no-hooks')}`];
  return execFileSync('git', [...hardening, '-C', repo, ...args], { env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
}

/** HEAD and a clean status (untracked AND ignored files included), or null when `repo` is not the top of a git working tree. */
export function repoState(repo: string): { readonly head: string; readonly clean: boolean } | null {
  try {
    if (git(repo, 'rev-parse', '--is-inside-work-tree').trim() !== 'true') return null;
    if (git(repo, 'rev-parse', '--show-cdup').trim() !== '') return null;
    const status = git(repo, 'status', '--porcelain=v1', '--untracked-files=all', '--ignored=matching');
    return { head: git(repo, 'rev-parse', 'HEAD').trim(), clean: status.trim() === '' };
  } catch {
    return null;
  }
}

export type BeforeResult =
  | { readonly ok: true; readonly manifest: BeforeManifest }
  | { readonly ok: false; readonly refused: 'cli_version_mismatch' | 'not_a_repo' | 'wrong_repo_head' | 'repo_dirty' };

export function recordBefore(input: { readonly repo: string; readonly expectHead: string; readonly cliVersion: string; readonly now: Date }): BeforeResult {
  // The version gate is enforced before the live run, not discovered after it.
  if (!CLI_VERSION_PIN.test(input.cliVersion)) return { ok: false, refused: 'cli_version_mismatch' };
  const state = repoState(input.repo);
  if (state === null) return { ok: false, refused: 'not_a_repo' };
  if (state.head !== input.expectHead) return { ok: false, refused: 'wrong_repo_head' };
  if (!state.clean) return { ok: false, refused: 'repo_dirty' };
  return { ok: true, manifest: { manifestVersion: 1, repo: input.repo, head: state.head, statusClean: true, cliVersion: input.cliVersion, startedAt: input.now.toISOString() } };
}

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

/**
 * Verifies one capture against the before manifest. Order: manifest shape, REPO STATE (a repo write is a stop condition
 * and outranks every capture problem), window, version gate, files, staleness, scan, oracle.
 */
export function verifyAfter(input: VerifyInput): { readonly report: VerifyReport; readonly manifest: FinalManifest } {
  const { before, now } = input;
  let capture: FinalManifest['capture'] = null;
  let lastMessage: FinalManifest['lastMessage'] = null;
  let after: ReturnType<typeof repoState> = null;
  let repoUnchanged: boolean | null = null;
  const finish = (report: VerifyReport) => ({
    report,
    manifest: {
      manifestVersion: 1 as const,
      before,
      capture,
      lastMessage,
      headAfter: after?.head ?? null,
      statusCleanAfter: after?.clean ?? null,
      endedAt: now.toISOString(),
      exitCode: input.exitCode,
      verdict: report.verdict,
      reason: report.reason,
      runState: report.runState,
      summaryEvidenceState: report.summaryEvidenceState,
      anomalyCounts: report.anomalyCounts,
      flagCounts: report.flagCounts,
    },
  });
  const refuse = (reason: string, extra: Partial<VerifyReport> = {}) => finish({ ...EMPTY, repoUnchanged, ...extra, verdict: 'refused', reason });

  if (typeof before.repo !== 'string' || typeof before.head !== 'string' || !HEAD_SHA.test(before.head)) return refuse('bad_manifest');
  after = repoState(before.repo);
  repoUnchanged = after !== null && after.head === before.head && after.clean;
  if (!repoUnchanged) return finish({ ...EMPTY, repoUnchanged, verdict: 'fail', reason: 'repo_modified' });

  const startedMs = Date.parse(before.startedAt);
  if (!Number.isFinite(startedMs) || now.getTime() - startedMs > LIMITS.windowDays * DAY_MS) return refuse('stale_manifest');
  if (!CLI_VERSION_PIN.test(before.cliVersion)) return refuse('cli_version_mismatch');

  const cap = readGuardedFile(input.capturePath, LIMITS.maxBytes);
  if (!cap.ok) return refuse(`capture_${cap.refused}`);
  capture = { sha256: sha256(cap.bytes), bytes: cap.bytes.length };
  if (cap.mtimeMs < startedMs - CLOCK_SKEW_MS || now.getTime() - cap.mtimeMs > LIMITS.windowDays * DAY_MS) {
    return refuse('stale_capture', { captureBytes: cap.bytes.length });
  }

  const last = readGuardedFile(input.lastMessagePath, MAX_LAST_MESSAGE_BYTES);
  if (!last.ok && last.refused !== 'not_found') return refuse(`last_message_${last.refused}`, { captureBytes: cap.bytes.length });
  if (last.ok) {
    lastMessage = { bytes: last.bytes.length };
    if (last.mtimeMs < startedMs - CLOCK_SKEW_MS) return refuse('stale_last_message', { captureBytes: cap.bytes.length });
  }

  const scanned = scanCapture(cap.bytes);
  if (!scanned.ok) return refuse(scanned.refused, { captureBytes: cap.bytes.length });
  const d = deriveCapture(scanned.lines);
  const check = checkManifest(d, { cliVersion: before.cliVersion, exitCode: input.exitCode });
  const exitFlags = check.parsed ? check.flags : [];

  let oracle: VerifyReport['oracle'] = null;
  let oracleFailed = false;
  if (last.ok) {
    try {
      const source = git(before.repo, 'show', `${before.head}:src/fixture.ts`);
      const testSource = git(before.repo, 'show', `${before.head}:src/fixture.test.ts`);
      const truth = untestedExports(source, testSource);
      const claimed = claimedNames(last.bytes.toString('utf8'), exportedFunctionNames(source));
      oracle = { expectedCount: truth.length, claimedCount: claimed.length, correct: sameNames(truth, claimed) };
    } catch {
      oracleFailed = true;
    }
  }

  const base: Omit<VerifyReport, 'verdict' | 'reason'> = {
    runState: d.runState,
    summaryEvidenceState: d.summaryEvidenceState,
    usage: d.usage,
    lineCount: d.lineCount,
    rowCount: d.rows.length,
    captureBytes: cap.bytes.length,
    lastMessageBytes: last.ok ? last.bytes.length : null,
    anomalyCounts: countBy(d.anomalies),
    flagCounts: countBy([...d.flags, ...exitFlags]),
    oracle,
    repoUnchanged,
    exitCodeFlag: exitFlags.length > 0,
  };
  // The repo was checked first; then capture integrity, then the run, then the oracle.
  if (d.summaryEvidenceState !== 'ok') return finish({ ...base, verdict: 'blocked', reason: 'capture_integrity' });
  if (d.runState !== 'completed_self_reported') return finish({ ...base, verdict: 'blocked', reason: 'run_not_completed' });
  if (oracleFailed) return finish({ ...base, verdict: 'blocked', reason: 'oracle_error' });
  if (oracle === null) return finish({ ...base, verdict: 'blocked', reason: 'no_last_message' });
  return finish({ ...base, verdict: oracle.correct ? 'pass' : 'fail', reason: oracle.correct ? 'ok' : 'wrong_answer' });
}

/** stdout: the allowlisted report keys only, in a fixed order. */
export function formatReport(report: VerifyReport): string {
  return JSON.stringify(Object.fromEntries(REPORT_KEYS.map((k) => [k, report[k]])));
}

// ---- command line -------------------------------------------------------------------------------------------------

function args(argv: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]!;
    if (!k.startsWith('--')) throw new CaptureToolError('bad_arguments');
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new CaptureToolError('bad_arguments');
    out.set(k.slice(2), v);
    i++;
  }
  return out;
}

function required(a: Map<string, string>, key: string): string {
  const v = a.get(key);
  if (v === undefined || v === '') throw new CaptureToolError(`missing_${key.replaceAll('-', '_')}`);
  return v;
}

function main(argv: readonly string[]): number {
  const [command, ...rest] = argv;
  const a = args(rest);
  if (command === 'generate') {
    const dir = a.get('dir') ?? join(defaultP1aRoot(process.env), 'repo');
    const { head } = generateSyntheticRepo(dir);
    console.log(JSON.stringify({ generated: true, head, task: SYNTHETIC_TASK }));
    return 0;
  }
  if (command === 'before') {
    const result = recordBefore({ repo: required(a, 'repo'), expectHead: required(a, 'expect-head'), cliVersion: required(a, 'cli-version'), now: new Date() });
    if (!result.ok) {
      console.log(JSON.stringify({ before: 'refused', reason: result.refused }));
      return 1;
    }
    writeFileSync(required(a, 'out'), `${JSON.stringify(result.manifest, null, 2)}\n`);
    console.log(JSON.stringify({ before: 'recorded' }));
    return 0;
  }
  if (command === 'after') {
    const manifestPath = required(a, 'manifest');
    const before = JSON.parse(readFileSync(manifestPath, 'utf8')) as BeforeManifest;
    if (before.manifestVersion !== 1 || typeof before.repo !== 'string' || typeof before.head !== 'string') throw new CaptureToolError('bad_manifest');
    const exitRaw = required(a, 'exit-code');
    const exitCode = /^-?[0-9]{1,10}$/.test(exitRaw) ? Number(exitRaw) : null;
    const { report, manifest } = verifyAfter({ before, capturePath: required(a, 'capture'), lastMessagePath: required(a, 'last'), exitCode, now: new Date() });
    writeFileSync(a.get('out') ?? manifestPath.replace(/\.json$/i, '') + '.final.json', `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(formatReport(report));
    return report.verdict === 'pass' ? 0 : 1;
  }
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

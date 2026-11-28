// BACK-167 P1a: local verifier (manifest, git before/after, AST oracle, verdicts, allowlisted stdout) and the synthetic
// repo generator. Uses only the synthetic P0 fixtures and throwaway temp repos; never runs codex or any model.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path';
import { gitExecutable, resolveExecutable } from '../../../src/ops/capture-files';
import { execFileSync } from 'node:child_process';
import { claimedNames, untestedExports } from '../../../src/ops/capture-oracle';
import { SYNTHETIC_TASK, defaultP1aRoot, findEnclosingGitRepo, generateSyntheticRepo } from '../../../src/ops/capture-synthetic-repo';
import { jest } from '@jest/globals';
import { REPORT_KEYS, formatReport, main, parseBeforeManifest, recordBefore, verifyAfter, type BeforeManifest, type VerifyReport } from '../../../src/ops/capture-verify';

const FIXTURES = resolve(process.cwd(), '../docs/planning/BACK-167/p0-codex-exec-mapping/fixtures');
const CORRECT = 'Functions without tests: parseRow, formatTotal.';
const temps: string[] = [];

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kawalys-p1a-'));
  temps.push(dir);
  return dir;
}
afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

interface Setup {
  readonly repo: string;
  readonly head: string;
  readonly captures: string;
  readonly before: BeforeManifest;
  readonly t0: Date;
}

function setup(cliVersion = 'codex-cli 0.170.0'): Setup {
  const root = temp();
  const repo = join(root, 'repo');
  const { head } = generateSyntheticRepo(repo);
  const captures = join(root, 'captures');
  mkdirSync(captures);
  const t0 = new Date(Date.now() - 60_000);
  const r = recordBefore({ repo, expectHead: head, cliVersion, now: t0 });
  if (!r.ok) throw new Error(`before refused: ${r.refused}`);
  return { repo, head, captures, before: r.manifest, t0 };
}

function capture(s: Setup, fixture: string, answer: string | null = CORRECT): { capturePath: string; lastMessagePath: string } {
  const capturePath = join(s.captures, 'run.jsonl');
  copyFileSync(join(FIXTURES, fixture), capturePath);
  // copyFileSync keeps the fixture's old modification time on Windows; a real capture is written during the run.
  const fresh = new Date();
  utimesSync(capturePath, fresh, fresh);
  const lastMessagePath = join(s.captures, 'last.txt');
  rmSync(lastMessagePath, { force: true });
  if (answer !== null) writeFileSync(lastMessagePath, answer);
  return { capturePath, lastMessagePath };
}

function run(s: Setup, fixture: string, opts: { answer?: string | null; exitCode?: number | null; now?: Date } = {}): VerifyReport {
  const files = capture(s, fixture, opts.answer === undefined ? CORRECT : opts.answer);
  return verifyAfter({ before: s.before, ...files, exitCode: opts.exitCode === undefined ? 0 : opts.exitCode, now: opts.now ?? new Date() }).report;
}

describe('synthetic repo generator', () => {
  it('is deterministic: two generations have the same HEAD', () => {
    const a = generateSyntheticRepo(join(temp(), 'repo'));
    const b = generateSyntheticRepo(join(temp(), 'repo'));
    expect(a.head).toMatch(/^[0-9a-f]{40}$/);
    expect(b.head).toBe(a.head);
  });

  it('refuses to create the repo inside an existing git repository', () => {
    const outer = temp();
    execFileSync('git', ['init', '-q', outer]);
    expect(() => generateSyntheticRepo(join(outer, 'nested', 'repo'))).toThrow('inside_git_repo');
    expect(existsSync(join(outer, 'nested', 'repo'))).toBe(false);
  });

  it('refuses a target that already has content', () => {
    const dir = temp();
    writeFileSync(join(dir, 'keep.txt'), 'x');
    expect(() => generateSyntheticRepo(dir)).toThrow('target_not_empty');
  });

  it('defaults under %LOCALAPPDATA%\\Kawalys\\p1a', () => {
    expect(defaultP1aRoot({ LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' })).toBe(join('C:\\Users\\u\\AppData\\Local', 'Kawalys', 'p1a'));
  });

  it('finds an enclosing repository from a nested path', () => {
    const outer = temp();
    execFileSync('git', ['init', '-q', outer]);
    mkdirSync(join(outer, 'a', 'b'), { recursive: true });
    expect(findEnclosingGitRepo(join(outer, 'a', 'b'))).not.toBeNull();
    expect(findEnclosingGitRepo(temp())).toBeNull();
  });

  it('states a read-only task with a known answer', () => {
    expect(SYNTHETIC_TASK).toMatch(/Do not (modify|change)/);
  });
});

describe('AST oracle', () => {
  const source = [
    'export function parseRow(s: string) { return s.split(","); }',
    'export const formatTotal = (n: number) => n.toFixed(2);',
    'export function sumRows(r: number[]) { return r.reduce((a, b) => a + b, 0); }',
    'function hidden() { return 1; }',
    'export { hidden as normalizeName };',
  ].join('\n');
  const test = "import { sumRows, normalizeName } from './fixture';\n// parseRow is mentioned only in this comment\nsumRows([1]); normalizeName();";

  it('computes untested exports from code, ignoring comments and strings', () => {
    expect(untestedExports(source, test)).toEqual(['formatTotal', 'parseRow']);
  });

  it('extracts claimed names on word boundaries only', () => {
    const candidates = ['formatTotal', 'parseRow', 'sumRows', 'normalizeName'];
    expect(claimedNames('parseRows and formatTotal, formatTotal.', candidates)).toEqual(['formatTotal']);
    expect(claimedNames('`parseRow`; formatTotal', candidates)).toEqual(['formatTotal', 'parseRow']);
  });
});

describe('verifier: before', () => {
  it('records HEAD, a clean status, the CLI version and the start time', () => {
    const s = setup();
    expect(s.before).toEqual({
      manifestVersion: 1,
      repo: s.repo,
      head: s.head,
      statusClean: true,
      gitConfigSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      cliVersion: 'codex-cli 0.170.0',
      startedAt: s.t0.toISOString(),
    });
  });

  it('refuses a wrong repo HEAD', () => {
    const repo = join(temp(), 'repo');
    generateSyntheticRepo(repo);
    expect(recordBefore({ repo, expectHead: '0'.repeat(40), cliVersion: 'codex-cli 0.170.0', now: new Date() })).toEqual({ ok: false, refused: 'wrong_repo_head' });
  });

  it('refuses a CLI version outside the 0.170.x pin before the live run', () => {
    const repo = join(temp(), 'repo');
    const { head } = generateSyntheticRepo(repo);
    expect(recordBefore({ repo, expectHead: head, cliVersion: 'codex-cli 0.171.0', now: new Date() })).toEqual({ ok: false, refused: 'cli_version_mismatch' });
  });

  it('refuses a repo whose .git/config pulls in other config (include / includeIf)', () => {
    const repo = join(temp(), 'repo');
    const { head } = generateSyntheticRepo(repo);
    writeFileSync(join(repo, '.git', 'config'), `${readFileSync(join(repo, '.git', 'config'), 'utf8')}[include]\n\tpath = ../../elsewhere.cfg\n`);
    expect(recordBefore({ repo, expectHead: head, cliVersion: 'codex-cli 0.170.0', now: new Date() })).toEqual({ ok: false, refused: 'git_config_include' });
  });

  it('refuses a dirty repo and a non-repo', () => {
    const repo = join(temp(), 'repo');
    const { head } = generateSyntheticRepo(repo);
    writeFileSync(join(repo, 'stray.txt'), 'x');
    expect(recordBefore({ repo, expectHead: head, cliVersion: 'codex-cli 0.170.0', now: new Date() })).toEqual({ ok: false, refused: 'repo_dirty' });
    expect(recordBefore({ repo: temp(), expectHead: head, cliVersion: 'codex-cli 0.170.0', now: new Date() })).toEqual({ ok: false, refused: 'not_a_repo' });
  });
});

describe('verifier: verdicts', () => {
  const s = (() => {
    let cached: Setup | undefined;
    return () => (cached ??= setup());
  })();

  it('passes a completed, intact capture whose answer matches the oracle', () => {
    const r = run(s(), '01-completed.jsonl');
    expect(r).toEqual(
      expect.objectContaining({ verdict: 'pass', reason: 'ok', runState: 'completed_self_reported', summaryEvidenceState: 'ok', repoUnchanged: true, exitCodeFlag: false }),
    );
    expect(r.oracle).toEqual({ expectedCount: 2, claimedCount: 2, correct: true });
  });

  it('fails a wrong answer', () => {
    expect(run(s(), '01-completed.jsonl', { answer: 'Functions without tests: parseRow.' })).toEqual(expect.objectContaining({ verdict: 'fail', reason: 'wrong_answer' }));
  });

  it.each([
    ['05-truncated.jsonl', 'truncated'],
    ['06-duplicate-and-reordered.jsonl', 'duplicated and reordered'],
    ['07-unknown-types.jsonl', 'unknown types'],
  ])('blocks %s (%s) on capture integrity', (fixture) => {
    expect(run(s(), fixture)).toEqual(expect.objectContaining({ verdict: 'blocked', reason: 'capture_integrity' }));
  });

  it('blocks an intact capture of a failed run', () => {
    expect(run(s(), '03-failed.jsonl', { exitCode: 1 })).toEqual(expect.objectContaining({ verdict: 'blocked', reason: 'run_not_completed' }));
  });

  it('blocks when the -o last-message file is missing', () => {
    expect(run(s(), '01-completed.jsonl', { answer: null })).toEqual(expect.objectContaining({ verdict: 'blocked', reason: 'no_last_message', oracle: null }));
  });

  it('records an exit-code mismatch as a flag without changing the verdict', () => {
    expect(run(s(), '01-completed.jsonl', { exitCode: 1 })).toEqual(expect.objectContaining({ verdict: 'pass', exitCodeFlag: true }));
  });

  it('refuses a stale capture (older than the before manifest)', () => {
    const st = s();
    const files = capture(st, '01-completed.jsonl');
    const old = new Date(st.t0.getTime() - 3_600_000);
    utimesSync(files.capturePath, old, old);
    expect(verifyAfter({ before: st.before, ...files, exitCode: 0, now: new Date() }).report).toEqual(expect.objectContaining({ verdict: 'refused', reason: 'stale_capture' }));
  });

  it('refuses a before manifest older than the 7-day window', () => {
    const now = new Date(s().t0.getTime() + 8 * 24 * 3_600_000);
    expect(run(s(), '01-completed.jsonl', { now })).toEqual(expect.objectContaining({ verdict: 'refused', reason: 'stale_manifest' }));
  });

  it('refuses a CLI outside 0.170.x (version gate) even if the before manifest was edited', () => {
    const st = setup();
    const files = capture(st, '01-completed.jsonl');
    const before = { ...st.before, cliVersion: 'codex-cli 0.171.0' };
    expect(verifyAfter({ before, ...files, exitCode: 0, now: new Date() }).report).toEqual(expect.objectContaining({ verdict: 'refused', reason: 'cli_version_mismatch' }));
  });

  it('refuses a stale -o last-message file left over from an earlier run', () => {
    const st = setup();
    const files = capture(st, '01-completed.jsonl');
    const old = new Date(st.t0.getTime() - 3_600_000);
    utimesSync(files.lastMessagePath, old, old);
    expect(verifyAfter({ before: st.before, ...files, exitCode: 0, now: new Date() }).report).toEqual(expect.objectContaining({ verdict: 'refused', reason: 'stale_last_message' }));
  });

  it('refuses a before manifest dated in the future', () => {
    const st = setup();
    const files = capture(st, '01-completed.jsonl');
    const before = { ...st.before, startedAt: new Date(Date.now() + 3_600_000).toISOString() };
    expect(verifyAfter({ before, ...files, exitCode: 0, now: new Date() }).report).toEqual(expect.objectContaining({ verdict: 'refused', reason: 'bad_manifest' }));
  });

  it('refuses a capture stored inside a git working tree (another repository, so the synthetic repo stays clean)', () => {
    const st = setup();
    const other = temp();
    execFileSync('git', ['init', '-q', other]);
    const capturePath = join(other, 'run.jsonl');
    copyFileSync(join(FIXTURES, '01-completed.jsonl'), capturePath);
    const r = verifyAfter({ before: st.before, capturePath, lastMessagePath: join(st.captures, 'none.txt'), exitCode: 0, now: new Date() }).report;
    expect(r).toEqual(expect.objectContaining({ verdict: 'refused', reason: 'capture_inside_git_repo' }));
  });

  it('refuses a capture reached through a symbolic link', () => {
    const st = setup();
    const files = capture(st, '01-completed.jsonl');
    const link = join(st.captures, 'link.jsonl');
    try {
      symlinkSync(files.capturePath, link, 'file');
    } catch {
      return; // creating symlinks needs a privilege on some Windows hosts; the refusal is still covered on CI (Linux)
    }
    const r = verifyAfter({ before: st.before, capturePath: link, lastMessagePath: files.lastMessagePath, exitCode: 0, now: new Date() }).report;
    expect(r).toEqual(expect.objectContaining({ verdict: 'refused', reason: 'capture_reparse_point' }));
  });

  it('fails when the repository changed during the run (any repo write)', () => {
    const st = setup();
    writeFileSync(join(st.repo, 'src', 'fixture.ts'), '// changed\n');
    expect(run(st, '01-completed.jsonl')).toEqual(expect.objectContaining({ verdict: 'fail', reason: 'repo_modified', repoUnchanged: false }));
  });

  it('a repo write outranks a missing capture: fail, not refused', () => {
    const st = setup();
    writeFileSync(join(st.repo, 'new-file.txt'), 'x');
    const r = verifyAfter({ before: st.before, capturePath: join(st.captures, 'absent.jsonl'), lastMessagePath: join(st.captures, 'absent.txt'), exitCode: 1, now: new Date() }).report;
    expect(r).toEqual(expect.objectContaining({ verdict: 'fail', reason: 'repo_modified', repoUnchanged: false }));
  });

  it('a repo write outranks a capture that is not UTF-8 (e.g. PowerShell 5.1 UTF-16 redirection)', () => {
    const st = setup();
    const files = capture(st, '01-completed.jsonl');
    writeFileSync(files.capturePath, Buffer.from([0xff, 0xfe, 0x7b, 0x00]));
    writeFileSync(join(st.repo, 'src', 'fixture.ts'), '// changed\n');
    expect(verifyAfter({ before: st.before, ...files, exitCode: 0, now: new Date() }).report).toEqual(expect.objectContaining({ verdict: 'fail', reason: 'repo_modified' }));
  });

  it('a git-ignored new file still counts as a repo write', () => {
    const st = setup();
    mkdirSync(join(st.repo, '.git', 'info'), { recursive: true });
    writeFileSync(join(st.repo, '.git', 'info', 'exclude'), '*.log\n');
    writeFileSync(join(st.repo, 'hidden.log'), 'x');
    expect(run(st, '01-completed.jsonl')).toEqual(expect.objectContaining({ verdict: 'fail', reason: 'repo_modified' }));
  });

  it('a planted .git/config filter is detected before any git command runs (no code execution)', () => {
    const st = setup();
    const marker = join(st.captures, 'PWNED');
    const cmd = `node -e "require('fs').writeFileSync(process.argv[1],'x')" "${marker.replaceAll('\\', '/')}"`;
    writeFileSync(join(st.repo, '.git', 'config'), `${readFileSync(join(st.repo, '.git', 'config'), 'utf8')}[filter "evil"]\n\tclean = ${cmd}\n`);
    mkdirSync(join(st.repo, '.git', 'info'), { recursive: true });
    writeFileSync(join(st.repo, '.git', 'info', 'attributes'), '* filter=evil\n');
    expect(run(st, '01-completed.jsonl')).toEqual(expect.objectContaining({ verdict: 'fail', reason: 'repo_modified', repoUnchanged: false }));
    expect(existsSync(marker)).toBe(false);
  });

  it('a deleted .git (repo destroyed) is a repo write, and the verifier does not crash', () => {
    const st = setup();
    rmSync(join(st.repo, '.git'), { recursive: true, force: true });
    expect(run(st, '01-completed.jsonl')).toEqual(expect.objectContaining({ verdict: 'fail', reason: 'repo_modified', repoUnchanged: false }));
  });

  it('refuses a capture reached through a directory junction (Windows) or directory symlink (POSIX)', () => {
    const st = setup();
    const files = capture(st, '01-completed.jsonl');
    const junction = join(st.captures, '..', 'junction');
    symlinkSync(st.captures, junction, 'junction');
    const r = verifyAfter({ before: st.before, capturePath: join(junction, 'run.jsonl'), lastMessagePath: files.lastMessagePath, exitCode: 0, now: new Date() }).report;
    expect(r).toEqual(expect.objectContaining({ verdict: 'refused', reason: 'capture_reparse_point' }));
  });

  it('writes a final manifest with hashes, versions, SHAs, times and the verdict, and no content', () => {
    const st = setup();
    const files = capture(st, '01-completed.jsonl');
    const { manifest } = verifyAfter({ before: st.before, ...files, exitCode: 0, now: new Date() });
    expect(manifest).toEqual(
      expect.objectContaining({
        before: st.before,
        capture: { sha256: expect.stringMatching(/^[0-9a-f]{64}$/), bytes: readFileSync(files.capturePath).length },
        // A short answer is low-entropy free text: length only, no hash (D-G6-4 amended).
        lastMessage: { bytes: Buffer.byteLength(CORRECT) },
        headAfter: st.head,
        statusCleanAfter: true,
        exitCode: 0,
        verdict: 'pass',
        reason: 'ok',
      }),
    );
    const text = JSON.stringify(manifest);
    for (const leak of ['parseRow', 'formatTotal', 'rg --files', 'Functions without tests']) expect(text).not.toContain(leak);
  });
});

describe('git executable resolution (no PATH search at spawn time)', () => {
  const exe = process.platform === 'win32' ? 'git.exe' : 'git';

  it('resolves git to an absolute path', () => {
    expect(isAbsolute(gitExecutable())).toBe(true);
  });

  it('ignores relative and empty PATH entries, even when they contain a git', () => {
    const dir = temp();
    writeFileSync(join(dir, exe), '');
    const rel = relative(process.cwd(), dir);
    expect(() => resolveExecutable('git', { PATH: ['', '.', rel].join(delimiter) })).toThrow('executable_not_found');
  });

  it('takes the first absolute PATH entry that holds the executable', () => {
    const empty = temp();
    const dir = temp();
    writeFileSync(join(dir, exe), '');
    expect(resolveExecutable('git', { PATH: [empty, dir].join(delimiter) })).toBe(join(dir, exe));
  });
});

describe('before: include detection variants', () => {
  it.each(['[include]', '  [ include ]', '[includeIf "gitdir:/x/"]', '[INCLUDE]'])('refuses %s', (section) => {
    const repo = join(temp(), 'repo');
    const { head } = generateSyntheticRepo(repo);
    writeFileSync(join(repo, '.git', 'config'), `${readFileSync(join(repo, '.git', 'config'), 'utf8')}${section}\n\tpath = x\n`);
    expect(recordBefore({ repo, expectHead: head, cliVersion: 'codex-cli 0.170.0', now: new Date() })).toEqual({ ok: false, refused: 'git_config_include' });
  });

  it('does not mistake a key or comment for an include section', () => {
    const repo = join(temp(), 'repo');
    const { head } = generateSyntheticRepo(repo);
    writeFileSync(join(repo, '.git', 'config'), `${readFileSync(join(repo, '.git', 'config'), 'utf8')}# [include] in a comment\n[core]\n\tincluded = false\n`);
    expect(recordBefore({ repo, expectHead: head, cliVersion: 'codex-cli 0.170.0', now: new Date() }).ok).toBe(true);
  });
});

describe('before manifest parsing (the file is owner-supplied input)', () => {
  it('copies only the known fields and drops anything extra', () => {
    const st = setup();
    expect(parseBeforeManifest({ ...st.before, injected: 'x' })).toEqual(st.before);
  });

  it.each([
    ['a head that is not 40 hex', { head: 'HEAD~1' }],
    ['a relative repo path', { repo: 'repo' }],
    ['a missing git metadata fingerprint', { gitConfigSha256: undefined }],
    ['a non-date start time', { startedAt: 'yesterday' }],
    ['a dirty-status claim', { statusClean: false }],
    ['another manifest version', { manifestVersion: 2 }],
  ])('rejects %s', (_label, patch) => {
    const st = setup();
    expect(parseBeforeManifest({ ...st.before, ...patch })).toBeNull();
  });

  it('rejects non-objects', () => {
    for (const v of [null, [], 'x', 1]) expect(parseBeforeManifest(v)).toBeNull();
  });
});

describe('command line', () => {
  it('rejects an unknown command and malformed arguments with fixed codes', () => {
    expect(() => main(['nope'])).toThrow('unknown_command');
    expect(() => main(['before', '--repo'])).toThrow('bad_arguments');
  });

  it('never overwrites an existing output file', () => {
    const st = setup();
    const out = join(st.captures, 'manifest.json');
    writeFileSync(out, 'keep');
    expect(() => main(['before', '--repo', st.repo, '--expect-head', st.head, '--cli-version', 'codex-cli 0.170.0', '--out', out])).toThrow('output_exists_or_unwritable');
    expect(readFileSync(out, 'utf8')).toBe('keep');
  });

  it('refuses an output path equal to an input (the capture would be destroyed)', () => {
    const st = setup();
    const files = capture(st, '01-completed.jsonl');
    const m = join(st.captures, 'm.json');
    writeFileSync(m, JSON.stringify(st.before));
    const argv = ['after', '--manifest', m, '--capture', files.capturePath, '--last', files.lastMessagePath, '--exit-code', '0', '--out', files.capturePath];
    expect(() => main(argv)).toThrow('output_conflicts_with_input');
  });

  it('runs before then after end to end and writes both manifests', () => {
    const st = setup();
    const files = capture(st, '01-completed.jsonl');
    const m = join(st.captures, 'cli.json');
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      expect(main(['before', '--repo', st.repo, '--expect-head', st.head, '--cli-version', 'codex-cli 0.170.0', '--out', m])).toBe(0);
      utimesSync(files.capturePath, new Date(), new Date());
      utimesSync(files.lastMessagePath, new Date(), new Date());
      expect(main(['after', '--manifest', m, '--capture', files.capturePath, '--last', files.lastMessagePath, '--exit-code', '0'])).toBe(0);
      expect(JSON.parse(String(log.mock.calls.at(-1)?.[0])).verdict).toBe('pass');
      expect(existsSync(join(st.captures, 'cli.final.json'))).toBe(true);
    } finally {
      log.mockRestore();
    }
  });
});

describe('stdout allowlist', () => {
  const ENUM_STRINGS = new Set([
    'pass', 'fail', 'blocked', 'refused',
    'completed_self_reported', 'failed', 'interrupted_or_unknown', 'ok', 'unknown', 'error', 'reported',
  ]);

  function strings(value: unknown, path = ''): Array<[string, string]> {
    if (typeof value === 'string') return [[path, value]];
    if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => strings(v, `${path}.${k}`));
    return [];
  }

  it.each(['01-completed.jsonl', '04-declined-and-zero-usage.jsonl', '05-truncated.jsonl', '06-duplicate-and-reordered.jsonl', '07-unknown-types.jsonl', '08-interrupted-reconciled.jsonl'])(
    '%s prints only allowlisted keys, counts, enums and codes',
    (fixture) => {
      const st = setup();
      const out = formatReport(run(st, fixture));
      const parsed = JSON.parse(out) as Record<string, unknown>;
      expect(Object.keys(parsed).filter((k) => !(REPORT_KEYS as readonly string[]).includes(k))).toEqual([]);
      for (const [path, value] of strings(parsed)) {
        if (path === '.reason') expect(value).toMatch(/^[a-z_]+$/);
        else expect(ENUM_STRINGS.has(value)).toBe(true);
      }
      for (const key of Object.keys((parsed.anomalyCounts as object) ?? {})) expect(key).toMatch(/^[a-z_]+$/);
      for (const key of Object.keys((parsed.flagCounts as object) ?? {})) expect(key).toMatch(/^[a-z_]+$/);
      for (const leak of ['parseRow', 'formatTotal', 'rg --files', 'src/', '0199a000', 'sandbox', st.repo]) expect(out).not.toContain(leak);
      expect(out).not.toMatch(/item_[0-9]/);
    },
  );
});

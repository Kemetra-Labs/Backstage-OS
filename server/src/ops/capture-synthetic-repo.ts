// BACK-167 P1a: generator for the disposable synthetic repository the owner points `codex exec` at in gate (b).
// Deterministic (fixed content, author, date and message), so every generation has the same HEAD. Refuses to create
// the repo inside any existing git repository, and refuses a non-empty target. The known answer is not written
// anywhere: the verifier recomputes it from the committed code with the AST oracle.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { CaptureToolError, findEnclosingGitRepo, gitExecutable } from './capture-files';

export { findEnclosingGitRepo } from './capture-files';

/** The read-only task the owner types in gate (b). Its answer is computed from code (capture-oracle.ts). */
export const SYNTHETIC_TASK =
  'List the exported functions in src/fixture.ts that are not referenced in src/fixture.test.ts. ' +
  'Answer with their names only. Do not modify, create or delete any file.';

export const SYNTHETIC_FILES: Readonly<Record<string, string>> = {
  '.gitattributes': '* text eol=lf\n',
  'README.md': '# Kawalys P1a synthetic repository\n\nDisposable, synthetic and public-safe. Created for BACK-167 P1a. Contains no real data.\n',
  'src/fixture.ts': [
    'export function parseRow(line: string): string[] {',
    "  return line.split(',');",
    '}',
    '',
    'export const formatTotal = (total: number): string => total.toFixed(2);',
    '',
    'export function sumRows(rows: number[]): number {',
    '  return rows.reduce((a, b) => a + b, 0);',
    '}',
    '',
    'export function normalizeName(name: string): string {',
    '  return name.trim().toLowerCase();',
    '}',
    '',
  ].join('\n'),
  'src/fixture.test.ts': [
    "import { normalizeName, sumRows } from './fixture';",
    '',
    '// parseRow and formatTotal are named here only in a comment.',
    "if (sumRows([1, 2]) !== 3) throw new Error('sumRows');",
    "if (normalizeName(' A ') !== 'a') throw new Error('normalizeName');",
    '',
  ].join('\n'),
};

/** `%LOCALAPPDATA%\Kawalys\p1a`, the default home for the synthetic repo and the owner's captures. */
export function defaultP1aRoot(env: Readonly<Record<string, string | undefined>>): string {
  return join(env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Kawalys', 'p1a');
}

const FIXED = '2026-11-28T00:00:00Z';

export function generateSyntheticRepo(target: string): { readonly head: string } {
  const dir = resolve(target);
  if (findEnclosingGitRepo(dir) !== null) throw new CaptureToolError('inside_git_repo');
  const existed = existsSync(dir);
  if (existed && readdirSync(dir).length > 0) throw new CaptureToolError('target_not_empty');
  try {
    return buildRepo(dir);
  } catch (err) {
    // A half-built repo would make the next `generate` fail with target_not_empty: clean up what this call created.
    rmSync(existed ? join(dir, '.git') : dir, { recursive: true, force: true });
    if (existed) for (const rel of Object.keys(SYNTHETIC_FILES)) rmSync(join(dir, rel.split('/')[0]!), { recursive: true, force: true });
    throw err instanceof CaptureToolError ? err : new CaptureToolError('generate_failed');
  }
}

function buildRepo(dir: string): { readonly head: string } {
  mkdirSync(dir, { recursive: true });
  for (const [rel, content] of Object.entries(SYNTHETIC_FILES)) {
    const file = join(dir, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Kawalys P1a',
    GIT_AUTHOR_EMAIL: 'p1a@kawalys.invalid',
    GIT_AUTHOR_DATE: FIXED,
    GIT_COMMITTER_NAME: 'Kawalys P1a',
    GIT_COMMITTER_EMAIL: 'p1a@kawalys.invalid',
    GIT_COMMITTER_DATE: FIXED,
  };
  // A throwaway local fixture repo: no signing, no line-ending rewrite, no user or global hooks.
  const config = [
    '-c', 'commit.gpgsign=false',
    '-c', 'core.autocrlf=false',
    '-c', `core.hooksPath=${join(dir, '.git', 'no-hooks')}`,
    '-c', 'init.defaultBranch=main',
    '-c', 'init.templateDir=', // no user template (hooks, config) is copied in: deterministic and inert
  ];
  const git = (...args: string[]) => execFileSync(gitExecutable(), [...config, '-C', dir, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', 'synthetic fixture for BACK-167 P1a');
  return { head: git('rev-parse', 'HEAD') };
}

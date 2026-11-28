// BACK-167 P1a: guarded local file access for the capture verifier (G7 §3.3 step 3, adapted to the local verifier).
// Reads refuse UNC paths, any symbolic link or junction on the path (fail-closed when an ancestor cannot be checked),
// non-regular files, files inside a git working tree, unreadable files and files over the cap. A file is opened once,
// fstat-ed on the descriptor, compared to the path's identity (bigint ids: NTFS ids exceed 2^53), and read with a
// bound, so the bytes that are hashed and parsed are the bytes that were checked. Never returns a path or content.
import { closeSync, existsSync, fstatSync, lstatSync, openSync, readSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, parse, resolve } from 'node:path';

/** A refusal with a fixed code as its message (safe to print). */
export class CaptureToolError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'CaptureToolError';
  }
}

export type FileRefusal = 'not_found' | 'unc_path' | 'reparse_point' | 'not_regular' | 'too_large' | 'inside_git_repo' | 'changed_during_read' | 'unreadable';
export type GuardedRead = { readonly ok: true; readonly bytes: Buffer; readonly mtimeMs: number } | { readonly ok: false; readonly refused: FileRefusal };

/** The nearest directory at or above `start` that holds a `.git` entry, or null. Works for paths that do not exist yet. */
export function findEnclosingGitRepo(start: string): string | null {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** True when the path or any ancestor below the root is a symbolic link or (on Windows) a junction, or cannot be checked. */
function hasReparsePoint(abs: string): boolean {
  const root = parse(abs).root;
  for (let p = abs; p !== root && p !== dirname(p); p = dirname(p)) {
    try {
      if (lstatSync(p).isSymbolicLink()) return true;
    } catch {
      return true;
    }
  }
  return false;
}

function readBounded(fd: number, size: number, maxBytes: number): Buffer | null {
  const buf = Buffer.alloc(Math.min(size, maxBytes) + 1);
  let total = 0;
  for (;;) {
    if (total === buf.length) return null; // grew past the cap after fstat
    const n = readSync(fd, buf, total, buf.length - total, null);
    if (n === 0) return buf.subarray(0, total);
    total += n;
    if (total > maxBytes) return null;
  }
}

export function readGuardedFile(path: string, maxBytes: number): GuardedRead {
  if (path.startsWith('\\\\') || path.startsWith('//')) return { ok: false, refused: 'unc_path' };
  const abs = resolve(path);
  let st;
  try {
    st = lstatSync(abs, { bigint: true });
  } catch {
    return { ok: false, refused: 'not_found' };
  }
  if (hasReparsePoint(abs)) return { ok: false, refused: 'reparse_point' };
  if (!st.isFile()) return { ok: false, refused: 'not_regular' };
  if (findEnclosingGitRepo(dirname(abs)) !== null) return { ok: false, refused: 'inside_git_repo' };

  let fd: number;
  try {
    fd = openSync(abs, 'r');
  } catch {
    return { ok: false, refused: 'unreadable' };
  }
  try {
    const fst = fstatSync(fd, { bigint: true });
    if (!fst.isFile() || fst.ino !== st.ino || fst.dev !== st.dev) return { ok: false, refused: 'changed_during_read' };
    if (fst.size > BigInt(maxBytes)) return { ok: false, refused: 'too_large' };
    const bytes = readBounded(fd, Number(fst.size), maxBytes);
    if (bytes === null) return { ok: false, refused: 'too_large' };
    return { ok: true, bytes, mtimeMs: Number(fst.mtimeMs) };
  } catch {
    return { ok: false, refused: 'unreadable' };
  } finally {
    closeSync(fd);
  }
}

/**
 * Resolves an executable to an absolute path from the absolute PATH entries only (relative, empty and "." entries are
 * skipped), so nothing is looked up through a relative or current-directory PATH entry at spawn time. On Windows only
 * `<name>.exe` is accepted: `.cmd` and `.bat` would need a shell.
 */
export function resolveExecutable(name: string, env: Readonly<Record<string, string | undefined>> = process.env): string {
  const file = process.platform === 'win32' ? `${name}.exe` : name;
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    if (dir === '' || !isAbsolute(dir)) continue;
    const candidate = join(dir, file);
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // not in this directory
    }
  }
  throw new CaptureToolError('executable_not_found');
}

/** The one program the verifier and the generator may run. */
export function gitExecutable(): string {
  return resolveExecutable('git');
}

/** Writes a new file only: refuses to overwrite anything, including a planted symlink (O_EXCL). */
export function writeNewFile(path: string, data: string): void {
  try {
    writeFileSync(path, data, { flag: 'wx' });
  } catch {
    throw new CaptureToolError('output_exists_or_unwritable');
  }
}

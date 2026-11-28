// BACK-167 P1a: guarded local file reads for the capture verifier (G7 §3.3 step 3, adapted to the local verifier).
// Refuses UNC paths, any symbolic link or junction on the path, non-regular files, files inside a git working tree,
// and files over the cap. Opens once, fstat-s the descriptor, reads at most cap + 1 bytes from it, so the bytes that
// are hashed and parsed are the bytes that were checked. Never prints or returns a path or any content.
import { closeSync, existsSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { dirname, join, parse, resolve } from 'node:path';

export type FileRefusal = 'not_found' | 'unc_path' | 'reparse_point' | 'not_regular' | 'too_large' | 'inside_git_repo' | 'changed_during_read';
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

/** True when the path itself or any ancestor below the filesystem root is a symbolic link or (on Windows) a junction. */
function hasReparsePoint(abs: string): boolean {
  const root = parse(abs).root;
  for (let p = abs; p !== root && p !== dirname(p); p = dirname(p)) {
    try {
      if (lstatSync(p).isSymbolicLink()) return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function readGuardedFile(path: string, maxBytes: number): GuardedRead {
  if (path.startsWith('\\\\') || path.startsWith('//')) return { ok: false, refused: 'unc_path' };
  const abs = resolve(path);
  let st;
  try {
    st = lstatSync(abs);
  } catch {
    return { ok: false, refused: 'not_found' };
  }
  if (hasReparsePoint(abs)) return { ok: false, refused: 'reparse_point' };
  if (!st.isFile()) return { ok: false, refused: 'not_regular' };
  if (findEnclosingGitRepo(dirname(abs)) !== null) return { ok: false, refused: 'inside_git_repo' };

  const fd = openSync(abs, 'r');
  try {
    const fst = fstatSync(fd);
    if (!fst.isFile() || fst.ino !== st.ino || fst.dev !== st.dev) return { ok: false, refused: 'changed_during_read' };
    if (fst.size > maxBytes) return { ok: false, refused: 'too_large' };
    const buf = Buffer.alloc(maxBytes + 1);
    let total = 0;
    for (;;) {
      const n = readSync(fd, buf, total, buf.length - total, null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) return { ok: false, refused: 'too_large' };
    }
    return { ok: true, bytes: buf.subarray(0, total), mtimeMs: fst.mtimeMs };
  } finally {
    closeSync(fd);
  }
}

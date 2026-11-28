// BACK-167 P1a import boundary: the capture code and the local verifier never reach the database, the evidence
// repository, audit, auth or connector wiring (P1a writes no evidence; P1b adds ingestCapture separately). The pure
// scan/derive/redact files also touch no file system, process, environment or network.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';

const SRC = resolve(process.cwd(), 'src');
const PURE_DIR = join(SRC, 'connectors/codex-capture');
const VERIFIER_FILES = ['ops/capture-verify.ts', 'ops/capture-oracle.ts', 'ops/capture-files.ts', 'ops/capture-synthetic-repo.ts'];

const pureFiles = readdirSync(PURE_DIR).filter((n) => n.endsWith('.ts')).map((n) => join(PURE_DIR, n));
const verifierFiles = VERIFIER_FILES.map((f) => join(SRC, f));
const rel = (f: string) => f.slice(SRC.length + 1).replaceAll('\\', '/');

function specifiers(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      found.push(node.moduleSpecifier.text);
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteralLike(node.moduleReference.expression)) {
      found.push(node.moduleReference.expression.text);
    }
    if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) found.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

// Anything that could reach PostgreSQL, the evidence write path, audit rows, auth or connector wiring.
const FORBIDDEN = [/^pg(\/|$)/, /(^|\/)db(\/|$)/, /evidence\.repository/, /(^|\/)evidence(\/|$)/, /(^|\/)audit(\/|$)/, /\.wiring$/, /database-config/, /(^|\/)auth(\/|$)/];
const forbiddenIn = (file: string) => specifiers(file).filter((s) => FORBIDDEN.some((p) => p.test(s)));

describe('codex-capture import boundary', () => {
  it('finds the files it guards', () => {
    expect(pureFiles.map(rel).sort()).toEqual(['connectors/codex-capture/derive.ts', 'connectors/codex-capture/redact.ts', 'connectors/codex-capture/scan.ts']);
  });

  it('detects a forbidden import when one is present (positive control)', () => {
    const probe = ts.createSourceFile('p.ts', "import { EvidenceRepository } from '../evidence/evidence.repository';", ts.ScriptTarget.Latest);
    const spec = (probe.statements[0] as ts.ImportDeclaration).moduleSpecifier as ts.StringLiteral;
    expect(FORBIDDEN.some((p) => p.test(spec.text))).toBe(true);
  });

  it.each([...pureFiles, ...verifierFiles].map((f) => [rel(f), f]))('%s imports no database, evidence, audit, auth or wiring module', (_name, file) => {
    expect(forbiddenIn(file)).toEqual([]);
  });

  it.each(pureFiles.map((f) => [rel(f), f]))('%s is pure: sibling imports only, no fs, process, env or network', (_name, file) => {
    const text = readFileSync(file, 'utf8');
    expect(specifiers(file).filter((s) => !s.startsWith('./'))).toEqual([]);
    expect(text).not.toMatch(/\bprocess\./);
    expect(text).not.toMatch(/\bfetch\s*\(/);
  });

  it('the verifier spawns only git: every child_process call runs gitExecutable(), an absolute git path', () => {
    const SPAWN = new Set(['execFileSync', 'execFile', 'spawn', 'spawnSync', 'exec', 'execSync', 'fork']);
    const calls: Array<[string, string]> = [];
    for (const file of verifierFiles) {
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
          const callee = node.expression;
          const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
          if (SPAWN.has(name)) {
            const first = node.arguments[0];
            const isGit = first !== undefined && ts.isCallExpression(first) && ts.isIdentifier(first.expression) && first.expression.text === 'gitExecutable';
            calls.push([rel(file), isGit ? 'git' : '<not gitExecutable()>']);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter(([, program]) => program !== 'git')).toEqual([]);
    // And gitExecutable resolves exactly the name "git".
    expect(readFileSync(join(SRC, 'ops/capture-files.ts'), 'utf8')).toMatch(/export function gitExecutable\(\): string \{\s*return resolveExecutable\('git'\);/);
  });

  it('new code sorts strings with an explicit comparator (no default sort)', () => {
    for (const file of [...pureFiles, ...verifierFiles]) expect(readFileSync(file, 'utf8')).not.toMatch(/\.sort\(\)/);
  });
});

// BACK-167 P1a: deterministic AST oracle for the synthetic task. The truth is computed from code with the TypeScript
// compiler API (an existing dev dependency, as in test/evidence/source-callers.guard.spec.ts), never from the agent.
// Comments and strings are ignored by construction. The agent's answer is only matched against the candidate names;
// no answer text is printed or stored.
import ts from 'typescript';

/** One fixed, locale-independent order for identifier lists (truth and claim are compared element by element). */
const byName = (a: string, b: string): number => a.localeCompare(b, 'en');

const parseTs = (name: string, text: string) => ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const isExported = (node: ts.Node): boolean =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
const isFunctionInit = (e: ts.Expression | undefined): boolean => e !== undefined && (ts.isArrowFunction(e) || ts.isFunctionExpression(e));

/** Exported functions: `export function f`, `export const f = () => …`, and `export { local as f }` of a local function. */
export function exportedFunctionNames(source: string): string[] {
  const sf = parseTs('fixture.ts', source);
  const local = new Set<string>();
  const exported = new Set<string>();
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      local.add(stmt.name.text);
      if (isExported(stmt)) exported.add(stmt.name.text);
    }
    if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && isFunctionInit(d.initializer)) {
          local.add(d.name.text);
          if (isExported(stmt)) exported.add(d.name.text);
        }
      }
    }
  }
  for (const stmt of sf.statements) {
    if (ts.isExportDeclaration(stmt) && !stmt.moduleSpecifier && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      for (const el of stmt.exportClause.elements) if (local.has((el.propertyName ?? el.name).text)) exported.add(el.name.text);
    }
  }
  return [...exported].sort(byName);
}

/** Every identifier the test file uses as code (imports included); comments and string contents are not identifiers. */
export function referencedIdentifiers(testSource: string): Set<string> {
  const found = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) found.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(parseTs('fixture.test.ts', testSource));
  return found;
}

export function untestedExports(source: string, testSource: string): string[] {
  const used = referencedIdentifiers(testSource);
  return exportedFunctionNames(source).filter((n) => !used.has(n));
}

/** Candidate names the answer mentions as whole identifiers (so "parseRows" does not count as "parseRow"). */
export function claimedNames(answer: string, candidates: readonly string[]): string[] {
  return candidates
    .filter((c) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(c))
    .filter((c) => new RegExp(`(?<![A-Za-z0-9_$])${c.replaceAll('$', '\\$')}(?![A-Za-z0-9_$])`).test(answer))
    .sort(byName);
}

export function sameNames(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

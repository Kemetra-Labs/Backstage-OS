// BACK-183 route guard: every route that hands evidence to a person writes the access log. Each handler that requires
// `evidence.read` in the evidence, investigation and portfolio controllers must call readLog(...) (and so pass a ReadLog
// to its repository), unless it is listed below with the reason it returns no evidence record. A new evidence route that
// forgets the log fails here. It reads the syntax tree, so comments and strings cannot satisfy it.
//
// Not covered, on purpose: src/cognition (GET /cognition/projects/:id/search). It is under a separate security review
// (PR #210) and stays untouched by BACK-183; its reads are a recorded residual of the BACK-183 PR.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';

const CONTROLLERS = ['evidence/evidence.controller.ts', 'investigations/investigation.controller.ts', 'portfolio/portfolio.controller.ts'];

/** Routes that require evidence.read but return no evidence record, with the reason. */
const NO_EVIDENCE = new Map<string, string>([
  ['investigation.controller.ts#list', 'investigation rows only (id, title, status), no evidence'],
  ['portfolio.controller.ts#list', 'per-source read states only; withItems is false, so no evidence id or title is returned'],
]);

interface Handler {
  readonly key: string;
  readonly callsReadLog: boolean;
}

function evidenceReadHandlers(file: string): Handler[] {
  const path = resolve(process.cwd(), 'src', file);
  const sf = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: Handler[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isMethodDeclaration(node) && node.body) {
      const requiresRead = (ts.getDecorators(node) ?? []).some((d) => d.getText(sf).replace(/\s/g, '') === "@RequireCapability('evidence.read')");
      if (requiresRead) {
        let calls = false;
        const scan = (n: ts.Node): void => {
          if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'readLog') calls = true;
          ts.forEachChild(n, scan);
        };
        scan(node.body);
        out.push({ key: `${file.split('/').pop()}#${node.name.getText(sf)}`, callsReadLog: calls });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

describe('every evidence route writes the access log (BACK-183)', () => {
  const handlers = CONTROLLERS.flatMap(evidenceReadHandlers);

  it('finds the evidence routes it guards', () => {
    expect(handlers.map((h) => h.key)).toEqual(expect.arrayContaining(['evidence.controller.ts#list', 'evidence.controller.ts#get', 'evidence.controller.ts#decisions', 'investigation.controller.ts#get', 'portfolio.controller.ts#get']));
  });

  it.each(CONTROLLERS)('%s: each evidence.read handler calls readLog, or is listed with its reason', (file) => {
    for (const h of evidenceReadHandlers(file)) {
      if (NO_EVIDENCE.has(h.key)) expect({ key: h.key, callsReadLog: h.callsReadLog }).toEqual({ key: h.key, callsReadLog: false });
      else expect({ key: h.key, callsReadLog: h.callsReadLog }).toEqual({ key: h.key, callsReadLog: true });
    }
  });
});

// BACK-183 route guard: every route that hands evidence to a person writes the access log. Every handler in any
// src/**/*.controller.ts that requires `evidence.read` must call readLog(...) (and so pass a ReadLog down), unless it is
// listed below with the reason it returns no evidence record. A new evidence route anywhere that forgets the log fails
// here, and so does a listed exception that no longer exists. It reads the syntax tree, so comments and strings cannot
// satisfy it.
//
// BACK-183 residual (security M2): every such logged handler must also call admitRead(...) (the shared per-user,
// per-workspace read budget) before its first await, so a refused request reads nothing and writes no log row.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

const SRC = resolve(process.cwd(), 'src');

function controllers(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return controllers(full);
    return e.name.endsWith('.controller.ts') ? [relative(SRC, full).split(sep).join('/')] : [];
  });
}

const CONTROLLERS = controllers(SRC);

/** Routes that require evidence.read but return no evidence record, with the reason. */
const NO_EVIDENCE = new Map<string, string>([
  ['investigation.controller.ts#list', 'investigation rows only (id, title, status), no evidence'],
  ['portfolio.controller.ts#list', 'per-source read states only; withItems is false, so no evidence id or title is returned'],
]);

interface Handler {
  readonly key: string;
  readonly callsReadLog: boolean;
  /** admitRead(...) is called, and before the handler's first await (so before any read and any log write). */
  readonly admitsFirst: boolean;
}

const isCallTo = (n: ts.Node, name: string): boolean => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name;

function firstPos(body: ts.Node, match: (n: ts.Node) => boolean): number {
  let pos = Infinity;
  const scan = (n: ts.Node): void => {
    if (match(n)) pos = Math.min(pos, n.getStart());
    ts.forEachChild(n, scan);
  };
  scan(body);
  return pos;
}

function evidenceReadHandlers(file: string): Handler[] {
  return handlersIn(file, readFileSync(join(SRC, file), 'utf8'));
}

function handlersIn(file: string, source: string): Handler[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out: Handler[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isMethodDeclaration(node) && node.body) {
      const requiresRead = (ts.getDecorators(node) ?? []).some((d) => d.getText(sf).replace(/\s/g, '') === "@RequireCapability('evidence.read')");
      if (requiresRead) {
        const admit = firstPos(node.body, (n) => isCallTo(n, 'admitRead'));
        out.push({
          key: `${file.split('/').pop()}#${node.name.getText(sf)}`,
          callsReadLog: firstPos(node.body, (n) => isCallTo(n, 'readLog')) !== Infinity,
          admitsFirst: admit !== Infinity && admit < firstPos(node.body, ts.isAwaitExpression),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

describe('every evidence route writes the access log (BACK-183)', () => {
  const handlers = CONTROLLERS.flatMap(evidenceReadHandlers);

  it('finds the evidence routes it guards, in every controller', () => {
    expect(handlers.map((h) => h.key)).toEqual(expect.arrayContaining([
      'evidence.controller.ts#list', 'evidence.controller.ts#get', 'evidence.controller.ts#decisions', 'investigation.controller.ts#get',
      'portfolio.controller.ts#get', 'cognition.controller.ts#search',
    ]));
  });

  it('every listed exception still exists', () => {
    const keys = new Set(handlers.map((h) => h.key));
    expect([...NO_EVIDENCE.keys()].filter((k) => !keys.has(k))).toEqual([]);
  });

  it.each(CONTROLLERS)('%s: each evidence.read handler calls readLog, or is listed with its reason', (file) => {
    for (const h of evidenceReadHandlers(file)) {
      if (NO_EVIDENCE.has(h.key)) expect({ key: h.key, callsReadLog: h.callsReadLog }).toEqual({ key: h.key, callsReadLog: false });
      else expect({ key: h.key, callsReadLog: h.callsReadLog }).toEqual({ key: h.key, callsReadLog: true });
    }
  });

  it.each(CONTROLLERS)('%s: each logged handler takes the shared read budget (admitRead) before its first await', (file) => {
    for (const h of evidenceReadHandlers(file)) {
      if (!NO_EVIDENCE.has(h.key)) expect({ key: h.key, admitsFirst: h.admitsFirst }).toEqual({ key: h.key, admitsFirst: true });
    }
  });
});

describe('the guard itself refuses a logged route without the read budget', () => {
  const route = (body: string) => `class C {
  @Get(':id')
  @RequireCapability('evidence.read')
  async get(req: R) {
${body}
  }
}`;

  it('flags a logged route that never calls admitRead', () => {
    expect(handlersIn('x.controller.ts', route(`    return this.repo.get(id, readLog(req.requestId, 'get'));`))).toEqual([
      { key: 'x.controller.ts#get', callsReadLog: true, admitsFirst: false },
    ]);
  });

  it('flags admitRead that runs only after a read', () => {
    const body = `    const x = await this.repo.find(id);\n    admitRead(this.reads, p);\n    return this.repo.get(id, readLog(req.requestId, 'get'));`;
    expect(handlersIn('x.controller.ts', route(body))[0]!.admitsFirst).toBe(false);
  });

  it('is not satisfied by a comment or a string', () => {
    const body = `    // admitRead(this.reads, p)\n    const s = 'admitRead(this.reads, p)';\n    return await this.repo.get(id, readLog(req.requestId, 'get'));`;
    expect(handlersIn('x.controller.ts', route(body))[0]!.admitsFirst).toBe(false);
  });

  it('accepts admitRead before the first await', () => {
    const body = `    admitRead(this.reads, p);\n    return await this.repo.get(id, readLog(req.requestId, 'get'));`;
    expect(handlersIn('x.controller.ts', route(body))[0]!.admitsFirst).toBe(true);
  });
});

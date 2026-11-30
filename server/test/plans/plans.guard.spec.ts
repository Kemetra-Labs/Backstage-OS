// Guard (BACK-156 C2): the plans module stays pure, model-free and unexposed. It reads only memory types,
// the reasoning engine and its validator, and retrieval relations; it does no I/O; and nothing else in src
// imports it but the C3 route (src/cognition/cognition.controller.ts), whose own guard pins it.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SRC = resolve(process.cwd(), 'src');
const PLANS = join(SRC, 'plans');
const files = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.ts'))
    .map((e) => join(e.parentPath, e.name));
const specifiersOf = (text: string): string[] =>
  [...text.matchAll(/\bfrom\s*['"`]([^'"`]+)['"`]|^\s*import\s*['"`]([^'"`]+)['"`]|\bimport\s*\(\s*['"`]?([^'"`)]*)|\brequire\s*\(/gm)].map(
    (m) => m[1] ?? m[2] ?? m[3] ?? 'require',
  );

const ALLOWED = /^(?:\.\/plan\.[a-z]+|\.\.\/memory\/memory\.types|\.\.\/reasoning\/reasoning\.(?:evaluator|validator|rules|types)|\.\.\/retrieval\/retrieval\.(?:relations|types))$/;
const IMPURE = /\bfetch\b|\bprocess\b|\bglobalThis\b|\bMath\.random\b|\bDate\b|\bset(?:Timeout|Interval|Immediate)\b|\bcrypto\b|anthropic|openai|\bllm\b/i;

describe('plans module is pure and not exposed', () => {
  it('contains exactly the reviewed files', () => {
    expect(readdirSync(PLANS).sort()).toEqual(['plan.projection.ts', 'plan.readiness.ts', 'plan.types.ts']);
  });

  it.each(files(PLANS).map((f) => [f.slice(SRC.length + 1).replaceAll('\\', '/'), f]))('%s imports only memory types, reasoning and retrieval relations', (_name, file) => {
    const text = readFileSync(file, 'utf8');
    expect(specifiersOf(text).filter((s) => !ALLOWED.test(s))).toEqual([]);
    expect(text).not.toMatch(IMPURE);
  });

  it('never reads the memory repository or SQL, and never writes', () => {
    for (const f of files(PLANS)) expect([f, /memory\.(?:repository|sql)|\b(?:INSERT|UPDATE|DELETE|SELECT)\b/.test(readFileSync(f, 'utf8'))]).toEqual([f, false]);
  });

  it('only the cognition controller imports the plans module', () => {
    const ROUTE = join(SRC, 'cognition', 'cognition.controller.ts');
    const outside = files(SRC).filter((f) => !f.startsWith(PLANS) && f !== ROUTE);
    const offenders = outside.filter((f) => /(?:from\s*|import\s*\(\s*|^\s*import\s*)['"`][^'"`]*\/plans\//m.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});

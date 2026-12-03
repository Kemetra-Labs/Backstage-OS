import { describe, expect, it } from 'vitest';
import { formatContext, hrefCarrying, hrefWithContext, readContext, resolveContext, type ContextPolicy, type ViewContext } from './context';
import { hrefFor, parseHash, type Route } from './routes';

const FULL: ViewContext = {
  product: 'RT', component: 'stock-sync', case: 'INV-DEMO-7', evidence: 'E-1', at: { kind: 'instant', iso: '2026-12-01T09:00:00Z' }, filter: 'failing',
};

describe('readContext', () => {
  it('reads nothing from a hash without a search part', () => {
    expect(readContext('#/project/RT')).toEqual({ context: {}, fallbacks: [] });
    expect(readContext('')).toEqual({ context: {}, fallbacks: [] });
  });

  it('reads every field', () => {
    const h = '#/project/RT?product=RT&component=stock-sync&case=INV-DEMO-7&evidence=E-1&filter=failing&at=2026-12-01T09:00:00Z';
    expect(readContext(h)).toEqual({ context: FULL, fallbacks: [] });
  });

  it('reads a revision', () => {
    expect(readContext('#/?rev=5b12a4cd').context).toEqual({ at: { kind: 'revision', id: '5b12a4cd' } });
  });

  it('ignores the evidence route from parameter and unknown parameters', () => {
    expect(readContext('#/evidence/E-1?from=INV-DEMO-7&persona=owner&case=INV-DEMO-7')).toEqual({ context: { case: 'INV-DEMO-7' }, fallbacks: [] });
  });

  it.each([
    ['product=%3Cscript%3E', 'product'], ['component=a%20b&product=RT', 'component'], ['case=', 'case'], ['evidence=' + 'x'.repeat(65), 'evidence'],
    ['filter=a/b', 'filter'], ['rev=a%20b', 'at'], ['at=2026-12-01', 'at'], ['at=2026-02-30T00:00:00Z', 'at'], ['at=2026-13-01T00:00:00Z', 'at'],
    ['at=2026-12-01T24:00:00Z', 'at'], ['at=2026-12-01T09:00:00.000Z', 'at'], ['at=2026-12-01T09:00:00%2B02:00', 'at'],
  ])('reports a malformed %s as an invalid %s, never a guess', (q, key) => {
    const r = readContext(`#/?${q}`);
    expect(r.fallbacks).toEqual([{ key, reason: 'invalid' }]);
    expect(Object.keys(r.context)).not.toContain(key);
  });

  it.each(['product=RT&product=KH', 'case=A&case=B', 'rev=old&rev=new', 'at=2026-12-01T09:00:00Z&at=2026-12-02T09:00:00Z'])(
    'refuses a repeated key instead of choosing one: %s', (q) => {
      const r = readContext(`#/?${q}`);
      expect(r.context).toEqual({});
      expect(r.fallbacks).toHaveLength(1);
      expect(r.fallbacks[0]?.reason).toBe('invalid');
    });

  it('refuses two points in time instead of choosing one', () => {
    expect(readContext('#/?rev=abc&at=2026-12-01T09:00:00Z')).toEqual({ context: {}, fallbacks: [{ key: 'at', reason: 'invalid' }] });
  });

  it('never keeps a component without its product', () => {
    expect(readContext('#/?component=stock-sync')).toEqual({ context: {}, fallbacks: [{ key: 'component', reason: 'invalid' }] });
    expect(readContext('#/?product=%3Cx%3E&component=stock-sync').fallbacks).toEqual([
      { key: 'product', reason: 'invalid' }, { key: 'component', reason: 'invalid' },
    ]);
  });
});

describe('formatContext', () => {
  it('is empty for an empty context', () => {
    expect(formatContext({})).toBe('');
  });

  it('uses one key order whatever the object order', () => {
    expect(formatContext({ filter: 'x', product: 'RT' })).toBe(formatContext({ product: 'RT', filter: 'x' }));
  });

  it('writes an instant as it is typed, so a generated link equals a hand-typed one', () => {
    expect(formatContext({ at: { kind: 'instant', iso: '2026-12-01T09:00:00Z' } })).toBe('at=2026-12-01T09:00:00Z');
  });

  it('never writes a value it would refuse to read', () => {
    expect(formatContext({ product: '<x>', case: 'C-1', component: 'c', at: { kind: 'instant', iso: 'yesterday' } })).toBe('case=C-1');
    expect(formatContext({ at: { kind: 'revision', id: 'a b' } })).toBe('');
  });
});

describe('round trip through hrefFor and parseHash', () => {
  const routes: Route[] = [
    { name: 'home' }, { name: 'portfolio' }, { name: 'project', projectId: 'RT', componentId: 'stock-sync' },
    { name: 'investigation', id: 'INV-DEMO-7', view: 'replay', evt: 'R-2' }, { name: 'evidence', id: 'E-1' },
    { name: 'evidence', id: 'E-1', from: 'INV-DEMO-7' }, { name: 'decision', id: 'DEC-DEMO-3' },
    { name: 'sources', view: 'observatory', src: 'sentry' }, { name: 'map', scope: 'retail-tower', node: 'inventory' },
    { name: 'review', sourceId: 'kawalys', number: 12 }, { name: 'deployments' },
  ];
  const contexts: ViewContext[] = [{}, FULL, { at: { kind: 'revision', id: 'dd2c3763' } }, { case: 'INV-DEMO-7' }];

  it.each(routes)('keeps the route and the context for %o', (route) => {
    for (const ctx of contexts) {
      const href = hrefWithContext(route, ctx);
      expect(parseHash(href)).toEqual(route);
      expect(readContext(href)).toEqual({ context: ctx, fallbacks: [] });
    }
  });

  it('is exactly hrefFor without a context', () => {
    for (const r of routes) expect(hrefWithContext(r)).toBe(hrefFor(r));
  });

  it('carries the current context to the next screen, and only its well-formed parts', () => {
    const next = hrefCarrying('#/project/RT?product=RT&case=%3Cx%3E&rev=abc', { name: 'investigation', id: 'INV-DEMO-7' });
    expect(next).toBe('#/investigation/INV-DEMO-7?product=RT&rev=abc');
    expect(hrefCarrying('#/project/RT', { name: 'portfolio' })).toBe('#/portfolio');
  });

  it('leaves to the next path what it names, and keeps filter with its screen', () => {
    const from = '#/project/RT/stock-sync?product=RT&component=stock-sync&case=INV-DEMO-7&evidence=E-1&rev=abc&filter=failing';
    expect(hrefCarrying(from, { name: 'project', projectId: 'KH' })).toBe('#/project/KH?case=INV-DEMO-7&evidence=E-1&rev=abc');
    expect(hrefCarrying(from, { name: 'investigation', id: 'INV-DEMO-9' })).toBe('#/investigation/INV-DEMO-9?product=RT&component=stock-sync&evidence=E-1&rev=abc');
    expect(hrefCarrying(from, { name: 'evidence', id: 'E-2', from: 'INV-DEMO-9' })).toBe('#/evidence/E-2?from=INV-DEMO-9&product=RT&component=stock-sync&rev=abc');
    expect(hrefCarrying(from, { name: 'evidence', id: 'E-2' })).toBe('#/evidence/E-2?product=RT&component=stock-sync&case=INV-DEMO-7&rev=abc');
  });
});

describe('resolveContext', () => {
  const all: ContextPolicy = {
    product: () => true, component: () => true, case: () => true, evidence: () => true, at: () => true, filter: () => true,
  };

  it('keeps every permitted part', () => {
    expect(resolveContext({ context: FULL, fallbacks: [] }, all)).toEqual({ context: FULL, fallbacks: [] });
  });

  it('fails closed: a field without a check is not applied, and says so', () => {
    expect(resolveContext({ context: { case: 'INV-DEMO-7', filter: 'x' }, fallbacks: [] }, { case: () => true })).toEqual({
      context: { case: 'INV-DEMO-7' }, fallbacks: [{ key: 'filter', reason: 'unavailable' }],
    });
  });

  it('never switches time silently: an unavailable point in history is a reported fallback', () => {
    const r = resolveContext(readContext('#/?product=RT&rev=old'), { ...all, at: (t) => t.kind === 'revision' && t.id === 'new' });
    expect(r.context).toEqual({ product: 'RT' });
    expect(r.fallbacks).toEqual([{ key: 'at', reason: 'unavailable' }]);
  });

  it('drops a component with its product, and asks about the component with its product', () => {
    const asked: string[] = [];
    const policy: ContextPolicy = { product: (p) => p === 'KH', component: (p, c) => { asked.push(`${p}/${c}`); return true; } };
    expect(resolveContext({ context: { product: 'RT', component: 'stock-sync' }, fallbacks: [] }, policy).fallbacks).toEqual([
      { key: 'product', reason: 'unavailable' }, { key: 'component', reason: 'unavailable' },
    ]);
    expect(asked).toEqual([]);
    resolveContext({ context: { product: 'KH', component: 'ledger' }, fallbacks: [] }, policy);
    expect(asked).toEqual(['KH/ledger']);
  });

  it('gives the same reason for a hidden record and a missing one (no existence oracle)', () => {
    const hidden = resolveContext({ context: { evidence: 'E-SECRET' }, fallbacks: [] }, { evidence: () => false });
    const missing = resolveContext({ context: { evidence: 'E-NOPE' }, fallbacks: [] }, { evidence: () => false });
    expect(hidden.fallbacks).toEqual(missing.fallbacks);
  });

  it('treats a check that throws as not permitted, with the same reason as any other', () => {
    const r = resolveContext({ context: { case: 'NOPE', product: 'RT' }, fallbacks: [] }, {
      ...all, case: () => { throw new Error('no such case'); },
    });
    expect(r).toEqual({ context: { product: 'RT' }, fallbacks: [{ key: 'case', reason: 'unavailable' }] });
  });

  it('keeps the fallbacks of the read', () => {
    const r = resolveContext(readContext('#/?product=%3Cx%3E&case=INV-DEMO-7'), all);
    expect(r).toEqual({ context: { case: 'INV-DEMO-7' }, fallbacks: [{ key: 'product', reason: 'invalid' }] });
  });
});

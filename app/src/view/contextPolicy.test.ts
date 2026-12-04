// BACK-124 (LI-B05): what the host reports as "requested view not shown", per persona-projected world.
import { describe, expect, it } from 'vitest';
import { WORLD } from '../fixture/world';
import type { Persona } from '../contract/types';
import type { Route } from '../nav/routes';
import { authorizedWorld } from './authorize';
import { viewContextFor } from './contextPolicy';

const world = (p: Persona) => authorizedWorld(WORLD, p);
const technicalIds = Object.values(WORLD.evidence).filter((e) => e.visibility === 'technical').map((e) => e.id);
const HOME: Route = { name: 'home' };
const keys = (hash: string, route: Route, p: Persona = 'owner') =>
  viewContextFor(hash, route, world(p)).fallbacks.map((f) => `${f.key}:${f.reason}`);

describe('viewContextFor', () => {
  it('reports nothing when the link asks for nothing', () => {
    expect(viewContextFor('#/portfolio', { name: 'portfolio' }, world('owner'))).toEqual({ context: {}, fallbacks: [] });
  });

  it('keeps the parts this viewer holds and reports nothing for them', () => {
    const r = viewContextFor('#/portfolio?product=RT&component=stock-sync&case=INV-DEMO-7&evidence=E-1', { name: 'portfolio' }, world('technical'));
    expect(r.context).toEqual({ product: 'RT', component: 'stock-sync', case: 'INV-DEMO-7', evidence: 'E-1' });
    expect(r.fallbacks).toEqual([]);
  });

  it('reports malformed and repeated parts as invalid, and never keeps them', () => {
    const r = viewContextFor('#/portfolio?product=%3Cscript%3E&case=a&case=b&at=yesterday', { name: 'portfolio' }, world('owner'));
    expect(r.context).toEqual({});
    expect(r.fallbacks.map((f) => `${f.key}:${f.reason}`).sort()).toEqual(['at:invalid', 'case:invalid', 'product:invalid']);
  });

  it('reports a point in history and a filter as unavailable: no screen applies them yet', () => {
    expect(keys('#/portfolio?at=2026-12-01T09:00:00Z&filter=failing', { name: 'portfolio' })).toEqual(['at:unavailable', 'filter:unavailable']);
    expect(keys('#/portfolio?rev=abc123', { name: 'portfolio' })).toEqual(['at:unavailable']);
  });

  it('reports an id the world does not hold as unavailable, and a component goes with its product', () => {
    expect(keys('#/portfolio?product=ZZ&component=stock-sync', HOME)).toEqual(['product:unavailable', 'component:unavailable']);
    expect(keys('#/portfolio?product=RT&component=nope', HOME)).toEqual(['component:unavailable']);
    expect(keys('#/portfolio?case=INV-NOPE&evidence=E-NOPE', HOME)).toEqual(['case:unavailable', 'evidence:unavailable']);
  });

  it('answers a hidden record exactly as it answers a missing one', () => {
    const hidden = technicalIds[0];
    expect(hidden).toBeDefined();
    const seen = keys(`#/portfolio?evidence=${hidden}`, HOME, 'nontechnical');
    expect(seen).toEqual(keys('#/portfolio?evidence=E-NOPE', HOME, 'nontechnical'));
    expect(seen).toEqual(['evidence:unavailable']);
  });

  it('lets the path win: a part the route contradicts is invalid and is dropped', () => {
    const project: Route = { name: 'project', projectId: 'RT' };
    expect(viewContextFor('#/project/RT?product=RT', project, world('owner')).context).toEqual({ product: 'RT' });
    const clash = viewContextFor('#/project/RT?product=KH&component=stock-sync', project, world('owner'));
    expect(clash.context).toEqual({});
    expect(clash.fallbacks.map((f) => `${f.key}:${f.reason}`).sort()).toEqual(['component:invalid', 'product:invalid']);
    expect(keys('#/investigation/INV-DEMO-7?case=INV-OTHER', { name: 'investigation', id: 'INV-DEMO-7' })).toEqual(['case:invalid']);
    expect(keys('#/evidence/E-1?from=INV-DEMO-7&evidence=E-2', { name: 'evidence', id: 'E-1', from: 'INV-DEMO-7' }, 'technical')).toEqual(['evidence:invalid']);
  });
});

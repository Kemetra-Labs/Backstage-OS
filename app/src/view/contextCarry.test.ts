// BACK-124 (LI-B05 corrective): a link carries what the notice leaves standing (view/contextPolicy.ts carriedContextFor).
import { describe, expect, it } from 'vitest';
import { WORLD } from '../fixture/world';
import type { Persona } from '../contract/types';
import { carryContext } from '../nav/context';
import type { Route } from '../nav/routes';
import { authorizedWorld } from './authorize';
import { carriedContextFor, viewContextFor } from './contextPolicy';

const world = (p: Persona) => authorizedWorld(WORLD, p);
const HOME: Route = { name: 'home' };

// LI-B05 review finding: a part the notice reports as ignored must not travel to the next screen and be applied there.
describe('carriedContextFor: a link carries what the notice leaves standing', () => {
  const project: Route = { name: 'project', projectId: 'RT' };
  const carried = (hash: string, route: Route, next: Route) => carryContext(carriedContextFor(hash, route), next);

  it('does not carry a product the path contradicts, nor its component', () => {
    expect(carried('#/project/RT?product=KH&component=stock-sync', project, { name: 'decisions' })).toBe('#/decisions');
    expect(carried('#/project/RT?product=KH', project, { name: 'decisions' })).toBe('#/decisions');
  });

  it('does not carry a case or an evidence id the path contradicts', () => {
    const inv: Route = { name: 'investigation', id: 'INV-DEMO-7' };
    expect(carried('#/investigation/INV-DEMO-7?case=INV-OTHER&product=RT', inv, { name: 'decisions' })).toBe('#/decisions?product=RT');
    const ev: Route = { name: 'evidence', id: 'E-1', from: 'INV-DEMO-7' };
    expect(carried('#/evidence/E-1?from=INV-DEMO-7&evidence=E-2&case=INV-OTHER&product=RT', ev, { name: 'portfolio' })).toBe('#/portfolio?product=RT');
  });

  it('still carries a part the path agrees with, and an id the viewer does not hold (the next screen judges it again)', () => {
    expect(carried('#/project/RT?product=RT&case=INV-DEMO-7', project, { name: 'decisions' })).toBe('#/decisions?product=RT&case=INV-DEMO-7');
    expect(carried('#/portfolio?evidence=E-NOPE', { name: 'portfolio' }, HOME)).toBe('#/?evidence=E-NOPE');
  });

  it('never carries what viewContextFor reports as contradicted, whatever the link says', () => {
    for (const [hash, route] of [
      ['#/project/RT?product=KH&component=x&case=INV-OTHER', project],
      ['#/investigation/INV-DEMO-7?case=INV-OTHER&evidence=E-1', { name: 'investigation', id: 'INV-DEMO-7' }],
      ['#/evidence/E-1?from=INV-DEMO-7&evidence=E-9&case=INV-OTHER', { name: 'evidence', id: 'E-1', from: 'INV-DEMO-7' }],
    ] as Array<[string, Route]>) {
      const invalid = viewContextFor(hash, route, world('owner')).fallbacks.filter((f) => f.reason === 'invalid').map((f) => f.key);
      for (const key of invalid) expect(Object.keys(carriedContextFor(hash, route)), `${hash} ${key}`).not.toContain(key);
    }
  });
});

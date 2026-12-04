import { describe, expect, it } from 'vitest';
import { parseHash, type Route } from '../nav/routes';
import { demoScopeFor } from './demoScope';

const scope = (hash: string) => demoScopeFor(parseHash(hash), 'INV-DEMO-7');

describe('demoScopeFor (BACK-49)', () => {
  it('banners every fixture-only screen, the Investigation Room replay and the other cases included', () => {
    for (const h of ['#/', '#/map', '#/project/RT', '#/decisions', '#/decisions/DEC-DEMO-3', '#/agents', '#/sources', '#/deployments', '#/evidence/E-1', '#/investigation/INV-DEMO-7/replay', '#/investigation/INV-DEMO-2']) {
      expect(scope(h), h).toBe('banner');
    }
  });

  it('marks panel by panel on the two screens that mix fixture and server panels', () => {
    expect(scope('#/portfolio')).toBe('mixed');
    expect(scope('#/investigation/INV-DEMO-7')).toBe('mixed');
  });

  it('puts no demo marker on the screens that read the server or show a state in words', () => {
    for (const h of ['#/access', '#/shadow', '#/review', '#/city', '#/city/RT', '#/nope/nothing']) expect(scope(h), h).toBe('live');
  });

  it('banners a screen it has never heard of (deny by default)', () => {
    expect(demoScopeFor({ name: 'brandNewScreen' } as unknown as Route, 'INV-DEMO-7')).toBe('banner');
  });
});

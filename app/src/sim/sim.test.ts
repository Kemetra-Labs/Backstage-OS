// SIM-01: Deterministic projection, provenance firewall, non-disclosure, revocation, and purity guard tests.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildFactoryScene, layoutFactoryScene, STATION_ORDER } from './factoryScene';
import { assertSingleProvenance, projectSimAt, resolveItemHealth } from './reducer';
import { CHECKOUT_SIM_SCENARIO } from './scenario';
import type { SimEvent } from './types';

describe('SIM-01 pure simulation kernel', () => {
  it('replays all 6 beats deterministically with honest health progression and stale collapse', () => {
    const s0 = projectSimAt(CHECKOUT_SIM_SCENARIO, 0, 'owner');
    expect(s0.provenance).toBe('simulated');
    expect(s0.items[0]).toMatchObject({ station: 'dev', draft: 'draft', checks: 'not_read', review: 'not_read', health: 'unknown' });

    const s1 = projectSimAt(CHECKOUT_SIM_SCENARIO, 1, 'owner');
    expect(s1.items[0]!.taskState).toBe('blocked');
    expect(s1.dependencies[0]).toMatchObject({ blockerKey: 'BACK-49', kind: 'authored', outcome: 'unsatisfied' });

    const s2 = projectSimAt(CHECKOUT_SIM_SCENARIO, 2, 'owner');
    expect(s2.items[0]).toMatchObject({ station: 'review', draft: 'ready', taskState: 'ready', health: 'unknown' });
    expect(s2.dependencies[0]!.outcome).toBe('satisfied');

    const s3 = projectSimAt(CHECKOUT_SIM_SCENARIO, 3, 'owner');
    expect(s3.items[0]).toMatchObject({
      station: 'verify',
      checks: 'failing',
      verification: 'independently_verified',
      health: 'degraded',
      reworkArc: { from: 'verify', to: 'dev' },
    });

    const s4 = projectSimAt(CHECKOUT_SIM_SCENARIO, 4, 'owner');
    expect(s4.items[0]).toMatchObject({
      station: 'gate',
      checks: 'passing',
      review: 'reviewed_ok',
      verification: 'independently_verified',
      health: 'healthy',
    });

    // Beat 5: source becomes stale -> prior healthy verdict collapses immediately to unknown.
    const s5 = projectSimAt(CHECKOUT_SIM_SCENARIO, 5, 'owner');
    expect(s5.sourceState).toBe('stale');
    expect(s5.items[0]!.health).toBe('unknown');
    expect(s5.agents[0]!.outcomeVerification).toBe('independently_verified');

    // Deterministic equality across calls
    expect(projectSimAt(CHECKOUT_SIM_SCENARIO, 4, 'owner')).toEqual(s4);
  });

  it('never marks an item healthy without current source AND independent CI + review proof', () => {
    expect(resolveItemHealth('current', { checks: 'passing', review: 'reviewed_ok', verification: 'not_verified' })).toBe('unknown');
    expect(resolveItemHealth('current', { checks: 'passing', review: 'pending', verification: 'independently_verified' })).toBe('unknown');
    expect(resolveItemHealth('stale', { checks: 'passing', review: 'reviewed_ok', verification: 'independently_verified' })).toBe('unknown');
    expect(resolveItemHealth('down', { checks: 'failing', review: 'reviewed_ok', verification: 'independently_verified' })).toBe('unknown');
  });

  it('enforces strict provenance firewall against mixed simulated + observed events', () => {
    const mixed: SimEvent[] = [
      CHECKOUT_SIM_SCENARIO[0]!,
      { ...CHECKOUT_SIM_SCENARIO[1]!, provenance: 'observed' },
    ];
    expect(() => assertSingleProvenance(mixed)).toThrow(/Provenance firewall violation/);
    expect(() => projectSimAt(mixed, 1, 'owner')).toThrow(/Provenance firewall violation/);
    expect(assertSingleProvenance([])).toBe('simulated');
  });

  it('enforces persona non-disclosure: withheld technical events leave zero counts, timeline or geometry trace', () => {
    const restrictedEvent: SimEvent = {
      ...CHECKOUT_SIM_SCENARIO[0]!,
      seq: 99,
      id: 'sim-evt-secret',
      itemId: 'sim:pr:checkout:999',
      prNumber: 999,
      title: 'Restricted infra rotation',
      visibility: 'technical',
      station: 'review',
    };
    const withSecret = [...CHECKOUT_SIM_SCENARIO, restrictedEvent];
    const withoutSecret = CHECKOUT_SIM_SCENARIO;

    for (const persona of ['owner', 'nontechnical'] as const) {
      const snapA = projectSimAt(withSecret, 99, persona);
      const snapB = projectSimAt(withoutSecret, 99, persona);
      expect(snapA).toEqual(snapB);
      expect(JSON.stringify(snapA)).not.toContain('Restricted infra rotation');
    }

    const techSnap = projectSimAt(withSecret, 99, 'technical');
    expect(techSnap.items.map((i) => i.number)).toEqual([412, 999]);
    expect(projectSimAt([], 0, 'owner')).toMatchObject({ totalSteps: 0, items: [], currentEvent: null });
  });

  it('clears FactoryScene completely when session is revoked or snapshot is null, and computes pure layout', () => {
    const snap = projectSimAt(CHECKOUT_SIM_SCENARIO, 3, 'owner');
    const available = buildFactoryScene(snap, { locked: false, status: 'active' });
    expect(available.availability).toBe('available');
    expect(available.stations).toEqual(STATION_ORDER);

    const layout = layoutFactoryScene(available, snap.items[0]!.id);
    expect(layout.pads).toHaveLength(4);
    expect(layout.rails).toHaveLength(3);
    expect(layout.items[0]!.selected).toBe(true);
    expect(layout.arcs.some((a) => a.style === 'rework')).toBe(true);

    const revoked = buildFactoryScene(snap, { locked: true, status: 'active' });
    expect(revoked.availability).toBe('unavailable');
    expect(revoked.items).toEqual([]);
    expect(layoutFactoryScene(revoked, snap.items[0]!.id)).toEqual({ pads: [], items: [], agents: [], rails: [], arcs: [] });
    expect(buildFactoryScene(null, null).availability).toBe('unavailable');
  });

  it('sim/ purity guard: zero React, DOM, Three, R3F imports and no forged FactoryScene cast outside factoryScene.ts', () => {
    const files = readdirSync(__dirname).filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts'));
    for (const f of files) {
      const src = readFileSync(join(__dirname, f), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
      expect(src, f).not.toMatch(/from\s+['"](react|three|@react-three)/);
      expect(src, f).not.toMatch(/\b(document|window|HTMLElement|canvas|WebGL)\b/);
    }

    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
    });
    const forged = walk(join(__dirname, '..')).filter(
      (p) => !p.endsWith(join('sim', 'factoryScene.ts')) && /\bas\s+FactoryScene\b/.test(readFileSync(p, 'utf8')),
    );
    expect(forged).toEqual([]);
  });
});

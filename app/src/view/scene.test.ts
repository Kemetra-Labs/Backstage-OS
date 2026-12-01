// BACK-122 (VIE-04): the pure authorized scene model over the Code Review Room view. Scoping first, unknown/stale/down handling,
// stable ids and selection, revocation, determinism, non-disclosure (labels, counts, geometry) and purity.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Persona } from '../contract/types';
import { FIXTURE_NOW, reviewRoomView, reviewRoomViewFor, type ReviewRoomView } from './githubReadView';
import { prById, prEntityId, prsOf, reviewScene, sourceEntityId, sourcesOf, type PrEntity, type Scene } from './scene';

const SRC_A = '00000000-0000-4000-8000-0000000000b1';
const SRC_B = '00000000-0000-4000-8000-0000000000b2';
const PERSONAS: readonly Persona[] = ['owner', 'technical', 'nontechnical'];

/** Hand-made to match server/src/portfolio/portfolio.model.ts, as in reviewRoom.test.ts. */
const pr = (number: number, over: Record<string, unknown> = {}) => ({
  evidenceId: `e-${number}`, kind: 'pull_request', number, title: `Change ${number}`, state: 'open', draft: false,
  updatedAt: '2026-11-25T08:00:00.000Z', url: `https://github.com/kemetra-labs/demo/pull/${number}`, ...over,
});
const src = (items: unknown[], count = items.length, complete = true) => ({
  id: 's1', provider: 'github', externalRef: 'kemetra-labs/demo', state: 'ok', reason: null, lastReadAt: '2026-11-25T11:50:00.000Z',
  lists: { pullRequests: { state: 'ok', reason: null, count, complete }, issues: { state: 'ok', reason: null, count: 0, complete: true } },
  items,
});
const body = (sources: unknown[]) => ({ projects: [{ id: 'p1', key: 'demo', name: 'Demo', state: 'ok', sources }] });

/** The view with the named pull requests' records marked Technical-only (the portfolio read itself only yields `all`). */
const restrict = (v: ReviewRoomView, numbers: readonly number[]): ReviewRoomView => ({
  ...v,
  sources: v.sources.map((s) => ({ ...s, prs: s.prs.map((p) => (numbers.includes(p.number) ? { ...p, visibility: 'technical' as const } : p)) })),
});

const prs = (scene: Scene): PrEntity[] => scene.entities.filter((e): e is PrEntity => e.kind === 'pr');

describe('scene of the synthetic project fixture', () => {
  const scene = reviewScene(reviewRoomView(), 'owner');

  it('holds both repositories and every pull request, each source followed by its own, as demo data', () => {
    expect(scene).toMatchObject({ availability: 'available', panel: 'ok', demo: true, incomplete: false, project: { name: 'Demo Checkout' } });
    expect(sourcesOf(scene).map((s) => s.sourceId)).toEqual([SRC_A, SRC_B]);
    expect(prsOf(scene, sourceEntityId(SRC_A)).map((p) => p.number)).toEqual([12, 14]);
    expect(prsOf(scene, sourceEntityId(SRC_B))).toHaveLength(20);
    expect(scene.relations).toHaveLength(22);
    expect(scene.relations.every((r) => r.kind === 'contains')).toBe(true);
  });

  it('stable ids: the same as the route selection, unique, and equal across re-reads (selection continuity)', () => {
    const ids = scene.entities.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(prById(scene, prEntityId(SRC_A, 12))?.number).toBe(12);
    const later = reviewScene(reviewRoomViewFor('?github=stale'), 'owner');
    expect(later.entities.map((e) => e.id)).toEqual(ids);
  });

  it('carries the BACK-181 triad per pull request, and keys, never translated words', () => {
    for (const p of prs(scene)) {
      expect(p.triad).toMatchObject({ health: 'unknown', sources: ['github'], freshness: 'current', basis: 'unknown' });
      expect(p).toMatchObject({ state: 'current', health: 'unknown', record: 'observed' });
    }
    expect(JSON.stringify(scene)).not.toMatch(/Whole list|Not read|غير/);
  });
});

describe('unknown, stale and down: never healthy', () => {
  it('stale: every entity reads stale and no health is claimed', () => {
    const scene = reviewScene(reviewRoomViewFor('?github=stale'), 'owner');
    expect(scene.entities.length).toBeGreaterThan(2);
    expect(scene.entities.every((e) => e.state === 'stale' && e.health === 'unknown')).toBe(true);
  });

  it('BACK-143: a current read carries check and review counts; a stale read does not show them as current', () => {
    const current = prs(reviewScene(reviewRoomView(), 'owner')).find((p) => p.number === 12)!;
    expect(current.checks).toMatchObject({ read: true, passed: 3 });
    expect(current.reviews).toMatchObject({ read: true, approved: 1 });
    const stale = prs(reviewScene(reviewRoomViewFor('?github=stale'), 'owner'));
    expect(stale.length).toBeGreaterThan(0);
    for (const p of stale) expect([p.checks, p.reviews]).toEqual([{ read: false, reason: null }, { read: false, reason: null }]);
  });

  it('down: sources are down with their reason, no pull request, counts not read', () => {
    const scene = reviewScene(reviewRoomViewFor('?github=error'), 'owner');
    expect(sourcesOf(scene).map((s) => [s.state, s.failure])).toEqual([['down', 'network'], ['down', 'network']]);
    expect(prs(scene)).toEqual([]);
    expect(sourcesOf(scene).every((s) => s.pullRequests.kind === 'notRead')).toBe(true);
  });

  it('never read or no usable time: unknown, never an empty success', () => {
    const neverRead = reviewScene(reviewRoomView(body([{ ...src([pr(1)]), state: 'unknown', reason: 'never_read', lastReadAt: null }])), 'owner');
    expect(sourcesOf(neverRead)[0]).toMatchObject({ status: 'notReadYet', state: 'unknown', health: 'unknown' });
    expect(prs(neverRead)).toEqual([]);
  });

  it('a pull request whose read is not current never carries a verdict, even if the input claimed one', () => {
    const v = reviewRoomViewFor('?github=stale');
    const claimed: ReviewRoomView = {
      ...v,
      sources: v.sources.map((s) => ({ ...s, prs: s.prs.map((p) => ({ ...p, triad: { ...p.triad, health: 'healthy' as const } })) })),
    };
    const out = prs(reviewScene(claimed, 'owner'));
    expect(out.length).toBeGreaterThan(0);
    // The entity and the triad a renderer draws (the inspector's HealthTriad) both say unknown.
    expect(out.every((p) => p.health === 'unknown' && p.triad.health === 'unknown' && p.triad.basis === 'unknown')).toBe(true);
  });

  it('no entity is healthy in any seed form, for any persona', () => {
    for (const f of ['', '?github=stale', '?github=error', '?github=denied', '?github=timeout', '?github=malformed', '?github=empty']) {
      for (const persona of PERSONAS) {
        expect(reviewScene(reviewRoomViewFor(f), persona).entities.every((e) => e.health !== 'healthy'), `${f} ${persona}`).toBe(true);
      }
    }
  });

  it('a malformed or empty answer is an available scene that says so, with nothing in it', () => {
    expect(reviewScene(reviewRoomViewFor('?github=malformed'), 'owner')).toMatchObject({ availability: 'available', panel: 'unreadable', entities: [] });
    expect(reviewScene(reviewRoomViewFor('?github=empty'), 'owner')).toMatchObject({ availability: 'available', panel: 'empty', entities: [] });
  });
});

describe('authorization: scoped before anything is mapped (regression)', () => {
  const three = reviewRoomView(body([src([pr(1), pr(2), pr(3)])]));
  const withheld = restrict(three, [2]);

  it('a Technical-only pull request never reaches a scene for a persona that may not read it', () => {
    for (const persona of ['owner', 'nontechnical'] as const) {
      const scene = reviewScene(withheld, persona);
      expect(prs(scene).map((p) => p.number), persona).toEqual([1, 3]);
      expect(JSON.stringify(scene), persona).not.toContain('Change 2');
      expect(prById(scene, prEntityId('s1', 2)), persona).toBeUndefined();
    }
  });

  it('the Technical persona sees it', () => {
    expect(prs(reviewScene(withheld, 'technical')).map((p) => p.number)).toEqual([1, 2, 3]);
  });

  it('non-disclosure: the scene equals the scene of a read where that pull request never existed (labels, counts, geometry)', () => {
    const never = reviewRoomView(body([src([pr(1), pr(3)])]));
    for (const persona of ['owner', 'nontechnical'] as const) {
      expect(reviewScene(withheld, persona), persona).toEqual(reviewScene(never, persona));
    }
  });

  it('a lower-bound list stays a lower bound, reduced by what was withheld, never above what may be seen', () => {
    const capped = restrict(reviewRoomView(body([src([pr(1), pr(2), pr(3)], 3, false)])), [2]);
    expect(sourcesOf(reviewScene(capped, 'owner'))[0]!.pullRequests).toMatchObject({ kind: 'atLeast', value: 2 });
    // A server lower bound below what is listed never reads below the visible rows once one is withheld.
    const low = restrict(reviewRoomView(body([src([pr(1), pr(2), pr(3)], 1, false)])), [2]);
    expect(sourcesOf(reviewScene(low, 'owner'))[0]!.pullRequests).toMatchObject({ kind: 'atLeast', value: 2 });
  });

  it('selecting a withheld pull request answers exactly as selecting one that does not exist', () => {
    const scene = reviewScene(withheld, 'owner');
    expect(prById(scene, prEntityId('s1', 2))).toEqual(prById(scene, prEntityId('s1', 999)));
  });
});

describe('revocation and persona switch', () => {
  it('no view (live mode, or revoked) is an empty, unavailable scene: nothing earlier survives', () => {
    const before = reviewScene(reviewRoomView(), 'owner');
    expect(before.entities.length).toBeGreaterThan(0);
    expect(reviewScene(null, 'owner')).toEqual({
      availability: 'unavailable', panel: 'empty', demo: false, incomplete: false, project: null, entities: [], relations: [],
    });
  });

  it('switching persona rescopes: the same view gives each persona its own scene', () => {
    const v = restrict(reviewRoomView(), [14]);
    expect(prById(reviewScene(v, 'technical'), prEntityId(SRC_A, 14))).toBeDefined();
    expect(prById(reviewScene(v, 'owner'), prEntityId(SRC_A, 14))).toBeUndefined();
    expect(prById(reviewScene(v, 'nontechnical'), prEntityId(SRC_A, 14))).toBeUndefined();
  });
});

describe('unique ids', () => {
  it('a repeated pull request or source keeps its first entry once, and the scene says it is incomplete', () => {
    const scene = reviewScene(reviewRoomView(body([src([pr(1), pr(1, { evidenceId: 'e-dup', title: 'Again' }), pr(2)]), src([pr(7)])])), 'owner');
    const ids = scene.entities.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(prsOf(scene, sourceEntityId('s1')).map((p) => [p.number, p.title])).toEqual([[1, 'Change 1'], [2, 'Change 2'], [7, 'Change 7']]);
    expect(new Set(scene.relations.map((r) => r.to)).size).toBe(scene.relations.length);
    expect(scene.incomplete).toBe(true);
    expect(reviewScene(reviewRoomView(), 'owner').incomplete).toBe(false);
  });
});

describe('determinism', () => {
  it('the same view and persona give an equal scene, and the input is not changed', () => {
    const v = restrict(reviewRoomView(body([src([pr(1), pr(2), pr(3)])]), FIXTURE_NOW), [2]);
    const snapshot = JSON.stringify(v);
    const a = reviewScene(v, 'owner');
    const b = reviewScene(v, 'owner');
    expect(a).toEqual(b);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(v)).toBe(snapshot);
  });
});

describe('purity guard', () => {
  const imports = (file: string) =>
    [...readFileSync(join(__dirname, file), 'utf8').matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1] ?? '');

  it('no module but scene.ts casts to Scene, so the brand is not forged', () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
    });
    const forged = walk(join(__dirname, '..')).filter((p) => !p.endsWith(join('view', 'scene.ts')) && /\bas\s+Scene\b/.test(readFileSync(p, 'utf8')));
    expect(forged).toEqual([]);
  });

  it('scene.ts and scenePort.ts import no React, DOM, renderer, lens or map module', () => {
    const allowed = ['../contract/rules', '../contract/types', './authorize', './githubReadView', './world', './scene'];
    for (const file of ['scene.ts', 'scenePort.ts']) {
      expect(imports(file).filter((m) => !allowed.includes(m)), file).toEqual([]);
      const code = readFileSync(join(__dirname, file), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
      expect(code, file).not.toMatch(/\b(?:document|window|HTMLElement|canvas|WebGL)\b/);
    }
  });
});

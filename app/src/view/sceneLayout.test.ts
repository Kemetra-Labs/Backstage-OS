import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { reviewRoomView, reviewRoomViewFor, type ReviewRoomView } from './githubReadView';
import { prEntityId, reviewScene } from './scene';
import { layoutReviewScene } from './sceneLayout';

const SRC_A = '00000000-0000-4000-8000-0000000000b1';

const pr = (number: number, over: Record<string, unknown> = {}) => ({
  evidenceId: `e-${number}`, kind: 'pull_request', number, title: `Change ${number}`, state: 'open', draft: false,
  updatedAt: '2026-11-25T08:00:00.000Z', url: `https://github.com/kemetra-labs/demo/pull/${number}`, ...over,
});
const src = (items: unknown[]) => ({
  id: 's1', provider: 'github', externalRef: 'kemetra-labs/demo', state: 'ok', reason: null, lastReadAt: '2026-11-25T11:50:00.000Z',
  lists: { pullRequests: { state: 'ok', reason: null, count: items.length, complete: true }, issues: { state: 'ok', reason: null, count: 0, complete: true } },
  items,
});
const body = (sources: unknown[]) => ({ projects: [{ id: 'p1', key: 'demo', name: 'Demo', state: 'ok', sources }] });

const restrict = (v: ReviewRoomView, numbers: readonly number[]): ReviewRoomView => ({
  ...v,
  sources: v.sources.map((s) => ({ ...s, prs: s.prs.map((p) => (numbers.includes(p.number) ? { ...p, visibility: 'technical' as const } : p)) })),
});

describe('layoutReviewScene (BACK-123 pure deterministic geometry)', () => {
  it('lays out both fixture repositories and all 22 PR monoliths deterministically', () => {
    const scene = reviewScene(reviewRoomView(), 'owner');
    const selectedId = prEntityId(SRC_A, 12);
    const a = layoutReviewScene(scene, selectedId);
    const b = layoutReviewScene(scene, selectedId);
    expect(a).toEqual(b);
    expect(a.bays).toHaveLength(2);
    expect(a.nodes).toHaveLength(22);
    expect(a.nodes.filter((n) => n.selected).map((n) => n.id)).toEqual([selectedId]);
    // Every node sits above the bay surface and never claims healthy.
    expect(a.nodes.every((n) => n.position[1] > 0 && n.health === 'unknown')).toBe(true);
  });

  it('encodes draft state in height without fabricating health', () => {
    const view = reviewRoomView(body([src([pr(1, { draft: false }), pr(2, { draft: true }), pr(3, { draft: null })])]));
    const layout = layoutReviewScene(reviewScene(view, 'owner'), null);
    expect(layout.nodes.map((n) => n.size[1])).toEqual([0.65, 0.38, 0.5]);
  });

  it('non-disclosure: withheld PR leaves zero geometry gap and equals a scene where it never existed', () => {
    const withHidden = restrict(reviewRoomView(body([src([pr(1), pr(2), pr(3)])])), [2]);
    const neverExisted = reviewRoomView(body([src([pr(1), pr(3)])]));
    for (const persona of ['owner', 'nontechnical'] as const) {
      const a = layoutReviewScene(reviewScene(withHidden, persona), prEntityId('s1', 2));
      const b = layoutReviewScene(reviewScene(neverExisted, persona), prEntityId('s1', 999));
      expect(a, persona).toEqual(b);
      expect(a.nodes.map((n) => n.number)).toEqual([1, 3]);
    }
  });

  it('handles down, empty, and revoked (unavailable) scenes cleanly', () => {
    const down = layoutReviewScene(reviewScene(reviewRoomViewFor('?github=error'), 'owner'), null);
    expect(down.bays).toHaveLength(2);
    expect(down.bays.every((b) => b.state === 'down' && b.prCount === 0)).toBe(true);
    expect(down.nodes).toEqual([]);

    const empty = layoutReviewScene(reviewScene(reviewRoomViewFor('?github=empty'), 'owner'), null);
    expect(empty.bays).toEqual([]);
    expect(empty.nodes).toEqual([]);

    const revoked = layoutReviewScene(reviewScene(null, 'owner'), prEntityId(SRC_A, 12));
    expect(revoked.bays).toEqual([]);
    expect(revoked.nodes).toEqual([]);
  });

  it('purity guard: sceneLayout.ts imports no React, DOM, Three.js or WebGL', () => {
    const code = readFileSync(join(__dirname, 'sceneLayout.ts'), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
    expect(code).not.toMatch(/\b(?:react|three|document|window|HTMLElement|canvas|WebGL)\b/i);
  });
});

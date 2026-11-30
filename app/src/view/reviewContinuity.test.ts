import { describe, expect, it } from 'vitest';
import { WORLD } from '../fixture/world';
import { buildIndex, search } from '../nav/search';
import { reviewRoomView, reviewRoomViewFor, type ReviewRoomView } from './githubReadView';
import { isSessionRevoked, nextSelectionIndex, sceneViewFor } from './reviewContinuity';
import { prById, prEntityId, prsOf, reviewScene, sourceEntityId, sourcesOf } from './scene';
import { layoutReviewScene } from './sceneLayout';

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

describe('session revocation continuity (BACK-124)', () => {
  it('allows fixture mode (session null) when not live, and blocks live mode', () => {
    const view = reviewRoomView();
    expect(isSessionRevoked(null)).toBe(false);
    expect(sceneViewFor(false, null, view)).toBe(view);
    expect(sceneViewFor(true, null, view)).toBeNull();
  });

  it('revokes immediately when session is locked, ended, or signedOut, clearing Scene and 3D layout', () => {
    const view = reviewRoomView();
    expect(sceneViewFor(false, { locked: false, status: 'signedIn' }, view)).toBe(view);

    for (const session of [
      { locked: true, status: 'unavailable' },
      { locked: false, status: 'ended' },
      { locked: false, status: 'signedOut' },
    ]) {
      expect(isSessionRevoked(session)).toBe(true);
      const gated = sceneViewFor(false, session, view);
      expect(gated).toBeNull();
      const scene = reviewScene(gated, 'owner');
      expect(scene.availability).toBe('unavailable');
      expect(scene.entities).toEqual([]);
      expect(layoutReviewScene(scene, null)).toMatchObject({ bays: [], nodes: [] });
    }
  });
});

describe('RTL-aware keyboard stepping (nextSelectionIndex)', () => {
  it('returns null for empty lists or non-navigation keys', () => {
    expect(nextSelectionIndex(0, 'ArrowRight', 0, false)).toBeNull();
    expect(nextSelectionIndex(0, 'Enter', 4, false)).toBeNull();
    expect(nextSelectionIndex(0, 'Escape', 4, true)).toBeNull();
  });

  it('handles Home and End regardless of direction', () => {
    for (const rtl of [false, true]) {
      expect(nextSelectionIndex(2, 'Home', 5, rtl)).toBe(0);
      expect(nextSelectionIndex(2, 'End', 5, rtl)).toBe(4);
    }
  });

  it('moves forward on ArrowRight in LTR and wraps around', () => {
    expect(nextSelectionIndex(-1, 'ArrowRight', 3, false)).toBe(0);
    expect(nextSelectionIndex(0, 'ArrowRight', 3, false)).toBe(1);
    expect(nextSelectionIndex(2, 'ArrowRight', 3, false)).toBe(0);
    expect(nextSelectionIndex(0, 'ArrowLeft', 3, false)).toBe(2);
    expect(nextSelectionIndex(-1, 'ArrowLeft', 3, false)).toBe(2);
  });

  it('mirrors ArrowLeft and ArrowRight in RTL', () => {
    expect(nextSelectionIndex(-1, 'ArrowLeft', 3, true)).toBe(0);
    expect(nextSelectionIndex(0, 'ArrowLeft', 3, true)).toBe(1);
    expect(nextSelectionIndex(2, 'ArrowLeft', 3, true)).toBe(0);
    expect(nextSelectionIndex(0, 'ArrowRight', 3, true)).toBe(2);
    expect(nextSelectionIndex(-1, 'ArrowRight', 3, true)).toBe(2);
  });
});

describe('cross-renderer non-disclosure equivalence (3D / 2D / Inspector / Search)', () => {
  it('withheld PR is absent across 3D layout, 2D scene, prById, and global search for owner and nontechnical', () => {
    const withHidden = restrict(reviewRoomView(body([src([pr(1), pr(2), pr(3)])])), [2]);
    const neverExisted = reviewRoomView(body([src([pr(1), pr(3)])]));
    const index = buildIndex(WORLD);

    for (const persona of ['owner', 'nontechnical'] as const) {
      const hiddenScene = reviewScene(withHidden, persona);
      const cleanScene = reviewScene(neverExisted, persona);
      expect(sourcesOf(hiddenScene)).toEqual(sourcesOf(cleanScene));
      expect(prsOf(hiddenScene, sourceEntityId('s1'))).toEqual(prsOf(cleanScene, sourceEntityId('s1')));
      expect(prById(hiddenScene, prEntityId('s1', 2))).toBeUndefined();
      expect(layoutReviewScene(hiddenScene, prEntityId('s1', 2))).toEqual(layoutReviewScene(cleanScene, prEntityId('s1', 999)));
      expect(search(index, 'DEMO-4471', persona, 'en')).toEqual([]);
    }

    const techScene = reviewScene(withHidden, 'technical');
    expect(prsOf(techScene, sourceEntityId('s1')).map((p) => p.number)).toEqual([1, 2, 3]);
    expect(layoutReviewScene(techScene, null).nodes.map((n) => n.number)).toEqual([1, 2, 3]);
    expect(search(index, 'E-5', 'technical', 'en').length).toBeGreaterThan(0);
  });

  it('stale and down states preserve identical uncertainty across 2D and 3D projections', () => {
    const downScene = reviewScene(reviewRoomViewFor('?github=error'), 'owner');
    const downLayout = layoutReviewScene(downScene, null);
    expect(sourcesOf(downScene).every((s) => s.state === 'down' && s.pullRequests.kind === 'notRead')).toBe(true);
    expect(downLayout.bays.every((b) => b.state === 'down' && b.prCount === 0)).toBe(true);
    expect(downLayout.nodes).toEqual([]);
  });
});

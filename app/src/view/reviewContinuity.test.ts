import { describe, expect, it } from 'vitest';
import { WORLD } from '../fixture/world';
import { buildIndex, search } from '../nav/search';
import { FIXTURE_NOW, reviewRoomView, reviewRoomViewFor, type ReviewRoomView } from './githubReadView';
import { isSessionRevoked, liveReviewViewFor, nextSelectionIndex, sceneViewFor } from './reviewContinuity';
import { prById, prEntityId, prsOf, reviewScene, sourceEntityId, sourcesOf } from './scene';
import { layoutReviewScene } from './sceneLayout';

const SRC_A = '00000000-0000-4000-8000-0000000000b1';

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
    const base = reviewRoomView();
    const withHidden: ReviewRoomView = {
      ...base,
      sources: base.sources.map((s) => (s.row.id !== SRC_A ? s : {
        ...s,
        prs: s.prs.map((p) => (p.number === 14 ? { ...p, visibility: 'technical' as const } : p)),
      })),
    };
    const neverExisted: ReviewRoomView = {
      ...base,
      sources: base.sources.map((s) => (s.row.id !== SRC_A ? s : {
        row: {
          ...s.row,
          pullRequests: s.row.pullRequests.kind === 'notRead' ? s.row.pullRequests : { ...s.row.pullRequests, value: 1 },
        },
        prs: s.prs.filter((p) => p.number !== 14),
      })),
    };
    const index = buildIndex(WORLD);

    for (const persona of ['owner', 'nontechnical'] as const) {
      const hiddenScene = reviewScene(withHidden, persona);
      const cleanScene = reviewScene(neverExisted, persona);
      expect(sourcesOf(hiddenScene)).toEqual(sourcesOf(cleanScene));
      expect(prsOf(hiddenScene, sourceEntityId(SRC_A))).toEqual(prsOf(cleanScene, sourceEntityId(SRC_A)));
      expect(prById(hiddenScene, prEntityId(SRC_A, 14))).toBeUndefined();
      expect(layoutReviewScene(hiddenScene, prEntityId(SRC_A, 14))).toEqual(layoutReviewScene(cleanScene, prEntityId(SRC_A, 999)));
      expect(search(index, 'DEMO-4471', persona, 'en')).toEqual([]);
    }

    const techScene = reviewScene(withHidden, 'technical');
    expect(prsOf(techScene, sourceEntityId(SRC_A)).map((p) => p.number)).toEqual([12, 14]);
    expect(layoutReviewScene(techScene, null).nodes.filter((n) => n.sourceId === SRC_A).map((n) => n.number)).toEqual([12, 14]);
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

describe('liveReviewViewFor (BACK-120 live mode)', () => {
  const liveBody = {
    projects: [{
      id: '00000000-0000-4000-8000-00000000c001',
      key: 'demo',
      name: 'Live Demo',
      state: 'ok',
      sources: [{
        id: '00000000-0000-4000-8000-00000000c010',
        provider: 'github',
        externalRef: 'kemetra-labs/backstage-os',
        state: 'ok',
        reason: null,
        lastReadAt: '2026-11-25T11:50:00.000Z',
        lists: { pullRequests: { state: 'ok', reason: null, count: 1, complete: true }, issues: { state: 'ok', reason: null, count: 0, complete: true } },
        items: [{
          evidenceId: '00000000-0000-4000-8000-00000000e001',
          kind: 'pull_request',
          number: 42,
          title: 'Real PR title',
          state: 'open',
          draft: false,
          updatedAt: '2026-11-25T10:50:00.000Z',
          url: 'https://github.com/kemetra-labs/backstage-os/pull/42',
        }],
      }],
    }],
  };

  it('returns null when read is null, loading, failed, or session is revoked', () => {
    expect(liveReviewViewFor({ locked: false, status: 'signedIn' }, null, FIXTURE_NOW)).toBeNull();
    expect(liveReviewViewFor({ locked: false, status: 'signedIn' }, { status: 'loading' }, FIXTURE_NOW)).toBeNull();
    expect(liveReviewViewFor({ locked: false, status: 'signedIn' }, { status: 'failed', failure: 'not_found' }, FIXTURE_NOW)).toBeNull();
    expect(liveReviewViewFor({ locked: true, status: 'unavailable' }, { status: 'ok', body: liveBody }, FIXTURE_NOW)).toBeNull();
    expect(liveReviewViewFor({ locked: false, status: 'ended' }, { status: 'ok', body: liveBody }, FIXTURE_NOW)).toBeNull();
  });

  it('projects an active ok live read with demo=false, followable GitHub link, and unknown health', () => {
    const view = liveReviewViewFor({ locked: false, status: 'signedIn' }, { status: 'ok', body: liveBody }, FIXTURE_NOW);
    expect(view).not.toBeNull();
    expect(view?.demo).toBe(false);
    expect(view?.sources[0]?.prs[0]).toMatchObject({
      number: 42,
      title: 'Real PR title',
      idleMinutes: 60,
      link: 'https://github.com/kemetra-labs/backstage-os/pull/42',
      triad: { health: 'unknown', basis: 'unknown', freshness: 'current' },
    });
  });
});

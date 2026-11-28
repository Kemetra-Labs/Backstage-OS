// BACK-121 (VIE-03): the Code Review Room view over a `GET /portfolio/:projectId` body (wrapped). Fixture-only slice: the
// default body is the server-parity-pinned synthetic project fixture; variants are built here in memory. Pure; no network.
// The question it answers (BACK-119 preflight §5): which pull requests are open, which are drafts, how long has each gone
// without an update, and can the list be trusted as complete as of when it was read.
import { describe, expect, it } from 'vitest';
import { hostCopy } from '../i18n/host';
import { FIXTURE_NOW, findPr, reviewRoomView, reviewRoomViewFor, reviewRoomViewIn, type ReviewRoomView } from './githubReadView';

const SRC_A = '00000000-0000-4000-8000-0000000000b1';
const SRC_B = '00000000-0000-4000-8000-0000000000b2';

/** Hand-made to match server/src/portfolio/portfolio.model.ts (one project with items). */
const pr = (number: number, over: Record<string, unknown> = {}) => ({
  evidenceId: `e-${number}`, kind: 'pull_request', number, title: `Change ${number}`, state: 'open', draft: false,
  updatedAt: '2026-11-25T08:00:00.000Z', url: `https://github.com/kemetra-labs/demo/pull/${number}`, ...over,
});
const src = (over: Record<string, unknown> = {}) => ({
  id: 's1', provider: 'github', externalRef: 'kemetra-labs/demo', state: 'ok', reason: null, lastReadAt: '2026-11-25T11:50:00.000Z',
  lists: { pullRequests: { state: 'ok', reason: null, count: 3, complete: true }, issues: { state: 'ok', reason: null, count: 0, complete: true } },
  items: [pr(1), pr(2, { draft: true }), pr(3, { draft: null, updatedAt: '2026-11-25T11:55:00.000Z' })],
  ...over,
});
const body = (sources: unknown[] = [src()]) => ({ projects: [{ id: 'p1', key: 'demo', name: 'Demo', state: 'ok', sources }] });

const prs = (v: ReviewRoomView) => v.sources.flatMap((s) => s.prs);
const healths = (v: ReviewRoomView) => prs(v).map((p) => p.triad.health);

describe('Code Review Room on the synthetic project fixture', () => {
  const v = reviewRoomView();

  it('shows the one project, both repositories and every pull request, as demo data', () => {
    expect(v).toMatchObject({ state: 'ok', demo: true, incomplete: false });
    expect(v.project?.name).toBe('Demo Checkout');
    expect(v.sources.map((s) => s.row.id)).toEqual([SRC_A, SRC_B]);
    expect(v.sources[0]!.prs.map((p) => p.number)).toEqual([12, 14]);
    expect(v.sources[1]!.prs).toHaveLength(20);
    // Issues are not pull requests: never listed in the room.
    expect(prs(v).every((p) => p.id !== '00000000-0000-4000-8000-000000000006')).toBe(true);
  });

  it('says whether each list is the whole list or only a lower bound', () => {
    expect(v.sources[0]!.row.pullRequests).toMatchObject({ kind: 'exact', value: 2 });
    expect(v.sources[1]!.row.pullRequests).toMatchObject({ kind: 'atLeast', value: 20 });
  });

  it('every pull request carries the BACK-181 evidence: read from GitHub, current, review verdict unknown', () => {
    for (const p of prs(v)) {
      expect(p.triad).toMatchObject({ health: 'unknown', sources: ['github'], freshness: 'current', connectivity: 'reachable', basis: 'unknown' });
      expect(p.record).toBe('observed');
      expect(p.link).toBeNull();
    }
  });
});

describe('the question: drafts and time without an update', () => {
  const v = reviewRoomView(body(), FIXTURE_NOW);
  const byNo = (n: number) => prs(v).find((p) => p.number === n)!;

  it('draft, ready, or unknown when the read did not say', () => {
    expect([byNo(1).draft, byNo(2).draft, byNo(3).draft]).toEqual(['ready', 'draft', 'unknown']);
  });

  it('time without an update is the read time minus the last update, in whole minutes', () => {
    expect(byNo(1).idleMinutes).toBe(230);
  });

  it('an update after the read, or a missing update time, is unknown: never 0 and never negative', () => {
    expect(byNo(3).idleMinutes).toBeNull();
    const missing = reviewRoomView(body([src({ items: [pr(9, { updatedAt: 'nope' })] })]));
    expect(prs(missing)[0]!.idleMinutes).toBeNull();
  });

  it('keeps the pull request state, unknown when unreadable', () => {
    const w = reviewRoomView(body([src({ items: [pr(1, { state: 'closed' }), pr(2, { state: 'weird' })] })]));
    expect(prs(w).map((p) => p.open)).toEqual([false, null]);
  });
});

describe('source states: unknown is never healthy', () => {
  it('stale (review seed ?github=stale): every source and pull request reads stale, the verdict stays unknown', () => {
    const v = reviewRoomViewFor('?github=stale');
    expect(v.sources.map((s) => s.row.status)).toEqual(['stale', 'stale']);
    expect(prs(v).length).toBeGreaterThan(0);
    expect(prs(v).every((p) => p.triad.freshness === 'stale')).toBe(true);
    expect(healths(v).every((h) => h === 'unknown')).toBe(true);
  });

  it('down (?github=error): every source unavailable with its reason, no pull request shown, counts not read', () => {
    const v = reviewRoomViewFor('?github=error');
    expect(v.sources.map((s) => [s.row.status, s.row.failure])).toEqual([['unavailable', 'network'], ['unavailable', 'network']]);
    expect(prs(v)).toEqual([]);
    expect(v.sources.every((s) => s.row.pullRequests.kind === 'notRead')).toBe(true);
  });

  it('never read: not read yet, nothing listed, never an empty success', () => {
    const v = reviewRoomView(body([src({ state: 'unknown', reason: 'never_read', lastReadAt: null })]));
    expect(v.sources[0]!.row.status).toBe('notReadYet');
    expect(prs(v)).toEqual([]);
  });

  it('a read with no usable time (future or missing) shows no pull request and never claims a whole or empty list', () => {
    for (const lastReadAt of ['2026-11-26T00:00:00.000Z', null]) {
      const v = reviewRoomView(body([src({ lastReadAt })]));
      expect(v.sources[0]!.row.status, String(lastReadAt)).toBe('unknown');
      expect(prs(v)).toEqual([]);
      expect(v.sources[0]!.row.pullRequests.kind, String(lastReadAt)).toBe('notRead');
    }
  });

  it('the stale seed never throws on a body with an unreadable time', () => {
    expect(() => reviewRoomViewFor('?github=stale', FIXTURE_NOW, 'fixture', body([src({ lastReadAt: 'bad', items: [pr(1, { updatedAt: 'bad' })] })]))).not.toThrow();
  });

  it('a malformed or empty answer is said as such, never as an empty room', () => {
    expect(reviewRoomViewFor('?github=malformed')).toMatchObject({ state: 'unreadable', project: null, demo: true });
    expect(reviewRoomViewFor('?github=empty')).toMatchObject({ state: 'empty', project: null, demo: true });
  });

  it('no pull request is ever healthy in any forced form', () => {
    for (const f of ['', '?github=stale', '?github=error', '?github=denied', '?github=timeout']) {
      expect(healths(reviewRoomViewFor(f)).every((h) => h === 'unknown'), f).toBe(true);
    }
  });
});

describe('links and origin', () => {
  it('a synthetic source never yields a followable link, even with a GitHub url', () => {
    expect(prs(reviewRoomView(body())).every((p) => p.link === null)).toBe(true);
  });

  it('a live body keeps a GitHub link and is not demo data', () => {
    const v = reviewRoomView(body(), FIXTURE_NOW, 'live');
    expect(v.demo).toBe(false);
    expect(prs(v)[0]!.link).toBe('https://github.com/kemetra-labs/demo/pull/1');
  });

  it('in live mode the review seed is ignored, so a URL cannot dress a live body up', () => {
    expect(reviewRoomViewFor('?github=error', FIXTURE_NOW, 'live', body()).sources[0]!.row.status).toBe('current');
  });
});

describe('live mode (no read exists yet, BACK-120)', () => {
  it('the screen gets no view at all in live mode, whatever the address says, so nothing is shown or requested', () => {
    expect(reviewRoomViewIn(true, '')).toBeNull();
    expect(reviewRoomViewIn(true, '?github=stale')).toBeNull();
    expect(reviewRoomViewIn(false, '')?.demo).toBe(true);
  });
});

describe('selection', () => {
  it('finds one pull request by source and number, and nothing for a pull request the read does not hold', () => {
    const v = reviewRoomView();
    expect(findPr(v, SRC_A, 14)?.number).toBe(14);
    expect(findPr(v, SRC_A, 999)).toBeUndefined();
    expect(findPr(v, 'nope', 12)).toBeUndefined();
  });
});

describe('time without an update, in words', () => {
  it('rounds down, so 3 h 50 min never reads as 4 h, and long waits read in days', () => {
    for (const lang of ['en', 'ar'] as const) {
      const idle = hostCopy('PORTFOLIO_COPY', lang).review.idle;
      expect(idle(230)).toContain('{3}');
      expect(idle(89)).toContain('{1}');
      expect(idle(7 * 24 * 60)).toContain('{7}');
    }
    expect(hostCopy('PORTFOLIO_COPY', 'en').review.idle(7 * 24 * 60)).toBe('{7} d without an update');
  });
});

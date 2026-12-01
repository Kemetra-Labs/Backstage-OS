// BACK-143: check runs and reviews of the page's pull requests. Canned responses only, no network.
import { randomUUID } from 'node:crypto';
import { observeRepository, DETAIL_PAGE_SIZE } from '../../../src/connectors/github/github.observer';
import { GitHubTokenError, GitHubTransportFailure, type GitHubResponse } from '../../../src/connectors/github/github.transport';
import type { ObservationInput } from '../../../src/evidence/evidence.repository';
import { checkRunsBody, happyScript, HEAD_SHA, OWNER_REPO, REPO_ID, ok, pullsBody, reviewsBody, ScriptedTransport, type Script } from './github.fixture';

const sourceId = randomUUID();
const now = new Date('2026-11-25T12:00:00Z');
const CHECKS = `/repos/${OWNER_REPO}/commits/${HEAD_SHA}/check-runs`;
const REVIEWS = `/repos/${OWNER_REPO}/pulls/12/reviews`;

const run = async (script: Script) => {
  const transport = new ScriptedTransport(script);
  const items = await observeRepository(transport, { sourceId, externalRef: OWNER_REPO, repositoryId: REPO_ID }, now);
  return { transport, items };
};
const of = (items: readonly ObservationInput[], kind: string) => items.filter((i) => i.payload['kind'] === kind);
const checks = (items: readonly ObservationInput[]) => of(items, 'pr_checks')[0]!;
const reviews = (items: readonly ObservationInput[]) => of(items, 'pr_reviews')[0]!;
const detailStatuses = (items: readonly ObservationInput[]) => of(items, 'pr_detail_status');
const httpStatus = (code: number, headers: Record<string, string> = {}): GitHubResponse => ({ status: code, body: { message: 'secret detail https://x' }, headers });
const withScript = (patch: Script): Script => ({ ...happyScript(), ...patch });

describe('check runs', () => {
  it('counts each run in exactly one bucket and keeps the commit and the latest completion time', async () => {
    const { items } = await run(happyScript());
    expect(checks(items)).toEqual(
      expect.objectContaining({
        state: 'ok',
        sourceRef: `github:${OWNER_REPO}#pull/12/checks`,
        payload: {
          kind: 'pr_checks',
          number: 12,
          headSha: HEAD_SHA,
          total: 5,
          returned: 5,
          complete: true,
          passed: 1,
          failed: 1,
          pending: 1,
          skipped: 1,
          cancelled: 1,
          other: 0,
          latestCompletedAt: '2026-11-24T08:20:00.000Z',
        },
      }),
    );
  });

  it('never counts skipped, neutral, cancelled, pending or an unknown conclusion as passed', async () => {
    const runs = [
      { status: 'completed', conclusion: 'skipped' },
      { status: 'completed', conclusion: 'neutral' },
      { status: 'completed', conclusion: 'cancelled' },
      { status: 'completed', conclusion: 'action_required' },
      { status: 'completed', conclusion: 'stale' },
      { status: 'completed', conclusion: 'brand_new_value' },
      { status: 'completed', conclusion: null },
      { status: 'queued', conclusion: null },
      { status: 'waiting', conclusion: null },
      { status: 'in_progress', conclusion: 'success' },
      { status: 'completed', conclusion: 'timed_out' },
      { status: 'completed', conclusion: 'startup_failure' },
    ];
    const { items } = await run(withScript({ [CHECKS]: ok({ total_count: runs.length, check_runs: runs }) }));
    expect(checks(items).payload).toEqual(expect.objectContaining({ passed: 0, failed: 2, pending: 3, skipped: 2, cancelled: 1, other: 4, returned: 12, complete: true }));
  });

  it('an empty list is observed as zero runs, not as success', async () => {
    const { items } = await run(withScript({ [CHECKS]: ok({ total_count: 0, check_runs: [] }) }));
    expect(checks(items)).toEqual(expect.objectContaining({ state: 'ok', payload: expect.objectContaining({ total: 0, returned: 0, passed: 0, complete: true, latestCompletedAt: null }) }));
  });

  it('a page smaller than total_count is a lower bound (complete false)', async () => {
    const check_runs = Array.from({ length: DETAIL_PAGE_SIZE }, () => ({ status: 'completed', conclusion: 'success' }));
    const { items } = await run(withScript({ [CHECKS]: ok({ total_count: 130, check_runs }) }));
    expect(checks(items).payload).toEqual(expect.objectContaining({ total: 130, returned: DETAIL_PAGE_SIZE, complete: false, passed: DETAIL_PAGE_SIZE }));
  });

  it.each([
    ['not an object', ok([])],
    ['no check_runs', ok({ total_count: 1 })],
    ['a negative total', ok({ total_count: -1, check_runs: [] })],
    ['more runs than total_count', ok({ total_count: 1, check_runs: [{ status: 'completed' }, { status: 'completed' }] })],
    ['a run that is not an object', ok({ total_count: 1, check_runs: ['x'] })],
    ['a run without a status', ok({ total_count: 1, check_runs: [{ conclusion: 'success' }] })],
    ['a conclusion of the wrong type', ok({ total_count: 1, check_runs: [{ status: 'completed', conclusion: 7 }] })],
    ['a completion time that is not a time', ok({ total_count: 1, check_runs: [{ status: 'completed', conclusion: 'success', completed_at: 'soon' }] })],
    ['a page longer than requested', ok({ total_count: 101, check_runs: Array.from({ length: 101 }, () => ({ status: 'completed', conclusion: 'success' })) })],
  ])('refuses %s: an error record for this pull request only', async (_name, answer) => {
    const { items } = await run(withScript({ [CHECKS]: answer }));
    expect(of(items, 'pr_checks')).toEqual([]);
    expect(detailStatuses(items)).toEqual([
      expect.objectContaining({ state: 'error', sourceRef: `github:${OWNER_REPO}#pull/12/checks`, payload: { kind: 'pr_detail_status', part: 'checks', number: 12, reason: 'malformed' } }),
    ]);
    expect(reviews(items).state).toBe('ok');
  });
});

describe('reviews', () => {
  it('keeps the latest standing verdict per reviewer and counts verdicts given on an older commit', async () => {
    const { items } = await run(happyScript());
    expect(reviews(items)).toEqual(
      expect.objectContaining({
        state: 'ok',
        sourceRef: `github:${OWNER_REPO}#pull/12/reviews`,
        payload: {
          kind: 'pr_reviews',
          number: 12,
          headSha: HEAD_SHA,
          returned: 4,
          complete: true,
          approved: 1,
          changesRequested: 1, // reviewer 12 commented after requesting changes: the request still stands
          dismissed: 0,
          commented: 1, // reviewer 13 only commented
          outdated: 1, // reviewer 11 approved an earlier commit
          latestSubmittedAt: '2026-11-24T07:50:00.000Z',
        },
      }),
    );
  });

  it('a later dismissal or change of mind replaces an earlier verdict; order is by submission time, not array position', async () => {
    const u = (id: number) => ({ id });
    const body = [
      { user: u(1), state: 'DISMISSED', commit_id: HEAD_SHA, submitted_at: '2026-11-24T09:00:00Z' },
      { user: u(1), state: 'APPROVED', commit_id: HEAD_SHA, submitted_at: '2026-11-24T08:00:00Z' }, // earlier, listed later
      { user: u(2), state: 'CHANGES_REQUESTED', commit_id: HEAD_SHA, submitted_at: '2026-11-24T08:00:00Z' },
      { user: u(2), state: 'APPROVED', commit_id: HEAD_SHA, submitted_at: '2026-11-24T08:30:00Z' },
      { user: u(3), state: 'PENDING', commit_id: HEAD_SHA },
    ];
    const { items } = await run(withScript({ [REVIEWS]: ok(body) }));
    expect(reviews(items).payload).toEqual(expect.objectContaining({ approved: 1, changesRequested: 0, dismissed: 1, commented: 0, outdated: 0, returned: 5 }));
  });

  it('no reviews is observed as zero, not as approved', async () => {
    const { items } = await run(withScript({ [REVIEWS]: ok([]) }));
    expect(reviews(items).payload).toEqual(expect.objectContaining({ approved: 0, changesRequested: 0, commented: 0, complete: true, latestSubmittedAt: null }));
  });

  it('a full page is a lower bound: the newest review may be on a page that was not read', async () => {
    const body = Array.from({ length: DETAIL_PAGE_SIZE }, (_, i) => ({ user: { id: i + 1 }, state: 'APPROVED', commit_id: HEAD_SHA, submitted_at: '2026-11-24T08:00:00Z' }));
    const { items } = await run(withScript({ [REVIEWS]: ok(body) }));
    expect(reviews(items).payload).toEqual(expect.objectContaining({ returned: DETAIL_PAGE_SIZE, complete: false, approved: DETAIL_PAGE_SIZE }));
  });

  it('a deleted account (no user) is its own reviewer, never merged with another', async () => {
    const body = [
      { user: null, state: 'APPROVED', commit_id: HEAD_SHA, submitted_at: '2026-11-24T08:00:00Z' },
      { user: null, state: 'CHANGES_REQUESTED', commit_id: HEAD_SHA, submitted_at: '2026-11-24T08:10:00Z' },
    ];
    const { items } = await run(withScript({ [REVIEWS]: ok(body) }));
    expect(reviews(items).payload).toEqual(expect.objectContaining({ approved: 1, changesRequested: 1 }));
  });

  it.each([
    ['not an array', ok({})],
    ['an item that is not an object', ok(['x'])],
    ['a state GitHub did not document', ok([{ user: { id: 1 }, state: 'LOOKS_GOOD', submitted_at: '2026-11-24T08:00:00Z' }])],
    ['a submitted review without a time', ok([{ user: { id: 1 }, state: 'APPROVED', commit_id: HEAD_SHA }])],
    ['a page longer than requested', ok(Array.from({ length: 101 }, () => ({})))],
  ])('refuses %s: an error record for this pull request only', async (_name, answer) => {
    const { items } = await run(withScript({ [REVIEWS]: answer }));
    expect(of(items, 'pr_reviews')).toEqual([]);
    expect(detailStatuses(items)).toEqual([
      expect.objectContaining({ state: 'error', payload: { kind: 'pr_detail_status', part: 'reviews', number: 12, reason: 'malformed' } }),
    ]);
    expect(checks(items).state).toBe('ok');
  });
});

describe('detail failures are isolated, recorded and never ok', () => {
  it.each([
    ['401', httpStatus(401), 'denied', 'denied'],
    ['403', httpStatus(403), 'denied', 'denied'],
    ['404 (no Checks permission looks like this)', httpStatus(404), 'denied', 'not_visible'],
    ['429', httpStatus(429), 'unknown', 'rate_limited'],
    ['primary rate limit', httpStatus(403, { 'x-ratelimit-remaining': '0' }), 'unknown', 'rate_limited'],
    ['500', httpStatus(500), 'unknown', 'unavailable'],
    ['a redirect', httpStatus(302), 'error', 'unexpected_status'],
    ['a timeout', new GitHubTransportFailure('timeout'), 'unknown', 'timeout'],
    ['a network failure', new GitHubTransportFailure('network'), 'unknown', 'network'],
    ['a token refusal', new GitHubTokenError('denied'), 'denied', 'denied'],
    ['an unknown thrown error', new Error('boom with a token ghs_secret'), 'error', 'transport_error'],
  ])('%s on check runs: a status record, the pull request and the reviews are unaffected', async (_name, answer, state, reason) => {
    const { items } = await run(withScript({ [CHECKS]: answer }));
    expect(of(items, 'pr_checks')).toEqual([]);
    expect(detailStatuses(items)).toEqual([expect.objectContaining({ state, payload: { kind: 'pr_detail_status', part: 'checks', number: 12, reason } })]);
    expect(of(items, 'pull_request')).toHaveLength(1);
    expect(of(items, 'source_status')).toEqual([]);
    expect(reviews(items).state).toBe('ok');
    expect(JSON.stringify(items.map((i) => i.payload))).not.toMatch(/secret|ghs_|https:\/\/x/);
  });

  it('a refused reviews read leaves the check runs intact', async () => {
    const { items } = await run(withScript({ [REVIEWS]: httpStatus(403) }));
    expect(checks(items).state).toBe('ok');
    expect(detailStatuses(items)).toEqual([expect.objectContaining({ state: 'denied', payload: { kind: 'pr_detail_status', part: 'reviews', number: 12, reason: 'denied' } })]);
  });

  it('a pull request without a usable head commit gets no check request and an explicit unknown', async () => {
    const pulls = [{ ...pullsBody[0]!, head: { sha: 'ABCDEF' } }, { ...pullsBody[0]!, number: 13, head: undefined }];
    const script = withScript({ [`/repos/${OWNER_REPO}/pulls`]: ok(pulls), [`/repos/${OWNER_REPO}/pulls/13/reviews`]: ok([]) });
    const { transport, items } = await run(script);
    expect(transport.calls.filter((c) => c.includes('check-runs'))).toEqual([]);
    expect(detailStatuses(items).map((i) => [i.payload['number'], i.payload['part'], i.payload['reason'], i.state])).toEqual([
      [12, 'checks', 'no_head_commit', 'unknown'],
      [13, 'checks', 'no_head_commit', 'unknown'],
    ]);
    // Without a head the verdict's commit cannot be compared: outdated is unknown, not 0.
    expect(of(items, 'pr_reviews').map((i) => i.payload['outdated'])).toEqual([null, null]);
  });
});

describe('request budget', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...pullsBody[0]!, number: i + 1, head: { sha: (i + 1).toString(16).padStart(40, '0') } }));
  const scriptFor = (prs: ReturnType<typeof many>, patch: (path: string) => GitHubResponse | Error | undefined = () => undefined): Script => {
    const script: Script = { ...happyScript(), [`/repos/${OWNER_REPO}/pulls`]: ok(prs) };
    for (const pr of prs) {
      script[`/repos/${OWNER_REPO}/commits/${pr.head.sha}/check-runs`] = patch(`checks:${pr.number}`) ?? ok(checkRunsBody);
      script[`/repos/${OWNER_REPO}/pulls/${pr.number}/reviews`] = patch(`reviews:${pr.number}`) ?? ok(reviewsBody);
    }
    return script;
  };

  it('a full page costs at most two requests per pull request, once each', async () => {
    const { transport } = await run(scriptFor(many(20)));
    const details = transport.calls.filter((c) => c.includes('/check-runs') || c.includes('/reviews'));
    expect(details).toHaveLength(40);
    expect(new Set(details).size).toBe(40);
  });

  it('a refusal ends that kind for the rest of the run: one request, the rest not_attempted, never ok', async () => {
    const { transport, items } = await run(scriptFor(many(5), (k) => (k === 'checks:1' ? httpStatus(404) : undefined)));
    expect(transport.calls.filter((c) => c.includes('/check-runs'))).toHaveLength(1);
    expect(transport.calls.filter((c) => c.includes('/reviews'))).toHaveLength(5);
    const skipped = detailStatuses(items).filter((i) => i.payload['reason'] === 'not_attempted');
    expect(skipped.map((i) => [i.payload['number'], i.payload['part'], i.state])).toEqual([2, 3, 4, 5].map((n) => [n, 'checks', 'unknown']));
    expect(of(items, 'pr_checks')).toEqual([]);
    expect(of(items, 'pr_reviews')).toHaveLength(5);
  });

  it('a malformed answer for one pull request does not stop the others', async () => {
    const { transport, items } = await run(scriptFor(many(3), (k) => (k === 'reviews:2' ? ok({}) : undefined)));
    expect(transport.calls.filter((c) => c.includes('/reviews'))).toHaveLength(3);
    expect(of(items, 'pr_reviews').map((i) => i.payload['number'])).toEqual([1, 3]);
    expect(detailStatuses(items)).toHaveLength(1);
  });

  it('a failed pull request list reads no details at all', async () => {
    const { transport, items } = await run(withScript({ [`/repos/${OWNER_REPO}/pulls`]: httpStatus(500) }));
    expect(transport.calls.filter((c) => c.includes('/check-runs') || c.includes('/reviews'))).toEqual([]);
    expect(of(items, 'pr_checks')).toEqual([]);
  });
});

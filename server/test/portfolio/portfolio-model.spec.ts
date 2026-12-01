// Portfolio read model (BACK-49 slice 2): batch summaries and states as facts. Pure, no database.
import { summarizeProject, summarizeSource, worstState, type BatchRow, type SourceRef } from '../../src/portfolio/portfolio.model';

const source: SourceRef = { id: 's1', provider: 'github', externalRef: 'kemetra-labs/backstage-os' };
const READ = '2026-11-25T12:00:00.000Z';

let n = 0;
const row = (state: BatchRow['state'], payload: Record<string, unknown>, sourceRef = 'github:kemetra-labs/backstage-os'): BatchRow => ({
  id: `e${++n}`,
  state,
  sourceRef,
  observedAt: READ,
  payload,
});
const repoOk = () => row('ok', { kind: 'repository', fullName: 'Kemetra-Labs/Backstage-OS', defaultBranch: 'main', archived: false, private: true, pushedAt: null });
const status = (state: BatchRow['state'], endpoint: string, reason: string) => row(state, { kind: 'source_status', endpoint, reason });
const page = (endpoint: string, returned: number) => row('ok', { kind: 'list_page', endpoint, returned, pageSize: 20 });
const pr = (num: number) =>
  row('ok', { kind: 'pull_request', number: num, title: `PR ${num}`, state: 'open', draft: false, updatedAt: READ, url: null }, `github:kemetra-labs/backstage-os#pull/${num}`);
const issue = (num: number) =>
  row('ok', { kind: 'issue', number: num, title: `Issue ${num}`, state: 'open', updatedAt: READ, url: null }, `github:kemetra-labs/backstage-os#issue/${num}`);

const unread = (reason: string) => ({ state: 'unknown', reason, count: null, complete: null });

describe('worstState', () => {
  it('orders ok < stale < unknown < error < denied', () => {
    expect(worstState(['ok', 'stale'])).toBe('stale');
    expect(worstState(['stale', 'unknown'])).toBe('unknown');
    expect(worstState(['unknown', 'error'])).toBe('error');
    expect(worstState(['error', 'denied', 'ok'])).toBe('denied');
  });

  it('is unknown for nothing at all, never ok', () => {
    expect(worstState([])).toBe('unknown');
  });
});

describe('a source summary', () => {
  it('is unknown / never_read with no counts when there is no read', () => {
    const s = summarizeSource(source, []);
    expect(s).toMatchObject({ state: 'unknown', reason: 'never_read', lastReadAt: null });
    expect(s.lists).toEqual({ pullRequests: unread('never_read'), issues: unread('never_read') });
  });

  it('is ok with complete counts when both lists returned less than a full page', () => {
    const s = summarizeSource(source, [repoOk(), page('pull_requests', 2), pr(1), pr(2), page('issues', 3), issue(7)]);
    expect(s).toMatchObject({ state: 'ok', reason: null, lastReadAt: READ });
    expect(s.lists).toEqual({
      pullRequests: { state: 'ok', reason: null, count: 2, complete: true },
      issues: { state: 'ok', reason: null, count: 1, complete: true },
    });
  });

  it('a full page is not presented as the total: complete is false and the count is a lower bound', () => {
    const prs = Array.from({ length: 20 }, (_, i) => pr(i + 1));
    // The issues page was full of pull requests: 0 issues kept, but there may be more issues.
    const s = summarizeSource(source, [repoOk(), page('pull_requests', 20), ...prs, page('issues', 20)]);
    expect(s.lists.pullRequests).toEqual({ state: 'ok', reason: null, count: 20, complete: false });
    expect(s.lists.issues).toEqual({ state: 'ok', reason: null, count: 0, complete: false });
  });

  it('without a page record the completeness is unknown (null), not assumed', () => {
    expect(summarizeSource(source, [repoOk(), pr(1)]).lists.pullRequests).toEqual({ state: 'ok', reason: null, count: 1, complete: null });
  });

  it('an ok read with zero open items is ok with a count of 0, not unknown', () => {
    expect(summarizeSource(source, [repoOk(), page('pull_requests', 0)]).lists.pullRequests).toEqual({ state: 'ok', reason: null, count: 0, complete: true });
  });

  it.each([
    ['denied', 'denied'],
    ['denied', 'not_visible'],
    ['unknown', 'timeout'],
    ['error', 'malformed'],
  ] as const)('a failed repository read (%s / %s) shows that failure, no counts and no items', (state, reason) => {
    const s = summarizeSource(source, [status(state, 'repository', reason), pr(1)]);
    expect(s).toMatchObject({ state, reason, lastReadAt: READ });
    expect(s.lists.pullRequests).toEqual(unread('not_read'));
    expect(s.items).toEqual([]);
  });

  it('a failed list shows its own failure, the other list keeps its count, and the source is not ok', () => {
    const s = summarizeSource(source, [repoOk(), status('unknown', 'pull_requests', 'rate_limited'), page('issues', 1), issue(7)]);
    expect(s.lists).toEqual({
      pullRequests: { state: 'unknown', reason: 'rate_limited', count: null, complete: null },
      issues: { state: 'ok', reason: null, count: 1, complete: true },
    });
    expect(s.state).toBe('unknown');
    expect(s.reason).toBe('rate_limited');
  });

  it('a batch without a repository-level record is treated as never read', () => {
    expect(summarizeSource(source, [pr(1)])).toMatchObject({ state: 'unknown', reason: 'never_read', lastReadAt: null });
  });

  it('a status row that claims ok is not trusted as ok', () => {
    const s = summarizeSource(source, [repoOk(), status('ok', 'issues', 'whatever')]);
    expect(s.lists.issues.state).toBe('error');
    expect(s.state).toBe('error');
  });

  it('a repository record that is not ok is a read with a contradiction: error, with its read time', () => {
    const s = summarizeSource(source, [row('unknown', { kind: 'repository' }), pr(1)]);
    expect(s).toMatchObject({ state: 'error', reason: 'malformed', lastReadAt: READ, items: [] });
  });

  it('two repository-level records in one batch are not mixed: error / ambiguous_read, no items', () => {
    const s = summarizeSource(source, [repoOk(), pr(1), repoOk(), pr(1)]);
    expect(s).toMatchObject({ state: 'error', reason: 'ambiguous_read', items: [] });
    expect(s.lists.pullRequests.count).toBeNull();
  });

  it('keeps only allow-listed item fields and the evidence id, in a stable order', () => {
    const extra = pr(3);
    (extra.payload as Record<string, unknown>)['body'] = 'secret body';
    const s = summarizeSource(source, [repoOk(), issue(7), extra, pr(1)]);
    expect(s.items.map((i) => `${i.kind}/${i.number}`)).toEqual(['pull_request/1', 'pull_request/3', 'issue/7']);
    expect(JSON.stringify(s.items)).not.toContain('secret body');
    expect(Object.keys(s.items[0]!).sort()).toEqual(['checks', 'draft', 'evidenceId', 'kind', 'number', 'reviews', 'state', 'title', 'updatedAt', 'url']);
  });

  it('drops an item row whose payload is not a valid item', () => {
    const bad = row('ok', { kind: 'pull_request', number: 'x', title: 1 });
    const s = summarizeSource(source, [repoOk(), bad]);
    expect(s.items).toEqual([]);
    expect(s.lists.pullRequests).toEqual({ state: 'error', reason: 'malformed', count: null, complete: null });
  });
});

describe('a project summary', () => {
  const base = { id: 'p1', key: 'backstage-os', name: 'Backstage OS' };

  it('is ok only when every source is ok', () => {
    const ok = summarizeSource(source, [repoOk()]);
    const failed = summarizeSource({ ...source, id: 's2' }, [status('denied', 'repository', 'denied')]);
    expect(summarizeProject(base, [ok]).state).toBe('ok');
    expect(summarizeProject(base, [ok, failed]).state).toBe('denied');
    expect(summarizeProject(base, [ok, summarizeSource({ ...source, id: 's3' }, [])]).state).toBe('unknown');
  });

  it('with no visible source is unknown, never ok', () => {
    expect(summarizeProject(base, []).state).toBe('unknown');
  });
});

// ---- BACK-143: check runs and reviews on a pull request ---------------------------------------------------------------
const SHA = 'a'.repeat(40);
const checksRow = (num: number, over: Record<string, unknown> = {}, state: BatchRow['state'] = 'ok') =>
  row(state, { kind: 'pr_checks', number: num, headSha: SHA, total: 4, returned: 4, complete: true, passed: 1, failed: 1, pending: 1, skipped: 1, cancelled: 0, other: 0, latestCompletedAt: READ, ...over }, `github:kemetra-labs/backstage-os#pull/${num}/checks`);
const reviewsRow = (num: number, over: Record<string, unknown> = {}, state: BatchRow['state'] = 'ok') =>
  row(state, { kind: 'pr_reviews', number: num, headSha: SHA, returned: 3, complete: true, approved: 1, changesRequested: 1, dismissed: 0, commented: 1, outdated: 1, latestSubmittedAt: READ, ...over }, `github:kemetra-labs/backstage-os#pull/${num}/reviews`);
const detailStatus = (state: BatchRow['state'], part: string, num: number, reason: string) => row(state, { kind: 'pr_detail_status', part, number: num, reason });
const read = (...detail: BatchRow[]) => summarizeSource(source, [repoOk(), page('pull_requests', 1), pr(1), ...detail, page('issues', 1), issue(7)]);
const item = (s: ReturnType<typeof read>, kind = 'pull_request') => s.items.find((i) => i.kind === kind)!;

describe('check runs and reviews on a pull request (BACK-143)', () => {
  it('are null (not read) when the latest read holds no record for the pull request, and for an issue always', () => {
    const s = read();
    expect(item(s)).toMatchObject({ checks: null, reviews: null });
    expect(item(s, 'issue')).toMatchObject({ checks: null, reviews: null });
  });

  it('carry the counts and the evidence id of their own record', () => {
    const c = checksRow(1);
    const r = reviewsRow(1);
    const it = item(read(c, r));
    expect(it.checks).toEqual({ state: 'ok', evidenceId: c.id, headSha: SHA, total: 4, returned: 4, complete: true, passed: 1, failed: 1, pending: 1, skipped: 1, cancelled: 0, other: 0, latestCompletedAt: READ });
    expect(it.reviews).toEqual({ state: 'ok', evidenceId: r.id, headSha: SHA, returned: 3, complete: true, approved: 1, changesRequested: 1, dismissed: 0, commented: 1, outdated: 1, latestSubmittedAt: READ });
  });

  it('a failed detail read shows its state and reason, no counts, and does not change the list or source state', () => {
    const f = detailStatus('denied', 'checks', 1, 'not_visible');
    const s = read(f, reviewsRow(1));
    expect(item(s).checks).toEqual({ state: 'denied', evidenceId: f.id, reason: 'not_visible' });
    expect(item(s).reviews).toMatchObject({ state: 'ok' });
    expect(s.state).toBe('ok');
    expect(s.lists.pullRequests).toEqual({ state: 'ok', reason: null, count: 1, complete: true });
  });

  it('a detail record for a pull request that is not in the page attaches to nothing', () => {
    const s = read(checksRow(99), reviewsRow(99));
    expect(item(s)).toMatchObject({ checks: null, reviews: null });
  });

  it.each([
    ['counts that do not add up', checksRow(1, { passed: 5 })],
    ['a page larger than the total', checksRow(1, { returned: 4, total: 3, passed: 1, failed: 1, pending: 1, skipped: 0 })],
    ['complete that contradicts the counts', checksRow(1, { complete: false })],
    ['a negative count', checksRow(1, { failed: -1, passed: 3 })],
    ['a fractional count', checksRow(1, { passed: 1.5 })],
    ['a sha that is not a commit id', checksRow(1, { headSha: 'main' })],
    ['a completion time that is not a time', checksRow(1, { latestCompletedAt: 'soon' })],
    ['a record that is not ok', checksRow(1, {}, 'error')],
    ['reviewers that outnumber the reviews', reviewsRow(1, { returned: 1 })],
    ['outdated above the standing verdicts', reviewsRow(1, { outdated: 3 })],
    ['a missing field', reviewsRow(1, { approved: undefined })],
  ])('%s is shown as error/malformed, never as counts', (_name, bad) => {
    const it = item(read(bad));
    const shown = bad.payload['kind'] === 'pr_checks' ? it.checks : it.reviews;
    expect(shown).toEqual({ state: 'error', evidenceId: bad.id, reason: 'malformed' });
  });

  it('a status record that claims ok contradicts itself: error/malformed', () => {
    const f = detailStatus('ok', 'reviews', 1, 'denied');
    expect(item(read(f)).reviews).toEqual({ state: 'error', evidenceId: f.id, reason: 'malformed' });
  });

  it('two records for one part cannot be told apart: error/malformed, not either of them', () => {
    expect(item(read(checksRow(1), checksRow(1, { passed: 0, failed: 2 }))).checks).toMatchObject({ state: 'error', reason: 'malformed' });
  });
});

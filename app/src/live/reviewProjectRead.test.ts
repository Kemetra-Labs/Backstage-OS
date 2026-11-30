import { describe, expect, it } from 'vitest';
import { readPortfolioProject } from './reads';

type Fetcher = NonNullable<Parameters<typeof readPortfolioProject>[2]>;

const PID = '00000000-0000-4000-8000-00000000c001';

function stubFetcher(routes: Record<string, { status: number; body?: unknown }>): { fetcher: Fetcher; calls: string[] } {
  const calls: string[] = [];
  const fetcher: Fetcher = async (input) => {
    const url = String(input);
    calls.push(url);
    const hit = routes[url] ?? { status: 404, body: { error: { code: 'not_found' } } };
    return new Response(hit.body === undefined ? '' : JSON.stringify(hit.body), {
      status: hit.status,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetcher, calls };
}

describe('readPortfolioProject (BACK-120 client seam)', () => {
  it('fetches GET /api/portfolio/:id directly for an explicit UUID and wraps object response', async () => {
    const project = { id: PID, key: 'demo', name: 'Demo', state: 'ok', sources: [] };
    const { fetcher, calls } = stubFetcher({ [`/api/portfolio/${PID}`]: { status: 200, body: project } });
    const res = await readPortfolioProject(PID, undefined, fetcher);
    expect(calls).toEqual([`/api/portfolio/${PID}`]);
    expect(res).toEqual({ status: 'ok', body: { projects: [project] } });
  });

  it('rejects a non-UUID projectId without making any HTTP request', async () => {
    const { fetcher, calls } = stubFetcher({});
    expect(await readPortfolioProject('not-a-uuid', undefined, fetcher)).toEqual({ status: 'failed', failure: 'not_found' });
    expect(calls).toEqual([]);
  });

  it('resolves the first visible project via GET /api/portfolio when projectId is null', async () => {
    const project = { id: PID, key: 'demo', name: 'Demo', state: 'ok', sources: [] };
    const { fetcher, calls } = stubFetcher({
      '/api/portfolio': { status: 200, body: { projects: [{ id: PID }] } },
      [`/api/portfolio/${PID}`]: { status: 200, body: project },
    });
    expect(await readPortfolioProject(null, undefined, fetcher)).toEqual({ status: 'ok', body: { projects: [project] } });
    expect(calls).toEqual(['/api/portfolio', `/api/portfolio/${PID}`]);
  });

  it('fails closed to notChosen when GET /api/portfolio returns no visible projects', async () => {
    const { fetcher, calls } = stubFetcher({ '/api/portfolio': { status: 200, body: { projects: [] } } });
    expect(await readPortfolioProject(null, undefined, fetcher)).toEqual({ status: 'failed', failure: 'notChosen' });
    expect(calls).toEqual(['/api/portfolio']);
  });

  it('fails closed to error on malformed list or non-UUID first project id', async () => {
    const badList = stubFetcher({ '/api/portfolio': { status: 200, body: { projects: 'bad' } } });
    expect(await readPortfolioProject(null, undefined, badList.fetcher)).toEqual({ status: 'failed', failure: 'error' });

    const badId = stubFetcher({ '/api/portfolio': { status: 200, body: { projects: [{ id: '123' }] } } });
    expect(await readPortfolioProject(null, undefined, badId.fetcher)).toEqual({ status: 'failed', failure: 'error' });
  });

  it('passes non-object detail responses through unwrapped so parsePortfolio marks them unreadable', async () => {
    const { fetcher } = stubFetcher({ [`/api/portfolio/${PID}`]: { status: 200, body: ['unexpected'] } });
    expect(await readPortfolioProject(PID, undefined, fetcher)).toEqual({ status: 'ok', body: ['unexpected'] });
  });

  it('maps HTTP failures (404, 502, 429, 500) cleanly on both list and detail reads', async () => {
    expect(await readPortfolioProject(null, undefined, stubFetcher({ '/api/portfolio': { status: 404 } }).fetcher)).toEqual({ status: 'failed', failure: 'not_found' });
    expect(await readPortfolioProject(PID, undefined, stubFetcher({ [`/api/portfolio/${PID}`]: { status: 404 } }).fetcher)).toEqual({ status: 'failed', failure: 'not_found' });
    expect(await readPortfolioProject(PID, undefined, stubFetcher({ [`/api/portfolio/${PID}`]: { status: 502 } }).fetcher)).toEqual({ status: 'failed', failure: 'unavailable' });
    expect(await readPortfolioProject(PID, undefined, stubFetcher({ [`/api/portfolio/${PID}`]: { status: 429 } }).fetcher)).toEqual({ status: 'failed', failure: 'rate_limited' });
    expect(await readPortfolioProject(PID, undefined, stubFetcher({ [`/api/portfolio/${PID}`]: { status: 500 } }).fetcher)).toEqual({ status: 'failed', failure: 'error' });
  });

  it('returns null when aborted during list or detail read', async () => {
    const abort = new AbortController();
    abort.abort();
    const abortFetcher: Fetcher = async (_input, init) => {
      if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      return new Response('{}', { status: 200 });
    };
    expect(await readPortfolioProject(null, abort.signal, abortFetcher)).toBeNull();
    expect(await readPortfolioProject(PID, abort.signal, abortFetcher)).toBeNull();
  });
});

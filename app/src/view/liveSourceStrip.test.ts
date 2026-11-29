import { describe, expect, it } from 'vitest';
import type { LiveRead } from '../live/reads';
import { githubStripState, liveSourceStrip, STRIP_PROVIDERS } from './liveSourceStrip';

const NOW = new Date('2026-11-29T12:00:00.000Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();
const list = { state: 'ok', reason: null, count: 2, complete: true };
type Row = { state: string; reason: string | null; lastReadAt: string | null };
const src = (n: number, r: Row) => ({ id: `00000000-0000-4000-8000-00000000d${n}0`, provider: 'github', externalRef: `o/r${n}`, ...r, lists: { pullRequests: list, issues: list }, items: [] });
const body = (rows: Row[]) => ({ projects: rows.length ? [{ id: '00000000-0000-4000-8000-00000000d001', key: 'k', name: 'N', state: 'ok', sources: rows.map((r, i) => src(i + 1, r)) }] : [] });
const ok = (b: unknown): LiveRead<unknown> => ({ status: 'ok', body: b });

const CURRENT: Row = { state: 'ok', reason: null, lastReadAt: minutesAgo(5) };
const STALE: Row = { state: 'ok', reason: null, lastReadAt: minutesAgo(300) };
const NEVER: Row = { state: 'unknown', reason: 'never_read', lastReadAt: null };
const FAILED: Row = { state: 'error', reason: 'network', lastReadAt: null };
const NO_TIME: Row = { state: 'ok', reason: null, lastReadAt: null };

describe('githubStripState (BACK-49)', () => {
  it('says current only for a current read', () => {
    expect(githubStripState(ok(body([CURRENT])), NOW)).toBe('current');
    expect(githubStripState(ok(body([CURRENT, CURRENT])), NOW)).toBe('current');
  });

  it('reads stale, never read, failed and no-time reads for what they are', () => {
    expect(githubStripState(ok(body([STALE])), NOW)).toBe('stale');
    expect(githubStripState(ok(body([NEVER])), NOW)).toBe('notReadYet');
    expect(githubStripState(ok(body([FAILED])), NOW)).toBe('unavailable');
    expect(githubStripState(ok(body([NO_TIME])), NOW)).toBe('unknown');
  });

  it('takes the worst of the repositories, whatever order they come in', () => {
    expect(githubStripState(ok(body([CURRENT, STALE])), NOW)).toBe('stale');
    expect(githubStripState(ok(body([STALE, CURRENT])), NOW)).toBe('stale');
    expect(githubStripState(ok(body([CURRENT, NEVER, STALE])), NOW)).toBe('notReadYet');
    expect(githubStripState(ok(body([CURRENT, NO_TIME])), NOW)).toBe('unknown');
    expect(githubStripState(ok(body([CURRENT, STALE, NEVER, FAILED])), NOW)).toBe('unavailable');
    expect(githubStripState(ok(body([FAILED, CURRENT])), NOW)).toBe('unavailable');
  });

  it('is not connected when the read lists no repository', () => {
    expect(githubStripState(ok(body([])), NOW)).toBe('notConnected');
  });

  it('is unknown, never current, when the answer is not a portfolio or only part of it could be read', () => {
    expect(githubStripState(ok({ projects: 'not a list' }), NOW)).toBe('unknown');
    expect(githubStripState(ok(null), NOW)).toBe('unknown');
    // One project is unreadable and dropped: the rest being current is not "every repository is current".
    const partial = { projects: [...body([CURRENT]).projects, { id: 'x' }] };
    expect(githubStripState(ok(partial), NOW)).toBe('unknown');
  });

  it('is unknown, never current, when the server was asked and did not answer', () => {
    for (const failure of ['not_found', 'unavailable', 'error', 'invalid', 'rate_limited', 'locked', 'notChosen'] as const) {
      expect(githubStripState({ status: 'failed', failure }, NOW), failure).toBe('unknown');
    }
  });

  it('ages with the clock: the same current read is stale once the TTL has passed', () => {
    const read = ok(body([CURRENT]));
    expect(githubStripState(read, NOW)).toBe('current');
    expect(githubStripState(read, new Date(NOW.getTime() + 2 * 60 * 60_000))).toBe('stale');
  });

  it('is reading while there is no answer yet', () => {
    expect(githubStripState({ status: 'loading' }, NOW)).toBe('reading');
    expect(githubStripState(null, NOW)).toBe('reading');
  });
});

describe('liveSourceStrip (BACK-49)', () => {
  it('lists every provider once, in the fixture strip order', () => {
    expect(liveSourceStrip(ok(body([CURRENT])), NOW).map((c) => c.provider)).toEqual(['github', 'jira', 'sentry', 'datadog', 'port']);
    expect(STRIP_PROVIDERS).toEqual(['github', 'jira', 'sentry', 'datadog', 'port']);
  });

  it('never gives a provider without a connection a read state, whatever GitHub says', () => {
    const reads: (LiveRead<unknown> | null)[] = [ok(body([CURRENT])), ok(body([STALE])), ok(body([FAILED])), ok(body([])), { status: 'loading' }, { status: 'failed', failure: 'error' }, null];
    for (const r of reads) {
      for (const chip of liveSourceStrip(r, NOW).filter((c) => c.provider !== 'github')) expect(chip.state, chip.provider).toBe('notConnected');
    }
  });

  it('shows current for nobody unless a current GitHub read was answered', () => {
    const states = (r: LiveRead<unknown> | null) => liveSourceStrip(r, NOW).map((c) => c.state);
    expect(states(ok(body([CURRENT])))).toEqual(['current', 'notConnected', 'notConnected', 'notConnected', 'notConnected']);
    for (const r of [ok(body([STALE])), ok(body([FAILED])), ok(body([])), { status: 'loading' } as const, { status: 'failed', failure: 'locked' } as const, null]) {
      expect(states(r)).not.toContain('current');
    }
  });
});

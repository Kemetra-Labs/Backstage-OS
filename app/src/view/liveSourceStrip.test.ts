import { describe, expect, it } from 'vitest';
import type { LiveRead } from '../live/reads';
import { githubStripState, liveSourceStrip, rowTrust, STRIP_PROVIDERS } from './liveSourceStrip';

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
const REFUSED: Row = { state: 'denied', reason: 'denied', lastReadAt: null };
const GARBLED: Row = { state: 'error', reason: 'malformed', lastReadAt: null };
const NO_TIME: Row = { state: 'ok', reason: null, lastReadAt: null };

describe('githubStripState (BACK-49)', () => {
  it('says verified only for a current read', () => {
    expect(githubStripState(ok(body([CURRENT])), NOW)).toBe('verified');
    expect(githubStripState(ok(body([CURRENT, CURRENT])), NOW)).toBe('verified');
  });

  it('reads stale, never read, unreachable, refused and no-time reads for what they are (LI-A04)', () => {
    expect(githubStripState(ok(body([STALE])), NOW)).toBe('stale');
    expect(githubStripState(ok(body([NEVER])), NOW)).toBe('unknown');
    expect(githubStripState(ok(body([FAILED])), NOW)).toBe('unavailable');
    expect(githubStripState(ok(body([REFUSED])), NOW)).toBe('failed');
    expect(githubStripState(ok(body([GARBLED])), NOW)).toBe('failed');
    expect(githubStripState(ok(body([NO_TIME])), NOW)).toBe('unknown');
  });

  it('tells a source that cannot be reached from a read that was refused or unreadable (LI-A04)', () => {
    for (const failure of ['network', 'timeout', 'unavailable', 'rate_limited'] as const) expect(rowTrust({ status: 'unavailable', failure }), failure).toBe('unavailable');
    for (const failure of ['denied', 'not_visible', 'malformed'] as const) expect(rowTrust({ status: 'unavailable', failure }), failure).toBe('failed');
    // A reason the app has no words for says nothing about whether the source was reached: unknown, not failed.
    expect(rowTrust({ status: 'unavailable', failure: 'other' })).toBe('unknown');
    expect(rowTrust({ status: 'unavailable', failure: null })).toBe('unknown');
    expect(rowTrust({ status: 'notReadYet', failure: null })).toBe('unknown');
  });

  it('takes the worst of the repositories, whatever order they come in', () => {
    expect(githubStripState(ok(body([CURRENT, STALE])), NOW)).toBe('stale');
    expect(githubStripState(ok(body([STALE, CURRENT])), NOW)).toBe('stale');
    expect(githubStripState(ok(body([CURRENT, NEVER, STALE])), NOW)).toBe('unknown');
    expect(githubStripState(ok(body([CURRENT, NO_TIME])), NOW)).toBe('unknown');
    expect(githubStripState(ok(body([CURRENT, STALE, NEVER, FAILED])), NOW)).toBe('unavailable');
    expect(githubStripState(ok(body([FAILED, CURRENT])), NOW)).toBe('unavailable');
    expect(githubStripState(ok(body([FAILED, REFUSED, CURRENT])), NOW)).toBe('failed');
  });

  it('is not applicable when the read lists no repository', () => {
    expect(githubStripState(ok(body([])), NOW)).toBe('notApplicable');
  });

  it('is unknown, never verified, when the answer is not a portfolio', () => {
    expect(githubStripState(ok({ projects: 'not a list' }), NOW)).toBe('unknown');
    expect(githubStripState(ok(null), NOW)).toBe('unknown');
  });

  it('is partial, never verified, when part of the answer was left out (LI-A04)', () => {
    // One project is unreadable and dropped: the rest being current is not "every repository is current".
    const dropped = { projects: [...body([CURRENT]).projects, { id: 'x' }] };
    expect(githubStripState(ok(dropped), NOW)).toBe('partial');
    expect(githubStripState(ok({ ...body([CURRENT]), capped: true, limit: 1 }), NOW)).toBe('partial');
    // A worse state still wins over partial.
    expect(githubStripState(ok({ ...body([STALE]), capped: true, limit: 1 }), NOW)).toBe('stale');
  });

  it('is unknown, never verified and never an outage, when the server was asked and did not answer', () => {
    for (const failure of ['not_found', 'unavailable', 'error', 'invalid', 'rate_limited', 'locked', 'notChosen'] as const) {
      expect(githubStripState({ status: 'failed', failure }, NOW), failure).toBe('unknown');
    }
  });

  it('ages with the clock: the same current read is stale once the TTL has passed', () => {
    const read = ok(body([CURRENT]));
    expect(githubStripState(read, NOW)).toBe('verified');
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

  it('never gives a provider without a connection a read state (it is not applicable, never an outage), whatever GitHub says', () => {
    const reads: (LiveRead<unknown> | null)[] = [ok(body([CURRENT])), ok(body([STALE])), ok(body([FAILED])), ok(body([])), { status: 'loading' }, { status: 'failed', failure: 'error' }, null];
    for (const r of reads) {
      for (const chip of liveSourceStrip(r, NOW).filter((c) => c.provider !== 'github')) expect(chip.state, chip.provider).toBe('notApplicable');
    }
  });

  it('shows verified for nobody unless a current GitHub read was answered', () => {
    const states = (r: LiveRead<unknown> | null) => liveSourceStrip(r, NOW).map((c) => c.state);
    expect(states(ok(body([CURRENT])))).toEqual(['verified', 'notApplicable', 'notApplicable', 'notApplicable', 'notApplicable']);
    for (const r of [ok(body([STALE])), ok(body([FAILED])), ok(body([])), { status: 'loading' } as const, { status: 'failed', failure: 'locked' } as const, null]) {
      expect(states(r)).not.toContain('verified');
    }
  });
});

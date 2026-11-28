// BACK-183 (DIFF-03): the "What Kawalys can read" view model. The app half of the governance parity check
// (server/test/governance/governance-parity.spec.ts): both committed server bodies parse with nothing dropped. Also: only the
// owner persona is shown anything, and no other persona learns a count; revoked grants read plainly; unknown is never healthy.
import { describe, expect, it } from 'vitest';
import LOG from '../fixture/access-log-response.json';
import SCOPE from '../fixture/read-scope-response.json';
import { accessViewFor, parseAccessLog, parseReadScope, type ReadScopeView } from './accessView';
import { FIXTURE_NOW } from './githubReadView';

const scopeOk = (body: unknown = SCOPE): Extract<ReadScopeView, { kind: 'ok' }> => {
  const v = parseReadScope(body, FIXTURE_NOW);
  if (v.kind !== 'ok') throw new Error('expected ok');
  return v;
};

describe('parity with the server bodies (BACK-183)', () => {
  it('every log entry of the committed body parses, nothing dropped', () => {
    const v = parseAccessLog(LOG);
    expect(v.kind).toBe('ok');
    if (v.kind !== 'ok') return;
    expect(v.entries).toHaveLength(LOG.entries.length);
    expect(v.entries.map((e) => e.via)).toEqual(['decisions', 'get']);
    expect(parseAccessLog({ ...LOG, entries: [{ ...LOG.entries[0]!, via: 'search' }] }).kind).toBe('ok');
    expect(v.capped).toBe(false);
  });

  it('every source and capability of the committed scope parses, nothing dropped', () => {
    const v = scopeOk();
    expect(v.sources).toHaveLength(SCOPE.sources.length);
    expect(v.capabilities).toEqual(SCOPE.capabilities);
  });
});

describe('the read scope says what it knows and nothing more', () => {
  it('a revoked grant is said plainly and carries no read data and no verdict', () => {
    const revoked = scopeOk().sources.find((s) => s.grant === 'revoked')!;
    expect(revoked).toMatchObject({ externalRef: 'example-org/demo-legacy', grant: 'revoked', triad: null, state: null });
    expect(revoked.revokedAt).not.toBeNull();
  });

  it('a source never read is unknown: freshness unknown, no source named as read, never healthy', () => {
    const never = scopeOk().sources.find((s) => s.provider === 'jira')!;
    expect(never.state).toBe('unknown');
    expect(never.triad).toMatchObject({ freshness: 'unknown', health: 'unknown', sources: [], basis: 'unknown' });
  });

  it('a source whose latest read failed shows the failure, not a current read', () => {
    const failed = scopeOk().sources.find((s) => s.externalRef === 'example-org/demo-storefront')!;
    expect(failed.state).toBe('error');
    expect(failed.triad).toMatchObject({ connectivity: 'unavailable', freshness: 'unknown', health: 'unknown' });
  });

  it('an ok read is current inside the TTL and stale after it, and health is never claimed', () => {
    const body = structuredClone(SCOPE);
    body.sources[1]!.state = 'ok';
    expect(scopeOk(body).sources[1]!.triad).toMatchObject({ connectivity: 'reachable', freshness: 'current', health: 'unknown', sources: ['github'] });
    body.sources[1]!.lastReadAt = '2026-11-25T10:00:00.000Z';
    expect(scopeOk(body).sources[1]!.triad).toMatchObject({ freshness: 'stale', ageMinutes: 120 });
    // A read time in the future gives no age: unknown, never current.
    body.sources[1]!.lastReadAt = '2026-11-26T10:00:00.000Z';
    expect(scopeOk(body).sources[1]!.triad).toMatchObject({ freshness: 'unknown', ageMinutes: null });
  });

  it('a revoked row may withhold its project, all of it at once; an active row never does', () => {
    const hiddenRow = { ...SCOPE.sources[0]!, projectId: null, projectKey: null, projectName: null, classification: null };
    const row = scopeOk({ ...SCOPE, sources: [hiddenRow] }).sources[0]!;
    expect(row).toMatchObject({ projectKey: null, projectName: null, classification: null, grant: 'revoked', triad: null });
    expect(parseReadScope({ ...SCOPE, sources: [{ ...hiddenRow, projectName: 'Leaked name' }] }, FIXTURE_NOW).kind).toBe('invalid');
    expect(parseReadScope({ ...SCOPE, sources: [{ ...SCOPE.sources[1]!, projectId: null, projectKey: null, projectName: null, classification: null }] }, FIXTURE_NOW).kind).toBe('invalid');
  });

  it('a read whose result is unknown keeps its read time and is not shown as never read', () => {
    const body = structuredClone(SCOPE);
    body.sources[1]!.state = 'unknown';
    const row = scopeOk(body).sources[1]!;
    expect(row.lastReadAt).toBe(SCOPE.sources[1]!.lastReadAt);
    expect(row.triad).toMatchObject({ connectivity: 'unavailable', freshness: 'unknown', health: 'unknown', sources: ['github'] });
    expect(scopeOk().sources.find((s) => s.provider === 'jira')!.lastReadAt).toBeNull();
  });

  it('nothing in the view is ever healthy', () => {
    expect(scopeOk().sources.every((s) => s.triad === null || s.triad.health === 'unknown')).toBe(true);
  });
});

describe('malformed bodies are refused whole, never guessed', () => {
  it.each([
    ['not an object', null],
    ['no sources', { capabilities: [], capped: false }],
    ['an unknown grant', { ...SCOPE, sources: [{ ...SCOPE.sources[0]!, grant: 'maybe' }] }],
    ['an unknown state', { ...SCOPE, sources: [{ ...SCOPE.sources[1]!, state: 'healthy' }] }],
    ['a revoked grant with read data', { ...SCOPE, sources: [{ ...SCOPE.sources[0]!, lastReadAt: '2026-11-25T12:00:00.000Z' }] }],
    ['an active grant with no state', { ...SCOPE, sources: [{ ...SCOPE.sources[1]!, state: null }] }],
  ])('read scope: %s', (_label, body) => {
    expect(parseReadScope(body, FIXTURE_NOW).kind).toBe('invalid');
  });

  it.each([
    ['not an object', 'x'],
    ['an unknown via', { ...LOG, entries: [{ ...LOG.entries[0]!, via: 'export' }] }],
    ['a missing time', { ...LOG, entries: [{ ...LOG.entries[0]!, occurredAt: 'yesterday' }] }],
    ['no capped flag', { entries: LOG.entries }],
  ])('access log: %s', (_label, body) => {
    expect(parseAccessLog(body).kind).toBe('invalid');
  });

  it('an entry carrying content (a payload) is refused, not shown', () => {
    expect(parseAccessLog({ ...LOG, entries: [{ ...LOG.entries[0]!, payload: { title: 'x' } }] }).kind).toBe('invalid');
  });
});

describe('only the owner is shown the page; other personas learn nothing, not even a count', () => {
  it('the owner gets both views', () => {
    const v = accessViewFor('owner', LOG, SCOPE, FIXTURE_NOW);
    expect(v.kind).toBe('owner');
  });

  it.each(['technical', 'nontechnical'] as const)('%s gets the same restricted answer with no number in it', (persona) => {
    const v = accessViewFor(persona, LOG, SCOPE, FIXTURE_NOW);
    expect(v).toEqual({ kind: 'restricted' });
    expect(accessViewFor(persona, { entries: [], limit: 100, capped: false }, { capabilities: [], sources: [], capped: false }, FIXTURE_NOW)).toEqual(v);
  });
});

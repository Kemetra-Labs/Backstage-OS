// BACK-204 H0: the registry's authority rules. A merge, CI, a planned ledger or a dry run is never "deployed"; unread host facts are
// "not read"; a stale or differing host read never counts as a match; a malformed body is refused whole.
import { describe, expect, it } from 'vitest';
import fixture from '../fixture/deployments-registry.json';
import { FIXTURE_NOW } from './githubReadView';
import { readDeployments, type DeploymentRow } from './deploymentsView';

const D = (c: string) => `sha256:${c.repeat(64)}`;
const SHA = (c: string) => c.repeat(40);
const planned = (over: object = {}) => ({
  mode: 'deploy', generatedAt: '2026-11-25T09:00:00Z', requiredCheck: 'pass', imagesRun: 'pass', environmentGate: 'reviewed',
  images: { bff: D('a'), web: D('b') }, releaseMigrations: [], ...over,
});
const live = (over: object = {}) => ({ generatedAt: '2026-11-25T09:30:00Z', outcome: 'deployed', images: { bff: D('a'), web: D('b') }, restorePoint: null, migratedCount: 0, ...over });
const body = (releases: object[]) => ({ schemaVersion: 1, environment: 'kawalys-pilot', releases });
const rel = (over: object = {}) => ({ releaseSha: SHA('1'), pr: '1', planned: null, plan: null, live: null, host: null, ...over });
const rowsOf = (releases: object[]): readonly DeploymentRow[] => {
  const v = readDeployments(body(releases), FIXTURE_NOW);
  if (v.kind !== 'ok') throw new Error('invalid');
  return v.rows;
};

describe('readDeployments: what counts as deployed', () => {
  it('a merge with no ledger at all is "none", never deployed', () => {
    expect(rowsOf([rel()])[0]!.state).toBe('none');
  });

  it('a planned ledger and a passing preflight, with no live ledger, is "none"', () => {
    expect(rowsOf([rel({ planned: planned() })])[0]!.state).toBe('none');
  });

  it('a dry run is "none" even though every check passed', () => {
    const r = rowsOf([rel({ planned: planned({ mode: 'dry-run' }) })])[0]!;
    expect(r.state).toBe('none');
    expect(r.plan?.mode).toBe('dry-run');
  });

  it('only a live ledger with outcome deployed is deployed; every other outcome is kept as it was recorded', () => {
    for (const outcome of ['deployed', 'failed', 'in_doubt', 'rolled_back', 'owner_decision', 'refused']) {
      expect(rowsOf([rel({ planned: planned(), live: live({ outcome }) })])[0]!.state).toBe(outcome);
    }
  });

  it('an outcome the ledger never writes (such as "healthy" or "success") refuses the whole body', () => {
    for (const outcome of ['healthy', 'success', 'ready', '']) {
      expect(readDeployments(body([rel({ live: live({ outcome }) })]), FIXTURE_NOW).kind).toBe('invalid');
    }
  });
});

describe('readDeployments: the host check', () => {
  const host = (readAt: string, bff = D('a'), web = D('b')) => ({ readAt, images: { bff, web } });
  const at = (h: object | null) => rowsOf([rel({ planned: planned(), live: live(), host: h })])[0]!;

  it('is "not read" without a host read, whatever the ledger says', () => {
    expect(at(null).host).toBe('not_read');
    expect(at(null).hostReadAt).toBeNull();
  });

  it('matches only when a current host read reports both ledger digests', () => {
    expect(at(host('2026-11-25T11:50:00Z')).host).toBe('matches');
  });

  it('differs when either digest differs', () => {
    expect(at(host('2026-11-25T11:50:00Z', D('c'))).host).toBe('differs');
    expect(at(host('2026-11-25T11:50:00Z', D('a'), D('c'))).host).toBe('differs');
  });

  it('a read older than the TTL is stale, never a match, even with equal digests', () => {
    expect(at(host('2026-11-25T11:00:00Z')).host).toBe('stale');
  });

  it('a read time in the future is stale, not current', () => {
    expect(at(host('2026-11-25T13:00:00Z')).host).toBe('stale');
  });

  it('without a live ledger the host is not read, even if a read matches the planned digests', () => {
    const r = rowsOf([rel({ planned: planned(), host: host('2026-11-25T11:50:00Z') })])[0]!;
    expect(r.state).toBe('none');
    expect(r.host).toBe('not_read');
    expect(r.hostReadAt).toBeNull();
  });
});

describe('readDeployments: migrations, ordering and the last deploy', () => {
  it('migration class is unknown (null) without a plan ledger, none for an empty plan, and risky beats additive', () => {
    const cls = (plan: object | null) => rowsOf([rel({ plan })])[0]!.migrationClass;
    expect(cls(null)).toBeNull();
    expect(cls({ pendingMigrations: [] })).toBe('none');
    expect(cls({ pendingMigrations: [{ name: 'a.sql', class: 'additive' }] })).toBe('additive');
    expect(cls({ pendingMigrations: [{ name: 'a.sql', class: 'additive' }, { name: 'b.sql', class: 'risky' }] })).toBe('risky');
  });

  it('refuses a destructive or unknown migration class (the workflow never admits one)', () => {
    expect(readDeployments(body([rel({ plan: { pendingMigrations: [{ name: 'a.sql', class: 'destructive' }] } })]), FIXTURE_NOW).kind).toBe('invalid');
  });

  it('lists the newest release first and picks the newest deployed one as the last recorded deploy', () => {
    const v = readDeployments(body([
      rel({ releaseSha: SHA('1'), live: live({ generatedAt: '2026-11-25T08:00:00Z' }) }),
      rel({ releaseSha: SHA('2'), live: live({ generatedAt: '2026-11-25T10:00:00Z', outcome: 'failed' }) }),
      rel({ releaseSha: SHA('3'), live: live({ generatedAt: '2026-11-25T09:00:00Z' }) }),
    ]), FIXTURE_NOW);
    if (v.kind !== 'ok') throw new Error('invalid');
    expect(v.rows.map((r) => r.releaseSha[0])).toEqual(['2', '3', '1']);
    expect(v.lastDeployed?.releaseSha[0]).toBe('3');
  });

  it('has no last deploy when nothing was deployed', () => {
    const v = readDeployments(body([rel({ planned: planned() })]), FIXTURE_NOW);
    expect(v.kind === 'ok' && v.lastDeployed).toBeNull();
  });
});

describe('readDeployments: refuses a body that does not match the contract, whole', () => {
  it.each([
    ['not an object', 'x'],
    ['wrong schema version', { ...body([]), schemaVersion: 2 }],
    ['missing environment', { schemaVersion: 1, releases: [] }],
    ['releases not a list', { schemaVersion: 1, environment: 'e', releases: {} }],
    ['short commit sha', body([rel({ releaseSha: 'abc123' })])],
    ['digest not sha256', body([rel({ live: live({ images: { bff: 'latest', web: D('b') } }) })])],
    ['bad time', body([rel({ live: live({ generatedAt: 'yesterday' }) })])],
    ['negative migrated count', body([rel({ live: live({ migratedCount: -1 }) })])],
    ['duplicate release', body([rel(), rel()])],
    ['unknown gate', body([rel({ planned: planned({ environmentGate: 'approved' }) })])],
  ])('%s', (_n, b) => {
    expect(readDeployments(b, FIXTURE_NOW).kind).toBe('invalid');
  });

  it('one bad release among good ones refuses everything (no partial table)', () => {
    expect(readDeployments(body([rel(), rel({ releaseSha: 'nope' })]), FIXTURE_NOW).kind).toBe('invalid');
  });
});

describe('the committed fixture', () => {
  const v = readDeployments(fixture, FIXTURE_NOW);
  const rows = v.kind === 'ok' ? v.rows : [];

  it('is valid and covers each state a reader must tell apart', () => {
    expect(v.kind).toBe('ok');
    const states = new Set(rows.map((r) => r.state));
    expect(states).toContain('deployed');
    expect(states).toContain('rolled_back');
    expect(states).toContain('none');
    const hosts = new Set(rows.map((r) => r.host));
    for (const h of ['not_read', 'matches', 'differs']) expect(hosts).toContain(h);
  });

  it('shows a dry run and a merge-only release as no deployment, not as deployed', () => {
    const none = rows.filter((r) => r.state === 'none');
    expect(none.length).toBeGreaterThanOrEqual(2);
    expect(none.some((r) => r.plan?.mode === 'dry-run')).toBe(true);
    expect(none.some((r) => r.plan === null)).toBe(true);
  });

  it('carries only digests, commit ids and times: no URLs, hosts, connection strings or credentials', () => {
    const text = JSON.stringify(fixture);
    expect(text).not.toMatch(/https?:|postgres(ql)?:|password|secret|token|@[a-z0-9.-]+\.[a-z]{2,}/i);
  });
});

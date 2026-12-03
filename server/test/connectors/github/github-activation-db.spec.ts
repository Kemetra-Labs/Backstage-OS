// Activation wiring (BACK-52 slice A): the scheduler inside createApp and the operator connect command, on a real
// PostgreSQL 18.7 in a disposable container. Fakes only: a fake fetch stands in for GitHub, a throwaway key signs the JWT.
import type { INestApplication } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { WorkspaceResolver } from '../../../src/auth/workspace-resolver';
import { DatabaseOwnerDirectory } from '../../../src/auth/identity/database-owner-directory';
import { ConfigError } from '../../../src/config/database-config';
import { type GithubRefreshScheduler } from '../../../src/connectors/github/github.scheduler';
import { createApp } from '../../../src/create-app';
import { runWithWorkspaceContext } from '../../../src/db/workspace-context';
import type { FetchFn } from '../../../src/connectors/github/github.fetch-transport';
import { EvidenceRepository } from '../../../src/evidence/evidence.repository';
import { approvedSourceEntries, configuredApprovalPolicy } from '../../../src/evidence/source-approval';
import { ConnectRefusedError, connectApprovedGithubSources, githubEntriesToConnect } from '../../../src/ops/source-connect';
import { DisconnectRefusedError, disconnectOwnedSource, sourceIdArgument } from '../../../src/ops/source-disconnect';
import { NO_FRESH_SIGN_IN, NOT_RECONNECTABLE, ReconnectRefusedError, reconnectOwnedSource, reconnectSourceIdArgument } from '../../../src/ops/source-reconnect';
import { PostgresSessionStore } from '../../../src/auth/session/postgres-session-store';
import type { TokenHash } from '../../../src/auth/session/session.types';
import { RefreshRefusedError, formatRefreshLine, githubAppForRefresh, refreshGithubSourcesOnce } from '../../../src/ops/source-refresh';
import { refreshSource } from '../../../src/connectors/github/github.runner';
import { githubTransportFactory, ownerRefreshActor } from '../../../src/connectors/github/github.wiring';
import { issuesBody, pullsBody, repoBody } from './github.fixture';
import { OWNER } from '../../auth/_helpers';
import { startKawalysDb, stopKawalysDb, type KawalysDb } from '../../db/kawalys-db';
import { approveAll } from '../../evidence/approve-all-policy';
import { fakeFetch, json } from './fake-fetch';
import { happyScript, HEAD_SHA, OWNER_REPO, REPO_ID } from './github.fixture';
import { makeTestKey } from './test-key';

const APPROVED = `backstage-os=github:${OWNER_REPO}#${REPO_ID}`;
let db: KawalysDb;
let appPool: pg.Pool;
let authPool: pg.Pool;
let workspaces: WorkspaceResolver;
let pem = '';
let target: { workspaceId: string; actor: string };
const saved: Record<string, string | undefined> = {};
const GITHUB_ENV = ['KAWALYS_GITHUB_APP_ID', 'KAWALYS_GITHUB_INSTALLATION_ID', 'KAWALYS_GITHUB_APP_PRIVATE_KEY', 'KAWALYS_GITHUB_REFRESH_MINUTES', 'KAWALYS_APPROVED_SOURCES'];

const setEnv = (values: Record<string, string>) => {
  for (const k of GITHUB_ENV) delete process.env[k];
  Object.assign(process.env, values);
};
const githubEnv = (over: Record<string, string> = {}) => ({
  KAWALYS_APPROVED_SOURCES: APPROVED,
  KAWALYS_GITHUB_APP_ID: '123',
  KAWALYS_GITHUB_INSTALLATION_ID: '456',
  KAWALYS_GITHUB_APP_PRIVATE_KEY: pem,
  KAWALYS_GITHUB_REFRESH_MINUTES: '15',
  ...over,
});

/** A fake GitHub: the token mint and the three read endpoints. */
function fakeGithub() {
  const body = happyScript();
  return fakeFetch((c) => {
    if (c.url.includes('/access_tokens')) return json(201, { token: 'ghs_TESTTOKEN123', expires_at: new Date(Date.now() + 3_600_000).toISOString() });
    return json(200, (body[new URL(c.url).pathname] as { body: unknown }).body);
  });
}

beforeAll(async () => {
  for (const k of GITHUB_ENV) saved[k] = process.env[k];
  pem = (await makeTestKey()).pem;
  db = await startKawalysDb();
  appPool = new pg.Pool({ connectionString: db.appUrl, max: 4 });
  authPool = new pg.Pool({ connectionString: db.authUrl, max: 4 });
  workspaces = new WorkspaceResolver(appPool, authPool);
  // Bind the owner the way sign-in does, then connect the approved source for them.
  const user = await new DatabaseOwnerDirectory(OWNER, authPool, workspaces).resolve(OWNER);
  const principal = (await workspaces.forUser(user!.userId))!;
  target = { workspaceId: principal.workspaceId, actor: principal.userId };
  const repo = new EvidenceRepository(appPool, approveAll());
  const projectId = await repo.createProject(target.workspaceId, target.actor, { key: 'backstage-os', name: 'Backstage OS' });
  await repo.connectSource(target.workspaceId, target.actor, { projectId, provider: 'github', externalRef: OWNER_REPO });
}, 180_000);

afterAll(async () => {
  for (const k of GITHUB_ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  await Promise.all([appPool?.end(), authPool?.end()]);
  await stopKawalysDb(db);
}, 60_000);

describe('the scheduler inside createApp', () => {
  const open: INestApplication[] = [];
  const errors: string[] = [];
  let restoreError: () => void = () => undefined;
  beforeEach(() => {
    errors.length = 0;
    const original = console.error;
    console.error = (...args: unknown[]) => void errors.push(args.map(String).join(' '));
    restoreError = () => {
      console.error = original;
    };
  });
  afterEach(async () => {
    restoreError();
    while (open.length > 0) await open.pop()!.close().catch(() => undefined);
  });

  // A one-hour interval: the real timer never fires inside a test; runs are driven explicitly with runOnce().
  let created: GithubRefreshScheduler | undefined;
  const boot = async (fetch: FetchFn, withDatabase = true) => {
    created = undefined;
    const github = { fetch, intervalMs: 3_600_000, onScheduler: (s: GithubRefreshScheduler) => (created = s) };
    const app = await createApp([], {}, { ...(withDatabase ? { database: { appPool, authPool } } : {}), github });
    open.push(app);
    return app;
  };
  const OFF_LINE = 'kawalys-bff: KAWALYS_GITHUB_REFRESH_MINUTES is set but the GitHub scheduler is off (database or GitHub App configuration is missing)';

  it('is not created without GitHub App configuration, even with a refresh interval: one fixed line says it is off', async () => {
    setEnv({ KAWALYS_APPROVED_SOURCES: APPROVED, KAWALYS_GITHUB_REFRESH_MINUTES: '15' });
    const f = fakeGithub();
    await boot(f.fetch);
    expect(created).toBeUndefined();
    expect(errors).toEqual([OFF_LINE]);
    expect(f.calls).toHaveLength(0);
  });

  it('is not created without a database (config complete): the same fixed line, no values', async () => {
    setEnv(githubEnv());
    const f = fakeGithub();
    await boot(f.fetch, false);
    expect(created).toBeUndefined();
    expect(errors).toEqual([OFF_LINE]);
    expect(errors.join('\n')).not.toContain('BEGIN');
    expect(f.calls).toHaveLength(0);
  });

  it('all five settings EMPTY, exactly what the pilot compose passes when the host sets none: starts, no scheduler, no line, no call', async () => {
    setEnv(Object.fromEntries(GITHUB_ENV.map((k) => [k, ''])));
    const f = fakeGithub();
    await boot(f.fetch);
    expect(created).toBeUndefined();
    expect(errors).toEqual([]);
    expect(f.calls).toHaveLength(0);
  });

  it('is not created without an interval (App configured, no KAWALYS_GITHUB_REFRESH_MINUTES) and says nothing', async () => {
    setEnv(githubEnv({ KAWALYS_GITHUB_REFRESH_MINUTES: '' }));
    await boot(fakeGithub().fetch);
    expect(created).toBeUndefined();
    expect(errors).toEqual([]);
  });

  it('is started with the database, the App settings and an interval: a run refreshes the approved source, and close stops it', async () => {
    setEnv(githubEnv());
    const f = fakeGithub();
    const app = await boot(f.fetch);
    const scheduler = created!;
    expect(scheduler.started).toBe(true);
    expect(errors).toEqual([]);
    expect(await scheduler.runOnce()).toBe('ran');
    expect(f.calls.filter((c) => c.init.method === 'GET')).toHaveLength(5); // repository, pulls, check runs, reviews, issues
    const mint = f.calls.find((c) => c.init.method === 'POST')!;
    expect(mint.url).toBe('https://api.github.com/app/installations/456/access_tokens');
    expect(mint.init.body).toBe(`{"repository_ids":[${REPO_ID}],"permissions":{"metadata":"read","pull_requests":"read","issues":"read","checks":"read"}}`);
    const repo = new EvidenceRepository(appPool, approveAll());
    const stored = await repo.list(target.workspaceId, target.actor, {});
    expect(stored.map((e) => e.sourceRef)).toEqual(expect.arrayContaining([`github:${OWNER_REPO}`, `github:${OWNER_REPO}#pull/12`]));
    await app.close();
    expect(scheduler.started).toBe(false);
  });

  it('asks GitHub for nothing once the owner has revoked the source grant', async () => {
    setEnv(githubEnv());
    const repo = new EvidenceRepository(appPool, approveAll());
    const sourceId = (await repo.githubSourcesForRefresh(target.workspaceId))[0]!.sourceId;
    await repo.disconnectSource(target.workspaceId, target.actor, sourceId);
    const f = fakeGithub();
    await boot(f.fetch);
    expect(await created!.runOnce()).toBe('ran');
    expect(f.calls).toHaveLength(0);
  });

  it('a malformed interval or a partial App configuration stops startup with a ConfigError naming the variable', async () => {
    for (const [over, name] of [
      [{ KAWALYS_GITHUB_REFRESH_MINUTES: '5' }, 'KAWALYS_GITHUB_REFRESH_MINUTES'],
      [{ KAWALYS_GITHUB_REFRESH_MINUTES: 'soon' }, 'KAWALYS_GITHUB_REFRESH_MINUTES'],
      [{ KAWALYS_GITHUB_INSTALLATION_ID: '' }, 'KAWALYS_GITHUB_INSTALLATION_ID'],
    ] as const) {
      setEnv(githubEnv(over));
      const err = await createApp([], {}, { database: { appPool, authPool } }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as Error).message).toContain(name);
    }
  });
});

describe('source:connect', () => {
  const entries = (value: string) => approvedSourceEntries({ KAWALYS_APPROVED_SOURCES: value });

  it('merges duplicate identities like the policy: an unpinned duplicate plus a pinned one is fine, conflicting pins are a ConfigError', () => {
    expect(githubEntriesToConnect(entries(`p=github:${OWNER_REPO},p=github:${OWNER_REPO}#5`))).toEqual([
      { projectKey: 'p', identity: { provider: 'github', externalRef: OWNER_REPO, repositoryId: 5 } },
    ]);
    expect(githubEntriesToConnect(entries(`p=github:${OWNER_REPO}#5,p=github:${OWNER_REPO}`))).toHaveLength(1);
    expect(() => entries(`p=github:${OWNER_REPO}#5,p=github:${OWNER_REPO}#6`)).toThrow(ConfigError);
    // The same name under two project keys stays two entries.
    expect(entries(`p=github:${OWNER_REPO}#5,q=github:${OWNER_REPO}#5`)).toHaveLength(2);
  });

  it('refuses when there is no github entry, or an entry without a repository id', () => {
    expect(() => githubEntriesToConnect(entries(''))).toThrow(ConnectRefusedError);
    expect(() => githubEntriesToConnect(entries('p=jira:BACK'))).toThrow(ConnectRefusedError);
    expect(() => githubEntriesToConnect(entries(`p=github:${OWNER_REPO}`))).toThrow(/pin its repository id/);
    expect(() => githubEntriesToConnect(entries(`p=github:${OWNER_REPO}#${REPO_ID},q=github:a/b`))).toThrow(ConnectRefusedError);
  });

  it('without an id it connects nothing and creates nothing (refused before any write)', async () => {
    const repo = new EvidenceRepository(appPool, configuredApprovalPolicy({ KAWALYS_APPROVED_SOURCES: `fresh-key=github:acme/widgets` }));
    await expect(connectApprovedGithubSources({ repo, entries: entries('fresh-key=github:acme/widgets'), target })).rejects.toBeInstanceOf(
      ConnectRefusedError,
    );
    expect(await repo.projectIdByKey(target.workspaceId, 'fresh-key')).toBeNull();
  });

  it('connects the approved source through the BACK-131 policy, creating the project when missing, and is idempotent', async () => {
    const env = { KAWALYS_APPROVED_SOURCES: 'fresh-project=github:acme/widgets#777' };
    const repo = new EvidenceRepository(appPool, configuredApprovalPolicy(env));
    const deps = { repo, entries: approvedSourceEntries(env), target };
    const [first] = await connectApprovedGithubSources(deps);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(await repo.projectIdByKey(target.workspaceId, 'fresh-project')).not.toBeNull();
    expect(await connectApprovedGithubSources(deps)).toEqual([first]);
    expect(await repo.hasActiveGrant(target.workspaceId, target.actor, first!)).toBe(true);
    const source = await repo.sourceForRefresh(target.workspaceId, first!);
    expect(source).toMatchObject({ projectKey: 'fresh-project', identity: { provider: 'github', externalRef: 'acme/widgets' } });
  });

  it('refuses an identity the policy does not approve for that project (BACK-131 still decides)', async () => {
    // The entries name acme/other, but the repository's policy only approves acme/widgets for this key.
    const repo = new EvidenceRepository(appPool, configuredApprovalPolicy({ KAWALYS_APPROVED_SOURCES: 'fresh-project=github:acme/widgets#777' }));
    await expect(connectApprovedGithubSources({ repo, entries: approvedSourceEntries({ KAWALYS_APPROVED_SOURCES: 'fresh-project=github:acme/other#5' }), target })).rejects.toThrow();
  });

  it('finds the bound owner and their workspace, the same way the scheduler does', async () => {
    expect(await ownerRefreshActor(authPool, workspaces)).toEqual(target);
  });
});

/** Connects a fresh approved source (own project key and repository, so no test shares state) and returns its pieces. */
async function freshSource(key: string, ownerRepo: string, id: number) {
  const env = { KAWALYS_APPROVED_SOURCES: `${key}=github:${ownerRepo}#${id}` };
  const policy = configuredApprovalPolicy(env);
  const repo = new EvidenceRepository(appPool, policy);
  const [sourceId] = await connectApprovedGithubSources({ repo, entries: approvedSourceEntries(env), target });
  return { env, policy, repo, sourceId: sourceId! };
}

/** A fake GitHub for one repository: the mint (with a recognisable token) and its three read endpoints. */
function fakeGithubFor(ownerRepo: string, id: number) {
  return fakeFetch((c) => {
    if (c.url.includes('/access_tokens')) return json(201, { token: 'ghs_TESTTOKEN123', expires_at: new Date(Date.now() + 3_600_000).toISOString() });
    const path = new URL(c.url).pathname;
    if (path === `/repos/${ownerRepo}`) return json(200, { ...repoBody, id, full_name: ownerRepo });
    if (path === `/repos/${ownerRepo}/pulls`) return json(200, pullsBody);
    if (path === `/repos/${ownerRepo}/issues`) return json(200, issuesBody);
    return json(404, { message: 'Not Found' });
  });
}

const APP = () => ({ appId: 123, installationId: 456, privateKeyPem: pem, deploymentEnvironments: [] });
const UNKNOWN_ID = '0b5d8f2e-4c1a-4f7e-9a3b-2d6c8e1f0a9b';

/** Captures console.log and console.error while `run` executes. */
async function captureConsole(run: () => Promise<unknown>): Promise<string[]> {
  const lines: string[] = [];
  const saved = { log: console.log, error: console.error };
  console.log = (...a: unknown[]) => void lines.push(a.map(String).join(' '));
  console.error = (...a: unknown[]) => void lines.push(a.map(String).join(' '));
  try {
    await run();
  } finally {
    Object.assign(console, saved);
  }
  return lines;
}

describe('source:disconnect (operator revoke, checklist G0.4 / A3 b)', () => {
  it('takes exactly one source id argument; anything else is refused with a fixed message that echoes nothing', () => {
    expect(sourceIdArgument([UNKNOWN_ID])).toBe(UNKNOWN_ID);
    expect(sourceIdArgument([UNKNOWN_ID.toUpperCase()])).toBe(UNKNOWN_ID);
    for (const argv of [[], [UNKNOWN_ID, UNKNOWN_ID], ['not-a-uuid'], ['ghs_SECRET']]) {
      let err: unknown;
      try {
        sourceIdArgument(argv);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(DisconnectRefusedError);
      expect((err as Error).message).not.toMatch(/ghs_SECRET|not-a-uuid/);
    }
  });

  it('revokes the owner grant through disconnectSource (audited); the runner then refuses and makes ZERO GitHub calls', async () => {
    const { policy, repo, sourceId } = await freshSource('revoke-proof', 'acme/revoke-proof', 9001);
    await disconnectOwnedSource({ repo, target, sourceId });
    expect(await repo.hasActiveGrant(target.workspaceId, target.actor, sourceId)).toBe(false);
    const audit = await runWithWorkspaceContext(appPool, target.workspaceId, async (c) =>
      (await c.query(`SELECT actor_user_id FROM audit_events WHERE action = 'source.disconnected' AND target_id = $1`, [sourceId])).rows,
    );
    expect(audit).toEqual([{ actor_user_id: target.actor }]);
    const f = fakeGithubFor('acme/revoke-proof', 9001);
    const result = await refreshSource({
      repo,
      policy,
      workspaceId: target.workspaceId,
      actor: target.actor,
      sourceId,
      makeTransport: githubTransportFactory(APP(), f.fetch),
      now: () => new Date(),
    });
    expect(result).toEqual({ status: 'refused' });
    expect(f.calls).toHaveLength(0);
  });

  it('a second revoke, or an unknown source, is refused with a fixed message (no write)', async () => {
    const { repo, sourceId } = await freshSource('revoke-twice', 'acme/revoke-twice', 9002);
    await disconnectOwnedSource({ repo, target, sourceId });
    await expect(disconnectOwnedSource({ repo, target, sourceId })).rejects.toBeInstanceOf(DisconnectRefusedError);
    await expect(disconnectOwnedSource({ repo, target, sourceId: UNKNOWN_ID })).rejects.toBeInstanceOf(DisconnectRefusedError);
  });

  it('after an operator revoke, source:connect cannot restore the grant (a reconnect needs a fresh sign-in, BACK-131)', async () => {
    const { env, repo, sourceId } = await freshSource('revoke-final', 'acme/revoke-final', 9003);
    await disconnectOwnedSource({ repo, target, sourceId });
    // A fixed, operator-readable refusal (not the generic `failed`) that names the one-way revoke.
    await expect(connectApprovedGithubSources({ repo, entries: approvedSourceEntries(env), target })).rejects.toThrow(
      new ConnectRefusedError('the approved source cannot be connected: not approved for its project, bound elsewhere, or revoked (a reconnect needs a fresh owner sign-in)'),
    );
    expect(await repo.hasActiveGrant(target.workspaceId, target.actor, sourceId)).toBe(false);
  });
});

describe('source:reconnect (operator reconnect after a fresh owner sign-in, BACK-228)', () => {
  /** Revokes every owner session, so each test starts with none and controls the newest one itself. */
  const noSessions = () => new PostgresSessionStore(authPool).revokeAllForUser(target.actor);
  /** A session row as sign-in writes it (created_at is the database default); returns its hash. */
  async function signIn(): Promise<TokenHash> {
    const tokenHash = randomBytes(32) as TokenHash;
    const now = Date.now();
    await new PostgresSessionStore(authPool).create({ tokenHash, userId: target.actor, subject: OWNER, issuedAt: now, lastSeenAt: now, absoluteExpiresAt: now + 3_600_000 });
    return tokenHash;
  }
  /** Test-only, as the migrator (table owner): moves a session's sign-in (and expiry) back in time; no runtime role can. */
  const backdate = (h: TokenHash, signInAgo: string, expiresAgo = '-1 hour') =>
    db.migrator.query(
      `UPDATE sessions SET created_at = now() - $2::interval, last_seen_at = now() - $2::interval, absolute_expires_at = now() - $3::interval WHERE credential_hash = $1`,
      [h, signInAgo, expiresAgo],
    );
  const grantsAndAudit = (sourceId: string) =>
    runWithWorkspaceContext(appPool, target.workspaceId, async (c) => ({
      grants: (await c.query<{ active: boolean }>('SELECT revoked_at IS NULL AS active FROM source_grants WHERE source_id = $1 ORDER BY granted_at', [sourceId])).rows.map((r) => r.active),
      reconnected: Number((await c.query(`SELECT count(*) FROM audit_events WHERE action = 'source.reconnected' AND target_id = $1`, [sourceId])).rows[0].count),
    }));
  async function revoked(key: string, id: number) {
    const fresh = await freshSource(key, `acme/${key}`, id);
    await disconnectOwnedSource({ repo: fresh.repo, target, sourceId: fresh.sourceId });
    return fresh;
  }
  beforeEach(noSessions);
  afterAll(noSessions);

  it('takes exactly one source id argument; anything else is refused with a fixed message that echoes nothing', () => {
    expect(reconnectSourceIdArgument([UNKNOWN_ID.toUpperCase()])).toBe(UNKNOWN_ID);
    for (const argv of [[], [UNKNOWN_ID, UNKNOWN_ID], ['not-a-uuid'], ['ghs_SECRET']]) {
      expect(() => reconnectSourceIdArgument(argv)).toThrow(ReconnectRefusedError);
      expect(() => reconnectSourceIdArgument(argv)).not.toThrow(/ghs_SECRET|not-a-uuid/);
    }
  });

  it('with a sign-in under 5 minutes old: restores the grant, audits source.reconnected, keeps the revoked row, and reads resume', async () => {
    const { policy, repo, sourceId } = await revoked('reconnect-ok', 9101);
    await signIn();
    await expect(reconnectOwnedSource({ repo, authPool, target, sourceId })).resolves.toBe(sourceId);
    expect(await grantsAndAudit(sourceId)).toEqual({ grants: [false, true], reconnected: 1 });
    const f = fakeGithubFor('acme/reconnect-ok', 9101);
    const result = await refreshSource({ repo, policy, workspaceId: target.workspaceId, actor: target.actor, sourceId, makeTransport: githubTransportFactory(APP(), f.fetch), now: () => new Date() });
    expect(result.status).toBe('ingested');
    expect(f.calls.length).toBeGreaterThan(0);
  });

  it('an active grant is a no-op: the id comes back and nothing is written', async () => {
    const { repo, sourceId } = await freshSource('reconnect-active', 'acme/reconnect-active', 9102);
    await signIn();
    await expect(reconnectOwnedSource({ repo, authPool, target, sourceId })).resolves.toBe(sourceId);
    expect(await grantsAndAudit(sourceId)).toEqual({ grants: [true], reconnected: 0 });
  });

  it('refuses without a usable sign-in (none, older than 5 minutes, revoked, expired): no grant and no audit row', async () => {
    const { repo, sourceId } = await revoked('reconnect-stale', 9103);
    const attempt = () => reconnectOwnedSource({ repo, authPool, target, sourceId });
    await expect(attempt()).rejects.toThrow(new ReconnectRefusedError(NO_FRESH_SIGN_IN));
    await backdate(await signIn(), '6 minutes');
    await expect(attempt()).rejects.toThrow(new ReconnectRefusedError(NO_FRESH_SIGN_IN));
    // A fresh sign-in that was signed out, or that is past its absolute expiry, does not count either.
    await new PostgresSessionStore(authPool).revoke(await signIn());
    await expect(attempt()).rejects.toThrow(new ReconnectRefusedError(NO_FRESH_SIGN_IN));
    await backdate(await signIn(), '1 minute', '1 second');
    await expect(attempt()).rejects.toThrow(new ReconnectRefusedError(NO_FRESH_SIGN_IN));
    expect(await grantsAndAudit(sourceId)).toEqual({ grants: [false], reconnected: 0 });
  });

  it('refuses a source withdrawn from the approved set and an unknown source, even with a fresh sign-in', async () => {
    const { sourceId } = await revoked('reconnect-withdrawn', 9104);
    await signIn();
    const withdrawn = new EvidenceRepository(appPool, configuredApprovalPolicy({ KAWALYS_APPROVED_SOURCES: 'other=github:acme/other#1' }));
    await expect(reconnectOwnedSource({ repo: withdrawn, authPool, target, sourceId })).rejects.toThrow(new ReconnectRefusedError(NOT_RECONNECTABLE));
    expect(await grantsAndAudit(sourceId)).toEqual({ grants: [false], reconnected: 0 });
    const repo = new EvidenceRepository(appPool, approveAll());
    await expect(reconnectOwnedSource({ repo, authPool, target, sourceId: UNKNOWN_ID })).rejects.toThrow(new ReconnectRefusedError(NOT_RECONNECTABLE));
  });
});

describe('source:refresh (manual one-shot refresh, checklist step 4.3)', () => {
  it('refuses with a fixed message when the GitHub App configuration is absent, and needs no refresh interval', () => {
    expect(() => githubAppForRefresh({})).toThrow(RefreshRefusedError);
    expect(() => githubAppForRefresh({ KAWALYS_GITHUB_APP_ID: '', KAWALYS_GITHUB_INSTALLATION_ID: '', KAWALYS_GITHUB_APP_PRIVATE_KEY: '' })).toThrow(RefreshRefusedError);
    expect(githubAppForRefresh({ KAWALYS_GITHUB_APP_ID: '123', KAWALYS_GITHUB_INSTALLATION_ID: '456', KAWALYS_GITHUB_APP_PRIVATE_KEY: pem })).toMatchObject({ appId: 123, installationId: 456 });
    // A partial set stays a ConfigError (the same rule that stops startup).
    expect(() => githubAppForRefresh({ KAWALYS_GITHUB_APP_ID: '123' })).toThrow(ConfigError);
  });

  it('runs ONE pass through the guarded runner: the approved source is ingested (1 mint, 5 GETs), a revoked one is refused with zero calls, no token in output', async () => {
    const live = await freshSource('refresh-live', 'acme/refresh-live', 9101);
    const gone = await freshSource('refresh-gone', 'acme/refresh-gone', 9102);
    await disconnectOwnedSource({ repo: gone.repo, target, sourceId: gone.sourceId });
    const env = { KAWALYS_APPROVED_SOURCES: `${live.env.KAWALYS_APPROVED_SOURCES},${gone.env.KAWALYS_APPROVED_SOURCES}` };
    const policy = configuredApprovalPolicy(env);
    const repo = new EvidenceRepository(appPool, policy);
    const liveFetch = fakeGithubFor('acme/refresh-live', 9101);
    let lines: Awaited<ReturnType<typeof refreshGithubSourcesOnce>> = [];
    const out = await captureConsole(async () => {
      lines = await refreshGithubSourcesOnce({ repo, policy, target, makeTransport: githubTransportFactory(APP(), liveFetch.fetch), now: () => new Date() });
      for (const l of lines) console.log(formatRefreshLine(l));
    });
    const byId = new Map(lines.map((l) => [l.sourceId, l.outcome]));
    expect(byId.get(live.sourceId)).toMatchObject({ status: 'ingested' });
    expect(byId.get(gone.sourceId)).toEqual({ status: 'refused' });
    expect(liveFetch.calls.filter((c) => c.init.method === 'POST')).toHaveLength(1);
    expect(liveFetch.calls.filter((c) => c.init.method === 'GET').map((c) => new URL(c.url).pathname)).toEqual([
      '/repos/acme/refresh-live',
      '/repos/acme/refresh-live/pulls',
      // This fake serves neither detail path (a source without the Checks permission answers 404): both are refused, not ok.
      `/repos/acme/refresh-live/commits/${HEAD_SHA}/check-runs`,
      '/repos/acme/refresh-live/pulls/12/reviews',
      '/repos/acme/refresh-live/issues',
    ]);
    expect(out).toContain(`${gone.sourceId} refused`);
    expect(out.some((l) => new RegExp(`^${live.sourceId} ingested \\d+$`).test(l))).toBe(true);
    expect(out.join('\n')).not.toMatch(/ghs_|BEGIN|Authorization/);
  });

  it('a source whose run throws becomes one fixed line with the error class name only: no message, no token', async () => {
    const { sourceId } = await freshSource('refresh-fail', 'acme/refresh-fail', 9201);
    const policy = configuredApprovalPolicy({ KAWALYS_APPROVED_SOURCES: 'refresh-fail=github:acme/refresh-fail#9201' });
    const repo = new EvidenceRepository(appPool, policy);
    const throwing = () => {
      throw new TypeError('boom with ghs_TESTTOKEN123 inside');
    };
    let lines: Awaited<ReturnType<typeof refreshGithubSourcesOnce>> = [];
    const out = await captureConsole(async () => {
      lines = await refreshGithubSourcesOnce({ repo, policy, target, makeTransport: throwing, now: () => new Date() });
      for (const l of lines) console.log(formatRefreshLine(l));
    });
    expect(lines.find((l) => l.sourceId === sourceId)?.outcome).toEqual({ status: 'failed', error: 'TypeError' });
    expect(out).toContain(`${sourceId} failed (TypeError)`);
    expect(out.join('\n')).not.toMatch(/ghs_|BEGIN|boom/);
    for (const l of out) expect(l).toMatch(/^[0-9a-f-]{36} (ingested \d+|refused|revoked_mid_run|failed \(\w{1,64}\))$/);
  });
});

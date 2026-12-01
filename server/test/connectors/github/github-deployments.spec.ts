// BACK-204 H1: "what is deployed" comes from GitHub deployment records only. Canned responses, no network.
import { randomUUID } from 'node:crypto';
import { DEPLOYMENT_STATUS_READS, observeRepository } from '../../../src/connectors/github/github.observer';
import { GitHubTokenError, type GitHubResponse } from '../../../src/connectors/github/github.transport';
import type { ObservationInput } from '../../../src/evidence/evidence.repository';
import {
  DEPLOYED_SHA,
  deployment,
  deploymentScript,
  deploymentStatus,
  happyScript,
  NEWER_SHA,
  ok,
  OWNER_REPO,
  REPO_ID,
  ScriptedTransport,
  type Script,
} from './github.fixture';

const sourceId = randomUUID();
const now = new Date('2026-11-25T12:00:00Z');
const DEPLOYMENTS = `/repos/${OWNER_REPO}/deployments`;
const statuses = (id: number) => `/repos/${OWNER_REPO}/deployments/${id}/statuses`;

const run = (script: Script, deploymentEnvironments?: readonly string[]) => {
  const transport = new ScriptedTransport({ ...happyScript(), ...script });
  const result = observeRepository(transport, { sourceId, externalRef: OWNER_REPO, repositoryId: REPO_ID, ...(deploymentEnvironments ? { deploymentEnvironments } : {}) }, now);
  return { transport, result };
};

const deploymentRecords = (items: readonly ObservationInput[]) => items.filter((i) => i.payload['kind'] === 'deployment' || i.payload['kind'] === 'deployment_status');
const refused = (code: number): GitHubResponse => ({ status: code, body: { message: 'Resource not accessible by integration' }, headers: {} });

describe('deployments are off unless environments are configured', () => {
  it('makes no deployment request and emits no deployment record by default, even when every check passed', async () => {
    for (const environments of [undefined, []]) {
      const { transport, result } = run(deploymentScript(), environments);
      const items = await result;
      expect(transport.calls.some((c) => c.includes('/deployments'))).toBe(false);
      expect(deploymentRecords(items)).toEqual([]);
      // The PR's checks were read and one passed: that is check evidence, never a deployment.
      expect(items.some((i) => i.payload['kind'] === 'pr_checks' && (i.payload['passed'] as number) > 0)).toBe(true);
    }
  });
});

describe('the current deployment of an environment', () => {
  it('is the newest deployment whose latest status is success, with the newer failed attempt kept beside it', async () => {
    const { transport, result } = run(deploymentScript(), ['aws-lab']);
    const records = deploymentRecords(await result);
    expect(records).toHaveLength(1);
    expect(records[0]!.state).toBe('ok');
    expect(records[0]!.sourceRef).toBe(`github:${OWNER_REPO}#deployments/aws-lab`);
    expect(records[0]!.observedAt.getTime()).toBe(now.getTime());
    expect(records[0]!.payload).toEqual({
      kind: 'deployment',
      environment: 'aws-lab',
      deploymentId: 901,
      sha: DEPLOYED_SHA,
      ref: 'main',
      createdAt: '2026-11-24T10:00:00.000Z',
      succeededAt: '2026-11-24T10:05:00.000Z',
      newestAttempt: { deploymentId: 902, sha: NEWER_SHA, createdAt: '2026-11-25T10:00:00.000Z', state: 'failure' },
    });
    expect(transport.calls.filter((c) => c.includes('/deployments'))).toEqual([
      `${DEPLOYMENTS}?environment=aws-lab&per_page=10`,
      `${statuses(902)}?per_page=1`,
      `${statuses(901)}?per_page=1`,
    ]);
  });

  it('stores no creator, payload, description or URL', async () => {
    const text = JSON.stringify(deploymentRecords(await run(deploymentScript(), ['aws-lab']).result));
    for (const leak of ['octo-person', 'person@example.com', 'never-stored', 'api.github.com', 'actions/runs']) expect(text).not.toContain(leak);
  });

  it('has no newestAttempt when the newest deployment is the successful one', async () => {
    const script: Script = {
      [DEPLOYMENTS]: ok([deployment(901, DEPLOYED_SHA, 'aws-lab', '2026-11-24T10:00:00Z')]),
      [statuses(901)]: ok(deploymentStatus('success', '2026-11-24T10:05:00Z')),
    };
    const [record] = deploymentRecords(await run(script, ['aws-lab']).result);
    expect(record!.state).toBe('ok');
    expect(record!.payload['newestAttempt']).toBeNull();
  });

  it.each(['queued', 'pending', 'in_progress', 'waiting', 'failure', 'error', 'inactive'])('never counts a deployment whose latest status is %s as deployed', async (state) => {
    const script: Script = {
      [DEPLOYMENTS]: ok([deployment(901, DEPLOYED_SHA, 'aws-lab', '2026-11-24T10:00:00Z')]),
      [statuses(901)]: ok(deploymentStatus(state, '2026-11-24T10:05:00Z')),
    };
    const records = deploymentRecords(await run(script, ['aws-lab']).result);
    expect(records.map((r) => [r.state, r.payload['kind'], r.payload['reason']])).toEqual([['unknown', 'deployment_status', 'no_successful_deployment']]);
    expect(records[0]!.payload['newestAttempt']).toEqual({ deploymentId: 901, sha: DEPLOYED_SHA, createdAt: '2026-11-24T10:00:00.000Z', state });
  });

  it('is unknown (never ok) when no deployment exists or a deployment has no status yet', async () => {
    const none = deploymentRecords(await run({ [DEPLOYMENTS]: ok([]) }, ['aws-lab']).result);
    expect(none.map((r) => [r.state, r.payload['reason']])).toEqual([['unknown', 'no_deployment']]);
    const noStatus = deploymentRecords(
      await run({ [DEPLOYMENTS]: ok([deployment(901, DEPLOYED_SHA, 'aws-lab', '2026-11-24T10:00:00Z')]), [statuses(901)]: ok([]) }, ['aws-lab']).result,
    );
    expect(noStatus.map((r) => [r.state, r.payload['reason']])).toEqual([['unknown', 'no_successful_deployment']]);
    expect((noStatus[0]!.payload['newestAttempt'] as Record<string, unknown>)['state']).toBeNull();
  });

  it(`reads at most ${DEPLOYMENT_STATUS_READS} statuses per environment, then says unknown instead of guessing`, async () => {
    const list = [5, 4, 3, 2, 1].map((id) => deployment(900 + id, DEPLOYED_SHA, 'aws-lab', `2026-11-2${id}T10:00:00Z`));
    const script: Script = { [DEPLOYMENTS]: ok(list) };
    for (const d of list) script[statuses(d.id)] = ok(deploymentStatus(d.id === 901 ? 'success' : 'failure', '2026-11-24T10:05:00Z'));
    const { transport, result } = run(script, ['aws-lab']);
    const records = deploymentRecords(await result);
    expect(transport.calls.filter((c) => c.includes('/statuses'))).toHaveLength(DEPLOYMENT_STATUS_READS);
    expect(records.map((r) => [r.state, r.payload['reason'], r.payload['listed']])).toEqual([['unknown', 'no_successful_deployment', 5]]);
  });
});

describe('a malformed or refused deployment read is never ok', () => {
  it.each([
    ['a deployment of another environment', [deployment(901, DEPLOYED_SHA, 'ci-gate', '2026-11-24T10:00:00Z')]],
    ['a short sha', [{ ...deployment(901, DEPLOYED_SHA, 'aws-lab', '2026-11-24T10:00:00Z'), sha: 'abc123' }]],
    ['a missing id', [{ ...deployment(901, DEPLOYED_SHA, 'aws-lab', '2026-11-24T10:00:00Z'), id: '901' }]],
    ['a page longer than requested', Array.from({ length: 11 }, (_, i) => deployment(i + 1, DEPLOYED_SHA, 'aws-lab', '2026-11-24T10:00:00Z'))],
    ['an object instead of a list', { deployments: [] }],
  ])('%s is malformed', async (_label, body) => {
    const records = deploymentRecords(await run({ [DEPLOYMENTS]: ok(body) }, ['aws-lab']).result);
    expect(records.map((r) => [r.state, r.payload['kind'], r.payload['reason']])).toEqual([['error', 'deployment_status', 'malformed']]);
  });

  it('refuses an unknown status state', async () => {
    const script: Script = {
      [DEPLOYMENTS]: ok([deployment(901, DEPLOYED_SHA, 'aws-lab', '2026-11-24T10:00:00Z')]),
      [statuses(901)]: ok(deploymentStatus('deployed', '2026-11-24T10:05:00Z')),
    };
    expect(deploymentRecords(await run(script, ['aws-lab']).result).map((r) => [r.state, r.payload['reason']])).toEqual([['error', 'malformed']]);
  });

  it('a denied list ends deployments for the run: later environments are not_attempted and cost no request', async () => {
    const { transport, result } = run({ [DEPLOYMENTS]: refused(403) }, ['aws-lab', 'release-backend-core']);
    const records = deploymentRecords(await result);
    expect(records.map((r) => [r.sourceRef, r.state, r.payload['reason']])).toEqual([
      [`github:${OWNER_REPO}#deployments/aws-lab`, 'denied', 'denied'],
      [`github:${OWNER_REPO}#deployments/release-backend-core`, 'unknown', 'not_attempted'],
    ]);
    expect(transport.calls.filter((c) => c.includes('/deployments'))).toHaveLength(1);
  });

  it('a denied status read is denied, not unknown and not ok', async () => {
    const script: Script = { [DEPLOYMENTS]: ok([deployment(901, DEPLOYED_SHA, 'aws-lab', '2026-11-24T10:00:00Z')]), [statuses(901)]: refused(404) };
    expect(deploymentRecords(await run(script, ['aws-lab']).result).map((r) => [r.state, r.payload['reason']])).toEqual([['denied', 'not_visible']]);
  });

  it('a token refusal (the App lacks deployments: read) is denied for the deployments, and the rest of the run is unaffected', async () => {
    const script: Script = { [DEPLOYMENTS]: new GitHubTokenError('denied') };
    const items = await run(script, ['aws-lab']).result;
    expect(deploymentRecords(items).map((r) => [r.state, r.payload['reason']])).toEqual([['denied', 'denied']]);
    expect(items.filter((i) => i.payload['kind'] === 'repository' || i.payload['kind'] === 'pull_request').every((i) => i.state === 'ok')).toBe(true);
  });
});

describe('every configured environment gets exactly one record, in configuration order', () => {
  it('reads each environment by name, so a busy environment (ci-gate) can never hide another', async () => {
    const byEnv: Record<string, unknown[]> = { 'aws-lab': [deployment(901, DEPLOYED_SHA, 'aws-lab', '2026-11-24T10:00:00Z')], 'release-backend-core': [] };
    const scripted = new ScriptedTransport({ ...happyScript(), [statuses(901)]: ok(deploymentStatus('success', '2026-11-24T10:05:00Z')) });
    const calls: string[] = [];
    // The scripted transport keys on the path alone; the environment is in the query, so answer the list by environment here.
    const transport = {
      async get(path: string): Promise<GitHubResponse> {
        calls.push(path);
        const env = new URLSearchParams(path.split('?')[1] ?? '').get('environment');
        return path.startsWith(`${DEPLOYMENTS}?`) && env !== null ? ok(byEnv[env]) : scripted.get(path);
      },
    };
    const items = await observeRepository(transport, { sourceId, externalRef: OWNER_REPO, repositoryId: REPO_ID, deploymentEnvironments: ['aws-lab', 'release-backend-core'] }, now);
    expect(deploymentRecords(items).map((r) => [r.sourceRef, r.state, r.payload['kind'], r.payload['reason']])).toEqual([
      [`github:${OWNER_REPO}#deployments/aws-lab`, 'ok', 'deployment', undefined],
      [`github:${OWNER_REPO}#deployments/release-backend-core`, 'unknown', 'deployment_status', 'no_deployment'],
    ]);
    expect(calls.filter((c) => c.startsWith(`${DEPLOYMENTS}?`))).toEqual([
      `${DEPLOYMENTS}?environment=aws-lab&per_page=10`,
      `${DEPLOYMENTS}?environment=release-backend-core&per_page=10`,
    ]);
  });
});

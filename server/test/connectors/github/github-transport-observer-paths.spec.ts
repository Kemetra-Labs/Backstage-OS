// BACK-227 fix: every path the observer builds must pass the REAL transport's allow-list. The observer specs use a scripted
// transport that has no allow-list, so a path the real transport refuses (the deployment reads, found on the pilot 2026-12-03
// as `transport_error` on every pass) went unnoticed. Here the observer runs over the real transport with a fake fetch.
import { randomUUID } from 'node:crypto';
import { createFetchTransport, GITHUB_API_BASE } from '../../../src/connectors/github/github.fetch-transport';
import { observeRepository } from '../../../src/connectors/github/github.observer';
import { fakeFetch, json } from './fake-fetch';
import { deploymentScript, happyScript, OWNER_REPO, REPO_ID } from './github.fixture';

const ENVS = ['aws-lab', 'release-pos'] as const;

describe('the observer over the real transport', () => {
  it('requests only paths the transport allows: no transport_error and no not_attempted, deployments included', async () => {
    const script = { ...happyScript(), ...deploymentScript() };
    const f = fakeFetch((call) => {
      const key = new URL(call.url).pathname;
      const answer = (script as Record<string, { body: unknown } | undefined>)[key];
      return answer === undefined ? json(200, []) : json(200, answer.body);
    });
    const transport = createFetchTransport({ fetch: f.fetch, tokens: { current: async () => 'ghs_TEST' }, repo: OWNER_REPO });
    const items = await observeRepository(transport, { sourceId: randomUUID(), externalRef: OWNER_REPO, repositoryId: REPO_ID, deploymentEnvironments: ENVS }, new Date('2026-12-03T12:00:00Z'));
    expect(items.filter((i) => i.payload['reason'] === 'transport_error' || i.payload['reason'] === 'not_attempted')).toEqual([]);
    const paths = f.calls.map((c) => new URL(c.url).pathname);
    expect(paths).toContain(`/repos/${OWNER_REPO}/deployments`);
    expect(paths).toContain(`/repos/${OWNER_REPO}/deployments/901/statuses`);
  });
});

describe('the deployment paths of the transport allow-list', () => {
  const make = () => {
    const f = fakeFetch(() => json(200, []));
    return { f, transport: createFetchTransport({ fetch: f.fetch, tokens: { current: async () => 'ghs_TEST' }, repo: OWNER_REPO }) };
  };

  it('allows the deployments list and one deployment\'s statuses, with a query', async () => {
    const { f, transport } = make();
    await transport.get(`/repos/${OWNER_REPO}/deployments?environment=aws-lab&per_page=10`);
    await transport.get(`/repos/${OWNER_REPO}/deployments/901/statuses?per_page=1`);
    expect(f.calls.map((c) => c.url)).toEqual([
      `${GITHUB_API_BASE}/repos/${OWNER_REPO}/deployments?environment=aws-lab&per_page=10`,
      `${GITHUB_API_BASE}/repos/${OWNER_REPO}/deployments/901/statuses?per_page=1`,
    ]);
    expect(f.calls.every((c) => c.init.method === 'GET')).toBe(true);
  });

  it.each([
    ['a single deployment', `/repos/${OWNER_REPO}/deployments/901`],
    ['a deployment with a non-numeric id', `/repos/${OWNER_REPO}/deployments/abc/statuses`],
    ['deployment id zero', `/repos/${OWNER_REPO}/deployments/0/statuses`],
    ['a leading-zero id', `/repos/${OWNER_REPO}/deployments/012/statuses`],
    ['a 16-digit id', `/repos/${OWNER_REPO}/deployments/1234567890123456/statuses`],
    ['an unknown sub-path', `/repos/${OWNER_REPO}/deployments/901/statuses/1`],
    ['deployment branch policies', `/repos/${OWNER_REPO}/environments/aws-lab/deployment-branch-policies`],
    ['deployments of another repository', '/repos/other/repo/deployments'],
    ['a traversal out of the deployments path', `/repos/${OWNER_REPO}/deployments/../actions/secrets`],
    ['the deployments list with a fragment', `/repos/${OWNER_REPO}/deployments#x`],
  ])('still refuses %s, before any request', async (_label, path) => {
    const { f, transport } = make();
    await expect(transport.get(path)).rejects.toThrow('github transport: path not allowed');
    expect(f.calls).toEqual([]);
  });
});

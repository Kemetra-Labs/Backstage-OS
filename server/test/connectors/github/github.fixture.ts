// Test-only canned GitHub REST responses and a scripted read transport (BACK-52 mock slice).
// No network: every response below is synthetic. The shapes follow the public GitHub REST v3
// documents for GET /repos/{owner}/{repo}, /pulls and /issues, and deliberately include
// personal fields (body, user.login, emails, avatar_url) so tests can prove they are dropped.
import { GitHubTransportFailure, type GitHubReadTransport, type GitHubResponse } from '../../../src/connectors/github/github.transport';

export const OWNER_REPO = 'kemetra-labs/backstage-os';
/** The pinned numeric repository id of the synthetic repository (BACK-52 Q); `repoBody.id` carries it. */
export const REPO_ID = 424242;

const person = { login: 'octo-person', id: 1, avatar_url: 'https://avatars.example/u/1', email: 'person@example.com' };

export const repoBody = {
  id: REPO_ID,
  full_name: 'Kemetra-Labs/Backstage-OS',
  private: true,
  default_branch: 'main',
  archived: false,
  pushed_at: '2026-11-24T09:00:00Z',
  owner: person,
  description: 'Private description that must not be stored',
};

/** The synthetic head commit of pull request 12 (BACK-143). */
export const HEAD_SHA = '0123456789abcdef0123456789abcdef01234567';

export const pullsBody = [
  {
    number: 12,
    head: { sha: HEAD_SHA, ref: 'feature/portfolio', user: person },
    title: 'Add the portfolio route',
    state: 'open',
    draft: false,
    updated_at: '2026-11-24T08:00:00Z',
    html_url: 'https://github.com/Kemetra-Labs/Backstage-OS/pull/12',
    body: 'PR body with person@example.com',
    user: person,
  },
];

export const issuesBody = [
  {
    number: 7,
    title: 'Map overlaps at 320 px',
    state: 'open',
    updated_at: '2026-11-23T08:00:00Z',
    html_url: 'https://github.com/Kemetra-Labs/Backstage-OS/issues/7',
    body: 'Issue body',
    user: person,
    assignee: person,
  },
  // The issues endpoint also returns pull requests; the observer must skip these.
  { number: 12, title: 'Add the portfolio route', state: 'open', updated_at: '2026-11-24T08:00:00Z', pull_request: { url: 'x' }, user: person },
];

/** Synthetic check runs and reviews (BACK-143). Names, logins and log URLs are present so tests can prove they are dropped. */
export const checkRunsBody = {
  total_count: 5,
  check_runs: [
    { name: 'build-secret-name', status: 'completed', conclusion: 'success', completed_at: '2026-11-24T08:10:00Z', details_url: 'https://ci.example/log/1', app: { slug: 'github-actions' } },
    { name: 'lint', status: 'completed', conclusion: 'failure', completed_at: '2026-11-24T08:20:00Z' },
    { name: 'e2e', status: 'in_progress', conclusion: null, completed_at: null },
    { name: 'docs', status: 'completed', conclusion: 'skipped', completed_at: '2026-11-24T08:05:00Z' },
    { name: 'deploy-preview', status: 'completed', conclusion: 'cancelled', completed_at: '2026-11-24T08:06:00Z' },
  ],
};

export const reviewsBody = [
  { id: 1, user: { ...person, id: 11 }, state: 'APPROVED', commit_id: '1111111111111111111111111111111111111111', submitted_at: '2026-11-24T07:00:00Z', body: 'LGTM person@example.com' },
  { id: 2, user: { ...person, id: 12 }, state: 'CHANGES_REQUESTED', commit_id: HEAD_SHA, submitted_at: '2026-11-24T07:30:00Z' },
  { id: 3, user: { ...person, id: 12 }, state: 'COMMENTED', commit_id: HEAD_SHA, submitted_at: '2026-11-24T07:40:00Z' },
  { id: 4, user: { ...person, id: 13 }, state: 'COMMENTED', commit_id: HEAD_SHA, submitted_at: '2026-11-24T07:50:00Z' },
];

export type Script = Record<string, GitHubResponse | GitHubTransportFailure | Error>;

export const ok = (body: unknown): GitHubResponse => ({ status: 200, body, headers: {} });

/** Answers each path from the script; records every call so tests can assert what was (not) requested. */
export class ScriptedTransport implements GitHubReadTransport {
  readonly calls: string[] = [];
  constructor(private readonly script: Script) {}

  async get(path: string): Promise<GitHubResponse> {
    this.calls.push(path);
    const key = path.split('?')[0]!;
    const answer = this.script[key];
    if (answer === undefined) throw new Error(`unscripted path ${key}`);
    if (answer instanceof Error) throw answer;
    return answer;
  }
}

export const happyScript = (): Script => ({
  [`/repos/${OWNER_REPO}`]: ok(repoBody),
  [`/repos/${OWNER_REPO}/pulls`]: ok(pullsBody),
  [`/repos/${OWNER_REPO}/issues`]: ok(issuesBody),
  [`/repos/${OWNER_REPO}/commits/${HEAD_SHA}/check-runs`]: ok(checkRunsBody),
  [`/repos/${OWNER_REPO}/pulls/12/reviews`]: ok(reviewsBody),
});

/** BACK-204: synthetic deployment records. Creator, payload and URLs are present so tests can prove they are dropped. */
export const DEPLOYED_SHA = '99ca73095fb552fade62987c72efdf43e937a0a1';
export const NEWER_SHA = '405f6a097ba30c2915bcfe5562d8e9798ff3d428';
export const deployment = (id: number, sha: string, environment: string, createdAt: string) => ({
  id,
  sha,
  ref: 'main',
  task: 'deploy',
  environment,
  created_at: createdAt,
  creator: person,
  payload: { secret: 'never-stored' },
  url: `https://api.github.com/repos/${OWNER_REPO}/deployments/${id}`,
});
export const deploymentStatus = (state: string, createdAt: string) => [
  { state, created_at: createdAt, creator: person, log_url: 'https://github.com/x/actions/runs/1', description: 'person@example.com' },
];

/** aws-lab: the newest attempt (902) failed, the one before it (901) succeeded and is what is deployed. */
export const deploymentScript = (): Script => ({
  [`/repos/${OWNER_REPO}/deployments`]: ok([deployment(902, NEWER_SHA, 'aws-lab', '2026-11-25T10:00:00Z'), deployment(901, DEPLOYED_SHA, 'aws-lab', '2026-11-24T10:00:00Z')]),
  [`/repos/${OWNER_REPO}/deployments/902/statuses`]: ok(deploymentStatus('failure', '2026-11-25T10:05:00Z')),
  [`/repos/${OWNER_REPO}/deployments/901/statuses`]: ok(deploymentStatus('success', '2026-11-24T10:05:00Z')),
});

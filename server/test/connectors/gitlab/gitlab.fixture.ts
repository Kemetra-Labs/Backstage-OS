// Test-only canned GitLab REST v4 responses and a scripted read transport (BACK-201 mock slice).
// No network: every response below is synthetic. The shapes follow the public GitLab REST v4 documents
// for GET /projects/:id, /merge_requests, /issues and /pipelines, and deliberately include personal and
// free-text fields (description, author.username, emails, avatar_url, assignees) so tests can prove they
// are dropped.
import type { GitLabReadTransport, GitLabResponse } from '../../../src/connectors/gitlab/gitlab.transport';

export const PROJECT_PATH = 'example-group/platform/kawalys';
/** The pinned numeric project id of the synthetic project. */
export const PROJECT_ID = 515151;
export const HEAD_SHA = '0123456789abcdef0123456789abcdef01234567';
export const PIPELINE_SHA = 'fedcba9876543210fedcba9876543210fedcba98';

const person = { id: 9, username: 'gl-person', name: 'GL Person', avatar_url: 'https://gitlab.example/u/9.png', public_email: 'person@example.com', web_url: 'https://gitlab.com/gl-person' };

export const projectBody = {
  id: PROJECT_ID,
  path_with_namespace: 'Example-Group/Platform/Kawalys',
  name: 'Kawalys',
  default_branch: 'main',
  archived: false,
  visibility: 'private',
  last_activity_at: '2026-12-03T09:00:00Z',
  description: 'Private description that must not be stored',
  owner: person,
  http_url_to_repo: 'https://oauth2:glpat-secret@gitlab.com/example-group/platform/kawalys.git',
};

export const mergeRequestsBody = [
  {
    id: 900001,
    iid: 12,
    project_id: PROJECT_ID,
    title: 'Add the GitLab observer',
    description: 'MR description with person@example.com',
    state: 'opened',
    draft: false,
    sha: HEAD_SHA,
    updated_at: '2026-12-03T08:00:00Z',
    web_url: 'https://gitlab.com/example-group/platform/kawalys/-/merge_requests/12',
    author: person,
    assignees: [person],
    reviewers: [person],
    source_branch: 'feature/gitlab',
  },
];

export const issuesBody = [
  {
    id: 800001,
    iid: 7,
    project_id: PROJECT_ID,
    title: 'Track pipeline health',
    description: 'Issue description with a token glpat-secret',
    state: 'opened',
    updated_at: '2026-12-02T08:00:00Z',
    web_url: 'https://gitlab.com/example-group/platform/kawalys/-/issues/7',
    author: person,
    assignees: [person],
  },
];

export const pipelinesBody = [
  {
    id: 700001,
    iid: 55,
    project_id: PROJECT_ID,
    sha: PIPELINE_SHA,
    ref: 'main',
    status: 'success',
    source: 'push',
    updated_at: '2026-12-03T08:30:00Z',
    web_url: 'https://gitlab.com/example-group/platform/kawalys/-/pipelines/700001',
    user: person,
  },
];

export const ok = (body: unknown, headers: Record<string, string> = {}): GitLabResponse => ({ status: 200, body, headers });

/** Answers keyed by path without its query; an Error is thrown instead of answered. */
export type Script = Record<string, GitLabResponse | Error>;

export class ScriptedTransport implements GitLabReadTransport {
  readonly calls: string[] = [];
  constructor(private readonly script: Script) {}

  async get(path: string): Promise<GitLabResponse> {
    this.calls.push(path);
    const key = path.split('?')[0]!;
    const answer = this.script[key];
    if (answer === undefined) throw new Error(`unscripted path ${key}`);
    if (answer instanceof Error) throw answer;
    return answer;
  }
}

export const happyScript = (): Script => ({
  [`/projects/${PROJECT_ID}`]: ok(projectBody),
  [`/projects/${PROJECT_ID}/merge_requests`]: ok(mergeRequestsBody),
  [`/projects/${PROJECT_ID}/issues`]: ok(issuesBody),
  [`/projects/${PROJECT_ID}/pipelines`]: ok(pipelinesBody),
});

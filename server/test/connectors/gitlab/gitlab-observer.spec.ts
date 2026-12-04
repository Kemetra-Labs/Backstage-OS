// GitLab observation mapper (BACK-201 mock slice): canned responses only, no network.
import { randomUUID } from 'node:crypto';
import { isProjectPath, observeProject, PAGE_SIZE } from '../../../src/connectors/gitlab/gitlab.observer';
import { GitLabTransportFailure, type GitLabResponse } from '../../../src/connectors/gitlab/gitlab.transport';
import type { ObservationInput } from '../../../src/evidence/evidence.repository';
import {
  HEAD_SHA,
  happyScript,
  issuesBody,
  mergeRequestsBody,
  ok,
  PIPELINE_SHA,
  pipelinesBody,
  PROJECT_ID,
  PROJECT_PATH,
  projectBody,
  ScriptedTransport,
  type Script,
} from './gitlab.fixture';

const sourceId = randomUUID();
const now = new Date('2026-12-04T12:00:00Z');
const P = `/projects/${PROJECT_ID}`;
const ROOT = `gitlab:${PROJECT_PATH}`;

const run = (script: Script, projectPath = PROJECT_PATH, projectId = PROJECT_ID) => {
  const transport = new ScriptedTransport(script);
  return { transport, result: observeProject(transport, { sourceId, projectPath, projectId }, now) };
};

const status = (code: number, headers: Record<string, string> = {}): GitLabResponse => ({ status: code, body: { message: '401 Unauthorized https://gitlab.com/x' }, headers });
const kinds = (items: readonly ObservationInput[]) => items.map((i) => i.payload['kind']);
const byRef = (items: readonly ObservationInput[], ref: string) => items.find((i) => i.sourceRef === ref)!;

describe('a reachable project', () => {
  it('returns the project, one merge request, one issue and the default-branch pipeline as ok Observations dated at the read', async () => {
    const items = await run(happyScript()).result;
    expect(kinds(items)).toEqual(['project', 'list_page', 'merge_request', 'list_page', 'issue', 'pipeline']);
    expect(items.every((i) => i.type === 'Observation' && i.state === 'ok' && i.sourceId === sourceId)).toBe(true);
    expect(items.every((i) => i.observedAt.getTime() === now.getTime())).toBe(true);
    expect(items.map((i) => i.sourceRef)).toEqual([ROOT, `${ROOT}#merge_requests`, `${ROOT}#merge_request/12`, `${ROOT}#issues`, `${ROOT}#issue/7`, `${ROOT}#pipelines`]);
    expect(items[0]!.payload).toEqual({
      kind: 'project',
      projectId: PROJECT_ID,
      pathWithNamespace: 'Example-Group/Platform/Kawalys',
      defaultBranch: 'main',
      archived: false,
      visibility: 'private',
      lastActivityAt: '2026-12-03T09:00:00.000Z',
    });
    expect(items[2]!.payload).toEqual({
      kind: 'merge_request',
      iid: 12,
      title: 'Add the GitLab observer',
      textClipped: false,
      state: 'opened',
      updatedAt: '2026-12-03T08:00:00.000Z',
      url: 'https://gitlab.com/example-group/platform/kawalys/-/merge_requests/12',
      draft: false,
      headSha: HEAD_SHA,
    });
    expect(items[5]!.payload).toEqual({ kind: 'pipeline', ref: 'main', pipelineId: 700001, sha: PIPELINE_SHA, status: 'success', updatedAt: '2026-12-03T08:30:00.000Z' });
  });

  it('only ever reads, by numeric project id, with bounded pages', async () => {
    const { transport, result } = run(happyScript());
    await result;
    expect(transport.calls).toEqual([
      P,
      `${P}/merge_requests?state=opened&order_by=updated_at&sort=desc&per_page=20`,
      `${P}/issues?state=opened&order_by=updated_at&sort=desc&per_page=20`,
      `${P}/pipelines?ref=main&order_by=id&sort=desc&per_page=1`,
    ]);
  });

  it('stores no personal or free-text fields (X04): no description, username, email, avatar, assignee or clone URL', async () => {
    const text = JSON.stringify((await run(happyScript()).result).map((i) => i.payload));
    for (const banned of ['description', 'gl-person', 'GL Person', 'person@example.com', 'avatar', 'username', 'email', 'assignee', 'reviewer', 'author', 'glpat', 'oauth2', 'feature/gitlab', 'Private description']) {
      expect(text).not.toContain(banned);
    }
  });

  it('records each page against the page size', async () => {
    const pages = (await run(happyScript()).result).filter((i) => i.payload['kind'] === 'list_page').map((i) => i.payload);
    expect(pages).toEqual([
      { kind: 'list_page', endpoint: 'merge_requests', returned: 1, pageSize: PAGE_SIZE },
      { kind: 'list_page', endpoint: 'issues', returned: 1, pageSize: PAGE_SIZE },
    ]);
  });

  it('encodes the default branch in the pipeline query', async () => {
    const script = { ...happyScript(), [P]: ok({ ...projectBody, default_branch: 'release/2026 q4&x' }), [`${P}/pipelines`]: ok([{ ...pipelinesBody[0], ref: 'release/2026 q4&x' }]) };
    const { transport, result } = run(script);
    const items = await result;
    expect(transport.calls.at(-1)).toBe(`${P}/pipelines?ref=release%2F2026%20q4%26x&order_by=id&sort=desc&per_page=1`);
    expect(byRef(items, `${ROOT}#pipelines`).state).toBe('ok');
  });
});

describe('fields that are not evidence stay unknown', () => {
  it.each([
    ['missing', undefined],
    ['a string', 'false'],
    ['null', null],
  ])('a draft flag that is %s is null, never "not a draft"', async (_name, draft) => {
    const script = { ...happyScript(), [`${P}/merge_requests`]: ok([{ ...mergeRequestsBody[0], draft }]) };
    expect(byRef(await run(script).result, `${ROOT}#merge_request/12`).payload['draft']).toBeNull();
  });

  it.each(['abc', HEAD_SHA.toUpperCase(), null])('a head sha %p that is not a full lower-case sha1 is null', async (sha) => {
    const script = { ...happyScript(), [`${P}/merge_requests`]: ok([{ ...mergeRequestsBody[0], sha }]) };
    expect(byRef(await run(script).result, `${ROOT}#merge_request/12`).payload['headSha']).toBeNull();
  });

  it.each([
    ['another host', 'https://gitlab.example.com/example-group/platform/kawalys/-/issues/7'],
    ['another project', 'https://gitlab.com/example-group/other/-/issues/7'],
    ['credentials', 'https://user:pw@gitlab.com/example-group/platform/kawalys/-/issues/7'],
    ['http', 'http://gitlab.com/example-group/platform/kawalys/-/issues/7'],
    ['a sibling project sharing the prefix', 'https://gitlab.com/example-group/platform/kawalys-fork/-/issues/7'],
  ])('drops a URL on %s', async (_name, web_url) => {
    const script = { ...happyScript(), [`${P}/issues`]: ok([{ ...issuesBody[0], web_url }]) };
    expect(byRef(await run(script).result, `${ROOT}#issue/7`).payload['url']).toBeNull();
  });

  it('keeps a URL rebuilt from its path: no query or fragment survives', async () => {
    const script = { ...happyScript(), [`${P}/issues`]: ok([{ ...issuesBody[0], web_url: 'https://gitlab.com/example-group/platform/kawalys/-/issues/7?token=x#note_1' }]) };
    expect(byRef(await run(script).result, `${ROOT}#issue/7`).payload['url']).toBe('https://gitlab.com/example-group/platform/kawalys/-/issues/7');
  });

  it('caps a long title and says so', async () => {
    const script = { ...happyScript(), [`${P}/issues`]: ok([{ ...issuesBody[0], title: 'x'.repeat(400) }]) };
    const payload = byRef(await run(script).result, `${ROOT}#issue/7`).payload;
    expect((payload['title'] as string).length).toBe(300);
    expect(payload['textClipped']).toBe(true);
  });
});

describe('failures are recorded, never reported as ok', () => {
  it.each([
    [401, {}, 'denied', 'denied'],
    [403, {}, 'denied', 'denied'],
    [403, { 'ratelimit-remaining': '0' }, 'unknown', 'rate_limited'],
    [429, {}, 'unknown', 'rate_limited'],
    [404, {}, 'denied', 'not_visible'],
    [500, {}, 'unknown', 'unavailable'],
    [503, {}, 'unknown', 'unavailable'],
    [302, {}, 'error', 'unexpected_status'],
    [418, {}, 'error', 'unexpected_status'],
  ])('a project answer of %i %j is one %s/%s record and nothing else is read', async (code, headers, state, reason) => {
    const { transport, result } = run({ [P]: status(code, headers) });
    const items = await result;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ state, sourceRef: ROOT, payload: { kind: 'source_status', endpoint: 'project', reason } });
    expect(transport.calls).toEqual([P]);
    expect(JSON.stringify(items)).not.toContain('Unauthorized');
  });

  it.each([
    [new GitLabTransportFailure('network'), 'unknown', 'network'],
    [new GitLabTransportFailure('timeout'), 'unknown', 'timeout'],
    [new Error('socket hang up at https://gitlab.com/secret'), 'error', 'transport_error'],
  ])('a thrown %p is %s/%s, and the thrown message is not stored', async (err, state, reason) => {
    const items = await run({ [P]: err }).result;
    expect(items).toEqual([expect.objectContaining({ state, payload: { kind: 'source_status', endpoint: 'project', reason } })]);
    expect(JSON.stringify(items)).not.toContain('secret');
  });

  it('refuses a project answer under another path (renamed or transferred): ref_mismatch, nothing else read', async () => {
    const { transport, result } = run({ ...happyScript(), [P]: ok({ ...projectBody, path_with_namespace: 'example-group/moved/kawalys' }) });
    expect(await result).toEqual([expect.objectContaining({ state: 'error', payload: { kind: 'source_status', endpoint: 'project', reason: 'ref_mismatch' } })]);
    expect(transport.calls).toEqual([P]);
  });

  it('refuses a project answer with another id: id_mismatch', async () => {
    const items = await run({ ...happyScript(), [P]: ok({ ...projectBody, id: PROJECT_ID + 1 }) }).result;
    expect(items).toEqual([expect.objectContaining({ state: 'error', payload: { kind: 'source_status', endpoint: 'project', reason: 'id_mismatch' } })]);
  });

  it.each([
    ['not an object', []],
    ['no path', { ...projectBody, path_with_namespace: undefined }],
    ['archived not boolean', { ...projectBody, archived: 'no' }],
    ['unknown visibility', { ...projectBody, visibility: 'secret' }],
    ['numeric default branch', { ...projectBody, default_branch: 5 }],
    ['bad date', { ...projectBody, last_activity_at: 'yesterday' }],
  ])('a malformed project answer (%s) is error/malformed', async (_name, body) => {
    const items = await run({ ...happyScript(), [P]: ok(body) }).result;
    expect(items).toEqual([expect.objectContaining({ state: 'error', payload: { kind: 'source_status', endpoint: 'project', reason: 'malformed' } })]);
  });

  it.each([
    ['another project_id', { ...mergeRequestsBody[0], project_id: 1 }],
    ['a closed item', { ...mergeRequestsBody[0], state: 'merged' }],
    ['no iid', { ...mergeRequestsBody[0], iid: undefined }],
    ['iid zero', { ...mergeRequestsBody[0], iid: 0 }],
    ['a numeric title', { ...mergeRequestsBody[0], title: 1 }],
    ['a bad date', { ...mergeRequestsBody[0], updated_at: 'soon' }],
    ['null', null],
  ])('one bad merge request (%s) fails the whole endpoint, not the others', async (_name, bad) => {
    const items = await run({ ...happyScript(), [`${P}/merge_requests`]: ok([mergeRequestsBody[0], bad]) }).result;
    expect(kinds(items)).toEqual(['project', 'source_status', 'list_page', 'issue', 'pipeline']);
    expect(byRef(items, `${ROOT}#merge_requests`)).toMatchObject({ state: 'error', payload: { endpoint: 'merge_requests', reason: 'malformed' } });
  });

  it('refuses a page longer than requested instead of storing or truncating it', async () => {
    const long = Array.from({ length: PAGE_SIZE + 1 }, (_, n) => ({ ...issuesBody[0], iid: n + 1 }));
    const items = await run({ ...happyScript(), [`${P}/issues`]: ok(long) }).result;
    expect(byRef(items, `${ROOT}#issues`)).toMatchObject({ state: 'error', payload: { reason: 'malformed' } });
    expect(items.some((i) => i.payload['kind'] === 'issue')).toBe(false);
  });

  it('a failing merge request endpoint is isolated from the issues and the pipeline', async () => {
    const items = await run({ ...happyScript(), [`${P}/merge_requests`]: status(403) }).result;
    expect(kinds(items)).toEqual(['project', 'source_status', 'list_page', 'issue', 'pipeline']);
    expect(byRef(items, `${ROOT}#merge_requests`)).toMatchObject({ state: 'denied', payload: { endpoint: 'merge_requests', reason: 'denied' } });
  });

  it('an empty project (no default branch) records the pipeline as unknown without a request', async () => {
    const { transport, result } = run({ ...happyScript(), [P]: ok({ ...projectBody, default_branch: null }) });
    const items = await result;
    expect(items[0]!.payload['defaultBranch']).toBeNull();
    expect(byRef(items, `${ROOT}#pipelines`)).toMatchObject({ state: 'unknown', payload: { kind: 'source_status', endpoint: 'pipelines', reason: 'no_default_branch' } });
    expect(transport.calls.some((c) => c.includes('/pipelines'))).toBe(false);
  });

  it('no pipeline on the default branch is unknown, never ok', async () => {
    const items = await run({ ...happyScript(), [`${P}/pipelines`]: ok([]) }).result;
    expect(byRef(items, `${ROOT}#pipelines`)).toMatchObject({ state: 'unknown', payload: { reason: 'no_pipeline' } });
  });

  it.each([
    ['another ref', [{ ...pipelinesBody[0], ref: 'feature/x' }]],
    ['an unknown status', [{ ...pipelinesBody[0], status: 'green' }]],
    ['a short sha', [{ ...pipelinesBody[0], sha: 'abc' }]],
    ['two pipelines', [pipelinesBody[0], pipelinesBody[0]]],
    ['not a list', { ...pipelinesBody[0] }],
  ])('a malformed pipeline answer (%s) is error/malformed', async (_name, body) => {
    const items = await run({ ...happyScript(), [`${P}/pipelines`]: ok(body) }).result;
    expect(byRef(items, `${ROOT}#pipelines`)).toMatchObject({ state: 'error', payload: { kind: 'source_status', endpoint: 'pipelines', reason: 'malformed' } });
  });

  it('a pipeline that failed is recorded as read (ok) with its own status, never as success', async () => {
    const items = await run({ ...happyScript(), [`${P}/pipelines`]: ok([{ ...pipelinesBody[0], status: 'failed' }]) }).result;
    expect(byRef(items, `${ROOT}#pipelines`)).toMatchObject({ state: 'ok', payload: { kind: 'pipeline', status: 'failed' } });
  });

  it('never yields ok on a status record (exhaustive over every endpoint failing)', async () => {
    for (const code of [401, 403, 404, 429, 500, 418]) {
      for (const endpoint of ['merge_requests', 'issues', 'pipelines']) {
        const items = await run({ ...happyScript(), [`${P}/${endpoint}`]: status(code) }).result;
        const statuses = items.filter((i) => i.payload['kind'] === 'source_status');
        expect(statuses).toHaveLength(1);
        expect(statuses[0]!.state).not.toBe('ok');
      }
    }
  });
});

describe('the project reference is validated before any request', () => {
  it.each([
    ['upper case', 'Example-Group/kawalys'],
    ['no group', 'kawalys'],
    ['empty segment', 'example-group//kawalys'],
    ['dot segment', 'example-group/../kawalys'],
    ['.git suffix', 'example-group/kawalys.git'],
    ['.atom suffix', 'example-group/kawalys.atom'],
    ['query', 'example-group/kawalys?x=1'],
    ['too long', `g/${'a'.repeat(260)}`],
    ['too deep', Array.from({ length: 22 }, () => 'a').join('/')],
  ])('refuses a path with %s', async (_name, path) => {
    expect(isProjectPath(path)).toBe(false);
    const { transport, result } = run(happyScript(), path);
    expect(await result).toEqual([expect.objectContaining({ state: 'error', sourceRef: 'gitlab:invalid-ref', payload: { kind: 'source_status', endpoint: 'project', reason: 'invalid_ref' } })]);
    expect(transport.calls).toEqual([]);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])('refuses project id %p', async (id) => {
    const { transport, result } = run(happyScript(), PROJECT_PATH, id);
    expect((await result)[0]!.payload['reason']).toBe('invalid_ref');
    expect(transport.calls).toEqual([]);
  });

  it.each(['a/b', 'group_x/sub.group/my-project', PROJECT_PATH, Array.from({ length: 21 }, () => 'a').join('/')])('accepts %s', (path) => {
    expect(isProjectPath(path)).toBe(true);
  });
});

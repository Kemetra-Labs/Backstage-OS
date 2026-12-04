// GitLab observation mapper (BACK-201 mock slice, owner decision 2026-12-04: slice 1, mock only). Turns
// read-only GitLab REST v4 answers for ONE project into typed Observations for EvidenceRepository.ingest().
// Nothing stores these yet: `gitlab` is not an allowed source provider (migrations 0003/0005), and no
// transport implementation exists.
//
// Reuse: ADAPT of server/src/connectors/github/github.observer.ts: one source_status record per failed
// endpoint, fixed reason codes, allow-listed fields, one bad item fails its endpoint, a pinned numeric id.
// `clip`/`isClipped` are imported from it, so stored text is sanitized the same way for every provider.
//
// Rules:
// - Every failure becomes a `source_status` Observation with state denied/unknown/error, never ok, and a
//   fixed reason code: GitLab's message text, URLs and thrown messages are never stored.
// - observedAt is the time of the read; the item's own update time is kept as payload.updatedAt.
// - Requests name the project by its immutable numeric id, never its path; the path is checked against the
//   answer, so a renamed, transferred or recreated project is refused (ref_mismatch / id_mismatch).
// - Only allow-listed fields are kept (X04): no descriptions, usernames, emails, avatars or assignees.
// - Pipeline (default branch only): the newest pipeline's own status is payload. A read that succeeded is
//   `ok`; a `success` pipeline is never inferred from anything else, and no pipeline at all is `unknown`.
import type { ObservationInput } from '../../evidence/evidence.repository';
import type { EvidenceState } from '../../evidence/evidence.types';
import { clip, isClipped } from '../github/github.observer';
import { GitLabTransportFailure, type GitLabReadTransport, type GitLabResponse } from './gitlab.transport';

/** The only host links are kept for in this slice. Self-managed GitLab is out of scope. */
export const GITLAB_HOST = 'gitlab.com';
export const PAGE_SIZE = 20;
/** Keeps `gitlab:<path>#merge_request/<iid>` well inside evidence.source_ref's 500 characters. */
export const PROJECT_PATH_MAX = 255;
const SEGMENT = /^[a-z0-9_][a-z0-9_.-]*$/;
/** GitLab allows up to 20 nesting levels: group, subgroups, project. */
const MAX_SEGMENTS = 21;
const TEXT_MAX = 300;
const ITEM_STATE = 'opened';
const PIPELINE_STATUSES = new Set([
  'created',
  'waiting_for_resource',
  'preparing',
  'pending',
  'running',
  'success',
  'failed',
  'canceled',
  'canceling',
  'skipped',
  'manual',
  'scheduled',
]);
const SHA = /^[0-9a-f]{40}$/;

export type Endpoint = 'project' | 'merge_requests' | 'issues' | 'pipelines';
export type StatusReason =
  | 'denied'
  | 'not_visible'
  | 'rate_limited'
  | 'unavailable'
  | 'network'
  | 'timeout'
  | 'unexpected_status'
  | 'transport_error'
  | 'malformed'
  | 'ref_mismatch'
  | 'id_mismatch'
  | 'invalid_ref'
  | 'no_default_branch'
  | 'no_pipeline';

export interface GitLabSource {
  readonly sourceId: string;
  /** Lower-case `group/subgroup/project` (path_with_namespace). */
  readonly projectPath: string;
  /** The immutable numeric GitLab project id; every request uses it, and an answer with another id is refused. */
  readonly projectId: number;
}

/** A lower-case GitLab project path: at least group/project, closed character set, no `.git`/`.atom` suffix. */
export function isProjectPath(path: string): boolean {
  if (path.length > PROJECT_PATH_MAX) return false;
  const segments = path.split('/');
  if (segments.length < 2 || segments.length > MAX_SEGMENTS) return false;
  return segments.every((s) => SEGMENT.test(s) && !s.endsWith('.git') && !s.endsWith('.atom'));
}

type Outcome = { readonly ok: true; readonly body: unknown } | { readonly ok: false; readonly state: EvidenceState; readonly reason: StatusReason };

class Malformed extends Error {}
class RefMismatch extends Error {}
class IdMismatch extends Error {}

/** HTTP status (or thrown failure) to evidence state. Nothing here can produce `ok`. */
function classify(response: GitLabResponse): Outcome {
  const s = response.status;
  if (s >= 200 && s < 300) return { ok: true, body: response.body };
  // GitLab answers a limit with 429; a 403 that says no requests remain is a limit too, not a refusal.
  const limited = s === 403 && response.headers['ratelimit-remaining'] === '0';
  if (s === 429 || limited) return { ok: false, state: 'unknown', reason: 'rate_limited' };
  if (s === 401 || s === 403) return { ok: false, state: 'denied', reason: 'denied' };
  // GitLab answers 404 for a private project the caller cannot see: absent and not permitted look the same.
  if (s === 404) return { ok: false, state: 'denied', reason: 'not_visible' };
  if (s >= 500 && s < 600) return { ok: false, state: 'unknown', reason: 'unavailable' };
  return { ok: false, state: 'error', reason: 'unexpected_status' };
}

async function read(transport: GitLabReadTransport, path: string): Promise<Outcome> {
  try {
    return classify(await transport.get(path));
  } catch (err) {
    if (err instanceof GitLabTransportFailure) return { ok: false, state: 'unknown', reason: err.kind };
    return { ok: false, state: 'error', reason: 'transport_error' };
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function isoDate(v: unknown): string {
  if (typeof v !== 'string') throw new Malformed();
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new Malformed();
  return d.toISOString();
}

const optionalIsoDate = (v: unknown): string | null => (v === null || v === undefined ? null : isoDate(v));

const positiveInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;

/**
 * Keep a GitLab web URL only if it points into this project, rebuilt from its path alone: no credentials,
 * port, query or fragment survive, and the stored value is capped.
 */
function ownUrl(v: unknown, path: string): string | null {
  if (typeof v !== 'string') return null;
  try {
    const u = new URL(v);
    const ok =
      u.protocol === 'https:' &&
      u.hostname === GITLAB_HOST &&
      u.username === '' &&
      u.password === '' &&
      u.port === '' &&
      u.pathname.toLowerCase().startsWith(`/${path}/-/`);
    const url = `https://${GITLAB_HOST}${u.pathname}`;
    return ok && url.length <= TEXT_MAX ? url : null;
  } catch {
    return null;
  }
}

function projectPayload(body: unknown, path: string, projectId: number): Record<string, unknown> {
  if (!isObject(body)) throw new Malformed();
  const { id, path_with_namespace, default_branch, archived, visibility, last_activity_at } = body;
  if (typeof path_with_namespace !== 'string' || typeof archived !== 'boolean' || typeof visibility !== 'string') throw new Malformed();
  if (!['private', 'internal', 'public'].includes(visibility)) throw new Malformed();
  // An empty project has no default branch: GitLab sends null. Anything else that is not a string is malformed.
  if (default_branch !== null && default_branch !== undefined && typeof default_branch !== 'string') throw new Malformed();
  if (path_with_namespace.toLowerCase() !== path) throw new RefMismatch();
  if (id !== projectId) throw new IdMismatch();
  return {
    kind: 'project',
    projectId,
    pathWithNamespace: clip(path_with_namespace),
    defaultBranch: typeof default_branch === 'string' ? clip(default_branch) : null,
    archived,
    visibility,
    lastActivityAt: optionalIsoDate(last_activity_at),
  };
}

/** The fields common to merge requests and issues. An item of another project fails its endpoint. */
function itemBase(kind: 'merge_request' | 'issue', item: unknown, path: string, projectId: number) {
  if (!isObject(item)) throw new Malformed();
  const { iid, project_id, title, state, updated_at, web_url } = item;
  if (!positiveInt(iid) || project_id !== projectId) throw new Malformed();
  if (typeof title !== 'string' || state !== ITEM_STATE) throw new Malformed();
  return { kind, iid, title: clip(title), textClipped: isClipped(title), state, updatedAt: isoDate(updated_at), url: ownUrl(web_url, path) };
}

function mergeRequestPayload(item: unknown, path: string, projectId: number): Record<string, unknown> {
  const base = itemBase('merge_request', item, path, projectId);
  const { draft, sha } = item as Record<string, unknown>;
  // Only a boolean from the provider is evidence; anything else is unknown (null), never "not a draft".
  return { ...base, draft: typeof draft === 'boolean' ? draft : null, headSha: typeof sha === 'string' && SHA.test(sha) ? sha : null };
}

function pipelinePayload(body: unknown, branch: string): Record<string, unknown> | null {
  if (!Array.isArray(body) || body.length > 1) throw new Malformed();
  const p: unknown = body[0];
  if (p === undefined) return null;
  if (!isObject(p)) throw new Malformed();
  const { id, sha, ref, status, updated_at } = p;
  if (!positiveInt(id) || typeof sha !== 'string' || !SHA.test(sha)) throw new Malformed();
  if (typeof status !== 'string' || !PIPELINE_STATUSES.has(status)) throw new Malformed();
  // We asked for the default branch: a pipeline of any other ref is not an answer to that question.
  if (ref !== branch) throw new Malformed();
  return { kind: 'pipeline', ref: clip(branch), pipelineId: id, sha, status, updatedAt: isoDate(updated_at) };
}

/** A page longer than requested is not a page we asked for: it is refused, not truncated. */
function list(body: unknown): unknown[] {
  if (!Array.isArray(body) || body.length > PAGE_SIZE) throw new Malformed();
  return body;
}

type Make = (state: EvidenceState, sourceRef: string, payload: Record<string, unknown>) => ObservationInput;

const statusPayload = (endpoint: Endpoint, reason: StatusReason) => ({ kind: 'source_status', endpoint, reason });

const LISTS = [
  { endpoint: 'merge_requests', segment: 'merge_requests', refPart: 'merge_request', payload: mergeRequestPayload },
  { endpoint: 'issues', segment: 'issues', refPart: 'issue', payload: (i: unknown, p: string, id: number) => itemBase('issue', i, p, id) },
] as const;

/**
 * One list endpoint: a `list_page` record and its items as ok Observations, or exactly one status record. A
 * full page means there may be more, so a reader must not present the item count as the total.
 */
async function observeList(transport: GitLabReadTransport, source: GitLabSource, spec: (typeof LISTS)[number], make: Make): Promise<ObservationInput[]> {
  const root = `gitlab:${source.projectPath}`;
  const statusRef = `${root}#${spec.segment}`;
  const answer = await read(transport, `/projects/${source.projectId}/${spec.segment}?state=opened&order_by=updated_at&sort=desc&per_page=${PAGE_SIZE}`);
  if (!answer.ok) return [make(answer.state, statusRef, statusPayload(spec.endpoint, answer.reason))];
  try {
    const page = list(answer.body);
    const pageRecord = make('ok', statusRef, { kind: 'list_page', endpoint: spec.endpoint, returned: page.length, pageSize: PAGE_SIZE });
    const items = page.map((i) => spec.payload(i, source.projectPath, source.projectId)).map((p) => make('ok', `${root}#${spec.refPart}/${p['iid'] as number}`, p));
    return [pageRecord, ...items];
  } catch {
    // One bad item poisons its endpoint: a partial list would look complete.
    return [make('error', statusRef, statusPayload(spec.endpoint, 'malformed'))];
  }
}

/** The newest pipeline of the default branch, or one status record that is never ok. */
async function observePipeline(transport: GitLabReadTransport, source: GitLabSource, branch: string | null, make: Make): Promise<ObservationInput> {
  const sourceRef = `gitlab:${source.projectPath}#pipelines`;
  if (branch === null) return make('unknown', sourceRef, statusPayload('pipelines', 'no_default_branch'));
  const answer = await read(transport, `/projects/${source.projectId}/pipelines?ref=${encodeURIComponent(branch)}&order_by=id&sort=desc&per_page=1`);
  if (!answer.ok) return make(answer.state, sourceRef, statusPayload('pipelines', answer.reason));
  try {
    const payload = pipelinePayload(answer.body, branch);
    return payload === null ? make('unknown', sourceRef, statusPayload('pipelines', 'no_pipeline')) : make('ok', sourceRef, payload);
  } catch {
    return make('error', sourceRef, statusPayload('pipelines', 'malformed'));
  }
}

/**
 * Observe one GitLab project through a read-only transport: the project, then its open merge requests and
 * issues (one page each), then the newest pipeline of the default branch. Never throws for an upstream
 * failure: every failure is a `source_status` Observation that is never `ok`. A failed project read stops
 * the run; a failed list is isolated from the others.
 */
export async function observeProject(transport: GitLabReadTransport, source: GitLabSource, now: Date): Promise<ObservationInput[]> {
  const at = new Date(now.getTime());
  const make: Make = (state, sourceRef, payload) => ({ sourceId: source.sourceId, type: 'Observation', state, sourceRef, observedAt: at, payload });

  if (!isProjectPath(source.projectPath) || !positiveInt(source.projectId)) {
    return [make('error', 'gitlab:invalid-ref', statusPayload('project', 'invalid_ref'))];
  }
  const root = `gitlab:${source.projectPath}`;

  const project = await read(transport, `/projects/${source.projectId}`);
  if (!project.ok) return [make(project.state, root, statusPayload('project', project.reason))];
  let payload: Record<string, unknown>;
  try {
    payload = projectPayload(project.body, source.projectPath, source.projectId);
  } catch (err) {
    return [make('error', root, statusPayload('project', err instanceof RefMismatch ? 'ref_mismatch' : err instanceof IdMismatch ? 'id_mismatch' : 'malformed'))];
  }

  const out: ObservationInput[] = [make('ok', root, payload)];
  for (const spec of LISTS) out.push(...(await observeList(transport, source, spec, make)));
  // The branch name read from the project answer, before clipping, is what the pipeline query must name.
  const rawBranch = (project.body as Record<string, unknown>)['default_branch'];
  out.push(await observePipeline(transport, source, typeof rawBranch === 'string' ? rawBranch : null, make));
  return out;
}

// GitHub observation mapper (BACK-52 mock slice). Turns read-only GitHub REST answers for ONE
// repository into typed Observations for EvidenceRepository.ingest(). Kawalys-owned BUILD; the
// error classes adapt the Retail Tower pattern noted in github.transport.ts.
//
// Rules:
// - Every failure becomes a `source_status` Observation with state denied/unknown/error, never ok,
//   and a fixed reason code: GitHub's message text, URLs and thrown messages are never stored.
// - observedAt is the time of the read; the item's own update time is kept as payload.updatedAt.
//   A status record is therefore "fresh" too: readers must let `state` win over freshness.
// - Only allow-listed fields are kept (X04): no bodies, logins, emails, avatars or descriptions.
// - BACK-143: for each open PR of the page the observer also reads the head commit's check runs and the PR's reviews, and stores
//   COUNTS only (no check names, no reviewer logins). A failure of one detail read is its own `pr_detail_status` row: it never
//   touches the list's state and is never `ok`. A denied or rate-limited detail read ends that detail kind for the rest of the
//   run (the remaining PRs are `not_attempted`), so a missing permission costs one request, not forty.
// - BACK-204 H1: for each CONFIGURED deployment environment (none by default) the observer reads GitHub deployment records and
//   their statuses. "Deployed" comes only from a deployment whose latest status is `success`. A passing check, a merged PR or a
//   deployment that is queued, in progress, failed or inactive never counts as deployed, and no deployment is ever inferred.
import type { ObservationInput } from '../../evidence/evidence.repository';
import type { EvidenceState } from '../../evidence/evidence.types';
import { GitHubTokenError, GitHubTransportFailure, type GitHubReadTransport, type GitHubResponse } from './github.transport';

/** Stored lower-case `owner/repo` (migrations/0003 lower-cases external_ref). No dots-only repo names. */
export const REPO_REF = /^[a-z0-9](?:[a-z0-9-]{0,38})\/(?!\.{1,2}$)[a-z0-9._-]{1,100}$/;

export const PAGE_SIZE = 20;
/** BACK-143: one page of check runs / reviews per pull request. A full page (or total_count above it) is a lower bound, never the whole. */
export const DETAIL_PAGE_SIZE = 100;
const TITLE_MAX = 300;
const ITEM_STATES = new Set(['open', 'closed']);

/** BACK-204: deployments listed per environment, newest first. More than this many attempts without a success is "unknown". */
export const DEPLOYMENT_PAGE_SIZE = 10;
/** BACK-204: status reads per environment while looking for the current successful deployment (bounds requests per run). */
export const DEPLOYMENT_STATUS_READS = 3;

export type Endpoint = 'repository' | 'pull_requests' | 'issues';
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
  | 'not_attempted'
  | 'no_head_commit'
  | 'no_deployment'
  | 'no_successful_deployment';

export interface GitHubSource {
  readonly sourceId: string;
  /** owner/repo as stored on the source row. */
  readonly externalRef: string;
  /** The immutable numeric repository id pinned in the approved identity (BACK-52 Q); a body with another id is refused. */
  readonly repositoryId: number;
  /** BACK-204: deployment environments to read (validated aws-lab / release-* names). Absent or empty: no deployment read. */
  readonly deploymentEnvironments?: readonly string[];
}

type Outcome = { readonly ok: true; readonly body: unknown } | { readonly ok: false; readonly state: EvidenceState; readonly reason: StatusReason };

class Malformed extends Error {}
class RefMismatch extends Error {}
class IdMismatch extends Error {}

/** HTTP status (or thrown failure) to evidence state. Nothing here can produce `ok`. */
function classify(response: GitHubResponse): Outcome {
  const s = response.status;
  if (s >= 200 && s < 300) return { ok: true, body: response.body };
  // Primary limit: 403 with x-ratelimit-remaining 0. Secondary limit: 403 with retry-after.
  const limited = s === 403 && (response.headers['x-ratelimit-remaining'] === '0' || response.headers['retry-after'] !== undefined);
  if (s === 429 || limited) return { ok: false, state: 'unknown', reason: 'rate_limited' };
  if (s === 401 || s === 403) return { ok: false, state: 'denied', reason: 'denied' };
  // Absent and not permitted look the same on GitHub; we do not try to tell them apart.
  if (s === 404) return { ok: false, state: 'denied', reason: 'not_visible' };
  if (s >= 500 && s < 600) return { ok: false, state: 'unknown', reason: 'unavailable' };
  return { ok: false, state: 'error', reason: 'unexpected_status' };
}

async function read(transport: GitHubReadTransport, path: string): Promise<Outcome> {
  try {
    return classify(await transport.get(path));
  } catch (err) {
    if (err instanceof GitHubTransportFailure) return { ok: false, state: 'unknown', reason: err.kind };
    // No token: the App or installation was refused, or GitHub's token endpoint was unreachable. Never ok.
    if (err instanceof GitHubTokenError) {
      return err.kind === 'denied' ? { ok: false, state: 'denied', reason: 'denied' } : { ok: false, state: 'unknown', reason: 'unavailable' };
    }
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

function optionalIsoDate(v: unknown): string | null {
  return v === null || v === undefined ? null : isoDate(v);
}

/**
 * Text safe for PostgreSQL jsonb: no NUL, no unpaired surrogate (replaced by U+FFFD), cut on whole
 * code points so a cut can never split an emoji. jsonb rejects either, and ingest() is all-or-nothing.
 */
/** The code points that `clip` keeps from: NUL removed, unpaired surrogates replaced. */
function sanitized(s: string): string[] {
  return Array.from((s.replaceAll(String.fromCharCode(0), '') as unknown as { toWellFormed(): string }).toWellFormed());
}

/**
 * True when `clip` cuts `s`, computed from the same sanitized code points as the stored text (COG-08
 * reviews 4 and 5): a parser must not read an identifier across the cut.
 */
export const isClipped = (s: string, max = TITLE_MAX): boolean => sanitized(s).length > max;

export function clip(s: string, max = TITLE_MAX): string {
  return sanitized(s).slice(0, max).join('');
}

/**
 * Keep a GitHub web URL only if it points into this repository, rebuilt from its path alone: no
 * credentials, port, query or fragment survive, and the stored value is capped.
 */
function ownUrl(v: unknown, ref: string): string | null {
  if (typeof v !== 'string') return null;
  try {
    const u = new URL(v);
    const ok =
      u.protocol === 'https:' &&
      u.hostname === 'github.com' &&
      u.username === '' &&
      u.password === '' &&
      u.port === '' &&
      u.pathname.toLowerCase().startsWith(`/${ref}/`);
    const url = `https://github.com${u.pathname}`;
    return ok && url.length <= TITLE_MAX ? url : null;
  } catch {
    return null;
  }
}

function repositoryPayload(body: unknown, ref: string, repositoryId: number): Record<string, unknown> {
  if (!isObject(body)) throw new Malformed();
  const { id, full_name, default_branch, archived, private: isPrivate, pushed_at } = body;
  if (typeof full_name !== 'string' || typeof default_branch !== 'string' || typeof archived !== 'boolean' || typeof isPrivate !== 'boolean') {
    throw new Malformed();
  }
  // A renamed or redirected repository must not be stored under this source.
  if (full_name.toLowerCase() !== ref) throw new RefMismatch();
  // The name now points at another repository (deleted and recreated, or transferred): the pinned id is the proof.
  if (typeof id !== 'number' || id !== repositoryId) throw new IdMismatch();
  return {
    kind: 'repository',
    repositoryId,
    fullName: clip(full_name),
    defaultBranch: clip(default_branch),
    archived,
    private: isPrivate,
    pushedAt: optionalIsoDate(pushed_at),
  };
}

function itemPayload(kind: 'pull_request' | 'issue', item: unknown, ref: string): Record<string, unknown> {
  if (!isObject(item)) throw new Malformed();
  const { number, title, state, updated_at, html_url, draft, head } = item;
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) throw new Malformed();
  if (typeof title !== 'string' || typeof state !== 'string' || !ITEM_STATES.has(state)) throw new Malformed();
  // `textClipped` is always stated, so a row with no flag is recognisably older than the flag (COG-08 review 5).
  const base = { kind, number, title: clip(title), textClipped: isClipped(title), state };
  const tail = { updatedAt: isoDate(updated_at), url: ownUrl(html_url, ref) };
  // Only a boolean from the provider is evidence; anything else stays unknown (null), never "not a draft"
  // (COG-08 second review: a missing flag made a task that needed an open PR look ready).
  return kind === 'pull_request' ? { ...base, draft: typeof draft === 'boolean' ? draft : null, headSha: headSha(head), ...tail } : { ...base, ...tail };
}

const SHA = /^[0-9a-f]{40}$/;

/** The PR's head commit id, only when it is a full lower-case sha1; anything else is unknown (null), so no check read is attempted. */
function headSha(head: unknown): string | null {
  const sha = isObject(head) ? head['sha'] : undefined;
  return typeof sha === 'string' && SHA.test(sha) ? sha : null;
}

/** A page longer than requested is not a page we asked for: it is refused, not truncated. */
function list(body: unknown): unknown[] {
  if (!Array.isArray(body) || body.length > PAGE_SIZE) throw new Malformed();
  return body;
}

type Make = (state: EvidenceState, sourceRef: string, payload: Record<string, unknown>) => ObservationInput;

const statusPayload = (endpoint: Endpoint, reason: StatusReason) => ({ kind: 'source_status', endpoint, reason });

const LISTS: readonly { endpoint: Endpoint; kind: 'pull_request' | 'issue'; segment: string; refPart: string }[] = [
  { endpoint: 'pull_requests', kind: 'pull_request', segment: 'pulls', refPart: 'pull' },
  { endpoint: 'issues', kind: 'issue', segment: 'issues', refPart: 'issue' },
];

/**
 * One list endpoint: a `list_page` record and its items as ok Observations, or exactly one status
 * record. The page record says how many entries GitHub returned against the page size: a full page
 * means there may be more, so a reader must not present the item count as the total.
 */
async function observeList(transport: GitHubReadTransport, ref: string, spec: (typeof LISTS)[number], make: Make): Promise<ObservationInput[]> {
  const root = `github:${ref}`;
  const statusRef = `${root}#${spec.segment}`;
  const answer = await read(transport, `/repos/${ref}/${spec.segment}?state=open&sort=updated&direction=desc&per_page=${PAGE_SIZE}`);
  if (!answer.ok) return [make(answer.state, statusRef, statusPayload(spec.endpoint, answer.reason))];
  try {
    const page = list(answer.body);
    // The issues endpoint also lists pull requests; they are observed through /pulls.
    const items = page.filter((i) => !(spec.kind === 'issue' && isObject(i) && 'pull_request' in i));
    const pageRecord = make('ok', statusRef, { kind: 'list_page', endpoint: spec.endpoint, returned: page.length, pageSize: PAGE_SIZE });
    const itemRecords = items.map((i) => itemPayload(spec.kind, i, ref)).map((p) => make('ok', `${root}#${spec.refPart}/${p['number'] as number}`, p));
    return [pageRecord, ...itemRecords];
  } catch {
    // One bad item poisons its endpoint: a partial list would look complete.
    return [make('error', statusRef, statusPayload(spec.endpoint, 'malformed'))];
  }
}


// ---- BACK-143: check runs and reviews of the page's pull requests ---------------------------------

type DetailPart = 'checks' | 'reviews';

const detailStatus = (part: DetailPart, number: number, reason: StatusReason) => ({ kind: 'pr_detail_status', part, number, reason });

/** A failure of these kinds ends that detail kind for the rest of the run (no retry): the source refused, limited or is down. */
const HALTING: ReadonlySet<StatusReason> = new Set(['denied', 'not_visible', 'rate_limited', 'unavailable', 'network', 'timeout', 'transport_error']);

const CHECK_FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
const CHECK_SKIPPED = new Set(['skipped', 'neutral']);

/**
 * A commit's check runs as counts. Every run lands in exactly one bucket, and only `completed` + `success` is `passed`: queued,
 * in-progress and waiting runs are `pending`; skipped and neutral are `skipped`; an unknown status or conclusion is `other`.
 * `complete` is false when GitHub holds more runs than this page returned (a lower bound, never the whole).
 */
function checksPayload(body: unknown, number: number, sha: string): Record<string, unknown> {
  if (!isObject(body)) throw new Malformed();
  const total = body['total_count'];
  const runs = body['check_runs'];
  if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0 || !Array.isArray(runs) || runs.length > DETAIL_PAGE_SIZE || runs.length > total) {
    throw new Malformed();
  }
  const n = { passed: 0, failed: 0, pending: 0, skipped: 0, cancelled: 0, other: 0 };
  let latest: number | null = null;
  for (const run of runs) {
    if (!isObject(run) || typeof run['status'] !== 'string') throw new Malformed();
    const conclusion = run['conclusion'];
    if (conclusion !== null && conclusion !== undefined && typeof conclusion !== 'string') throw new Malformed();
    if (run['status'] !== 'completed') n.pending += 1;
    else if (conclusion === 'success') n.passed += 1;
    else if (typeof conclusion === 'string' && CHECK_FAILED.has(conclusion)) n.failed += 1;
    else if (typeof conclusion === 'string' && CHECK_SKIPPED.has(conclusion)) n.skipped += 1;
    else if (conclusion === 'cancelled') n.cancelled += 1;
    else n.other += 1;
    const done = optionalIsoDate(run['completed_at']);
    if (done !== null) latest = Math.max(latest ?? 0, Date.parse(done));
  }
  return {
    kind: 'pr_checks',
    number,
    headSha: sha,
    total,
    returned: runs.length,
    complete: runs.length === total,
    ...n,
    latestCompletedAt: latest === null ? null : new Date(latest).toISOString(),
  };
}

const REVIEW_VERDICTS = new Set(['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED']);
const REVIEW_STATES = new Set([...REVIEW_VERDICTS, 'COMMENTED', 'PENDING']);

/**
 * A pull request's reviews as counts of the latest verdict per reviewer (GitHub's own rule: a later comment does not undo an earlier
 * approval or change request; a dismissal does). No reviewer identity is stored. `outdated` counts the standing verdicts that were
 * given on a commit other than the head (null when the head is unknown). `complete` is false for a full page: the list is
 * chronological, so a newer review may be on a page that was not read.
 */
function reviewsPayload(body: unknown, number: number, sha: string | null): Record<string, unknown> {
  if (!Array.isArray(body) || body.length > DETAIL_PAGE_SIZE) throw new Malformed();
  const reviewers = new Map<string, { verdict: string | null; at: number; commit: string | null; commented: boolean }>();
  let latest: number | null = null;
  body.forEach((review, index) => {
    if (!isObject(review) || typeof review['state'] !== 'string' || !REVIEW_STATES.has(review['state'])) throw new Malformed();
    const state = review['state'];
    // A pending review is the reader's own unsubmitted draft: not a review anyone has given.
    if (state === 'PENDING') return;
    const submitted = isoDate(review['submitted_at']);
    const at = Date.parse(submitted);
    latest = Math.max(latest ?? 0, at);
    const user = review['user'];
    const key = isObject(user) && typeof user['id'] === 'number' && Number.isSafeInteger(user['id']) ? `u${user['id']}` : `anon${index}`;
    const entry = reviewers.get(key) ?? { verdict: null, at: 0, commit: null, commented: false };
    if (state === 'COMMENTED') entry.commented = true;
    else if (REVIEW_VERDICTS.has(state) && at >= entry.at) {
      entry.verdict = state;
      entry.at = at;
      entry.commit = typeof review['commit_id'] === 'string' ? review['commit_id'] : null;
    }
    reviewers.set(key, entry);
  });
  const all = [...reviewers.values()];
  const standing = all.filter((r) => r.verdict === 'APPROVED' || r.verdict === 'CHANGES_REQUESTED');
  return {
    kind: 'pr_reviews',
    number,
    headSha: sha,
    returned: body.length,
    complete: body.length < DETAIL_PAGE_SIZE,
    approved: all.filter((r) => r.verdict === 'APPROVED').length,
    changesRequested: all.filter((r) => r.verdict === 'CHANGES_REQUESTED').length,
    dismissed: all.filter((r) => r.verdict === 'DISMISSED').length,
    commented: all.filter((r) => r.verdict === null && r.commented).length,
    outdated: sha === null ? null : standing.filter((r) => r.commit !== sha).length,
    latestSubmittedAt: latest === null ? null : new Date(latest).toISOString(),
  };
}

/**
 * Checks and reviews of each pull request the page returned, one request each, sequentially: at most 2 x PAGE_SIZE requests, no
 * retry. Every PR gets exactly one record per part: counts (`ok`) or a `pr_detail_status` that is never ok.
 */
async function observeDetails(transport: GitHubReadTransport, ref: string, prs: readonly { number: number; headSha: string | null }[], make: Make): Promise<ObservationInput[]> {
  const out: ObservationInput[] = [];
  const halted: Record<DetailPart, boolean> = { checks: false, reviews: false };
  for (const pr of prs) {
    for (const part of ['checks', 'reviews'] as const) {
      const sourceRef = `github:${ref}#pull/${pr.number}/${part}`;
      const fail = (state: EvidenceState, reason: StatusReason) => make(state, sourceRef, detailStatus(part, pr.number, reason));
      if (part === 'checks' && pr.headSha === null) {
        out.push(fail('unknown', 'no_head_commit'));
        continue;
      }
      if (halted[part]) {
        out.push(fail('unknown', 'not_attempted'));
        continue;
      }
      const path = part === 'checks' ? `/repos/${ref}/commits/${pr.headSha}/check-runs?per_page=${DETAIL_PAGE_SIZE}` : `/repos/${ref}/pulls/${pr.number}/reviews?per_page=${DETAIL_PAGE_SIZE}`;
      const answer = await read(transport, path);
      if (!answer.ok) {
        if (HALTING.has(answer.reason)) halted[part] = true;
        out.push(fail(answer.state, answer.reason));
        continue;
      }
      try {
        out.push(make('ok', sourceRef, part === 'checks' ? checksPayload(answer.body, pr.number, pr.headSha!) : reviewsPayload(answer.body, pr.number, pr.headSha)));
      } catch {
        out.push(fail('error', 'malformed'));
      }
    }
  }
  return out;
}

// ---- BACK-204 H1: what is deployed, from GitHub deployment records ---------------------------------

const DEPLOYMENT_STATES = new Set(['error', 'failure', 'inactive', 'in_progress', 'queued', 'pending', 'success', 'waiting']);

const deploymentStatus = (environment: string, reason: StatusReason, extra: Record<string, unknown> = {}) => ({ kind: 'deployment_status', environment, reason, ...extra });

interface DeploymentRecord {
  readonly id: number;
  readonly sha: string;
  readonly ref: string;
  readonly createdAt: string;
}

/** One deployment of the list, kept only when it belongs to the environment that was asked for. */
function deploymentItem(item: unknown, environment: string): DeploymentRecord {
  if (!isObject(item)) throw new Malformed();
  const { id, sha, ref, environment: env, created_at } = item;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) throw new Malformed();
  if (typeof sha !== 'string' || !SHA.test(sha) || typeof ref !== 'string' || env !== environment) throw new Malformed();
  return { id, sha, ref: clip(ref), createdAt: isoDate(created_at) };
}

/** The latest status of one deployment (GitHub lists statuses newest first), or null when it has none yet. */
function latestStatus(body: unknown): { state: string; at: string } | null {
  if (!Array.isArray(body) || body.length > 1) throw new Malformed();
  const first: unknown = body[0];
  if (first === undefined) return null;
  if (!isObject(first) || typeof first['state'] !== 'string' || !DEPLOYMENT_STATES.has(first['state'])) throw new Malformed();
  return { state: first['state'], at: isoDate(first['created_at']) };
}

/**
 * One record per configured environment. `deployment` (ok) names the newest deployment whose latest status is `success`, plus
 * the newest attempt when that is a different deployment (so a newer failed or running deploy is visible, never hidden). Every
 * other outcome is a `deployment_status` that is never ok: none listed, no success among the first DEPLOYMENT_STATUS_READS
 * attempts, or a failed read. A refused, limited or unreachable read ends deployments for the rest of the run (`not_attempted`).
 */
async function observeDeployments(transport: GitHubReadTransport, ref: string, environments: readonly string[], make: Make): Promise<ObservationInput[]> {
  const out: ObservationInput[] = [];
  let halted = false;
  for (const environment of environments) {
    const sourceRef = `github:${ref}#deployments/${environment}`;
    const fail = (state: EvidenceState, reason: StatusReason, extra?: Record<string, unknown>) => make(state, sourceRef, deploymentStatus(environment, reason, extra));
    if (halted) {
      out.push(fail('unknown', 'not_attempted'));
      continue;
    }
    const listed = await read(transport, `/repos/${ref}/deployments?environment=${encodeURIComponent(environment)}&per_page=${DEPLOYMENT_PAGE_SIZE}`);
    if (!listed.ok) {
      if (HALTING.has(listed.reason)) halted = true;
      out.push(fail(listed.state, listed.reason));
      continue;
    }
    let deployments: DeploymentRecord[];
    try {
      if (!Array.isArray(listed.body) || listed.body.length > DEPLOYMENT_PAGE_SIZE) throw new Malformed();
      deployments = listed.body.map((d) => deploymentItem(d, environment));
    } catch {
      out.push(fail('error', 'malformed'));
      continue;
    }
    const newest = deployments[0];
    if (newest === undefined) {
      out.push(fail('unknown', 'no_deployment'));
      continue;
    }
    let newestState: string | null = null;
    let current: { deployment: DeploymentRecord; at: string } | undefined;
    let failure: { state: EvidenceState; reason: StatusReason } | undefined;
    for (const deployment of deployments.slice(0, DEPLOYMENT_STATUS_READS)) {
      const answer = await read(transport, `/repos/${ref}/deployments/${deployment.id}/statuses?per_page=1`);
      if (!answer.ok) {
        if (HALTING.has(answer.reason)) halted = true;
        failure = { state: answer.state, reason: answer.reason };
        break;
      }
      let status: { state: string; at: string } | null;
      try {
        status = latestStatus(answer.body);
      } catch {
        failure = { state: 'error', reason: 'malformed' };
        break;
      }
      if (deployment === newest) newestState = status?.state ?? null;
      if (status?.state === 'success') {
        current = { deployment, at: status.at };
        break;
      }
    }
    if (failure !== undefined) {
      out.push(fail(failure.state, failure.reason));
      continue;
    }
    const newestAttempt = { deploymentId: newest.id, sha: newest.sha, createdAt: newest.createdAt, state: newestState };
    if (current === undefined) {
      out.push(fail('unknown', 'no_successful_deployment', { newestAttempt, listed: deployments.length }));
      continue;
    }
    const d = current.deployment;
    out.push(
      make('ok', sourceRef, {
        kind: 'deployment',
        environment,
        deploymentId: d.id,
        sha: d.sha,
        ref: d.ref,
        createdAt: d.createdAt,
        succeededAt: current.at,
        newestAttempt: d === newest ? null : newestAttempt,
      }),
    );
  }
  return out;
}

/**
 * Observe one GitHub repository through a read-only transport: the repository, then its open pull
 * requests and issues (one page each), then the check runs and reviews of those pull requests (BACK-143), then the configured
 * deployment environments (BACK-204; none by default). Never throws for an upstream failure: every failure is a
 * `source_status` Observation that is never `ok`. A failed repository read stops the run; a failed
 * list is isolated from the other list. The result is ready for EvidenceRepository.ingest().
 */
export async function observeRepository(transport: GitHubReadTransport, source: GitHubSource, now: Date): Promise<ObservationInput[]> {
  const at = new Date(now.getTime());
  const make: Make = (state, sourceRef, payload) => ({ sourceId: source.sourceId, type: 'Observation', state, sourceRef, observedAt: at, payload });

  const ref = source.externalRef;
  if (!REPO_REF.test(ref)) return [make('error', 'github:invalid-ref', statusPayload('repository', 'invalid_ref'))];
  const root = `github:${ref}`;

  const repo = await read(transport, `/repos/${ref}`);
  if (!repo.ok) return [make(repo.state, root, statusPayload('repository', repo.reason))];
  let repoPayload: Record<string, unknown>;
  try {
    repoPayload = repositoryPayload(repo.body, ref, source.repositoryId);
  } catch (err) {
    return [make('error', root, statusPayload('repository', err instanceof RefMismatch ? 'ref_mismatch' : err instanceof IdMismatch ? 'id_mismatch' : 'malformed'))];
  }

  const out: ObservationInput[] = [make('ok', root, repoPayload)];
  for (const spec of LISTS) {
    const records = await observeList(transport, ref, spec, make);
    out.push(...records);
    if (spec.kind === 'pull_request') {
      const prs = records.flatMap((r) => (r.payload['kind'] === 'pull_request' ? [{ number: r.payload['number'] as number, headSha: r.payload['headSha'] as string | null }] : []));
      out.push(...(await observeDetails(transport, ref, prs, make)));
    }
  }
  out.push(...(await observeDeployments(transport, ref, source.deploymentEnvironments ?? [], make)));
  return out;
}

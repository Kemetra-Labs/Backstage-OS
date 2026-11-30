// Jira observation mapper (BACK-53 mock slice). Turns read-only Jira Cloud REST answers for the
// configured project keys into typed Observations for EvidenceRepository.ingest().
//
// Reuse: ADAPT of server/src/connectors/github/github.observer.ts (76a9a13): one source_status record
// per failed endpoint, fixed reason codes, allow-listed fields, one bad item fails its endpoint.
//
// Rules:
// - Every failure becomes a `source_status` Observation with state denied/unknown/error, never ok.
//   Jira's error text, URLs and thrown messages are never stored.
// - An answer whose `date` header is older than the TTL yields `stale` items, never `ok`.
// - observedAt is the time of the read; the issue's own update time is payload.updatedAt.
// - Only key, summary, status category, update time and declared blockers are kept (X04): no
//   description, comments, assignee, reporter, emails or account ids, and nothing of a linked issue
//   but its key.
// - Blockers (BACK-156 C1): the keys of inward *Blocks* links ("this issue is blocked by X"), sorted and
//   de-duplicated, at most MAX_BLOCKERS, with `linksClipped` when more were declared. Other link types
//   are ignored. A malformed Blocks link, or a missing link list, fails the project: dropping a
//   blocker could make a blocked task look ready. A blocker from another project is kept as declared.
// - Plan label (BACK-156, owner decision 2026-11-30): a source may name one Jira label; then only labelled issues are
//   read. It is validated (PLAN_LABEL) before any request; an invalid one is refused, never dropped silently.
// - A link is built only on the configured site, and only when it is https://<name>.atlassian.net.
import type { ObservationInput } from '../../evidence/evidence.repository';
import {
  clip,
  isClipped,
  DEFAULT_TTL_MS,
  isObject,
  isoDate,
  list,
  Malformed,
  PAGE_SIZE,
  read,
  RefMismatch,
  siteBase,
  validKeys,
  validTtl,
  type Make,
  type StatusReason,
} from '../atlassian/atlassian.read';
import type { JiraReadTransport } from './jira.transport';

/** Jira project key as configured (upper case, 2-10 characters). */
export const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,9}$/;
const ISSUE_NUMBER = /^[1-9][0-9]{0,9}$/;
/** Jira's three status categories. Anything else (including Jira's own "undefined") is refused. */
export const STATUS_CATEGORIES = new Set(['new', 'indeterminate', 'done']);

export interface JiraSource {
  readonly sourceId: string;
  /** The configured site, e.g. `https://example.atlassian.net`. Used for links only. */
  readonly site: string;
  readonly projectKeys: readonly string[];
  /**
   * BACK-156 scope narrowing (owner decision 2026-11-30): when set, only issues carrying this Jira label are read, so a plan
   * scope of at most PAGE_SIZE issues is read whole on every poll. Lower-case letters, digits, `-` and `_` only.
   */
  readonly planLabel?: string;
}

/** A Jira label the connector will put into JQL: a closed character set, so it can only ever be a quoted literal. */
export const PLAN_LABEL = /^[a-z0-9][a-z0-9_-]{0,49}$/;

export interface ObserveOptions {
  readonly ttlMs?: number;
}

const statusPayload = (reason: StatusReason, project?: string) =>
  project === undefined ? { kind: 'source_status', endpoint: 'issues', reason } : { kind: 'source_status', endpoint: 'issues', project, reason };

/** Both key and label are validated by the caller (PROJECT_KEY, PLAN_LABEL) before any path is built. */
export const searchPath = (key: string, planLabel?: string) => {
  const label = planLabel === undefined ? '' : ` AND labels = "${planLabel}"`;
  return `/rest/api/3/search/jql?jql=${encodeURIComponent(`project = "${key}"${label} ORDER BY updated DESC`)}&maxResults=${PAGE_SIZE}&fields=summary,status,updated,issuelinks`;
};

/** Most blockers kept per issue (the reasoning engine's MAX_REQUIREMENTS). More set `linksClipped`. */
export const MAX_BLOCKERS = 20;
/** Jira's default link type for "blocks / is blocked by". Only this type is a declared dependency. */
export const BLOCKS_LINK_TYPE = 'Blocks';
const ISSUE_KEY = /^([A-Z][A-Z0-9_]{1,9})-([1-9][0-9]{0,9})$/;

const isIssueKey = (v: unknown): v is string => typeof v === 'string' && v.length <= 32 && ISSUE_KEY.test(v);

/** Project key in code-unit order, then issue number in numeric order: BACK-2 before BACK-10. */
function byIssueKey(a: string, b: string): number {
  const [, pa, na] = ISSUE_KEY.exec(a)!;
  const [, pb, nb] = ISSUE_KEY.exec(b)!;
  if (pa !== pb) return pa! < pb! ? -1 : 1;
  return Number(na) - Number(nb);
}

/** The keys this issue is blocked by, from its `issuelinks`. Throws Malformed rather than drop a blocker. */
function blockersOf(links: unknown, self: string): { blockedBy: string[]; linksClipped: boolean } {
  if (!Array.isArray(links)) throw new Malformed();
  const keys = new Set<string>();
  for (const link of links) {
    if (!isObject(link) || !isObject(link['type']) || typeof link['type']['name'] !== 'string') throw new Malformed();
    if (link['type']['name'] !== BLOCKS_LINK_TYPE) continue;
    const inward = link['inwardIssue'];
    const outward = link['outwardIssue'];
    if ((inward === undefined) === (outward === undefined)) throw new Malformed();
    const other = inward ?? outward;
    if (!isObject(other) || !isIssueKey(other['key'])) throw new Malformed();
    if (inward === undefined) continue; // "this issue blocks X": a dependency of X, not of this issue.
    if (other['key'] === self) throw new Malformed();
    keys.add(other['key']);
  }
  const sorted = [...keys].sort(byIssueKey);
  return { blockedBy: sorted.slice(0, MAX_BLOCKERS), linksClipped: sorted.length > MAX_BLOCKERS };
}

function issuePayload(item: unknown, projectKey: string, base: string | null): Record<string, unknown> {
  if (!isObject(item) || !isObject(item['fields'])) throw new Malformed();
  const { key } = item;
  const { summary, status, updated, issuelinks } = item['fields'];
  if (typeof key !== 'string' || key.length > 32) throw new Malformed();
  const dash = key.lastIndexOf('-');
  if (dash < 1 || !ISSUE_NUMBER.test(key.slice(dash + 1))) throw new Malformed();
  // An issue from another project must not be stored under this one (a moved issue, a wrong answer).
  if (key.slice(0, dash) !== projectKey) throw new RefMismatch();
  if (typeof summary !== 'string') throw new Malformed();
  const category = isObject(status) && isObject(status['statusCategory']) ? status['statusCategory']['key'] : undefined;
  if (typeof category !== 'string' || !STATUS_CATEGORIES.has(category)) throw new Malformed();
  const { blockedBy, linksClipped } = blockersOf(issuelinks, key);
  return {
    kind: 'jira_issue',
    key,
    summary: clip(summary),
    textClipped: isClipped(summary),
    statusCategory: category,
    updatedAt: isoDate(updated),
    url: base === null ? null : `${base}/browse/${key}`,
    blockedBy,
    linksClipped,
  };
}

async function observeProject(
  transport: JiraReadTransport,
  key: string,
  base: string | null,
  now: Date,
  ttlMs: number,
  make: Make,
  planLabel: string | undefined,
): Promise<ObservationInput[]> {
  const root = `jira:${key}`;
  const answer = await read(transport, searchPath(key, planLabel), now, ttlMs);
  if (!answer.ok) return [make(answer.state, root, statusPayload(answer.reason, key))];
  try {
    const payloads = list(answer.body, 'issues').map((i) => issuePayload(i, key, base));
    if (new Set(payloads.map((p) => p['key'])).size !== payloads.length) throw new Malformed();
    const state = answer.fresh ? 'ok' : 'stale';
    return payloads.map((p) => make(state, `${root}#issue/${p['key'] as string}`, p));
  } catch (err) {
    // One bad issue poisons its project: a partial list would look complete.
    return [make('error', root, statusPayload(err instanceof RefMismatch ? 'ref_mismatch' : 'malformed', key))];
  }
}

/**
 * Observe the configured Jira projects through a read-only transport: up to 20 most recently updated
 * issues each. Never throws for an upstream failure: every failure is a `source_status` Observation
 * that is never `ok`, isolated to its project. Invalid project keys make no request at all.
 */
export async function observeJiraProjects(
  transport: JiraReadTransport,
  source: JiraSource,
  now: Date,
  options: ObserveOptions = {},
): Promise<ObservationInput[]> {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  validTtl(ttlMs);
  const at = new Date(now.getTime());
  const make: Make = (state, sourceRef, payload) => ({ sourceId: source.sourceId, type: 'Observation', state, sourceRef, observedAt: at, payload });

  if (!validKeys(source.projectKeys, PROJECT_KEY)) return [make('error', 'jira:invalid-ref', statusPayload('invalid_ref'))];
  // A present but invalid label is refused like an invalid key: no request, never a silent fall back to the whole project.
  const label: unknown = (source as { planLabel?: unknown }).planLabel;
  if ('planLabel' in source && (typeof label !== 'string' || !PLAN_LABEL.test(label))) return [make('error', 'jira:invalid-ref', statusPayload('invalid_ref'))];
  const planLabel = typeof label === 'string' ? label : undefined;
  const base = siteBase(source.site);
  const out: ObservationInput[] = [];
  for (const key of source.projectKeys) out.push(...(await observeProject(transport, key, base, at, ttlMs, make, planLabel)));
  return out;
}

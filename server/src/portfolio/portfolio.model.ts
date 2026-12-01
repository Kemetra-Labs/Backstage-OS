// Portfolio read model (BACK-49 slice 2). Pure functions over ONE read batch per source: the rows
// that one observeRepository() run stored together (one ingest transaction, one received_at).
// States are facts, never derived as healthy: no read is `unknown` / `never_read`, a failed read
// shows its failure, and `ok` needs every part of the latest read to be ok. The server does not
// compute `stale`: it returns lastReadAt, and the client applies freshness with `state` winning.
import type { Endpoint } from '../connectors/github/github.observer';
import { worstState, type EvidenceState } from '../evidence/evidence.types';

export { worstState };

export interface SourceRef {
  readonly id: string;
  readonly provider: string;
  readonly externalRef: string;
}

export interface ProjectRef {
  readonly id: string;
  readonly key: string;
  readonly name: string;
}

/** One stored Observation of a read batch, as the portfolio query returns it. */
export interface BatchRow {
  readonly id: string;
  readonly state: EvidenceState;
  readonly sourceRef: string;
  readonly observedAt: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

/** Reasons the read model adds to the connector's StatusReason codes. */
export type ReadReason = 'never_read' | 'not_read' | 'ambiguous_read';

export interface ListSummary {
  readonly state: EvidenceState;
  readonly reason: string | null;
  /** Open items in the latest read's single page; null whenever the list was not read successfully. */
  readonly count: number | null;
  /**
   * Whether `count` is the total. false: GitHub returned a full page, so there may be more and
   * `count` is a lower bound. null: not known (no page record) or not read.
   */
  readonly complete: boolean | null;
}

/**
 * BACK-143: what one read of a pull request's check runs or reviews gave. `ok` carries counts only (never names or logins);
 * any other state carries the failure's reason and no counts. A pull request with no such record in the latest read has
 * `null` there: it was not read, which is not "none found".
 */
export type DetailRead<T> = ({ readonly state: 'ok'; readonly evidenceId: string } & T) | { readonly state: Exclude<EvidenceState, 'ok'>; readonly evidenceId: string; readonly reason: string };

export interface CheckCounts {
  /** The head commit the runs belong to. */
  readonly headSha: string | null;
  /** GitHub's total_count, and how many runs the single page returned. `complete` false: the counts are a lower bound. */
  readonly total: number;
  readonly returned: number;
  readonly complete: boolean;
  readonly passed: number;
  readonly failed: number;
  readonly pending: number;
  readonly skipped: number;
  readonly cancelled: number;
  readonly other: number;
  readonly latestCompletedAt: string | null;
}

export interface ReviewCounts {
  readonly headSha: string | null;
  readonly returned: number;
  /** false: a full page, so a newer review may exist that was not read. */
  readonly complete: boolean;
  /** Reviewers by their latest standing verdict (GitHub's rule). */
  readonly approved: number;
  readonly changesRequested: number;
  readonly dismissed: number;
  /** Reviewers who only commented. */
  readonly commented: number;
  /** Standing approvals or change requests given on a commit other than the head; null when the head is unknown. */
  readonly outdated: number | null;
  readonly latestSubmittedAt: string | null;
}

export interface PortfolioItem {
  readonly evidenceId: string;
  readonly kind: 'pull_request' | 'issue';
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly draft: boolean | null;
  readonly updatedAt: string;
  readonly url: string | null;
  /** BACK-143: pull requests only; null for an issue, or when the latest read holds no record (not read). */
  readonly checks: DetailRead<CheckCounts> | null;
  readonly reviews: DetailRead<ReviewCounts> | null;
}

export interface SourceSummary extends SourceRef {
  readonly state: EvidenceState;
  readonly reason: string | null;
  readonly lastReadAt: string | null;
  readonly lists: { readonly pullRequests: ListSummary; readonly issues: ListSummary };
  readonly items: readonly PortfolioItem[];
}

export interface ProjectSummary extends ProjectRef {
  readonly state: EvidenceState;
  readonly sources: readonly SourceSummary[];
}

const LIST_KIND: Readonly<Record<'pull_requests' | 'issues', PortfolioItem['kind']>> = { pull_requests: 'pull_request', issues: 'issue' };

const isStatus = (r: BatchRow, endpoint: Endpoint) => r.payload['kind'] === 'source_status' && r.payload['endpoint'] === endpoint;

const failedList = (state: EvidenceState, reason: string): ListSummary => ({ state, reason, count: null, complete: null });

/** A status row that claims ok contradicts itself; it is shown as an error, never as healthy. */
function statusOf(r: BatchRow): ListSummary {
  const reason = typeof r.payload['reason'] === 'string' ? r.payload['reason'] : 'malformed';
  return r.state === 'ok' ? failedList('error', 'malformed') : failedList(r.state, reason);
}

/** From the list's page record: a page shorter than the page size is the whole list. */
function completeness(batch: readonly BatchRow[], endpoint: 'pull_requests' | 'issues'): boolean | null {
  const page = batch.find((r) => r.payload['kind'] === 'list_page' && r.payload['endpoint'] === endpoint);
  const returned = page?.payload['returned'];
  const size = page?.payload['pageSize'];
  if (typeof returned !== 'number' || typeof size !== 'number' || size < 1) return null;
  return returned < size;
}

function toItem(r: BatchRow, kind: PortfolioItem['kind']): PortfolioItem | null {
  const p = r.payload;
  if (r.state !== 'ok' || p['kind'] !== kind) return null;
  if (typeof p['number'] !== 'number' || typeof p['title'] !== 'string' || typeof p['state'] !== 'string' || typeof p['updatedAt'] !== 'string') return null;
  return {
    evidenceId: r.id,
    kind,
    number: p['number'],
    title: p['title'],
    state: p['state'],
    draft: kind === 'pull_request' ? p['draft'] === true : null,
    updatedAt: p['updatedAt'],
    url: typeof p['url'] === 'string' ? p['url'] : null,
    checks: null,
    reviews: null,
  };
}

// ---- BACK-143: per-pull-request check runs and reviews --------------------------------------------

const count = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
const timeOrNull = (v: unknown): string | null | undefined => (v === null ? null : typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : undefined);
const shaOrNull = (v: unknown): string | null | undefined => (v === null ? null : typeof v === 'string' && /^[0-9a-f]{40}$/.test(v) ? v : undefined);

function parseChecks(p: Readonly<Record<string, unknown>>): CheckCounts | null {
  const [total, returned, passed, failed, pending, skipped, cancelled, other] = ['total', 'returned', 'passed', 'failed', 'pending', 'skipped', 'cancelled', 'other'].map((k) => count(p[k]));
  const headSha = shaOrNull(p['headSha']);
  const latest = timeOrNull(p['latestCompletedAt']);
  if ([total, returned, passed, failed, pending, skipped, cancelled, other].some((n) => n === null) || typeof p['complete'] !== 'boolean' || headSha === undefined || latest === undefined) return null;
  const c = { total: total!, returned: returned!, passed: passed!, failed: failed!, pending: pending!, skipped: skipped!, cancelled: cancelled!, other: other! };
  // Every run is in exactly one bucket and a page cannot exceed the total: anything else is not a record we can show.
  if (c.passed + c.failed + c.pending + c.skipped + c.cancelled + c.other !== c.returned || c.returned > c.total || p['complete'] !== (c.returned === c.total)) return null;
  return { headSha, ...c, complete: p['complete'], latestCompletedAt: latest };
}

function parseReviews(p: Readonly<Record<string, unknown>>): ReviewCounts | null {
  const [returned, approved, changesRequested, dismissed, commented] = ['returned', 'approved', 'changesRequested', 'dismissed', 'commented'].map((k) => count(p[k]));
  const headSha = shaOrNull(p['headSha']);
  const latest = timeOrNull(p['latestSubmittedAt']);
  const outdated = p['outdated'] === null ? null : count(p['outdated']);
  if ([returned, approved, changesRequested, dismissed, commented].some((n) => n === null) || typeof p['complete'] !== 'boolean' || headSha === undefined || latest === undefined || outdated === undefined) return null;
  // A reviewer is counted once, and each counted reviewer gave at least one review.
  if (approved! + changesRequested! + dismissed! + commented! > returned! || (outdated !== null && outdated > approved! + changesRequested!)) return null;
  return { headSha, returned: returned!, complete: p['complete'], approved: approved!, changesRequested: changesRequested!, dismissed: dismissed!, commented: commented!, outdated, latestSubmittedAt: latest };
}

/**
 * The detail record of one part for one pull request in the latest read. No record: null (not read). A record that does not hold
 * together (wrong shape, an ok status row, two rows for one part) is an `error`/`malformed`, never counts and never ok.
 */
function detailOf<T>(batch: readonly BatchRow[], part: 'checks' | 'reviews', number: number, parse: (p: Readonly<Record<string, unknown>>) => T | null): DetailRead<T> | null {
  const kind = part === 'checks' ? 'pr_checks' : 'pr_reviews';
  const rows = batch.filter((r) => (r.payload['kind'] === kind || (r.payload['kind'] === 'pr_detail_status' && r.payload['part'] === part)) && r.payload['number'] === number);
  const row = rows[0];
  if (!row) return null;
  const malformed = { state: 'error', evidenceId: row.id, reason: 'malformed' } as const;
  if (rows.length > 1) return malformed;
  if (row.payload['kind'] === 'pr_detail_status') {
    const reason = typeof row.payload['reason'] === 'string' ? row.payload['reason'] : 'malformed';
    return row.state === 'ok' ? malformed : { state: row.state, evidenceId: row.id, reason };
  }
  const counts = row.state === 'ok' ? parse(row.payload) : null;
  return counts === null ? malformed : { state: 'ok', evidenceId: row.id, ...counts };
}

function summarizeList(batch: readonly BatchRow[], endpoint: 'pull_requests' | 'issues'): { list: ListSummary; items: PortfolioItem[] } {
  const failed = batch.find((r) => isStatus(r, endpoint));
  if (failed) return { list: statusOf(failed), items: [] };
  const kind = LIST_KIND[endpoint];
  const rows = batch.filter((r) => r.payload['kind'] === kind);
  const items = rows.map((r) => toItem(r, kind));
  // A stored row that no longer reads as an item means the stored list cannot be trusted whole.
  if (items.some((i) => i === null)) return { list: failedList('error', 'malformed'), items: [] };
  const sorted = (items as PortfolioItem[]).sort((a, b) => a.number - b.number);
  const valid =
    kind === 'pull_request'
      ? sorted.map((i) => ({ ...i, checks: detailOf(batch, 'checks', i.number, parseChecks), reviews: detailOf(batch, 'reviews', i.number, parseReviews) }))
      : sorted;
  return { list: { state: 'ok', reason: null, count: valid.length, complete: completeness(batch, endpoint) }, items: valid };
}

const unread = (reason: ReadReason): ListSummary => failedList('unknown', reason);

const isRepoLevel = (r: BatchRow) => r.payload['kind'] === 'repository' || isStatus(r, 'repository');

export function summarizeSource(source: SourceRef, batch: readonly BatchRow[]): SourceSummary {
  const heads = batch.filter(isRepoLevel);
  const head = heads[0];
  if (!head) {
    return { ...source, state: 'unknown', reason: 'never_read', lastReadAt: null, lists: { pullRequests: unread('never_read'), issues: unread('never_read') }, items: [] };
  }
  const failedRead = (state: EvidenceState, reason: string): SourceSummary => ({
    ...source,
    state,
    reason,
    lastReadAt: head.observedAt,
    lists: { pullRequests: unread('not_read'), issues: unread('not_read') },
    items: [],
  });
  // Two reads stored in one transaction cannot be told apart: show neither rather than mix them.
  if (heads.length > 1) return failedRead('error', 'ambiguous_read');
  if (isStatus(head, 'repository')) {
    const { state, reason } = statusOf(head);
    return failedRead(state, reason ?? 'malformed');
  }
  // A repository record that is not ok contradicts the mapper's contract.
  if (head.state !== 'ok') return failedRead('error', 'malformed');
  const pulls = summarizeList(batch, 'pull_requests');
  const issues = summarizeList(batch, 'issues');
  const parts = [pulls.list, issues.list];
  const state = worstState(parts.map((p) => p.state));
  const reason = state === 'ok' ? null : (parts.find((p) => p.state === state)?.reason ?? null);
  return { ...source, state, reason, lastReadAt: head.observedAt, lists: { pullRequests: pulls.list, issues: issues.list }, items: [...pulls.items, ...issues.items] };
}

export function summarizeProject(project: ProjectRef, sources: readonly SourceSummary[]): ProjectSummary {
  return { ...project, state: worstState(sources.map((s) => s.state)), sources };
}

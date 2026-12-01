// GitHub reads on the Portfolio screen (BACK-57, owner decision 2026-11-25, Jira comment 18848): the BACK-57
// adapters (src/api) applied to a `GET /portfolio` body. By default the body is a committed SYNTHETIC fixture that
// server/test/portfolio/portfolio-parity.spec.ts keeps equal to what the server's read model produces. In live mode
// (BACK-51 P1, VITE_KAWALYS_LIVE=1) the caller passes the body live/reads.ts fetched, with origin 'live' and the real
// clock. This file makes no request (src/live/live.guard.test.ts). Pure: the clock is passed in, never read here.
import { parsePortfolio, toPortfolio, GITHUB_TTL_SECONDS, type ApiSource, type ParsedChecks, type ParsedDetail, type ParsedReviews } from '../api/portfolio';
import { countDisplay, freshnessOf, isInertLink, resolveLabel, type CountView } from '../contract/rules';
import type { DisplayLabel, EvidenceReference } from '../contract/types';
import RESPONSE from '../fixture/portfolio-response.json';
import PROJECT from '../fixture/portfolio-project-response.json';
import { triadOf, type Triad } from './world';

/** The fixture's "now": its reads are 5 minutes to 4 hours before this. */
export const FIXTURE_NOW = new Date('2026-11-25T12:00:00.000Z');

/** Where a body came from: the committed synthetic fixture, or the Kawalys server in live mode (BACK-51 P1). */
export type ReadOrigin = 'fixture' | 'live';

/**
 * What one source shows. Never "healthy": these are read states only.
 * notReadYet: connected but never read (unknown, owner decision). unknown: read, but with no usable time.
 */
export type ReadStatus = 'current' | 'stale' | 'notReadYet' | 'unknown' | 'unavailable';

/** Server reason codes the copy has words for; anything else shows the generic failure words. */
export const FAILURE_REASONS = ['timeout', 'network', 'denied', 'not_visible', 'rate_limited', 'unavailable', 'malformed'] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number] | 'other';

export interface GitHubSourceRow {
  readonly id: string;
  readonly externalRef: string;
  readonly status: ReadStatus;
  /** Set only when the source is unavailable. */
  readonly failure: FailureReason | null;
  readonly ageMinutes: number | null;
  readonly pullRequests: CountView;
  readonly issues: CountView;
}

export interface GitHubProjectRow {
  readonly id: string;
  readonly name: string;
  readonly sources: readonly GitHubSourceRow[];
}

/**
 * What the panel as a whole can say (BACK-62). `unreadable`: the body was not a portfolio, or nothing in it could be read:
 * an error in words, never an empty success. `empty`: a well-formed answer with no project: said in words, never a blank panel.
 */
export type GitHubPanelState = 'ok' | 'empty' | 'unreadable';

export interface GitHubReadView {
  readonly projects: readonly GitHubProjectRow[];
  readonly state: GitHubPanelState;
  /** True for the synthetic fixture, so the panel says so in every state, failures included; false for a live body. */
  readonly demo: boolean;
  /** The body could not be read, or some of it was left out: say so, never show it as complete. */
  readonly incomplete: boolean;
  /** BACK-49: the server listed only the first `limit` projects and more exist. A lower bound, never a total. */
  readonly capped: boolean;
  readonly limit: number | null;
}

const failureOf = (code: string | null): FailureReason =>
  (FAILURE_REASONS as readonly string[]).includes(code ?? '') ? (code as FailureReason) : 'other';

/** One source's read state, as both the Portfolio panel and the Code Review Room show it. */
function sourceRow(s: ApiSource): GitHubSourceRow {
  const a = s.authority;
  const freshness = freshnessOf(a);
  const status: ReadStatus =
    a.connectivity === 'unavailable'
      ? 'unavailable'
      : freshness === 'unknown'
        ? s.failure === 'never_read' ? 'notReadYet' : 'unknown'
        : freshness;
  return {
    id: s.id,
    externalRef: s.externalRef,
    status,
    failure: status === 'unavailable' ? failureOf(s.failure) : null,
    ageMinutes: a.ageMinutes,
    pullRequests: countDisplay(s.pullRequests),
    issues: countDisplay(s.issues),
  };
}

export function githubReadView(body: unknown = RESPONSE, now: Date = FIXTURE_NOW, origin: ReadOrigin = 'fixture'): GitHubReadView {
  const synthetic = origin === 'fixture';
  const parse = parsePortfolio(body);
  const api = toPortfolio(parse, { now, ttlSeconds: GITHUB_TTL_SECONDS, synthetic });
  const projects = api.projects.map((p) => ({ id: p.id, name: p.name, sources: p.sources.map(sourceRow) }));
  const incomplete = api.malformed || api.dropped > 0;
  return {
    projects,
    state: projects.length > 0 ? 'ok' : incomplete ? 'unreadable' : 'empty',
    // A fixture body (or a forced failure of it) is never presented as live, in any state.
    demo: synthetic,
    incomplete,
    capped: projects.length > 0 && api.capped,
    limit: api.limit,
  };
}

// ---- Forced connector errors (BACK-62) ---------------------------------------------------------------
// Review seed `?github=<form>`, like `?renderer=flow`: shows the panel for one failure form, so a reviewer (and e2e) can see
// that a forced connector error reads as Unknown/Error in words, never as an empty or green panel. Every form is built
// from the synthetic fixture in memory; nothing is requested.

export const FORCED_FORMS = ['error', 'denied', 'timeout', 'malformed', 'empty'] as const;
/**
 * BACK-121: the seed also takes `stale`, the one form that is not a failure: every read is kept, three hours older, so it reads
 * stale (TTL 30 min). It is kept out of FORCED_FORMS, which are failures only.
 */
export const SEED_FORMS = [...FORCED_FORMS, 'stale'] as const;
export type ForcedForm = (typeof SEED_FORMS)[number];

type Source = { state: string; reason: string | null; lastReadAt: string | null; items?: { updatedAt: string }[] };
type Body = { projects: { sources: Source[] }[] };

const STALE_SHIFT_MS = 3 * 60 * 60_000;
/** Three hours earlier; a value that is not a time is left as it is (the parser then reads it as unknown). */
const earlier = (iso: string): string => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? iso : new Date(t - STALE_SHIFT_MS).toISOString();
};

/** Every source of a deep copy of `base`, changed in place (lists left as they were: a failed read must hide them). */
function everySource(base: unknown, change: (s: Source) => void): unknown {
  const body = structuredClone(base) as Body;
  for (const p of body.projects) for (const s of p.sources) change(s);
  return body;
}

/** The synthetic body (by default `GET /portfolio`) for one forced form. */
export function forcedBody(form: ForcedForm, base: unknown = RESPONSE): unknown {
  const failed = (state: string, reason: string) => everySource(base, (s) => Object.assign(s, { state, reason }));
  switch (form) {
    case 'error': return failed('error', 'network');
    case 'denied': return failed('denied', 'denied');
    case 'timeout': return failed('unknown', 'timeout');
    case 'malformed': return { projects: 'not a list' };
    case 'empty': return { projects: [] };
    case 'stale':
      return everySource(base, (s) => {
        if (s.lastReadAt) s.lastReadAt = earlier(s.lastReadAt);
        for (const i of s.items ?? []) i.updatedAt = earlier(i.updatedAt);
      });
  }
}

/** The forced form named by a URL search string, or null. Pure: callers pass `window.location.search`. */
export function forcedFormFrom(search: string): ForcedForm | null {
  const v = new URLSearchParams(search).get('github');
  return (SEED_FORMS as readonly string[]).includes(v ?? '') ? (v as ForcedForm) : null;
}

/**
 * The panel's view for a URL. Fixture mode: the fixture, or the forced failure form the seed names. Live mode: the fetched body,
 * and the seed is ignored, so a URL can never dress live data up as a forced failure.
 */
export function githubReadViewFor(search: string, now: Date = FIXTURE_NOW, origin: ReadOrigin = 'fixture', body: unknown = RESPONSE): GitHubReadView {
  if (origin === 'live') return githubReadView(body, now, 'live');
  const form = forcedFormFrom(search);
  return githubReadView(form ? forcedBody(form) : body, now);
}

// ---- Code Review Room (BACK-121, VIE-03) ------------------------------------------------------------
// Fixture-only first slice (owner decision 2026-11-28, BACK-119 comment 19266): the read-only room over one `GET /portfolio/:projectId`
// body, wrapped as `{ projects: [project] }`. By default that body is the committed synthetic project fixture the server parity spec
// pins. Live mode has no read for it yet (BACK-120 owns real evidence), so the screen shows nothing live. It answers the BACK-119
// preflight §5 question: which pull requests are open, which are drafts, how long each has gone without an update, and whether the
// list is complete as of the read. Review, checks, diff, commits and author are not in the payload: the screen says "not read".

/** The fixture project as the detail route sends it, wrapped the way parsePortfolio reads it. */
const PROJECT_BODY = { projects: [PROJECT] };

export type DraftState = 'draft' | 'ready' | 'unknown';

/**
 * BACK-143: why a check or review read gave no counts, in the room's own terms. Never a verdict. A pull request with no record in
 * the read has reason null (plain "not read").
 */
export type DetailReason = 'refused' | 'rate_limited' | 'unavailable' | 'not_attempted' | 'no_head_commit';
export type DetailView<T> = ({ readonly read: true } & T) | { readonly read: false; readonly reason: DetailReason | null };
export type ChecksView = DetailView<Omit<ParsedChecks, 'headSha'> & { readonly commit: string | null }>;
export type ReviewsView = DetailView<Omit<ParsedReviews, 'headSha'> & { readonly commit: string | null }>;

const NOT_READ: { readonly read: false; readonly reason: null } = { read: false, reason: null };

function reasonOf(reason: string | null): DetailReason {
  return reason === 'denied' || reason === 'not_visible' ? 'refused' : reason === 'rate_limited' ? 'rate_limited' : reason === 'not_attempted' ? 'not_attempted' : reason === 'no_head_commit' ? 'no_head_commit' : 'unavailable';
}

/** Counts only from an `ok` read; any other state keeps its reason and no counts. Nothing here is a verdict. */
function detailView<T extends { headSha: string | null }>(d: ParsedDetail<T> | null): DetailView<Omit<T, 'headSha'> & { commit: string | null }> {
  if (d === null) return NOT_READ;
  if (d.state !== 'ok') return { read: false, reason: reasonOf(d.reason) };
  const { headSha, state: _state, ...rest } = d;
  return { read: true, ...rest, commit: headSha === null ? null : headSha.slice(0, 7) } as DetailView<Omit<T, 'headSha'> & { commit: string | null }>;
}

export interface ReviewPr {
  readonly id: string;
  readonly sourceId: string;
  readonly number: number;
  readonly title: string;
  readonly draft: DraftState;
  /** True open, false closed, null when the read gave a state we do not know. */
  readonly open: boolean | null;
  /** Minutes from the last update to the read. null when either time is missing or the update is after the read. */
  readonly idleMinutes: number | null;
  /** The pull request record's own truth label (observed for a usable read). */
  readonly record: DisplayLabel;
  /** BACK-181 evidence for the review verdict. Checks and reviews are shown beside it as read facts, so the verdict stays unknown by construction. */
  readonly triad: Triad;
  /** A followable GitHub link, only for a live (non-synthetic) read; null otherwise. */
  readonly link: string | null;
  /** BACK-143: the head commit's check runs and the reviews, as the latest read gave them. Facts, not a verdict. */
  readonly checks: ChecksView;
  readonly reviews: ReviewsView;
  /** BACK-122: who may read the record behind this pull request, copied from its evidence. The scene model scopes on it. */
  readonly visibility: EvidenceReference['visibility'];
}

export interface ReviewSource {
  readonly row: GitHubSourceRow;
  readonly prs: readonly ReviewPr[];
}

export interface ReviewRoomView {
  readonly state: GitHubPanelState;
  readonly demo: boolean;
  readonly incomplete: boolean;
  readonly project: { readonly id: string; readonly name: string } | null;
  readonly sources: readonly ReviewSource[];
}

const draftOf = (d: boolean | null): DraftState => (d === null ? 'unknown' : d ? 'draft' : 'ready');

function idle(updatedAt: string | null, readAt: string | null): number | null {
  if (!updatedAt || !readAt) return null;
  const ms = Date.parse(readAt) - Date.parse(updatedAt);
  return ms >= 0 ? Math.floor(ms / 60_000) : null;
}

export function reviewRoomView(body: unknown = PROJECT_BODY, now: Date = FIXTURE_NOW, origin: ReadOrigin = 'fixture'): ReviewRoomView {
  const synthetic = origin === 'fixture';
  const parse = parsePortfolio(body);
  const api = toPortfolio(parse, { now, ttlSeconds: GITHUB_TTL_SECONDS, synthetic });
  const incomplete = parse.malformed || parse.dropped > 0;
  const p = api.projects[0];
  const parsed = parse.projects[0];
  if (!p || !parsed) return { state: incomplete ? 'unreadable' : 'empty', demo: synthetic, incomplete, project: null, sources: [] };
  // toPortfolio turns only the items of a usable read into evidence; a pull request it did not keep is not shown.
  const refs = new Map(p.items.map((r) => [r.id, r]));
  const sources = p.sources.map((s, i): ReviewSource => {
    const ps = parsed.sources[i]!;
    const prs = ps.items.flatMap((item): ReviewPr[] => {
      const ref = refs.get(item.evidenceId);
      if (item.kind !== 'pull_request' || !ref) return [];
      const url = ref.observation?.sourceUrl;
      return [{
        id: item.evidenceId,
        sourceId: s.id,
        number: item.number,
        title: item.title,
        draft: draftOf(item.draft),
        open: item.state === null ? null : item.state === 'open',
        idleMinutes: idle(item.updatedAt, ps.lastReadAt),
        record: resolveLabel(ref),
        // Health is claimed unknown: counts of check runs and reviews are read facts, not a component's health, and no diff was read.
        triad: triadOf({ connectivity: s.authority.connectivity, freshness: ref.freshness, health: 'unknown', basis: [ref] }),
        link: url && !isInertLink(url, synthetic) ? url : null,
        checks: detailView(item.checks),
        reviews: detailView(item.reviews),
        visibility: ref.visibility,
      }];
    });
    const row = sourceRow(s);
    // A read with no usable time yields no evidence: its list is not read either, never "whole" beside an empty room.
    const usable = row.status === 'current' || row.status === 'stale';
    return { row: usable ? row : { ...row, pullRequests: countDisplay({ ...s.pullRequests, value: null }) }, prs };
  });
  return { state: 'ok', demo: synthetic, incomplete, project: { id: p.id, name: p.name }, sources };
}

/** One pull request of the room by repository and number; undefined when the latest read does not hold it. */
export const findPr = (v: ReviewRoomView, sourceId: string, number: number): ReviewPr | undefined =>
  v.sources.find((s) => s.row.id === sourceId)?.prs.find((p) => p.number === number);

/**
 * What the screen shows: in live mode nothing at all (no read for the room exists yet, BACK-120, so nothing is requested and no
 * fixture is dressed up as live); otherwise the fixture view for the address.
 */
export const reviewRoomViewIn = (live: boolean, search: string): ReviewRoomView | null => (live ? null : reviewRoomViewFor(search));

/** The room's view for a URL. As githubReadViewFor: the review seed applies to the fixture only and is ignored in live mode. */
export function reviewRoomViewFor(search: string, now: Date = FIXTURE_NOW, origin: ReadOrigin = 'fixture', body: unknown = PROJECT_BODY): ReviewRoomView {
  if (origin === 'live') return reviewRoomView(body, now, 'live');
  const form = forcedFormFrom(search);
  return reviewRoomView(form ? forcedBody(form, body) : body, now);
}

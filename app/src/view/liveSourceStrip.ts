// BACK-49: the top-bar source strip of a live build. It shows only what the Kawalys server has read, never a fixture state.
// GitHub is the one connected provider (GET /portfolio, the read GitHubReads shows); every other provider has no connection,
// so it is "not applicable" and says nothing about reachability or freshness. A read that is loading is "reading"; one that
// failed, is locked or signed out is "unknown": never verified, never healthy, and never an outage of the provider either.
// LI-A04 (R03/REM-D03, BACK-132): the chip uses the eight source trust states (sourceView), so a source that could not be
// reached (unavailable), a read that was refused or unreadable (failed) and an answer with parts left out (partial) are told
// apart. Pure: the clock is passed in; makes no request.
import type { LiveRead } from '../live/reads';
import { githubReadView, type FailureReason, type GitHubSourceRow } from './githubReadView';
import type { SourceTrustState } from './sourceView';

export const STRIP_PROVIDERS = ['github', 'jira', 'sentry', 'datadog', 'port'] as const;
export type StripProvider = (typeof STRIP_PROVIDERS)[number];

/** reading: the read is in flight. Otherwise a source trust state; a live read is never synthetic. */
export type StripState = 'reading' | Exclude<SourceTrustState, 'syntheticDemo'>;

export interface StripChip {
  readonly provider: StripProvider;
  readonly state: StripState;
}

/**
 * What each failure reason says about the source. Exhaustive, so a new reason does not compile until it is classified.
 * unavailable: the source could not be reached or did not serve the read (no answer, timeout, its own outage, rate limit).
 * failed: the read was refused, or its answer could not be used. unknown: a reason the app has no words for says nothing.
 */
const FAILURE_TRUST: Readonly<Record<FailureReason, 'unavailable' | 'failed' | 'unknown'>> = {
  network: 'unavailable', timeout: 'unavailable', unavailable: 'unavailable', rate_limited: 'unavailable',
  denied: 'failed', not_visible: 'failed', malformed: 'failed',
  other: 'unknown',
};

/** One repository's read as a trust state. Never read, no usable time and an unrecognized failure are all unknown. */
export function rowTrust(r: Pick<GitHubSourceRow, 'status' | 'failure'>): Exclude<StripState, 'reading' | 'partial' | 'notApplicable'> {
  switch (r.status) {
    case 'current': return 'verified';
    case 'stale': return 'stale';
    case 'notReadYet':
    case 'unknown': return 'unknown';
    case 'unavailable': return r.failure === null ? 'unknown' : FAILURE_TRUST[r.failure];
  }
}

/** Worst first: one repository whose read failed makes the provider failed, whatever the others say. */
const WORST_FIRST = ['failed', 'unavailable', 'unknown', 'stale', 'verified'] as const;

/** GitHub's state across every connected repository of the read, the worst of them. "reading" while there is no answer yet. */
export function githubStripState(read: LiveRead<unknown> | null, now: Date): StripState {
  if (read === null || read.status === 'loading') return 'reading';
  if (read.status === 'failed') return 'unknown';
  const v = githubReadView(read.body, now, 'live');
  if (v.state === 'unreadable') return 'unknown';
  const states = v.projects.flatMap((p) => p.sources).map(rowTrust);
  if (states.length === 0) return v.incomplete || v.capped ? 'unknown' : 'notApplicable';
  const worst = WORST_FIRST.find((s) => states.includes(s)) ?? 'unknown';
  // Part of the answer was left out (or more projects exist than were listed): what was read is verified, the rest is not known.
  return worst === 'verified' && (v.incomplete || v.capped) ? 'partial' : worst;
}

export function liveSourceStrip(read: LiveRead<unknown> | null, now: Date): StripChip[] {
  return STRIP_PROVIDERS.map((provider) => ({ provider, state: provider === 'github' ? githubStripState(read, now) : 'notApplicable' }));
}

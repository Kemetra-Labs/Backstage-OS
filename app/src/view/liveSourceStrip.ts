// BACK-49: the top-bar source strip of a live build. It shows only what the Kawalys server has read, never a fixture state.
// GitHub is the one connected provider (GET /portfolio, the read GitHubReads shows); every other provider has no connection,
// so it says "not connected" and nothing about reachability or freshness. A read that is loading, failed, locked or signed out
// is "reading" or "unknown": never current, never healthy. Pure: the clock is passed in; makes no request.
import type { LiveRead } from '../live/reads';
import { githubReadView, type ReadStatus } from './githubReadView';

export const STRIP_PROVIDERS = ['github', 'jira', 'sentry', 'datadog', 'port'] as const;
export type StripProvider = (typeof STRIP_PROVIDERS)[number];

/** notConnected: no connection exists. reading: the read is in flight. The rest are the read states the Portfolio card uses. */
export type StripState = 'notConnected' | 'reading' | ReadStatus;

export interface StripChip {
  readonly provider: StripProvider;
  readonly state: StripState;
}

/** Worst first: one repository that is unavailable makes the provider unavailable, whatever the others say. */
const WORST_FIRST: readonly ReadStatus[] = ['unavailable', 'unknown', 'notReadYet', 'stale', 'current'];

/** GitHub's state across every connected repository of the read, the worst of them. null while there is no answer yet. */
export function githubStripState(read: LiveRead<unknown> | null, now: Date): StripState {
  if (read === null || read.status === 'loading') return 'reading';
  if (read.status === 'failed') return 'unknown';
  const v = githubReadView(read.body, now, 'live');
  if (v.state === 'unreadable') return 'unknown';
  const rows = v.projects.flatMap((p) => p.sources);
  if (rows.length === 0) return v.incomplete || v.capped ? 'unknown' : 'notConnected';
  const worst = WORST_FIRST.find((s) => rows.some((r) => r.status === s)) ?? 'unknown';
  // Part of the answer was left out (or more projects exist than were listed): "every repository is current" is not known.
  return worst === 'current' && (v.incomplete || v.capped) ? 'unknown' : worst;
}

export function liveSourceStrip(read: LiveRead<unknown> | null, now: Date): StripChip[] {
  return STRIP_PROVIDERS.map((provider) => ({ provider, state: provider === 'github' ? githubStripState(read, now) : 'notConnected' }));
}

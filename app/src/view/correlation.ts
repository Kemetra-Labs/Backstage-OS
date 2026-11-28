// BACK-182 (DIFF-02): the one rule for a cross-source link. Pure: the panel renders what this returns and never decides itself.
// Built on the contract's rules (resolveLabel, effectiveFreshness), so a link is held to the same evidence standard as a verdict.
import { effectiveFreshness, freshnessOf, resolveLabel } from '../contract/rules';
import type { DisplayLabel, EvidenceReference } from '../contract/types';
import type { CaseKey, CorrelationCase, CorrelationLink, CorrelationStep, StepKey } from '../fixture/correlation';

/** A link as displayed, in truth-label words: correlated is a confirmed link, hypothesis is inferred, unknown is not claimed. */
export type LinkState = 'correlated' | 'hypothesis' | 'unknown';

/**
 * Read now: there is an observation, its source is reachable, and that source has a good read (freshnessOf is not unknown). A source
 * that is down proves nothing, even with a last read held; a reachable source that was never read proves nothing either.
 */
const isReadNow = (e: EvidenceReference): boolean =>
  e.observation?.source.connectivity === 'reachable' && freshnessOf(e.observation.source) !== 'unknown';

const isCurrentObserved = (e: EvidenceReference): boolean =>
  isReadNow(e) && resolveLabel(e) === 'observed' && effectiveFreshness(e) === 'current';

/** A step's label: unknown when its source is not read now, so a down source never shows as observed. */
export const stepLabel = (e: EvidenceReference): DisplayLabel => (isReadNow(e) ? resolveLabel(e) : 'unknown');

/**
 * Unknown when either step or the link's own read is not read now (a source is down or never read): the link is not claimed.
 * Correlated (confirmed) only when both steps are current Observed reads, the link's read is current, and the link resolves to
 * correlated, which needs a written rule. Anything else is a hypothesis: inferred, not proven.
 */
export function linkState(from: EvidenceReference, to: EvidenceReference, link: EvidenceReference): LinkState {
  if (!isReadNow(from) || !isReadNow(to) || !isReadNow(link)) return 'unknown';
  const confirmed = resolveLabel(link) === 'correlated' && effectiveFreshness(link) === 'current'
    && isCurrentObserved(from) && isCurrentObserved(to);
  return confirmed ? 'correlated' : 'hypothesis';
}

/** Weakest first: a chain is only as strong as its weakest link. */
const WEAKEST_FIRST: readonly LinkState[] = ['unknown', 'hypothesis', 'correlated'];

/** The chain's state is its weakest link's. A chain with no links proves nothing, so it is unknown. */
export const chainState = (states: readonly LinkState[]): LinkState =>
  WEAKEST_FIRST.find((s) => states.includes(s)) ?? 'unknown';

export interface StepView extends CorrelationStep { readonly label: DisplayLabel }
export interface LinkView extends CorrelationLink { readonly state: LinkState }
export interface CorrelationView {
  readonly key: CaseKey;
  readonly steps: readonly StepView[];
  readonly links: readonly LinkView[];
  readonly chain: LinkState;
}

/** One fixture case as the panel renders it. A link to a step the case does not hold is unknown. */
export function correlationView(c: CorrelationCase): CorrelationView {
  const at = new Map<StepKey, EvidenceReference>(c.steps.map((s) => [s.key, s.evidence]));
  const links = c.links.map((l): LinkView => {
    const from = at.get(l.from);
    const to = at.get(l.to);
    return { ...l, state: from && to ? linkState(from, to, l.evidence) : 'unknown' };
  });
  return {
    key: c.key,
    steps: c.steps.map((s) => ({ ...s, label: stepLabel(s.evidence) })),
    links,
    chain: chainState(links.map((l) => l.state)),
  };
}

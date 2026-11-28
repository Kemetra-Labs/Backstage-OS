// BACK-182 (DIFF-02): one synthetic correlation scenario, a GitHub deploy, then a Sentry error spike, then a Jira ticket, in three
// fixture cases. Every value is invented: keys use RT-DEMO-, links use *.example.invalid, every source is synthetic. The records use
// the existing contract types (SourceAuthority, Observation, EvidenceReference); they are not part of the world's evidence catalogue,
// so search, the Evidence Explorer and the investigation goldens are unchanged. Ids are C-n, never E-n (src/domain owns E-1..E-9).
import type { EntityRef, EvidenceReference, Observation, Provider, SourceAuthority } from '../contract/types';

export type StepKey = 'deploy' | 'error' | 'ticket';
export type CaseKey = 'confirmed' | 'hypothesis' | 'down';
export type LinkKey = 'deploy-error' | 'error-ticket';

/** One step of the chain: what one source recorded. */
export interface CorrelationStep {
  readonly key: StepKey;
  readonly evidence: EvidenceReference;
}

/** A claimed link between two steps. Its evidence is the read that ties them; a written `rule` is what makes it more than a guess. */
export interface CorrelationLink {
  readonly key: LinkKey;
  readonly from: StepKey;
  readonly to: StepKey;
  readonly evidence: EvidenceReference;
}

export interface CorrelationCase {
  readonly key: CaseKey;
  readonly steps: readonly CorrelationStep[];
  readonly links: readonly CorrelationLink[];
}

const source = (
  provider: Provider, connectivity: SourceAuthority['connectivity'], ageMinutes: number, ttlSeconds: number,
): SourceAuthority => ({ provider, connectivity, ageMinutes, ttlSeconds, lastSuccessAt: '2026-11-16T14:03:00Z', synthetic: true });

/** Scenario-local sources, all current, so the confirmed case is confirmed by fresh reads (canonical Sentry is stale). */
export const CORRELATION_SOURCES = {
  github: source('github', 'reachable', 8, 1800),
  sentry: source('sentry', 'reachable', 4, 900),
  jira: source('jira', 'reachable', 10, 7200),
  // The down case: Sentry stopped answering. It still holds its last good read from a day ago, which proves nothing now.
  sentryDown: source('sentry', 'unavailable', 1500, 900),
} as const satisfies Record<string, SourceAuthority>;

const target = (kind: EntityRef['kind'], id: string, label: string, externalId?: string): EntityRef =>
  ({ kind, id, label, ...(externalId ? { externalId } : {}) });

const TARGETS = {
  deploy: target('check', 'deploy:stock-sync-demo-41', 'stock-sync deploy (synthetic)', 'DEPLOY-DEMO-41'),
  error: target('component', 'sentry:RT-DEMO-ERR-7', 'stock-sync error spike (synthetic)', 'RT-DEMO-ERR-7'),
  ticket: target('workItem', 'jira:RT-DEMO-140', 'stock-sync errors after deploy (synthetic)', 'RT-DEMO-140'),
} as const;

const URLS = {
  deploy: 'https://github.example.invalid/deployments/DEMO-41',
  error: 'https://sentry.example.invalid/issues/RT-DEMO-ERR-7',
  ticket: 'https://jira.example.invalid/browse/RT-DEMO-140',
} as const;

const observation = (id: string, t: EntityRef, src: SourceAuthority, observedAt: string, url: string): Observation =>
  ({ id, target: t, source: src, observedAt, ingestedAt: '2026-11-16T14:03:00Z', environment: 'production', sourceUrl: url });

const read = (id: string, obs: Observation, freshness: EvidenceReference['freshness'] = 'current'): EvidenceReference =>
  ({ id, observation: obs, classification: 'observed', freshness, visibility: 'all' });

/** The written rules that confirm each link. Without one, a link is a hypothesis (resolveLabel). */
export const LINK_RULES = {
  deployError: 'Sentry release tag equals the deployed commit',
  errorTicket: 'Jira ticket links the Sentry issue',
} as const;

const link = (
  id: string, obs: Observation, rule: string | undefined, freshness: EvidenceReference['freshness'] = 'current',
): EvidenceReference => ({
  id, observation: obs, classification: rule ? 'correlated' : 'hypothesis', freshness, visibility: 'all', ...(rule ? { rule } : {}),
});

interface CaseShape {
  readonly key: CaseKey;
  readonly sentry: SourceAuthority;
  /** Whether the deploy-to-error link has its written rule (the Sentry event carries the deploy's release tag). */
  readonly deployErrorRuled: boolean;
}

/** One builder for the three cases, so they differ only where the case says they differ. */
function buildCase({ key, sentry, deployErrorRuled }: CaseShape): CorrelationCase {
  const n = { confirmed: 1, hypothesis: 2, down: 3 }[key];
  const id = (s: string) => `C-${n}-${s}`;
  const sentryFreshness = sentry.connectivity === 'reachable' ? 'current' : 'stale';
  const sentryAt = sentry.connectivity === 'reachable' ? '2026-11-16T13:41:00Z' : '2026-11-15T13:03:00Z';
  const errorObs = observation(id('O2'), TARGETS.error, sentry, sentryAt, URLS.error);
  const ticketObs = observation(id('O3'), TARGETS.ticket, CORRELATION_SOURCES.jira, '2026-11-16T13:53:00Z', URLS.ticket);
  return {
    key,
    steps: [
      { key: 'deploy', evidence: read(id('1'), observation(id('O1'), TARGETS.deploy, CORRELATION_SOURCES.github, '2026-11-16T13:37:00Z', URLS.deploy)) },
      { key: 'error', evidence: read(id('2'), errorObs, sentryFreshness) },
      { key: 'ticket', evidence: read(id('3'), ticketObs) },
    ],
    links: [
      // The deploy-to-error tie is read from the Sentry event (its release tag), so it depends on Sentry being read.
      { key: 'deploy-error', from: 'deploy', to: 'error', evidence: link(id('L1'), errorObs, deployErrorRuled ? LINK_RULES.deployError : undefined, sentryFreshness) },
      // The error-to-ticket tie is read from the Jira ticket (it links the Sentry issue).
      { key: 'error-ticket', from: 'error', to: 'ticket', evidence: link(id('L2'), ticketObs, LINK_RULES.errorTicket) },
    ],
  };
}

/** The three fixture cases, in display order. */
export const CORRELATION_CASES: readonly CorrelationCase[] = [
  // Every source read, current, and each link has a written rule.
  buildCase({ key: 'confirmed', sentry: CORRELATION_SOURCES.sentry, deployErrorRuled: true }),
  // The same reads, but the Sentry event carries no release tag: deploy-to-error rests on timing alone.
  buildCase({ key: 'hypothesis', sentry: CORRELATION_SOURCES.sentry, deployErrorRuled: false }),
  // Sentry is down. Both links depend on the error step, so neither may be claimed.
  buildCase({ key: 'down', sentry: CORRELATION_SOURCES.sentryDown, deployErrorRuled: true }),
];

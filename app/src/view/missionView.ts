// Mission Control, first slice: the front page of the ratified experience (Master Pack R1: cases, decisions, governance, Flight Deck),
// as one pure value cut from the World the reader was sent. It groups what the existing screens already show and adds nothing: no
// case, decision or agent exists here that those screens do not hold, and nothing is inferred. Order is the code-unit order of the
// ids, so order tells nothing about priority. `missionFacts` is the one enumeration of what the page says; the screen marks every
// item with its fact so a test can prove the page and the data agree (the same parity rule as the Living City, AJ-02).
import type { ByPersonaL10n, Severity, World } from '../contract/world';
import { agentRoster, stateCounts, type StateCounts } from './agentView';
import { SOURCE_TRUST_STATES, productSources, type SourceTrustState } from './sourceView';

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export interface MissionCase {
  readonly id: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly title: ByPersonaL10n;
  readonly status: 'open' | 'monitoring';
  readonly evidenceCount: number;
}

export interface MissionDecision {
  readonly id: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly title: ByPersonaL10n;
  readonly priority: Severity;
  readonly classification: 'proposed' | 'approved';
}

export interface MissionView {
  readonly cases: readonly MissionCase[];
  readonly decisions: readonly MissionDecision[];
  /** Decisions by classification: Kawalys proposes, a human decides in the external record. */
  readonly governance: { readonly proposed: number; readonly approved: number };
  /** The simulated roster by state. There is no live agent execution, so these are counts of records, never of running work. */
  readonly agents: { readonly total: number; readonly byState: StateCounts };
  /**
   * How far the sources behind these views can be trusted: every product-and-source reading counted in exactly one of the eight
   * trust words, never merged (LI-A04). A synthetic reading is `syntheticDemo`, never `verified`. Counts of readings, not of health.
   */
  readonly sources: { readonly total: number; readonly byTrust: Readonly<Record<SourceTrustState, number>> };
}

const trustCounts = (w: World): MissionView['sources'] => {
  const byTrust = Object.fromEntries(SOURCE_TRUST_STATES.map((t) => [t, 0])) as Record<SourceTrustState, number>;
  let total = 0;
  for (const p of productSources(w)) for (const r of p.rows) { byTrust[r.trust] += 1; total += 1; }
  return { total, byTrust };
};

export function missionViewFor(w: World): MissionView {
  const nameOf = (id: string) => w.projects.find((p) => p.id === id)?.name ?? id;
  const cases = [...w.investigations]
    .sort((a, b) => cmp(a.id, b.id))
    .map((i): MissionCase => ({ id: i.id, projectId: i.projectId, projectName: nameOf(i.projectId), title: i.title, status: i.status, evidenceCount: i.evidence.length }));
  const decisions = [...w.decisions]
    .sort((a, b) => cmp(a.id, b.id))
    .map((d): MissionDecision => ({ id: d.id, projectId: d.projectId, projectName: nameOf(d.projectId), title: d.title, priority: d.priority, classification: d.classification }));
  const roster = agentRoster(w);
  return {
    cases,
    decisions,
    governance: { proposed: decisions.filter((d) => d.classification === 'proposed').length, approved: decisions.filter((d) => d.classification === 'approved').length },
    agents: { total: roster.length, byState: stateCounts(roster) },
    sources: trustCounts(w),
  };
}

/** Every fact the page tells, one string each, in the order they are shown: every value the page shows for an item is in its string. */
export function missionFacts(v: MissionView): readonly string[] {
  return [
    ...v.cases.map((c) => `case:${c.id}:${c.status}:${c.projectId}:${c.evidenceCount}`),
    ...v.decisions.map((d) => `decision:${d.id}:${d.classification}:${d.priority}:${d.projectId}`),
    `governance:${v.governance.proposed}:${v.governance.approved}`,
    `sources:${v.sources.total}:${SOURCE_TRUST_STATES.map((t) => v.sources.byTrust[t]).join(':')}`,
    `agents:${v.agents.total}:${v.agents.byState.watching}:${v.agents.byState.idle}:${v.agents.byState.paused}:${v.agents.byState.not_enabled}`,
  ];
}

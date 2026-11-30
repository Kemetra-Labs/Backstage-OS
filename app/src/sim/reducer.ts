// SIM-01: Pure event-sourced projection & provenance firewall. Never mixes simulated and observed events,
// enforces persona non-disclosure before mapping, and collapses health to unknown on stale/down or missing independent proof.
import type { Health, Persona } from '../contract/types';
import { isWithheld } from '../view/authorize';
import type {
  SimAgent,
  SimDependency,
  SimEvent,
  SimItem,
  SimProvenance,
  SimSnapshot,
  SimSourceState,
} from './types';

export function assertSingleProvenance(events: readonly SimEvent[]): SimProvenance {
  if (events.length === 0) return 'simulated';
  const expected = events[0]!.provenance;
  for (const ev of events) {
    if (ev.provenance !== expected) {
      throw new Error(`Provenance firewall violation: mixed '${expected}' and '${ev.provenance}' events.`);
    }
  }
  return expected;
}

export function resolveItemHealth(
  sourceState: SimSourceState,
  item: Pick<SimItem, 'checks' | 'review' | 'verification'>,
): Health {
  // Unknown is never Healthy; stale or down source immediately voids any prior verdict.
  if (sourceState !== 'current') return 'unknown';
  if (item.verification !== 'independently_verified') return 'unknown';
  if (item.checks === 'failing') return 'degraded';
  if (item.checks === 'passing' && item.review === 'reviewed_ok') return 'healthy';
  return 'unknown';
}

interface MutableState {
  sourceState: SimSourceState;
  items: Map<string, SimItem>;
  agents: Map<string, SimAgent>;
  deps: Map<string, SimDependency>;
}

function applyEvent(state: MutableState, ev: SimEvent): void {
  if (ev.sourceState) state.sourceState = ev.sourceState;

  const existing = state.items.get(ev.itemId);
  const nextBase: SimItem = existing ?? {
    id: ev.itemId,
    number: ev.prNumber,
    title: ev.title,
    repo: ev.repo,
    station: ev.station ?? 'dev',
    draft: ev.draft ?? 'unknown',
    checks: ev.checks ?? 'not_read',
    review: ev.review ?? 'not_read',
    taskState: ev.taskState ?? 'unknown',
    verification: ev.verification ?? 'not_verified',
    health: 'unknown',
    reworkArc: null,
    lastCitation: ev.citation,
  };

  const updated: SimItem = {
    ...nextBase,
    station: ev.station ?? nextBase.station,
    draft: ev.draft ?? nextBase.draft,
    checks: ev.checks ?? nextBase.checks,
    review: ev.review ?? nextBase.review,
    taskState: ev.taskState ?? nextBase.taskState,
    verification: ev.verification ?? nextBase.verification,
    reworkArc: ev.reworkFrom && ev.reworkTo ? { from: ev.reworkFrom, to: ev.reworkTo } : null,
    lastCitation: ev.citation,
    health: 'unknown',
  };
  state.items.set(ev.itemId, updated);

  // Re-evaluate health of every item on each event so sourceState transitions invalidate stale claims everywhere.
  for (const [id, item] of state.items.entries()) {
    const h = resolveItemHealth(state.sourceState, item);
    if (h !== item.health) state.items.set(id, { ...item, health: h });
  }

  if (ev.dependency) {
    const depKey = `${ev.itemId}->${ev.dependency.blockerKey}`;
    state.deps.set(depKey, {
      itemId: ev.itemId,
      blockerKey: ev.dependency.blockerKey,
      kind: ev.dependency.kind,
      outcome: ev.dependency.outcome,
      citation: ev.citation,
    });
  }

  if (ev.agent) {
    const finalItem = state.items.get(ev.itemId)!;
    state.agents.set(ev.agent.id, {
      id: ev.agent.id,
      name: ev.agent.name,
      status: ev.agent.status,
      station: ev.agent.station,
      targetItemId: ev.itemId,
      outcomeVerification: finalItem.verification,
    });
  }
}

/**
 * Projects an authorized snapshot at `stepIndex` (0-based) for `persona`.
 * Filtering by `isWithheld` runs FIRST so restricted events leave zero count, station, agent, or timeline trace.
 */
export function projectSimAt(
  rawEvents: readonly SimEvent[],
  stepIndex: number,
  persona: Persona,
): SimSnapshot {
  const provenance = assertSingleProvenance(rawEvents);
  const authorized = rawEvents.filter((e) => !isWithheld(e, persona));

  if (authorized.length === 0) {
    return {
      provenance,
      stepIndex: 0,
      totalSteps: 0,
      sourceState: 'unknown',
      currentEvent: null,
      items: [],
      agents: [],
      dependencies: [],
      eventsSeen: [],
    };
  }

  const clamped = Math.min(authorized.length - 1, Math.max(0, Math.floor(stepIndex)));
  const seen = authorized.slice(0, clamped + 1);
  const state: MutableState = {
    sourceState: 'unknown',
    items: new Map(),
    agents: new Map(),
    deps: new Map(),
  };

  for (const ev of seen) applyEvent(state, ev);

  return {
    provenance,
    stepIndex: clamped,
    totalSteps: authorized.length,
    sourceState: state.sourceState,
    currentEvent: seen[seen.length - 1] ?? null,
    items: [...state.items.values()],
    agents: [...state.agents.values()],
    dependencies: [...state.deps.values()],
    eventsSeen: seen,
  };
}

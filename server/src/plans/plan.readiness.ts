// BACK-156 C2: the plan core. planReadiness(projection, scope) builds the engine input, runs the existing
// COG-04 evaluator, checks the result with the independent validator and returns the `plan-v1` DTO.
// Pure and deterministic. If the validator does not accept the result, the answer is an explicit
// unavailable state, never the result (design section 4). No new rule: every answer is read off the
// engine's result (design section 3, "Answers derived from the engine's result").
import type { MemoryProjection } from '../memory/memory.types';
import { evaluate } from '../reasoning/reasoning.evaluator';
import type { ReasoningInput, ReasoningResult, TaskResult } from '../reasoning/reasoning.types';
import { validateResult } from '../reasoning/reasoning.validator';
import { relationships } from '../retrieval/retrieval.relations';
import type { ItemIdentity } from '../retrieval/retrieval.types';
import { BLOCKED_BY, planInput, type PlannedTask } from './plan.projection';
import { PLAN_VERSION, type PlanDependency, type PlanKind, type PlanReadiness, type PlanRefusal, type PlanScope, type PlanSupport, type PlanTask } from './plan.types';

/** The engine and its validator. Tests substitute them to prove a rejected result is never returned. */
export interface PlanEngine {
  readonly evaluate: (projection: MemoryProjection, input: ReasoningInput) => ReasoningResult;
  readonly validate: (projection: MemoryProjection, input: ReasoningInput, candidate: unknown) => boolean;
}
const ENGINE: PlanEngine = { evaluate, validate: validateResult };

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const identityKey = (i: ItemIdentity): string => JSON.stringify([i.sourceId, i.sourceRef, i.kind]);

function dependenciesOf(t: TaskResult): PlanDependency[] {
  return t.reasons
    .filter((r) => r.requirement?.startsWith(BLOCKED_BY))
    .map((r) => ({
      key: r.requirement!.slice(BLOCKED_BY.length),
      outcome: r.code === 'dependency-satisfied' ? 'satisfied' : r.code === 'dependency-unsatisfied' ? 'unsatisfied' : 'unknown',
      reason: r.code,
      evidence: r.evidence,
    }));
}

/** Most mentioning items listed per task (security review of C3, M2): bounds the answer and the access-log rows it writes. */
export const MAX_SUPPORTING = 10;

function supportingOf(projection: MemoryProjection, tasks: ReadonlySet<string>): { byTask: Map<string, PlanSupport[]>; truncated: boolean } {
  const byTask = new Map<string, PlanSupport[]>();
  // No task, no relationship walk (security review L1: this work runs after the read budget).
  if (tasks.size === 0) return { byTask, truncated: false };
  const rel = relationships(projection);
  let truncated = rel.truncated;
  for (const e of rel.edges) {
    if (e.type !== 'mentions' || e.to.kind !== 'jira_issue' || (e.from.kind !== 'pull_request' && e.from.kind !== 'issue')) continue;
    const k = identityKey(e.to);
    if (tasks.has(k)) byTask.set(k, [...(byTask.get(k) ?? []), { identity: e.from, basis: e.basis!, evidence: e.evidence }]);
  }
  for (const [k, list] of byTask) {
    list.sort((a, b) => cmp(identityKey(a.identity), identityKey(b.identity)));
    if (list.length > MAX_SUPPORTING) {
      byTask.set(k, list.slice(0, MAX_SUPPORTING));
      truncated = true;
    }
  }
  return { byTask, truncated };
}

function taskOf(t: TaskResult, planned: PlannedTask, supporting: Map<string, PlanSupport[]>): PlanTask {
  const dependencies = dependenciesOf(t);
  const lifecycle = t.reasons.find((r) => r.code.startsWith('lifecycle-'))?.code.slice('lifecycle-'.length) ?? 'unknown';
  return {
    key: planned.key,
    identity: planned.identity,
    state: t.state,
    lifecycle,
    dependenciesKnown: planned.dependenciesKnown,
    dependencies,
    blockers: dependencies.filter((d) => d.outcome === 'unsatisfied').map((d) => d.key),
    supporting: supporting.get(identityKey(planned.identity)) ?? [],
    evidence: t.evidence,
  };
}

export function planReadiness(projection: MemoryProjection, scope: PlanScope, engine: PlanEngine = ENGINE): PlanReadiness {
  const meta = {
    version: PLAN_VERSION,
    scope: { projectKey: typeof scope?.projectKey === 'string' ? scope.projectKey : '' },
    fingerprint: projection.fingerprint,
    policyVersion: projection.policyVersion,
    freshness: { evaluationAt: projection.clocks.evaluationAt, knownAt: projection.clocks.knownAt },
    scopeComplete: false,
  } as const;
  const empty = (kind: PlanKind, refusal: PlanRefusal | null, reasoningPolicyVersion: string | null = null): PlanReadiness => ({
    ...meta,
    kind,
    refusal,
    tasks: [],
    parallel: [],
    next: null,
    reasoningPolicyVersion,
    supportingTruncated: false,
  });

  const built = planInput(projection, scope);
  if (!built.ok) return empty(built.kind, built.refusal);
  const result = engine.evaluate(projection, built.input);
  if (!engine.validate(projection, built.input, result)) return empty('unavailable', 'validator-rejected');
  if (result.kind === 'invalid-input') return empty('refused', result.refusal ?? 'invalid-spec', result.reasoningPolicyVersion);

  const supporting = supportingOf(projection, new Set([...built.tasks.values()].map((t) => identityKey(t.identity))));
  const tasks = result.tasks.map((t) => taskOf(t, built.tasks.get(t.id)!, supporting.byTask));
  const keyOf = (id: string): string => built.tasks.get(id)!.key;
  return {
    ...meta,
    kind: result.kind,
    refusal: null,
    tasks,
    parallel: result.tasks.filter((t) => t.state === 'ready').map((t) => keyOf(t.id)),
    next: result.selected === null ? null : keyOf(result.selected),
    reasoningPolicyVersion: result.reasoningPolicyVersion,
    supportingTruncated: supporting.truncated,
  };
}

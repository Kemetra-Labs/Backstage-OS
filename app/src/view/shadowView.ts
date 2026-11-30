// COG-07 (BACK-110) shadow view model. Reads the committed cognitive-core fixture (src/fixture/shadow-cognition.json,
// kept equal to real engine output by server/test/shadow/shadow-fixture.spec.ts). No request is made. Anything malformed,
// or a reasoning result the independent validator did not accept, is refused as a whole: never shown, never guessed.

export const HIT_STATUSES = ['verified', 'stale', 'unknown', 'conflict', 'insufficient-history', 'no-value'] as const;
export const SEARCH_OUTCOMES = ['match', 'ambiguous', 'no-match', 'invalid-query'] as const;
export const TASK_STATES = ['done', 'ready', 'blocked', 'unknown'] as const;
export const REASONING_KINDS = ['recommended', 'no-ready-task', 'insufficient-evidence', 'invalid-input'] as const;

export type HitStatus = (typeof HIT_STATUSES)[number];
export type SearchOutcome = (typeof SEARCH_OUTCOMES)[number];
export type TaskState = (typeof TASK_STATES)[number];
export type ReasoningKind = (typeof REASONING_KINDS)[number];

export interface ShadowHit {
  readonly title: string;
  readonly kind: string;
  readonly sourceRef: string;
  readonly status: HitStatus;
  readonly tier: string;
}
export interface ShadowSearch {
  readonly query: string;
  readonly outcome: SearchOutcome;
  readonly totalMatches: number;
  readonly hits: readonly ShadowHit[];
}
export interface ShadowReason {
  readonly code: string;
  readonly requirement: string | null;
}
export interface ShadowTask {
  readonly id: string;
  readonly sourceRef: string | null;
  readonly state: TaskState;
  readonly reasons: readonly ShadowReason[];
}
export type ShadowView =
  | {
      readonly kind: 'ok';
      readonly versions: { readonly memory: string; readonly retrieval: string; readonly reasoning: string };
      readonly searches: readonly ShadowSearch[];
      readonly reasoning: { readonly kind: ReasoningKind; readonly selected: string | null; readonly tasks: readonly ShadowTask[] };
    }
  | { readonly kind: 'invalid' };

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => isStr(v) && (list as readonly string[]).includes(v);

class Invalid extends Error {}
const need = <T>(ok: boolean, v: T): T => {
  if (!ok) throw new Invalid();
  return v;
};
const str = (v: unknown): string => need(isStr(v), v as string);
const list = (v: unknown): unknown[] => need(Array.isArray(v), v as unknown[]);
const rec = (v: unknown): Rec => need(isRec(v), v as Rec);

function hit(v: unknown): ShadowHit {
  const h = rec(v);
  const sourceRef = str(h['sourceRef']);
  // An item without a title is shown by its reference, never as a blank row.
  const title = h['title'] === null ? sourceRef : str(h['title']);
  return { title, kind: str(h['kind']), sourceRef, status: need(oneOf(HIT_STATUSES, h['status']), h['status'] as HitStatus), tier: str(h['tier']) };
}

function searchOf(v: unknown): ShadowSearch {
  const s = rec(v);
  const total = s['totalMatches'];
  return {
    query: str(s['query']),
    outcome: need(oneOf(SEARCH_OUTCOMES, s['outcome']), s['outcome'] as SearchOutcome),
    totalMatches: need(Number.isInteger(total) && (total as number) >= 0, total as number),
    hits: list(s['hits']).map(hit),
  };
}

function taskOf(v: unknown): ShadowTask {
  const t = rec(v);
  const ref = t['sourceRef'];
  return {
    id: str(t['id']),
    sourceRef: ref === null ? null : str(ref),
    state: need(oneOf(TASK_STATES, t['state']), t['state'] as TaskState),
    reasons: list(t['reasons']).map((r) => {
      const x = rec(r);
      const req = x['requirement'];
      return { code: str(x['code']), requirement: req === null ? null : str(req) };
    }),
  };
}

/** The shadow view, or `invalid` when anything does not match the expected shape. */
export function readShadow(raw: unknown): ShadowView {
  try {
    const r = rec(raw);
    const reasoning = rec(r['reasoning']);
    need(reasoning['validated'] === true, null);
    const selected = reasoning['selected'];
    return {
      kind: 'ok',
      versions: { memory: str(r['memoryPolicyVersion']), retrieval: str(r['retrievalPolicyVersion']), reasoning: str(r['reasoningPolicyVersion']) },
      searches: list(r['searches']).map(searchOf),
      reasoning: {
        kind: need(oneOf(REASONING_KINDS, reasoning['kind']), reasoning['kind'] as ReasoningKind),
        selected: selected === null ? null : str(selected),
        tasks: list(reasoning['tasks']).map(taskOf),
      },
    };
  } catch (e) {
    if (e instanceof Invalid) return { kind: 'invalid' };
    throw e;
  }
}

export type LiveSearchView =
  | { readonly kind: 'ok'; readonly retrieval: string; readonly searches: readonly ShadowSearch[] }
  | { readonly kind: 'invalid' };

/** COG-07 live search: the server bodies, one per query, or `invalid` as a whole when any is malformed or there are none. */
export function readLiveSearches(bodies: readonly unknown[]): LiveSearchView {
  try {
    need(bodies.length > 0, null);
    const retrieval = str(rec(bodies[0])['retrievalPolicyVersion']);
    return { kind: 'ok', retrieval, searches: bodies.map(searchOf) };
  } catch (e) {
    if (e instanceof Invalid) return { kind: 'invalid' };
    throw e;
  }
}

// BACK-156 C4: the live plan (`plan-v1`, GET /cognition/projects/:id/plan). Read strictly: anything malformed is `invalid` as a
// whole, never partly shown. A refused, too large or unavailable plan carries no tasks and is said in words by the screen.
export const PLAN_KINDS = ['recommended', 'no-ready-task', 'insufficient-evidence', 'refused', 'scope-too-large', 'unavailable'] as const;
export const PLAN_REFUSALS = ['invalid-scope', 'duplicate-key', 'cycle', 'invalid-spec', 'too-many-tasks', 'too-many-blockers', 'validator-rejected'] as const;
export const DEPENDENCY_OUTCOMES = ['satisfied', 'unsatisfied', 'unknown'] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];
export type PlanRefusal = (typeof PLAN_REFUSALS)[number];
export type DependencyOutcome = (typeof DEPENDENCY_OUTCOMES)[number];

export interface LivePlanDependency {
  readonly key: string;
  readonly outcome: DependencyOutcome;
}
export interface LivePlanTask {
  readonly key: string;
  readonly sourceRef: string;
  readonly state: TaskState;
  readonly lifecycle: string;
  readonly dependenciesKnown: boolean;
  readonly dependencies: readonly LivePlanDependency[];
  readonly supporting: number;
}
export type LivePlanView =
  | {
      readonly kind: 'ok';
      readonly scope: string;
      readonly plan: PlanKind;
      readonly refusal: PlanRefusal | null;
      readonly next: string | null;
      readonly parallel: readonly string[];
      readonly tasks: readonly LivePlanTask[];
      readonly scopeComplete: boolean;
      readonly versions: { readonly memory: string; readonly reasoning: string | null };
    }
  | { readonly kind: 'invalid' };

function planTaskOf(v: unknown): LivePlanTask {
  const t = rec(v);
  const known = t['dependenciesKnown'];
  return {
    key: str(t['key']),
    sourceRef: str(t['sourceRef']),
    state: need(oneOf(TASK_STATES, t['state']), t['state'] as TaskState),
    lifecycle: str(t['lifecycle']),
    dependenciesKnown: need(typeof known === 'boolean', known as boolean),
    dependencies: list(t['dependencies']).map((d) => {
      const x = rec(d);
      return { key: str(x['key']), outcome: need(oneOf(DEPENDENCY_OUTCOMES, x['outcome']), x['outcome'] as DependencyOutcome) };
    }),
    supporting: list(t['supporting']).length,
  };
}

/** The live plan body, or `invalid`. A task list that does not fit the plan kind (tasks on a refusal, a `next` that is not a ready task) is invalid. */
export function readLivePlan(raw: unknown): LivePlanView {
  try {
    const r = rec(raw);
    need(r['version'] === 'plan-v1', null);
    const plan = need(oneOf(PLAN_KINDS, r['kind']), r['kind'] as PlanKind);
    const refusalRaw = r['refusal'];
    const refusal = refusalRaw === null ? null : need(oneOf(PLAN_REFUSALS, refusalRaw), refusalRaw as PlanRefusal);
    const evaluated = plan === 'recommended' || plan === 'no-ready-task' || plan === 'insufficient-evidence';
    need(evaluated === (refusal === null), null);
    const tasks = list(r['tasks']).map(planTaskOf);
    const parallel = list(r['parallel']).map(str);
    const next = r['next'] === null ? null : str(r['next']);
    need(evaluated || (tasks.length === 0 && parallel.length === 0 && next === null), null);
    const ready = new Set(tasks.filter((t) => t.state === 'ready').map((t) => t.key));
    need(parallel.every((k) => ready.has(k)) && parallel.length === ready.size && (next === null ? plan !== 'recommended' : ready.has(next) && plan === 'recommended'), null);
    const complete = r['scopeComplete'];
    const reasoning = r['reasoningPolicyVersion'];
    return {
      kind: 'ok',
      scope: str(rec(r['scope'])['projectKey']),
      plan,
      refusal,
      next,
      parallel,
      tasks,
      scopeComplete: need(typeof complete === 'boolean', complete as boolean),
      versions: { memory: str(r['policyVersion']), reasoning: reasoning === null ? null : str(reasoning) },
    };
  } catch (e) {
    if (e instanceof Invalid) return { kind: 'invalid' };
    throw e;
  }
}

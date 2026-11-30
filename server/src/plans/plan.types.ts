// BACK-156 (COG-11) plan contract `plan-v1`: live task readiness over one Jira project, from explicit facts
// only. See docs/planning/BACK-156/live-reasoning-design.md (sections 3 and 4). Advisory: a plan never
// executes, approves or schedules anything.
import type { FactStatus } from '../memory/memory.types';
import type { TaskState } from '../reasoning/reasoning.types';
import type { ItemIdentity } from '../retrieval/retrieval.types';

export const PLAN_VERSION = 'plan-v1';

/** The plan's scope: one Jira project key (v1: `BACK`). */
export interface PlanScope {
  readonly projectKey: string;
}

/** A declared *Blocks* link of a task, as the engine judged its target. */
export interface PlanDependency {
  /** The blocker's Jira key, as declared on the visible task. */
  readonly key: string;
  /** `unknown` covers a hidden, missing, stale or unreadable blocker alike: they are indistinguishable. */
  readonly outcome: 'satisfied' | 'unsatisfied' | 'unknown';
  /** The engine's reason code, e.g. `dependency-unsatisfied` or `dependency-missing`. */
  readonly reason: string;
  readonly evidence: readonly string[];
}

/** A visible PR or issue whose title mentions the task's key. Context only: it never blocks or unblocks. */
export interface PlanSupport {
  readonly identity: ItemIdentity;
  readonly basis: FactStatus;
  readonly evidence: readonly string[];
}

export interface PlanTask {
  readonly key: string;
  readonly identity: ItemIdentity;
  readonly state: TaskState;
  /** The engine's lifecycle reason without its prefix: `pending`, `stale`, `unknown`, `no-value`, ... */
  readonly lifecycle: string;
  /** False when the task's blockers were never read (an observation from before memory-v7, or a malformed list). */
  readonly dependenciesKnown: boolean;
  readonly dependencies: readonly PlanDependency[];
  /** Keys of the dependencies that are verified and not complete. */
  readonly blockers: readonly string[];
  readonly supporting: readonly PlanSupport[];
  readonly evidence: readonly string[];
}

export type PlanKind = 'recommended' | 'no-ready-task' | 'insufficient-evidence' | 'refused' | 'scope-too-large' | 'unavailable';

export type PlanRefusal =
  | 'invalid-scope'
  | 'duplicate-key'
  | 'cycle'
  | 'invalid-spec'
  | 'too-many-tasks'
  | 'too-many-blockers'
  | 'validator-rejected';

export interface PlanReadiness {
  readonly version: typeof PLAN_VERSION;
  readonly scope: PlanScope;
  readonly kind: PlanKind;
  readonly refusal: PlanRefusal | null;
  /** In key order (project, then issue number). Empty unless the plan was evaluated and validated. */
  readonly tasks: readonly PlanTask[];
  /** Every ready task: none waits on another by a declared dependency. Not a statement about people. */
  readonly parallel: readonly string[];
  /** The next safe task: the first ready one by key, or null. */
  readonly next: string | null;
  readonly fingerprint: string;
  readonly policyVersion: string;
  readonly reasoningPolicyVersion: string | null;
  readonly freshness: { readonly evaluationAt: string; readonly knownAt: string };
  /**
   * Always false in v1: the Jira connector reads the 20 most recently updated issues per poll, so an open
   * issue can be missing from the plan (design section 5, "Known limitation").
   */
  readonly scopeComplete: false;
  readonly supportingTruncated: boolean;
}

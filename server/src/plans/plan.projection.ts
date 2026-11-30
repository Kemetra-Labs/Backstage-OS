// BACK-156 C2: maps a reader's memory projection and a scope to the reasoning engine's existing input.
// Pure. Only items already in the projection (so already visible to the reader) are read: a hidden
// issue can be neither a task nor a resolved blocker, and a blocker that is not visible gets the
// engine's neutral `missing` fact, exactly as if it did not exist (design section 3).
import type { MemoryItem, MemoryProjection } from '../memory/memory.types';
import { MAX_REQUIREMENTS, MAX_TASKS } from '../reasoning/reasoning.rules';
import type { ReasoningInput, RequirementSpec, TaskSpec } from '../reasoning/reasoning.types';
import type { ItemIdentity } from '../retrieval/retrieval.types';
import { PLAN_VERSION, type PlanRefusal, type PlanScope } from './plan.types';

/** Jira project key, as the connector validates it. */
export const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,9}$/;
const ISSUE_KEY = /^([A-Z][A-Z0-9_]{1,9})-([1-9][0-9]{0,9})$/;
/** Spec ids are the zero-padded issue number, so the engine's string order is numeric order. */
const SPEC_ID_DIGITS = 12;
export const BLOCKED_BY = 'blocked-by:';
/** A requirement on an identity no observer can produce: the task's blockers were never read. */
export const DEPENDENCIES_NOT_READ = 'dependencies-not-read';
const NOT_READ_REF = 'plan:dependencies-not-read';

export interface PlannedTask {
  readonly key: string;
  readonly identity: ItemIdentity;
  readonly dependenciesKnown: boolean;
}

export type PlanInput =
  | { readonly ok: true; readonly input: ReasoningInput; readonly tasks: ReadonlyMap<string, PlannedTask> }
  | { readonly ok: false; readonly kind: 'refused' | 'scope-too-large'; readonly refusal: PlanRefusal };

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** `jira:BACK#issue/BACK-7` -> `BACK-7`, or null for any other ref. */
function keyOfRef(sourceRef: string): string | null {
  const m = /^jira:([A-Z][A-Z0-9_]{1,9})#issue\/(.+)$/.exec(sourceRef);
  if (!m || !ISSUE_KEY.test(m[2]!)) return null;
  return ISSUE_KEY.exec(m[2]!)![1] === m[1] ? m[2]! : null;
}

export const issueNumber = (key: string): number => Number(ISSUE_KEY.exec(key)![2]);
export const specIdOf = (key: string): string => String(issueNumber(key)).padStart(SPEC_ID_DIGITS, '0');
const identityOf = (i: MemoryItem): ItemIdentity => ({ sourceId: i.sourceId, sourceRef: i.sourceRef, kind: i.kind });

/** The task's own facts say it is done; only then is it left out of the scope. */
const isVerifiedDone = (i: MemoryItem): boolean => i.status === 'verified' && i.current?.payload['statusCategory'] === 'done';

/** The declared blockers of a task's current revision, or null when they cannot be read. */
function blockersOf(item: MemoryItem, key: string): { keys: readonly string[]; clipped: boolean } | null {
  const p = item.current?.payload;
  if (!p) return null;
  const list = p['blockedBy'];
  const clipped = p['linksClipped'];
  if (!Array.isArray(list) || typeof clipped !== 'boolean' || list.length > MAX_REQUIREMENTS) return null;
  if (!list.every((k) => typeof k === 'string' && ISSUE_KEY.test(k) && k !== key) || new Set(list).size !== list.length) return null;
  return { keys: list as string[], clipped };
}

/**
 * Builds the engine input for the scope. Refuses instead of truncating: more than MAX_TASKS tasks or a
 * clipped blocker list is `scope-too-large`, never a complete-looking answer.
 */
export function planInput(projection: MemoryProjection, scope: PlanScope): PlanInput {
  if (scope === null || typeof scope !== 'object' || typeof scope.projectKey !== 'string' || !PROJECT_KEY.test(scope.projectKey)) {
    return { ok: false, kind: 'refused', refusal: 'invalid-scope' };
  }
  const issues = projection.items.filter((i) => i.kind === 'jira_issue' && keyOfRef(i.sourceRef) !== null);
  // Every visible Jira issue of the task's own source, done or not, can satisfy its dependencies. A key names no Jira site, so
  // the same key in another source is another issue (security review of C3, M1): it never resolves a blocker.
  const bySourceKey = new Map(issues.map((i) => [JSON.stringify([i.sourceId, keyOfRef(i.sourceRef)]), i]));
  const inScope = issues.filter((i) => keyOfRef(i.sourceRef)!.startsWith(`${scope.projectKey}-`) && !isVerifiedDone(i));
  // Two tasks with one key would share one spec id: refused, not guessed.
  if (new Set(inScope.map((i) => keyOfRef(i.sourceRef))).size !== inScope.length) return { ok: false, kind: 'refused', refusal: 'duplicate-key' };
  if (inScope.length > MAX_TASKS) return { ok: false, kind: 'scope-too-large', refusal: 'too-many-tasks' };

  const tasks = new Map<string, PlannedTask>();
  const specs: TaskSpec[] = [];
  for (const item of inScope) {
    const key = keyOfRef(item.sourceRef)!;
    const blockers = blockersOf(item, key);
    if (blockers?.clipped) return { ok: false, kind: 'scope-too-large', refusal: 'too-many-blockers' };
    const requirements: RequirementSpec[] = blockers
      ? blockers.keys.map((b) => {
          const visible = bySourceKey.get(JSON.stringify([item.sourceId, b]));
          const project = ISSUE_KEY.exec(b)![1];
          const target = visible ? identityOf(visible) : { sourceId: item.sourceId, sourceRef: `jira:${project}#issue/${b}`, kind: 'jira_issue' };
          return { id: `${BLOCKED_BY}${b}`, kind: 'dependency', target, expected: 'complete' };
        })
      : [{ id: DEPENDENCIES_NOT_READ, kind: 'dependency', target: { sourceId: item.sourceId, sourceRef: NOT_READ_REF, kind: 'jira_issue' }, expected: 'complete' }];
    const id = specIdOf(key);
    tasks.set(id, { key, identity: identityOf(item), dependenciesKnown: blockers !== null });
    specs.push({ id, task: identityOf(item), requirements: [...requirements].sort((a, b) => cmp(a.id, b.id)) });
  }
  specs.sort((a, b) => cmp(a.id, b.id));
  return { ok: true, input: { specVersion: `${PLAN_VERSION}:${scope.projectKey}`, tasks: specs }, tasks };
}

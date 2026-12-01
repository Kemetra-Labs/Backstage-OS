// BACK-165 (T1, BACK-164 D01 to D05, owner disposition 2026-12-01): a deterministic, templated "why is this task in this state?"
// explanation for one task of the live plan (`plan-v1`). No model, no request: every line is read off fields the plan route
// already returned, and the words come from versioned EN/AR templates (SHADOW_COPY live.plan.explain).
//
// Fail closed. An explanation is given only when the task's state agrees with its own lifecycle and dependencies the way the
// engine (COG-04) derives it; any other combination, or a key that is not a plain Jira key, is `unavailable`, never guessed.
// Unknown is never ready or done: an unverified blocker is said to be unverified, and a task whose blockers were not read is
// said to be not ready.
import type { ExplainCopy } from '../i18n/screens/shadow';
import type { LivePlanTask } from './shadowView';

/** Bumped when a template's meaning or the line rules change, so a reviewer can tell which wording a screen used. */
export const EXPLAIN_VERSION = 'explain-t1-v1';

/** A Jira issue key as plan-v1 emits it. Anything else is refused, so a value can never break out of its isolate. */
const ISSUE_KEY = /^[A-Z][A-Z0-9_]{1,9}-[1-9][0-9]{0,8}$/;

/** Lifecycle reasons that mean the task's own Jira status is not a verified value. `missing` and anything unexpected read as unread. */
const UNVERIFIED_LIFECYCLES = ['stale', 'conflict', 'insufficient-history', 'no-value'] as const;
export type UnverifiedLifecycle = (typeof UNVERIFIED_LIFECYCLES)[number] | 'unread';

export type ExplainLine =
  | { readonly code: 'done'; readonly key: string }
  | { readonly code: 'lifecycle'; readonly key: string; readonly lifecycle: UnverifiedLifecycle }
  | { readonly code: 'not-read'; readonly key: string }
  | { readonly code: 'ready-no-blockers'; readonly key: string }
  | { readonly code: 'ready-all-done'; readonly key: string }
  | { readonly code: 'blocked'; readonly key: string }
  | { readonly code: 'unverified'; readonly key: string }
  | { readonly code: 'dep-satisfied'; readonly key: string; readonly dep: string }
  | { readonly code: 'dep-unsatisfied'; readonly key: string; readonly dep: string }
  | { readonly code: 'dep-unknown'; readonly key: string; readonly dep: string };

export type Explanation = { readonly kind: 'ok'; readonly lines: readonly ExplainLine[] } | { readonly kind: 'unavailable' };

const UNAVAILABLE: Explanation = { kind: 'unavailable' };

const lifecycleOf = (life: string): UnverifiedLifecycle => ((UNVERIFIED_LIFECYCLES as readonly string[]).includes(life) ? (life as UnverifiedLifecycle) : 'unread');

/** One line per declared blocker, in the order the plan lists them. */
function dependencyLines(t: LivePlanTask): ExplainLine[] {
  return t.dependencies.map((d) =>
    d.outcome === 'satisfied'
      ? { code: 'dep-satisfied', key: t.key, dep: d.key }
      : d.outcome === 'unsatisfied'
        ? { code: 'dep-unsatisfied', key: t.key, dep: d.key }
        : { code: 'dep-unknown', key: t.key, dep: d.key },
  );
}

/** The T1 explanation of one plan task, or `unavailable` when the task does not match a known, consistent pattern. */
export function explainTask(t: LivePlanTask): Explanation {
  if (!ISSUE_KEY.test(t.key) || !t.dependencies.every((d) => ISSUE_KEY.test(d.key))) return UNAVAILABLE;
  if (new Set(t.dependencies.map((d) => d.key)).size !== t.dependencies.length) return UNAVAILABLE;
  const ok = (head: ExplainLine, withDeps = true): Explanation => ({ kind: 'ok', lines: [head, ...(withDeps ? dependencyLines(t) : [])] });
  const outcomes = new Set(t.dependencies.map((d) => d.outcome));

  if (t.lifecycle === 'complete') return t.state === 'done' ? ok({ code: 'done', key: t.key }, false) : UNAVAILABLE;
  if (t.state === 'done') return UNAVAILABLE;

  if (t.lifecycle !== 'pending') {
    // The engine does not read blockers of a task whose own status is not verified: the state is unknown, and nothing else is said.
    return t.state === 'unknown' ? ok({ code: 'lifecycle', key: t.key, lifecycle: lifecycleOf(t.lifecycle) }, false) : UNAVAILABLE;
  }

  // Open (pending) from here on.
  if (!t.dependenciesKnown) {
    return t.state === 'unknown' && t.dependencies.length === 0 ? ok({ code: 'not-read', key: t.key }, false) : UNAVAILABLE;
  }
  if (outcomes.has('unsatisfied')) return t.state === 'blocked' ? ok({ code: 'blocked', key: t.key }) : UNAVAILABLE;
  if (outcomes.has('unknown')) return t.state === 'unknown' ? ok({ code: 'unverified', key: t.key }) : UNAVAILABLE;
  if (t.state !== 'ready') return UNAVAILABLE;
  return t.dependencies.length === 0 ? ok({ code: 'ready-no-blockers', key: t.key }) : ok({ code: 'ready-all-done', key: t.key });
}

/** The sentence for one line, in the reader's language. Pure: the same line and copy always give the same text. */
export function lineText(c: ExplainCopy, line: ExplainLine): string {
  switch (line.code) {
    case 'done':
      return c.done(line.key);
    case 'lifecycle':
      return c.lifecycle[line.lifecycle](line.key);
    case 'not-read':
      return c.notRead(line.key);
    case 'ready-no-blockers':
      return c.readyNoBlockers(line.key);
    case 'ready-all-done':
      return c.readyAllDone(line.key);
    case 'blocked':
      return c.blocked(line.key);
    case 'unverified':
      return c.unverified(line.key);
    case 'dep-satisfied':
      return c.depSatisfied(line.dep);
    case 'dep-unsatisfied':
      return c.depUnsatisfied(line.dep, line.key);
    case 'dep-unknown':
      return c.depUnknown(line.dep);
  }
}

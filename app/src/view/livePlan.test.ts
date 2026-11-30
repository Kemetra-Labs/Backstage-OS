// BACK-156 C4: the live plan body is read strictly. Anything malformed, or a body whose parts disagree (tasks on a refusal, a
// `next` that is not ready, a ready task left out of `parallel`), is invalid as a whole and never partly shown.
import { describe, expect, it } from 'vitest';
import { readLivePlan } from './shadowView';

const task = (key: string, state: string, over: Record<string, unknown> = {}) => ({
  key,
  sourceRef: `jira:BACK#issue/${key}`,
  state,
  lifecycle: 'pending',
  dependenciesKnown: true,
  dependencies: [],
  blockers: [],
  supporting: [],
  evidence: ['e1'],
  ...over,
});
const body = (over: Record<string, unknown> = {}) => ({
  version: 'plan-v1',
  scope: { projectKey: 'BACK' },
  kind: 'recommended',
  refusal: null,
  tasks: [task('BACK-1', 'ready'), task('BACK-2', 'blocked', { dependencies: [{ key: 'BACK-3', outcome: 'unsatisfied', reason: 'dependency-unsatisfied', evidence: [] }], blockers: ['BACK-3'] })],
  parallel: ['BACK-1'],
  next: 'BACK-1',
  fingerprint: 'f',
  policyVersion: 'memory-v7',
  reasoningPolicyVersion: 'reasoning-v3',
  freshness: { evaluationAt: '2026-11-30T12:00:00.000Z', knownAt: '2026-11-30T12:00:00.000Z' },
  scopeComplete: false,
  supportingTruncated: false,
  ...over,
});

describe('readLivePlan', () => {
  it('reads a recommended plan', () => {
    const v = readLivePlan(body());
    expect(v).toMatchObject({ kind: 'ok', scope: 'BACK', plan: 'recommended', next: 'BACK-1', parallel: ['BACK-1'], scopeComplete: false });
    if (v.kind !== 'ok') throw new Error('unreachable');
    expect(v.tasks[1]).toMatchObject({ key: 'BACK-2', state: 'blocked', dependencies: [{ key: 'BACK-3', outcome: 'unsatisfied' }] });
  });

  it('reads every refusal with no tasks', () => {
    for (const [kind, refusal] of [['refused', 'cycle'], ['scope-too-large', 'too-many-blockers'], ['unavailable', 'validator-rejected']] as const) {
      expect(readLivePlan(body({ kind, refusal, tasks: [], parallel: [], next: null, reasoningPolicyVersion: null }))).toMatchObject({ kind: 'ok', plan: kind, refusal });
    }
  });

  it('reads an unknown task whose blockers were never read', () => {
    const v = readLivePlan(body({ kind: 'insufficient-evidence', tasks: [task('BACK-1', 'unknown', { dependenciesKnown: false })], parallel: [], next: null }));
    expect(v).toMatchObject({ kind: 'ok', plan: 'insufficient-evidence', tasks: [{ dependenciesKnown: false, state: 'unknown' }] });
  });

  it.each([
    ['not an object', 'x'],
    ['another version', body({ version: 'plan-v2' })],
    ['an unknown kind', body({ kind: 'maybe' })],
    ['an unknown refusal', body({ kind: 'refused', refusal: 'tired', tasks: [], parallel: [], next: null })],
    ['a refusal with tasks', body({ kind: 'refused', refusal: 'cycle' })],
    ['an evaluated kind with a refusal', body({ refusal: 'cycle' })],
    ['a next task that is not ready', body({ next: 'BACK-2' })],
    ['recommended with no next', body({ next: null })],
    ['a ready task missing from parallel', body({ parallel: [] })],
    ['a blocked task in parallel', body({ parallel: ['BACK-1', 'BACK-2'] })],
    ['an unknown task state', body({ tasks: [task('BACK-1', 'ready'), task('BACK-2', 'maybe')] })],
    ['an unknown dependency outcome', body({ tasks: [task('BACK-1', 'ready'), task('BACK-2', 'blocked', { dependencies: [{ key: 'BACK-3', outcome: 'fine' }] })] })],
    ['a non-boolean dependenciesKnown', body({ tasks: [task('BACK-1', 'ready', { dependenciesKnown: 'yes' }), task('BACK-2', 'blocked')] })],
    ['a missing scopeComplete', body({ scopeComplete: undefined })],
  ])('refuses %s as a whole', (_label, raw) => {
    expect(readLivePlan(raw)).toEqual({ kind: 'invalid' });
  });
});

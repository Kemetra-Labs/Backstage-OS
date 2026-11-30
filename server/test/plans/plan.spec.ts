// BACK-156 C2: the plan core over synthetic memory projections. Explicit facts only: declared Blocks links
// (`blockedBy`, memory-v7) are the only dependencies; hidden, missing, stale and unread blockers never
// make a task ready; refusals are explicit and never truncated.
import { canonicalJson } from '../../src/memory/memory.canonical';
import { project } from '../../src/memory/memory.projector';
import type { MemoryProjection, MemoryRow } from '../../src/memory/memory.types';
import { specIdOf } from '../../src/plans/plan.projection';
import { MAX_SUPPORTING, planReadiness, type PlanEngine } from '../../src/plans/plan.readiness';
import { evaluate } from '../../src/reasoning/reasoning.evaluator';
import { validateResult } from '../../src/reasoning/reasoning.validator';
import { at, ghIssue, JIRA, jiraIssue, pr, request, sources } from '../memory/memory.fixture';

const JIRA2 = '00000000-0000-4000-8000-0000000000d4';
const SCOPE = { projectKey: 'BACK' };
let n = 0;
const o = (observedAt = at('11:55')) => ({ id: `e${String(++n).padStart(4, '0')}`, observedAt });
type Issue = { status?: string; blockedBy?: readonly string[]; linksClipped?: boolean };
const ji = (key: string, p: Issue = {}, observedAt?: string): MemoryRow =>
  jiraIssue(key, { updatedAt: at('11:00'), statusCategory: p.status ?? 'indeterminate', blockedBy: p.blockedBy ?? [], linksClipped: p.linksClipped ?? false }, o(observedAt));
const inSecondSource = (r: MemoryRow): MemoryRow => ({ ...r, sourceId: JIRA2 });

/** The reader's projection. Rows of a source the reader cannot see never reach it (memory filters them first). */
function projectionOf(rows: readonly MemoryRow[], secondSourceVisible = false): MemoryProjection {
  const visible = secondSourceVisible ? [...sources(), { sourceId: JIRA2, provider: 'jira' as const, purgeHorizon: null }] : sources();
  return project(rows, request({ sources: visible }));
}
const plan = (rows: readonly MemoryRow[], secondSourceVisible = false) => planReadiness(projectionOf(rows, secondSourceVisible), SCOPE);
const task = (p: ReturnType<typeof plan>, key: string) => p.tasks.find((t) => t.key === key)!;

describe('readiness from declared Blocks links', () => {
  const world = () => [
    ji('BACK-1'),
    ji('BACK-2', { blockedBy: ['BACK-3'] }),
    ji('BACK-3', { status: 'new' }),
    ji('BACK-4', { blockedBy: ['BACK-5'] }),
    ji('BACK-5', { status: 'done' }),
    ji('OPS-1'),
  ];

  it('answers the five questions from the engine result', () => {
    const p = plan(world());
    expect(p).toMatchObject({ version: 'plan-v1', kind: 'recommended', refusal: null, next: 'BACK-1', scopeComplete: false });
    // Ready: no declared blocker, or every blocker done. Done tasks are not in the scope.
    expect(p.tasks.map((t) => [t.key, t.state])).toEqual([['BACK-1', 'ready'], ['BACK-2', 'blocked'], ['BACK-3', 'ready'], ['BACK-4', 'ready']]);
    // Blocked, and by what.
    expect(task(p, 'BACK-2')).toMatchObject({ blockers: ['BACK-3'], dependencies: [{ key: 'BACK-3', outcome: 'unsatisfied', reason: 'dependency-unsatisfied' }] });
    // Explicit dependencies, each cited.
    expect(task(p, 'BACK-4').dependencies).toEqual([{ key: 'BACK-5', outcome: 'satisfied', reason: 'dependency-satisfied', evidence: [expect.any(String)] }]);
    // Parallel work: every ready task.
    expect(p.parallel).toEqual(['BACK-1', 'BACK-3', 'BACK-4']);
  });

  it('only issues of the scope project are tasks; other visible issues can still be blockers', () => {
    const p = plan([ji('BACK-1', { blockedBy: ['OPS-1'] }), ji('OPS-1', { status: 'done' })]);
    expect(p.tasks.map((t) => t.key)).toEqual(['BACK-1']);
    expect(task(p, 'BACK-1')).toMatchObject({ state: 'ready', dependencies: [{ key: 'OPS-1', outcome: 'satisfied' }] });
  });

  it('orders by issue number, not by string: BACK-2 is next before BACK-10', () => {
    const p = plan([ji('BACK-10'), ji('BACK-2')]);
    expect(p.next).toBe('BACK-2');
    expect(p.tasks.map((t) => t.key)).toEqual(['BACK-2', 'BACK-10']);
    expect(specIdOf('BACK-10') > specIdOf('BACK-2')).toBe(true);
  });

  it('says no-ready-task when everything is blocked by verified facts', () => {
    const p = plan([ji('BACK-1', { blockedBy: ['BACK-2'] }), ji('BACK-2', { blockedBy: ['BACK-3'] }), ji('BACK-3', { status: 'new', blockedBy: ['OPS-1'] }), ji('OPS-1', { status: 'new' })]);
    expect(p).toMatchObject({ kind: 'no-ready-task', next: null, parallel: [] });
  });

  it('an empty scope is no-ready-task with no tasks', () => {
    expect(plan([ji('OPS-1')])).toMatchObject({ kind: 'no-ready-task', tasks: [], next: null });
  });

  it('lists mentioning PRs and issues as context only: a mention never unblocks', () => {
    const rows = [ji('BACK-2', { blockedBy: ['BACK-3'] }), ji('BACK-3', { status: 'new' }), pr(12, { title: 'BACK-2: fix the login flow', state: 'closed', updatedAt: at('11:00') }, o()), ghIssue(4, { title: 'BACK-3 follow-up', updatedAt: at('11:00') }, o())];
    const p = plan(rows);
    expect(task(p, 'BACK-2')).toMatchObject({ state: 'blocked', supporting: [{ identity: { kind: 'pull_request' }, basis: 'verified' }] });
    expect(task(p, 'BACK-3').supporting).toEqual([expect.objectContaining({ identity: expect.objectContaining({ kind: 'issue' }) })]);
    expect(p.supportingTruncated).toBe(false);
  });

  it(`keeps at most ${MAX_SUPPORTING} mentions per task and says when more exist (security review M2)`, () => {
    const prs = Array.from({ length: MAX_SUPPORTING + 3 }, (_, i) => pr(100 + i, { title: `BACK-1 part ${i}`, updatedAt: at('11:00') }, o()));
    const p = plan([ji('BACK-1'), ...prs]);
    expect(task(p, 'BACK-1').supporting).toHaveLength(MAX_SUPPORTING);
    expect(p.supportingTruncated).toBe(true);
  });
});

describe('unknown is never ready (fail closed)', () => {
  it('a blocker the reader cannot see makes the task unknown, exactly as a nonexistent one', () => {
    const back1 = ji('BACK-1', { blockedBy: ['SEC-1'] });
    const hidden = plan([back1, inSecondSource(ji('SEC-1', { status: 'done' }))]);
    const missing = plan([back1]);
    expect(task(hidden, 'BACK-1')).toMatchObject({ state: 'unknown', blockers: [], dependencies: [{ key: 'SEC-1', outcome: 'unknown', reason: 'dependency-missing', evidence: [] }] });
    expect(hidden.kind).toBe('insufficient-evidence');
    expect(canonicalJson(hidden)).toBe(canonicalJson(missing));
  });

  it('a blocker resolves only within the task\'s own Jira source: the same key in another source is not the same issue', () => {
    // Security review of C3 (M1): two sources can be two Jira sites, and a key names no site. Site B's done SEC-1 must not
    // satisfy a blocker declared on site A, where SEC-1 is not in memory (the connector reads a 20-issue window).
    const p = plan([ji('BACK-1', { blockedBy: ['SEC-1'] }), inSecondSource(ji('SEC-1', { status: 'done' }))], true);
    expect(task(p, 'BACK-1')).toMatchObject({ state: 'unknown', dependencies: [{ key: 'SEC-1', outcome: 'unknown', reason: 'dependency-missing' }] });
    expect(p.next).toBeNull();
  });

  it('the same key in another source does not hide a blocker either way: only the own-source issue counts', () => {
    const p = plan([ji('BACK-1', { blockedBy: ['SEC-1'] }), ji('SEC-1', { status: 'new' }), inSecondSource(ji('SEC-1', { status: 'done' }))], true);
    expect(task(p, 'BACK-1')).toMatchObject({ state: 'blocked', blockers: ['SEC-1'] });
  });

  it('hidden issues change no visible answer, count or recommendation', () => {
    const visible = [ji('BACK-1', { blockedBy: ['BACK-2'] }), ji('BACK-2', { status: 'new' }), ji('BACK-3')];
    const noise = [inSecondSource(ji('BACK-9')), inSecondSource(ji('BACK-1', { status: 'done' })), inSecondSource(ji('BACK-2', { status: 'done' }))];
    expect(canonicalJson(plan([...visible, ...noise]))).toBe(canonicalJson(plan(visible)));
  });

  it('a stale blocker makes the task unknown', () => {
    const p = plan([ji('BACK-1', { blockedBy: ['BACK-2'] }), ji('BACK-2', { status: 'done' }, at('11:30'))]);
    expect(task(p, 'BACK-1')).toMatchObject({ state: 'unknown', dependencies: [{ key: 'BACK-2', outcome: 'unknown', reason: 'dependency-stale' }] });
  });

  it('a task whose blockers were never read (a memory-v6 row) is unknown, never ready or next', () => {
    const old = jiraIssue('BACK-1', { updatedAt: at('11:00') }, o());
    const { blockedBy: _b, linksClipped: _l, ...payload } = old.payload as Record<string, unknown>;
    const p = plan([{ ...old, payload }]);
    expect(task(p, 'BACK-1')).toMatchObject({ state: 'unknown', dependenciesKnown: false, dependencies: [], blockers: [] });
    expect(p).toMatchObject({ kind: 'insufficient-evidence', next: null, parallel: [] });
  });

  it.each([
    ['a non-array', 'BACK-2'],
    ['a malformed key', ['back-2']],
    ['a self link', ['BACK-1']],
    ['a duplicate', ['BACK-2', 'BACK-2']],
    ['more than 20 keys', Array.from({ length: 21 }, (_, i) => `BACK-${i + 100}`)],
  ])('a blocker list that is %s counts as not read', (_label, blockedBy) => {
    const row = ji('BACK-1');
    const p = plan([{ ...row, payload: { ...row.payload, blockedBy } }, ji('BACK-2', { status: 'done' })]);
    expect(task(p, 'BACK-1')).toMatchObject({ state: 'unknown', dependenciesKnown: false });
  });

  it('a task whose own status is stale is unknown, and a stale done task stays in the scope', () => {
    const p = plan([ji('BACK-1', {}, at('11:30')), ji('BACK-2', { status: 'done' }, at('11:30'))]);
    expect(p.tasks.map((t) => [t.key, t.state, t.lifecycle])).toEqual([['BACK-1', 'unknown', 'stale'], ['BACK-2', 'unknown', 'stale']]);
  });
});

describe('explicit refusals, never a truncated answer', () => {
  it('more than 50 tasks is scope-too-large; 50 is evaluated', () => {
    const issues = (count: number) => Array.from({ length: count }, (_, i) => ji(`BACK-${i + 1}`));
    expect(plan(issues(50))).toMatchObject({ kind: 'recommended' });
    expect(plan(issues(51))).toMatchObject({ kind: 'scope-too-large', refusal: 'too-many-tasks', tasks: [], next: null, parallel: [] });
  });

  it('a task with more than 20 declared blockers (linksClipped) is scope-too-large', () => {
    const p = plan([ji('BACK-1', { blockedBy: Array.from({ length: 20 }, (_, i) => `BACK-${i + 100}`), linksClipped: true }), ji('BACK-2')]);
    expect(p).toMatchObject({ kind: 'scope-too-large', refusal: 'too-many-blockers', tasks: [], next: null });
  });

  it('a dependency cycle is refused by the engine', () => {
    expect(plan([ji('BACK-1', { blockedBy: ['BACK-2'] }), ji('BACK-2', { blockedBy: ['BACK-1'] }), ji('BACK-3')])).toMatchObject({ kind: 'refused', refusal: 'cycle', tasks: [], next: null });
  });

  it('one key in two visible sources is refused, not guessed', () => {
    expect(plan([ji('BACK-1'), inSecondSource(ji('BACK-1'))], true)).toMatchObject({ kind: 'refused', refusal: 'duplicate-key', tasks: [] });
  });

  it.each([[{ projectKey: 'back' }], [{ projectKey: 'BACK) OR 1=1' }], [{ projectKey: '' }], [{}], [null]])('scope %j is refused', (scope) => {
    expect(planReadiness(projectionOf([ji('BACK-1')]), scope as never)).toMatchObject({ kind: 'refused', refusal: 'invalid-scope', tasks: [] });
  });
});

describe('the independent validator gates every answer', () => {
  it('a result the validator rejects is never returned: the plan is unavailable', () => {
    const tampered: PlanEngine = {
      evaluate: (projection, input) => {
        const r = evaluate(projection, input);
        return { ...r, selected: r.tasks.at(-1)!.id, tasks: r.tasks.map((t) => ({ ...t, state: 'ready' as const })) };
      },
      validate: validateResult,
    };
    const p = planReadiness(projectionOf([ji('BACK-1', { blockedBy: ['BACK-2'] }), ji('BACK-2', { status: 'new' })]), SCOPE, tampered);
    expect(p).toMatchObject({ kind: 'unavailable', refusal: 'validator-rejected', tasks: [], parallel: [], next: null });
  });

  it('the real engine passes the real validator, and the DTO is plain, deterministic JSON', () => {
    const rows = [ji('BACK-1', { blockedBy: ['BACK-2'] }), ji('BACK-2', { status: 'new' }), ji('BACK-3')];
    const a = plan(rows);
    expect(a.kind).toBe('recommended');
    expect(JSON.parse(JSON.stringify(a))).toEqual(a);
    expect(canonicalJson(plan(rows))).toBe(canonicalJson(a));
    expect(a.fingerprint).toBe(projectionOf(rows).fingerprint);
  });

  it('the task identity cites only the visible source', () => {
    const p = plan([ji('BACK-1')]);
    expect(task(p, 'BACK-1').identity).toEqual({ sourceId: JIRA, sourceRef: 'jira:BACK#issue/BACK-1', kind: 'jira_issue' });
  });
});

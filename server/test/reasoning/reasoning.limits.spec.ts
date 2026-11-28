// BACK-155 AC3 and Q2: the first reliable boundary for an untrusted candidate is its serialized form. Key
// enumeration on an object someone else built cannot be bounded without enumerating it, so a future transport
// (BACK-156 live reasoning, BACK-168 MCP) hands the validator the JSON string, and anything over the length cap
// is refused before JSON.parse runs. The cap is derived from the largest result the input rules allow.
import { jest } from '@jest/globals';
import { runInNewContext } from 'node:vm';
import { project } from '../../src/memory/memory.projector';
import type { MemoryProjection, MemoryRow } from '../../src/memory/memory.types';
import { evaluate } from '../../src/reasoning/reasoning.evaluator';
import { isValidInput, MAX_ID, MAX_IDENTITY_FIELD, MAX_REQUIREMENTS, MAX_TASKS } from '../../src/reasoning/reasoning.rules';
import type { ReasoningInput, RequirementSpec, TaskSpec } from '../../src/reasoning/reasoning.types';
import { MAX_CANDIDATE_CHARS, validateResult, validateSerializedResult } from '../../src/reasoning/reasoning.validator';
import type { ItemIdentity } from '../../src/retrieval/retrieval.types';
import { at, JIRA, jiraIssue, request, sources } from '../memory/memory.fixture';

const JI = (key: string): ItemIdentity => ({ sourceId: JIRA, sourceRef: `jira:${key.slice(0, key.lastIndexOf('-'))}#issue/${key}`, kind: 'jira_issue' });
const longId = (prefix: string, n: number) => `${prefix}${n}`.padEnd(MAX_ID, 'x');

/** A UUID-shaped evidence id (36 characters), as real evidence ids are. */
const uuid = (kind: number, n: number) => `00000000-0000-4000-${8000 + kind}-${String(n).padStart(12, '0')}`;

/**
 * The worst case the rules allow: every task and every dependency exists and is in progress, so every
 * requirement yields a reason with evidence. Each item is observed twice (a run whose first and last
 * evidence ids differ), so each fact cites two UUIDs. Task refs are the real item refs: a task must be visible.
 */
function largest(): { projection: MemoryProjection; input: ReasoningInput } {
  const rows: MemoryRow[] = [];
  const twice = (key: string, kind: number, n: number) => {
    for (const [i, observedAt] of [[0, at('11:54')], [1, at('11:55')]] as const) {
      rows.push(jiraIssue(key, { updatedAt: at('11:00'), statusCategory: 'indeterminate' }, { id: uuid(kind, n * 2 + i), observedAt }));
    }
  };
  const tasks = Array.from({ length: MAX_TASKS }, (_, t) => {
    twice(`TASK-${t + 1}`, 1, t);
    const requirements = Array.from({ length: MAX_REQUIREMENTS }, (_, r) => {
      const n = t * MAX_REQUIREMENTS + r + 1;
      twice(`DEP-${n}`, 2, n);
      return { id: longId('r', n), kind: 'dependency' as const, target: JI(`DEP-${n}`), expected: 'complete' as const };
    });
    return { id: longId('t', t), task: JI(`TASK-${t + 1}`), requirements };
  });
  return { projection: project(rows, request({ sources: sources() })), input: { specVersion: longId('spec', 1), tasks } };
}

describe('the serialized candidate boundary (BACK-155 Q2)', () => {
  const { projection, input } = largest();
  const json = JSON.stringify(evaluate(projection, input));

  it('the largest legitimate result fits the cap, with room to spare, and is accepted', () => {
    // Measured on 2026-11-28 with UUID evidence ids and two observations per item: 343,707 characters. Twice the largest legitimate result fits.
    expect(json.length * 2).toBeLessThanOrEqual(MAX_CANDIDATE_CHARS);
    expect(validateSerializedResult(projection, input, json)).toBe(true);
  });

  it('a candidate of exactly the cap is parsed and validated; one more character is not', () => {
    expect(validateSerializedResult(projection, input, ' '.repeat(MAX_CANDIDATE_CHARS - json.length) + json)).toBe(true);
  });

  it('one character over the cap is refused without parsing', () => {
    const parse = jest.spyOn(JSON, 'parse');
    try {
      expect(validateSerializedResult(projection, input, ' '.repeat(MAX_CANDIDATE_CHARS + 1))).toBe(false);
      // The count, not the calls: on failure Jest would print the 1 MB argument and hang formatting it (BACK-155).
      expect(parse.mock.calls.length).toBe(0);
    } finally {
      parse.mockRestore();
    }
  });

  it('malformed JSON, a forged result and a non-string are refused', () => {
    expect(validateSerializedResult(projection, input, '{')).toBe(false);
    expect(validateSerializedResult(projection, input, json.replace(projection.fingerprint, '0'.repeat(64)))).toBe(false);
    expect(validateSerializedResult(projection, input, 42 as unknown as string)).toBe(false);
  });
});

// BACK-155 (COG-10) AC3: every input limit and the candidate cap, at, just over and far over. "Far over" is a
// dense array of a million entries or a megabyte-long string: refusing it must cost a length check, not a
// walk over what it holds. The far-over arrays are Proxies that count every read of an entry (including
// `Object.hasOwn`), so a check that enumerates before checking the length goes red however fast it is. An exceeded input
// limit is the clear refusal `invalid-input` / `invalid-spec`, and the validator agrees with it; a candidate
// that breaks a limit is `false` (the agreed boolean contract, unchanged).
const FAR = 1_000_000;
const FAST_MS = 1_000; // a backstop only; the entry counter is the real check
let entryReads = 0;
const isIndex = (k: string | symbol): boolean => typeof k === 'string' && /^\d+$/.test(k);
/** A dense array of `n` copies of `entry` that counts every read of one of its entries. */
const counted = <T>(n: number, entry: T): T[] =>
  new Proxy(new Array<T>(n).fill(entry), {
    get: (t, k, r) => (isIndex(k) && entryReads++, Reflect.get(t, k, r)),
    has: (t, k) => (isIndex(k) && entryReads++, Reflect.has(t, k)),
    getOwnPropertyDescriptor: (t, k) => (isIndex(k) && entryReads++, Reflect.getOwnPropertyDescriptor(t, k)),
  });

describe('input limits, at, just over and far over (BACK-155 AC3)', () => {
  const small = project([jiraIssue('BACK-1', { updatedAt: at('11:00'), statusCategory: 'indeterminate' }, { id: uuid(3, 1), observedAt: at('11:55') })], request({ sources: sources() }));
  const spec = (tasks: unknown): ReasoningInput => ({ specVersion: 'limits', tasks }) as unknown as ReasoningInput;
  const taskN = (t: number, requirements: unknown = []): TaskSpec => ({ id: `t${t}`, task: JI(`BACK-${t + 1}`), requirements }) as TaskSpec;
  const deps = (n: number): RequirementSpec[] => Array.from({ length: n }, (_, r) => ({ id: `r${r}`, kind: 'dependency', target: JI(`DEP-${r + 1}`), expected: 'complete' }));
  const withId = (length: number) => spec([{ ...taskN(0), id: 'x'.repeat(length) }]);
  const withRef = (length: number) => spec([{ ...taskN(0), task: { ...JI('BACK-1'), sourceRef: 'jira:BACK#issue/BACK-1'.padEnd(length, 'x') } }]);
  const withSourceId = (length: number) => spec([{ ...taskN(0), task: { ...JI('BACK-1'), sourceId: JIRA.padEnd(length, 'x') } }]);
  const withTargetRef = (length: number) =>
    spec([taskN(0, [{ ...deps(1)[0]!, target: { ...JI('DEP-1'), sourceRef: 'jira:DEP#issue/DEP-1'.padEnd(length, 'x') } }])]);
  // An identity's `kind` must be one exact known value, so its length limit is never the deciding check.

  const limits: [string, ReasoningInput, ReasoningInput, ReasoningInput][] = [
    [`tasks (${MAX_TASKS})`, spec(Array.from({ length: MAX_TASKS }, (_, t) => taskN(t))), spec(Array.from({ length: MAX_TASKS + 1 }, (_, t) => taskN(t))), spec(counted(FAR, taskN(0)))],
    [`requirements (${MAX_REQUIREMENTS})`, spec([taskN(0, deps(MAX_REQUIREMENTS))]), spec([taskN(0, deps(MAX_REQUIREMENTS + 1))]), spec([taskN(0, counted(FAR, deps(1)[0]))])],
    [`id length (${MAX_ID})`, withId(MAX_ID), withId(MAX_ID + 1), withId(1 << 20)],
    [`task sourceRef length (${MAX_IDENTITY_FIELD})`, withRef(MAX_IDENTITY_FIELD), withRef(MAX_IDENTITY_FIELD + 1), withRef(1 << 20)],
    [`task sourceId length (${MAX_IDENTITY_FIELD})`, withSourceId(MAX_IDENTITY_FIELD), withSourceId(MAX_IDENTITY_FIELD + 1), withSourceId(1 << 20)],
    [`requirement target sourceRef length (${MAX_IDENTITY_FIELD})`, withTargetRef(MAX_IDENTITY_FIELD), withTargetRef(MAX_IDENTITY_FIELD + 1), withTargetRef(1 << 20)],
  ];

  describe.each(limits)('%s', (_name, atLimit, justOver, farOver) => {
    it('at the limit: valid, evaluated, and the validator accepts the result in both forms', () => {
      expect(isValidInput(atLimit)).toBe(true);
      const r = evaluate(small, atLimit);
      expect(r.kind).not.toBe('invalid-input');
      expect(validateResult(small, atLimit, r)).toBe(true);
      expect(validateSerializedResult(small, atLimit, JSON.stringify(r))).toBe(true);
    });

    it.each([
      ['just over', justOver],
      ['far over', farOver],
    ])('%s: refused as invalid-spec without reading entries, the validator agrees and refuses a forged answer', (_n, over) => {
      entryReads = 0;
      const start = performance.now();
      expect(isValidInput(over)).toBe(false);
      const r = evaluate(small, over);
      expect(r).toMatchObject({ kind: 'invalid-input', refusal: 'invalid-spec', selected: null, tasks: [] });
      expect(validateResult(small, over, r)).toBe(true);
      expect(validateResult(small, over, { ...r, kind: 'recommended', selected: 't0' })).toBe(false);
      expect(validateSerializedResult(small, over, JSON.stringify(r))).toBe(true);
      expect(performance.now() - start).toBeLessThan(FAST_MS);
      expect(entryReads).toBe(0);
    });
  });
});

describe('the candidate cap, far over and worst-case content at the cap (BACK-155 AC3)', () => {
  const { projection, input } = largest();
  const result = evaluate(projection, input);
  const json = JSON.stringify(result);

  /** Replaces `"__fill__":0` in a template with as many distinct keys as fit, so the whole stays within the cap. */
  const fillKeys = (template: string): { text: string; keys: number } => {
    const room = MAX_CANDIDATE_CHARS - (template.length - '"__fill__":0'.length);
    const parts: string[] = [];
    let used = -1; // no comma before the first key
    for (let i = 0; ; i++) {
      const part = `"k${i}":0`;
      if (used + 1 + part.length > room) break;
      parts.push(part);
      used += 1 + part.length;
    }
    return { text: template.replace('"__fill__":0', parts.join(',')), keys: parts.length };
  };
  /** Replaces `"__deep__"` with an array nested as deep as fits within the cap. */
  const fillDepth = (template: string): string => {
    const depth = Math.floor((MAX_CANDIDATE_CHARS - (template.length - '"__deep__"'.length)) / 2);
    return template.replace('"__deep__"', '['.repeat(depth) + ']'.repeat(depth));
  };
  const timed = (text: string): boolean => {
    expect(text.length).toBeLessThanOrEqual(MAX_CANDIDATE_CHARS);
    const start = performance.now();
    const ok = validateSerializedResult(projection, input, text);
    expect(performance.now() - start).toBeLessThan(FAST_MS);
    return ok;
  };

  it('far over the cap (16x) is refused without parsing, even when it is the right answer padded', () => {
    const parse = jest.spyOn(JSON, 'parse');
    try {
      expect(validateSerializedResult(projection, input, ' '.repeat(16 * MAX_CANDIDATE_CHARS))).toBe(false);
      expect(validateSerializedResult(projection, input, json + ' '.repeat(16 * MAX_CANDIDATE_CHARS))).toBe(false);
      expect(parse.mock.calls.length).toBe(0); // the count, not the calls: a failure must not print 16 MB
    } finally {
      parse.mockRestore();
    }
  });

  it('the most top-level keys that fit within the cap: every expected key present, refused quickly', () => {
    const { text, keys } = fillKeys(json.slice(0, -1) + ',"__fill__":0}');
    expect(keys).toBeGreaterThan(50_000); // the most keys an attacker can make the validator enumerate
    expect(timed(text)).toBe(false);
  });

  it('the most keys that fit, inside a nested task object, refused quickly', () => {
    const t0 = JSON.stringify(result.tasks[0]);
    const { text, keys } = fillKeys(json.replace(t0, t0.slice(0, -1) + ',"__fill__":0}'));
    expect(keys).toBeGreaterThan(50_000);
    expect(timed(text)).toBe(false);
  });

  it('the deepest nesting that fits within the cap, at the top and inside a reason, is refused, bounded by the expected result', () => {
    expect(timed(fillDepth('"__deep__"'))).toBe(false);
    const deep = JSON.parse(json);
    deep.tasks[0].reasons[0].evidence = '__deep__';
    expect(timed(fillDepth(JSON.stringify(deep)))).toBe(false);
  });

  // Each foreign container holds only primitives, so the refusal is that container's own prototype check.
  it('cross-realm candidates are refused: a plain object and an array built in another realm', () => {
    expect(validateResult(projection, input, JSON.parse(json))).toBe(true); // control: same data, this realm
    const foreignObject = JSON.parse(json);
    foreignObject.tasks[0].task = runInNewContext(`(${JSON.stringify(result.tasks[0]!.task)})`);
    expect(validateResult(projection, input, foreignObject)).toBe(false);
    const foreignArray = JSON.parse(json);
    foreignArray.tasks[0].evidence = runInNewContext(`(${JSON.stringify(result.tasks[0]!.evidence)})`);
    expect(Array.isArray(foreignArray.tasks[0].evidence)).toBe(true);
    expect(validateResult(projection, input, foreignArray)).toBe(false);
    expect(validateResult(projection, input, runInNewContext(`(${json})`))).toBe(false); // the whole candidate
  });
});

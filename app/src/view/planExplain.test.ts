// BACK-165 T1: the templated "why this state" explanation of a live plan task. Fixed wording in EN and AR, read only off the
// plan answer; any task that does not fit the engine's own rules is refused as a whole; unknown is never ready, done or healthy.
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SHADOW_COPY } from '../i18n/screens/shadow';
import { PlanExplanation } from '../screens/Shadow';
import { EXPLAIN_VERSION, explainTask, lineText, type ExplainLine } from './planExplain';
import type { LivePlanTask } from './shadowView';

const task = (over: Partial<LivePlanTask>): LivePlanTask => ({
  key: 'BACK-12',
  sourceRef: 'jira:BACK#issue/BACK-12',
  state: 'ready',
  lifecycle: 'pending',
  dependenciesKnown: true,
  dependencies: [],
  supporting: 0,
  ...over,
});
const dep = (key: string, outcome: 'satisfied' | 'unsatisfied' | 'unknown') => ({ key, outcome });
const codes = (t: LivePlanTask): string[] | 'unavailable' => {
  const e = explainTask(t);
  return e.kind === 'ok' ? e.lines.map((l) => l.code) : 'unavailable';
};
const texts = (t: LivePlanTask, lang: 'en' | 'ar'): string[] => {
  const e = explainTask(t);
  if (e.kind !== 'ok') throw new Error('unavailable');
  return e.lines.map((l) => lineText(SHADOW_COPY[lang].explain, l));
};

/** Every consistent pattern the engine can produce, with the line codes it must explain it by. */
const PATTERNS: ReadonlyArray<readonly [string, LivePlanTask, readonly string[]]> = [
  ['done', task({ state: 'done', lifecycle: 'complete' }), ['done']],
  ['ready, no blockers', task({}), ['ready-no-blockers']],
  ['ready, every blocker done', task({ dependencies: [dep('BACK-3', 'satisfied'), dep('BACK-4', 'satisfied')] }), ['ready-all-done', 'dep-satisfied', 'dep-satisfied']],
  ['blocked', task({ state: 'blocked', dependencies: [dep('BACK-3', 'satisfied'), dep('BACK-4', 'unsatisfied'), dep('BACK-5', 'unknown')] }), ['blocked', 'dep-satisfied', 'dep-unsatisfied', 'dep-unknown']],
  ['unverified blocker', task({ state: 'unknown', dependencies: [dep('BACK-3', 'satisfied'), dep('BACK-5', 'unknown')] }), ['unverified', 'dep-satisfied', 'dep-unknown']],
  ['blockers not read', task({ state: 'unknown', dependenciesKnown: false }), ['not-read']],
  ['stale status', task({ state: 'unknown', lifecycle: 'stale' }), ['lifecycle']],
  ['conflicting status', task({ state: 'unknown', lifecycle: 'conflict' }), ['lifecycle']],
  ['short history', task({ state: 'unknown', lifecycle: 'insufficient-history' }), ['lifecycle']],
  ['no value', task({ state: 'unknown', lifecycle: 'no-value' }), ['lifecycle']],
  ['unread status', task({ state: 'unknown', lifecycle: 'unknown' }), ['lifecycle']],
  ['missing task', task({ state: 'unknown', lifecycle: 'missing' }), ['lifecycle']],
];

describe('explainTask (BACK-165 T1)', () => {
  it.each(PATTERNS)('%s: one headline, then one line per blocker in plan order', (_n, t, want) => {
    expect(codes(t)).toEqual(want);
  });

  it('names each blocker by its own key, in the order the plan lists them', () => {
    const e = explainTask(task({ state: 'blocked', dependencies: [dep('BACK-9', 'unsatisfied'), dep('OPS-2', 'satisfied')] }));
    expect(e.kind === 'ok' && e.lines.slice(1).map((l) => (l as Extract<ExplainLine, { dep: string }>).dep)).toEqual(['BACK-9', 'OPS-2']);
  });

  it('an unexpected lifecycle reads as unread, never as a status', () => {
    const e = explainTask(task({ state: 'unknown', lifecycle: 'healthy' }));
    expect(e).toEqual({ kind: 'ok', lines: [{ code: 'lifecycle', key: 'BACK-12', lifecycle: 'unread' }] });
  });

  // Fail closed: a state that the engine could not have derived from these fields is refused, never explained.
  const REFUSED: ReadonlyArray<readonly [string, LivePlanTask]> = [
    ['ready with a blocker not done', task({ dependencies: [dep('BACK-3', 'unsatisfied')] })],
    ['ready with an unverified blocker', task({ dependencies: [dep('BACK-3', 'unknown')] })],
    ['ready with blockers not read', task({ dependenciesKnown: false })],
    ['ready with a stale status', task({ lifecycle: 'stale' })],
    ['ready with a complete status', task({ lifecycle: 'complete' })],
    ['done with an open status', task({ state: 'done' })],
    ['done with a stale status', task({ state: 'done', lifecycle: 'stale' })],
    ['blocked with every blocker done', task({ state: 'blocked', dependencies: [dep('BACK-3', 'satisfied')] })],
    ['blocked with no blockers', task({ state: 'blocked' })],
    ['blocked with an unverified blocker only', task({ state: 'blocked', dependencies: [dep('BACK-3', 'unknown')] })],
    ['unknown with every blocker done', task({ state: 'unknown', dependencies: [dep('BACK-3', 'satisfied')] })],
    ['unknown with a blocker not done', task({ state: 'unknown', dependencies: [dep('BACK-3', 'unsatisfied')] })],
    ['blockers not read, yet listed', task({ state: 'unknown', dependenciesKnown: false, dependencies: [dep('BACK-3', 'unknown')] })],
    ['blocked with a stale status', task({ state: 'blocked', lifecycle: 'stale', dependencies: [dep('BACK-3', 'unsatisfied')] })],
    ['a key that is not a Jira key', task({ key: 'BACK-12} {evil' })],
    ['a lower-case key', task({ key: 'back-12' })],
    ['a blocker key that is not a Jira key', task({ state: 'blocked', dependencies: [dep('https://x.test/BACK-3', 'unsatisfied')] })],
    ['a blocker listed twice', task({ state: 'blocked', dependencies: [dep('BACK-3', 'unsatisfied'), dep('BACK-3', 'unsatisfied')] })],
  ];
  it.each(REFUSED)('refuses %s', (_n, t) => {
    expect(explainTask(t)).toEqual({ kind: 'unavailable' });
  });

  it('is deterministic: the same task always gives the same lines', () => {
    for (const [, t] of PATTERNS) expect(explainTask(t)).toEqual(explainTask(structuredClone(t)));
  });
});

describe('T1 wording (EN and AR)', () => {
  const POSITIVE_EN = /\b(ready|done|complete|passed|healthy|approved)\b/i;
  const POSITIVE_AR = /(جاهزة|منجزة|مكتملة|سليم|ناجح|معتمد)/;

  it.each(['en', 'ar'] as const)('%s: every pattern gives a sentence per line that names its own task and blockers', (lang) => {
    for (const [, t] of PATTERNS) {
      const lines = texts(t, lang);
      expect(lines[0]).toContain(`{${t.key}}`);
      t.dependencies.forEach((d, i) => expect(lines[i + 1]).toContain(`{${d.key}}`));
      for (const s of lines) {
        expect(s.trim()).not.toBe('');
        expect(s).not.toMatch(/healthy|سليم/i);
        expect(s).not.toMatch(/https?:|@/);
      }
    }
  });

  it('an unknown task is never called ready or done, and an unverified blocker is never called done', () => {
    for (const [, t] of PATTERNS.filter(([, x]) => x.state === 'unknown')) {
      for (const lang of ['en', 'ar'] as const) {
        const head = texts(t, lang)[0]!.replace(/\{[^}]*\}/g, '');
        // "not ready" / "ليست جاهزة" is the one allowed use of the word: negated.
        const neg = head.replace(/not ready|ليست جاهزة/g, '');
        expect(neg, `${lang}: ${head}`).not.toMatch(lang === 'en' ? POSITIVE_EN : POSITIVE_AR);
      }
    }
    const unk = (lang: 'en' | 'ar') => lineText(SHADOW_COPY[lang].explain, { code: 'dep-unknown', key: 'BACK-1', dep: 'BACK-2' }).replace(/\{[^}]*\}/g, '');
    expect(unk('en')).toMatch(/not counted as done/);
    expect(unk('ar')).toMatch(/لا تُحسب منجزة/);
  });

  it('Arabic keeps Latin text inside {isolates} only', () => {
    for (const [, t] of PATTERNS) for (const s of texts(t, 'ar')) expect(s.replace(/\{[^}]*\}/g, '')).not.toMatch(/[A-Za-z]/);
    expect(SHADOW_COPY.ar.explain.source(EXPLAIN_VERSION).replace(/\{[^}]*\}/g, '')).not.toMatch(/[A-Za-z]/);
  });

  it('says where the words come from: fixed wording, its version, no AI model', () => {
    expect(SHADOW_COPY.en.explain.source(EXPLAIN_VERSION)).toBe('Fixed wording ({explain-t1-v1}) built only from the plan answer above. No AI model is used.');
    expect(SHADOW_COPY.ar.explain.source(EXPLAIN_VERSION)).toContain('{explain-t1-v1}');
  });
});

describe('PlanExplanation (rendered)', () => {
  const render = (lang: 'en' | 'ar', t: LivePlanTask) => renderToStaticMarkup(h(PlanExplanation, { c: SHADOW_COPY[lang].explain, task: t }));

  it('renders one list item per line, keys isolated left to right', () => {
    const html = render('ar', task({ state: 'blocked', dependencies: [dep('BACK-3', 'unsatisfied')] }));
    expect(html).toContain('data-explain="ok"');
    expect(html.match(/<li /g)).toHaveLength(2);
    expect(html).toContain('<bdi dir="ltr" class="ltr">BACK-3</bdi>');
    expect(html).toContain(`aria-label="${SHADOW_COPY.ar.explain.heading}"`);
  });

  it('a refused task says so in words, and shows no explanation lines', () => {
    for (const lang of ['en', 'ar'] as const) {
      const html = render(lang, task({ dependencies: [dep('BACK-3', 'unsatisfied')] }));
      expect(html).toContain('data-explain="unavailable"');
      expect(html).toContain(SHADOW_COPY[lang].explain.unavailable);
      expect(html).not.toContain('<li');
    }
  });
});

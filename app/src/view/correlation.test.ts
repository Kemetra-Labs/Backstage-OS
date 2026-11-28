// BACK-182 (DIFF-02): the correlation rule over the deploy -> error -> ticket fixture. Confirmed only when every source agrees,
// hypothesis when a link is inferred, unknown when a source is down. The regression block fails if a down source can still give a
// confirmed link, in both shapes a down source takes (no observation at all, or a stale last read held while unavailable).
import { describe, expect, it } from 'vitest';
import type { EvidenceReference, SourceAuthority } from '../contract/types';
import { CORRELATION_CASES, CORRELATION_SOURCES, type CorrelationCase, type CorrelationLink } from '../fixture/correlation';
import { INVESTIGATION } from '../i18n/screens/investigation';
import { chainState, correlationView, linkState, stepLabel } from './correlation';

const byKey = (k: CorrelationCase['key']): CorrelationCase => {
  const c = CORRELATION_CASES.find((x) => x.key === k);
  if (!c) throw new Error(`no case ${k}`);
  return c;
};
const states = (c: CorrelationCase) => correlationView(c).links.map((l) => l.state);

describe('BACK-182 correlation fixture', () => {
  it('has the three cases, each deploy -> error -> ticket across GitHub, Sentry and Jira, all synthetic', () => {
    expect(CORRELATION_CASES.map((c) => c.key)).toEqual(['confirmed', 'hypothesis', 'down']);
    for (const c of CORRELATION_CASES) {
      expect(c.steps.map((s) => s.key)).toEqual(['deploy', 'error', 'ticket']);
      expect(c.steps.map((s) => s.evidence.observation?.source.provider)).toEqual(['github', 'sentry', 'jira']);
      expect(c.links.map((l) => `${l.from}-${l.to}`)).toEqual(['deploy-error', 'error-ticket']);
      for (const e of [...c.steps, ...c.links].map((x) => x.evidence)) {
        expect(e.observation?.source.synthetic).toBe(true);
        expect(e.observation?.sourceUrl).toMatch(/\.example\.invalid\//);
        expect(e.id).toMatch(/^C-\d-/);
        // The panel applies no persona scoping, so every fixture record must be visible to every persona.
        expect(e.visibility).toBe('all');
      }
    }
  });
});

describe('BACK-182 three cases', () => {
  it('confirmed: every source read and current, every link ruled, so every link and the chain are correlated', () => {
    const v = correlationView(byKey('confirmed'));
    expect(v.links.map((l) => l.state)).toEqual(['correlated', 'correlated']);
    expect(v.chain).toBe('correlated');
    expect(v.steps.map((s) => s.label)).toEqual(['observed', 'observed', 'observed']);
  });

  it('hypothesis: the unruled deploy -> error link is a hypothesis, never correlated, and the chain is no stronger', () => {
    const v = correlationView(byKey('hypothesis'));
    expect(v.links.map((l) => l.state)).toEqual(['hypothesis', 'correlated']);
    expect(v.chain).toBe('hypothesis');
  });

  it('down: Sentry is unavailable, so its step and both links that rest on it are unknown, and the chain is unknown', () => {
    const v = correlationView(byKey('down'));
    expect(v.steps.map((s) => s.label)).toEqual(['observed', 'unknown', 'observed']);
    expect(v.links.map((l) => l.state)).toEqual(['unknown', 'unknown']);
    expect(v.chain).toBe('unknown');
  });
});

// The regression: a source that is down must never stand behind a confirmed link.
describe('BACK-182 regression: a down source never produces a confirmed link', () => {
  const confirmed = byKey('confirmed');
  const withSentry = (e: EvidenceReference, src: SourceAuthority, keepObservation: boolean): EvidenceReference => {
    if (!e.observation || e.observation.source.provider !== 'sentry') return e;
    return keepObservation
      ? { ...e, observation: { ...e.observation, source: src } }
      : { ...e, observation: null, freshness: 'unknown', notReadReason: src.connectivity === 'not_configured' ? 'not_configured' : 'unavailable' };
  };
  const downCase = (src: SourceAuthority, keepObservation: boolean): CorrelationCase => ({
    ...confirmed,
    steps: confirmed.steps.map((s) => ({ ...s, evidence: withSentry(s.evidence, src, keepObservation) })),
    links: confirmed.links.map((l): CorrelationLink => ({ ...l, evidence: withSentry(l.evidence, src, keepObservation) })),
  });
  const notConfigured: SourceAuthority = { ...CORRELATION_SOURCES.sentry, connectivity: 'not_configured', ageMinutes: null, lastSuccessAt: null };

  it.each([
    ['unavailable, last read still held', CORRELATION_SOURCES.sentryDown, true],
    ['unavailable, nothing read', CORRELATION_SOURCES.sentryDown, false],
    ['not configured, nothing read', notConfigured, false],
  ] as const)('Sentry %s: no link is correlated and the chain is unknown', (_name, src, keep) => {
    const c = downCase(src, keep);
    expect(states(c)).not.toContain('correlated');
    expect(states(c)).toEqual(['unknown', 'unknown']);
    expect(chainState(states(c))).toBe('unknown');
    expect(stepLabel(c.steps[1]!.evidence)).toBe('unknown');
  });

  it('the shipped down case keeps a ruled link on a down source, and the connectivity guard makes it unknown, not a hypothesis', () => {
    const down = byKey('down');
    expect(down.links[0]!.evidence.rule).toBeTruthy();
    expect(down.links[0]!.evidence.observation?.source.connectivity).toBe('unavailable');
    expect(linkState(down.steps[0]!.evidence, down.steps[1]!.evidence, down.links[0]!.evidence)).toBe('unknown');
  });
});

describe('BACK-182 edges of the rule', () => {
  const c = byKey('confirmed');
  const [deploy, error] = [c.steps[0]!.evidence, c.steps[1]!.evidence];
  const ruled = c.links[0]!.evidence;

  it('a stale but reachable endpoint downgrades a ruled link to a hypothesis: the sources no longer agree now', () => {
    const stale = { ...error, freshness: 'stale' as const };
    expect(linkState(deploy, stale, ruled)).toBe('hypothesis');
  });

  it('a correlated link with a blank rule is a hypothesis', () => {
    expect(linkState(deploy, error, { ...ruled, rule: '  ' })).toBe('hypothesis');
  });

  it('a reachable source that was never read is unknown, not observed and not a hypothesis', () => {
    const neverRead = { ...error, observation: { ...error.observation!, source: { ...error.observation!.source, lastSuccessAt: null, ageMinutes: null } } };
    expect(stepLabel(neverRead)).toBe('unknown');
    expect(linkState(deploy, neverRead, ruled)).toBe('unknown');
  });

  it('a link whose own read is missing is unknown', () => {
    expect(linkState(deploy, error, { ...ruled, observation: null, notReadReason: 'unavailable' })).toBe('unknown');
  });

  it('the chain is its weakest link: unknown over hypothesis over correlated; no links is unknown', () => {
    expect(chainState(['correlated', 'hypothesis'])).toBe('hypothesis');
    expect(chainState(['correlated', 'unknown', 'hypothesis'])).toBe('unknown');
    expect(chainState([])).toBe('unknown');
  });
});

describe('BACK-182 copy, EN and AR', () => {
  it('every case, step, link state and chain state has words in both languages, and they differ per state', () => {
    for (const lang of ['en', 'ar'] as const) {
      const k = INVESTIGATION[lang].correlation;
      for (const key of ['confirmed', 'hypothesis', 'down'] as const) expect(k.cases[key].trim()).not.toBe('');
      for (const key of ['deploy', 'error', 'ticket'] as const) expect(k.steps[key].trim()).not.toBe('');
      for (const key of ['deploy-error', 'error-ticket'] as const) expect(k.noRule[key].trim()).not.toBe('');
      expect(k.notCurrent.trim()).not.toBe('');
      const linkWords = (['correlated', 'hypothesis', 'unknown'] as const).map((s) => k.linkState[s]);
      expect(new Set(linkWords).size).toBe(3);
      expect(k.title && k.lede && k.fixture).toBeTruthy();
      expect(`${k.title} ${k.lede} ${linkWords.join(' ')}`).not.toMatch(/healthy|سليم/i);
    }
    expect(INVESTIGATION.ar.correlation.linkState.correlated).toMatch(/[؀-ۿ]/);
  });
});

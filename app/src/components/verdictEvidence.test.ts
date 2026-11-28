// BACK-181 (DIFF-01): a health verdict never renders without its evidence (source, freshness, confidence), "unknown"
// has its own visible state, and a stale or down source never renders as Healthy. EN and AR.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AppContext, type AppState } from '../app/AppContext';
import type { DisplayState, EvidenceReference, Lang, Persona, SourceAuthority } from '../contract/types';
import { COPY } from '../i18n/strings';
import { SHELL } from '../i18n/shell';
import { triadOf } from '../view/world';
import { HealthTriad } from './HealthTriad';

const source = (over: Partial<SourceAuthority> = {}): SourceAuthority => ({
  provider: 'sentry', connectivity: 'reachable', lastSuccessAt: '2026-11-16T14:03:00Z',
  ageMinutes: 6, ttlSeconds: 1800, synthetic: true, ...over,
});

const ref = (src: SourceAuthority | null, over: Partial<EvidenceReference> = {}): EvidenceReference => ({
  id: 'E-1',
  observation: src && {
    id: 'O-1', target: { kind: 'component', id: 'c', label: 'c' }, source: src,
    observedAt: '2026-11-16T14:02:00Z', ingestedAt: '2026-11-16T14:03:00Z', environment: 'production',
  },
  classification: 'observed', freshness: 'current', visibility: 'all', ...over,
});

/** Every state claims Healthy: only `ok` may show it. */
const claimHealthy = (connectivity: DisplayState['connectivity'], basis: readonly EvidenceReference[]): DisplayState =>
  ({ connectivity, freshness: 'current', health: 'healthy', basis });

/** The ticket's source states (static prototype `S.src`), as the app's fixture expresses them. */
const STATES = {
  ok: claimHealthy('reachable', [ref(source())]),
  stale: claimHealthy('reachable', [ref(source({ ageMinutes: 600 }))]),
  down: claimHealthy('unavailable', [ref(source({ connectivity: 'unavailable', ageMinutes: 600 }))]),
} as const;

const app = (lang: Lang, persona: Persona = 'technical'): AppState =>
  ({ persona, lang, copy: COPY[lang], shell: SHELL[lang] }) as unknown as AppState;

const render = (lang: Lang, state: DisplayState, variant: 'panel' | 'node', persona: Persona = 'technical') =>
  renderToStaticMarkup(h(AppContext.Provider, { value: app(lang, persona) }, h(HealthTriad, { triad: triadOf(state), variant })));

/** The text inside the first element carrying `data-dim="<dim>"` (tags stripped). */
const dimText = (html: string, dim: string): string | null => {
  const m = new RegExp(`data-dim="${dim}"[^>]*>(.*?)</(?:div|span)>`, 's').exec(html);
  return m ? m[1]!.replace(/<dt>.*?<\/dt>/s, '').replace(/<[^>]+>/g, '').trim() : null;
};

const healthOf = (html: string): string | null => /data-health="([a-z]+)"/.exec(html)?.[1] ?? null;

describe('HealthTriad carries its evidence (BACK-181)', () => {
  for (const lang of ['en', 'ar'] as const) {
    for (const variant of ['panel', 'node'] as const) {
      const copy = COPY[lang];
      const name = copy.provider.sentry;

      it(`ok (${lang}, ${variant}): Healthy, with source, current freshness and Observed confidence`, () => {
        const html = render(lang, STATES.ok, variant);
        expect(html).toContain('data-verdict');
        expect(healthOf(html)).toBe('healthy');
        expect(dimText(html, 'source')).toContain(name);
        expect(dimText(html, 'freshness')).toContain(copy.freshness.current);
        expect(html).toMatch(/data-dim="basis"[^]*data-truth="observed"/);
      });

      it(`stale (${lang}, ${variant}): never Healthy, says stale, confidence unknown`, () => {
        const html = render(lang, STATES.stale, variant);
        expect(html).toContain('data-verdict');
        expect(healthOf(html)).toBe('unknown');
        expect(html).not.toContain('data-health="healthy"');
        expect(dimText(html, 'source')).toContain(name);
        expect(dimText(html, 'freshness')).toContain(copy.freshness.stale);
        expect(html).toMatch(/data-dim="basis"[^]*data-truth="unknown"/);
      });

      it(`down (${lang}, ${variant}): never Healthy, says the source is unavailable`, () => {
        const html = render(lang, STATES.down, variant);
        expect(html).toContain('data-verdict');
        expect(healthOf(html)).toBe('unknown');
        expect(html).not.toContain('data-health="healthy"');
        expect(dimText(html, 'source')).toContain(name);
        expect(html).toContain(copy.connectivity.unavailable);
        expect(html).toMatch(/data-dim="basis"[^]*data-truth="unknown"/);
      });

      it(`not read (${lang}, ${variant}): unknown in words, source says "not read", never empty`, () => {
        const html = render(lang, claimHealthy('not_configured', [ref(null, { notReadReason: 'not_configured' })]), variant);
        expect(healthOf(html)).toBe('unknown');
        expect(dimText(html, 'source')).toBe(SHELL[lang].triad.notRead);
        expect(dimText(html, 'freshness')).toContain(copy.freshness.unknown);
        expect(html).toMatch(/data-dim="basis"[^]*data-truth="unknown"/);
      });
    }
  }

  it('Nontechnical gets plain confidence words', () => {
    const html = render('en', STATES.ok, 'panel', 'nontechnical');
    expect(html).toContain(COPY.en.plainLabel.observed);
  });
});

describe('triadOf evidence fields (BACK-181)', () => {
  it('lists each read source once and keeps confidence in step with the resolved health', () => {
    const t = triadOf(claimHealthy('reachable', [ref(source()), ref(source(), { id: 'E-2' }), ref(source({ provider: 'github' }), { id: 'E-3' })]));
    expect(t.sources).toEqual(['github', 'sentry']);
    expect(t.basis).toBe('observed');
  });

  it('a degraded claim keeps the label of the read evidence behind it', () => {
    const t = triadOf({ connectivity: 'reachable', freshness: 'stale', health: 'degraded', basis: [ref(source({ ageMinutes: 600 }), { classification: 'correlated', rule: 'r' })] });
    expect(t.health).toBe('degraded');
    expect(t.basis).toBe('correlated');
  });

  it('unread evidence contributes no source', () => {
    expect(triadOf(claimHealthy('unavailable', [ref(null)])).sources).toEqual([]);
  });
});

/**
 * Static guard: a health word may only be rendered by HealthTriad, so no screen can show a verdict without its evidence.
 * Lenses (src/lenses) are a separate design system with their own per-source panels and are listed in the BACK-181 PR.
 */
describe('only HealthTriad renders a health word (BACK-181)', () => {
  const root = join(__dirname, '..');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : p.endsWith('.tsx') ? [p] : [];
    });

  it('no host component outside HealthTriad reads copy.health', () => {
    const offenders = files(root)
      .map((p) => relative(root, p).split(sep).join('/'))
      .filter((p) => !p.startsWith('lenses/') && p !== 'components/HealthTriad.tsx')
      .filter((p) => /copy\.health[.[]/.test(readFileSync(join(root, p), 'utf8')));
    expect(offenders).toEqual([]);
  });
});

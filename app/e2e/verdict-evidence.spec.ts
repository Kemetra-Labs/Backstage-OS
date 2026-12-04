// BACK-181 (DIFF-01): on every host screen that shows a health verdict, each verdict sits inside one evidence presentation
// (HealthTriad, [data-verdict]) that names its source, freshness and confidence in words. EN and AR, both map renderers and the
// narrow table view. The ok/stale/down source states are proven in src/components/verdictEvidence.test.ts (the fixture
// cannot be switched from the URL).
import { expect, test, type Page } from '@playwright/test';
import { LANGS, openRoute, type LoadQuery } from './helpers';

interface Screen { readonly name: string; readonly route: string; readonly q?: LoadQuery }

const SCREENS: readonly Screen[] = [
  { name: 'home', route: '/home' },
  { name: 'portfolio', route: '/portfolio' },
  { name: 'project (map)', route: '/project/RT' },
  { name: 'project (flow renderer)', route: '/project/RT', q: { renderer: 'flow' } },
  { name: 'project (table, narrow)', route: '/project/RT', q: { width: 375 } },
  { name: 'project component', route: '/project/RT/stock-sync' },
  { name: 'investigation', route: '/investigation/INV-DEMO-7' },
  // BACK-121: the Code Review Room's review verdict (unknown: no review or check was read) sits in the same evidence block.
  { name: 'review room', route: '/review/00000000-0000-4000-8000-0000000000b1/12' },
  // BACK-231 D1b: the Access page's two read-failure/never-read source verdicts sit in the same evidence block (owner persona).
  { name: 'access', route: '/access' },
];

/** Every [data-health] in main, with what its enclosing [data-verdict] says for each evidence dimension. */
const verdicts = (page: Page) =>
  page.locator('main [data-health]').evaluateAll((els) =>
    els.map((el) => {
      const v = el.closest('[data-verdict]');
      // In the panel form the value is the <dd>; its <dt> label must not count as evidence.
      const dim = (d: string) => {
        const box = v?.querySelector(`[data-dim="${d}"]`);
        return ((box?.querySelector('dd') ?? box)?.textContent ?? '').trim();
      };
      return { health: el.getAttribute('data-health'), inVerdict: !!v, source: dim('source'), freshness: dim('freshness'), basis: dim('basis') };
    }),
  );

for (const lang of LANGS) {
  for (const s of SCREENS) {
    test(`${s.name} ${lang}: every health verdict carries source, freshness and confidence`, async ({ page }) => {
      await openRoute(page, s.route, { lang, ...s.q });
      if (s.q?.renderer === 'flow') await expect(page.locator('.react-flow [data-node]').first()).toBeVisible();
      const list = await verdicts(page);
      expect(list.length, 'screen shows at least one verdict').toBeGreaterThan(0);
      for (const v of list) {
        expect(v.inVerdict, `verdict "${v.health}" without an evidence block`).toBe(true);
        expect(v.source, `verdict "${v.health}" without a source`).not.toBe('');
        expect(v.freshness, `verdict "${v.health}" without freshness`).not.toBe('');
        expect(v.basis, `verdict "${v.health}" without confidence`).not.toBe('');
      }
    });
  }
}

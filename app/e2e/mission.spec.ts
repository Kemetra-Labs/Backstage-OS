// Mission Control, first slice: the front page of the experience that groups cases, decisions, governance and the Flight Deck (default
// build: the committed fixture, no request). It says exactly what missionFacts() holds for the World the reader was sent, links each
// item to the screen that owns it, and claims no live agent execution.
import { expect, test } from '@playwright/test';
import { WORLD } from '../src/fixture/world';
import { authorizedWorld } from '../src/view/authorize';
import { missionFacts, missionViewFor } from '../src/view/missionView';
import { SOURCE_TRUST_STATES } from '../src/view/sourceView';
import { LANGS, PERSONAS, WIDTHS, openRoute } from './helpers';

// The page is cut from the World the reader's persona may see (hidden equals missing), so the expectation is too.
const viewFor = (persona: (typeof PERSONAS)[number]) => missionViewFor(authorizedWorld(WORLD, persona));
const view = viewFor('owner');

for (const lang of LANGS) {
  for (const persona of PERSONAS) {
    test(`mission ${lang}/${persona}: the page says exactly what the data holds, no request`, async ({ page }) => {
      const requests: string[] = [];
      page.on('request', (r) => { if (/\/api\//.test(r.url())) requests.push(r.url()); });
      const errors = await openRoute(page, '/mission', { lang, persona });
      const view = viewFor(persona);
      const facts = missionFacts(view);
      await expect(page.getByTestId('mission')).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      await expect(page.locator('h1')).toHaveText(lang === 'ar' ? 'مركز التحكم بالمهام' : 'Mission Control');
      const shown = await page.locator('[data-fact]').evaluateAll((els) => els.map((e) => e.getAttribute('data-fact')));
      expect(shown).toEqual(facts);
      await expect(page.locator('[data-testid="mission-cases"] li[data-fact]')).toHaveCount(view.cases.length);
      await expect(page.locator('[data-testid="mission-decisions"] li[data-fact]')).toHaveCount(view.decisions.length);
      await expect(page.locator('[data-count="proposed"]')).toHaveText(String(view.governance.proposed));
      for (const t of SOURCE_TRUST_STATES) await expect(page.locator(`[data-trust-count="${t}"]`)).toHaveText(String(view.sources.byTrust[t]));
      await expect(page.locator('[data-health], .triad')).toHaveCount(0);
      expect(requests).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}

test('every item links to the screen that owns it, and the nav entry is current', async ({ page }) => {
  await openRoute(page, '/mission', { lang: 'en', persona: 'owner' });
  const c = view.cases[0]!;
  const d = view.decisions[0]!;
  await expect(page.locator(`li[data-fact^="case:${c.id}:"] a`)).toHaveAttribute('href', new RegExp(`#/investigation/${c.id}`));
  await expect(page.locator(`li[data-fact^="decision:${d.id}:"] a`)).toHaveAttribute('href', new RegExp(`#/decisions/${d.id}`));
  await expect(page.getByTestId('mission-access')).toHaveAttribute('href', /#\/access/);
  await expect(page.getByTestId('mission-sources-table')).toHaveAttribute('href', /#\/sources$/);
  await expect(page.getByTestId('mission-sources-observatory')).toHaveAttribute('href', /#\/sources\/observatory$/);
  await expect(page.getByTestId('mission-roster')).toHaveAttribute('href', /#\/agents(\?|$)/);
  await expect(page.getByTestId('mission-flightdeck')).toHaveAttribute('href', /#\/agents\/deck/);
  await expect(page.locator('[data-nav-group="mission"] a[data-nav="mission"]')).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveTitle('Kawalys · Mission Control');
});

test('the Flight Deck section says there is no live agent execution, in both languages', async ({ page }) => {
  for (const lang of LANGS) {
    await openRoute(page, '/mission', { lang, persona: 'owner' });
    await expect(page.getByTestId('mission-deck')).toContainText(lang === 'ar' ? 'لا يوجد تنفيذ حي للوكلاء' : 'No live agent execution');
  }
});

test('a case link opens its room and the way back returns to Mission Control', async ({ page }) => {
  await openRoute(page, '/mission', { lang: 'en', persona: 'owner' });
  await page.locator(`li[data-fact^="case:${view.cases[0]!.id}:"] a`).click();
  await expect(page.locator('h1').first()).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('mission')).toBeVisible();
});

for (const width of WIDTHS) {
  test(`mission at ${width}px: nothing overflows sideways, EN and AR`, async ({ page }) => {
    for (const lang of LANGS) {
      await openRoute(page, '/mission', { lang, width });
      await expect(page.getByTestId('mission')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    }
  });
}

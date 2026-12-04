// BACK-230 item 2a: the Living City, list first (default build: the committed fixture, no request). The live path (server answer,
// capped, unavailable, unreadable) is covered by src/view/cityView.test.ts, the server route specs and the screen's unit test.
import { expect, test } from '@playwright/test';
import { WORLD } from '../src/fixture/world';
import { cityFacts, cityViewFromWorld } from '../src/view/cityView';
import { LANGS, PERSONAS, WIDTHS, openRoute } from './helpers';

const facts = cityFacts(cityViewFromWorld(WORLD));

for (const lang of LANGS) {
  for (const persona of PERSONAS) {
    test(`city ${lang}/${persona}: every product a building with Unknown district, every component a floor, marked demo, no request`, async ({ page }) => {
      const requests: string[] = [];
      page.on('request', (r) => { if (/\/api\//.test(r.url())) requests.push(r.url()); });
      const errors = await openRoute(page, '/city', { lang, persona });
      await expect(page.getByTestId('city-list')).toBeVisible();
      await expect(page.getByTestId('city-demo')).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      await expect(page.locator('h1')).toHaveText(lang === 'ar' ? 'المدينة الحية' : 'Living City');
      // Parity (AJ-02): the list says exactly what the data holds, in the same order, and nothing else.
      expect(await page.locator('[data-fact]').evaluateAll((els) => els.map((e) => e.getAttribute('data-fact')))).toEqual(facts);
      // Counts come from what is listed.
      const buildings = WORLD.projects.length;
      const floors = WORLD.projects.reduce((n, p) => n + p.components.length, 0);
      await expect(page.locator('[data-count="buildings"]')).toHaveText(String(buildings));
      await expect(page.locator('[data-count="floors"]')).toHaveText(String(floors));
      await expect(page.locator('[data-count="bridges"]')).toHaveText('0');
      await expect(page.locator('[data-count="unknown"]')).toHaveText('0');
      // Every district is Unknown, said in words, and no health or status is drawn.
      await expect(page.getByTestId('city-district')).toHaveCount(buildings);
      for (const d of await page.getByTestId('city-district').all()) await expect(d.locator('[data-unknown]')).toHaveText(lang === 'ar' ? 'غير معروف' : 'Unknown');
      await expect(page.locator('[data-health], [data-state="ok"], .triad')).toHaveCount(0);
      expect(requests).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}

test('the navigation has the Living City in the Overview group and marks it current', async ({ page }) => {
  await openRoute(page, '/city', { lang: 'en', persona: 'owner' });
  const link = page.locator('a[data-nav="city"]');
  await expect(link).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('[data-nav-group="overview"] a[data-nav="city"]')).toHaveCount(1);
  await page.locator('a[data-nav="portfolio"]').click();
  await expect(page.locator('a[data-nav="city"]')).not.toHaveAttribute('aria-current', 'page');
  await page.locator('a[data-nav="city"]').click();
  await expect(page.getByTestId('city-list')).toBeVisible();
});

test('a floor links to its component page, keeping the view context, and the keyboard reaches it', async ({ page }) => {
  await openRoute(page, '/city?product=RT', { lang: 'en', persona: 'owner' });
  const floor = page.getByTestId('city-floor-RT/stock-sync').locator('a');
  await expect(floor).toHaveAttribute('href', '#/project/RT/stock-sync');
  await floor.focus();
  await expect(floor).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#/project/RT/stock-sync');
});

for (const width of WIDTHS) {
  test(`list-first at ${width}px: nothing overflows sideways, EN and AR`, async ({ page }) => {
    for (const lang of LANGS) {
      await openRoute(page, '/city', { lang, width });
      await expect(page.getByTestId('city-list')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    }
  });
}

test('a floor list is named without the isolate braces', async ({ page }) => {
  await openRoute(page, '/city', { lang: 'en', persona: 'owner' });
  await expect(page.getByRole('list', { name: 'Floors of Retail Tower OS' })).toBeVisible();
});

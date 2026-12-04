// Workspace Anatomy, first slice: one building of the Living City as a page of its own (default build: the committed fixture, no
// request). It says exactly the facts the city says for that product (AJ-02), and nothing for a product that is not in the view.
import { expect, test } from '@playwright/test';
import { WORLD } from '../src/fixture/world';
import { anatomyFacts, anatomyFor } from '../src/view/anatomyView';
import { cityFacts, cityViewFromWorld } from '../src/view/cityView';
import { LANGS, PERSONAS, WIDTHS, openRoute } from './helpers';

const city = cityViewFromWorld(WORLD);
const all = cityFacts(city);
const product = city.buildings.find((b) => b.id === 'RT') ?? city.buildings[0]!;
const anatomy = anatomyFor(city, product.id)!;
const facts = anatomyFacts(anatomy);

for (const lang of LANGS) {
  for (const persona of PERSONAS) {
    test(`anatomy ${lang}/${persona}: this building's facts only, a subset of the city's, marked demo, no request`, async ({ page }) => {
      const requests: string[] = [];
      page.on('request', (r) => { if (/\/api\//.test(r.url())) requests.push(r.url()); });
      const errors = await openRoute(page, `/city/${product.id}`, { lang, persona });
      await expect(page.getByTestId('anatomy-body')).toBeVisible();
      await expect(page.getByTestId('anatomy-demo')).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      await expect(page.locator('h1')).toContainText(product.name);
      const shown = await page.locator('[data-fact]').evaluateAll((els) => els.map((e) => e.getAttribute('data-fact')));
      expect(shown).toEqual(facts);
      expect(shown.every((f) => all.includes(f!))).toBe(true);
      await expect(page.locator('[data-count="floors"]')).toHaveText(String(product.floors.length));
      await expect(page.locator('[data-count="bridges"]')).toHaveText('0');
      await expect(page.getByTestId('anatomy-no-bridges')).toBeVisible();
      await expect(page.getByTestId('city-district').locator('[data-unknown]')).toHaveText(lang === 'ar' ? 'غير معروف' : 'Unknown');
      await expect(page.locator('[data-health], [data-state="ok"], .triad')).toHaveCount(0);
      expect(requests).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}

test('a product that is not in the view is said in words, with no building drawn', async ({ page }) => {
  for (const lang of LANGS) {
    await openRoute(page, '/city/NOPE', { lang, persona: 'owner' });
    await expect(page.getByTestId('anatomy-not-found')).toBeVisible();
    await expect(page.getByTestId('anatomy-body')).toHaveCount(0);
    await expect(page.locator('[data-fact]')).toHaveCount(0);
  }
});

test('the city opens a building, the page marks the Living City current, and the way back returns to the list', async ({ page }) => {
  await openRoute(page, '/city', { lang: 'en', persona: 'owner' });
  const open = page.getByTestId(`city-open-${product.id}`);
  await expect(open).toHaveAttribute('href', new RegExp(`#/city/${product.id}$`));
  await expect(open).toHaveAttribute('aria-label', `Open anatomy: ${product.name}`);
  await open.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('anatomy-body')).toBeVisible();
  await expect(page.locator('a[data-nav="city"]')).toHaveAttribute('aria-current', 'page');
  await page.getByTestId('anatomy-back').click();
  await expect(page.getByTestId('city-list')).toBeVisible();
});

test('the tab title names the building and follows the way back, and the headings nest (h1, panel h2, sections h3)', async ({ page }) => {
  await openRoute(page, `/city/${product.id}`, { lang: 'en', persona: 'owner' });
  await expect(page).toHaveTitle(`Kawalys · Anatomy of ${product.name}`);
  expect(await page.locator('h1').count()).toBe(1);
  await expect(page.locator('[data-testid="anatomy"] h2')).toHaveCount(1);
  await expect(page.locator('[data-testid="anatomy-body"] h2')).toHaveCount(0);
  await expect(page.locator('[data-testid="anatomy-body"] h3')).toHaveCount(2);
  await openRoute(page, `/city/${product.id}`, { lang: 'ar', persona: 'owner' });
  await expect(page).toHaveTitle(`Kawalys · تشريح ${product.name}`);
  await page.getByTestId('anatomy-back').click();
  await expect(page.getByTestId('city-list')).toBeVisible();
  await expect.poll(() => page.title()).not.toContain(product.name);
});

test('a floor on the anatomy page links to its component page', async ({ page }) => {
  await openRoute(page, `/city/${product.id}`, { lang: 'en', persona: 'owner' });
  const floor = product.floors[0]!;
  await expect(page.getByTestId(`city-floor-${floor.id}`).locator('a')).toHaveAttribute('href', new RegExp(`#/project/${product.id}/${floor.key}$`));
});

test('the elevation draws one band per floor, and picking a band marks its floor in the list (pointer only, EN and AR, no request)', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => { if (/\/api\//.test(r.url())) requests.push(r.url()); });
  for (const lang of LANGS) {
    await openRoute(page, `/city/${product.id}`, { lang, persona: 'owner' });
    const elev = page.getByTestId('city-elevation');
    await expect(elev).toHaveAttribute('data-floors', String(product.floors.length));
    await expect(elev).toHaveAttribute('role', 'img');
    await expect(page.locator('[data-testid^="city-elev-band-"]')).toHaveCount(product.floors.length);
    // Same building, same order as the city scene: floor k stands above floor k-1, so the first floor's band is the lowest on screen.
    const ys = await Promise.all(product.floors.map(async (f) => Number(await page.getByTestId(`city-elev-band-${f.id}`).locator('rect').first().getAttribute('y'))));
    expect(ys.length).toBeGreaterThan(1);
    for (let k = 1; k < ys.length; k++) expect(ys[k]!).toBeLessThan(ys[k - 1]!);
    const before = await page.locator('[data-fact]').evaluateAll((els) => els.map((e) => e.getAttribute('data-fact')));
    expect(before).toEqual(facts);
    for (const f of product.floors) {
      await page.getByTestId(`city-elev-band-${f.id}`).click();
      await expect(page.locator('li.city-floor[data-selected="true"]')).toHaveCount(1);
      await expect(page.getByTestId(`city-floor-${f.id}`)).toHaveAttribute('data-selected', 'true');
      await expect(page.getByTestId(`city-floor-${f.id}`)).toHaveAttribute('aria-current', 'true');
      await expect(page.getByTestId(`city-elev-band-${f.id}`)).toHaveAttribute('data-selected', 'true');
    }
    // A second pick of the selected band clears it; the facts the page tells never change.
    await page.getByTestId(`city-elev-band-${product.floors[product.floors.length - 1]!.id}`).click();
    await expect(page.locator('[data-selected="true"]')).toHaveCount(0);
    const after = await page.locator('[data-fact]').evaluateAll((els) => els.map((e) => e.getAttribute('data-fact')));
    expect(after).toEqual(facts);
  }
  expect(requests).toEqual([]);
});

test('the Inspector of the opt-in scene opens the selected building', async ({ page }) => {
  await openRoute(page, '/city', { lang: 'en', persona: 'owner' });
  await page.getByRole('button', { name: 'City' }).click();
  const inspector = page.getByTestId('city-inspector');
  await expect(inspector).toBeVisible();
  // Select by the scene's own label button: the scene and the Inspector share the selection.
  await page.getByRole('button', { name: new RegExp(product.name) }).first().click();
  await expect(inspector).toHaveAttribute('data-selected', product.id);
  await expect(page.getByTestId('city-inspector-open')).toHaveAttribute('href', new RegExp(`#/city/${product.id}$`));
});

for (const width of WIDTHS) {
  test(`anatomy at ${width}px: nothing overflows sideways, EN and AR`, async ({ page }) => {
    for (const lang of LANGS) {
      await openRoute(page, `/city/${product.id}`, { lang, width });
      await expect(page.getByTestId('anatomy-body')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    }
  });
}

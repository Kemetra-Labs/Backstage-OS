// BACK-124 (LI-B01): the view context in the hash's search part (app/src/nav/context.ts) survives what the host already
// does today: loading a deep link, Back and Forward, a reload and the language and persona switches. No screen reads the
// context yet; these tests pin that the host never strips it and never lets it change which screen shows.
// BACK-124 (LI-B05), at the end: every screen link carries the context, and the host says so when part of it is not shown.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { LANGS, openRoute } from './helpers';

const CTX = 'product=RT&component=stock-sync&case=INV-DEMO-7&at=2026-12-01T09:00:00Z';
const PORTFOLIO = '#/portfolio?filter=failing';
const PROJECT = `#/project/RT?${CTX}`;
const CASE = '#/investigation/INV-DEMO-7?case=INV-DEMO-7&rev=dd2c3763';
const hashOf = (page: Page) => page.evaluate(() => window.location.hash);
/** A hash change through the address bar: a new history entry, as a link click makes. */
const go = (page: Page, hash: string) => page.evaluate((h) => { window.location.hash = h; }, hash);
const h1 = (page: Page) => page.locator('h1');

test('a deep link with a context opens its screen and keeps the context', async ({ page }) => {
  const errors = await openRoute(page, `/project/RT/stock-sync?${CTX}`, { lang: 'en', persona: 'owner' });
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(/not found/i);
  expect(await hashOf(page)).toBe(`#/project/RT/stock-sync?${CTX}`);
  expect(errors).toEqual([]);
});

test('the evidence route keeps its from parameter next to the context', async ({ page }) => {
  await openRoute(page, `/evidence/E-1?from=INV-DEMO-7&${CTX}`, { lang: 'en', persona: 'technical' });
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(/not found/i);
  expect(await hashOf(page)).toBe(`#/evidence/E-1?from=INV-DEMO-7&${CTX}`);
});

test('Back and Forward restore each screen with its own context', async ({ page }) => {
  await openRoute(page, PORTFOLIO.slice(1), { lang: 'en', persona: 'owner' });
  const portfolio = await h1(page).textContent();
  await go(page, PROJECT);
  await expect(h1(page)).not.toHaveText(portfolio ?? '');
  const project = await h1(page).textContent();
  await go(page, CASE);
  await expect(h1(page)).not.toHaveText(project ?? '');

  await page.goBack();
  await expect.poll(() => hashOf(page)).toBe(PROJECT);
  await expect(h1(page)).toHaveText(project ?? '');
  await page.goBack();
  await expect.poll(() => hashOf(page)).toBe(PORTFOLIO);
  await expect(h1(page)).toHaveText(portfolio ?? '');
  await page.goForward();
  await expect.poll(() => hashOf(page)).toBe(PROJECT);
  await expect(h1(page)).toHaveText(project ?? '');
  await page.goForward();
  await expect.poll(() => hashOf(page)).toBe(CASE);
});

test('a reload and the persona and language switches keep the context', async ({ page }) => {
  await openRoute(page, `/project/RT?${CTX}`, { lang: 'en', persona: 'owner' });
  await page.getByRole('group', { name: 'View as (demo)' }).locator('button[aria-pressed="false"]').first().click();
  await expect(page).toHaveURL(/persona=(technical|nontechnical)/);
  expect(await hashOf(page)).toBe(`#/project/RT?${CTX}`);
  await page.getByRole('group', { name: /language/i }).getByRole('button', { name: 'عربي' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  expect(await hashOf(page)).toBe(`#/project/RT?${CTX}`);
  await page.reload();
  await expect(h1(page)).toBeVisible();
  expect(await hashOf(page)).toBe(`#/project/RT?${CTX}`);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
});

test('a malformed context never turns a screen into not found', async ({ page }) => {
  await openRoute(page, '/project/RT?product=%3Cscript%3E&at=yesterday&rev=a&component=x', { lang: 'en', persona: 'owner' });
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(/not found/i);
});

// ---- LI-B05: screen links carry the context; the host says what it did not show ----

const LINK_CTX = 'product=RT&case=INV-DEMO-7';
const notice = (page: Page) => page.getByTestId('context-notice');
const lines = (page: Page) => notice(page).locator('li');

test('screen links carry the context, and the next path wins where it names the same field', async ({ page }) => {
  await openRoute(page, `/portfolio?${LINK_CTX}`, { lang: 'en', persona: 'owner' });
  await expect(notice(page)).toHaveCount(0);
  await expect(page.locator('a[data-nav="decisions"]')).toHaveAttribute('href', `#/decisions?${LINK_CTX}`);
  await expect(page.locator('a[data-nav="map"]')).toHaveAttribute('href', `#/map?${LINK_CTX}`);
  await expect(page.locator('a.brand')).toHaveAttribute('href', `#/?${LINK_CTX}`);
  // A project path names the product, so only the case goes on to it.
  await expect(page.locator('a[data-nav-project="KH"]')).toHaveAttribute('href', '#/project/KH?case=INV-DEMO-7');
});

test('a link without a context is the plain route, as before', async ({ page }) => {
  await openRoute(page, '/portfolio', { lang: 'en', persona: 'owner' });
  await expect(page.locator('a[data-nav="decisions"]')).toHaveAttribute('href', '#/decisions');
  await expect(page.locator('a[data-nav-project="KH"]')).toHaveAttribute('href', '#/project/KH');
  await expect(page.locator('a.brand')).toHaveAttribute('href', '#/');
});

test('a link inside a screen keeps the context on the next screen and on the way back', async ({ page }) => {
  await openRoute(page, `/portfolio?${LINK_CTX}`, { lang: 'en', persona: 'owner' });
  await page.locator('main a[href^="#/project/"]').first().click();
  await expect.poll(() => hashOf(page)).toMatch(/^#\/project\/[A-Za-z0-9._-]+\?case=INV-DEMO-7$/);
  await page.locator('main a[href^="#/portfolio"]').first().click();
  await expect.poll(() => hashOf(page)).toBe('#/portfolio?case=INV-DEMO-7');
  await expect(notice(page)).toHaveCount(0);
});

test('part of the requested view that cannot be shown is said in both languages and travels on with the links', async ({ page }) => {
  await openRoute(page, '/portfolio?product=ZZ&at=2026-12-01T09:00:00Z&filter=failing', { lang: 'en', persona: 'owner' });
  await expect(notice(page)).toBeVisible();
  await expect(page.getByTestId('context-notice-region')).toHaveAttribute('role', 'status');
  await expect(notice(page)).toContainText('Part of the requested view is not shown');
  await expect(lines(page)).toHaveText([
    'The requested product is not available here.',
    'The requested point in history cannot be shown here. This screen shows the present.',
    'The requested filter is not applied on this screen.',
  ]);
  await page.getByRole('group', { name: /language/i }).getByRole('button', { name: 'عربي' }).click();
  await expect(notice(page)).toContainText('جزء من العرض المطلوب غير معروض');
  await expect(lines(page)).toHaveCount(3);
  // The filter belongs to the screen that owns it, so the link does not carry it; the rest goes on, and is said again.
  await page.locator('a[data-nav="decisions"]').click();
  await expect.poll(() => hashOf(page)).toBe('#/decisions?product=ZZ&at=2026-12-01T09:00:00Z');
  await expect(lines(page)).toHaveCount(2);
});

test('a malformed or repeated part is said as unusable, and the screen still opens', async ({ page }) => {
  await openRoute(page, '/portfolio?product=%3Cscript%3E&case=a&case=b', { lang: 'en', persona: 'owner' });
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(/not found/i);
  await expect(lines(page)).toHaveText([
    'The product in the link could not be used, so it was ignored.',
    'The investigation in the link could not be used, so it was ignored.',
  ]);
  await expect(page.locator('a[data-nav="decisions"]')).toHaveAttribute('href', '#/decisions');
});

test('a record this persona may not see reads exactly like one that does not exist', async ({ page }) => {
  const textFor = async (route: string, persona: string) => {
    await openRoute(page, route, { lang: 'en', persona });
    return notice(page).innerText();
  };
  const hidden = await textFor('/portfolio?evidence=E-5', 'nontechnical');
  expect(hidden).toBe(await textFor('/portfolio?evidence=E-NOPE', 'nontechnical'));
  expect(hidden).toContain('The requested evidence is not available here.');
  await openRoute(page, '/portfolio?evidence=E-5', { lang: 'en', persona: 'technical' });
  await expect(notice(page)).toHaveCount(0);
});

test('the path wins: a product in the search part that contradicts it is said as unusable', async ({ page }) => {
  await openRoute(page, '/project/RT?product=KH', { lang: 'en', persona: 'owner' });
  await expect(lines(page)).toHaveText(['The product in the link could not be used, so it was ignored.']);
  await expect(page.locator('a[data-nav-project="RT"]')).toHaveAttribute('aria-current', 'page');
  expect(await hashOf(page)).toBe('#/project/RT?product=KH');
});

for (const lang of LANGS) {
  test(`axe finds nothing on a screen that shows the notice (${lang})`, async ({ page }) => {
    await openRoute(page, '/portfolio?product=ZZ&at=2026-12-01T09:00:00Z', { lang, persona: 'owner' });
    await expect(notice(page)).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
  });
}

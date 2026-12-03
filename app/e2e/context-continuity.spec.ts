// BACK-124 (LI-B01): the view context in the hash's search part (app/src/nav/context.ts) survives what the host already
// does today: loading a deep link, Back and Forward, a reload and the language and persona switches. No screen reads the
// context yet; these tests pin that the host never strips it and never lets it change which screen shows.
import { expect, test, type Page } from '@playwright/test';
import { openRoute } from './helpers';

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

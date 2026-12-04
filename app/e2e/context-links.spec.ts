// BACK-124 (LI-B05 corrective): the two review findings on the merged slice, and the status-region nit.
//  1. The Home activity "Open case" link and the Explorer's Supporting and Siblings links used to be built without the view context,
//     so following one dropped it silently.
//  2. A part the notice says was ignored (the path contradicts it) used to travel on to the next screen and be applied there.
//  3. The notice's status region is mounted before it has anything to say, so a screen reader announces the lines when they arrive.
import { expect, test, type Page } from '@playwright/test';
import { openRoute } from './helpers';

const AT = 'at=2026-12-01T09:00:00Z';
const hashOf = (page: Page) => page.evaluate(() => window.location.hash);
const lines = (page: Page) => page.getByTestId('context-notice').locator('li');

test('the Explorer links (Supporting and Siblings) carry the view context', async ({ page }) => {
  await openRoute(page, `/evidence/E-1?from=INV-DEMO-7&product=RT&${AT}`, { lang: 'en', persona: 'technical' });
  const supporting = page.getByTestId('supporting-entities').locator('a');
  const siblings = page.getByTestId('sibling-evidence').locator('a');
  await expect(supporting.first()).toBeVisible();
  await expect(siblings.first()).toBeVisible();
  for (const links of [supporting, siblings]) {
    for (const href of await links.evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''))) {
      expect(href, href).toContain(AT);
    }
  }
  // The path names the product on a project link, so only the point in history goes on to it; a case link keeps both.
  await expect(supporting.filter({ hasText: /case/i }).first()).toHaveAttribute('href', `#/investigation/INV-DEMO-7?product=RT&${AT}`);
  await expect(page.getByTestId('supporting-entities').locator('a[href^="#/project/RT?"]:not([href*="component"])').first()).toHaveAttribute('href', `#/project/RT?${AT}`);
  await supporting.filter({ hasText: /case/i }).first().click();
  await expect.poll(() => hashOf(page)).toBe(`#/investigation/INV-DEMO-7?product=RT&${AT}`);
});

test('a sibling evidence link keeps its case and the context', async ({ page }) => {
  await openRoute(page, `/evidence/E-1?from=INV-DEMO-7&product=RT&${AT}`, { lang: 'en', persona: 'technical' });
  const first = page.getByTestId('sibling-evidence').locator('a').first();
  await expect(first).toHaveAttribute('href', new RegExp(`^#/evidence/[A-Za-z0-9._-]+\\?from=INV-DEMO-7&product=RT&${AT}$`));
  await first.click();
  await expect.poll(() => hashOf(page)).toMatch(new RegExp(`^#/evidence/[A-Za-z0-9._-]+\\?from=INV-DEMO-7&product=RT&${AT}$`));
});

test('the Home activity "Open case" link carries the view context', async ({ page }) => {
  await openRoute(page, `/?product=RT&${AT}`, { lang: 'en', persona: 'owner' });
  const links = page.getByRole('list', { name: 'Recent activity' }).locator('a[href^="#/investigation/"]');
  await expect(links.first()).toBeVisible();
  for (const href of await links.evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''))) {
    expect(href, href).toMatch(new RegExp(`^#/investigation/[A-Za-z0-9._-]+\\?product=RT&${AT}$`));
  }
});

test('a part the notice reports as ignored is not carried to the next screen', async ({ page }) => {
  // The path names project RT, so the product in the search part is ignored and said so; the Decisions link must not bring it along.
  await openRoute(page, '/project/RT?product=KH', { lang: 'en', persona: 'owner' });
  await expect(lines(page)).toHaveText(['The product in the link could not be used, so it was ignored.']);
  await expect(page.locator('a[data-nav="decisions"]')).toHaveAttribute('href', '#/decisions');
  await page.locator('a[data-nav="decisions"]').click();
  await expect.poll(() => hashOf(page)).toBe('#/decisions');
  await expect(page.getByTestId('context-notice')).toHaveCount(0);
});

test('a case or an evidence id the path contradicts is not carried either, while an unavailable id still is', async ({ page }) => {
  await openRoute(page, '/investigation/INV-DEMO-7?case=INV-OTHER&product=RT', { lang: 'en', persona: 'owner' });
  await expect(lines(page)).toHaveText(['The investigation in the link could not be used, so it was ignored.']);
  await expect(page.locator('a[data-nav="decisions"]')).toHaveAttribute('href', '#/decisions?product=RT');

  await openRoute(page, '/evidence/E-1?from=INV-DEMO-7&evidence=E-2', { lang: 'en', persona: 'technical' });
  await expect(lines(page)).toHaveText(['The evidence in the link could not be used, so it was ignored.']);
  await expect(page.locator('a[data-nav="decisions"]')).toHaveAttribute('href', '#/decisions');

  // An id the viewer's world does not hold is "not available here", not "ignored": the next screen judges it again, so it travels on.
  await openRoute(page, '/portfolio?product=ZZ', { lang: 'en', persona: 'owner' });
  await expect(lines(page)).toHaveText(['The requested product is not available here.']);
  await expect(page.locator('a[data-nav="decisions"]')).toHaveAttribute('href', '#/decisions?product=ZZ');
});

test('the notice region is mounted before it has anything to say, and the same element then carries the lines', async ({ page }) => {
  await openRoute(page, '/portfolio', { lang: 'en', persona: 'owner' });
  const region = page.getByTestId('context-notice-region');
  await expect(region).toHaveAttribute('role', 'status');
  await expect(region).toBeEmpty();
  // `main` is a grid with a gap: an empty region must not add a blank row above the screen's own content.
  const lead = await page.locator('main#main').evaluate((m) => {
    const first = [...m.children].find((c) => c.getAttribute('data-testid') !== 'context-notice-region')!;
    return first.getBoundingClientRect().top - m.getBoundingClientRect().top - parseFloat(getComputedStyle(m).paddingTop);
  });
  expect(lead).toBeLessThan(1);
  await region.evaluate((el) => { el.setAttribute('data-same-node', 'yes'); });
  await page.evaluate(() => { window.location.hash = '#/portfolio?product=ZZ'; });
  await expect(lines(page)).toHaveCount(1);
  // Not replaced: a live region inserted already filled is often not announced; one that was there and then filled is.
  await expect(region).toHaveAttribute('data-same-node', 'yes');
  await expect(region.getByTestId('context-notice')).toBeVisible();
  await page.evaluate(() => { window.location.hash = '#/portfolio'; });
  await expect(region).toBeEmpty();
  await expect(region).toHaveAttribute('data-same-node', 'yes');
});

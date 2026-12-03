// BACK-225 shell slice: one-row top bar, the sources button and the grouped navigation.
import { expect, test } from '@playwright/test';
import { LANGS, expectSoundLayout, openRoute } from './helpers';

const SUMMARY = { en: '2 of 5 current', ar: '2 من 5 حديثة' } as const;
const GAPS = { en: ['1 stale', '1 unavailable', '1 not set up'], ar: ['1 قديم', '1 غير متاح', '1 غير مُعد'] } as const;
const GROUPS = { en: ['Overview', 'Engineering', 'Decide and act', 'Sources'], ar: ['نظرة عامة', 'الهندسة', 'القرار والتنفيذ', 'المصادر'] } as const;

for (const lang of LANGS) {
  test(`top bar ${lang}: one row on a wide screen, with the sources count always visible`, async ({ page }) => {
    await openRoute(page, '/', { lang, persona: 'owner', width: 1440 });
    const bar = page.locator('.topbar');
    // The old bar stacked three rows (about 200 px); one row of 44 px controls plus padding stays under 70 px.
    expect((await bar.boundingBox())!.height).toBeLessThan(70);
    const menu = page.getByTestId('sources-menu');
    const summary = menu.locator('summary');
    await expect(summary).toBeVisible();
    // Unknown is never healthy: only reachable, current sources count, and the gap is marked.
    await expect(summary).toContainText(SUMMARY[lang]);
    await expect(menu).toHaveClass(/has-gaps/);
    // Every not-current state is named in words on every screen, without opening anything.
    await expect(summary.locator('.sources-menu-gap')).toHaveText([...GAPS[lang]]);
    await expect(page.locator('.topbar .source').first()).toBeHidden();
    await expectSoundLayout(page, lang);
  });

  test(`sources button ${lang}: opens the full readings, Escape closes it and returns focus`, async ({ page }) => {
    await openRoute(page, '/portfolio', { lang, persona: 'technical', width: 1440 });
    const summary = page.getByTestId('sources-menu').locator('summary');
    await summary.click();
    const chips = page.locator('.topbar .sources li');
    await expect(chips).toHaveCount(5);
    for (const c of await chips.all()) await expect(c).toBeVisible();
    await expect(page.locator('.topbar .source.conn-not_configured')).toHaveCount(1);
    await expect(page.locator('.topbar .source.conn-unavailable')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(chips.first()).toBeHidden();
    await expect(summary).toBeFocused();
    // A click outside closes it too.
    await summary.click();
    await expect(chips.first()).toBeVisible();
    await page.locator('#sidenav .side-group').first().click();
    await expect(chips.first()).toBeHidden();
  });

  test(`navigation ${lang}: headed groups, and the Code Review Room has its own entry`, async ({ page }) => {
    await openRoute(page, '/review', { lang, persona: 'technical', width: 1440 });
    const nav = page.locator('#sidenav');
    await expect(nav.locator('.side-section .side-group:not([aria-hidden])')).toHaveText([...GROUPS[lang]]);
    for (const g of GROUPS[lang]) await expect(nav.getByRole('list', { name: g, exact: true })).toBeVisible();
    await expect(nav.locator('a[data-nav="review"]')).toHaveAttribute('aria-current', 'page');
    await expect(nav.locator('a[data-nav="portfolio"]')).not.toHaveAttribute('aria-current', 'page');
  });
}

test('top bar on a phone: wraps without horizontal scroll and the sources panel fits the screen', async ({ page }) => {
  await openRoute(page, '/', { lang: 'en', persona: 'owner', width: 375 });
  await page.getByTestId('sources-menu').locator('summary').click();
  const panel = page.locator('.sources-menu-panel');
  await expect(panel).toBeVisible();
  const box = (await panel.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  await expectSoundLayout(page, 'en');
});

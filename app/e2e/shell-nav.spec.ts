// LI-B04 (BACK-225/86): the navigation in headed groups (the accessibility and navigation part of GitHub #284, ported without its
// restyle), the Code Review Room's own entry, and the shell as the first reader of the W03-D03 candidate roles. Synthetic demo UI.
import { expect, test } from '@playwright/test';
import { LANGS, expectSoundLayout, openRoute } from './helpers';

const GROUPS = {
  en: ['Overview', 'Product Workspace', 'Mission Control', 'Observatory'],
  ar: ['نظرة عامة', 'مساحة عمل المنتج', 'مركز التحكم بالمهام', 'المرصد'],
} as const;
const ENTRIES = ['home', 'portfolio', 'city', 'project', 'map', 'review', 'mission', 'investigation', 'decisions', 'agents', 'sources', 'deployments', 'access'];

for (const lang of LANGS) {
  test(`navigation ${lang}: four headed groups, each heading names its list, and every entry is still there`, async ({ page }) => {
    await openRoute(page, '/', { lang, persona: 'owner', width: 1440 });
    const nav = page.locator('#sidenav');
    for (const name of GROUPS[lang]) await expect(nav.getByRole('list', { name, exact: true })).toBeVisible();
    await expect(nav.locator('[data-nav-group] a[data-nav]')).toHaveCount(ENTRIES.length);
    await expect(nav.locator('a[data-nav]').evaluateAll((as) => as.map((a) => a.getAttribute('data-nav')))).resolves.toEqual(ENTRIES);
    await expectSoundLayout(page, lang);
  });

  test(`Code Review Room ${lang}: its own entry is the current page, and Portfolio no longer is`, async ({ page }) => {
    await openRoute(page, '/review', { lang, persona: 'owner', width: 1440 });
    await expect(page.locator('#sidenav a[data-nav="review"]')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#sidenav a[data-nav="portfolio"]')).not.toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#sidenav a[aria-current="page"]')).toHaveCount(1);
    await page.locator('#sidenav a[data-nav="portfolio"]').click();
    await expect(page.locator('#sidenav a[data-nav="portfolio"]')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('#sidenav a[data-nav="review"]')).not.toHaveAttribute('aria-current', 'page');
  });
}

test('phone: the menu opens the grouped navigation inside the screen, and Escape closes it', async ({ page }) => {
  await openRoute(page, '/portfolio', { lang: 'ar', persona: 'owner', width: 375 });
  const button = page.locator('button[aria-controls="sidenav"]');
  await button.click();
  for (const name of GROUPS.ar) await expect(page.locator('#sidenav').getByRole('list', { name, exact: true })).toBeVisible();
  await expectSoundLayout(page, 'ar');
  await page.keyboard.press('Escape');
  await expect(page.locator('#sidenav')).toBeHidden();
  await expect(button).toBeFocused();
});

/** Computed colours the shell takes from the candidate roles. */
async function shellColours(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const cs = (sel: string) => getComputedStyle(document.querySelector(sel)!);
    return {
      top: cs('.topbar').backgroundColor,
      link: cs('#sidenav a[data-nav="home"]').color,
      current: cs('#sidenav a[aria-current="page"]').color,
      currentEdge: cs('#sidenav a[aria-current="page"]').borderInlineStartColor,
    };
  });
}

test('the shell reads the W03 candidate roles (dark, the only theme the app uses): slate ground, limestone ink, teal selection', async ({ page }) => {
  await openRoute(page, '/portfolio', { lang: 'en', persona: 'owner', width: 1440 });
  expect(await shellColours(page)).toEqual({
    top: 'rgb(21, 33, 43)', link: 'rgb(233, 231, 225)', current: 'rgb(139, 189, 181)', currentEdge: 'rgb(139, 189, 181)',
  });
  // Screens keep their own host tokens: only the shell reads the candidates. The light candidates are not rendered anywhere yet.
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(6, 11, 19)');
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
});

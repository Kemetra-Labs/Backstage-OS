// BACK-123 (VIE-05): opt-in reversible WebGL2 scene in the Code Review Room.
// Verifies lazy loading (default 2D/list fetches no WebGL chunk), reversible toggle, selection sync with the shared Inspector,
// prefers-reduced-motion automatic fallback, webglcontextlost fallback, stale/down honesty, and WCAG A/AA via axe in EN and AR.
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { LANGS, expectSoundLayout, openRoute } from './helpers';

const SRC_A = '00000000-0000-4000-8000-0000000000b1';
const PR_ROUTE = `/review/${SRC_A}/12`;

test('default /review keeps 2D list and fetches zero WebGL chunk', async ({ page }) => {
  const webglRequests: string[] = [];
  page.on('request', (req) => {
    if (/ReviewWebglCanvas/i.test(req.url())) webglRequests.push(req.url());
  });
  const errors = await openRoute(page, '/review', { lang: 'en' });
  await expect(page.getByTestId('review-list')).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0);
  expect(webglRequests).toEqual([]);
  expect(errors).toEqual([]);
});

for (const lang of LANGS) {
  test(`review room ${lang} ?scene=webgl2: renders scene or honest fallback, syncs inspector, passes axe`, async ({ page }) => {
    const errors = await openRoute(page, PR_ROUTE, { lang, scene: 'webgl2' });
    await expectSoundLayout(page, lang);
    await expect(page.getByTestId('review-inspector').locator('[data-verdict]')).toBeVisible();
    await expect(page.locator('main [data-health="healthy"]')).toHaveCount(0);

    const stage = page.getByTestId('review-webgl-stage');
    const fallback = page.getByTestId('review-webgl-fallback');
    // Either WebGL2 mounted cleanly or an honest unsupported fallback rendered — never blank.
    await expect(stage.or(fallback)).toBeVisible();
    if (await stage.isVisible()) {
      await expect(stage).toHaveAttribute('data-bays', '2');
      await expect(stage).toHaveAttribute('data-nodes', '22');
      await expect(stage).toHaveAttribute('role', 'img');
      await expect(stage.locator('canvas')).toHaveCount(1);
      // Keyboard selection chip syncs with the canonical URL and Inspector.
      const secondPr = page.getByTestId('review-webgl-pr').nth(1);
      await secondPr.click();
      await expect(page).toHaveURL(new RegExp(`#/review/${SRC_A}/14$`));
      await expect(secondPr).toHaveAttribute('aria-current', 'true');
    }

    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test(`review room ${lang} prefers-reduced-motion: automatically falls back to 2D list without fetching WebGL chunk`, async ({ page }) => {
    const webglRequests: string[] = [];
    page.on('request', (req) => {
      if (/ReviewWebglCanvas/i.test(req.url())) webglRequests.push(req.url());
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const errors = await openRoute(page, PR_ROUTE, { lang, scene: 'webgl2' });
    await expect(page.getByTestId('review-webgl-fallback')).toHaveAttribute('data-reason', 'reduced-motion');
    await expect(page.getByTestId('review-list')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);
    expect(webglRequests).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('reversible toggle switches between 2D list and 3D scene and preserves selection', async ({ page }) => {
  const errors = await openRoute(page, PR_ROUTE, { lang: 'en' });
  await expect(page.getByTestId('review-list')).toBeVisible();
  const modeSwitch = page.getByTestId('review-mode-switch');
  await modeSwitch.locator('button').nth(1).click();
  await expect(page).toHaveURL(/scene=webgl2/);
  await expect(page.getByTestId('review-webgl-stage').or(page.getByTestId('review-webgl-fallback'))).toBeVisible();

  // Switch back to 2D list: canvas unmounts and ?scene=webgl2 is removed.
  await modeSwitch.locator('button').nth(0).click();
  await expect(page).not.toHaveURL(/scene=webgl2/);
  await expect(page.getByTestId('review-list')).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.getByTestId('review-inspector').locator('[data-verdict]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('webglcontextlost falls back cleanly to 2D list with status notice', async ({ page }) => {
  const errors = await openRoute(page, PR_ROUTE, { lang: 'en', scene: 'webgl2' });
  const canvas = page.locator('canvas');
  if (await canvas.count() === 1) {
    await canvas.evaluate((el) => {
      el.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    });
    await expect(page.getByTestId('review-webgl-fallback')).toHaveAttribute('data-reason', 'context-lost');
    await expect(page.getByTestId('review-list')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('stale and down states in ?scene=webgl2 never claim healthy', async ({ page }) => {
  const errorsStale = await openRoute(page, PR_ROUTE, { lang: 'en', github: 'stale', scene: 'webgl2' });
  await expect(page.locator('main [data-health="healthy"]')).toHaveCount(0);
  expect(errorsStale).toEqual([]);

  const errorsDown = await openRoute(page, PR_ROUTE, { lang: 'en', github: 'error', scene: 'webgl2' });
  await expect(page.locator('main [data-health="healthy"]')).toHaveCount(0);
  const stage = page.getByTestId('review-webgl-stage');
  if (await stage.isVisible()) {
    await expect(stage).toHaveAttribute('data-nodes', '0');
  }
  expect(errorsDown).toEqual([]);
});

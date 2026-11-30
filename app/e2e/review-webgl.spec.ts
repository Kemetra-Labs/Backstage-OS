// BACK-123 (VIE-05): opt-in reversible WebGL2 scene in the Code Review Room.
// Verifies lazy loading (default 2D/list fetches no WebGL chunk), reversible toggle, selection sync with the shared Inspector,
// prefers-reduced-motion automatic fallback, webglcontextlost fallback, stale/down honesty, and WCAG A/AA via axe in EN and AR.
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { BANNED, LANGS, expectSoundLayout, openRoute } from './helpers';

const SRC_A = '00000000-0000-4000-8000-0000000000b1';
const SRC_B = '00000000-0000-4000-8000-0000000000b2';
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

test('webglcontextlost falls back cleanly to 2D list and offers opt-in return to 3D', async ({ page }) => {
  const errors = await openRoute(page, PR_ROUTE, { lang: 'en', scene: 'webgl2' });
  const stage = page.getByTestId('review-webgl-stage');
  const fallback = page.getByTestId('review-webgl-fallback');
  await expect(stage.or(fallback)).toBeVisible();
  if (await stage.isVisible()) {
    await expect(stage).toHaveAttribute('data-ready', 'true');
    const canvas = stage.locator('canvas');
    await expect(canvas).toHaveCount(1);
    await canvas.evaluate((el) => {
      el.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    });
    await expect(fallback).toHaveAttribute('data-reason', 'context-lost');
    await expect(page.getByTestId('review-list')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);
    const retry = page.getByTestId('review-webgl-retry');
    await expect(retry).toBeVisible();
    await retry.click();
    await expect(stage).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('stale and down states in ?scene=webgl2 never claim healthy', async ({ page }) => {
  const errorsStale = await openRoute(page, PR_ROUTE, { lang: 'en', github: 'stale', scene: 'webgl2' });
  await expect(page.getByTestId('review-webgl-stage').or(page.getByTestId('review-webgl-fallback'))).toBeVisible();
  await expect(page.locator('main [data-health="healthy"]')).toHaveCount(0);
  expect(errorsStale).toEqual([]);

  const errorsDown = await openRoute(page, PR_ROUTE, { lang: 'en', github: 'error', scene: 'webgl2' });
  await expect(page.locator('main [data-health="healthy"]')).toHaveCount(0);
  const stage = page.getByTestId('review-webgl-stage');
  await expect(stage.or(page.getByTestId('review-webgl-fallback'))).toBeVisible();
  if (await stage.isVisible()) {
    await expect(stage).toHaveAttribute('data-nodes', '0');
    await expect(page.locator(`[data-testid="review-webgl-bay"][data-source="${SRC_A}"] [data-read]`)).toHaveAttribute('data-read', 'unavailable');
    await expect(page.locator(`[data-testid="review-webgl-bay"][data-source="${SRC_A}"] [data-complete]`)).toHaveAttribute('data-complete', 'notRead');
  }
  expect(errorsDown).toEqual([]);
});

// BACK-124 (VIE-06): 3D/2D equivalence, keyboard/RTL continuity, persona switch, narrow viewport and unknown deep links.
for (const lang of LANGS) {
  test(`continuity ${lang}: 3D scene surfaces identical source status and list completeness as 2D`, async ({ page }) => {
    const errors = await openRoute(page, PR_ROUTE, { lang, scene: 'webgl2' });
    const stage = page.getByTestId('review-webgl-stage');
    const fallback = page.getByTestId('review-webgl-fallback');
    await expect(stage.or(fallback)).toBeVisible();
    if (await stage.isVisible()) {
      await expect(page.locator(`[data-testid="review-webgl-bay"][data-source="${SRC_A}"] [data-read]`)).toHaveAttribute('data-read', 'current');
      await expect(page.locator(`[data-testid="review-webgl-bay"][data-source="${SRC_A}"] [data-complete]`)).toHaveAttribute('data-complete', 'exact');
      await expect(page.locator(`[data-testid="review-webgl-bay"][data-source="${SRC_B}"] [data-complete]`)).toHaveAttribute('data-complete', 'atLeast');
      await expect(page.getByTestId('review-webgl-readout')).toContainText('#12');
    }
    expect(errors).toEqual([]);
  });

  test(`continuity ${lang}: RTL-aware arrow navigation moves chip focus and Escape clears selection`, async ({ page }) => {
    const errors = await openRoute(page, PR_ROUTE, { lang, scene: 'webgl2' });
    const stage = page.getByTestId('review-webgl-stage');
    const fallback = page.getByTestId('review-webgl-fallback');
    await expect(stage.or(fallback)).toBeVisible();
    if (await stage.isVisible()) {
      const chips = page.getByTestId('review-webgl-pr');
      await chips.first().focus();
      await page.keyboard.press(lang === 'ar' ? 'ArrowLeft' : 'ArrowRight');
      await expect(chips.nth(1)).toBeFocused();
      await expect(page.getByTestId('review-webgl-readout')).toContainText('#14');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(`#/review/${SRC_A}/14$`));
      await expect(page.getByTestId('review-inspector')).toContainText('#14');

      await page.keyboard.press('Escape');
      await expect(page).toHaveURL(/#\/review$/);
      await expect(page.getByTestId('review-inspector').locator('.state-block')).toBeVisible();
    }
    expect(errors).toEqual([]);
  });

  test(`continuity ${lang} narrow (375): ?scene=webgl2 stacks cleanly with zero horizontal overflow and zero axe violations`, async ({ page }) => {
    const errors = await openRoute(page, PR_ROUTE, { lang, width: 375, scene: 'webgl2' });
    await expect(page.getByTestId('review-webgl-stage').or(page.getByTestId('review-webgl-fallback'))).toBeVisible();
    await expectSoundLayout(page, lang);
    await expect(page.getByTestId('review-inspector').locator('[data-verdict]')).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('continuity: switching persona mid-interaction keeps scene valid and leaks no banned terms', async ({ page }) => {
  const errors = await openRoute(page, PR_ROUTE, { lang: 'en', persona: 'technical', scene: 'webgl2' });
  for (const label of ['Owner', 'Nontechnical']) {
    await page.getByRole('button', { name: label, exact: true }).click();
    const text = await page.locator('main').innerText();
    for (const b of BANNED) expect(text, b).not.toContain(b);
    await expect(page.locator('main [data-health="healthy"]')).toHaveCount(0);
    await expect(page.getByTestId('review-inspector').locator('[data-verdict]')).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('continuity: direct deep link to an unknown PR in ?scene=webgl2 matches 2D unknown state', async ({ page }) => {
  const errors = await openRoute(page, `/review/${SRC_A}/999`, { lang: 'en', scene: 'webgl2' });
  await expect(page.getByTestId('review-inspector').locator('.state-block[data-state="unknown"]')).toHaveCount(1);
  expect(errors).toEqual([]);
});

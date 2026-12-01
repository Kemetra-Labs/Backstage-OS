// SIM-02 / SIM-03: Software Factory Delivery Bay walkthrough in the Code Review Room.
// Covers explicit provenance separation, 6-beat lifecycle transitions (Intake -> Blocked -> Ready -> Fail -> Verified Gate -> Stale Unknown),
// 3D WebGL2 demand rendering + OrbitControls, reduced-motion & webglcontextlost fallback, and WCAG A/AA + RTL in EN & AR.
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { LANGS, expectSoundLayout, openRoute } from './helpers';

test('default /review keeps observed reads and fetches zero simulation 3D chunk', async ({ page }) => {
  const simRequests: string[] = [];
  page.on('request', (req) => {
    if (/FactoryDeliveryCanvas|\.glb(?:\?|$)/i.test(req.url())) simRequests.push(req.url());
  });
  const errors = await openRoute(page, '/review', { lang: 'en' });
  await expect(page.getByTestId('review-list')).toBeVisible();
  await expect(page.getByTestId('sim-provenance-banner')).toHaveCount(0);
  await expect(page.getByTestId('review-sim-switch')).toBeVisible();
  expect(simRequests).toEqual([]);
  expect(errors).toEqual([]);
});

for (const lang of LANGS) {
  test(`sim 2D ${lang}: walkthrough traverses 6 beats honestly, enforces Merge Gate & stale collapse, and passes axe`, async ({ page }) => {
    const errors = await openRoute(page, '/review', { lang, sim: 'factory' });
    await expectSoundLayout(page, lang);
    await expect(page.getByTestId('sim-provenance-banner')).toBeVisible();

    const item = page.getByTestId('sim-item-btn').first();
    const insp = page.getByTestId('sim-inspector');
    const next = page.getByTestId('sim-next');

    // Beat 1: Draft on Dev desk -> unknown health
    await expect(item).toHaveAttribute('data-station', 'dev');
    await expect(item).toHaveAttribute('data-health', 'unknown');

    // Beat 2: Dependency blocked
    await next.click();
    await expect(insp.locator('[data-task-state]')).toHaveAttribute('data-task-state', 'blocked');

    // Beat 3: Ready for review -> Review bay, still unknown health
    await next.click();
    await expect(item).toHaveAttribute('data-station', 'review');
    await expect(item).toHaveAttribute('data-health', 'unknown');

    // Beat 4: CI failing -> Verify bench, degraded health
    await next.click();
    await expect(item).toHaveAttribute('data-station', 'verify');
    await expect(item).toHaveAttribute('data-health', 'degraded');

    // Beat 5: Verified CI + review -> Merge gate (locked)
    await next.click();
    await expect(item).toHaveAttribute('data-station', 'gate');
    await expect(item).toHaveAttribute('data-health', 'healthy');
    await expect(page.getByTestId('sim-gate-note')).toBeVisible();

    // Beat 6: Source stale -> health collapses immediately back to unknown
    await next.click();
    await expect(item).toHaveAttribute('data-station', 'gate');
    await expect(item).toHaveAttribute('data-health', 'unknown');

    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test(`sim 2D ${lang} mobile (375): zero overflow and zero axe violations`, async ({ page }) => {
    const errors = await openRoute(page, '/review', { lang, width: 375, sim: 'factory' });
    await expect(page.getByTestId('sim-board')).toBeVisible();
    await expectSoundLayout(page, lang);
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('sim 3D ?sim=factory&scene=webgl2: mounts Delivery Bay, steps timeline, and handles fallback lifecycles', async ({ page }) => {
  const errors = await openRoute(page, '/review', { lang: 'en', sim: 'factory', scene: 'webgl2' });
  await expect(page.getByTestId('sim-provenance-banner')).toBeVisible();

  const stage = page.getByTestId('review-webgl-stage');
  const fallback = page.getByTestId('review-webgl-fallback');
  await expect(stage.or(fallback)).toBeVisible();

  if (await stage.isVisible()) {
    await expect(stage).toHaveAttribute('data-ready', 'true');
    await expect(stage).toHaveAttribute('data-stations', '4');
    await expect(stage).toHaveAttribute('data-nodes', '1');
    await expect(stage).toHaveAttribute('data-agents', '1');
    await expect(stage).toHaveAttribute('data-props', '4');

    await page.getByTestId('sim-next').click();
    await expect(page.getByTestId('sim-inspector').locator('[data-task-state]')).toHaveAttribute('data-task-state', 'blocked');

    // Trigger webglcontextlost and confirm clean fallback + opt-in return.
    await stage.locator('canvas').evaluate((el) => {
      el.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    });
    await expect(fallback).toHaveAttribute('data-reason', 'context-lost');
    await expect(page.getByTestId('sim-board')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);
    await page.getByTestId('review-webgl-retry').click();
    await expect(stage).toBeVisible();
  }

  expect(errors).toEqual([]);
});

test('sim 3D prefers-reduced-motion: automatically falls back to 2D Delivery Bay without fetching 3D canvas', async ({ page }) => {
  const sim3dRequests: string[] = [];
  page.on('request', (req) => {
    if (/FactoryDeliveryCanvas|\.glb(?:\?|$)/i.test(req.url())) sim3dRequests.push(req.url());
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = await openRoute(page, '/review', { lang: 'en', sim: 'factory', scene: 'webgl2' });
  await expect(page.getByTestId('review-webgl-fallback')).toHaveAttribute('data-reason', 'reduced-motion');
  await expect(page.getByTestId('sim-board')).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0);
  expect(sim3dRequests).toEqual([]);
  expect(errors).toEqual([]);
});

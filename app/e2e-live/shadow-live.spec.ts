// COG-07 live shadow view against the real BFF (owner decision 2026-11-27; BACK-156 C4): signed in, search reads the server for
// the project in the address and is labelled live; the live plan reads the server for the Jira project key in the address, is
// labelled live and always says it may be incomplete; a project in another workspace reads as not found for both; the synthetic
// fixture is never shown in live mode.
import { expect, test } from '@playwright/test';
import { openLive, readSeed, signIn, unexpectedErrors } from './helpers';

test('signed in, the live shadow search reads the seeded project and is labelled live', async ({ page }) => {
  const seed = readSeed();
  await openLive(page, '/portfolio');
  expect(await signIn(page)).toBe(200);
  await openLive(page, '/shadow', { project: seed.projectId, q: ['checkout', '#42'] });
  await expect(page.getByTestId('shadow-search')).toBeVisible();
  await expect(page.getByTestId('shadow-live-mark')).toBeVisible();
  await expect(page.locator('[data-query="checkout"]').first()).toHaveAttribute('data-outcome', /^(match|ambiguous|no-match)$/);
  // Without a scope the plan says so in words and is not read.
  await expect(page.getByTestId('shadow-plan')).toContainText(/\?scope=/);
  // The synthetic fixture never appears in live mode.
  await expect(page.locator('[data-task]')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('Login runbook');
  expect(unexpectedErrors(page)).toEqual([]);
});

test('BACK-156: the live plan reads the server for the scope, is labelled live and says it may be incomplete (EN and AR)', async ({ page }) => {
  const seed = readSeed();
  await openLive(page, '/portfolio');
  expect(await signIn(page)).toBe(200);
  const plans: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/cognition/') && r.url().includes('/plan')) plans.push(r.url()); });
  await openLive(page, '/shadow', { project: seed.projectId, scope: 'BACK' });
  const panel = page.getByTestId('shadow-plan');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('shadow-plan-live-mark')).toBeVisible();
  await expect(page.getByTestId('plan-kind')).toHaveAttribute('data-kind', /^(recommended|no-ready-task|insufficient-evidence|refused|scope-too-large|unavailable)$/);
  await expect(page.getByTestId('plan-incomplete')).toBeVisible();
  expect(plans).toHaveLength(1);
  expect(new URL(plans[0]!).searchParams.get('scope')).toBe('BACK');
  // BACK-165 T1: every task row explains its state in fixed wording (or says it cannot), and the panel says no AI model is used.
  const rows = page.locator('[data-plan-task]');
  const n = await rows.count();
  for (let i = 0; i < n; i++) await expect(rows.nth(i).getByTestId('plan-explain')).toHaveAttribute('data-explain', /^(ok|unavailable)$/);
  if (n > 0) await expect(page.getByTestId('plan-explain-source')).toContainText('No AI model is used');
  await expect(panel).not.toContainText(/healthy/i);
  await openLive(page, '/shadow', { project: seed.projectId, scope: 'BACK', lang: 'ar' });
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByTestId('plan-incomplete')).toContainText('قد تكون الخطة ناقصة');
  if (n > 0) await expect(page.getByTestId('plan-explain-source')).toContainText('دون أي نموذج ذكاء اصطناعي');
  expect(unexpectedErrors(page)).toEqual([]);
});

test('a project in another workspace reads as not found, in words, for search and plan', async ({ page }) => {
  const seed = readSeed();
  await openLive(page, '/portfolio');
  expect(await signIn(page)).toBe(200);
  await openLive(page, '/shadow', { project: seed.foreign.projectId, q: ['foreign'], scope: 'BACK' });
  await expect(page.getByTestId('live-state').first()).toHaveAttribute('data-live', 'not_found');
  await expect(page.getByTestId('shadow-plan').getByTestId('live-state')).toHaveAttribute('data-live', 'not_found');
  await expect(page.getByTestId('shadow-search')).toHaveCount(0);
  await expect(page.getByTestId('plan-kind')).toHaveCount(0);
});

test('without a project, a query or a scope the view says so in words and requests nothing', async ({ page }) => {
  const seed = readSeed();
  await openLive(page, '/portfolio');
  expect(await signIn(page)).toBe(200);
  const reads: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/cognition/')) reads.push(r.url()); });
  await openLive(page, '/shadow', { q: ['checkout'], scope: 'BACK' });
  await expect(page.locator('main [data-state="unknown"]').first()).toBeVisible();
  await openLive(page, '/shadow', { project: seed.projectId });
  await expect(page.locator('main [data-state="unknown"]').first()).toBeVisible();
  expect(reads).toEqual([]);
});

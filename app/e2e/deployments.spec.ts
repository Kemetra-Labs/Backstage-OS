// BACK-204 H0: the deployment registry. Committed synthetic ledger records only: labelled as demo data, no request, no controls,
// and nothing is called deployed or healthy without a live ledger; the host's state is "not read" unless a host read exists.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { expectNoRequestBeyondApp, expectSoundLayout, LANGS, openRoute, recordRequests, WIDTHS, type LoadQuery } from './helpers';

const open = (page: Page, q: LoadQuery = {}) =>
  openRoute(page, '/deployments', q).then(async (errors) => {
    await expect(page.getByTestId('deployments-ledger')).toBeVisible();
    return errors;
  });

const row = (page: Page, sha: string) => page.locator(`[data-release^="${sha}"]`);

for (const lang of LANGS) {
  for (const width of WIDTHS) {
    test(`deployment registry ${lang} at ${width}px lays out soundly with no console errors`, async ({ page }) => {
      const errors = await open(page, { lang, width });
      await expectSoundLayout(page, lang);
      expect(errors).toEqual([]);
    });
  }
}

test('is reachable from the sidebar and is labelled synthetic, never live', async ({ page }) => {
  await openRoute(page, '/', { width: 1440 });
  await page.locator('[data-nav="deployments"]').click();
  await expect(page.getByTestId('deployments-ledger')).toBeVisible();
  await expect(page.locator('[data-nav="deployments"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('deployments-marker')).toContainText('not live telemetry');
  await expect(page.locator('main')).not.toContainText('Live: read from the Kawalys server');
});

test('makes no request beyond the app itself and has no controls in main', async ({ page }) => {
  const requests = recordRequests(page);
  await open(page);
  expectNoRequestBeyondApp(page, requests);
  await expect(page.locator('main button, main input, main select, main textarea, main [role="switch"]')).toHaveCount(0);
});

test('only a live ledger says deployed; a merge or a dry run says no deployment recorded', async ({ page }) => {
  await open(page);
  await expect(page.locator('tr[data-state="deployed"]')).toHaveCount(2);
  for (const sha of ['a02e7d51', 'f5b3190c']) {
    await expect(row(page, sha)).toHaveAttribute('data-state', 'none');
    await expect(row(page, sha).locator('[data-dim="state"]')).toContainText('No deployment recorded');
    await expect(row(page, sha).locator('[data-dim="state"]')).not.toContainText('Deployed');
  }
  await expect(row(page, '4d8f1b6c')).toHaveAttribute('data-state', 'rolled_back');
});

test('the host is "not read" unless a host read exists, and the summary never claims what runs now', async ({ page }) => {
  await open(page);
  await expect(row(page, '7e1c4a90')).toHaveAttribute('data-host', 'not_read');
  await expect(row(page, '7e1c4a90').locator('[data-dim="host"]')).toHaveText('Not read');
  await expect(row(page, 'c93b05e7')).toHaveAttribute('data-host', 'matches');
  await expect(row(page, '4d8f1b6c')).toHaveAttribute('data-host', 'differs');
  await expect(page.locator('[data-dim="host-now"]')).toContainText('Not read');
  await expect(page.locator('[data-dim="host-now"]')).toContainText('not healthy');
  // The only "healthy" on the page is the sentence that says it is not.
  const text = await page.locator('main').innerText();
  expect(text.replace(/not healthy/gi, '')).not.toMatch(/healthy/i);
});

test('every row states its basis: declared by the ledger, not read from the host', async ({ page }) => {
  await open(page);
  const rows = page.locator('tbody tr[data-release]');
  expect(await rows.count()).toBe(5);
  await expect(rows.locator('[data-dim="basis"]')).toHaveText(Array(5).fill('Declared by the workflow ledger, not read from the host'));
});

test('Arabic shows the same states in words', async ({ page }) => {
  await open(page, { lang: 'ar' });
  await expect(row(page, 'a02e7d51').locator('[data-dim="state"]')).toContainText('لا يوجد نشر مسجّل');
  await expect(row(page, '7e1c4a90').locator('[data-dim="host"]')).toHaveText('غير مقروء');
});

test('has no serious accessibility violations', async ({ page }) => {
  await open(page);
  const r = await new AxeBuilder({ page }).analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
});

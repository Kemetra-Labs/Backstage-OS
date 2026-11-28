// BACK-183 (DIFF-03): the "What Kawalys can read" page in the default (fixture) build. It shows the committed server bodies
// (pinned to real server output by server/test/governance/governance-parity.spec.ts) labelled as demo data, makes no request,
// has no controls, says revoked and never-read sources plainly with nothing healthy, and lays out in English and Arabic at
// every width. Only the owner persona sees anything: technical and nontechnical get the same restricted note with no number.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { expectSoundLayout, LANGS, openRoute, WIDTHS, type LoadQuery } from './helpers';

const open = (page: Page, q: LoadQuery = {}) => openRoute(page, '/access', q);

for (const lang of LANGS) {
  for (const width of WIDTHS) {
    test(`access page ${lang} at ${width}px lays out soundly with no console errors`, async ({ page }) => {
      const errors = await open(page, { lang, width });
      await expect(page.getByTestId('access-sources')).toBeVisible();
      await expectSoundLayout(page, lang);
      expect(errors).toEqual([]);
    });
  }
}

test('is labelled demo data, never live, and makes no request', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await open(page);
  await expect(page.getByTestId('access-marker')).toContainText('not live telemetry');
  const origin = new URL(page.url()).origin;
  expect(requests.filter((u) => !u.startsWith(origin) && !u.startsWith('data:'))).toEqual([]);
  expect(requests.filter((u) => u.includes('/api/'))).toEqual([]);
});

test('has no controls in main', async ({ page }) => {
  await open(page);
  await expect(page.locator('main button, main input, main select, main textarea, main [role="switch"]')).toHaveCount(0);
});

test('shows the configured capabilities and the read-only promise', async ({ page }) => {
  await open(page);
  await expect(page.locator('[data-capability]')).toHaveCount(7);
  await expect(page.locator('[data-capability="audit.read"]')).toContainText('Read the audit and access log');
  await expect(page.locator('[data-capability="evidence.ingest"]')).toHaveCount(0);
  await expect(page.getByTestId('access-read-only')).toContainText('read-only');
});

test('a revoked grant and a never-read source are said plainly, and nothing is healthy', async ({ page }) => {
  await open(page);
  const revoked = page.locator('[data-source="example-org/demo-legacy"]');
  await expect(revoked).toHaveAttribute('data-grant', 'revoked');
  await expect(revoked.locator('[data-dim="grant"]')).toContainText('Revoked');
  await expect(revoked.locator('[data-dim="read"]')).toHaveText('Not read since the grant was revoked.');
  await expect(revoked.locator('[data-verdict]')).toHaveCount(0);

  const never = page.locator('[data-source="demo"]');
  await expect(never.locator('[data-dim="state"]')).toHaveText('Not read yet');
  await expect(never.locator('[data-dim="freshness"]')).toHaveText(/unknown/i);

  const failed = page.locator('[data-source="example-org/demo-storefront"]');
  await expect(failed.locator('[data-dim="state"]')).toHaveText('Read failed');
  await expect(failed.locator('[data-dim="approved"]')).toHaveText('Yes');

  await expect(page.locator('[data-health]')).toHaveCount(2);
  await expect(page.locator('[data-health="healthy"]')).toHaveCount(0);
});

test('the access log lists who read which record, when and how, and no content', async ({ page }) => {
  await open(page);
  const rows = page.locator('[data-entry]');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveAttribute('data-via', 'decisions');
  await expect(rows.nth(0)).toContainText('You');
  await expect(rows.nth(1)).toContainText('github:example-org/demo-storefront#actions/runs/1002');
  await expect(rows.nth(1)).toContainText('Opened one record');
  await expect(page.getByTestId('access-log')).not.toContainText('checkout-e2e');
});

test('Arabic shows the states and the log in Arabic, right to left', async ({ page }) => {
  await open(page, { lang: 'ar' });
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('h1')).toContainText('ما يستطيع');
  await expect(page.locator('[data-source="example-org/demo-legacy"] [data-dim="grant"]')).toContainText('مسحوب');
  await expect(page.locator('[data-source="demo"] [data-dim="state"]')).toHaveText('لم يُقرأ بعد');
  await expect(page.locator('[data-entry]').nth(0)).toContainText('أنت');
});

for (const persona of ['technical', 'nontechnical'] as const) {
  for (const lang of LANGS) {
    test(`${persona} ${lang}: restricted, no entry, no source and no count`, async ({ page }) => {
      await open(page, { persona, lang });
      await expect(page.getByTestId('access-restricted')).toBeVisible();
      await expect(page.locator('[data-entry], [data-source], [data-capability]')).toHaveCount(0);
      // No number at all in main beyond the marker: a count of hidden entries can never leak.
      const text = (await page.locator('main').innerText()).replace(await page.getByTestId('access-marker').innerText(), '');
      expect(text).not.toMatch(/[0-9]/);
    });
  }
}

test('the sidebar links the page and marks it current', async ({ page }) => {
  await open(page, { width: 1440 });
  await expect(page.locator('[data-nav="access"]')).toHaveAttribute('aria-current', 'page');
});

for (const lang of LANGS) {
  test(`axe ${lang} access page: no WCAG A/AA violations`, async ({ page }) => {
    await open(page, { lang });
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map((v) => ({ rule: v.id, targets: v.nodes.slice(0, 5).map((n) => n.target.join(' ')) }))).toEqual([]);
  });
}

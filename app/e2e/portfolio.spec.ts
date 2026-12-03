import { expect, test, type Page } from '@playwright/test';
import { isForbiddenControlLabel } from '../src/contract/rules';
import { BANNED, LANGS, openRoute, PERSONAS, WIDTHS, type LoadQuery } from './helpers';
import { expectNoLeaks } from './leaks';

const load = async (page: Page, q: LoadQuery = {}) => {
  const errors = await openRoute(page, '/portfolio', q);
  await expect(page.getByTestId('product-RT')).toBeVisible();
  return errors;
};

for (const lang of LANGS) {
  for (const width of WIDTHS) {
    test(`portfolio layout ${lang} @${width}px: no overflow, one h1, ordered headings, no console errors`, async ({ page }) => {
      const errors = await load(page, { lang, width });
      await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      await expect(page.locator('h1')).toHaveCount(1);
      const levels = await page.evaluate(() => [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => Number(h.tagName[1])));
      levels.reduce((prev, cur) => { expect(cur).toBeLessThanOrEqual(prev + 1); return cur; }, 1);
      await expect(page.locator('[data-testid^="product-"]')).toHaveCount(3);
      expect(errors).toEqual([]);
    });
  }
}

for (const lang of LANGS) {
  for (const persona of PERSONAS) {
    test(`portfolio controls ${lang}/${persona}: no forbidden action verbs`, async ({ page }) => {
      await load(page, { lang, persona });
      const labels = await page.locator('main button, main a').evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()));
      expect(labels.length).toBeGreaterThan(8);
      for (const l of labels) expect(isForbiddenControlLabel(l), l).toBe(false);
    });

    test(`portfolio truth ${lang}/${persona}: RT unknown, KH degraded, SB unknown and not set up, never healthy`, async ({ page }) => {
      await load(page, { lang, persona });
      await expect(page.locator('[data-health="healthy"]')).toHaveCount(0);
      await expect(page.locator('[data-testid="product-RT"] [data-dim="health"] [data-health="unknown"]')).toBeVisible();
      await expect(page.locator('[data-testid="product-KH"] [data-dim="health"] [data-health="degraded"]')).toBeVisible();
      const sb = page.getByTestId('product-SB');
      await expect(sb.locator('[data-dim="health"] [data-health="unknown"]')).toBeVisible();
      await expect(sb.locator('.triad-item.conn-not_configured')).toBeVisible();
      await expect(sb.locator('.state-not_configured')).toBeVisible();
      await expect(sb.locator('[data-health="healthy"], [data-health="down"]')).toHaveCount(0);
      // Counts for the unconfigured product are "not read", never 0.
      await expect(sb.locator('[data-count="attention"]')).not.toHaveText('0');
      await expect(sb.locator('[data-count="attention"]')).toHaveText(lang === 'ar' ? 'غير مقروء' : 'Not read');
      // ATT-RT-2 rests only on withheld evidence, so it is not counted for Owner and Nontechnical.
      await expect(page.getByTestId('product-RT').locator('[data-count="attention"]')).toHaveText(persona === 'technical' ? '2' : '1');
    });
  }
}

test('portfolio: attention items carry truth chips and provenance; the item resting on withheld evidence is absent for Owner and Nontechnical', async ({ page }) => {
  for (const persona of ['owner', 'nontechnical'] as const) {
    await load(page, { persona });
    await expect(page.locator('[data-attention="ATT-RT-2"]')).toHaveCount(0);
    await expect(page.locator('[data-provenance="restricted"]')).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText('Restricted to Technical');
    await expect(page.locator('main')).not.toContainText('E-12');
  }
  await load(page, { persona: 'owner' });
  const item = page.locator('[data-attention="ATT-RT-1"]');
  await expect(item.locator('[data-evidence-row]')).toHaveCount(2);
  await expect(item.locator('[data-evidence-row] [data-truth]')).toHaveCount(2);
  await expect(item.locator('[data-provenance="read"]').first()).toContainText('GitHub');

  await load(page, { persona: 'technical' });
  await expect(page.locator('[data-attention="ATT-RT-2"] [data-provenance="read"]')).toContainText('Sentry');
  await expect(page.locator('[data-attention="ATT-RT-2"] [data-provenance="restricted"]')).toHaveCount(0);
});

test('portfolio: nontechnical gets plain labels and plain status words', async ({ page }) => {
  await load(page, { persona: 'nontechnical' });
  await expect(page.locator('[data-attention="ATT-RT-1"] [data-truth="observed"]').first()).toHaveText('Confirmed');
  await expect(page.locator('[data-testid="product-SB"] .pf-status')).toContainText('Not set up yet');
  await expect(page.locator('[data-testid="product-RT"] [data-count="investigations"]')).toHaveCount(0);
});

test('portfolio: Technical sees ids and component detail, Owner does not', async ({ page }) => {
  await load(page, { persona: 'technical' });
  await expect(page.locator('[data-attention="ATT-RT-1"]')).toContainText('stock-sync');
  await expect(page.getByTestId('product-RT')).toContainText('Components');
  await load(page, { persona: 'owner' });
  await expect(page.getByTestId('product-RT')).not.toContainText('Components');
});

for (const persona of ['owner', 'nontechnical'] as const) {
  for (const lang of LANGS) {
    test(`portfolio banned tokens ${lang}/${persona}: no job names, run ids, PR ids or links`, async ({ page }) => {
      await load(page, { lang, persona });
      await expectNoLeaks(page, `${persona}/${lang}`, { extra: BANNED });
      await expect(page.locator('.inert-link')).toHaveCount(0);
    });
  }
}

for (const persona of PERSONAS) {
  test(`portfolio arabic/${persona}: no Latin run outside a left-to-right isolate`, async ({ page }) => {
    await load(page, { lang: 'ar', persona });
    const offenders = await page.evaluate(() => {
      const out: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const t = n.textContent ?? '';
        const el = n.parentElement;
        if (!el || !/[A-Za-z]/.test(t) || el.closest('script,style')) continue;
        if (!el.closest('[dir="ltr"], [lang="en"]')) out.push(t.trim());
      }
      return out;
    });
    expect(offenders).toEqual([]);
  });
}

test('portfolio: touch targets are at least 44 px at 375 px', async ({ page }) => {
  await load(page, { width: 375 });
  const small = await page.locator('main a.btn, main button').evaluateAll((els) =>
    els.map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && (r.height < 44 || r.width < 44)).length);
  expect(small).toBe(0);
});

test('portfolio: product filter narrows entries and explains Seshat-BI having nothing to list', async ({ page }) => {
  await load(page);
  await page.getByRole('button', { name: 'Seshat-BI' }).click();
  await expect(page.locator('[data-testid^="product-"]')).toHaveCount(1);
  await expect(page.getByTestId('portfolio-attention').locator('.state-not_configured')).toBeVisible();
  await expect(page.locator('[data-attention]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Khepri' }).click();
  await expect(page.locator('[data-attention]')).toHaveCount(1);
  await page.getByRole('button', { name: 'All products' }).click();
  await expect(page.locator('[data-testid^="product-"]')).toHaveCount(3);
});

test('portfolio: View links and case links reach the right routes', async ({ page }) => {
  await load(page);
  await page.getByRole('link', { name: 'View Retail Tower OS' }).click();
  await expect(page).toHaveURL(/#\/project\/RT$/);

  await load(page);
  await page.locator('[data-attention="ATT-RT-1"]').getByRole('link', { name: 'Open case INV-DEMO-7' }).click();
  await expect(page).toHaveURL(/#\/investigation\/INV-DEMO-7$/);

  await load(page);
  await page.locator('[data-attention="ATT-RT-1"]').getByRole('link', { name: 'Inspect evidence E-1' }).click();
  await expect(page).toHaveURL(/#\/evidence\/E-1\?from=INV-DEMO-7$/);
});

// BACK-57: the GitHub reads panel renders the synthetic GET /portfolio fixture through the adapters. It is
// demo data, shows read states only, and nothing on the page calls a server.
const NEVER_READ = '[data-testid="github-source-00000000-0000-4000-8000-0000000000b4"]';
for (const lang of LANGS) {
  test(`portfolio GitHub reads ${lang}: demo marker, read states, never healthy, no request beyond the app`, async ({ page }) => {
    const requests: string[] = [];
    // Any script-made request (fetch, XHR, beacon, event stream) counts, same origin included.
    page.on('request', (r) => { if (!['document', 'script', 'stylesheet', 'image', 'font'].includes(r.resourceType())) requests.push(`${r.resourceType()} ${r.url()}`); });
    await load(page, { lang });
    const panel = page.getByTestId('portfolio-github');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('github-demo')).toHaveText(lang === 'ar' ? 'بيانات تجريبية: قراءات مصطنعة، ليست مباشرة' : 'Demo data: synthetic reads, not live');
    await expect(panel.locator('[data-testid^="github-source-"]')).toHaveCount(6);
    await expect(panel.locator(`${NEVER_READ} .pf-gh-status`)).toHaveText(lang === 'ar' ? 'لم تُقرأ بعد' : 'Not read yet');
    await expect(panel.locator(`${NEVER_READ} [data-count="pullRequests"]`)).toHaveText(lang === 'ar' ? 'غير مقروء' : 'Not read');
    await expect(panel.locator('li[data-read="current"]')).toHaveCount(2);
    await expect(panel.locator('li[data-read="unavailable"]')).toHaveCount(2);
    await expect(panel.locator('[data-health], a')).toHaveCount(0);
    expect(requests).toEqual([]);
  });
}

// BACK-62: a forced connector error appears as Unknown/Error in words, never as an empty or green panel. The review seed
// ?github=<form> swaps the synthetic body for one failure form built in memory; nothing is requested.
const FAILED_SOURCE = { error: 'GitHub did not answer.', denied: 'Access was denied.', timeout: 'The read timed out.' } as const;
const FAILED_SOURCE_AR = { error: 'لم يردّ GitHub.', denied: 'رُفض الوصول.', timeout: 'انتهت مهلة القراءة.' } as const;
const PANEL_STATE = {
  malformed: { kind: 'error', en: 'GitHub reads could not be read', ar: 'تعذّرت قراءة قراءات GitHub' },
  empty: { kind: 'empty', en: 'No GitHub reads to show', ar: 'لا توجد قراءات GitHub لعرضها' },
} as const;
for (const lang of LANGS) {
  for (const form of ['error', 'denied', 'timeout'] as const) {
    test(`portfolio GitHub reads forced ${form} ${lang}: every source unavailable with its reason, counts not read, never green`, async ({ page }) => {
      const errors = await load(page, { lang, github: form });
      const panel = page.getByTestId('portfolio-github');
      await expect(panel.getByTestId('github-demo')).toBeVisible();
      const rows = panel.locator('li[data-testid^="github-source-"]');
      await expect(rows).toHaveCount(6);
      await expect(panel.locator('li[data-read="unavailable"]')).toHaveCount(6);
      await expect(panel.locator('.pf-gh-failure')).toHaveCount(6);
      await expect(panel.locator('.pf-gh-failure').first()).toContainText((lang === 'ar' ? FAILED_SOURCE_AR : FAILED_SOURCE)[form]);
      await expect(panel.locator('.pf-gh-status').first()).toHaveText(lang === 'ar' ? 'غير متاحة' : 'Unavailable');
      // A failed read is never counted: every count says "not read", none says 0.
      const counts = await panel.locator('[data-count]').allTextContents();
      expect(counts).toHaveLength(12);
      expect(counts.every((c) => c === (lang === 'ar' ? 'غير مقروء' : 'Not read')), counts.join('|')).toBe(true);
      await expect(panel.locator('.pf-gh-age')).toHaveCount(0);
      await expect(panel.locator('[data-health], a, [data-read="current"], [data-read="stale"]')).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  }
  for (const form of ['malformed', 'empty'] as const) {
    test(`portfolio GitHub reads forced ${form} ${lang}: an explicit ${PANEL_STATE[form].kind} state in words, still demo data, never blank`, async ({ page }) => {
      const errors = await load(page, { lang, github: form });
      const panel = page.getByTestId('portfolio-github');
      await expect(panel.getByTestId('github-demo')).toBeVisible();
      const block = panel.locator(`.state-block[data-state="${PANEL_STATE[form].kind}"]`);
      await expect(block).toHaveCount(1);
      await expect(block.locator('.state-title')).toHaveText(PANEL_STATE[form][lang]);
      await expect(block.locator('.note')).toContainText(lang === 'ar' ? 'غير معروف' : 'unknown, not healthy');
      await expect(panel.locator('li, [data-count], [data-health], a')).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  }
}

// BACK-49: the live-mode demo markers and the live source strip exist only in a live build; the default build is unchanged.
test('default build: no live-mode demo marker or live strip, the fixture strip and demo badge are as before', async ({ page }) => {
  await load(page);
  for (const id of ['demo-mark', 'demo-note', 'live-source-strip']) await expect(page.getByTestId(id)).toHaveCount(0);
  await expect(page.locator('.topbar .brand-row .demo')).toHaveCount(1);
  await expect(page.locator('.topbar .sources li')).toHaveCount(5);
  await expect(page.locator('.topbar .sources')).toContainText('Retail Tower OS');
  await expect(page.locator('.side-projects .side-group')).toHaveText('Projects');
});

// LI-A01 (BACK-120): the Portfolio -> Code Review Room hop. The default build keeps its one entry (no per-project links, which
// exist only in live mode), and that entry reaches the room by keyboard in both languages.
for (const lang of LANGS) {
  test(`portfolio -> Code Review Room ${lang}: the entry is outside the reads panel and reaches the room by keyboard`, async ({ page }) => {
    const errors = await load(page, { lang });
    await expect(page.getByTestId('portfolio-review-projects')).toHaveCount(0);
    await expect(page.getByTestId('portfolio-github').locator('a')).toHaveCount(0);
    const entry = page.getByTestId('portfolio-review-entry');
    await entry.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#\/review$/);
    await expect(page.locator('h1')).toHaveText(lang === 'ar' ? 'غرفة مراجعة الشيفرة' : 'Code Review Room');
    await expect(page.getByTestId('review-room')).toBeVisible();
    expect(errors).toEqual([]);
  });
}

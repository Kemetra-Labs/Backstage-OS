// BACK-121 (VIE-03): the read-only Code Review Room, on fixtures only (owner decision 2026-11-28, BACK-119 comment 19266).
// It answers one question (BACK-119 preflight §5) from the synthetic `GET /portfolio/:projectId` body: which pull requests are
// open, which are drafts, how long each has gone without an update, and whether the list is complete as of the read.
// EN and AR, the ok / stale / down source states (review seed ?github=stale|error), keyboard selection, a narrow viewport,
// every persona, and axe. Nothing is requested; checks and reviews show the counts the read gave (BACK-143), and diff, commits and author stay "not read".
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { BANNED, LANGS, PERSONAS, expectSoundLayout, openRoute } from './helpers';

const SRC_A = '00000000-0000-4000-8000-0000000000b1';
const SRC_B = '00000000-0000-4000-8000-0000000000b2';
const PR_ROUTE = `/review/${SRC_A}/12`;

const T = {
  en: { h1: 'Code Review Room', demo: 'Demo data', notRead: 'Not read', exact: 'Whole list', lowerBound: 'At least', unavailable: 'Unavailable', pick: 'Pick a pull request', checksSummary: '3 passed, 1 pending, 1 skipped or neutral', reviewsSummary: '1 approved, 1 comment only', refused: 'Not read: the source refused this read', noReviews: 'No reviews submitted' },
  ar: { h1: 'غرفة مراجعة الشيفرة', demo: 'بيانات تجريبية', notRead: 'غير مقروء', exact: 'القائمة كاملة', lowerBound: 'على الأقل', unavailable: 'غير متاحة', pick: 'اختر طلب دمج', checksSummary: '3 ناجح، 1 قيد التنفيذ، 1 متجاوَز أو محايد', reviewsSummary: '1 موافقة، 1 تعليق فقط', refused: 'غير مقروء: رفض المصدر هذه القراءة', noReviews: 'لم تُقدَّم أي مراجعة' },
} as const;

const room = (page: Page) => page.getByTestId('review-room');
const inspector = (page: Page) => page.getByTestId('review-inspector');
const rows = (page: Page) => room(page).locator('[data-testid="review-pr"]');

for (const lang of LANGS) {
  const t = T[lang];

  test(`review room ${lang}: answers the question for every pull request, labelled as demo data`, async ({ page }) => {
    const errors = await openRoute(page, '/review', { lang });
    await expect(page.locator('h1')).toHaveText(t.h1);
    await expect(page.getByTestId('review-demo')).toContainText(t.demo);
    await expectSoundLayout(page, lang);
    // Two repositories: the first list is whole (2), the second a lower bound (at least 20), and each says so in words.
    await expect(room(page).locator('[data-testid="review-source"]')).toHaveCount(2);
    await expect(room(page).locator(`[data-source="${SRC_A}"] [data-complete]`)).toHaveAttribute('data-complete', 'exact');
    await expect(room(page).locator(`[data-source="${SRC_A}"] [data-complete]`)).toContainText(t.exact);
    await expect(room(page).locator(`[data-source="${SRC_B}"] [data-complete]`)).toHaveAttribute('data-complete', 'atLeast');
    await expect(room(page).locator(`[data-source="${SRC_B}"] [data-complete]`)).toContainText(t.lowerBound);
    await expect(rows(page)).toHaveCount(22);
    // Every row says whether it is a draft and how long since its last update, in words.
    for (const attr of ['data-draft', 'data-idle']) {
      const values = await rows(page).evaluateAll((els, a) => els.map((e) => e.getAttribute(a)), attr);
      expect(values.every((v) => v !== null && v !== ''), attr).toBe(true);
    }
    // Nothing is selected yet: the inspector says so, never blank.
    await expect(inspector(page).locator('.state-block')).toContainText(t.pick);
    // Demo data is never followable, and nothing anywhere claims healthy.
    await expect(page.locator('main a[href^="http"], main [data-health="healthy"]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test(`review room ${lang}: keyboard selection opens the inspector with the BACK-181 evidence and the unobserved fields`, async ({ page }) => {
    const errors = await openRoute(page, '/review', { lang });
    const first = rows(page).first().locator('a');
    await first.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`#/review/${SRC_A}/12$`));
    await expect(first).toHaveAttribute('aria-current', 'true');
    const verdict = inspector(page).locator('[data-verdict]');
    await expect(verdict).toHaveCount(1);
    await expect(verdict.locator('[data-health]')).toHaveAttribute('data-health', 'unknown');
    await expect(verdict.locator('[data-dim="source"] dd')).toHaveText('GitHub');
    await expect(verdict.locator('[data-dim="freshness"]')).toHaveClass(/fresh-current/);
    // Diff, commits and author are not in the evidence: each is said as not read, never guessed.
    const missing = inspector(page).locator('[data-unobserved]');
    await expect(missing).toHaveCount(3);
    for (const text of await missing.locator('dd').allTextContents()) expect(text).toBe(t.notRead);
    // BACK-143: PR 12 has check runs (one pending, one skipped: not "all passed") and reviews; counts only, the verdict stays unknown.
    await expect(inspector(page).locator('[data-checks="read"]')).toContainText(t.checksSummary);
    await expect(inspector(page).locator('[data-reviews="read"]')).toContainText(t.reviewsSummary);
    await expect(inspector(page).locator('[data-health]')).toHaveAttribute('data-health', 'unknown');
    await expect(inspector(page).locator('[data-record]')).toHaveAttribute('data-record', 'observed');
    expect(errors).toEqual([]);
  });

  test(`review room ${lang}: a refused check read says why, and a pull request with no record says plain not read (BACK-143)`, async ({ page }) => {
    const errors = await openRoute(page, `/review/${SRC_A}/14`, { lang });
    await expect(inspector(page).locator('[data-checks="not_read"]')).toContainText(t.notRead);
    await expect(inspector(page).locator('[data-checks="not_read"]')).toHaveText(t.refused);
    await expect(inspector(page).locator('[data-reviews="read"]')).toContainText(t.noReviews);
    await expect(page.locator('main [data-health="healthy"]')).toHaveCount(0);
    const other = await openRoute(page, `/review/${SRC_B}/1`, { lang });
    await expect(inspector(page).locator('[data-checks="not_read"]')).toHaveText(t.notRead);
    await expect(inspector(page).locator('[data-reviews="not_read"]')).toHaveText(t.notRead);
    expect([...errors, ...other]).toEqual([]);
  });

  test(`review room ${lang} stale (?github=stale): every repository stale, every verdict unknown, never healthy`, async ({ page }) => {
    const errors = await openRoute(page, PR_ROUTE, { lang, github: 'stale' });
    await expect(room(page).locator('[data-testid="review-source"][data-read="stale"]')).toHaveCount(2);
    await expect(rows(page)).toHaveCount(22);
    await expect(inspector(page).locator('[data-dim="freshness"]')).toHaveClass(/fresh-stale/);
    await expect(inspector(page).locator('[data-health]')).toHaveAttribute('data-health', 'unknown');
    await expect(page.locator('main [data-health="healthy"], main [data-read="current"]')).toHaveCount(0);
    // BACK-143: counts from a stale read are not shown as current ones.
    await expect(inspector(page).locator('[data-checks="not_read"]')).toHaveText(t.notRead);
    await expect(inspector(page).locator('[data-reviews="not_read"]')).toHaveText(t.notRead);
    expect(errors).toEqual([]);
  });

  test(`review room ${lang} down (?github=error): repositories unavailable with the reason, nothing listed, counts not read`, async ({ page }) => {
    const errors = await openRoute(page, PR_ROUTE, { lang, github: 'error' });
    await expect(room(page).locator('[data-testid="review-source"][data-read="unavailable"]')).toHaveCount(2);
    await expect(room(page).locator('[data-testid="review-source"]').first()).toContainText(t.unavailable);
    await expect(rows(page)).toHaveCount(0);
    for (const c of await room(page).locator('[data-complete]').allTextContents()) expect(c).toContain(t.notRead);
    // The selected pull request is not in the latest read: said in words, never shown from an older read.
    await expect(inspector(page).locator('.state-block[data-state="unknown"]')).toHaveCount(1);
    await expect(page.locator('main [data-health]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test(`review room ${lang} narrow (375): list and inspector stack, no horizontal scroll`, async ({ page }) => {
    await openRoute(page, PR_ROUTE, { lang, width: 375 });
    await expectSoundLayout(page, lang);
    await expect(inspector(page).locator('[data-verdict]')).toBeVisible();
  });

  for (const route of ['/review', PR_ROUTE]) {
    test(`review room ${lang} ${route}: axe finds no WCAG A/AA violation`, async ({ page }) => {
      await openRoute(page, route, { lang });
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    });
  }
}

for (const persona of PERSONAS) {
  test(`review room ${persona}: no raw demo id or inert host, nothing healthy`, async ({ page }) => {
    await openRoute(page, PR_ROUTE, { persona });
    const text = await page.locator('main').innerText();
    for (const b of BANNED) expect(text, b).not.toContain(b);
    await expect(page.locator('main [data-health="healthy"]')).toHaveCount(0);
  });
}

test('review room: an unknown pull request is said in words; the Portfolio links to the room', async ({ page }) => {
  await openRoute(page, `/review/${SRC_A}/999`);
  await expect(inspector(page).locator('.state-block[data-state="unknown"]')).toHaveCount(1);
  await openRoute(page, '/portfolio');
  await page.locator('main a[href="#/review"]').click();
  await expect(page.locator('h1')).toHaveText(T.en.h1);
});

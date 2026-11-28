// BACK-182 (DIFF-02): the fixture correlation scenario renders end to end in the Investigation Room, EN and AR: a deploy, then an
// error spike, then a ticket, across GitHub, Sentry and Jira. Confirmed link, hypothesis that looks different, and Sentry down
// shown as unknown, with no confirmed link and no health word. The rule itself is unit-tested in src/view/correlation.test.ts.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { INVESTIGATION } from '../src/i18n/screens/investigation';
import { LANGS, PERSONAS, openRoute } from './helpers';

const open = (page: Page, lang: string, persona = 'owner', width?: number) =>
  openRoute(page, '/investigation/INV-DEMO-7', { lang, persona, ...(width ? { width } : {}) });
const plain = (s: string) => s.replace(/[{}]/g, '');
const linkStates = (c: Locator) => c.locator('[data-link]').evaluateAll((els) => els.map((e) => e.getAttribute('data-link-state')));

for (const lang of LANGS) {
  const k = INVESTIGATION[lang].correlation;

  test(`correlation ${lang}: the scenario renders as fixture data, deploy then error then ticket, in three cases`, async ({ page }) => {
    const errors = await open(page, lang);
    const panel = page.getByTestId('correlation');
    await expect(panel.locator('h2')).toHaveText(k.title);
    await expect(panel.getByTestId('correlation-fixture')).toHaveText(k.fixture);
    await expect(panel.locator('[data-case]')).toHaveCount(3);
    for (const key of ['confirmed', 'hypothesis', 'down'] as const) {
      const c = panel.locator(`[data-case="${key}"]`);
      await expect(c.locator('h3')).toHaveText(plain(k.cases[key]));
      await expect(c.locator('[data-step]')).toHaveText([plain(k.steps.deploy), plain(k.steps.error), plain(k.steps.ticket)].map((s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))));
      // Every step names its source, in a left-to-right isolate.
      await expect(c.locator('[data-step] .corr-status bdi:first-child')).toHaveText(['GitHub', 'Sentry', 'Jira']);
    }
    expect(errors).toEqual([]);
  });

  test(`correlation ${lang}: case 1 every source agrees, so both links and the chain are confirmed`, async ({ page }) => {
    await open(page, lang);
    const c = page.locator('[data-case="confirmed"]');
    expect(await linkStates(c)).toEqual(['correlated', 'correlated']);
    await expect(c.locator('[data-link] .corr-link-state')).toHaveText([k.linkState.correlated, k.linkState.correlated]);
    await expect(c.locator('[data-chain-state]')).toHaveAttribute('data-chain-state', 'correlated');
    expect(await c.locator('[data-step]').evaluateAll((els) => els.map((e) => e.getAttribute('data-label')))).toEqual(['observed', 'observed', 'observed']);
    await expect(c.locator('[data-link="deploy-error"]')).toContainText(plain(k.rules['deploy-error']));
  });

  test(`correlation ${lang}: case 2 the inferred link is a hypothesis and looks different from a confirmed one`, async ({ page }) => {
    await open(page, lang);
    const c = page.locator('[data-case="hypothesis"]');
    expect(await linkStates(c)).toEqual(['hypothesis', 'correlated']);
    const hyp = c.locator('[data-link="deploy-error"]');
    await expect(hyp.locator('.corr-link-state')).toHaveText(k.linkState.hypothesis);
    await expect(hyp.locator('[data-truth]')).toHaveAttribute('data-truth', 'hypothesis');
    await expect(hyp).toContainText(plain(k.noRule['deploy-error']));
    await expect(c.locator('[data-chain-state]')).toHaveAttribute('data-chain-state', 'hypothesis');
    // Visibly different: the line style and the chip differ from the confirmed link beside it, not only the words.
    const style = (l: Locator) => l.evaluate((e) => {
      const s = getComputedStyle(e);
      const chip = getComputedStyle(e.querySelector('[data-truth]')!);
      return { line: s.borderInlineStartStyle, color: s.borderInlineStartColor, chip: `${chip.borderStyle} ${chip.color}` };
    });
    const [h, ok] = [await style(hyp), await style(c.locator('[data-link="error-ticket"]'))];
    expect(h.line).toBe('dashed');
    expect(ok.line).toBe('solid');
    expect(h.color).not.toBe(ok.color);
    expect(h.chip).not.toBe(ok.chip);
  });

  test(`correlation ${lang}: case 3 Sentry down is unknown, never healthy, and no link is claimed`, async ({ page }) => {
    await open(page, lang);
    const c = page.locator('[data-case="down"]');
    expect(await linkStates(c)).toEqual(['unknown', 'unknown']);
    await expect(c.locator('[data-step="error"]')).toHaveAttribute('data-label', 'unknown');
    await expect(c.locator('[data-step="error"] [data-truth]')).toHaveAttribute('data-truth', 'unknown');
    await expect(c.locator('[data-step="error"]')).toContainText(lang === 'ar' ? 'غير متاح' : 'unavailable');
    await expect(c.locator('[data-link] .corr-link-state')).toHaveText([k.linkState.unknown, k.linkState.unknown]);
    await expect(c.locator('[data-chain-state]')).toHaveAttribute('data-chain-state', 'unknown');
    // Regression (BACK-182): a down source must never stand behind a confirmed link, in any form.
    await expect(c.locator('[data-link-state="correlated"], [data-chain-state="correlated"], [data-truth="correlated"]')).toHaveCount(0);
    await expect(c).not.toContainText(k.linkState.correlated);
    // A link is not a health reading: no health verdict anywhere in the panel, and never the healthy word.
    await expect(page.locator('[data-testid="correlation"] [data-health]')).toHaveCount(0);
    expect(await page.getByTestId('correlation').innerText()).not.toMatch(/healthy|سليم/i);
  });
}

// Every persona keeps the three states apart; Nontechnical gets plain truth words but the same states.
for (const persona of PERSONAS) {
  test(`correlation ar/${persona}: same three states for every persona, RTL, no overflow at 375 px`, async ({ page }) => {
    await open(page, 'ar', persona, 375);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    for (const [key, want] of [['confirmed', ['correlated', 'correlated']], ['hypothesis', ['hypothesis', 'correlated']], ['down', ['unknown', 'unknown']]] as const) {
      expect(await linkStates(page.locator(`[data-case="${key}"]`))).toEqual(want);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

// BACK-230 item 2b: the immersive Living City, an opt-in WebGL2 enhancement of the list (default build: the committed fixture, no request).
// Proves: the default fetches no WebGL chunk and draws no canvas; the scene draws exactly the facts of the kinds it shows (AJ-02, the
// same cityFacts() strings the list carries); selection is shared by the scene, the Inspector and the list; the view switch is
// reversible; where WebGL2 is missing the list is still the whole screen; WCAG A/AA via axe in EN and AR.
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { WORLD } from '../src/fixture/world';
import { cityFacts, cityViewFromWorld } from '../src/view/cityView';
import { SCENE_FACT_KINDS } from '../src/view/cityScene';
import { LANGS, expectSoundLayout, openRoute } from './helpers';

const city = cityViewFromWorld(WORLD);
const facts = cityFacts(city);
const sceneFacts = facts.filter((f) => SCENE_FACT_KINDS.test(f));
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const listFacts = (page: import('@playwright/test').Page) => page.locator('[data-fact]').evaluateAll((els) => els.map((e) => e.getAttribute('data-fact')));

test('default /city keeps the list and fetches zero WebGL chunk', async ({ page }) => {
  const webgl: string[] = [];
  page.on('request', (req) => { if (/CityWebglCanvas|three/i.test(req.url())) webgl.push(req.url()); });
  const errors = await openRoute(page, '/city', { lang: 'en', persona: 'owner' });
  await expect(page.getByTestId('city-list')).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.getByTestId('city-scene')).toHaveCount(0);
  await expect(page.getByTestId('city-view-switch').getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
  expect(webgl).toEqual([]);
  expect(errors).toEqual([]);
});

for (const lang of LANGS) {
  test(`city ${lang} ?scene=webgl2: draws the scene or says why not, parity with the list, shared selection, axe`, async ({ page }) => {
    const errors = await openRoute(page, '/city', { lang, persona: 'owner', scene: 'webgl2' });
    await expectSoundLayout(page, lang);
    const stage = page.getByTestId('city-scene-stage');
    const fallback = page.getByTestId('city-scene-fallback');
    // Either WebGL2 mounted or an honest fallback note: never blank, and the list is there either way.
    await expect(stage.or(fallback)).toBeVisible();
    await expect(page.getByTestId('city-list')).toBeVisible();
    expect(await listFacts(page)).toEqual(facts);

    if (await stage.isVisible()) {
      await expect(stage.locator('canvas')).toHaveCount(1);
      await expect(stage).toHaveAttribute('data-buildings', String(WORLD.projects.length));
      // AJ-02: the scene draws exactly the facts of the kinds it shows, in the list's order.
      expect((await stage.getAttribute('data-scene-facts'))!.split('\n')).toEqual(sceneFacts);
      const labels = page.getByTestId('city-scene-label');
      await expect(labels).toHaveCount(WORLD.projects.length);
      await expect(page.getByTestId('city-inspector-none')).toBeVisible();
      // Selecting a building: label pressed, Inspector names it, the list marks the same building.
      await labels.nth(1).click();
      const picked = city.buildings[1]!;
      await expect(labels.nth(1)).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('city-inspector-name')).toHaveText(picked.name);
      await expect(page.getByTestId(`city-building-${picked.id}`)).toHaveAttribute('aria-current', 'true');
      await expect(page.getByTestId('city-elevation')).toHaveAttribute('data-floors', String(picked.floors.length));
      // The Inspector's district is Unknown in words, and no health is drawn anywhere.
      await expect(page.getByTestId('city-inspector').locator('[data-unknown]')).toHaveText(lang === 'ar' ? 'غير معروف' : 'Unknown');
      await expect(page.locator('[data-health], .triad')).toHaveCount(0);
      expect(await listFacts(page)).toEqual(facts);
      // Escape clears the selection.
      await labels.nth(1).focus();
      await page.keyboard.press('Escape');
      await expect(labels.nth(1)).toHaveAttribute('aria-pressed', 'false');
      await expect(page.getByTestId('city-inspector-none')).toBeVisible();
      await labels.nth(0).click();
    }

    const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('the view switch is reversible, keeps the selection and the other query parameters, and the keyboard moves between buildings', async ({ page }) => {
  await openRoute(page, '/city', { lang: 'en', persona: 'owner' });
  const sw = page.getByTestId('city-view-switch');
  await sw.getByRole('button', { name: 'City' }).click();
  await expect(sw.getByRole('button', { name: 'City' })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => new URLSearchParams(window.location.search).get('scene'))).toBe('webgl2');
  expect(await page.evaluate(() => new URLSearchParams(window.location.search).get('persona'))).toBe('owner');
  const stage = page.getByTestId('city-scene-stage');
  if (await stage.isVisible()) {
    const labels = page.getByTestId('city-scene-label');
    await labels.nth(0).focus();
    await page.keyboard.press('ArrowRight');
    await expect(labels.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(labels.nth(0)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(labels.nth(0)).toHaveAttribute('aria-pressed', 'true');
    // Back to the list and again to the scene: the selection is still there.
    await sw.getByRole('button', { name: 'List' }).click();
    await expect(page.getByTestId('city-scene')).toHaveCount(0);
    await expect(page.locator('canvas')).toHaveCount(0);
    expect(await page.evaluate(() => new URLSearchParams(window.location.search).has('scene'))).toBe(false);
    await sw.getByRole('button', { name: 'City' }).click();
    await expect(page.getByTestId('city-scene-label').nth(0)).toHaveAttribute('aria-pressed', 'true');
  }
});

test('prefers-reduced-motion: the scene is static, so it is still drawn and nothing is switched off', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = await openRoute(page, '/city', { lang: 'en', persona: 'owner', scene: 'webgl2' });
  await expect(page.getByTestId('city-scene-stage').or(page.getByTestId('city-scene-fallback'))).toBeVisible();
  await expect(page.getByTestId('city-scene-fallback').and(page.locator('[data-reason="reduced-motion"]'))).toHaveCount(0);
  await expect(page.getByTestId('city-list')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a browser without WebGL2 gets the list and a note, never a blank scene', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return type === 'webgl2' ? null : (original as (...a: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  const errors = await openRoute(page, '/city', { lang: 'en', persona: 'owner', scene: 'webgl2' });
  await expect(page.getByTestId('city-scene-fallback')).toHaveAttribute('data-reason', 'unsupported');
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.getByTestId('city-list')).toBeVisible();
  expect(await listFacts(page)).toEqual(facts);
  expect(errors).toEqual([]);
});

for (const width of [320, 768, 1440]) {
  test(`scene at ${width}px: nothing overflows sideways, EN and AR`, async ({ page }) => {
    for (const lang of LANGS) {
      await openRoute(page, '/city', { lang, persona: 'owner', width, scene: 'webgl2' });
      await expect(page.getByTestId('city-list')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    }
  });
}

// 2b visual refinement: labels never collide (the critique measured an 8 px overlap at 390 px) and stay inside the stage, and the
// Inspector names the selected building once, large, instead of an "Identity" row beside an eyebrow.
for (const width of [320, 390, 1440]) {
  for (const lang of LANGS) {
    test(`scene labels do not overlap and stay inside the stage at ${width}px, ${lang}`, async ({ page }) => {
      await openRoute(page, '/city', { lang, persona: 'owner', width, scene: 'webgl2' });
      const stage = page.getByTestId('city-scene-stage');
      if (!(await stage.isVisible())) return;
      const labels = page.getByTestId('city-scene-label');
      await expect(labels).toHaveCount(WORLD.projects.length);
      await expect(stage).toHaveAttribute('data-ready', 'true');
      const s = (await stage.boundingBox())!;
      await expect.poll(async () => {
        const boxes = await labels.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; }));
        const inside = boxes.every((b) => b.l >= s.x - 0.5 && b.r <= s.x + s.width + 0.5 && b.t >= s.y - 0.5 && b.b <= s.y + s.height + 0.5);
        const apart = boxes.every((a, i) => boxes.every((c, j) => i === j || a.r <= c.l || c.r <= a.l || a.b <= c.t || c.b <= a.t));
        return inside && apart;
      }).toBe(true);
    });
  }
}

test('the Inspector names the selected building once', async ({ page }) => {
  await openRoute(page, '/city', { lang: 'en', persona: 'owner', scene: 'webgl2' });
  const labels = page.getByTestId('city-scene-label');
  if (!(await page.getByTestId('city-scene-stage').isVisible())) return;
  await labels.nth(1).click();
  const picked = city.buildings[1]!;
  const inspector = page.getByTestId('city-inspector');
  await expect(page.getByTestId('city-inspector-name')).toHaveText(picked.name);
  await expect(inspector.getByText(picked.name, { exact: true })).toHaveCount(1);
});

test('toggling the language in place re-places the labels: still no overlap and inside the stage', async ({ page }) => {
  await openRoute(page, '/city', { lang: 'en', persona: 'owner', width: 390, scene: 'webgl2' });
  const stage = page.getByTestId('city-scene-stage');
  if (!(await stage.isVisible())) return;
  const labels = page.getByTestId('city-scene-label');
  await expect(stage).toHaveAttribute('data-ready', 'true');
  await page.getByRole('button', { name: 'عربي' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const s = (await stage.boundingBox())!;
  await expect.poll(async () => {
    const boxes = await labels.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; }));
    const inside = boxes.every((b) => b.l >= s.x - 0.5 && b.r <= s.x + s.width + 0.5 && b.t >= s.y - 0.5 && b.b <= s.y + s.height + 0.5);
    const apart = boxes.every((a, i) => boxes.every((c, j) => i === j || a.r <= c.l || c.r <= a.l || a.b <= c.t || c.b <= a.t));
    return inside && apart;
  }).toBe(true);
  // Every leader line still ends on its label's bottom edge.
  const ends = await page.evaluate(() => {
    const labelBoxes = [...document.querySelectorAll('[data-testid=city-scene-label]')].map((e) => e.getBoundingClientRect());
    const stageBox = document.querySelector('[data-testid=city-scene-stage]')!.getBoundingClientRect();
    return [...document.querySelectorAll('.city-leaders line')].map((l) => {
      const x = stageBox.left + Number(l.getAttribute('x2'));
      const y = stageBox.top + Number(l.getAttribute('y2'));
      return labelBoxes.some((r) => x >= r.left - 1 && x <= r.right + 1 && Math.abs(y - r.bottom) <= 1.5);
    });
  });
  expect(ends).toHaveLength(WORLD.projects.length);
  expect(ends.every(Boolean)).toBe(true);
});

test('the default List view keeps the standard panel; only the scene view uses the unframed city panel', async ({ page }) => {
  await openRoute(page, '/city', { lang: 'en', persona: 'owner' });
  await expect(page.getByTestId('city')).not.toHaveClass(/city-panel/);
  const sw = page.getByTestId('city-view-switch');
  await sw.getByRole('button', { name: 'City' }).click();
  if (await page.getByTestId('city-scene').isVisible()) await expect(page.getByTestId('city')).toHaveClass(/city-panel/);
  await sw.getByRole('button', { name: 'List' }).click();
  await expect(page.getByTestId('city')).not.toHaveClass(/city-panel/);
});

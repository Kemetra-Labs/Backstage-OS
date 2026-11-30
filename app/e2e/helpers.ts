// Shared setup for the Kawalys screen specs. Every spec used to carry its own copy of these constants and of the
// page loader; keeping one copy means a change to the matrix or the redaction list is made once.
import { expect, type Page } from '@playwright/test';

export const WIDTHS = [320, 375, 768, 1440] as const;
export const LANGS = ['en', 'ar'] as const;
export const PERSONAS = ['owner', 'technical', 'nontechnical'] as const;

/** Strings that must never reach any persona's screen (raw CI/PR ids, assertion text, inert demo hosts). */
export const BANNED = ['integration-tests', '#DEMO-4471', 'PR #DEMO-88', 'AssertionError', 'example.invalid', 'DEMO-4468', 'DEMO-5120', 'DEMO-311'];

export interface LoadQuery {
  lang?: string; persona?: string; width?: number; /** BACK-82: ?renderer=flow opts into the React Flow map. */ renderer?: string;
  /** BACK-62: ?github=<form> forces a connector failure form on the Portfolio GitHub reads panel (BACK-121: and `stale`, on the Code Review Room too). */ github?: string;
  /** BACK-123: ?scene=webgl2 opts into the reversible WebGL2 Code Review Room scene. */ scene?: string;
  /** SIM-02: ?sim=factory opts into the simulated Software Factory Delivery Bay walkthrough. */ sim?: string;
}

/**
 * Opens a hash route with the viewport and query set, and resolves once the h1 is visible.
 * Returns the console and page errors collected from the moment the page was created, so a spec can assert on them.
 */
export async function openRoute(page: Page, route: string, q: LoadQuery = {}) {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  // Offline runs: answer Google Fonts with empty CSS. Aborting instead makes Chromium log ERR_FAILED to the console.
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.setViewportSize({ width: q.width ?? 1280, height: 900 });
  const params = new URLSearchParams();
  if (q.lang) params.set('lang', q.lang);
  if (q.persona) params.set('persona', q.persona);
  if (q.renderer) params.set('renderer', q.renderer);
  if (q.github) params.set('github', q.github);
  if (q.scene) params.set('scene', q.scene);
  if (q.sim) params.set('sim', q.sim);
  await page.goto(`/?${params.toString()}#${route}`);
  await expect(page.locator('h1')).toBeVisible();
  return errors;
}

/** The common layout contract of a screen: text direction, no horizontal overflow, one h1 and headings that never skip a level. */
export async function expectSoundLayout(page: Page, lang: string) {
  await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await expect(page.locator('h1')).toHaveCount(1);
  const levels = await page.evaluate(() => [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => Number(h.tagName[1])));
  levels.reduce((prev, cur) => { expect(cur).toBeLessThanOrEqual(prev + 1); return cur; }, 1);
}

/** Every request the page makes, from now on (call before opening the route). */
export function recordRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  return requests;
}

/** The page asked nothing of another origin and nothing of the server API (a fixture-only, read-only view). */
export function expectNoRequestBeyondApp(page: Page, requests: readonly string[]): void {
  const origin = new URL(page.url()).origin;
  expect(requests.filter((u) => !u.startsWith(origin) && !u.startsWith('data:'))).toEqual([]);
  expect(requests.filter((u) => u.includes('/api/'))).toEqual([]);
}

/** A read-only view: no button, field, select or switch in main. */
export async function expectNoControlsInMain(page: Page): Promise<void> {
  await expect(page.locator('main button, main input, main select, main textarea, main [role="switch"]')).toHaveCount(0);
}

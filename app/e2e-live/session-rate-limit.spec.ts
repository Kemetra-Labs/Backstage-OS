// BACK-224: a rate-limited first session check (429 on GET /api/auth/me) must end in a clear, recoverable state, never an endless
// "checking". Real BFF on a disposable Postgres (see playwright.live.config.ts); the 429 is injected in the browser, because the
// server's own limiter is not worth tripping. The owner has a valid cookie the whole time: only the first answer is withheld.
import { expect, test, type Page } from '@playwright/test';
import { SHELL } from '../src/i18n/shell';
import { openLive, signIn } from './helpers';

const ME = '**/api/auth/me';

/** Signs in, then reloads with GET /api/auth/me answering 429; returns the /api requests made after the reload started. */
async function reloadRateLimited(page: Page, lang?: string): Promise<string[]> {
  await openLive(page, '/portfolio', lang ? { lang } : {});
  expect(await signIn(page)).toBe(200);
  await page.route(ME, (r) => r.fulfill({ status: 429, contentType: 'application/json', body: '' }));
  const requests: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) requests.push(`${r.method()} ${u.pathname}`); });
  await page.reload();
  await expect(page.getByTestId('session-bar')).toHaveAttribute('data-session', 'rateLimited');
  return requests;
}

test('a 429 on the first check says so, reads nothing, and Check again recovers by keyboard with focus kept', async ({ page }) => {
  const requests = await reloadRateLimited(page);
  const bar = page.getByTestId('session-bar');
  await expect(bar).not.toHaveAttribute('data-locked', 'true'); // nobody was verified: nothing protected to lock
  await expect(bar).toContainText(SHELL.en.live.session.rateLimited.title);
  await expect(bar).not.toContainText('Signed in as the owner');
  await expect(bar.locator('[aria-busy="true"]')).toHaveCount(0); // not an endless spinner
  // The panels say it in words too, and no panel read was made: the only request is the one that was refused.
  await expect(page.locator('body')).toContainText(SHELL.en.live.states.rate_limited.title);
  await page.waitForTimeout(500);
  expect(requests).toEqual(['GET /api/auth/me']);

  // Explicit retry, by keyboard. No automatic retry happened above.
  await page.unroute(ME);
  const again = bar.getByRole('button', { name: SHELL.en.live.session.checkAgain });
  await again.focus();
  await page.keyboard.press('Enter');
  await expect(bar).toHaveAttribute('data-session', 'signedIn');
  expect(await page.evaluate(() => document.querySelector('[data-testid="session-bar"]')?.contains(document.activeElement) ?? false)).toBe(true);
  await expect(page.locator('body')).not.toContainText(SHELL.en.live.states.rate_limited.title);
  expect(requests.filter((r) => r === 'GET /api/auth/me')).toHaveLength(2);
});

test('the same state in Arabic: copy, direction and the Check again button', async ({ page }) => {
  await reloadRateLimited(page, 'ar');
  const bar = page.getByTestId('session-bar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(bar).toContainText(SHELL.ar.live.session.rateLimited.title);
  await expect(bar).toContainText('طلب الخادم الإبطاء');
  await expect(bar.getByRole('button', { name: SHELL.ar.live.session.checkAgain })).toBeVisible();
  await expect(page.locator('body')).toContainText(SHELL.ar.live.states.rate_limited.title);
});

test('a rate limit after the owner was verified keeps the session: no lock, no state change', async ({ page }) => {
  // The store's 60 s return-check floor runs on performance.now: move it with window.__skew instead of waiting a minute, so the
  // return check really is sent (without this the 429 below would never be hit and the test would prove nothing).
  await page.addInitScript(() => {
    const real = performance.now.bind(performance);
    (window as unknown as { __skew: number }).__skew = 0;
    performance.now = () => real() + (window as unknown as { __skew: number }).__skew;
  });
  await openLive(page, '/portfolio');
  expect(await signIn(page)).toBe(200);
  await page.reload();
  const bar = page.getByTestId('session-bar');
  await expect(bar).toHaveAttribute('data-session', 'signedIn');
  let limited = 0;
  await page.route('**/api/auth/session-state', (r) => { limited += 1; return r.fulfill({ status: 429, contentType: 'application/json', body: '' }); });
  await page.evaluate(() => {
    (window as unknown as { __skew: number }).__skew += 61_000;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => limited).toBe(1); // the 429 was served: the store really asked and got no answer
  await expect(bar).toHaveAttribute('data-session', 'signedIn');
  await expect(bar).not.toHaveAttribute('data-locked', 'true');
});

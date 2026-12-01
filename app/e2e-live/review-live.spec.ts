// BACK-120 (VIE-02): live-mode Code Review Room read seam over GET /api/portfolio/:projectId.
// Stubs /api/auth/me, /api/portfolio and /api/portfolio/:projectId (same pattern as demo-separation.spec.ts) so all read,
// followable-link, 3D-scene and fail-closed states (signed out, empty portfolio, 502, 429) are verified with no database.
import { expect, test, type Page } from '@playwright/test';
import { openLive, unexpectedErrors } from './helpers';

const PID = '00000000-0000-4000-8000-00000000c001';
const SID = '00000000-0000-4000-8000-00000000c010';
const PR_URL = 'https://github.com/kemetra-labs/backstage-os/pull/42';

const projectPayload = {
  id: PID,
  key: 'backstage-os',
  name: 'Backstage OS',
  state: 'ok',
  sources: [{
    id: SID,
    provider: 'github',
    externalRef: 'kemetra-labs/backstage-os',
    state: 'ok',
    reason: null,
    lastReadAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    lists: { pullRequests: { state: 'ok', reason: null, count: 1, complete: true }, issues: { state: 'ok', reason: null, count: 0, complete: true } },
    items: [{
      evidenceId: '00000000-0000-4000-8000-00000000e042',
      kind: 'pull_request',
      number: 42,
      title: 'Consented PR observation',
      state: 'open',
      draft: false,
      updatedAt: new Date(Date.now() - 90 * 60_000).toISOString(),
      url: PR_URL,
    }],
  }],
};

const json = (status: number, body: unknown) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function stubReviewApi(page: Page, opts: { signedIn?: boolean; projects?: unknown[]; detailStatus?: number } = {}) {
  const { signedIn = true, projects = [{ id: PID }], detailStatus = 200 } = opts;
  await page.route('**/api/**', (r) => r.fulfill(json(404, { error: { code: 'not_found' } })));
  if (!signedIn) return;
  await page.route('**/api/auth/me', (r) => r.fulfill(json(200, { user: { id: 'owner-1', role: 'owner' } })));
  await page.route('**/api/portfolio', (r) => r.fulfill(json(200, { projects })));
  await page.route(`**/api/portfolio/${PID}`, (r) =>
    r.fulfill(detailStatus === 200 ? json(200, projectPayload) : json(detailStatus, { error: { code: 'failed' } })),
  );
}

test('live /review reads GET /api/portfolio/:id, marks server source, and shows followable PR link', async ({ page }) => {
  await stubReviewApi(page);
  await openLive(page, '/review');
  await expect(page.getByTestId('review-live')).toBeVisible();
  await expect(page.getByTestId('demo-mark')).toHaveCount(0);
  await expect(page.getByTestId('review-source')).toHaveAttribute('data-read', 'current');
  await page.getByTestId('review-pr').first().locator('a').click();

  const inspector = page.getByTestId('review-inspector');
  await expect(inspector.locator(`a[href="${PR_URL}"]`)).toBeVisible();
  await expect(inspector.locator('[data-health]')).toHaveAttribute('data-health', 'unknown');
  await expect(inspector.locator('[data-unobserved]')).toHaveCount(3);
  // BACK-143: this body carries no check or review record, so both are plainly not read (never "none found").
  await expect(inspector.locator('[data-checks="not_read"], [data-reviews="not_read"]')).toHaveCount(2);
  await expect(page.locator('main [data-health="healthy"]')).toHaveCount(0);
  expect(unexpectedErrors(page)).toEqual([]);
});

test('live ?project=<uuid>&scene=webgl2 queries detail directly and syncs 3D/Inspector', async ({ page }) => {
  let detailCalls = 0;
  let listCalls = 0;
  await stubReviewApi(page);
  page.on('request', (req) => {
    const p = new URL(req.url()).pathname;
    if (p === '/api/portfolio') listCalls += 1;
    if (p === `/api/portfolio/${PID}`) detailCalls += 1;
  });

  await openLive(page, `/review/${SID}/42`, { project: PID, scene: 'webgl2' });
  await expect(page.getByTestId('review-live')).toBeVisible();
  await expect(page.getByTestId('review-webgl-stage').or(page.getByTestId('review-webgl-fallback'))).toBeVisible();
  await expect(page.getByTestId('review-inspector').locator(`a[href="${PR_URL}"]`)).toBeVisible();
  expect(detailCalls).toBe(1);
  // Only TopBar's LiveSourceStrip may call /api/portfolio (at most once); ReviewRoom must not call it a second time.
  expect(listCalls).toBeLessThanOrEqual(1);
  expect(unexpectedErrors(page)).toEqual([]);
});

for (const failure of [
  { name: 'signed-out (404)', opts: { signedIn: false }, expectedState: 'not_found' },
  { name: 'no visible projects', opts: { projects: [] }, expectedState: 'notChosen' },
  { name: 'server unavailable (502)', opts: { detailStatus: 502 }, expectedState: 'unavailable' },
  { name: 'rate limited (429)', opts: { detailStatus: 429 }, expectedState: 'rate_limited' },
]) {
  test(`live /review fails closed on ${failure.name}`, async ({ page }) => {
    await stubReviewApi(page, failure.opts);
    await openLive(page, '/review', { project: failure.opts.detailStatus ? PID : undefined });
    await expect(page.getByTestId('live-state')).toHaveAttribute('data-live', failure.expectedState);
    await expect(page.getByTestId('review-pr')).toHaveCount(0);
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect(page.getByTestId('demo-mark')).toHaveCount(0);
    const expectedCode = failure.opts.detailStatus ? String(failure.opts.detailStatus) : null;
    const errors = unexpectedErrors(page).filter((e) => !expectedCode || !e.includes(expectedCode));
    expect(errors).toEqual([]);
  });
}

test('live firewall: ?sim=factory never renders simulated switch or walkthrough banner in VITE_KAWALYS_LIVE=1', async ({ page }) => {
  await stubReviewApi(page);
  await openLive(page, '/review', { project: PID, sim: 'factory' });
  await expect(page.getByTestId('review-live')).toBeVisible();
  await expect(page.getByTestId('review-sim-switch')).toHaveCount(0);
  await expect(page.getByTestId('sim-provenance-banner')).toHaveCount(0);
  await expect(page.getByTestId('sim-timeline')).toHaveCount(0);
  await expect(page.getByTestId('review-list')).toBeVisible();
  expect(unexpectedErrors(page)).toEqual([]);
});

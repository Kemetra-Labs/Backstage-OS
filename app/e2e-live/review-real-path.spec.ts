// BACK-120 (VIE-02): the Code Review Room over the REAL path, with nothing stubbed in the page: browser -> vite proxy -> BFF ->
// disposable Postgres -> grants -> GET /api/portfolio/:projectId. The pull requests were produced by the real GitHub observer
// over a scripted transport (server/test/e2e/serve-e2e.ts), so this proves the stored shape reaches the room and that the
// workspace boundary and revocation hold. It does not prove a real GitHub read: that needs the owner's separate repository,
// App and token approvals (BACK-52/131/128).
import { expect, test, type Page } from '@playwright/test';
import { openLive, readSeed, signIn, unexpectedErrors, OWNER_TOKEN } from './helpers';

const seed = readSeed() as ReturnType<typeof readSeed> & { prNumber: number; sourceId: string };
const hook = (action: 'revoke' | 'restore') => fetch(`http://127.0.0.1:8788/grants/${action}`, { method: 'POST' });

async function reviewWithSession(page: Page, query: { project?: string } = { project: seed.projectId }) {
  await openLive(page, '/review', query);
  await signIn(page, OWNER_TOKEN);
  await page.reload();
  await expect(page.locator('h1')).toBeVisible();
}

test.afterEach(async () => { await hook('restore'); });

test('the real server serves the observed PR into the room, source-linked, with unobserved fields Not read', async ({ page }) => {
  const calls: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) calls.push(`${r.method()} ${u.pathname}`); });
  await reviewWithSession(page);
  await expect(page.getByTestId('review-live')).toBeVisible();
  await expect(page.getByTestId('demo-mark')).toHaveCount(0);
  await expect(page.getByTestId('review-pr')).toHaveCount(1);
  await expect(page.getByTestId('review-list')).toContainText('Synthetic owner pull request');

  await page.getByTestId('review-pr').first().locator('a').click();
  const inspector = page.getByTestId('review-inspector');
  await expect(inspector.locator(`a[href="https://github.com/example-org/demo-storefront/pull/${seed.prNumber}"]`)).toBeVisible();
  await expect(inspector.locator('[data-health]')).toHaveAttribute('data-health', 'unknown');
  await expect(inspector.locator('[data-unobserved]')).toHaveCount(3);
  // BACK-143: the observer's check-run and review reads reached the room as counts. Two passed is not "all passed": one is still
  // running and one was skipped. Neither the approval nor the passes make the verdict healthy.
  await expect(inspector.locator('[data-checks="read"]')).toContainText('2 passed, 1 pending, 1 skipped or neutral');
  await expect(inspector.locator('[data-reviews="read"]')).toContainText('1 approved, 1 requested changes');
  await expect(inspector.locator('[data-reviews="read"]')).toContainText('1 given on an older commit');
  await expect(page.locator('main [data-health="healthy"]')).toHaveCount(0);

  expect(calls.filter((c) => !c.startsWith('GET '))).toEqual(expect.not.arrayContaining([expect.stringMatching(/^(PUT|PATCH|DELETE) /)]));
  expect(calls).toContain(`GET /api/portfolio/${seed.projectId}`);
  expect(unexpectedErrors(page)).toEqual([]);
});

// LI-A01: the whole journey from the Portfolio. Each visible project has its own room link, which opens that project (not the
// first by key) and keeps the language; the foreign workspace's project gets no link; the PR's source link is the inspector's.
test('Portfolio -> Code Review Room -> inspector: the project link opens that project, keeps the language, and the foreign one has none', async ({ page }) => {
  await openLive(page, '/portfolio', { lang: 'ar' });
  await signIn(page, OWNER_TOKEN);
  await page.reload();
  await expect(page.getByTestId('portfolio-github')).toContainText(seed.projectName);
  await expect(page.getByTestId('portfolio-github').locator('a')).toHaveCount(0);
  await expect(page.getByTestId(`portfolio-review-project-${seed.foreign.projectId}`)).toHaveCount(0);
  await expect(page.getByTestId('portfolio-review-projects')).not.toContainText(seed.foreign.projectName);

  const link = page.getByTestId(`portfolio-review-project-${seed.projectId}`);
  await expect(link).toContainText(seed.projectName);
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`[?&]project=${seed.projectId}(&|#)`));
  await expect(page).toHaveURL(/[?&]lang=ar(&|#)/);
  await expect(page).toHaveURL(/#\/review$/);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByTestId('review-live')).toBeVisible();
  await expect(page.getByTestId('review-pr')).toHaveCount(1);

  await page.getByTestId('review-pr').first().locator('a').click();
  await expect(page.getByTestId('review-inspector').locator(`a[href="https://github.com/example-org/demo-storefront/pull/${seed.prNumber}"]`)).toBeVisible();
  await expect(page.locator('main [data-health="healthy"]')).toHaveCount(0);
  expect(unexpectedErrors(page)).toEqual([]);
});

test('after a revoke the Portfolio offers no room link for that project', async ({ page }) => {
  await openLive(page, '/portfolio');
  await signIn(page, OWNER_TOKEN);
  await page.reload();
  await expect(page.getByTestId(`portfolio-review-project-${seed.projectId}`)).toBeVisible();
  expect((await hook('revoke')).status).toBe(204);
  await page.reload();
  await expect(page.getByTestId('portfolio-github')).toBeVisible();
  await expect(page.getByTestId(`portfolio-review-project-${seed.projectId}`)).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('Synthetic owner pull request');
});

test('without ?project the room picks the owner\'s project and never the foreign workspace\'s PR', async ({ page }) => {
  await reviewWithSession(page, {});
  await expect(page.getByTestId('review-list')).toContainText('Synthetic owner pull request');
  await expect(page.locator('main')).not.toContainText('Synthetic foreign pull request');
  await expect(page.locator('main')).not.toContainText('foreign-org');
});

test('asking for the foreign project by id reads as unknown: no PR, no scene', async ({ page }) => {
  await reviewWithSession(page, { project: seed.foreign.projectId });
  await expect(page.getByTestId('live-state')).toHaveAttribute('data-live', 'not_found');
  await expect(page.getByTestId('review-pr')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('Synthetic foreign pull request');
  await expect(page.locator('canvas')).toHaveCount(0);
});

test('revoking the source grant makes the room fail closed, and it stays closed after a reload', async ({ page }) => {
  await reviewWithSession(page);
  await expect(page.getByTestId('review-pr')).toHaveCount(1);
  expect((await hook('revoke')).status).toBe(204);
  await page.reload();
  await expect(page.getByTestId('review-pr')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('Synthetic owner pull request');
  await expect(page.locator('main [data-health="healthy"]')).toHaveCount(0);
  // BACK-143: the check and review counts left with the grant.
  await expect(page.locator('[data-checks], [data-reviews]')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('2 passed');
});

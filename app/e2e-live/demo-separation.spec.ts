// BACK-49 (MVP-03), live-mode demo/live separation. In the live build no fixture-driven value may read as real: every fixture
// screen or panel carries a visible "Demo data" marker (EN and AR), the top-bar source strip shows only what the server has read
// (a source with no connection says "Not connected", never reachable, current or stale), and the real panels carry none.
//
// The API is stubbed in the page (`/api/auth/me`, `/api/portfolio` and `/api/portfolio/:id`; the LI-A06 Access tests add the two
// `/api/governance` reads; everything else 404) so the GitHub read states are exact
// (current, stale, unavailable, never read, nothing connected) and the file needs no database; the real-BFF suites in this folder
// cover the real answers. The stubbed portfolio body has the shape of the committed fixture that server/test/portfolio pins.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openLive } from './helpers';

type Row = { state: string; reason: string | null; lastReadAt: string | null };
const minutesAgo = (m: number): string => new Date(Date.now() - m * 60_000).toISOString();
const list = { state: 'ok', reason: null, count: 3, complete: true };
const source = (n: number, r: Row) => ({
  id: `00000000-0000-4000-8000-00000000c${n}0`, provider: 'github', externalRef: `kemetra-labs/repo-${n}`, ...r,
  lists: { pullRequests: list, issues: list }, items: [],
});
const portfolio = (rows: Row[]) => ({ projects: rows.length === 0 ? [] : [{ id: '00000000-0000-4000-8000-00000000c001', key: 'retail-tower', name: 'Retail Tower', state: 'ok', sources: rows.map((r, i) => source(i + 1, r)) }] });

const CURRENT: Row = { state: 'ok', reason: null, lastReadAt: minutesAgo(5) };
const STALE: Row = { state: 'ok', reason: null, lastReadAt: minutesAgo(300) };
const NEVER: Row = { state: 'unknown', reason: 'never_read', lastReadAt: null };
const FAILED: Row = { state: 'error', reason: 'network', lastReadAt: null };

const json = (status: number, body: unknown) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** Stubs the API; `rows` null means signed out (every read is 404, the server's one answer for it). */
async function stub(page: Page, rows: Row[] | null): Promise<void> {
  await page.route('**/api/**', (r) => r.fulfill(json(404, { error: { code: 'not_found' } })));
  if (rows === null) return;
  await page.route('**/api/auth/me', (r) => r.fulfill(json(200, { user: { id: 'owner-1', role: 'owner' } })));
  await page.route('**/api/portfolio', (r) => r.fulfill(json(200, portfolio(rows))));
  // The Code Review Room reads the same project by id (LI-A06), so the room and the strip see one answer.
  const project = portfolio(rows).projects[0];
  await page.route('**/api/portfolio/*', (r) => r.fulfill(project ? json(200, project) : json(404, { error: { code: 'not_found' } })));
}

const strip = (page: Page) => page.getByTestId('live-source-strip');
const chip = (page: Page, provider: string) => strip(page).locator(`li[data-provider="${provider}"]`);

const EN = { demo: 'Demo data · not live', notConnected: 'Not connected' };
const AR = { demo: 'بيانات تجريبية · ليست مباشرة', notConnected: 'غير متصل' };

// Screens that are fixture only: one note under the session bar says so.
const FIXTURE_ROUTES = ['/', '/map', '/project/RT', '/decisions', '/decisions/DEC-DEMO-3', '/agents', '/sources', '/evidence/E-1', '/investigation/INV-DEMO-7/replay'];

for (const route of FIXTURE_ROUTES) {
  test(`${route} says it is demo data`, async ({ page }) => {
    await stub(page, [CURRENT]);
    await openLive(page, route);
    const note = page.getByTestId('demo-note');
    await expect(note).toHaveCount(1);
    await expect(note).toBeVisible();
    await expect(note.getByTestId('demo-mark')).toHaveText(EN.demo);
    // The note is for the screen, so no panel repeats it.
    await expect(page.locator('main section.panel [data-testid="demo-mark"]')).toHaveCount(0);
  });
}

test('the access and shadow screens read the server and carry no demo marker', async ({ page }) => {
  await stub(page, [CURRENT]);
  for (const route of ['/access', '/shadow']) {
    await openLive(page, route);
    await expect(page.getByTestId('demo-note'), route).toHaveCount(0);
    await expect(page.getByTestId('demo-mark'), route).toHaveCount(0);
  }
});

test('Portfolio: the product and attention panels are demo data, the GitHub reads are live', async ({ page }) => {
  await stub(page, [CURRENT]);
  await openLive(page, '/portfolio');
  await expect(page.getByTestId('github-live')).toBeVisible();
  await expect(page.getByTestId('portfolio-github').getByTestId('demo-mark')).toHaveCount(0);
  await expect(page.getByTestId('portfolio-attention').getByTestId('demo-mark')).toHaveText(EN.demo);
  await expect(page.locator('main section.pf-products .panel').first().getByTestId('demo-mark')).toHaveText(EN.demo);
  // Every panel of the screen says which it is, exactly once: demo data, or read from the server.
  const marks = await page.locator('main section.panel').evaluateAll((els) => els.map((el) => el.querySelectorAll('[data-testid="demo-mark"], .live-mark').length));
  expect(marks.length).toBeGreaterThan(3);
  expect(marks.every((n) => n === 1), JSON.stringify(marks)).toBe(true);
});

test('Investigation Room: the room is demo data, the server records panel is live', async ({ page }) => {
  await stub(page, [CURRENT]);
  await openLive(page, '/investigation/INV-DEMO-7');
  await expect(page.getByTestId('demo-note')).toHaveCount(1);
  await expect(page.getByTestId('server-records-live')).toBeVisible();
  await expect(page.getByTestId('server-records').getByTestId('demo-mark')).toHaveCount(0);
  const marks = await page.locator('main section.panel').evaluateAll((els) => els.map((el) => el.querySelectorAll('[data-testid="demo-mark"], .live-mark').length));
  expect(marks.length).toBeGreaterThan(2);
  expect(marks.every((n) => n === 1), JSON.stringify(marks)).toBe(true);
});

test('the evidence drawer, which covers the room note, carries its own demo marker', async ({ page }) => {
  await stub(page, [CURRENT]);
  await openLive(page, '/investigation/INV-DEMO-7');
  await page.locator('.evidence-item button').first().click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toBeVisible();
  await expect(drawer.getByTestId('demo-mark')).toHaveText(EN.demo);
});

for (const persona of ['technical', 'nontechnical']) {
  test(`${persona}: every panel on Portfolio and the room is marked exactly once`, async ({ page }) => {
    await stub(page, [CURRENT]);
    for (const route of ['/portfolio', '/investigation/INV-DEMO-7']) {
      await openLive(page, route, { persona });
      const marks = await page.locator('main section.panel').evaluateAll((els) => els.map((el) => el.querySelectorAll('[data-testid="demo-mark"], .live-mark').length));
      expect(marks.length, route).toBeGreaterThan(2);
      expect(marks.every((n) => n === 1), `${route} ${JSON.stringify(marks)}`).toBe(true);
    }
  });
}

test('the sidebar project list is marked as demo data', async ({ page }) => {
  await stub(page, [CURRENT]);
  await openLive(page, '/portfolio');
  await expect(page.getByRole('navigation', { name: 'Main' }).locator('.side-projects .side-group')).toContainText('demo data');
});

// ---- The source strip ----------------------------------------------------------------------------------------------------

const NOT_GITHUB = ['jira', 'sentry', 'datadog', 'port'];

test('a source with no connection says Not connected, whatever the GitHub read says', async ({ page }) => {
  await stub(page, [CURRENT]);
  await openLive(page, '/');
  await expect(chip(page, 'github')).toContainText('Verified');
  for (const p of NOT_GITHUB) {
    const c = chip(page, p);
    await expect(c).toHaveAttribute('data-state', 'notApplicable');
    await expect(c).toContainText(EN.notConnected);
    await expect(c).not.toContainText(/reachable|current|stale|unavailable|not set up/i);
  }
  // Nothing from the fixture product: the strip no longer names Retail Tower OS or any fixture age.
  await expect(page.locator('.topbar')).not.toContainText('Retail Tower OS');
  await expect(page.locator('.topbar .sources')).not.toContainText(/\d+h|\d+ min/);
});

const GITHUB_CASES: ReadonlyArray<{ name: string; rows: Row[] | null; state: string; word: string }> = [
  { name: 'a current read', rows: [CURRENT], state: 'verified', word: 'Verified' },
  { name: 'a stale read', rows: [STALE], state: 'stale', word: 'Stale' },
  { name: 'a read that could not reach the source', rows: [FAILED], state: 'unavailable', word: 'Unavailable' },
  { name: 'a repository never read', rows: [NEVER], state: 'unknown', word: 'Unknown' },
  { name: 'one current and one unreachable read (the worst wins)', rows: [CURRENT, FAILED], state: 'unavailable', word: 'Unavailable' },
  { name: 'one current and one stale read (the worst wins)', rows: [CURRENT, STALE], state: 'stale', word: 'Stale' },
  { name: 'no repository connected', rows: [], state: 'notApplicable', word: EN.notConnected },
  { name: 'a signed-out session (nothing can be read)', rows: null, state: 'unknown', word: 'Unknown' },
];

for (const c of GITHUB_CASES) {
  test(`GitHub in the strip reflects the real read: ${c.name}`, async ({ page }) => {
    await stub(page, c.rows);
    await openLive(page, '/');
    await expect(chip(page, 'github')).toHaveAttribute('data-state', c.state);
    await expect(chip(page, 'github')).toContainText(c.word);
    // Never green on anything but a verified read.
    if (c.state !== 'verified') await expect(chip(page, 'github')).not.toHaveClass(/fresh-current/);
  });
}

test('the strip while the server is being read is not current either', async ({ page }) => {
  await stub(page, [CURRENT]);
  await page.route('**/api/portfolio', () => new Promise(() => undefined)); // never answers
  await openLive(page, '/');
  await expect(chip(page, 'github')).toHaveAttribute('data-state', 'reading');
  await expect(chip(page, 'github')).not.toContainText(/current/i);
});

// ---- Arabic ---------------------------------------------------------------------------------------------------------------

test('Arabic: the markers and the strip are in Arabic', async ({ page }) => {
  await stub(page, [CURRENT]);
  await openLive(page, '/', { lang: 'ar' });
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByTestId('demo-note').getByTestId('demo-mark')).toHaveText(AR.demo);
  await expect(chip(page, 'jira')).toContainText(AR.notConnected);
  await expect(chip(page, 'jira')).not.toContainText(EN.notConnected);
  await expect(chip(page, 'github')).toContainText('مُتحقَّق منه');
  await expect(page.getByRole('navigation', { name: 'الرئيسية' }).locator('.side-projects .side-group')).toContainText('بيانات تجريبية');
  await openLive(page, '/portfolio', { lang: 'ar' });
  await expect(page.getByTestId('portfolio-attention').getByTestId('demo-mark')).toHaveText(AR.demo);
});

// ---- LI-A06 (BACK-132): the live screens use the strip's words ------------------------------------------------------------
// The Portfolio GitHub card, the Code Review Room (list and 3D scene share one line) and Access name a read with the LI-A04
// trust state the strip would give it, so no screen can call a read something the strip does not. Single-repository cases only,
// so the strip's worst-of rule and the row are the same read.

const PROJECT_ID = '00000000-0000-4000-8000-00000000c001';
const ONE_ROW_CASES = GITHUB_CASES.filter((c) => c.rows?.length === 1);

for (const c of ONE_ROW_CASES) {
  test(`LI-A06 Portfolio and Code Review Room word ${c.name} as the strip does`, async ({ page }) => {
    await stub(page, c.rows);
    await openLive(page, '/portfolio');
    await expect(chip(page, 'github')).toHaveAttribute('data-state', c.state);
    const row = page.getByTestId('portfolio-github').locator('.pf-gh-status');
    await expect(row).toHaveAttribute('data-trust', c.state);
    await expect(row).toHaveText(c.word);

    await openLive(page, '/review', { project: PROJECT_ID });
    await expect(chip(page, 'github')).toHaveAttribute('data-state', c.state);
    const room = page.getByTestId('review-source').locator('.pf-gh-status');
    await expect(room).toHaveAttribute('data-trust', c.state);
    await expect(room).toHaveText(c.word);
  });
}

test('LI-A06 Arabic: the Portfolio row and the room use the strip\'s Arabic word', async ({ page }) => {
  await stub(page, [STALE]);
  await openLive(page, '/portfolio', { lang: 'ar' });
  await expect(chip(page, 'github')).toContainText('قديم');
  await expect(page.getByTestId('portfolio-github').locator('.pf-gh-status')).toHaveText('قديم');
  await openLive(page, '/review', { project: PROJECT_ID, lang: 'ar' });
  await expect(page.getByTestId('review-source').locator('.pf-gh-status')).toHaveText('قديم');
});

// Access: the governance read scope, with one granted GitHub row per server state. The route carries no failure reason, so a
// refused read is Read failed and any other failure says no more than Unknown, as the strip says for a failure it has no reason
// for; a revoked grant keeps its own note and no trust word, and a Jira grant (a provider the strip does not read) keeps the
// server's words.
const scopeRow = (n: number, state: string | null, lastReadAt: string | null) => ({
  projectId: PROJECT_ID, projectKey: 'retail-tower', projectName: 'Retail Tower', sourceId: `00000000-0000-4000-8000-00000000d00${n}`,
  provider: 'github', externalRef: `kemetra-labs/repo-${n}`, classification: 'internal',
  grant: state === null ? 'revoked' : 'active', grantedAt: minutesAgo(600), revokedAt: state === null ? minutesAgo(60) : null,
  approved: true, lastReadAt, state,
});
const ACCESS_CASES = [
  { ref: 'kemetra-labs/repo-1', row: scopeRow(1, 'ok', minutesAgo(5)), trust: 'verified', word: 'Verified', ar: 'مُتحقَّق منه' },
  { ref: 'kemetra-labs/repo-2', row: scopeRow(2, 'ok', minutesAgo(300)), trust: 'stale', word: 'Stale', ar: 'قديم' },
  { ref: 'kemetra-labs/repo-3', row: scopeRow(3, 'unknown', null), trust: 'unknown', word: 'Unknown', ar: 'غير معروف' },
  { ref: 'kemetra-labs/repo-4', row: scopeRow(4, 'denied', null), trust: 'failed', word: 'Read failed', ar: 'فشلت القراءة' },
  { ref: 'kemetra-labs/repo-5', row: scopeRow(5, 'error', minutesAgo(5)), trust: 'unknown', word: 'Unknown', ar: 'غير معروف' },
  { ref: 'kemetra-labs/repo-7', row: scopeRow(7, 'stale', minutesAgo(5)), trust: 'unknown', word: 'Unknown', ar: 'غير معروف' },
];

async function stubAccess(page: Page): Promise<void> {
  await stub(page, [CURRENT]);
  const scope = { capabilities: ['evidence.read', 'audit.read'], sources: [...ACCESS_CASES.map((c) => c.row), scopeRow(6, null, null), { ...scopeRow(8, 'unknown', null), provider: 'jira', externalRef: 'KAW' }], capped: false };
  await page.route('**/api/governance/read-scope', (r) => r.fulfill(json(200, scope)));
  await page.route('**/api/governance/access-log', (r) => r.fulfill(json(200, { entries: [], capped: false })));
}

for (const lang of ['en', 'ar'] as const) {
  test(`LI-A06 Access words each read with the strip's trust state (${lang})`, async ({ page }) => {
    await stubAccess(page);
    await openLive(page, '/access', { persona: 'owner', lang });
    const table = page.getByTestId('access-sources');
    for (const c of ACCESS_CASES) {
      const word = table.locator(`tr[data-source="${c.ref}"] [data-dim="state"]`);
      await expect(word).toHaveAttribute('data-trust', c.trust);
      await expect(word).toHaveText(lang === 'ar' ? c.ar : c.word);
    }
    // No server read state word is left over, and the revoked grant has no trust word.
    for (const c of ACCESS_CASES) await expect(table.locator(`tr[data-source="${c.ref}"]`)).not.toContainText(/Access denied|Read, result unknown|Not read yet/);
    await expect(table.locator('tr[data-source="kemetra-labs/repo-6"] [data-trust]')).toHaveCount(0);
    await expect(table.locator('tr[data-source="KAW"] [data-dim="state"]')).toHaveText(lang === 'ar' ? 'لم يُقرأ بعد' : 'Not read yet');
    await expect(table.locator('tr[data-source="KAW"] [data-trust]')).toHaveCount(0);
    await expect(page.locator('main [data-health="healthy"]')).toHaveCount(0);
  });
}

// ---- LI-A06 follow-up (BACK-132): the colour matches the word ---------------------------------------------------------------
// Colour keys on the trust state the word shows, not on the old read state: Unknown is never the outage colour, Verified is plain
// ink, stale and partial are amber, unavailable and read failed are coral. Compared with the tokens' computed values.

const TRUST_TOKEN: Readonly<Record<string, string>> = { verified: '--ink', stale: '--amber', unknown: '--unk', unavailable: '--coral', failed: '--coral' };

async function tokenColour(page: Page, token: string): Promise<string> {
  return page.evaluate((t) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${t})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, token);
}
const colourOf = (l: Locator): Promise<string> => l.evaluate((e) => getComputedStyle(e).color);

// A failure with a reason the app has no words for is read as unavailable but worded Unknown: the case the old colour got wrong.
const ODD: Row = { state: 'error', reason: 'something_new', lastReadAt: null };
const COLOUR_CASES = [...ONE_ROW_CASES.map((c) => ({ name: c.name, row: c.rows![0]!, state: c.state })), { name: 'a failure with an unrecognized reason', row: ODD, state: 'unknown' }];

for (const lang of ['en', 'ar'] as const) {
  for (const c of COLOUR_CASES) {
    test(`LI-A06 colour matches the word on the Portfolio card and the room: ${c.name} (${lang})`, async ({ page }) => {
      await stub(page, [c.row]);
      await openLive(page, '/portfolio', { lang });
      const card = page.getByTestId('portfolio-github').locator('.pf-gh-status');
      await expect(card).toHaveAttribute('data-trust', c.state);
      const want = await tokenColour(page, TRUST_TOKEN[c.state]!);
      expect(await colourOf(card)).toBe(want);
      if (c.state !== 'unavailable') expect(await colourOf(card)).not.toBe(await tokenColour(page, '--coral'));

      await openLive(page, '/review', { project: PROJECT_ID, lang });
      const room = page.getByTestId('review-source').locator('.pf-gh-status');
      await expect(room).toHaveAttribute('data-trust', c.state);
      expect(await colourOf(room)).toBe(await tokenColour(page, TRUST_TOKEN[c.state]!));
    });
  }

  test(`LI-A06 colour matches the word on Access (${lang})`, async ({ page }) => {
    await stubAccess(page);
    await openLive(page, '/access', { persona: 'owner', lang });
    const table = page.getByTestId('access-sources');
    for (const c of ACCESS_CASES) {
      const word = table.locator(`tr[data-source="${c.ref}"] [data-dim="state"]`);
      await expect(word).toHaveAttribute('data-trust', c.trust);
      expect(await colourOf(word), c.ref).toBe(await tokenColour(page, TRUST_TOKEN[c.trust]!));
    }
  });
}

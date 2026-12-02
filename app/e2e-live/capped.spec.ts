// BACK-223 (AR-13), live build against the real BFF on a disposable Postgres: the Investigation Room tells a capped case apart
// from a complete one, an unknown answer and an unavailable server, in English and Arabic, and records of a source whose grant
// is revoked are never shown, counted, or able to make a case look capped (direct and derived reads). The two cases live in a
// separate synthetic project (server/test/e2e/serve-e2e.ts, seedCapped): "over" holds 501 visible records, "atLimit" exactly
// 500 visible ones plus 3 newer records of the revoked source.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { INVESTIGATION } from '../src/i18n/screens/investigation';
import { SHELL } from '../src/i18n/shell';
import { apiGet, openLive, readSeed, signIn, unexpectedErrors } from './helpers';

interface CappedSeed {
  capped: { projectId: string; overId: string; atLimitId: string; hiddenSourceId: string; hiddenEvidenceIds: string[]; hiddenRef: string; limit: number };
}
const seed = readSeed() as ReturnType<typeof readSeed> & CappedSeed;
const c = seed.capped;
const ROUTE = '/investigation/INV-DEMO-7';
type Lang = 'en' | 'ar';
type Body = { items?: { id: string }[]; evidence?: { id: string; sourceRef?: string }[]; capped?: unknown };

/** {braces} mark left-to-right runs in the copy; the page renders them without the braces. */
const plain = (s: string): string => s.replace(/[{}]/g, '');

/** Signs in, then opens the Investigation Room on one case as Technical (who sees source references). */
async function openRoom(page: Page, investigation: string, lang: Lang, before?: () => Promise<unknown>): Promise<void> {
  await openLive(page, '/portfolio', { lang, persona: 'technical' });
  expect(await signIn(page)).toBe(200);
  await before?.();
  await openLive(page, ROUTE, { lang, persona: 'technical', investigation });
  await expect(page.getByTestId('session-bar')).toHaveAttribute('data-session', 'signedIn');
  await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
}

const other = (lang: Lang): Lang => (lang === 'en' ? 'ar' : 'en');

for (const lang of ['en', 'ar'] as const) {
  const s = INVESTIGATION[lang].serverRecords;

  test(`${lang}: a case over the cap says so and shows exactly the cap, never the whole set`, async ({ page }) => {
    await openRoom(page, c.overId, lang);
    const records = page.getByTestId('server-records');
    await expect(records.getByTestId('server-record')).toHaveCount(c.limit);
    await expect(records.getByTestId('server-records-capped')).toHaveText(plain(s.capped(c.limit)));
    await expect(records.locator('.srv-incomplete')).toHaveCount(1); // the cap notice only, not a second "incomplete" line
    const text = await records.innerText();
    expect(text).not.toContain('{');
    expect(text).not.toContain(plain(INVESTIGATION[other(lang)].serverRecords.capped(c.limit)));
    const body = (await apiGet(page, `/api/investigations/${c.overId}`)).body as Body;
    expect({ n: body.evidence?.length, capped: body.capped }).toEqual({ n: c.limit, capped: true });
    expect(unexpectedErrors(page)).toEqual([]);
  });

  test(`${lang}: at the cap with revoked-source records: complete, and the hidden records are never shown`, async ({ page }) => {
    await openRoom(page, c.atLimitId, lang);
    const records = page.getByTestId('server-records');
    await expect(records.getByTestId('server-record')).toHaveCount(c.limit);
    await expect(records.getByTestId('server-records-capped')).toHaveCount(0);
    await expect(records.locator('.srv-incomplete')).toHaveCount(0);
    await expect(records.locator('.srv-ref').first()).toBeVisible(); // positive control: references are on screen for Technical
    await expect(page.locator('body')).not.toContainText(c.hiddenRef);
    expect(unexpectedErrors(page)).toEqual([]);
  });

  test(`${lang}: an answer without the flag is unknown, so the list reads as incomplete`, async ({ page }) => {
    await openRoom(page, c.atLimitId, lang, () =>
      page.route(`**/api/investigations/${c.atLimitId}`, async (route) => {
        const res = await route.fetch();
        const body = (await res.json()) as Record<string, unknown>;
        expect(body['capped']).toBe(false); // the real answer was complete; only the flag is taken away
        delete body['capped'];
        await route.fulfill({ response: res, json: body });
      }),
    );
    const records = page.getByTestId('server-records');
    await expect(records.getByTestId('server-record')).toHaveCount(c.limit);
    await expect(records.locator('.srv-incomplete')).toHaveText(s.incomplete);
    await expect(records.getByTestId('server-records-capped')).toHaveCount(0);
  });

  test(`${lang}: an unavailable server shows unavailable, never an empty or complete list`, async ({ page }) => {
    await openRoom(page, c.overId, lang, () =>
      page.route(`**/api/investigations/${c.overId}`, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })),
    );
    const records = page.getByTestId('server-records');
    await expect(records.getByTestId('live-state')).toHaveAttribute('data-live', 'unavailable');
    await expect(records.getByTestId('live-state')).toContainText(SHELL[lang].live.states.unavailable.title);
    await expect(records.getByTestId('server-record')).toHaveCount(0);
    await expect(records.getByTestId('server-records-capped')).toHaveCount(0);
    await expect(page.locator('main [data-health="healthy"]')).toHaveCount(0);
  });
}

test('direct and derived reads: a revoked source looks exactly like nothing, and never moves capped', async ({ page }) => {
  await openLive(page, '/portfolio');
  expect(await signIn(page)).toBe(200);
  const bare = (b: unknown) => { const x = JSON.parse(JSON.stringify(b)) as { error?: { request_id?: string } }; delete x.error?.request_id; return x; };
  const hidden = new Set(c.hiddenEvidenceIds);
  const leaks = (b: Body) => [...(b.items ?? []), ...(b.evidence ?? [])].filter((e) => hidden.has(e.id) || (e as { sourceRef?: string }).sourceRef?.includes(c.hiddenRef));

  // Direct: the revoked source and its records read like an unknown source and unknown records.
  const bySource = await apiGet(page, `/api/evidence?sourceId=${c.hiddenSourceId}`);
  const unknownSource = await apiGet(page, `/api/evidence?sourceId=${randomUUID()}`);
  expect(bySource).toEqual({ status: 200, body: { items: [], capped: false } });
  expect(bySource).toEqual(unknownSource);
  const unknownRecord = await apiGet(page, `/api/evidence/${randomUUID()}`);
  expect(unknownRecord.status).toBe(404);
  for (const id of c.hiddenEvidenceIds) {
    const r = await apiGet(page, `/api/evidence/${id}`);
    expect({ id, status: r.status, body: bare(r.body) }).toEqual({ id, status: 404, body: bare(unknownRecord.body) });
  }

  // Derived: the at-limit case holds exactly the cap of visible records, so it is complete although newer hidden ones exist.
  for (const path of [`/api/investigations/${c.atLimitId}`, `/api/evidence?investigationId=${c.atLimitId}`]) {
    const r = await apiGet(page, path);
    const b = r.body as Body;
    expect({ path, status: r.status, n: (b.evidence ?? b.items)?.length, capped: b.capped, leaks: leaks(b) }).toEqual({ path, status: 200, n: c.limit, capped: false, leaks: [] });
  }
  // The project holds 1001 visible records: capped, and the newest hidden ones are still not among the 500 returned.
  const project = await apiGet(page, `/api/evidence?projectId=${c.projectId}`);
  expect({ n: (project.body as Body).items?.length, capped: (project.body as Body).capped, leaks: leaks(project.body as Body) }).toEqual({ n: c.limit, capped: true, leaks: [] });

  // Scope validation: the project's two cases, not capped; a malformed or repeated filter is an empty list, never a refusal.
  const cases = await apiGet(page, `/api/investigations?projectId=${c.projectId}`);
  expect({ n: (cases.body as Body).items?.length, capped: (cases.body as Body).capped }).toEqual({ n: 2, capped: false });
  for (const q of ['projectId=nope', `projectId=${c.projectId}&projectId=${c.projectId}`]) {
    expect(await apiGet(page, `/api/investigations?${q}`)).toEqual({ status: 200, body: { items: [], capped: false } });
  }
  for (const q of ['investigationId=nope', `investigationId=${c.atLimitId}&investigationId=${c.atLimitId}`]) {
    expect(await apiGet(page, `/api/evidence?${q}`)).toEqual({ status: 200, body: { items: [], capped: false } });
  }
});

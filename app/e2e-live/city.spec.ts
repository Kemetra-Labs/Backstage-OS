// BACK-230: the Living City and Workspace Anatomy in the live build, against the real BFF (synthetic upstream, disposable Postgres,
// fake identity verifier). The route is proved in server/test/portfolio/portfolio-city-db.spec.ts and the screens on the fixture in
// e2e/city.spec.ts and e2e/anatomy.spec.ts; this walks the screens on the server's own answer. The test-only BFF entry gives the
// seeded workspace two synthetic products (serve-e2e.ts). Supporting CI evidence only: no real source is read.
import { expect, test } from '@playwright/test';
import { apiGet, openLive, readSeed, signIn, unexpectedErrors } from './helpers';

const ALPHA = 'E2E Alpha (synthetic)';
const BETA = 'E2E Beta (synthetic)';

interface Floor { projectId: string; key: string; name: string; repositories: { sourceId: string; externalRef: string }[] }
interface Building { productId: string; key: string; name: string; district: string; floors: Floor[] }
interface CityBody { state: string; buildings: Building[]; bridges: unknown[]; unknown: { projects: unknown[]; sources: unknown[]; locations: unknown[] } }

async function signedIn(page: import('@playwright/test').Page, route: string): Promise<void> {
  await openLive(page, route);
  expect(await signIn(page)).toBe(200);
  await page.reload();
  await expect(page.getByTestId('session-bar')).toHaveAttribute('data-session', 'signedIn');
}

async function city(page: import('@playwright/test').Page): Promise<CityBody> {
  const r = await apiGet(page, '/api/portfolio/city');
  expect(r.status).toBe(200);
  return r.body as CityBody;
}

test('live city: the buildings the server sent, marked live and never demo, nothing of another workspace or of a revoked source', async ({ page }) => {
  const seed = readSeed();
  await signedIn(page, '/city');
  const body = await city(page);
  expect(body.state).toBe('ok');
  expect(body.buildings.map((b) => b.name)).toEqual([ALPHA, BETA]);
  expect(body.buildings.every((b) => b.district === 'unknown' && b.floors.length === 1)).toBe(true);
  // Positive as well as negative: Beta's floor holds exactly the one repository the owner may read, and not the revoked one.
  expect(body.buildings[1]!.floors[0]!.repositories.map((r) => r.externalRef)).toEqual(['example-org/capped']);

  const panel = page.getByTestId('city');
  await expect(page.getByTestId('city-live')).toBeVisible();
  await expect(page.getByTestId('city-demo')).toHaveCount(0);
  await expect(page.getByTestId('city-list')).toBeVisible();
  for (const b of body.buildings) {
    await expect(page.getByTestId(`city-building-${b.productId}`)).toContainText(b.name);
    for (const f of b.floors) await expect(page.getByTestId(`city-floor-${f.projectId}`)).toBeVisible();
  }
  await expect(page.locator('[data-testid^="city-building-"]')).toHaveCount(body.buildings.length);

  // Neither the fixture's products, nor the foreign workspace's project, nor the source whose grant was revoked, on the page or in the answer.
  const text = await panel.innerText();
  const json = JSON.stringify(body);
  for (const hidden of [seed.foreign.projectName, 'Retail Tower', 'example-org/capped-hidden']) expect(text).not.toContain(hidden);
  for (const hidden of [seed.foreign.projectId, seed.foreign.projectName, 'example-org/capped-hidden', 'foreign-org']) expect(json).not.toContain(hidden);
  expect(json).not.toMatch(/health|score|activity|severity/i);
  expect(unexpectedErrors(page)).toEqual([]);
});

test('live anatomy: City, then the building, then back; its floors and repositories are the answer\'s, and the floor leads to the Code Review Room', async ({ page }) => {
  await signedIn(page, '/city');
  const body = await city(page);
  const alpha = body.buildings.find((b) => b.name === ALPHA)!;
  // The seeded project's grant is active here: this file runs after capped.spec.ts and before the specs that revoke and restore grants.
  const floor = alpha.floors[0]!;

  await page.getByTestId(`city-open-${alpha.productId}`).click();
  await expect(page.getByTestId('anatomy-body')).toBeVisible();
  await expect(page.getByTestId('anatomy-live')).toBeVisible();
  await expect(page.getByTestId('anatomy-demo')).toHaveCount(0);
  await expect(page.locator('h1')).toContainText(ALPHA);
  await expect(page.locator('[data-count="floors"]')).toHaveText('1');
  await expect(page.getByTestId('anatomy-elevation')).toBeVisible();
  await expect(page.getByTestId('city-elevation')).toHaveAttribute('data-floors', '1');
  await expect(page.getByTestId(`city-floor-${floor.projectId}`)).toContainText(floor.repositories[0]!.externalRef);
  // Picking the band (pointer only) marks its floor in the list.
  await page.getByTestId(`city-elev-band-${floor.projectId}`).click();
  await expect(page.getByTestId(`city-floor-${floor.projectId}`)).toHaveAttribute('data-selected', 'true');
  // Only this building: the other one is not on this page.
  await expect(page.getByTestId('anatomy-body')).not.toContainText(BETA);

  // The floor is a project: its page is the Code Review Room.
  await page.getByTestId(`city-floor-${floor.projectId}`).locator('a').first().click();
  await expect(page).toHaveURL(/#\/review/);

  await page.goBack();
  await expect(page.getByTestId('anatomy-body')).toBeVisible();
  await page.getByTestId('anatomy-back').click();
  await expect(page.getByTestId('city-list')).toBeVisible();
  expect(unexpectedErrors(page)).toEqual([]);
});

test('live anatomy of a product the server did not send is said in words, with no building drawn', async ({ page }) => {
  await signedIn(page, '/city');
  await openLive(page, '/city/00000000-0000-4000-8000-000000000000');
  await expect(page.getByTestId('anatomy-not-found')).toBeVisible();
  await expect(page.getByTestId('anatomy-body')).toHaveCount(0);
});

test('without a session the city is the uniform 404 and the page shows no building (the persona header is not authentication)', async ({ page }) => {
  await openLive(page, '/city', { persona: 'owner' });
  const r = await apiGet(page, '/api/portfolio/city', { 'x-kawalys-persona': 'owner' });
  expect(r.status).toBe(404);
  await expect(page.locator('[data-testid^="city-building-"]')).toHaveCount(0);
  expect(await page.getByTestId('city').innerText()).not.toContain(ALPHA);
});

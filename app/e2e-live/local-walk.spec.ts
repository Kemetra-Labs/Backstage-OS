// BACK-61: the credential-less local walk, one test, start to finish. Run it with `npm run walk:local` (docs/LOCAL-RUN.md).
// Portfolio -> open the seeded investigation -> record a decision citing a record -> read it back over the API with its
// citation and creator -> compare with the audit row the server wrote (test-only hook of server/test/e2e/serve-e2e.ts).
// No real credential is involved: the fake token verifier only exists in that test-only entry (server/test/auth/no-bypass.spec.ts).
import { expect, test } from '@playwright/test';
import { apiGet, openLive, readSeed, signIn } from './helpers';

const HOOK = 'http://127.0.0.1:8788'; // test-only, loopback, started by serve-e2e.ts
const DECISION = `Roll back checkout-e2e until the failing run is explained (BACK-61 walk ${Date.now()})`;

interface Decision { id: string; investigationId: string; decision: string; rationale: string; citations: string[]; createdBy: string | null; createdAt: string }

test('local walk: Portfolio, open the case, record a decision, read it back with its audit evidence', async ({ page }) => {
  const seed = readSeed();
  const bar = page.getByTestId('session-bar');

  // 1. Portfolio shows the seeded project (and never the foreign workspace's).
  await openLive(page, '/portfolio');
  expect(await signIn(page)).toBe(200);
  await page.reload();
  await expect(bar).toHaveAttribute('data-session', 'signedIn');
  await expect(page.getByTestId('portfolio-github')).toContainText(seed.projectName);
  await expect(page.locator('body')).not.toContainText(seed.foreign.projectName);

  // 2. Open the seeded investigation: its records are on screen. Remember the first record's id (the one the decision will cite).
  await openLive(page, '/investigation/INV-DEMO-7', { investigation: seed.investigationId });
  await expect(page.getByTestId('server-record').first()).toBeVisible();
  const evidence = await apiGet(page, `/api/evidence?investigationId=${encodeURIComponent(seed.investigationId)}`);
  expect(evidence.status).toBe(200);
  const visibleIds = (evidence.body as { items: { id: string }[] }).items.map((i) => i.id);
  expect(visibleIds.length).toBeGreaterThan(0);

  // 3. Record a decision from the UI, citing the first record.
  const form = page.getByTestId('record-decision');
  await form.locator('#rd-decision').fill(DECISION);
  await form.locator('#rd-rationale').fill('Recorded by the BACK-61 local walk.');
  await form.locator('input[type="checkbox"]').first().check();
  await form.locator('button[type="submit"]').click();
  await expect(form.getByRole('status')).toContainText('Decision recorded');

  // 4. Read it back over the API: the decision, the record it cites, and who recorded it.
  const list = await apiGet(page, `/api/decisions?investigationId=${encodeURIComponent(seed.investigationId)}`);
  expect(list.status).toBe(200);
  const items = (list.body as { items: Decision[] }).items;
  const mine = items.find((d) => d.decision === DECISION);
  expect(mine, 'the new decision is listed').toBeDefined();
  expect(mine!.investigationId).toBe(seed.investigationId);
  expect(mine!.citations).toHaveLength(1);
  expect(visibleIds).toContain(mine!.citations[0]);
  expect(mine!.createdBy).toMatch(/^[0-9a-f-]{36}$/);

  // 5. The audit row behind it: written in the same transaction, by the same user the read-back names as the creator.
  const audit = await fetch(`${HOOK}/audit/decision/${mine!.id}`);
  expect(audit.status).toBe(200);
  const rows = (await audit.json()) as { action: string; actor_user_id: string; target_type: string; request_id: string | null }[];
  expect(rows).toHaveLength(1);
  expect(rows[0]!.action).toBe('decision.recorded');
  expect(rows[0]!.target_type).toBe('evidence');
  expect(rows[0]!.actor_user_id).toBe(mine!.createdBy);
  expect(rows[0]!.request_id).toMatch(/^[A-Za-z0-9-]{8,64}$/);
});

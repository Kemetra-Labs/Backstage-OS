import { test, expect } from '@playwright/test';

// Depot rollout step 6 failure-path check. Deliberately failing; this PR is closed unmerged.
test('depot verification: deliberate failure', () => {
  expect(1).toBe(2);
});

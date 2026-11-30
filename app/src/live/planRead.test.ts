// BACK-156 C4: the live plan read. The scope comes from the address and must be one valid Jira project key; nothing else builds a
// request path. A refused read is its failure, never an empty plan.
import { describe, expect, it, vi } from 'vitest';
import { planScopeFrom, readCognitionPlan } from './reads';

const ID = '00000000-0000-4000-8000-000000000004';

describe('planScopeFrom', () => {
  it('takes exactly one valid project key', () => {
    expect(planScopeFrom('?scope=BACK')).toBe('BACK');
    expect(planScopeFrom('?project=x&scope=OPS_2')).toBe('OPS_2');
    for (const s of ['', '?scope=', '?scope=back', '?scope=B', '?scope=ABCDEFGHIJK', '?scope=BACK%22', '?scope=BACK&scope=OPS', '?scope=../auth']) {
      expect(planScopeFrom(s), s).toBeNull();
    }
  });
});

describe('readCognitionPlan', () => {
  it('reads GET /cognition/projects/:id/plan?scope=', async () => {
    const f = vi.fn(async (path: string) => {
      expect(path).toBe(`/api/cognition/projects/${ID}/plan?scope=BACK`);
      return new Response('{"version":"plan-v1"}', { status: 200 });
    });
    expect(await readCognitionPlan(ID, 'BACK', undefined, f)).toEqual({ status: 'ok', body: { version: 'plan-v1' } });
  });

  it('a refused read is its failure, never an empty plan', async () => {
    for (const [code, failure] of [[404, 'not_found'], [429, 'rate_limited'], [500, 'error']] as const) {
      const f = vi.fn(async () => new Response('{}', { status: code }));
      expect(await readCognitionPlan(ID, 'BACK', undefined, f)).toEqual({ status: 'failed', failure });
    }
  });

  it('builds no request from an invalid project id or scope', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200 }));
    expect(await readCognitionPlan('../auth/me', 'BACK', undefined, f)).toEqual({ status: 'failed', failure: 'not_found' });
    expect(await readCognitionPlan(ID, 'back', undefined, f)).toEqual({ status: 'failed', failure: 'not_found' });
    expect(f).not.toHaveBeenCalled();
  });
});

// BACK-156 C3: the plan route's ordering, pinned with a fake repository as the search route's is. A refused request
// (rate limit, a bad scope, capacity) never reaches the memory read; a read always frees its slot; the access log is
// written before the answer and a failed write fails the request.
import type { EvidenceReadLimiter } from '../../src/audit/evidence-read-limit';
import type { EvidenceReadLogger } from '../../src/audit/evidence-read-log';
import { CognitionController } from '../../src/cognition/cognition.controller';
import { ReadSlots } from '../../src/cognition/read-slots';
import type { SignInRateLimiter } from '../../src/auth/sign-in-rate-limiter';
import type { WorkspaceRequest } from '../../src/auth/workspace.guard';
import { project } from '../../src/memory/memory.projector';
import { MemoryReadBudgetExceeded, type MemoryRepository } from '../../src/memory/memory.repository';
import { statusOf } from '../http/status-of';
import { at, jiraIssue, request } from '../memory/memory.fixture';

const PROJECT = '00000000-0000-4000-8000-000000000001';
const noLog: EvidenceReadLogger = async () => undefined;
const openBudget: EvidenceReadLimiter = { tryAcquire: () => true };
const allow = { tryAcquire: () => true } as unknown as SignInRateLimiter;
const req = { workspace: { workspaceId: '00000000-0000-4000-8000-0000000000aa', userId: '00000000-0000-4000-8000-0000000000bb' } } as unknown as WorkspaceRequest;
const world = () =>
  project(
    [
      jiraIssue('BACK-1', { updatedAt: at('11:00'), blockedBy: ['BACK-2'] }, { id: 'e1', observedAt: at('11:55') }),
      jiraIssue('BACK-2', { updatedAt: at('11:00'), statusCategory: 'done' }, { id: 'e2', observedAt: at('11:55') }),
    ],
    request(),
  );

function harness(opts: { allow?: boolean; projection?: unknown; log?: EvidenceReadLogger; slots?: ReadSlots } = {}) {
  let reads = 0;
  const memory = { readVisible: async () => { reads++; return opts.projection ?? null; } } as unknown as MemoryRepository;
  const limiter = { tryAcquire: () => opts.allow ?? true } as unknown as SignInRateLimiter;
  const slots = opts.slots ?? new ReadSlots(4);
  return { controller: new CognitionController(memory, limiter, slots, opts.log ?? noLog, openBudget), reads: () => reads, slots };
}

describe('nothing refused reaches the memory read', () => {
  it('the rate limit is checked before the read', async () => {
    const h = harness({ allow: false });
    expect(await statusOf(h.controller.plan(req, PROJECT, 'BACK'))).toBe(429);
    expect(h.reads()).toBe(0);
  });

  it.each([['missing', undefined], ['repeated', ['BACK', 'OPS']], ['lower case', 'back'], ['injected', 'BACK" OR 1=1'], ['empty', ''], ['too long', 'ABCDEFGHIJK']])(
    'a %s scope is refused with 400 before the read',
    async (_name, scope) => {
      const h = harness();
      expect(await statusOf(h.controller.plan(req, PROJECT, scope))).toBe(400);
      expect(h.reads()).toBe(0);
    },
  );

  it('at capacity the read is refused at once', async () => {
    const slots = new ReadSlots(1);
    expect(slots.tryAcquire()).toBe(true);
    const h = harness({ slots });
    expect(await statusOf(h.controller.plan(req, PROJECT, 'BACK'))).toBe(503);
    expect(h.reads()).toBe(0);
  });

  it('a project the reader cannot see is 404, and frees its slot', async () => {
    const h = harness();
    expect(await statusOf(h.controller.plan(req, PROJECT, 'BACK'))).toBe(404);
    expect(h.reads()).toBe(1);
    expect(h.slots.inFlight).toBe(0);
  });

  it('an over-budget read is never turned into a partial or empty plan, and frees its slot', async () => {
    const memory = { readVisible: async () => { throw new MemoryReadBudgetExceeded(); } } as unknown as MemoryRepository;
    const slots = new ReadSlots(1);
    await expect(new CognitionController(memory, allow, slots, noLog, openBudget).plan(req, PROJECT, 'BACK')).rejects.toBeInstanceOf(MemoryReadBudgetExceeded);
    expect(slots.inFlight).toBe(0);
  });
});

describe('the answer', () => {
  it('logs every cited evidence id with the cognition route family, before answering', async () => {
    const calls: unknown[][] = [];
    const h = harness({ projection: world(), log: async (...a) => { calls.push(a); } });
    const body = await h.controller.plan(req, PROJECT, 'BACK');
    expect(body).toMatchObject({ kind: 'recommended', next: 'BACK-1' });
    expect(calls).toHaveLength(1);
    const [ws, user, ids, log] = calls[0]!;
    expect([ws, user, log]).toEqual([req.workspace!.workspaceId, req.workspace!.userId, { requestId: null, via: 'search' }]);
    expect([...new Set(ids as string[])].sort()).toEqual(['e1', 'e2']);
  });

  it('BACK-155 F-3: the log write runs while the read still holds its slot, and a failed write frees it', async () => {
    const seen: number[] = [];
    const slots = new ReadSlots(1);
    const h = harness({ projection: world(), slots, log: async () => { seen.push(slots.inFlight); } });
    await h.controller.plan(req, PROJECT, 'BACK');
    expect(seen).toEqual([1]);
    expect(slots.inFlight).toBe(0);
    const failing = harness({ projection: world(), slots, log: async () => { throw new Error('audit unavailable'); } });
    await expect(failing.controller.plan(req, PROJECT, 'BACK')).rejects.toThrow('audit unavailable');
    expect(slots.inFlight).toBe(0);
  });

  it('a failed log write fails the request: nothing is shown unlogged', async () => {
    const h = harness({ projection: world(), log: async () => { throw new Error('audit unavailable'); } });
    await expect(h.controller.plan(req, PROJECT, 'BACK')).rejects.toThrow('audit unavailable');
  });

  it('names sources by ref only: no source id leaves the route', async () => {
    const body = await harness({ projection: world() }).controller.plan(req, PROJECT, 'BACK');
    expect(body.tasks[0]).toMatchObject({ key: 'BACK-1', sourceRef: 'jira:BACK#issue/BACK-1' });
    expect(JSON.stringify(body)).not.toMatch(/identity|sourceId/);
  });
});

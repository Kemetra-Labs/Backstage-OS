// COG-07 live search: ordering pinned with a fake repository (security review, 2026-11-27). A refused request
// (rate limit, a query of the wrong type, an empty or oversized query) never reaches the memory read.
import type { EvidenceReadLimiter } from '../../src/audit/evidence-read-limit';
import type { EvidenceReadLogger } from '../../src/audit/evidence-read-log';
import { CognitionController } from '../../src/cognition/cognition.controller';
import { ReadSlots } from '../../src/cognition/read-slots';
import type { SignInRateLimiter } from '../../src/auth/sign-in-rate-limiter';
import type { WorkspaceRequest } from '../../src/auth/workspace.guard';
import { statusOf } from '../http/status-of';
import { MemoryReadBudgetExceeded, type MemoryRepository } from '../../src/memory/memory.repository';

const PROJECT = '00000000-0000-4000-8000-000000000001';
const noLog: EvidenceReadLogger = async () => undefined;
/** The shared evidence read budget (BACK-183 M2), always open here: test/audit/evidence-read-limit.spec.ts covers it. */
const openBudget: EvidenceReadLimiter = { tryAcquire: () => true };
const req = { workspace: { workspaceId: '00000000-0000-4000-8000-0000000000aa', userId: '00000000-0000-4000-8000-0000000000bb' } } as unknown as WorkspaceRequest;

function harness(allow: boolean) {
  let reads = 0;
  const memory = { readVisible: async () => { reads++; return null; } } as unknown as MemoryRepository;
  const limiter = { tryAcquire: () => allow } as unknown as SignInRateLimiter;
  const slots = new ReadSlots(4);
  return { controller: new CognitionController(memory, limiter, slots, noLog, openBudget), reads: () => reads, slots };
}


describe('nothing refused reaches the memory read', () => {
  it('the rate limit is checked before the read', async () => {
    const h = harness(false);
    expect(await statusOf(h.controller.search(req, PROJECT, 'portfolio'))).toBe(429);
    expect(h.reads()).toBe(0);
  });

  it.each([
    ['missing', undefined],
    ['repeated', ['a', 'b']],
    ['object-shaped', { a: 'b' }],
    ['empty', ''],
    ['blank', '   '],
    ['oversized', 'a'.repeat(501)],
    // BACK-155 R2: refused by search() whatever the projection holds, so refused before the read too.
    ['format-only', '\u200b\u2060\ufeff'],
    ['controls-only', '\u0000\u0007'],
    ['33-token', Array.from({ length: 33 }, (_, i) => `w${i}`).join(' ')],
  ])('a %s query is refused with 400 before the read', async (_name, q) => {
    const h = harness(true);
    expect(await statusOf(h.controller.search(req, PROJECT, q))).toBe(400);
    expect(h.reads()).toBe(0);
  });

  it('an over-budget read is never turned into not found or an empty answer', async () => {
    const memory = { readVisible: async () => { throw new MemoryReadBudgetExceeded(); } } as unknown as MemoryRepository;
    const controller = new CognitionController(memory, { tryAcquire: () => true } as unknown as SignInRateLimiter, new ReadSlots(4), noLog, openBudget);
    await expect(controller.search(req, PROJECT, 'portfolio')).rejects.toBeInstanceOf(MemoryReadBudgetExceeded);
  });

  it('at capacity the read is refused at once and never reaches the repository', async () => {
    let reads = 0;
    const memory = { readVisible: async () => { reads++; return null; } } as unknown as MemoryRepository;
    const slots = new ReadSlots(1);
    expect(slots.tryAcquire()).toBe(true); // another read holds the only slot
    const controller = new CognitionController(memory, { tryAcquire: () => true } as unknown as SignInRateLimiter, slots, noLog, openBudget);
    expect(await statusOf(controller.search(req, PROJECT, 'portfolio'))).toBe(503);
    expect(reads).toBe(0);
  });

  it('a read that finds the project frees its slot', async () => {
    const memory = { readVisible: async () => ({ items: [] }) } as unknown as MemoryRepository;
    const slots = new ReadSlots(1);
    const controller = new CognitionController(memory, { tryAcquire: () => true } as unknown as SignInRateLimiter, slots, noLog, openBudget);
    expect(await statusOf(controller.search(req, PROJECT, 'portfolio'))).toBe(200);
    expect(slots.inFlight).toBe(0);
  });

  it('BACK-183: the access log is written before the answer, with via=search; a failed log write fails the request', async () => {
    const calls: unknown[][] = [];
    const memory = { readVisible: async () => ({ items: [] }) } as unknown as MemoryRepository;
    const allow = { tryAcquire: () => true } as unknown as SignInRateLimiter;
    const logger: EvidenceReadLogger = async (...a) => { calls.push(a); };
    await new CognitionController(memory, allow, new ReadSlots(1), logger, openBudget).search(req, PROJECT, 'portfolio');
    expect(calls).toEqual([[req.workspace!.workspaceId, req.workspace!.userId, [], { requestId: null, via: 'search' }]]);
    const failing: EvidenceReadLogger = async () => { throw new Error('audit unavailable'); };
    await expect(new CognitionController(memory, allow, new ReadSlots(1), failing, openBudget).search(req, PROJECT, 'portfolio')).rejects.toThrow('audit unavailable');
  });

  it('BACK-155 F-3: the log write runs while the read still holds its slot, and a failed write frees it', async () => {
    const memory = { readVisible: async () => ({ items: [] }) } as unknown as MemoryRepository;
    const allow = { tryAcquire: () => true } as unknown as SignInRateLimiter;
    const slots = new ReadSlots(1);
    const seen: number[] = [];
    await new CognitionController(memory, allow, slots, async () => { seen.push(slots.inFlight); }, openBudget).search(req, PROJECT, 'portfolio');
    expect(seen).toEqual([1]);
    expect(slots.inFlight).toBe(0);
    const failing: EvidenceReadLogger = async () => { throw new Error('audit unavailable'); };
    await expect(new CognitionController(memory, allow, slots, failing, openBudget).search(req, PROJECT, 'portfolio')).rejects.toThrow('audit unavailable');
    expect(slots.inFlight).toBe(0);
  });

  it('BACK-155 R2: a refusable query is refused with 400 before it takes a slot, even at capacity', async () => {
    let reads = 0;
    const memory = { readVisible: async () => { reads++; return { items: [] }; } } as unknown as MemoryRepository;
    const slots = new ReadSlots(1);
    expect(slots.tryAcquire()).toBe(true);
    const controller = new CognitionController(memory, { tryAcquire: () => true } as unknown as SignInRateLimiter, slots, noLog, openBudget);
    expect(await statusOf(controller.search(req, PROJECT, '\u200b\u2060'))).toBe(400);
    expect(slots.inFlight).toBe(1);
    expect(reads).toBe(0);
  });

  it('a read that throws still frees its slot', async () => {
    const memory = { readVisible: async () => { throw new MemoryReadBudgetExceeded(); } } as unknown as MemoryRepository;
    const slots = new ReadSlots(1);
    const controller = new CognitionController(memory, { tryAcquire: () => true } as unknown as SignInRateLimiter, slots, noLog, openBudget);
    await expect(controller.search(req, PROJECT, 'portfolio')).rejects.toBeInstanceOf(MemoryReadBudgetExceeded);
    expect(slots.inFlight).toBe(0);
  });

  it('a valid query reaches the read (control)', async () => {
    const h = harness(true);
    expect(await statusOf(h.controller.search(req, PROJECT, 'portfolio'))).toBe(404);
    expect(h.reads()).toBe(1);
    expect(h.slots.inFlight).toBe(0); // a not-found read frees its slot too
  });
});

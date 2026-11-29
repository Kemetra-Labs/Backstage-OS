// BACK-183 residual (security M2): one per-user, per-workspace read budget shared by every route that writes the evidence
// access log. Controller level with fake repositories and an injected clock: a refused request reaches no repository, so
// nothing is read and no evidence.read row is written. The real-store version is test/http/read-limit-http.spec.ts.
import { HttpException } from '@nestjs/common';
import type { EvidenceReadLogger } from '../../src/audit/evidence-read-log';
import { EVIDENCE_READS_PER_MINUTE, evidenceReadLimiter } from '../../src/audit/evidence-read-limit';
import type { SignInRateLimiter } from '../../src/auth/sign-in-rate-limiter';
import type { WorkspaceRequest } from '../../src/auth/workspace.guard';
import { CognitionController } from '../../src/cognition/cognition.controller';
import { ReadSlots } from '../../src/cognition/read-slots';
import { EvidenceController } from '../../src/evidence/evidence.controller';
import type { EvidenceRepository } from '../../src/evidence/evidence.repository';
import { WriteRateLimiter } from '../../src/http/write-rate-limiter';
import { InvestigationController } from '../../src/investigations/investigation.controller';
import type { InvestigationRepository } from '../../src/investigations/investigation.repository';
import type { MemoryRepository } from '../../src/memory/memory.repository';
import { PortfolioController } from '../../src/portfolio/portfolio.controller';
import type { PortfolioRepository } from '../../src/portfolio/portfolio.repository';

const WS = '00000000-0000-4000-8000-0000000000aa';
const WS2 = '00000000-0000-4000-8000-0000000000ab';
const USER = '00000000-0000-4000-8000-0000000000bb';
const USER2 = '00000000-0000-4000-8000-0000000000bc';
const ID = '00000000-0000-4000-8000-000000000001';
const RECORD = { id: ID, type: 'Observation', state: 'ok' };

const reqOf = (workspaceId = WS, userId = USER) => ({ workspace: { workspaceId, userId }, requestId: 'req-00000001' }) as unknown as WorkspaceRequest;

const statusOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return 200;
  } catch (e) {
    return e instanceof HttpException ? e.getStatus() : -1;
  }
};

/** Every logged read route behind one shared limiter; `touched` counts each repository or logger call (a read or a log write). */
function harness() {
  let now = 1_000_000;
  let touched = 0;
  const limiter = evidenceReadLimiter(() => now);
  const evidenceRepo = {
    list: async () => { touched++; return [RECORD]; },
    get: async () => { touched++; return RECORD; },
    recentDecisions: async () => { touched++; return { items: [RECORD], nextCursor: null }; },
  } as unknown as EvidenceRepository;
  const investigations = { get: async () => { touched++; return { id: ID, title: 't', status: 'open' }; } } as unknown as InvestigationRepository;
  const portfolio = { list: async () => { touched++; return [{ id: ID }]; } } as unknown as PortfolioRepository;
  const memory = { readVisible: async () => { touched++; return { items: [] }; } } as unknown as MemoryRepository;
  const logReads: EvidenceReadLogger = async () => { touched++; };
  const allowAll = { tryAcquire: () => true } as unknown as SignInRateLimiter;
  const evidence = new EvidenceController(evidenceRepo, new WriteRateLimiter(() => now), limiter);
  const investigation = new InvestigationController(investigations, evidenceRepo, new WriteRateLimiter(() => now), limiter);
  const portfolioCtl = new PortfolioController(portfolio, limiter);
  const cognition = new CognitionController(memory, allowAll, new ReadSlots(4), logReads, limiter);
  const routes = {
    'GET /evidence': (r: WorkspaceRequest) => evidence.list(r, {}),
    'GET /evidence/:id': (r: WorkspaceRequest) => evidence.get(r, ID),
    'GET /decisions': (r: WorkspaceRequest) => evidence.decisions(r, {}),
    'GET /investigations/:id': (r: WorkspaceRequest) => investigation.get(r, ID),
    'GET /portfolio/:id': (r: WorkspaceRequest) => portfolioCtl.get(r, ID),
    'GET /cognition/projects/:id/search': (r: WorkspaceRequest) => cognition.search(r, ID, 'portfolio'),
  } as const;
  return { routes, touched: () => touched, tick: (ms: number) => { now += ms; } };
}

const ROUTES = Object.keys(harness().routes) as (keyof ReturnType<typeof harness>['routes'])[];

describe('the shared evidence read budget (BACK-183 residual M2)', () => {
  it('is a named default of 120 logged-read requests per minute', () => {
    expect(EVIDENCE_READS_PER_MINUTE).toBe(120);
  });

  it.each(ROUTES)('%s: over the budget answers 429, reads nothing and logs nothing', async (route) => {
    const h = harness();
    for (let i = 0; i < EVIDENCE_READS_PER_MINUTE; i++) expect(await statusOf(h.routes[route](reqOf()))).toBe(200);
    const before = h.touched();
    expect(await statusOf(h.routes[route](reqOf()))).toBe(429);
    expect(h.touched()).toBe(before);
  });

  it('is one budget across every logged route', async () => {
    const h = harness();
    for (let i = 0; i < EVIDENCE_READS_PER_MINUTE; i++) expect(await statusOf(h.routes[ROUTES[i % ROUTES.length]!](reqOf()))).toBe(200);
    for (const route of ROUTES) expect(await statusOf(h.routes[route](reqOf()))).toBe(429);
  });

  it('is per user and per workspace: another user, or the same user in another workspace, is unaffected', async () => {
    const h = harness();
    for (let i = 0; i < EVIDENCE_READS_PER_MINUTE; i++) await h.routes['GET /evidence/:id'](reqOf());
    expect(await statusOf(h.routes['GET /evidence/:id'](reqOf()))).toBe(429);
    expect(await statusOf(h.routes['GET /evidence/:id'](reqOf(WS, USER2)))).toBe(200);
    expect(await statusOf(h.routes['GET /evidence/:id'](reqOf(WS2, USER)))).toBe(200);
  });

  it('resets with the window', async () => {
    const h = harness();
    for (let i = 0; i < EVIDENCE_READS_PER_MINUTE; i++) await h.routes['GET /evidence'](reqOf());
    h.tick(59_999);
    expect(await statusOf(h.routes['GET /evidence'](reqOf()))).toBe(429);
    h.tick(1);
    expect(await statusOf(h.routes['GET /evidence'](reqOf()))).toBe(200);
  });

  it('under the budget the answers are unchanged', async () => {
    const h = harness();
    expect(await h.routes['GET /evidence'](reqOf())).toEqual({ items: [RECORD] });
    expect(await h.routes['GET /evidence/:id'](reqOf())).toEqual(RECORD);
    expect(await h.routes['GET /decisions'](reqOf())).toEqual({ items: [RECORD], nextCursor: null });
    expect(await h.routes['GET /investigations/:id'](reqOf())).toEqual({ id: ID, title: 't', status: 'open', evidence: [RECORD] });
    expect(await h.routes['GET /portfolio/:id'](reqOf())).toEqual({ id: ID });
  });

  it('the cognition search keeps its own tighter limit too: refused there, it spends nothing of the shared budget', async () => {
    let now = 0;
    const shared = evidenceReadLimiter(() => now);
    const memory = { readVisible: async () => ({ items: [] }) } as unknown as MemoryRepository;
    const own = { tryAcquire: () => false } as unknown as SignInRateLimiter;
    const cognition = new CognitionController(memory, own, new ReadSlots(4), async () => undefined, shared);
    expect(await statusOf(cognition.search(reqOf(), ID, 'portfolio'))).toBe(429);
    const evidence = new EvidenceController({ get: async () => RECORD } as unknown as EvidenceRepository, new WriteRateLimiter(() => now), shared);
    for (let i = 0; i < EVIDENCE_READS_PER_MINUTE; i++) expect(await statusOf(evidence.get(reqOf(), ID))).toBe(200);
  });
});

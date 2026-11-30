// COG-07 live read (BACK-110, owner decision 2026-11-27): search over the reader's memory projection for one
// project. Database mode only, read-only. The global AuthGuard requires a live session; WorkspaceGuard requires
// `evidence.read` (no new capability). The persona header is never read. A project the caller may not see,
// one that does not exist and a malformed id all answer the same 404. Reads are rate limited per user, so the
// memory read is never an unbounded per-request cost.
// BACK-156 C3: a sibling plan read (`GET .../plan?scope=KEY`) answers task readiness from declared Jira Blocks links
// through src/plans, with the same guard, capability, limits, slots, budget, identical 404 and access log as search.
import { BadRequestException, Controller, Get, HttpException, Inject, NotFoundException, Param, Query, Req, UseGuards } from '@nestjs/common';
import { admitRead, EVIDENCE_READ_LIMITER, type EvidenceReadLimiter } from '../audit/evidence-read-limit';
import { readLog, type EvidenceReadLogger } from '../audit/evidence-read-log';
import { RequireCapability, WorkspaceGuard, type WorkspaceRequest } from '../auth/workspace.guard';
import type { SignInRateLimiter } from '../auth/sign-in-rate-limiter';
import { UUID } from '../evidence/evidence.types';
import type { MemoryRepository } from '../memory/memory.repository';
import { PROJECT_KEY } from '../plans/plan.projection';
import { planReadiness } from '../plans/plan.readiness';
import type { PlanReadiness, PlanTask } from '../plans/plan.types';
import { isSearchableQuery, search } from '../retrieval/retrieval.search';
import type { ReadSlots } from './read-slots';

export const COGNITION_MEMORY = Symbol('KAWALYS_COGNITION_MEMORY');
export const COGNITION_LIMITER = Symbol('KAWALYS_COGNITION_LIMITER');
export const COGNITION_SLOTS = Symbol('KAWALYS_COGNITION_SLOTS');
/** BACK-183: writes the access log for the evidence behind the returned hits. */
export const COGNITION_READ_LOG = Symbol('KAWALYS_COGNITION_READ_LOG');
export const COGNITION_READS_PER_MINUTE = 30;
/**
 * Statement budget of the live memory read (DEC-1) and, separately, of the access-log write that follows it (BACK-155
 * F-3): each statement gets its own budget, so one request can spend up to about twice this plus BEGIN/COMMIT. Past it
 * the statement is cancelled and rolled back, and the route answers the generic error body, never a partial result.
 * 2 s is a conservative, reversible default: DEC-1's 500 ms interactive bar needs the prepared cache (DEC-2 option A).
 * At Kawalys volume the S2 read measured 3.3 s at 7 days and 98 s at 180 days (BACK-154, 2026-11-28), so on real
 * data every live read fails closed until that cache exists.
 */
export const COGNITION_READ_BUDGET_MS = 2_000;
const TOO_MANY_REQUESTS = 429;
const SERVICE_UNAVAILABLE = 503;

export interface CognitionHit {
  /** Null when the item has no title. */
  readonly title: string | null;
  readonly kind: string;
  readonly sourceRef: string;
  readonly status: string;
  readonly tier: string;
}

export interface CognitionSearchBody {
  readonly query: string;
  readonly outcome: string;
  readonly totalMatches: number;
  readonly truncated: boolean;
  readonly hits: readonly CognitionHit[];
  readonly retrievalPolicyVersion: string;
}

/** A plan task as the route returns it: sources are named by their ref only, as search does (no source ids). */
export interface CognitionPlanTask extends Omit<PlanTask, 'identity' | 'supporting'> {
  readonly sourceRef: string;
  readonly supporting: readonly { readonly sourceRef: string; readonly kind: string; readonly basis: string; readonly evidence: readonly string[] }[];
}

export interface CognitionPlanBody extends Omit<PlanReadiness, 'tasks'> {
  readonly tasks: readonly CognitionPlanTask[];
}

const evidenceOf = (plan: PlanReadiness): string[] =>
  plan.tasks.flatMap((t) => [...t.evidence, ...t.dependencies.flatMap((d) => d.evidence), ...t.supporting.flatMap((s) => s.evidence)]);

const bodyOf = (plan: PlanReadiness): CognitionPlanBody => ({
  ...plan,
  tasks: plan.tasks.map(({ identity, supporting, ...t }) => ({
    ...t,
    sourceRef: identity.sourceRef,
    supporting: supporting.map((s) => ({ sourceRef: s.identity.sourceRef, kind: s.identity.kind, basis: s.basis, evidence: s.evidence })),
  })),
});

@Controller('cognition')
@UseGuards(WorkspaceGuard)
export class CognitionController {
  constructor(
    @Inject(COGNITION_MEMORY) private readonly memory: MemoryRepository,
    // The sign-in limiter's fixed-window design, keyed here by user id.
    @Inject(COGNITION_LIMITER) private readonly limiter: SignInRateLimiter,
    // Reads in flight across the process (BACK-154): the rate limit alone does not bound concurrency.
    @Inject(COGNITION_SLOTS) private readonly slots: ReadSlots,
    @Inject(COGNITION_READ_LOG) private readonly logReads: EvidenceReadLogger,
    // BACK-183 M2: the read budget shared by every route that writes the evidence access log.
    @Inject(EVIDENCE_READ_LIMITER) private readonly reads: EvidenceReadLimiter,
  ) {}

  @Get('projects/:projectId/search')
  @RequireCapability('evidence.read')
  async search(@Req() req: WorkspaceRequest, @Param('projectId') projectId: string, @Query('q') q: unknown): Promise<CognitionSearchBody> {
    // Set by WorkspaceGuard; its absence is a wiring error, never a pass.
    const p = req.workspace;
    if (!p) throw new NotFoundException();
    // Counted before any read, so a flood never reaches the database.
    if (!this.limiter.tryAcquire(p.userId)) throw new HttpException('', TOO_MANY_REQUESTS);
    // Then the shared logged-read budget (BACK-183 M2): a search logs evidence reads like any other evidence route, so it
    // spends the same budget. Second, so a search refused by its own tighter limit spends none of it.
    admitRead(this.reads, p);
    // Cheap checks before the read, so a refused query never costs a database round trip or a slot (security review;
    // BACK-155 R2: format-only and over-long token queries included, with the same check search() applies).
    if (!isSearchableQuery(q)) throw new BadRequestException();
    if (!UUID.test(projectId)) throw new NotFoundException();
    return this.inSlot(async () => {
      const projection = await this.memory.readVisible({ workspaceId: p.workspaceId, userId: p.userId, projectId });
      if (!projection) throw new NotFoundException();
      const r = search(projection, q);
      // Unreachable after isSearchableQuery with the default options; kept so a future refusal still fails closed.
      if (r.outcome === 'invalid-query') throw new BadRequestException();
      // BACK-183: the evidence behind the returned hits is logged before the answer leaves; a failed write is a 500.
      await this.logReads(p.workspaceId, p.userId, r.hits.flatMap((h) => h.evidence), readLog(req.requestId, 'search'));
      return {
        query: q,
        outcome: r.outcome,
        totalMatches: r.totalMatches,
        truncated: r.truncated,
        hits: r.hits.map((h) => ({ title: h.title, kind: h.kind, sourceRef: h.identity.sourceRef, status: h.status, tier: h.tier })),
        retrievalPolicyVersion: r.retrievalPolicyVersion,
      };
    });
  }

  /**
   * BACK-156 C3: task readiness for one Jira project key. Advisory and read-only. A refused, too large or unavailable
   * plan is an explicit 200 answer that says so; an over-budget read is the generic error body, never a partial plan.
   */
  @Get('projects/:projectId/plan')
  @RequireCapability('evidence.read')
  async plan(@Req() req: WorkspaceRequest, @Param('projectId') projectId: string, @Query('scope') scope: unknown): Promise<CognitionPlanBody> {
    const p = req.workspace;
    if (!p) throw new NotFoundException();
    if (!this.limiter.tryAcquire(p.userId)) throw new HttpException('', TOO_MANY_REQUESTS);
    admitRead(this.reads, p);
    if (typeof scope !== 'string' || !PROJECT_KEY.test(scope)) throw new BadRequestException();
    if (!UUID.test(projectId)) throw new NotFoundException();
    return this.inSlot(async () => {
      const projection = await this.memory.readVisible({ workspaceId: p.workspaceId, userId: p.userId, projectId });
      if (!projection) throw new NotFoundException();
      const plan = planReadiness(projection, { projectKey: scope });
      // BACK-183: every evidence id the answer cites is logged before it leaves. `via` is the cognition route family: the
      // audit CHECK (migration 0007) has no `plan` value, and adding one is a schema change (BACK-156 C3 note).
      await this.logReads(p.workspaceId, p.userId, evidenceOf(plan), readLog(req.requestId, 'search'));
      return bodyOf(plan);
    });
  }

  /**
   * Runs one read and its access-log write inside one in-flight slot (BACK-154). BACK-155 F-3: the log write used to run
   * after the slot was freed, so the cap did not bound it. Taken for every valid id, visible or not, so being at capacity
   * says nothing about a project; at capacity the request is refused at once with the generic error body. The slot is
   * freed on every path. An admitted read may still wait for a pooled connection, up to POOL_CONNECT_TIMEOUT_MS per
   * checkout (BACK-155 R3), and each statement's budget starts once it runs.
   */
  private async inSlot<T>(work: () => Promise<T>): Promise<T> {
    if (!this.slots.tryAcquire()) throw new HttpException('', SERVICE_UNAVAILABLE);
    try {
      return await work();
    } finally {
      this.slots.release();
    }
  }
}

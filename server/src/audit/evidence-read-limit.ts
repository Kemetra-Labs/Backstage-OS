// The shared evidence read budget (BACK-183 residual, security M2). Every route that writes the evidence access log
// (evidence-read-log.ts) takes one unit of this budget before its first read, so a buggy poller cannot grow audit_events
// without bound (BACK-172: per-principal/workspace limits apply before expensive writes). Over the budget the route answers
// the uniform 429 (rate_limited, no-store; errors/envelope.ts) and reads nothing, so it writes no evidence.read row.
// REUSE of the BACK-172 write limiter (http/write-rate-limiter.ts): fixed window, keyed per workspace and principal, a hard
// cap on tracked keys (a new key past it is refused, fail closed). One instance is shared by every logged route
// (create-app.ts). Process-local, like every limiter here: right for the single BFF instance, reset on restart.
import { HttpException } from '@nestjs/common';
import type { WorkspacePrincipal } from '../auth/workspace-resolver';
import { WriteRateLimiter, writeLimitKey } from '../http/write-rate-limiter';

/**
 * Logged-read requests per minute per user and workspace. The heaviest screen, the live Investigation Room, makes at most 53
 * logged reads per load (GET /investigations/:id, GET /decisions, GET /evidence?projectId&type, and up to CITED_RESOLVE_MAX = 50
 * GET /evidence/:id in app/src/live/reads.ts); Portfolio makes none, the shadow search at most 5. 120 allows two worst-case room
 * loads in one minute (a load and the refresh after recording a decision) with room to spare, and caps a runaway client.
 */
export const EVIDENCE_READS_PER_MINUTE = 120;

export const EVIDENCE_READ_LIMITER = Symbol('KAWALYS_EVIDENCE_READ_LIMITER');

export type EvidenceReadLimiter = Pick<WriteRateLimiter, 'tryAcquire'>;

export const evidenceReadLimiter = (now: () => number): WriteRateLimiter => new WriteRateLimiter(now, EVIDENCE_READS_PER_MINUTE);

/** Takes one unit of the principal's read budget, or refuses the request with 429 before anything is read or logged. */
export function admitRead(limiter: EvidenceReadLimiter, p: Pick<WorkspacePrincipal, 'workspaceId' | 'userId'>): void {
  if (!limiter.tryAcquire(writeLimitKey(p.workspaceId, p.userId, 'evidence.read'))) throw new HttpException('', 429);
}

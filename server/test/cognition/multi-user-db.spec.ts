// BACK-155 residual R6: isolation between several users of ONE workspace for the cognitive core search.
// Today only the owner role can sign in, so a second user cannot reach the route over HTTP. What decides
// a user's view is the user id the route hands to the memory read: the controller passes the session's
// p.userId (pinned in cognition.controller.spec.ts; AuthGuard, WorkspaceGuard and the capability check are
// covered by cognition-db.spec.ts and cognition.guard.spec.ts). The S2 statement then filters on that user's
// active source_grants. These cases drive the real controller and the real S2 SQL with one request principal
// per user, on disposable Docker PostgreSQL, with synthetic data only.
//
// Users: the owner (every source), member one (granted only project A's GitHub source) and member two
// (granted only project B's GitHub source). Members hold grants but no membership row (memberships only
// allow role 'owner'), which is how a future member role would get its scope.
// Out of scope here: HumanDecisions never reach this route (the S2 read takes only Observations);
// other workspaces are refused by forced RLS (cognition-db.spec.ts, second-project-db.spec.ts).
import { randomUUID } from 'node:crypto';
import { HttpException, NotFoundException } from '@nestjs/common';
import { evidenceReadLimiter } from '../../src/audit/evidence-read-limit';
import { evidenceReadLogger } from '../../src/audit/evidence-read-log';
import { SignInRateLimiter } from '../../src/auth/sign-in-rate-limiter';
import type { WorkspaceRequest } from '../../src/auth/workspace.guard';
import { CognitionController, COGNITION_READS_PER_MINUTE } from '../../src/cognition/cognition.controller';
import { COGNITION_READS_IN_FLIGHT, ReadSlots } from '../../src/cognition/read-slots';
import { runWithWorkspaceContext } from '../../src/db/workspace-context';
import { canonicalJson } from '../../src/memory/memory.canonical';
import { MemoryRepository, type MemoryReadInput } from '../../src/memory/memory.repository';
import type { MemoryProjection, MemoryRow } from '../../src/memory/memory.types';
import { search } from '../../src/retrieval/retrieval.search';
import { freshIds, reconnect, startStore, stopStore, type StoreHarness } from '../db/store-harness';
import { at, jiraIssue, pr, REPO } from '../memory/memory.fixture';

let h: StoreHarness;
let memory: MemoryRepository;
let controller: CognitionController;
const ids = freshIds();
const memberOne = randomUUID();
const memberTwo = randomUUID();
let jiraA = '';
let projectB = '';
let ghB = '';
/** Evidence ids per source, to check exactly what each user's access log holds. */
const evidenceOf = new Map<string, string[]>();
const REPO_B = 'github:kemetra-labs/second-repo';
const NO_SUCH_PROJECT = '00000000-0000-4000-8000-00000000dead';
/** Fixed, so two views of the same data compare equal; far ahead, so every ingested row is known. */
const KNOWN_AT = new Date('2099-01-01T00:00:00.000Z');
const obs = (id: string) => ({ id, observedAt: at('11:55') });
const sorted = (xs: readonly string[]) => [...xs].sort();
const sourcesOf = (p: MemoryProjection) => sorted([...new Set(p.items.map((i) => i.sourceId))]);

async function ingest(sourceId: string, rows: readonly MemoryRow[], sourceRef?: (r: MemoryRow) => string): Promise<void> {
  const out = await h.repo.ingest(
    ids.ws,
    rows.map((r) => ({ sourceId, type: 'Observation' as const, state: r.state, sourceRef: sourceRef ? sourceRef(r) : r.sourceRef, observedAt: new Date(r.observedAt), payload: { ...r.payload } })),
  );
  evidenceOf.set(sourceId, [...(evidenceOf.get(sourceId) ?? []), ...out]);
}

async function grant(userId: string, sourceId: string): Promise<void> {
  await runWithWorkspaceContext(h.db.app, ids.ws, (c) => c.query('INSERT INTO source_grants (workspace_id, source_id, user_id) VALUES ($1, $2, $3)', [ids.ws, sourceId, userId]));
}

async function revoke(userId: string, sourceId: string): Promise<void> {
  await runWithWorkspaceContext(h.db.app, ids.ws, (c) =>
    c.query('UPDATE source_grants SET revoked_at = now() WHERE source_id = $1 AND user_id = $2 AND revoked_at IS NULL', [sourceId, userId]),
  );
}

const input = (userId: string, projectId: string): MemoryReadInput => ({ workspaceId: ids.ws, userId, projectId, knownAt: KNOWN_AT });

/** A visible projection, failing readably (not with a TypeError) when the project is hidden. */
async function visible(userId: string, projectId: string): Promise<MemoryProjection> {
  const p = await memory.readVisible(input(userId, projectId));
  expect(p).not.toBeNull();
  return p!;
}

/** One user's whole view of a project through the memory read: null when hidden, else a canonical string. */
async function view(userId: string, projectId: string): Promise<string | null> {
  const p = await memory.readVisible({ ...input(userId, projectId), effectiveAt: new Date(at('12:00')), evaluationAt: new Date(at('12:00')) });
  return p === null ? null : canonicalJson({ projection: p, searches: ['rollout', 'synthetic', 'BACK-1'].map((q) => search(p, q)) });
}

const req = (userId: string): WorkspaceRequest =>
  ({ workspace: { workspaceId: ids.ws, userId, role: 'owner', capabilities: ['evidence.read'] }, requestId: randomUUID() }) as unknown as WorkspaceRequest;

const newController = (perMinute = COGNITION_READS_PER_MINUTE) =>
  new CognitionController(memory, new SignInRateLimiter(Date.now, perMinute), new ReadSlots(COGNITION_READS_IN_FLIGHT), evidenceReadLogger(h.db.app), evidenceReadLimiter(Date.now));

/** Distinct evidence ids that search reads were logged against under this user id. */
async function loggedFor(userId: string): Promise<string[]> {
  const { rows } = await h.db.admin.query<{ target_id: string }>(
    `SELECT DISTINCT target_id FROM kawalys.audit_events
      WHERE workspace_id = $1 AND actor_user_id = $2 AND action = 'evidence.read' AND metadata->>'via' = 'search'`,
    [ids.ws, userId],
  );
  return sorted(rows.map((r) => r.target_id));
}

beforeAll(async () => {
  h = await startStore(ids, { provider: 'github', externalRef: 'kemetra-labs/backstage-os' });
  memory = new MemoryRepository(h.db.app);
  controller = newController();
  await h.db.admin.query('INSERT INTO kawalys.users (id) VALUES ($1), ($2)', [memberOne, memberTwo]);

  // Project A: the owner's GitHub source (from startStore) and a Jira source.
  jiraA = await h.repo.connectSource(ids.ws, ids.owner, { projectId: h.projectId, provider: 'jira', externalRef: 'a-synthetic.atlassian.net' });
  await ingest(h.sourceId, [pr(1, { title: 'Rollout plan for BACK-1', state: 'open', updatedAt: at('11:00') }, obs('a1'))]);
  await ingest(jiraA, [jiraIssue('BACK-1', { updatedAt: at('11:00') }, obs('a2'))]);

  // Project B: same workspace, one GitHub source whose PR also matches "rollout".
  projectB = await h.repo.createProject(ids.ws, ids.owner, { key: 'second', name: 'Second' });
  ghB = await h.repo.connectSource(ids.ws, ids.owner, { projectId: projectB, provider: 'github', externalRef: 'kemetra-labs/second-repo' });
  await ingest(ghB, [pr(1, { title: 'Rollout in the second project', state: 'open', updatedAt: at('11:00') }, obs('b1'))], (r) => r.sourceRef.replace(REPO, REPO_B));

  await grant(memberOne, h.sourceId);
  await grant(memberTwo, ghB);
}, 240_000);

afterAll(async () => {
  await stopStore(h);
}, 60_000);

describe('several users of one workspace (BACK-155 R6)', () => {
  it('each user sees exactly the sources they are granted, in the same project', async () => {
    const owner = await visible(ids.owner, h.projectId);
    const one = await visible(memberOne, h.projectId);
    const two = await visible(memberTwo, projectB);
    expect(sourcesOf(owner)).toEqual(sorted([h.sourceId, jiraA]));
    expect(sourcesOf(one)).toEqual([h.sourceId]);
    expect(sourcesOf(two)).toEqual([ghB]);
    // The Jira issue the owner finds is not there for member one: no hit, no count, no content.
    expect(search(owner, 'synthetic')).toMatchObject({ outcome: 'match', totalMatches: 1 });
    expect(search(one, 'synthetic')).toMatchObject({ outcome: 'no-match', totalMatches: 0 });
    const oneText = JSON.stringify(one);
    for (const leak of [jiraA, 'jira:BACK', 'Synthetic BACK-1', ...evidenceOf.get(jiraA)!]) expect(oneText).not.toContain(leak);
    // Member two sees nothing of project A at all.
    const twoText = JSON.stringify(two);
    for (const leak of [h.sourceId, jiraA, REPO, 'Rollout plan', 'Synthetic BACK-1', ...evidenceOf.get(h.sourceId)!, ...evidenceOf.get(jiraA)!]) {
      expect(twoText).not.toContain(leak);
    }
  });

  it('a project where the user holds no grant reads exactly like one that does not exist', async () => {
    expect(await memory.readVisible(input(memberTwo, h.projectId))).toBeNull();
    expect(await memory.readVisible(input(memberOne, projectB))).toBeNull();
    expect(await memory.readVisible(input(memberOne, NO_SUCH_PROJECT))).toBeNull();
    expect(await memory.readVisible(input(memberTwo, projectB))).not.toBeNull();
  });

  it('through the route, each user gets only their own hits, and the access log holds exactly what each was shown', async () => {
    const one = await controller.search(req(memberOne), h.projectId, 'rollout');
    const two = await controller.search(req(memberTwo), projectB, 'rollout');
    expect(one.hits.map((x) => x.sourceRef)).toEqual([`${REPO}#pull/1`]);
    expect(two.hits.map((x) => x.sourceRef)).toEqual([`${REPO_B}#pull/1`]);
    expect(await controller.search(req(memberOne), h.projectId, 'synthetic')).toMatchObject({ outcome: 'no-match', hits: [] });
    // The owner reads both projects, so all three actors log against overlapping evidence.
    await controller.search(req(ids.owner), h.projectId, 'rollout');
    await controller.search(req(ids.owner), h.projectId, 'synthetic');
    await controller.search(req(ids.owner), projectB, 'rollout');

    expect(await loggedFor(memberOne)).toEqual(sorted(evidenceOf.get(h.sourceId)!));
    expect(await loggedFor(memberTwo)).toEqual(sorted(evidenceOf.get(ghB)!));
    expect(await loggedFor(ids.owner)).toEqual(sorted([...evidenceOf.get(h.sourceId)!, ...evidenceOf.get(jiraA)!, ...evidenceOf.get(ghB)!]));
  });

  it("through the route, another user's project and a nonexistent one refuse the same way, and log nothing", async () => {
    const before = await loggedFor(memberTwo);
    for (const project of [h.projectId, NO_SUCH_PROJECT]) {
      await expect(controller.search(req(memberTwo), project, 'rollout')).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(await loggedFor(memberTwo)).toEqual(before);
  });

  it("the read rate limit is per user: one member's exhausted window does not refuse another", async () => {
    const limited = newController(2);
    await limited.search(req(memberOne), h.projectId, 'rollout');
    await limited.search(req(memberOne), h.projectId, 'rollout');
    const refused = await limited.search(req(memberOne), h.projectId, 'rollout').catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(HttpException);
    expect((refused as HttpException).getStatus()).toBe(429);
    expect((await limited.search(req(memberTwo), projectB, 'rollout')).outcome).toBe('match');
  });

  it("revoking one member's grant hides the project from them and changes nothing for the others", async () => {
    const ownerA = await view(ids.owner, h.projectId);
    const twoB = await view(memberTwo, projectB);
    await revoke(memberOne, h.sourceId);
    try {
      expect(await view(memberOne, h.projectId)).toBeNull();
      await expect(controller.search(req(memberOne), h.projectId, 'rollout')).rejects.toBeInstanceOf(NotFoundException);
      expect(await view(ids.owner, h.projectId)).toBe(ownerA);
      expect(await view(memberTwo, projectB)).toBe(twoB);
    } finally {
      await grant(memberOne, h.sourceId); // restore, even if an assertion failed
    }
  });

  it("the owner disconnecting a source revokes only the owner's grant: a member holding the same source keeps it", async () => {
    const one = await view(memberOne, h.projectId);
    expect(one).not.toBeNull();
    await h.repo.disconnectSource(ids.ws, ids.owner, h.sourceId);
    try {
      expect(sourcesOf(await visible(ids.owner, h.projectId))).toEqual([jiraA]);
      expect(await view(memberOne, h.projectId)).toBe(one);
    } finally {
      await reconnect(h, ids.owner, h.sourceId); // restore, so no later case depends on this one
    }
  });
});

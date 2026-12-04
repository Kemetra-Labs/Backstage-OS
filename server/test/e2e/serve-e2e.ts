// Test-only (BACK-51 P4): the BFF on a disposable Docker Postgres with the fake identity verifier, for the
// live Playwright suite. Loopback only, never under src/. Run from server/ (migrations resolve from cwd).
// Writes KAWALYS_E2E_SEED_FILE with the seeded ids, including a foreign workspace the owner must never see.
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { runWithWorkspaceContext } from '../../src/db/workspace-context';
import { createApp } from '../../src/create-app';
import { loadCuratedProductMap } from '../../src/portfolio/product-map-file';
import { EvidenceRepository, LIST_LIMIT } from '../../src/evidence/evidence.repository';
import { SEED, seedLocal } from '../../src/ops/local-stack';
import { FakeIdentityVerifier, OWNER } from '../auth/_helpers';
import { startKawalysDb, stopKawalysDb, type KawalysDb } from '../db/kawalys-db';
import { effectiveE2eEnv } from './e2e-env';
import { approveAll } from '../evidence/approve-all-policy';
import { observeRepository } from '../../src/connectors/github/github.observer';
import { ok, ScriptedTransport } from '../connectors/github/github.fixture';

const HOST = '127.0.0.1';
const PORT = 8787;
const HOOK_PORT = 8788;
const FOREIGN_PROJECT = 'Foreign Project (synthetic)';
// BACK-120: the seeded repositories' synthetic pull requests. They go through the real GitHub observer (the same code a real
// read runs) over a scripted transport, so the stored rows are exactly what GET /portfolio/:projectId serves; no network.
const OWNER_PR = { number: 42, title: 'Synthetic owner pull request', draft: false };
const FOREIGN_PR = { number: 77, title: 'Synthetic foreign pull request', draft: false };
const REPO_IDS = { owner: 515151, foreign: 626262 } as const;
// BACK-143: each synthetic PR also has check runs (2 passed, 1 in progress, 1 skipped: not "all passed") and reviews (an approval on
// an older commit, a change request on the head). They are read through the same observer and the real allowlisted paths.
const HEAD_SHA = 'c0ffee0123456789c0ffee0123456789c0ffee01';
const OLD_SHA = '1'.repeat(40);

async function observeSynthetic(repo: EvidenceRepository, ws: string, sourceId: string, ref: string, repositoryId: number, pr: typeof OWNER_PR): Promise<void> {
  const script = {
    [`/repos/${ref}`]: ok({ id: repositoryId, full_name: ref, private: true, default_branch: 'main', archived: false, pushed_at: new Date().toISOString() }),
    [`/repos/${ref}/pulls`]: ok([{ ...pr, state: 'open', head: { sha: HEAD_SHA }, updated_at: new Date(Date.now() - 90 * 60_000).toISOString(), html_url: `https://github.com/${ref}/pull/${pr.number}` }]),
    [`/repos/${ref}/issues`]: ok([]),
    [`/repos/${ref}/commits/${HEAD_SHA}/check-runs`]: ok({
      total_count: 4,
      check_runs: [
        { status: 'completed', conclusion: 'success', completed_at: new Date().toISOString() },
        { status: 'completed', conclusion: 'success', completed_at: new Date().toISOString() },
        { status: 'in_progress', conclusion: null },
        { status: 'completed', conclusion: 'skipped', completed_at: new Date().toISOString() },
      ],
    }),
    [`/repos/${ref}/pulls/${pr.number}/reviews`]: ok([
      { user: { id: 1 }, state: 'APPROVED', commit_id: OLD_SHA, submitted_at: new Date(Date.now() - 80 * 60_000).toISOString() },
      { user: { id: 2 }, state: 'CHANGES_REQUESTED', commit_id: HEAD_SHA, submitted_at: new Date(Date.now() - 70 * 60_000).toISOString() },
    ]),
  };
  await repo.ingest(ws, await observeRepository(new ScriptedTransport(script), { sourceId, externalRef: ref, repositoryId }, new Date()));
}

// The signed-in owner holds an active grant on a synthetic source in the foreign workspace and the foreign investigation has
// linked evidence. A grant is the only thing that would let the owner read a source's evidence, so the workspace boundary
// (RLS plus the workspace filter), not a missing grant, is what hides this project, investigation and evidence.
async function seedForeign(db: KawalysDb, ownerUserId: string): Promise<{ investigationId: string; projectName: string; projectId: string; prNumber: number }> {
  const user = randomUUID();
  const ws = randomUUID();
  await db.admin.query('INSERT INTO kawalys.users (id) VALUES ($1)', [user]);
  await runWithWorkspaceContext(db.app, ws, async (c) => {
    await c.query('INSERT INTO workspaces (id, owner_user_id) VALUES ($1, $2)', [ws, user]);
    await c.query(`INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, [ws, user]);
  });
  const repo = new EvidenceRepository(db.app, approveAll());
  const projectId = await repo.createProject(ws, user, { key: 'foreign-project', name: FOREIGN_PROJECT });
  const investigationId = await repo.createInvestigation(ws, user, { projectId, title: 'Foreign investigation (synthetic)' });
  const sourceId = await repo.connectSource(ws, user, { projectId, provider: 'github', externalRef: 'foreign-org/foreign-repo' });
  await repo.ingest(ws, [
    {
      sourceId,
      type: 'Observation',
      state: 'ok',
      investigationId,
      sourceRef: 'github:foreign-org/foreign-repo#actions/runs/9001',
      observedAt: new Date(),
      payload: { synthetic: true, kind: 'workflow_run', workflow: 'foreign-ci', branch: 'main', conclusion: 'success' },
    },
  ]);
  await observeSynthetic(repo, ws, sourceId, 'foreign-org/foreign-repo', REPO_IDS.foreign, FOREIGN_PR);
  // The owner needs a user row and an active grant in the foreign workspace (no membership: grants alone gate evidence reads).
  await runWithWorkspaceContext(db.app, ws, (c) =>
    c.query('INSERT INTO source_grants (workspace_id, source_id, user_id) VALUES ($1, $2, $3)', [ws, sourceId, ownerUserId]),
  );
  return { investigationId, projectName: FOREIGN_PROJECT, projectId, prNumber: FOREIGN_PR.number };
}

// BACK-223 (AR-13): a separate synthetic project with two cases for the live cap tests, so no other spec's data moves. The key
// sorts after the seeded project (Portfolio and the Code Review Room pick the first), and both cases are backdated so the
// seeded case stays the newest investigation. "over" holds LIST_LIMIT + 1 visible records (the room must say it is capped);
// "atLimit" holds exactly LIST_LIMIT visible ones plus newer records of a source whose grant is revoked, which must never be
// shown, counted or make the case look capped.
const CAPPED = { key: 'zz-capped', name: 'Capped Project (synthetic)', repo: 'example-org/capped', hidden: 'example-org/capped-hidden', hiddenRows: 3 };

async function seedCapped(db: KawalysDb, ws: string, user: string): Promise<Record<string, unknown>> {
  const repo = new EvidenceRepository(db.app, approveAll());
  const projectId = await repo.createProject(ws, user, { key: CAPPED.key, name: CAPPED.name });
  const sourceId = await repo.connectSource(ws, user, { projectId, provider: 'github', externalRef: CAPPED.repo });
  const hiddenSourceId = await repo.connectSource(ws, user, { projectId, provider: 'github', externalRef: CAPPED.hidden });
  const overId = await repo.createInvestigation(ws, user, { projectId, title: 'Capped case (synthetic)' });
  const atLimitId = await repo.createInvestigation(ws, user, { projectId, title: 'At-limit case (synthetic)' });
  const base = Date.UTC(2026, 10, 20);
  const rows = (src: string, ref: string, inv: string, from: number, count: number, offset: number) =>
    Array.from({ length: count }, (_, i) => ({
      sourceId: src,
      investigationId: inv,
      type: 'Observation' as const,
      state: 'ok' as const,
      sourceRef: `github:${ref}#actions/runs/${from + i}`,
      observedAt: new Date(base + offset + i * 1000),
      payload: { synthetic: true, kind: 'workflow_run' },
    }));
  await repo.ingest(ws, rows(sourceId, CAPPED.repo, overId, 0, LIST_LIMIT + 1, 0));
  await repo.ingest(ws, rows(sourceId, CAPPED.repo, atLimitId, 10_000, LIST_LIMIT, 0));
  // Newer than every visible row, so a leak would sort to the top of the list.
  await repo.ingest(ws, rows(hiddenSourceId, CAPPED.hidden, atLimitId, 20_000, CAPPED.hiddenRows, 86_400_000));
  await db.admin.query('UPDATE kawalys.source_grants SET revoked_at = now() WHERE source_id = $1 AND user_id = $2', [hiddenSourceId, user]);
  await db.admin.query("UPDATE kawalys.investigations SET created_at = '2020-01-01T00:00:00Z' WHERE id = ANY($1::uuid[])", [[overId, atLimitId]]);
  const { rows: hidden } = await db.admin.query<{ id: string }>('SELECT id FROM kawalys.evidence WHERE source_id = $1 ORDER BY id', [hiddenSourceId]);
  if (hidden.length !== CAPPED.hiddenRows) throw new Error('e2e server: the hidden capped rows are missing');
  return { projectId, overId, atLimitId, hiddenSourceId, hiddenEvidenceIds: hidden.map((r) => r.id), hiddenRef: CAPPED.hidden, limit: LIST_LIMIT };
}

// TEST-ONLY hook (BACK-127): the live suite revokes and restores the owner's grants on the seeded project's sources, to prove a
// revoked record does not come back after a new sign-in. Loopback only, started with this test entry, never under src/.
function startGrantHook(db: KawalysDb, projectId: string): Promise<Server> {
  const inProject = 'source_id IN (SELECT id FROM kawalys.sources WHERE project_id = $1)';
  const server = createServer((req, res) => {
    const done = (code: number) => { res.statusCode = code; res.end(); };
    const run = async (): Promise<void> => {
      // BACK-61: read-only view of the audit row behind a decision, so the walk can compare it with what the API reports.
      const auditMatch = /^\/audit\/decision\/([0-9a-f-]{36})$/.exec(req.url ?? '');
      if (req.method === 'GET' && auditMatch) {
        const { rows } = await db.admin.query(
          `SELECT action, actor_user_id, target_type, request_id FROM kawalys.audit_events WHERE target_id = $1 AND action = 'decision.recorded'`,
          [auditMatch[1]],
        );
        res.setHeader('content-type', 'application/json');
        res.statusCode = 200;
        res.end(JSON.stringify(rows));
        return;
      }
      if (req.method !== 'POST') return done(405);
      if (req.url === '/grants/revoke') await db.admin.query(`UPDATE kawalys.source_grants SET revoked_at = now() WHERE revoked_at IS NULL AND ${inProject}`, [projectId]);
      else if (req.url === '/grants/restore')
        await db.admin.query(
          `INSERT INTO kawalys.source_grants (workspace_id, source_id, user_id)
           SELECT DISTINCT g.workspace_id, g.source_id, g.user_id FROM kawalys.source_grants g
            WHERE g.${inProject} AND NOT EXISTS (SELECT 1 FROM kawalys.source_grants a WHERE a.source_id = g.source_id AND a.user_id = g.user_id AND a.revoked_at IS NULL)`,
          [projectId],
        );
      else return done(404);
      done(204);
    };
    run().catch(() => done(500));
  });
  // Resolves once bound; a binding failure (port in use) rejects, so main's startup catch cleans up the database.
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(HOOK_PORT, HOST, () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}

async function main(): Promise<void> {
  const seedFile = process.env['KAWALYS_E2E_SEED_FILE'] ?? '';
  if (seedFile === '') throw new Error('e2e server: KAWALYS_E2E_SEED_FILE is required');
  // Replace the whole environment with the effective one: inherited auth settings are dropped, the fixed ones applied.
  const effective = effectiveE2eEnv(process.env);
  for (const k of Object.keys(process.env)) delete process.env[k];
  Object.assign(process.env, effective);

  let db: KawalysDb | undefined;
  let app: INestApplication | undefined;
  let stopping = false;
  const stop = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    let code = 0;
    try {
      await app?.close();
      await stopKawalysDb(db);
    } catch (err) {
      process.stderr.write(`e2e server shutdown failed: ${err instanceof Error ? err.message : String(err)}
`);
      code = 1;
    } finally {
      process.exit(code);
    }
  };
  // Installed before the container starts, so a signal during the (slow) start still stops it.
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());

  db = await startKawalysDb();
  const pools = db;
  try {
    const seeded = await seedLocal({ app: pools.app, auth: pools.auth }, OWNER);
    const foreign = await seedForeign(pools, seeded.userId);
    const { rows: [own] } = await pools.admin.query<{ id: string; workspace_id: string }>('SELECT id, workspace_id FROM kawalys.sources WHERE project_id = $1', [seeded.projectId]);
    if (!own) throw new Error('e2e server: the seeded source is missing');
    await observeSynthetic(new EvidenceRepository(pools.app, approveAll()), own.workspace_id, own.id, SEED.repository, REPO_IDS.owner, OWNER_PR);
    const capped = await seedCapped(pools, own.workspace_id, seeded.userId);
    // BACK-230: the curated product map of the seeded workspace (the test seam; production loads the committed file). Two synthetic
    // products, one per seeded project, so the live Living City has buildings to show. The foreign workspace has no map: its project
    // stays out of every city this owner reads.
    const provenance = { by: 'owner', at: '2026-12-04', basis: 'e2e synthetic' };
    const verified = { status: 'verified', provenance, supersedes: null, retract: false };
    const alphaId = randomUUID();
    const betaId = randomUUID();
    const curatedMap = loadCuratedProductMap({
      version: 1,
      workspaces: [
        {
          id: own.workspace_id,
          company: null,
          products: [
            { id: alphaId, key: 'e2e-alpha', name: 'E2E Alpha (synthetic)' },
            { id: betaId, key: 'e2e-beta', name: 'E2E Beta (synthetic)' },
          ],
          memberships: [
            { id: randomUUID(), productId: alphaId, projectId: seeded.projectId, ...verified },
            { id: randomUUID(), productId: betaId, projectId: capped['projectId'] as string, ...verified },
          ],
          mappings: [],
        },
      ],
    });
    writeFileSync(seedFile, JSON.stringify({ investigationId: seeded.investigationId, projectId: seeded.projectId, projectName: SEED.projectName, prNumber: OWNER_PR.number, sourceId: own.id, foreign, capped }));
    app = await createApp([], { verifier: new FakeIdentityVerifier() }, { database: { appPool: pools.app, authPool: pools.auth }, curatedMap });
    await app.listen(PORT, HOST);
    await startGrantHook(pools, seeded.projectId);
    process.stderr.write(`e2e server ready on http://${HOST}:${PORT}\n`);
  } catch (err) {
    await stopKawalysDb(pools).catch(() => undefined);
    throw err;
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`e2e server failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});

// Test-only: the real Nest app on a disposable Kawalys database, with the configured owner signed in.
// Shared by the route specs (portfolio, investigations) so each spec holds only its own cases.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { WorkspaceResolver } from '../../src/auth/workspace-resolver';
import { runWithWorkspaceContext } from '../../src/db/workspace-context';
import { createApp, type CreateAppOptions } from '../../src/create-app';
import { EvidenceRepository } from '../../src/evidence/evidence.repository';
import { FakeIdentityVerifier, OWNER, TOKENS } from '../auth/_helpers';
import { startKawalysDb, stopKawalysDb, type KawalysDb } from './kawalys-db';
import { testPool } from './pg-container';
import { approveAll } from '../evidence/approve-all-policy';

const ENV = { KAWALYS_DESCOPE_PROJECT_ID: 'PkawalysTest0001', KAWALYS_OWNER_SUBJECT: OWNER.subject };

export interface OwnerApp {
  readonly db: KawalysDb;
  readonly app: INestApplication;
  /** The owner's session cookie, `name=value`. */
  readonly cookie: string;
  readonly ws: string;
  readonly owner: string;
  readonly evidence: EvidenceRepository;
  stop(): Promise<void>;
}

/** Starts the database and the app, signs the owner in, and resolves their workspace. */
export async function startOwnerApp(extra: Omit<CreateAppOptions, 'database'> = {}): Promise<OwnerApp> {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  const db = await startKawalysDb();
  const appPool = testPool({ connectionString: db.appUrl, max: 4 });
  const authPool = testPool({ connectionString: db.authUrl, max: 4 });
  const app = await createApp([], { verifier: new FakeIdentityVerifier() }, { ...extra, database: { appPool, authPool } });
  const res = await request(app.getHttpServer()).post('/auth/session').set('Authorization', `Bearer ${TOKENS.owner}`);
  expect(res.status).toBe(200);
  const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? [])[0]!.split(';')[0]!;
  const me = (await new WorkspaceResolver(db.app, db.auth).forUser(res.body.user.id as string))!;
  return {
    db,
    app,
    cookie,
    ws: me.workspaceId,
    owner: me.userId,
    evidence: new EvidenceRepository(db.app, approveAll()),
    async stop() {
      await app.close().catch(() => undefined);
      await Promise.all([appPool, authPool].map((p) => p.end().catch(() => undefined)));
      await stopKawalysDb(db);
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    },
  };
}

/** How many evidence rows belong to an investigation (to prove a refused write wrote nothing). */
export async function evidenceCount(db: KawalysDb, ws: string, investigationId: string): Promise<number> {
  return runWithWorkspaceContext(db.app, ws, async (c) =>
    Number((await c.query<{ n: string }>('SELECT count(*) AS n FROM evidence WHERE investigation_id = $1', [investigationId])).rows[0]!.n),
  );
}

export function expectNotFound(res: request.Response): void {
  expect(res.status).toBe(404);
  expect(res.body.error.code).toBe('not_found');
}

/** Every path answers 404 without a session, and the persona header grants nothing. */
export async function expectSessionRequired(app: INestApplication, paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    expectNotFound(await request(app.getHttpServer()).get(path));
    expectNotFound(await request(app.getHttpServer()).get(path).set('x-kawalys-demo-persona', 'technical'));
  }
}

/** One project, source and investigation holding one observation: the fixture of the rate limit specs (BACK-172 G2, BACK-183 M2). */
export async function seedOneObservation(t: OwnerApp): Promise<{ investigationId: string; observationId: string }> {
  const { evidence, ws, owner } = t;
  const projectId = await evidence.createProject(ws, owner, { key: 'rl', name: 'Rate limit' });
  const sourceId = await evidence.connectSource(ws, owner, { projectId, provider: 'github', externalRef: 'kemetra-labs/rl' });
  const investigationId = await evidence.createInvestigation(ws, owner, { projectId, title: 'Limits' });
  const [observationId] = (await evidence.ingest(ws, [
    { sourceId, investigationId, type: 'Observation', state: 'ok', sourceRef: 'github:kemetra-labs/rl#pull/1', observedAt: new Date(), payload: {} },
  ])) as [string];
  return { investigationId, observationId };
}

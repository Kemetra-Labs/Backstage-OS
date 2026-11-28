// BACK-183 response parity with the app fixtures, the contract of evidence-parity.spec.ts (BACK-98): the "What Kawalys
// can read" page is not hand-written. This test seeds a disposable Postgres with the BACK-61 synthetic seed, adds a
// never-read Jira source and a revoked GitHub source, makes two logged reads, then builds each body exactly as
// GovernanceController does (real repositories, RLS, grants, the configured capability matrix and an approval policy
// equal to the seed's), and requires it to equal the committed app fixture:
//   GET /governance/access-log  -> app/src/fixture/access-log-response.json
//   GET /governance/read-scope  -> app/src/fixture/read-scope-response.json
// The app half (app/src/view/accessView.test.ts) requires both files to parse with nothing dropped. Ids and
// database-set times are normalised. Regenerate after an intended shape change with KAWALYS_WRITE_PARITY_FIXTURES=1.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { readLog } from '../../src/audit/evidence-read-log';
import { CAPABILITIES, capabilitiesFor } from '../../src/auth/capabilities';
import { runWithWorkspaceContext } from '../../src/db/workspace-context';
import { EvidenceRepository } from '../../src/evidence/evidence.repository';
import type { SourceApprovalPolicy } from '../../src/evidence/source-approval';
import { ACCESS_LOG_LIMIT, GovernanceRepository } from '../../src/governance/governance.repository';
import { generateLocalCredentials } from '../../src/ops/local-credentials';
import { localRuntimeUrls, prepareLocalDatabase, SEED, seedLocal, type SeedSummary } from '../../src/ops/local-stack';
import { MIGRATIONS_DIR } from '../db/kawalys-db';
import { startPgContainer, stopPgContainer, type PgContainer } from '../db/pg-container';
import { approveAll } from '../evidence/approve-all-policy';

const ROOT = existsSync(join(process.cwd(), '..', 'app')) ? join(process.cwd(), '..') : process.cwd();
const fixture = (name: string) => join(ROOT, 'app', 'src', 'fixture', name);

/** The app's fixture clock (app/src/view/githubReadView.ts FIXTURE_NOW). */
const NOW = Date.parse('2026-11-25T12:00:00.000Z');
/** Fields the database sets itself (`now()`). */
const DB_TIME_KEYS = new Set(['occurredAt', 'grantedAt', 'revokedAt', 'lastReadAt']);
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const REQ = 'parity-request-0001';

/** The seed's own policy (src/ops/local-stack.ts): only the seed repository is approved, for the seed project. */
const seedPolicy: SourceApprovalPolicy = {
  approvedIdentities: (key) => (key === SEED.projectKey ? [{ provider: 'github', externalRef: SEED.repository }] : []),
};

let base: PgContainer | undefined;
let app: pg.Pool;
let auth: pg.Pool;
let seed: SeedSummary;
let bodies: { accessLog: unknown; readScope: unknown };

/** Ids become stable placeholders in order of first appearance; database-set times become the fixture clock. */
function normalise(body: unknown): unknown {
  const ids = new Map<string, string>();
  const id = (u: string) => {
    const k = u.toLowerCase();
    if (!ids.has(k)) ids.set(k, `00000000-0000-4000-8000-${String(ids.size + 1).padStart(12, '0')}`);
    return ids.get(k)!;
  };
  const walk = (v: unknown, key?: string): unknown => {
    if (typeof v === 'string') return key && DB_TIME_KEYS.has(key) ? new Date(NOW).toISOString() : v.replace(UUID_RE, id);
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    return v;
  };
  return walk(JSON.parse(JSON.stringify(body)));
}

function matchesFixture(name: string, body: unknown): void {
  const path = fixture(name);
  if (process.env['KAWALYS_WRITE_PARITY_FIXTURES'] === '1') writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`);
  const committed = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  // The exact body on a mismatch, so a CI log is enough to regenerate the file.
  if (JSON.stringify(committed) !== JSON.stringify(body)) console.log(`${name} (server body):\n${JSON.stringify(body, null, 2)}`);
  expect(committed).toEqual(body);
}

beforeAll(async () => {
  base = await startPgContainer();
  const adminUrl = base.container.getConnectionUri();
  const creds = generateLocalCredentials();
  await prepareLocalDatabase(adminUrl, creds, {}, MIGRATIONS_DIR);
  const urls = localRuntimeUrls(adminUrl, creds);
  app = new pg.Pool({ connectionString: urls.app, max: 2 });
  auth = new pg.Pool({ connectionString: urls.auth, max: 2 });
  seed = await seedLocal({ app, auth }, undefined, NOW);
  const { workspaceId: ws, userId: owner, projectId } = seed;

  // Two more grants on the seed project: a Jira source never read, and a GitHub source whose grant was revoked.
  const writer = new EvidenceRepository(app, approveAll());
  await writer.connectSource(ws, owner, { projectId, provider: 'jira', externalRef: 'DEMO' });
  const legacy = await writer.connectSource(ws, owner, { projectId, provider: 'github', externalRef: 'example-org/demo-legacy' });
  await writer.disconnectSource(ws, owner, legacy);

  // Two logged reads, as EvidenceController makes them: one record, then the decisions page.
  const runId = await runWithWorkspaceContext(app, ws, async (c) =>
    (await c.query<{ id: string }>('SELECT id FROM evidence WHERE source_ref = $1', [`github:${SEED.repository}#actions/runs/1002`])).rows[0]!.id,
  );
  await writer.get(ws, owner, runId, readLog(REQ, 'get'));
  await writer.recentDecisions(ws, owner, { limit: 20 }, readLog(REQ, 'decisions'));

  // GovernanceController.accessLog and .readScope, with ONE id map (the log first).
  const gov = new GovernanceRepository(app, seedPolicy);
  const log = await gov.accessLog(ws, owner);
  const scope = await gov.readScope(ws, owner);
  const all = normalise({
    accessLog: { entries: log.entries, limit: ACCESS_LOG_LIMIT, capped: log.capped },
    readScope: { capabilities: [...capabilitiesFor('owner')], sources: scope.sources, capped: scope.capped },
  }) as { accessLog: unknown; readScope: unknown };
  bodies = all;
}, 180_000);

afterAll(async () => {
  await app?.end();
  await auth?.end();
  await stopPgContainer(base);
}, 60_000);

describe('governance response parity with the app fixtures (BACK-183)', () => {
  it('GET /governance/access-log: newest first, who, which record, how, and no content', () => {
    const body = bodies.accessLog as { entries: { via: string; evidenceType: string }[] };
    expect(body.entries.map((e) => `${e.via}/${e.evidenceType}`)).toEqual(['decisions/HumanDecision', 'get/Observation']);
    expect(JSON.stringify(body)).not.toContain('conclusion');
    matchesFixture('access-log-response.json', body);
  });

  it('GET /governance/read-scope: the configured capabilities and every grant, revoked and never read included', () => {
    const body = bodies.readScope as { sources: { grant: string; state: string | null; approved: boolean }[] };
    expect(body.sources.map((s) => `${s.grant}/${s.state}/${s.approved}`)).toEqual(['revoked/null/false', 'active/error/true', 'active/unknown/false']);
    matchesFixture('read-scope-response.json', body);
  });

  it('the app knows every capability the server can report, so a new one never turns the page into "could not be read"', () => {
    const view = readFileSync(join(ROOT, 'app', 'src', 'view', 'accessView.ts'), 'utf8');
    const block = /export const CAPABILITIES = \[([^\]]*)\]/.exec(view)?.[1] ?? '';
    const appList = [...block.matchAll(/'([a-z.]+)'/g)].map((m) => m[1]);
    expect([...appList].sort()).toEqual([...CAPABILITIES].sort());
  });
});

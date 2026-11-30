// BACK-49 (migration 0008): the two partial indexes behind the portfolio latest-read path exist with the exact predicates the
// query relies on. A partial index is used only when its predicate is implied by the query's WHERE clause, so a silently changed
// predicate would bring back the full-table scan measured in docs/planning/BACK-49/bounded-read-plan.md (section 7).
import { startKawalysDb, stopKawalysDb, type KawalysDb } from './kawalys-db';

let db: KawalysDb | undefined;

beforeAll(async () => {
  db = await startKawalysDb();
}, 180_000);

afterAll(async () => {
  await stopKawalysDb(db);
});

async function indexDef(name: string): Promise<string | undefined> {
  const { rows } = await db!.admin.query<{ indexdef: string }>(
    "SELECT indexdef FROM pg_indexes WHERE schemaname = 'kawalys' AND tablename = 'evidence' AND indexname = $1",
    [name],
  );
  return rows[0]?.indexdef;
}

describe('evidence latest-read indexes (BACK-49, migration 0008)', () => {
  it('evidence_latest_repository_read covers (source_id, received_at DESC) for repository-level observations only', async () => {
    const def = await indexDef('evidence_latest_repository_read');
    expect(def).toBeDefined();
    expect(def).toContain('(source_id, received_at DESC)');
    expect(def).toContain("type = 'Observation'");
    expect(def).toContain("'repository'");
    expect(def).toContain("'source_status'");
    expect(def).toContain("'endpoint'");
  });

  it('evidence_by_source_received covers (source_id, received_at) for observations only', async () => {
    const def = await indexDef('evidence_by_source_received');
    expect(def).toBeDefined();
    expect(def).toContain('(source_id, received_at)');
    expect(def).toContain("type = 'Observation'");
  });
});

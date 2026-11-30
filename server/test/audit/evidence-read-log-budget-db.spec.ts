// BACK-155 F-3: the access-log writer used by the cognition routes runs its transaction under a statement budget.
// Past it the INSERT is cancelled and rolled back (fail closed: the caller's request fails, nothing is logged half-way).
// Disposable Docker PostgreSQL, synthetic ids only.
import { randomUUID } from 'node:crypto';
import { evidenceReadLogger, readLog } from '../../src/audit/evidence-read-log';
import { testPool } from '../db/pg-container';
import { freshIds, startStore, stopStore, type StoreHarness } from '../db/store-harness';

let h: StoreHarness;
const ids = freshIds();
const BUDGET_MS = 300;
const QUERY_CANCELED = '57014';
/** Clock tolerance for the elapsed-time checks. */
const SLACK_MS = 20;

const rowsFor = async (target: string): Promise<number> =>
  Number((await h.db.admin.query<{ n: string }>('SELECT count(*) AS n FROM kawalys.audit_events WHERE target_id = $1', [target])).rows[0]!.n);

beforeAll(async () => {
  h = await startStore(ids);
}, 240_000);

afterAll(async () => {
  await stopStore(h);
}, 60_000);

describe('evidenceReadLogger budget', () => {
  it('refuses a budget that is not a positive safe integer', () => {
    for (const budgetMs of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => evidenceReadLogger(h.db.app, { budgetMs })).toThrow(RangeError);
    }
  });

  it('writes the rows when the table is free', async () => {
    const target = randomUUID();
    await evidenceReadLogger(h.db.app, { budgetMs: BUDGET_MS })(ids.ws, ids.owner, [target], readLog(null, 'search'));
    expect(await rowsFor(target)).toBe(1);
  });

  it('a write held past its budget is cancelled with query_canceled and leaves no row', async () => {
    const target = randomUUID();
    const locker = await h.db.admin.connect();
    try {
      await locker.query('BEGIN');
      await locker.query('LOCK TABLE kawalys.audit_events IN ACCESS EXCLUSIVE MODE');
      const started = Date.now();
      const err = await evidenceReadLogger(h.db.app, { budgetMs: BUDGET_MS })(ids.ws, ids.owner, [target], readLog(null, 'search')).catch((e: unknown) => e);
      expect((err as { code?: unknown }).code).toBe(QUERY_CANCELED);
      expect(Date.now() - started).toBeGreaterThanOrEqual(BUDGET_MS - SLACK_MS);
    } finally {
      await locker.query('ROLLBACK');
      locker.release();
    }
    expect(await rowsFor(target)).toBe(0);
  }, 30_000);

  it('the budget is local to its transaction: the same pooled connection runs the next statement without it', async () => {
    // One connection, so the client checked below is the one the logger used.
    const one = testPool({ connectionString: h.db.appUrl, max: 1 });
    try {
      const pid = async () => (await one.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
      const before = await pid();
      await evidenceReadLogger(one, { budgetMs: BUDGET_MS })(ids.ws, ids.owner, [randomUUID()], readLog(null, 'search'));
      expect(await pid()).toBe(before);
      expect((await one.query<{ statement_timeout: string }>('SHOW statement_timeout')).rows[0]!.statement_timeout).toBe('0');
    } finally {
      await one.end();
    }
  });
});

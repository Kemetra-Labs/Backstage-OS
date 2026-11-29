// Runner guard (BACK-174 S6), no database: each migration file's transaction sets transaction-local lock and
// statement timeouts BEFORE the file's SQL, so an automated deploy can never block production indefinitely.
// The real lock behaviour is proved against PostgreSQL in migrate.spec.ts (needs Docker; runs in CI).
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { MIGRATION_LOCK_TIMEOUT, MIGRATION_STATEMENT_TIMEOUT, runMigrations } from '../../src/db/migrate';

interface After { statement_timeout: string; lock_timeout: string; xid: string }
function fakePool(
  applied: { name: string; checksum: string }[] = [],
  after: After = { statement_timeout: '5min', lock_timeout: '5s', xid: '42' },
): { pool: pg.Pool; sql: string[] } {
  const sql: string[] = [];
  const client = {
    query: async (text: string) => {
      sql.push(text.replace(/\s+/g, ' ').trim());
      if (/^SELECT name, checksum/.test(text)) return { rows: applied };
      if (/^SELECT pg_current_xact_id\(\)::text AS xid$/.test(text)) return { rows: [{ xid: '42' }] };
      if (/current_setting\('statement_timeout'\)/.test(text)) return { rows: [after] };
      return { rows: [] };
    },
    release: () => undefined,
  };
  return { pool: { connect: async () => client } as unknown as pg.Pool, sql };
}

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kw-mig-guard-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('runMigrations: timeouts inside each file transaction', () => {
  test('the timeouts are 5 s for locks and 5 min per statement', () => {
    expect(MIGRATION_LOCK_TIMEOUT).toBe('5s');
    expect(MIGRATION_STATEMENT_TIMEOUT).toBe('5min');
  });

  test('BEGIN, SET LOCAL timeouts, the transaction id, the file, the guard re-check, then the record and COMMIT', async () => {
    writeFileSync(join(dir, '0001_a.sql'), 'CREATE TABLE a (id int);');
    const { pool, sql } = fakePool();
    expect(await runMigrations(pool, dir)).toEqual(['0001_a.sql']);
    const begin = sql.indexOf('BEGIN');
    const body = sql.indexOf('CREATE TABLE a (id int);');
    expect(begin).toBeGreaterThanOrEqual(0);
    expect(sql.slice(begin, body + 1)).toEqual([
      'BEGIN',
      "SET LOCAL lock_timeout = '5s'",
      "SET LOCAL statement_timeout = '5min'",
      'SELECT pg_current_xact_id()::text AS xid',
      'SET LOCAL search_path TO kawalys, pg_catalog',
      'CREATE TABLE a (id int);',
    ]);
    expect(sql[body + 1]).toMatch(/^SELECT current_setting\('statement_timeout'\)/);
    expect(sql[body + 2]).toMatch(/^INSERT INTO kawalys\.schema_migrations/);
    expect(sql[body + 3]).toBe('COMMIT');
  });

  test.each([
    ['a changed statement_timeout', { statement_timeout: '0', lock_timeout: '5s', xid: '42' }],
    ['a changed lock_timeout', { statement_timeout: '5min', lock_timeout: '0', xid: '42' }],
    ['another transaction (the file committed)', { statement_timeout: '5min', lock_timeout: '5s', xid: '43' }],
  ])('after the file, %s rolls the file back and records nothing', async (_why, after) => {
    writeFileSync(join(dir, '0001_a.sql'), 'CREATE TABLE a (id int);');
    const { pool, sql } = fakePool([], after);
    await expect(runMigrations(pool, dir)).rejects.toThrow(/0001_a\.sql/);
    expect(sql.some((s) => s.startsWith('INSERT INTO kawalys.schema_migrations'))).toBe(false);
    expect(sql).toContain('ROLLBACK');
    expect(sql).not.toContain('COMMIT');
  });

  test('the guard does not change the checksum of an applied file (0001-0007 stay applied)', async () => {
    const text = 'CREATE TABLE a (id int);\n';
    writeFileSync(join(dir, '0001_a.sql'), text);
    const checksum = createHash('sha256').update(text).digest('hex');
    const { pool, sql } = fakePool([{ name: '0001_a.sql', checksum }]);
    expect(await runMigrations(pool, dir)).toEqual([]);
    expect(sql.some((s) => s.startsWith('SET LOCAL'))).toBe(false);
  });
});

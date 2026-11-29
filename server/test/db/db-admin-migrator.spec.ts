// BACK-174 S1: `db-admin migrate` and `db-admin status` with ONLY KAWALYS_MIGRATOR_DATABASE_URL, against a
// provisioned disposable PostgreSQL (no admin URL, no role passwords in the command's environment).
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runDbAdmin } from '../../src/ops/db-admin-commands';
import { provisionDatabase, provisionRoles, ROLE_MIGRATOR } from '../../src/db/provision';
import { MIGRATIONS_DIR } from './kawalys-db';
import { startPgContainer, stopPgContainer, type PgContainer } from './pg-container';

let env: PgContainer | undefined;
const migratorPw = randomBytes(18).toString('hex');
let migratorEnv: Record<string, string> = {};

const run = async (argv: string[], e: Record<string, string> = migratorEnv): Promise<string[]> => {
  const out: string[] = [];
  await runDbAdmin(argv, e, MIGRATIONS_DIR, (line) => out.push(line));
  return out;
};
const tableExists = async (): Promise<boolean> =>
  (await env!.admin.query<{ ok: boolean }>("SELECT to_regclass('kawalys.schema_migrations') IS NOT NULL AS ok")).rows[0]!.ok;

beforeAll(async () => {
  env = await startPgContainer();
  const pw = (): string => randomBytes(18).toString('hex');
  await provisionRoles(env.admin, { migrator: migratorPw, app: pw(), auth: pw() });
  await provisionDatabase(env.admin, 'kawalys');
  migratorEnv = { KAWALYS_MIGRATOR_DATABASE_URL: env.urlFor(ROLE_MIGRATOR, migratorPw) };
}, 180_000);

afterAll(async () => {
  await stopPgContainer(env);
}, 60_000);

describe('db-admin with only the migrator URL (BACK-174 S1)', () => {
  it('status on an unmigrated database prints only lsn and time, and creates nothing', async () => {
    const out = await run(['status']);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatch(/^lsn=[0-9A-F]+\/[0-9A-F]+$/);
    expect(out[1]).toMatch(/^time=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(await tableExists()).toBe(false);
  });

  it('migrate without --apply changes nothing', async () => {
    expect(await run(['migrate'])).toEqual(['dry run: would migrate database "kawalys" as kawalys_migrator. Add --apply.']);
    expect(await tableExists()).toBe(false);
  });

  it('migrate --apply applies every repository migration; status lists them in file order', async () => {
    const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
    expect(await run(['migrate', '--apply'])).toEqual([`applied: ${files.join(', ')}`]);

    const out = await run(['status']);
    expect(out.slice(0, -2)).toEqual(files.map((f) => `applied=${f}`));
    expect(out.at(-2)).toMatch(/^lsn=[0-9A-F]+\/[0-9A-F]+$/);
    expect(out.at(-1)).toMatch(/^time=.+Z$/);
    const { rows } = await env!.admin.query<{ o: string }>(
      "SELECT pg_get_userbyid(relowner) AS o FROM pg_class WHERE oid = 'kawalys.schema_migrations'::regclass",
    );
    expect(rows[0]!.o).toBe(ROLE_MIGRATOR);
  });

  it('a second migrate applies nothing', async () => {
    expect(await run(['migrate', '--apply'])).toEqual(['no pending migrations']);
  });

  it('a failing migration stops migrate --apply without the password in the error or the output', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kw-s1-bad-'));
    try {
      writeFileSync(join(dir, '9999_broken.sql'), 'CREATE TABLE kw_s1_broken (id int REFERENCES kw_s1_missing(id));');
      const out: string[] = [];
      const err = await runDbAdmin(['migrate', '--apply'], migratorEnv, dir, (l) => out.push(l)).catch((x: unknown) => x);
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toBe('migration 9999_broken.sql failed');
      expect(`${(err as Error).message} ${String((err as Error).cause)}`).not.toContain(migratorPw);
      expect(out).toEqual([]);
      expect((await run(['status'])).some((l) => l.includes('9999_broken'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a wrong password fails without the password in the error or the output', async () => {
    const wrong = `${migratorPw}-wrong-Qx7`;
    const out: string[] = [];
    const e = { KAWALYS_MIGRATOR_DATABASE_URL: env!.urlFor(ROLE_MIGRATOR, wrong) };
    for (const argv of [['status'], ['migrate', '--apply']]) {
      const err = await runDbAdmin(argv, e, MIGRATIONS_DIR, (l) => out.push(l)).catch((x: unknown) => x);
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).not.toContain(wrong);
      expect((err as Error).message).not.toContain(migratorPw);
    }
    expect(out.join('\n')).not.toContain(migratorPw);
  });
});

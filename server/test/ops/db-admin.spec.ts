import { ConfigError } from '../../src/config/database-config';
import { runDbAdmin } from '../../src/ops/db-admin-commands';
import { roleConnectionString } from '../../src/ops/db-admin-config';

// No Docker: these stop before any connection is opened.
describe('runDbAdmin (no database)', () => {
  const MIG_PW = 'migsecret-Zq9x7Wv';
  const MIGRATOR = `postgresql://kawalys_migrator:${MIG_PW}@db.example.com/kawalys?sslmode=verify-full`;

  it('names the three commands in its usage error', async () => {
    await expect(runDbAdmin(['drop'], {}, 'unused', () => undefined)).rejects.toThrow('usage: db-admin <provision|migrate|status> [--apply]');
  });

  it('refuses both credential forms before the dry run, and prints nothing', async () => {
    const out: string[] = [];
    const env = { KAWALYS_MIGRATOR_DATABASE_URL: MIGRATOR, KAWALYS_ADMIN_DATABASE_URL: 'postgres://neondb_owner:adminpw@db.example.com/kawalys?sslmode=verify-full' };
    for (const argv of [['migrate'], ['migrate', '--apply'], ['status']]) {
      const err = await runDbAdmin(argv, env, 'unused', (l) => out.push(l)).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as Error).message).not.toContain(MIG_PW);
      expect((err as Error).message).not.toContain('adminpw');
    }
    expect(out).toEqual([]);
  });

  it('migrate dry run with the migrator URL names the database and role, never the URL', async () => {
    const out: string[] = [];
    await runDbAdmin(['migrate'], { KAWALYS_MIGRATOR_DATABASE_URL: MIGRATOR }, 'unused', (l) => out.push(l));
    expect(out).toEqual(['dry run: would migrate database "kawalys" as kawalys_migrator. Add --apply.']);
  });
});

describe('roleConnectionString', () => {
  it('round-trips passwords with %, @, # and : exactly as pg decodes them', () => {
    for (const password of ['abc%41defghijklmnop', 'p@ss#word:with/odd?chars!!', '%zz-not-an-escape-0123']) {
      const url = new URL(roleConnectionString('postgres://admin:x@db.example.com/kawalys?sslmode=verify-full', 'kawalys_migrator', password));
      expect(decodeURIComponent(url.username)).toBe('kawalys_migrator');
      expect(decodeURIComponent(url.password)).toBe(password);
      expect(url.hostname).toBe('db.example.com');
      expect(url.searchParams.get('sslmode')).toBe('verify-full');
    }
  });
});

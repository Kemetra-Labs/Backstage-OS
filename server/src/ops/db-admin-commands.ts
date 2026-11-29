// The db-admin operator commands (BACK-55; migrator-only path and `status` BACK-174 S1). The entry point is
// db-admin.ts. Output names roles, the database, migration file names, a WAL position and a time: never a URL
// or a password. `out` receives stdout lines.
import pg from 'pg';
import { ROLE_MIGRATOR, provisionDatabase, provisionRoles } from '../db/provision';
import { runMigrations } from '../db/migrate';
import { roleConnectionString, selectDbAdminConfig, type DbAdminCommand } from './db-admin-config';

type Env = Readonly<Record<string, string | undefined>>;
const COMMANDS: readonly DbAdminCommand[] = ['provision', 'migrate', 'status'];

export async function runDbAdmin(argv: readonly string[], env: Env, migrationsDir: string, out: (line: string) => void): Promise<void> {
  const [command, ...flags] = argv;
  if (!COMMANDS.includes(command as DbAdminCommand)) throw new Error('usage: db-admin <provision|migrate|status> [--apply]');
  const cmd = command as DbAdminCommand;
  const cfg = selectDbAdminConfig(cmd, env);

  if (cfg.kind === 'migrator') {
    if (cmd === 'status') return withPool(cfg.migratorUrl, async (pool) => (await readStatus(pool)).forEach(out));
    if (!flags.includes('--apply')) {
      out(`dry run: would migrate database "${cfg.database}" as ${ROLE_MIGRATOR}. Add --apply.`);
      return;
    }
    return withPool(cfg.migratorUrl, (pool) => migrate(pool, migrationsDir, out));
  }

  // Admin form: unchanged behaviour (provision; migrate with the admin variables).
  if (!flags.includes('--apply')) {
    out(`dry run: would ${cmd} database "${cfg.database}" (roles: ${ROLE_MIGRATOR}, kawalys_app, kawalys_auth). Add --apply.`);
    return;
  }
  if (cmd === 'provision') {
    const plaintext = flags.includes('--plaintext-passwords');
    if (plaintext) {
      console.error('db-admin: warning: the role passwords travel as plaintext DDL; rotate them after provisioning (Neon console or API).');
    }
    return withPool(cfg.adminUrl, async (admin) => {
      await provisionRoles(admin, cfg.passwords, { passwordFormat: plaintext ? 'plaintext' : 'scram' });
      await provisionDatabase(admin, cfg.database);
      out('provisioned roles and schema kawalys');
    });
  }
  return withPool(roleConnectionString(cfg.adminUrl, ROLE_MIGRATOR, cfg.passwords.migrator), (pool) => migrate(pool, migrationsDir, out));
}

async function migrate(pool: pg.Pool, migrationsDir: string, out: (line: string) => void): Promise<void> {
  const done = await runMigrations(pool, migrationsDir);
  out(done.length === 0 ? 'no pending migrations' : `applied: ${done.join(', ')}`);
}

/**
 * Read-only: `applied=<file>` per applied migration in name order (none when the table does not exist yet), then
 * `lsn=<pg_current_wal_lsn()>` and `time=<ISO UTC>`. One READ ONLY transaction, always rolled back; creates nothing.
 */
export async function readStatus(pool: pg.Pool): Promise<string[]> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    try {
      const { rows: present } = await client.query<{ ok: boolean }>("SELECT to_regclass('kawalys.schema_migrations') IS NOT NULL AS ok");
      const applied = present[0]!.ok
        ? (await client.query<{ name: string }>('SELECT name FROM kawalys.schema_migrations ORDER BY name')).rows.map((r) => r.name)
        : [];
      const { rows } = await client.query<{ lsn: string; now: Date }>('SELECT pg_current_wal_lsn()::text AS lsn, now() AS now');
      return [...applied.map((name) => `applied=${name}`), `lsn=${rows[0]!.lsn}`, `time=${rows[0]!.now.toISOString()}`];
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
    }
  } finally {
    client.release();
  }
}

async function withPool(connectionString: string, work: (pool: pg.Pool) => Promise<void>): Promise<void> {
  const pool = new pg.Pool({ connectionString, max: 1 });
  // An idle connection dropped by the server must not crash the process (same listener as the runtime pools).
  pool.on('error', () => undefined);
  try {
    await work(pool);
  } finally {
    await pool.end();
  }
}

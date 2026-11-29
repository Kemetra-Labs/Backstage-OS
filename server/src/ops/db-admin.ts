// Operator command (BACK-55): provision roles and schema, then run migrations, on the DIRECT endpoint.
//   node dist/ops/db-admin.js provision [--apply] [--plaintext-passwords]
//       roles, database grants, schema (admin login). Neon refuses pre-hashed passwords: pass --plaintext-passwords.
//   node dist/ops/db-admin.js migrate   [--apply]   migrations, as kawalys_migrator
//   node dist/ops/db-admin.js status                read-only: applied migrations, WAL position, time (BACK-174 S1)
// `migrate` and `status` take either KAWALYS_MIGRATOR_DATABASE_URL alone, or (migrate only) the admin URL and the
// three role passwords; both at once is refused. `provision` always needs the admin form.
// Without --apply it only prints what it would do. Run by a person or the deploy host script, never by the service.
// Output names roles, the database and file names only: never URLs or passwords.
import { join } from 'node:path';
import { runDbAdmin } from './db-admin-commands';

const MIGRATIONS_DIR = join(__dirname, '..', '..', 'migrations');

runDbAdmin(process.argv.slice(2), process.env, MIGRATIONS_DIR, (line) => console.log(line)).catch((err: unknown) => {
  console.error(`db-admin: ${err instanceof Error ? err.message : 'failed'}`);
  process.exitCode = 1;
});

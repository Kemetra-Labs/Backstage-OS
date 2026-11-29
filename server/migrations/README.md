# Kawalys SQL migrations (BACK-55)

Applied by `src/db/migrate.ts` as `kawalys_migrator`, in name order, into schema `kawalys`.

- Name: `NNNN_snake_name.sql`. Never edit an applied file: the runner stops on a checksum change. Add a new file instead.
- Every table carries `workspace_id` with RLS **enabled and FORCED** and a policy that uses `current_workspace_id()`, unless it is listed in `GLOBAL_TABLES` of `test/db/rls-coverage.invariant.spec.ts` with a reason. The invariant test enforces this.
- Grant the runtime role (`kawalys_app`) only the privileges a feature needs, table by table.
- Roles and the schema are created beforehand by `src/db/provision.ts` (operator step, admin login), not here.

## Risk class header (BACK-174)

`src/db/migration-risk.ts` classifies every migration, and `test/db/migration-risk.spec.ts` (part of `npm run check`, no database) enforces it. Additive does not automatically mean safe.

- **additive**: new objects, or changes to objects created earlier in the same file; nullable `ADD COLUMN` without a computed default; `ADD CONSTRAINT … NOT VALID`; `CREATE INDEX CONCURRENTLY`.
- **risky**: a lock, rewrite, validating scan or behaviour change on an existing table: plain `CREATE INDEX`, `ADD CONSTRAINT`/`VALIDATE`, `SET NOT NULL`, `ADD COLUMN … NOT NULL` or with a function default, triggers, RLS or policies, `GRANT`/`REVOKE`, `CREATE OR REPLACE`, DML backfills, `LOCK`. Any statement the checker does not recognise is risky too.
- **destructive**: `DROP …` (including `DROP CONSTRAINT`/`COLUMN`), `RENAME`, `ALTER COLUMN … TYPE`, `TRUNCATE`.

Every file after `0007` (`MIGRATION_BASELINE`) starts with:

```sql
-- migration-class: additive|risky|destructive
-- migration-risk: <one-line operator note>   (required for risky and destructive)
```

The check fails when the header is missing or declares a class lower than the detected one; declaring higher is allowed. 0001–0007 are report-only: the spec prints their detected classes for release plans. The runner wraps each file in a transaction and PostgreSQL refuses `CREATE INDEX CONCURRENTLY` inside one, so a concurrent index needs a runner change first. Run alone: `node --experimental-vm-modules node_modules/jest/bin/jest.js test/db/migration-risk.spec.ts`.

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

The check fails when the header is missing or declares a class lower than the detected one; declaring higher is allowed. 0001–0007 are report-only: the spec prints their detected classes for release plans. Run alone: `node --experimental-vm-modules node_modules/jest/bin/jest.js test/db/migration-risk.spec.ts`.

## Automated deploys: policy v2 (BACK-174 S6)

The Deploy Kawalys workflow (`docs/DEPLOY-KAWALYS.md`) applies pending migrations itself, as Retail Tower does after its verified backup. `.github/scripts/deploy-admission.mjs` decides, per pending file:

- **additive** and **risky** deploy automatically. A risky file needs a non-empty `-- migration-risk:` note. Write it in plain ASCII: the plan summary keeps only `A-Z a-z 0-9 space . , : ; ( ) / _ + -` (at most 200 characters), and a note that is empty after that refuses. The plan job shows each pending file's name, class and note **before** the single `kawalys-pilot` approval, so that approval covers them. A file's class is the higher of declared and detected.
- **destructive** never deploys automatically, and neither does an undeclared or under-declared file (the deploy refuses). Use **expand/contract**: ship the additive *expand* (new column, table or index, dual writes) in one release, and run the *contract* (drop, rename, type change) later as a manual owner step (BACK-64 runbook) once nothing reads the old shape.
- Before migrating, the host prints a restore point (time and WAL LSN, for a Neon point-in-time restore). If a migration fails or times out, the deploy stops with `owner_decision`: nothing is reversed automatically and the database is never downgraded.
- **Timeouts.** `src/db/migrate.ts` sets `SET LOCAL lock_timeout = '5s'` and `SET LOCAL statement_timeout = '5min'` inside each file's transaction, before its SQL. A migration waiting on a production lock gives up after 5 s instead of queueing every later query behind it. A timeout rolls the whole file back and records nothing, so re-running the same release retries it (for example at a quieter time). The statement timeout applies per statement, so keep each file small (one long statement per file fits the KawalysDeploy budget; more can run past it and end `owner_decision`). A migration that sets or resets `statement_timeout`, `lock_timeout` or `idle_in_transaction_session_timeout` (`SET`, `SET LOCAL`, `SET SESSION`, `RESET`, `RESET ALL`, `set_config(...)`) is classified **destructive** (`guard-override`), so it never deploys automatically. The rule fails closed on words: any of those three names or `set_config` anywhere outside a comment (strings and function bodies included), or `RESET ALL`. So is a top-level `BEGIN`/`COMMIT`/`ROLLBACK`/`SAVEPOINT`/… (`txn-control`) and `EXECUTE` in a DO block or function body (`dynamic-sql`). Behind that, the runner re-checks both timeouts and the transaction id after the file and refuses to record it if either changed.
- **No `CREATE INDEX CONCURRENTLY` yet.** The runner applies each file in one transaction and PostgreSQL refuses a concurrent index inside one, so such a file fails in CI (the DB tests apply this directory). Until the runner supports non-transactional files (follow-up), build an index on a new table in the same file (additive), or accept a plain `CREATE INDEX` on a small existing table as risky, with a note.

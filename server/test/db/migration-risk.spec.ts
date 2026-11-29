// BACK-174 B6: migration risk classes. Pure unit test: no database, no Docker.
// Run alone: node --experimental-vm-modules node_modules/jest/bin/jest.js test/db/migration-risk.spec.ts
import { resolve } from 'node:path';
import {
  checkMigration,
  checkMigrationDir,
  classifyMigration,
  type MigrationClass,
} from '../../src/db/migration-risk';

const EXISTING = 'CREATE TABLE IF NOT EXISTS other (id int);\n'; // irrelevant noise
const cls = (sql: string): MigrationClass => classifyMigration(sql).class;
const rules = (sql: string): string[] => classifyMigration(sql).findings.map((f) => f.rule);

describe('classifyMigration: statement rules', () => {
  const cases: Array<[string, string, MigrationClass, string?]> = [
    // additive
    ['new table', 'CREATE TABLE t (id uuid PRIMARY KEY, w uuid REFERENCES workspaces (id));', 'additive'],
    ['new function', 'CREATE FUNCTION f() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;', 'additive'],
    ['index on a table created in the same file',
      'CREATE TABLE t (id int);\nCREATE INDEX t_id ON t (id);', 'additive'],
    ['index CONCURRENTLY on an existing table', 'CREATE INDEX CONCURRENTLY a_i ON audit_events (id);', 'additive'],
    ['RLS, policy, trigger and grant on a new table',
      `CREATE TABLE t (id int);
       ALTER TABLE t ENABLE ROW LEVEL SECURITY;
       ALTER TABLE t FORCE ROW LEVEL SECURITY;
       CREATE POLICY t_scope ON t USING (true);
       CREATE TRIGGER t_ro BEFORE UPDATE OR DELETE ON t FOR EACH ROW EXECUTE FUNCTION refuse_change();
       ALTER TABLE t ENABLE ALWAYS TRIGGER t_ro;
       GRANT SELECT ON t TO kawalys_app;
       GRANT INSERT (id) ON kawalys.t TO kawalys_app;`, 'additive'],
    ['grant on a function created in the same file',
      'CREATE FUNCTION f() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;\nGRANT EXECUTE ON FUNCTION f() TO kawalys_app;', 'additive'],
    ['nullable ADD COLUMN without default on an existing table', 'ALTER TABLE sessions ADD COLUMN note text;', 'additive'],
    ['constant default on ADD COLUMN', "ALTER TABLE sessions ADD COLUMN kind text DEFAULT 'x';", 'additive'],
    ['ADD CONSTRAINT ... NOT VALID', 'ALTER TABLE s ADD CONSTRAINT c CHECK (a > 0) NOT VALID;', 'additive'],
    ['ADD FOREIGN KEY ... NOT VALID',
      'ALTER TABLE s ADD CONSTRAINT f FOREIGN KEY (u) REFERENCES users (id) NOT VALID;', 'additive'],
    ['DROP inside a -- comment is not counted', '-- DROP TABLE users;\nCREATE TABLE t (id int);', 'additive'],
    ['DROP inside a /* */ comment is not counted', '/* DROP TABLE users;\n TRUNCATE x; */ CREATE TABLE t (id int);', 'additive'],
    ['DELETE inside a string is not counted', "CREATE TABLE t (op text CHECK (op <> 'DELETE; DROP TABLE x'));", 'additive'],
    ['UPDATE/DELETE inside a $$ body is not counted',
      `CREATE FUNCTION g() RETURNS trigger LANGUAGE plpgsql AS $body$
       BEGIN DELETE FROM users; UPDATE x SET a = 1; RETURN NULL; END; $body$;`, 'additive'],
    ['COMMENT ON', "COMMENT ON TABLE t IS 'drop me';", 'additive'],

    // risky
    ['plain CREATE INDEX on an existing table', 'CREATE INDEX a_i ON audit_events (id);', 'risky', 'index-without-concurrently'],
    ['CREATE UNIQUE INDEX on an existing table', 'CREATE UNIQUE INDEX a_u ON kawalys.audit_events (id);', 'risky', 'index-without-concurrently'],
    ['ADD COLUMN with a volatile default', 'ALTER TABLE s ADD COLUMN at timestamptz DEFAULT now();', 'risky', 'add-column-volatile-default'],
    ['ADD COLUMN NOT NULL on an existing table', 'ALTER TABLE s ADD COLUMN k text NOT NULL;', 'risky', 'add-column-not-null'],
    ['ADD COLUMN with an inline CHECK', "ALTER TABLE s ADD COLUMN k text CHECK (k <> '');", 'risky', 'add-column-constraint'],
    ['ADD CONSTRAINT CHECK without NOT VALID', 'ALTER TABLE s ADD CONSTRAINT c CHECK (a > 0);', 'risky', 'constraint-without-not-valid'],
    ['ADD FOREIGN KEY without NOT VALID',
      'ALTER TABLE s ADD CONSTRAINT f FOREIGN KEY (u) REFERENCES users (id);', 'risky', 'constraint-without-not-valid'],
    ['VALIDATE CONSTRAINT', 'ALTER TABLE s VALIDATE CONSTRAINT c;', 'risky', 'validate-constraint'],
    ['SET NOT NULL', 'ALTER TABLE s ALTER COLUMN a SET NOT NULL;', 'risky', 'set-not-null'],
    ['UPDATE backfill', "UPDATE s SET a = 'x' WHERE a IS NULL;", 'risky', 'data-change'],
    ['INSERT ... SELECT backfill', 'INSERT INTO t (id) SELECT id FROM s;', 'risky', 'data-change'],
    ['DELETE', 'DELETE FROM s WHERE a IS NULL;', 'risky', 'data-change'],
    ['LOCK TABLE', 'LOCK TABLE s IN ACCESS EXCLUSIVE MODE;', 'risky', 'lock-table'],
    ['enable RLS on an existing table', 'ALTER TABLE s ENABLE ROW LEVEL SECURITY;', 'risky', 'existing-table-rls'],
    ['force RLS on an existing table', 'ALTER TABLE s FORCE ROW LEVEL SECURITY;', 'risky', 'existing-table-rls'],
    ['new policy on an existing table', 'CREATE POLICY p ON s USING (true);', 'risky', 'existing-table-policy'],
    ['new trigger on an existing table',
      'CREATE CONSTRAINT TRIGGER g AFTER INSERT ON evidence DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION f();',
      'risky', 'existing-table-trigger'],
    ['enable a trigger on an existing table', 'ALTER TABLE evidence ENABLE ALWAYS TRIGGER g;', 'risky', 'alter-existing-table'],
    ['GRANT on an existing table', 'GRANT SELECT ON users TO kawalys_auth;', 'risky', 'grant-revoke'],
    ['REVOKE', 'REVOKE INSERT ON t FROM kawalys_app;', 'risky', 'grant-revoke'],
    ['CREATE OR REPLACE FUNCTION', 'CREATE OR REPLACE FUNCTION f() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;', 'risky', 'replace-existing'],
    ['ADD COLUMN bigserial fills every row', 'ALTER TABLE s ADD COLUMN n bigserial;', 'risky', 'add-column-rewrite'],
    ['ADD COLUMN GENERATED AS IDENTITY fills every row',
      'ALTER TABLE s ADD COLUMN n int GENERATED ALWAYS AS IDENTITY;', 'risky', 'add-column-rewrite'],
    ['an unterminated literal fails closed', "CREATE TABLE t (id int);\nCOMMENT ON TABLE t IS 'oops;\nDROP TABLE users;",
      'risky', 'unterminated-literal'],
    ['CREATE TABLE IF NOT EXISTS does not make an existing table new (index)',
      'CREATE TABLE IF NOT EXISTS evidence (id int);\nCREATE INDEX i ON evidence (id);', 'risky', 'index-without-concurrently'],
    ['unknown statement is never additive', 'DO $$ BEGIN PERFORM 1; END $$;', 'risky', 'unknown-statement'],
    ['unknown ALTER is never additive', 'ALTER ROLE kawalys_app SET search_path = kawalys;', 'risky', 'unknown-statement'],

    // destructive
    ['DROP TABLE', 'DROP TABLE users;', 'destructive', 'drop'],
    ['DROP INDEX', 'DROP INDEX IF EXISTS a_i;', 'destructive', 'drop'],
    ['ALTER TABLE DROP COLUMN', 'ALTER TABLE s DROP COLUMN a;', 'destructive', 'drop'],
    ['ALTER TABLE DROP CONSTRAINT', 'ALTER TABLE s DROP CONSTRAINT c;', 'destructive', 'drop'],
    ['RENAME COLUMN', 'ALTER TABLE s RENAME COLUMN a TO b;', 'destructive', 'rename'],
    ['RENAME TABLE', 'ALTER TABLE s RENAME TO s2;', 'destructive', 'rename'],
    ['ALTER COLUMN TYPE', 'ALTER TABLE s ALTER COLUMN a TYPE bigint;', 'destructive', 'alter-column-type'],
    ['ALTER COLUMN SET DATA TYPE', 'ALTER TABLE s ALTER COLUMN a SET DATA TYPE bigint;', 'destructive', 'alter-column-type'],
    ['TRUNCATE', 'TRUNCATE s;', 'destructive', 'truncate'],
    ['CREATE TABLE IF NOT EXISTS does not make an existing table new (DROP COLUMN)',
      'CREATE TABLE IF NOT EXISTS evidence (id int);\nALTER TABLE evidence DROP COLUMN x;', 'destructive', 'drop'],
    ['DROP inside a DO block fails closed', 'DO $$ BEGIN DROP TABLE users; END $$;', 'destructive', 'do-block-destructive'],
    ['ALTER SEQUENCE ... RENAME', 'ALTER SEQUENCE s_id RENAME TO s_id2;', 'destructive', 'rename'],
    ['ALTER FUNCTION ... RENAME', 'ALTER FUNCTION f() RENAME TO g;', 'destructive', 'rename'],
    ["an E'' backslash escape cannot hide a DROP",
      String.raw`INSERT INTO t VALUES (E'a\'b'); DROP TABLE users; SELECT 'x';`, 'destructive', 'drop'],
  ];

  // Rest parameters: a 4-parameter callback would make jest pass `done` for rows without a rule.
  test.each(cases)('%s', (...[, sql, expected, rule]: [string, string, MigrationClass, string?]) => {
    const result = classifyMigration(EXISTING + sql);
    expect(result.class).toBe(expected);
    if (rule) expect(result.findings.map((f) => f.rule)).toContain(rule);
    if (expected === 'additive') expect(result.findings).toEqual([]);
  });

  test('the highest finding wins and every finding has a line and an excerpt', () => {
    const sql = 'CREATE TABLE t (id int);\n\nCREATE INDEX a ON s (id);\n-- x\nALTER TABLE s\n  DROP COLUMN b;\n';
    const result = classifyMigration(sql);
    expect(result.class).toBe('destructive');
    expect(result.findings).toEqual([
      expect.objectContaining({ rule: 'index-without-concurrently', class: 'risky', line: 3, excerpt: 'CREATE INDEX a ON s (id)' }),
      expect.objectContaining({ rule: 'drop', class: 'destructive', line: 5, excerpt: 'ALTER TABLE s DROP COLUMN b' }),
    ]);
  });

  test('CRLF line endings give the same lines as LF', () => {
    expect(classifyMigration('-- a\r\n\r\nDROP TABLE x;\r\n').findings[0].line).toBe(3);
  });

  test('each ALTER TABLE sub-command is judged on its own', () => {
    expect(rules('ALTER TABLE s ADD COLUMN a text, ADD COLUMN b text NOT NULL;')).toEqual(['add-column-not-null']);
  });

  test('an index on a table created LATER in the file is not counted as new', () => {
    expect(cls('CREATE INDEX i ON t (id);\nCREATE TABLE t (id int);')).toBe('risky');
  });
});

describe('classifyMigration: guard overrides (BACK-174 S6)', () => {
  // The runner sets lock_timeout and statement_timeout per file; a migration that changes them could block production
  // without bound, so it is destructive: never automated.
  const guard = (sql: string) => classifyMigration(sql);
  test.each([
    'SET statement_timeout = 0;',
    "SET LOCAL lock_timeout = '0';",
    'SET SESSION idle_in_transaction_session_timeout TO 0;',
    'set Local Statement_Timeout to 0;',
    'RESET statement_timeout;',
    'reset lock_timeout;',
    'RESET ALL;',
    "SELECT set_config('statement_timeout', '0', true);",
    "select SET_CONFIG( 'lock_timeout' , '0', false);",
    "DO $$ BEGIN SET LOCAL statement_timeout = 0; END $$;",
    'ALTER ROLE kawalys_migrator SET statement_timeout = 0;',
    // Review of f030367: fail closed on the words, wherever they appear outside comments.
    'SET "statement_timeout" = 0;',
    'ALTER ROLE x SET "lock_timeout"=0;',
    "CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $fn$ BEGIN SET LOCAL statement_timeout = 0; END $fn$;",
    "SELECT set_config('statement_' || 'timeout', '0', true);",
    "SELECT set_config(lower('STATEMENT_TIMEOUT'), '0', true);",
    "SELECT set_config(E'lock\\x5ftimeout', '0', true);",
    "COMMENT ON TABLE t IS 'RESET ALL';",
    "COMMENT ON TABLE t IS 'mentions lock_timeout';",
  ])('%s is destructive (guard-override)', (sql) => {
    const c = guard(sql);
    expect(c.class).toBe('destructive');
    expect(c.findings.map((f) => f.rule)).toContain('guard-override');
  });

  test('other SET statements and mentions in comments are not guard overrides', () => {
    expect(guard("SET search_path TO kawalys;").findings.map((f) => f.rule)).not.toContain('guard-override');
    expect(guard("-- SET statement_timeout = 0\nCREATE TABLE t (id int);").class).toBe('additive');
    expect(guard("/* RESET ALL; set_config */ CREATE TABLE t (id int);").class).toBe('additive');
  });

  test.each([
    'BEGIN;', 'begin transaction;', 'START TRANSACTION;', 'COMMIT;', 'commit work;', 'END;', 'ROLLBACK;', 'ABORT;',
    'SAVEPOINT s;', 'RELEASE SAVEPOINT s;', 'release s;', "PREPARE TRANSACTION 'x';",
  ])('top-level %s is destructive (txn-control)', (sql) => {
    const c = guard(`CREATE TABLE t (id int);\n${sql}\nCREATE TABLE u (id int);`);
    expect(c.class).toBe('destructive');
    expect(c.findings.map((f) => f.rule)).toContain('txn-control');
  });

  test('BEGIN and END inside a function body are not transaction control', () => {
    const sql = 'CREATE FUNCTION f() RETURNS int LANGUAGE plpgsql AS $$ BEGIN RETURN 1; END $$;';
    expect(guard(sql).findings.map((f) => f.rule)).not.toContain('txn-control');
  });

  test.each([
    "DO $$ BEGIN EXECUTE 'SET LOCAL ' || 'statement' || '_time' || 'out = 0'; END $$;",
    "DO $do$ BEGIN execute format('CREATE TABLE %I (id int)', 'x'); END $do$;",
    "CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$ BEGIN EXECUTE 'SELECT 1'; END $$;",
    "CREATE OR REPLACE PROCEDURE p() LANGUAGE plpgsql AS 'BEGIN EXECUTE ''SELECT 1''; END';",
  ])('EXECUTE in a DO block or function body is destructive (dynamic-sql): %s', (sql) => {
    const c = guard(sql);
    expect(c.class).toBe('destructive');
    expect(c.findings.map((f) => f.rule)).toContain('dynamic-sql');
  });

  test('a trigger EXECUTE FUNCTION and GRANT EXECUTE are not dynamic SQL', () => {
    const sql = 'CREATE TABLE t (id int);\nCREATE TRIGGER g BEFORE INSERT ON t FOR EACH ROW EXECUTE FUNCTION f();\nGRANT EXECUTE ON FUNCTION f() TO kawalys_app;';
    expect(guard(sql).findings.map((f) => f.rule)).not.toContain('dynamic-sql');
  });

  test('an override declared destructive still passes the header check but is never additive or risky', () => {
    const c = checkMigration('0008_x.sql', '-- migration-class: risky\n-- migration-risk: x\nSET statement_timeout = 0;\n');
    expect(c.detected.class).toBe('destructive');
    expect(c.problems.join(' ')).toMatch(/declared risky but detected destructive.*guard-override/);
  });
});

describe('checkMigration: header for files after the baseline', () => {
  const RISKY_SQL = 'CREATE INDEX a ON audit_events (id);\n';

  test('a baseline file needs no header', () => {
    expect(checkMigration('0007_x.sql', RISKY_SQL).problems).toEqual([]);
  });

  test('a new file without a header fails', () => {
    expect(checkMigration('0008_x.sql', 'CREATE TABLE t (id int);\n').problems.join(' ')).toMatch(/migration-class/);
  });

  test('declaring lower than detected fails', () => {
    const c = checkMigration('0008_x.sql', '-- migration-class: additive\n' + RISKY_SQL);
    expect(c.declared).toBe('additive');
    expect(c.problems.join(' ')).toMatch(/declared additive.*detected risky/);
  });

  test('risky without a migration-risk note fails', () => {
    expect(checkMigration('0008_x.sql', '-- migration-class: risky\n' + RISKY_SQL).problems.join(' ')).toMatch(/migration-risk/);
  });

  test('an empty migration-risk note fails', () => {
    const sql = '-- migration-class: risky\n-- migration-risk:   \n' + RISKY_SQL;
    expect(checkMigration('0008_x.sql', sql).problems.join(' ')).toMatch(/migration-risk/);
  });

  test('a header inside a string or a $$ body is not a declaration', () => {
    const inString = "CREATE TABLE t (note text DEFAULT '\n-- migration-class: destructive\n-- migration-risk: x\n');\n";
    const inBody = 'CREATE FUNCTION f() RETURNS int LANGUAGE sql AS $$\n-- migration-class: additive\nSELECT 1 $$;\n';
    expect(checkMigration('0008_x.sql', inString).problems.join(' ')).toMatch(/missing header/);
    expect(checkMigration('0008_x.sql', inBody).problems.join(' ')).toMatch(/missing header/);
  });

  test('an unknown class value fails', () => {
    expect(checkMigration('0008_x.sql', '-- migration-class: safe\nCREATE TABLE t (id int);').problems.join(' '))
      .toMatch(/migration-class/);
  });

  test('declared equal with a note passes', () => {
    const sql = '-- migration-class: risky\n-- migration-risk: blocks audit writes while the index builds\n' + RISKY_SQL;
    expect(checkMigration('0008_x.sql', sql).problems).toEqual([]);
  });

  test('trailing spaces around the header values are ignored', () => {
    const sql = '--   migration-class: risky   \n-- migration-risk:  blocks audit writes  \t\n' + RISKY_SQL;
    const c = checkMigration('0008_x.sql', sql);
    expect(c.declared).toBe('risky');
    expect(c.problems).toEqual([]);
  });

  test('declaring higher than detected passes', () => {
    const sql = '-- migration-class: destructive\n-- migration-risk: cautious\nCREATE TABLE t (id int);\n';
    expect(checkMigration('0008_x.sql', sql).problems).toEqual([]);
  });

  test('the migration-risk note is returned, trimmed, for the deploy approval summary (BACK-174 S6)', () => {
    const sql = '-- migration-class: risky\n-- migration-risk:  blocks audit writes  \n' + RISKY_SQL;
    expect(checkMigration('0008_x.sql', sql).note).toBe('blocks audit writes');
    expect(checkMigration('0008_x.sql', '-- migration-class: additive\nCREATE TABLE t (id int);\n').note).toBeUndefined();
    const inBody = '-- migration-class: additive\nCREATE FUNCTION f() RETURNS int LANGUAGE sql AS $$\n-- migration-risk: x\nSELECT 1 $$;\n';
    expect(checkMigration('0008_x.sql', inBody).note).toBeUndefined();
  });

  test('additive declared on an additive file passes without a note', () => {
    expect(checkMigration('0008_x.sql', '-- migration-class: additive\nCREATE TABLE t (id int);\n').problems).toEqual([]);
  });
});

describe('server/migrations (repo)', () => {
  const checks = checkMigrationDir(resolve(process.cwd(), 'migrations'));

  test('every migration passes the check (new files need the header)', () => {
    expect(checks.length).toBeGreaterThanOrEqual(7);
    expect(checks.filter((c) => c.problems.length > 0)).toEqual([]);
  });

  test('baseline 0001-0007 detected classes (cite these in release plans)', () => {
    // Printed so a release plan can quote the evidence.
    console.log(
      checks
        .map((c) => [`${c.file}: ${c.detected.class}`, ...c.detected.findings.map((f) => `  L${f.line} ${f.class} ${f.rule}: ${f.excerpt}`)].join('\n'))
        .join('\n'),
    );
    const byFile = Object.fromEntries(checks.filter((c) => c.file <= '0007_~').map((c) => [c.file, c.detected.class]));
    expect(byFile).toEqual({
      '0001_foundation.sql': 'additive',
      '0002_identity.sql': 'risky',
      '0003_evidence.sql': 'additive',
      '0004_decision_audit.sql': 'risky',
      '0005_atlassian_sources.sql': 'destructive',
      '0006_learning.sql': 'additive',
      '0007_evidence_access_log.sql': 'risky',
    });
  });
});

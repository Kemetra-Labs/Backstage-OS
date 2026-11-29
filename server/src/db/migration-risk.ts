// Migration risk classes (BACK-174 B6). Kawalys-owned BUILD: no parser library, no dependency.
// Each statement of a migration is judged ADDITIVE, RISKY or DESTRUCTIVE; the file takes the highest.
// "Additive does not automatically mean safe": a write lock, a table rewrite, a validating scan, a
// backfill, an RLS or grant change on an existing table is RISKY. Contract changes are DESTRUCTIVE.
// Additive is an ALLOWLIST: a statement no rule recognises is RISKY (unknown is never healthy).
// Conservative text rules over comment- and literal-masked SQL, not a full SQL parser.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type MigrationClass = 'additive' | 'risky' | 'destructive';
export interface RiskFinding { rule: string; class: MigrationClass; line: number; excerpt: string }
export interface MigrationClassification { class: MigrationClass; findings: RiskFinding[] }
// note: the trimmed `-- migration-risk:` value (real comments only), shown at the deploy approval (BACK-174 S6).
export interface MigrationCheck { file: string; detected: MigrationClassification; declared?: MigrationClass; note?: string; problems: string[] }

/** The last migration written before the header rule. 0001-0007 are applied or pinned and never edited. */
export const MIGRATION_BASELINE = '0007';

const RANK: Record<MigrationClass, number> = { additive: 0, risky: 1, destructive: 2 };
const CLASSES = Object.keys(RANK) as MigrationClass[];
const NAME = String.raw`((?:"[^"]+"|[\w$]+)(?:\.(?:"[^"]+"|[\w$]+))?)`;

interface Statement { code: string; masked: string; line: number }
type Verdict = [rule: string, cls: MigrationClass];

export function classifyMigration(sql: string): MigrationClassification {
  const newTables = new Set<string>();
  const newFunctions = new Set<string>();
  const findings: RiskFinding[] = [];
  const { statements, openLine } = splitStatements(sql);
  for (const st of statements) {
    const excerpt = st.code.replace(/\s+/g, ' ').trim().slice(0, 160);
    const guard = guardVerdicts(st);
    const verdicts = guard.length > 0 ? guard : judge(st.masked.replace(/\s+/g, ' ').trim(), st.code, newTables, newFunctions);
    for (const [rule, cls] of verdicts) {
      findings.push({ rule, class: cls, line: st.line, excerpt });
    }
  }
  // Anything after an unclosed quote, dollar body or comment was masked, so it was not judged: fail closed.
  if (openLine !== undefined) findings.push({ rule: 'unterminated-literal', class: 'risky', line: openLine, excerpt: '' });
  const top = findings.reduce<MigrationClass>((acc, f) => (RANK[f.class] > RANK[acc] ? f.class : acc), 'additive');
  return { class: top, findings };
}

export function checkMigration(file: string, sql: string): MigrationCheck {
  const detected = classifyMigration(sql);
  const problems: string[] = [];
  // Read the header from real `--` comments only, never from a string or a $$ body.
  const comments = splitStatements(sql).comments.join('\n').split('\n');
  const header = headerValue(comments, 'migration-class');
  const declared = header !== undefined && (CLASSES as string[]).includes(header) ? (header as MigrationClass) : undefined;
  const note = headerValue(comments, 'migration-risk') || undefined;
  if (file.slice(0, 4) <= MIGRATION_BASELINE) return { file, detected, declared, note, problems };
  if (header === undefined) problems.push(`${file}: missing header line "-- migration-class: additive|risky|destructive"`);
  else if (!declared) problems.push(`${file}: migration-class must be additive, risky or destructive (got "${header}")`);
  else {
    if (RANK[declared] < RANK[detected.class]) {
      const why = detected.findings.filter((f) => RANK[f.class] > RANK[declared]).map((f) => `L${f.line} ${f.rule}`);
      problems.push(`${file}: declared ${declared} but detected ${detected.class} (${why.join(', ')})`);
    }
    if (declared !== 'additive' && !note) problems.push(`${file}: a ${declared} migration needs a "-- migration-risk: <operator note>" line`);
  }
  return { file, detected, declared, note, problems };
}

/** The value of the first `-- key: value` comment line, trimmed (linear: no regex backtracking). */
function headerValue(commentLines: string[], key: string): string | undefined {
  const prefix = `${key}:`;
  for (const raw of commentLines) {
    const line = raw.trim();
    if (!line.startsWith('--')) continue;
    const body = line.slice(2).trimStart();
    if (body.startsWith(prefix)) return body.slice(prefix.length).trim();
  }
  return undefined;
}

export function checkMigrationDir(dir: string): MigrationCheck[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => checkMigration(f, readFileSync(join(dir, f), 'utf8')));
}

// --- statement rules -------------------------------------------------------------------------

// BACK-174 S6: the runner bounds each file with lock_timeout and statement_timeout inside one transaction (and
// re-checks both, and the transaction id, before recording the file). Anything that could lift that bound is
// DESTRUCTIVE, so it is never automated. Fail closed on words, not syntax: these rules read the unmasked statement
// (comments removed, string literals and dollar bodies INCLUDED), case-insensitively.
//   guard-override  the words statement_timeout, lock_timeout, idle_in_transaction_session_timeout or set_config, or
//                   RESET ALL, anywhere (a quoted name, a function body, a COMMENT string: all count)
//   txn-control     a top-level BEGIN / START TRANSACTION / COMMIT / END / ROLLBACK / ABORT / SAVEPOINT / RELEASE /
//                   PREPARE TRANSACTION (the file must stay one transaction)
//   dynamic-sql     EXECUTE inside a DO block or a function/procedure body (dynamic SQL cannot be analysed)
const GUARD_WORDS_RE = /\b(?:statement_timeout|lock_timeout|idle_in_transaction_session_timeout|set_config)\b|\bRESET\s+ALL\b/i;
const TXN_CONTROL_RE = /^(?:BEGIN|START\s+TRANSACTION|COMMIT|END|ROLLBACK|ABORT|SAVEPOINT|RELEASE|PREPARE\s+TRANSACTION)\b/i;
const BODY_STATEMENT_RE = /^(?:DO|CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE))\b/i;

function guardVerdicts(st: Statement): Verdict[] {
  const verdicts: Verdict[] = [];
  const top = st.masked.trim();
  if (GUARD_WORDS_RE.test(st.code)) verdicts.push(['guard-override', 'destructive']);
  if (TXN_CONTROL_RE.test(top)) verdicts.push(['txn-control', 'destructive']);
  if (BODY_STATEMENT_RE.test(top) && /\bEXECUTE\b/i.test(literalText(st))) verdicts.push(['dynamic-sql', 'destructive']);
  return verdicts;
}

/** The text of the statement's string literals and dollar bodies: what masking blanked (same length as the code). */
function literalText(st: Statement): string {
  let out = '';
  for (let i = 0; i < st.code.length; i += 1) out += st.masked[i] === ' ' && st.code[i] !== ' ' ? st.code[i] : ' ';
  return out;
}

function judge(s: string, code: string, newTables: Set<string>, newFunctions: Set<string>): Verdict[] {
  let m: RegExpExecArray | null;
  if ((m = re(`^CREATE (?:(?:TEMP|TEMPORARY|UNLOGGED) )?TABLE (IF NOT EXISTS )?${NAME}`).exec(s))) {
    // IF NOT EXISTS may find the table already there: later statements on it stay existing-table statements.
    if (!m[1]) newTables.add(norm(m[2]));
    // CREATE TABLE … AS copies data (a backfill); a column list makes an empty table.
    return /^\s*(?:WITH\b.*?\s)?AS\b/i.test(s.slice(m[0].length)) ? [['data-change', 'risky']] : [];
  }
  if (/^DO\b/i.test(s)) {
    // The body is masked; read the unmasked one and fail closed on anything that drops or rewrites.
    return /\b(?:DROP|TRUNCATE|DELETE|RENAME)\b|\bALTER\b[\s\S]*\bTYPE\b/i.test(code)
      ? [['do-block-destructive', 'destructive']]
      : [['unknown-statement', 'risky']];
  }
  if (/^ALTER (?:TYPE|SEQUENCE|SCHEMA|FUNCTION|PROCEDURE|INDEX|VIEW|MATERIALIZED VIEW)\b.*\bRENAME\b/i.test(s)) {
    return [['rename', 'destructive']];
  }
  if (/^CREATE OR REPLACE\b/i.test(s)) return [['replace-existing', 'risky']];
  if ((m = re(`^CREATE (?:FUNCTION|PROCEDURE) ${NAME}`).exec(s))) {
    newFunctions.add(norm(m[1]));
    return [];
  }
  if (/^CREATE (?:UNIQUE )?INDEX\b/i.test(s)) {
    const table = re(`\\bON (?:ONLY )?${NAME}`).exec(s)?.[1];
    return /^CREATE (?:UNIQUE )?INDEX CONCURRENTLY\b/i.test(s) || isNew(table, newTables)
      ? []
      : [['index-without-concurrently', 'risky']];
  }
  if (/^CREATE (?:CONSTRAINT )?TRIGGER\b/i.test(s)) {
    return isNew(re(`\\bON (?:ONLY )?${NAME}`).exec(s)?.[1], newTables) ? [] : [['existing-table-trigger', 'risky']];
  }
  if (/^CREATE POLICY\b/i.test(s)) {
    return isNew(re(`^CREATE POLICY \\S+ ON ${NAME}`).exec(s)?.[1], newTables) ? [] : [['existing-table-policy', 'risky']];
  }
  if (/^CREATE (?:TYPE|DOMAIN|SEQUENCE|VIEW|SCHEMA)\b/i.test(s)) return [];
  if (/^COMMENT ON\b/i.test(s)) return [];
  if (/^GRANT\b/i.test(s)) return grantIsNew(s, newTables, newFunctions) ? [] : [['grant-revoke', 'risky']];
  if (/^REVOKE\b/i.test(s)) return [['grant-revoke', 'risky']];
  if (/^DROP\b/i.test(s)) return [['drop', 'destructive']];
  if (/^TRUNCATE\b/i.test(s)) return [['truncate', 'destructive']];
  if (/^(?:UPDATE|INSERT|DELETE|MERGE|COPY)\b/i.test(s)) return [['data-change', 'risky']];
  if (/^LOCK\b/i.test(s)) return [['lock-table', 'risky']];
  if ((m = re(`^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?${NAME} `).exec(s))) {
    if (isNew(m[1], newTables)) return [];
    return splitTopLevel(s.slice(m[0].length), ',').flatMap(judgeAlterAction);
  }
  return [['unknown-statement', 'risky']];
}

function judgeAlterAction(a: string): Verdict[] {
  if (/^DROP\b/i.test(a)) return [['drop', 'destructive']];
  if (/^RENAME\b/i.test(a)) return [['rename', 'destructive']];
  if (/^ALTER (?:COLUMN )?\S+ (?:SET DATA )?TYPE\b/i.test(a)) return [['alter-column-type', 'destructive']];
  if (/^ALTER (?:COLUMN )?\S+ SET NOT NULL\b/i.test(a)) return [['set-not-null', 'risky']];
  if (/^ADD (?:CONSTRAINT \S+ )?(?:CHECK|FOREIGN KEY|UNIQUE|PRIMARY KEY|EXCLUDE)\b/i.test(a)) {
    return /^ADD (?:CONSTRAINT \S+ )?(?:CHECK|FOREIGN KEY)\b/i.test(a) && /\bNOT VALID$/i.test(a)
      ? []
      : [['constraint-without-not-valid', 'risky']];
  }
  if (/^ADD\b/i.test(a)) return judgeAddColumn(a);
  if (/^VALIDATE CONSTRAINT\b/i.test(a)) return [['validate-constraint', 'risky']];
  if (/^(?:ENABLE|DISABLE|FORCE|NO FORCE) ROW LEVEL SECURITY$/i.test(a)) return [['existing-table-rls', 'risky']];
  return [['alter-existing-table', 'risky']];
}

function judgeAddColumn(a: string): Verdict[] {
  const out: Verdict[] = [];
  const hasDefault = /\bDEFAULT\b/i.test(a);
  if (/\bDEFAULT\b.*[\w"]\s*\(/i.test(a)) out.push(['add-column-volatile-default', 'risky']);
  // A stored generated column, an identity or a serial fills every existing row.
  if (/\bGENERATED\b|\b(?:small|big)?serial\b/i.test(a)) out.push(['add-column-rewrite', 'risky']);
  if (/\bNOT NULL\b/i.test(a) && !hasDefault) out.push(['add-column-not-null', 'risky']);
  if (/\b(?:CHECK|REFERENCES|UNIQUE|PRIMARY KEY)\b/i.test(a)) out.push(['add-column-constraint', 'risky']);
  return out;
}

function grantIsNew(s: string, newTables: Set<string>, newFunctions: Set<string>): boolean {
  const fn = re(`\\bON FUNCTION ${NAME}`).exec(s);
  if (fn) return newFunctions.has(norm(fn[1]));
  const on = /\bON (?:TABLE )?(.+?) TO\b/i.exec(s);
  if (!on) return false;
  return on[1].split(',').every((t) => isNew(t.trim(), newTables));
}

// --- scanning ------------------------------------------------------------------------------

const re = (src: string) => new RegExp(src, 'i');
const norm = (name: string) => name.split('.').pop()!.replace(/"/g, '').toLowerCase();
const isNew = (name: string | undefined, newTables: Set<string>) =>
  name !== undefined && /^(?:"[^"]+"|[\w$]+)(?:\.(?:"[^"]+"|[\w$]+))?$/.test(name) && newTables.has(norm(name));

/** Splits on `;` outside comments, '…' literals, "…" identifiers and $tag$…$tag$ bodies. In `code`,
 *  comments become spaces; in `masked`, literal and dollar-quoted contents do too (newlines kept).
 *  `comments` holds the `--` line comments; `openLine` is the line of a literal, identifier, dollar
 *  body or block comment left open at the end. */
function splitStatements(raw: string): { statements: Statement[]; comments: string[]; openLine?: number } {
  const sql = raw.replace(/\r\n/g, '\n');
  const out: Statement[] = [];
  const comments: string[] = [];
  let openLine: number | undefined;
  let code = '';
  let masked = '';
  let line = 1;
  let startLine = 0;
  const blank = (t: string) => t.replace(/[^\n]/g, ' ');
  const emit = (c: string, m: string = c) => {
    if (startLine === 0 && /\S/.test(m)) startLine = line + (m.match(/^\s*/)![0].match(/\n/g)?.length ?? 0);
    code += c;
    masked += m;
    line += c.match(/\n/g)?.length ?? 0;
  };
  let i = 0;
  while (i < sql.length) {
    const rest = sql.slice(i);
    let m: RegExpMatchArray | null;
    if (rest.startsWith('--')) {
      const end = sql.indexOf('\n', i);
      const t = end < 0 ? rest : sql.slice(i, end);
      comments.push(t);
      emit(blank(t));
      i += t.length;
    } else if (rest.startsWith('/*')) {
      const end = sql.indexOf('*/', i + 2);
      if (end < 0) openLine ??= line;
      const t = end < 0 ? rest : sql.slice(i, end + 2);
      emit(blank(t));
      i += t.length;
    } else if (rest[0] === "'" || rest[0] === '"') {
      const q = rest[0];
      // E'…' literals use backslash escapes (E'a\'b'); standard ones only double the quote.
      const backslash = q === "'" && /(?:^|[^\w$])[Ee]$/.test(sql.slice(Math.max(0, i - 2), i));
      let j = i + 1;
      for (;;) {
        if (j >= sql.length) {
          openLine ??= line;
          break;
        }
        if (backslash && sql[j] === '\\') j += 2;
        else if (sql[j] === q && sql[j + 1] === q) j += 2;
        else if (sql[j] === q) break;
        else j += 1;
      }
      const t = sql.slice(i, j + 1);
      emit(t, q === '"' ? t : q + blank(t.slice(1, -1)) + q);
      i += t.length;
    } else if ((m = /^\$([A-Za-z_][\w]*)?\$/.exec(rest)) && !/[\w$]/.test(sql[i - 1] ?? '')) {
      const end = sql.indexOf(m[0], i + m[0].length);
      if (end < 0) openLine ??= line;
      const t = end < 0 ? rest : sql.slice(i, end + m[0].length);
      emit(t, m[0] + blank(t.slice(m[0].length, t.length - m[0].length)) + m[0]);
      i += t.length;
    } else if (rest[0] === ';') {
      if (/\S/.test(masked)) out.push({ code, masked, line: startLine });
      code = masked = '';
      startLine = 0;
      i += 1;
    } else {
      emit(rest[0]);
      i += 1;
    }
  }
  if (/\S/.test(masked)) out.push({ code, masked, line: startLine });
  return { statements: out, comments, openLine };
}

function splitTopLevel(s: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === sep && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  parts.push(cur.trim());
  return parts.filter((p) => p.length > 0);
}

// BACK-167 P1a: derivation rules of the P0 contract §3 (docs/planning/BACK-167/p0-codex-exec-mapping/contract.md),
// whose oracle is fixtures/expected.json. Anomalies degrade the summary; flags only inform. The outcome is never
// verified from the stream. Pure: no file system, process, environment or network.
import { EVENT_TYPES, ITEM_ID, ITEM_TYPES, THREAD_ID, isObject, redactEvent, type RedactedRow } from './redact';
import type { JsonValue, LineProblem, ScannedLine } from './scan';

export type LineState = 'ok' | 'unknown' | 'error' | 'duplicate';
export type RunState = 'completed_self_reported' | 'failed' | 'interrupted_or_unknown';
export type SummaryState = 'ok' | 'unknown' | 'error';
export type UsageState = 'reported' | 'unknown';

export interface Anomaly {
  readonly kind: string;
  readonly line?: number;
  readonly lines?: readonly number[];
  readonly itemId?: string;
  readonly duplicateOf?: number;
  readonly type?: string;
}

export interface Flag {
  readonly kind: string;
  readonly line: number;
  readonly itemId?: string;
}

export interface Derivation {
  readonly threadId: string | null;
  readonly runState: RunState;
  readonly summaryEvidenceState: SummaryState;
  readonly outcome: 'not_verified';
  readonly usage: UsageState;
  readonly expectedExitCode: 0 | 1 | null;
  readonly lineCount: number;
  readonly lines: Readonly<Record<string, LineState>>;
  readonly anomalies: readonly Anomaly[];
  readonly flags: readonly Flag[];
  /** Redacted rows for the lines that would become evidence (P1b); structure only (G6 §3). */
  readonly rows: readonly RedactedRow[];
}

const EVENTS = new Set<string>(EVENT_TYPES);
const ITEMS = new Set<string>(ITEM_TYPES);
const ERROR_LINE_KINDS: Readonly<Record<Exclude<LineProblem, 'duplicate_key'>, string>> = {
  malformed: 'malformed_line',
  forbidden_key: 'forbidden_key',
  too_deep: 'too_deep',
  line_too_long: 'line_too_long',
};
/** A type string is echoed into an anomaly only when it is short and plain; otherwise a fixed literal. */
const safeType = (t: JsonValue | undefined): string => (typeof t === 'string' && /^[a-z_.]{1,40}$/.test(t) ? t : 'unrecognized');

function usageReported(usage: JsonValue | undefined): boolean {
  if (!isObject(usage)) return false;
  const values = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'output_tokens', 'reasoning_output_tokens'].map((k) => usage[k]);
  return values.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0) && values.some((n) => (n as number) > 0);
}

/** Applies P0 §3 rules 1-10 and 12 to scanned lines. */
export function deriveCapture(scanned: readonly ScannedLine[]): Derivation {
  const lines: Record<string, LineState> = {};
  const anomalies: Anomaly[] = [];
  const flags: Flag[] = [];
  const parsedByLine = new Map<number, JsonValue>();
  const started = new Map<string, number>();
  const completed = new Map<string, { line: number; raw: string }>();
  const reconciled: Array<{ itemId: string; line: number }> = [];
  let threadId: string | null = null;
  let terminal: number | null = null;
  let runState: RunState = 'interrupted_or_unknown';
  let usage: UsageState = 'unknown';

  for (const s of scanned) {
    const n = s.line;
    const key = String(n);
    if (!s.ok) {
      if (s.problem === 'duplicate_key') {
        lines[key] = 'unknown';
        anomalies.push({ kind: 'duplicate_json_key', line: n });
      } else {
        lines[key] = 'error';
        anomalies.push({ kind: ERROR_LINE_KINDS[s.problem], line: n });
      }
      continue;
    }
    parsedByLine.set(n, s.value);
    const unknown = (anomaly: Anomaly): void => {
      lines[key] = 'unknown';
      anomalies.push(anomaly);
    };
    const v = isObject(s.value) ? s.value : undefined;
    const type = v === undefined ? undefined : v.type;
    if (terminal !== null) {
      unknown({ kind: 'event_after_terminal', line: n });
      continue;
    }
    if (v === undefined || typeof type !== 'string' || !EVENTS.has(type)) {
      unknown({ kind: 'unknown_event_type', type: safeType(type), line: n });
      continue;
    }
    lines[key] = 'ok';

    if (type.startsWith('item.')) {
      const item = isObject(v.item) ? v.item : undefined;
      const id = item !== undefined && typeof item.id === 'string' && ITEM_ID.test(item.id) ? item.id : undefined;
      if (item === undefined || id === undefined) {
        unknown({ kind: 'invalid_shape', line: n });
        continue;
      }
      if (typeof item.type !== 'string' || !ITEMS.has(item.type)) {
        unknown({ kind: 'unknown_item_type', type: safeType(item.type), line: n });
        continue;
      }
      if (type === 'item.started') {
        const done = completed.get(id);
        if (done !== undefined) {
          // A started item keeps its id until it completes, so a start after the completion is a reorder (rule 4).
          lines[String(done.line)] = 'unknown';
          unknown({ kind: 'completed_before_started', itemId: id, lines: [done.line, n] });
          continue;
        }
        started.set(id, n);
      } else if (type === 'item.completed') {
        const prev = completed.get(id);
        if (prev !== undefined) {
          if (prev.raw === s.raw) {
            lines[key] = 'duplicate';
            anomalies.push({ kind: 'exact_duplicate_line', itemId: id, line: n, duplicateOf: prev.line });
          } else {
            unknown({ kind: 'conflicting_completion', itemId: id, line: n });
          }
          continue;
        }
        completed.set(id, { line: n, raw: s.raw });
        const status = item.status;
        if (status === 'in_progress') reconciled.push({ itemId: id, line: n });
        else if (item.type === 'command_execution' && (status === 'declined' || status === 'failed')) flags.push({ kind: `command_${status}`, itemId: id, line: n });
        else if (item.type === 'file_change' && status === 'failed') flags.push({ kind: 'file_change_failed', itemId: id, line: n });
        if (item.type === 'error' && typeof item.message === 'string' && item.message.startsWith('model rerouted:')) {
          flags.push({ kind: 'model_rerouted', itemId: id, line: n });
        }
      }
    } else if (type === 'thread.started') {
      const tid = v.thread_id;
      if (typeof tid !== 'string' || !THREAD_ID.test(tid)) {
        unknown({ kind: 'invalid_shape', line: n });
        continue;
      }
      threadId ??= tid;
    } else if (type === 'error') {
      flags.push({ kind: 'error_event_seen', line: n });
    } else if (type === 'turn.completed') {
      terminal = n;
      runState = 'completed_self_reported';
      usage = usageReported(v.usage) ? 'reported' : 'unknown';
    } else if (type === 'turn.failed') {
      terminal = n;
      runState = 'failed';
    }
  }

  // Rules 4-6: unknown lines are preserved as minimal rows (never dropped, never given a known shape). Built after the
  // loop because a later reorder can turn an earlier completed line unknown. Duplicates and error lines get no row.
  const rows: RedactedRow[] = [...parsedByLine]
    .filter(([n]) => lines[String(n)] === 'ok' || lines[String(n)] === 'unknown')
    .map(([n, value]) => (lines[String(n)] === 'unknown' ? { line: n, eventType: 'unknown', textLengths: {} } : redactEvent(value, n)));

  if (terminal === null) anomalies.push({ kind: 'missing_terminal_event' });
  const open = [...started].filter(([id]) => !completed.has(id)).map(([itemId, line]) => ({ itemId, line }));
  for (const u of [...open, ...reconciled].sort((a, b) => a.line - b.line)) anomalies.push({ kind: 'unfinished_item', itemId: u.itemId, line: u.line });

  const hasError = Object.values(lines).includes('error');
  const degrading = anomalies.some((a) => a.kind !== 'exact_duplicate_line');
  const summaryEvidenceState: SummaryState = hasError ? 'error' : degrading ? 'unknown' : 'ok';

  // Rule 12: completed exits 0, failed exits 1; an interrupt that reconciled its items exits 1; otherwise unpredictable.
  let expectedExitCode: 0 | 1 | null = null;
  if (runState === 'completed_self_reported') expectedExitCode = 0;
  else if (runState === 'failed') expectedExitCode = 1;
  else if (!hasError && open.length === 0 && reconciled.length > 0) expectedExitCode = 1;

  return {
    threadId,
    runState,
    summaryEvidenceState,
    outcome: 'not_verified',
    usage,
    expectedExitCode,
    lineCount: scanned.length,
    lines,
    anomalies,
    flags,
    rows,
  };
}

export type ManifestCheck =
  | { readonly parsed: false; readonly summaryEvidenceState: 'unknown'; readonly anomalies: readonly Anomaly[] }
  | {
      readonly parsed: true;
      readonly runState: RunState;
      readonly summaryEvidenceState: SummaryState;
      readonly anomalies: readonly Anomaly[];
      readonly flags: ReadonlyArray<{ readonly kind: 'exit_code_mismatch'; readonly expected: 0 | 1; readonly reported: number }>;
    };

/** The schema pin of the P0 contract: openai/codex rust-v0.170.0. */
export const CLI_VERSION_PIN = /^codex-cli 0\.170\.[0-9]+$/;

/** Rule 11 (version gate) and the exit-code cross-check (a flag, never an anomaly). */
export function checkManifest(d: Derivation, manifest: { readonly cliVersion: string; readonly exitCode: number | null }): ManifestCheck {
  if (!CLI_VERSION_PIN.test(manifest.cliVersion)) return { parsed: false, summaryEvidenceState: 'unknown', anomalies: [{ kind: 'schema_version_mismatch' }] };
  const mismatch = d.expectedExitCode !== null && manifest.exitCode !== null && manifest.exitCode !== d.expectedExitCode;
  return {
    parsed: true,
    runState: d.runState,
    summaryEvidenceState: d.summaryEvidenceState,
    anomalies: d.anomalies,
    flags: mismatch ? [{ kind: 'exit_code_mismatch', expected: d.expectedExitCode as 0 | 1, reported: manifest.exitCode as number }] : [],
  };
}

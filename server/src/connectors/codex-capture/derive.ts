// BACK-167 P1a: derivation rules of the P0 contract §3 (docs/planning/BACK-167/p0-codex-exec-mapping/contract.md),
// whose oracle is fixtures/expected.json. Anomalies degrade the summary; flags only inform. The outcome is never
// verified from the stream. Pure: no file system, process, environment or network.
import { ITEM_ID, THREAD_ID, isEventType, isItemType, isObject, redactEvent, usageState, type RedactedRow, type UsageState } from './redact';
import type { JsonValue, LineProblem, ScannedLine } from './scan';

export type { UsageState } from './redact';
export type LineState = 'ok' | 'unknown' | 'error' | 'duplicate';
export type RunState = 'completed_self_reported' | 'failed' | 'interrupted_or_unknown';
export type SummaryState = 'ok' | 'unknown' | 'error';

export type AnomalyKind =
  | 'malformed_line'
  | 'forbidden_key'
  | 'too_deep'
  | 'line_too_long'
  | 'duplicate_json_key'
  | 'event_after_terminal'
  | 'unknown_event_type'
  | 'unknown_item_type'
  | 'invalid_shape'
  | 'completed_before_started'
  | 'exact_duplicate_line'
  | 'conflicting_completion'
  | 'missing_terminal_event'
  | 'unfinished_item';
export type FlagKind = 'error_event_seen' | 'command_declined' | 'command_failed' | 'file_change_failed' | 'model_rerouted';

export interface Anomaly {
  readonly kind: AnomalyKind;
  readonly line?: number;
  readonly lines?: readonly number[];
  readonly itemId?: string;
  readonly duplicateOf?: number;
  readonly type?: string;
}

export interface Flag {
  readonly kind: FlagKind;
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

const ERROR_LINE_KINDS: Readonly<Record<Exclude<LineProblem, 'duplicate_key'>, AnomalyKind>> = {
  malformed: 'malformed_line',
  forbidden_key: 'forbidden_key',
  too_deep: 'too_deep',
  line_too_long: 'line_too_long',
};
/** A type string is echoed into an anomaly only when it is short and plain; otherwise a fixed literal. */
const safeType = (t: JsonValue | undefined): string => (typeof t === 'string' && /^[a-z_.]{1,40}$/.test(t) ? t : 'unrecognized');

/** Mutable working state of one derivation; never leaves this module. */
interface State {
  readonly lines: Record<string, LineState>;
  readonly anomalies: Anomaly[];
  readonly flags: Flag[];
  /** Parsed values (or null for an unparseable-but-unknown line) of every line that may keep a row. */
  readonly parsed: Map<number, JsonValue>;
  readonly started: Map<string, number>;
  readonly completed: Map<string, { readonly line: number; readonly raw: string }>;
  readonly reconciled: Array<{ readonly itemId: string; readonly line: number }>;
  threadId: string | null;
  terminal: number | null;
  runState: RunState;
  usage: UsageState;
}

function markUnknown(st: State, line: number, anomaly: Anomaly): void {
  st.lines[String(line)] = 'unknown';
  st.anomalies.push(anomaly);
}

/** A line the scanner could not parse: duplicate keys make it unknown (rule G11), anything else an error line. */
function handleProblem(st: State, line: number, problem: LineProblem): void {
  if (problem === 'duplicate_key') {
    st.parsed.set(line, null);
    markUnknown(st, line, { kind: 'duplicate_json_key', line });
    return;
  }
  st.lines[String(line)] = 'error';
  st.anomalies.push({ kind: ERROR_LINE_KINDS[problem], line });
}

function flagCompletion(st: State, item: { [key: string]: JsonValue }, itemId: string, line: number): void {
  const status = item.status;
  if (status === 'in_progress') st.reconciled.push({ itemId, line });
  else if (item.type === 'command_execution' && status === 'declined') st.flags.push({ kind: 'command_declined', itemId, line });
  else if (item.type === 'command_execution' && status === 'failed') st.flags.push({ kind: 'command_failed', itemId, line });
  else if (item.type === 'file_change' && status === 'failed') st.flags.push({ kind: 'file_change_failed', itemId, line });
  if (item.type === 'error' && typeof item.message === 'string' && item.message.startsWith('model rerouted:')) {
    st.flags.push({ kind: 'model_rerouted', itemId, line });
  }
}

/** item.started / item.updated / item.completed (rules 3, 4, 8, 9). */
function handleItem(st: State, type: string, v: { [key: string]: JsonValue }, line: number, raw: string): void {
  const item = isObject(v.item) ? v.item : undefined;
  const id = item !== undefined && typeof item.id === 'string' && ITEM_ID.test(item.id) ? item.id : undefined;
  if (item === undefined || id === undefined) return markUnknown(st, line, { kind: 'invalid_shape', line });
  if (!isItemType(item.type)) return markUnknown(st, line, { kind: 'unknown_item_type', type: safeType(item.type), line });

  if (type === 'item.started') {
    const done = st.completed.get(id);
    if (done === undefined) {
      st.started.set(id, line);
      return;
    }
    // A started item keeps its id until it completes, so a start after the completion is a reorder (rule 4).
    st.lines[String(done.line)] = 'unknown';
    return markUnknown(st, line, { kind: 'completed_before_started', itemId: id, lines: [done.line, line] });
  }
  if (type !== 'item.completed') return;
  const prev = st.completed.get(id);
  if (prev !== undefined && prev.raw === raw) {
    st.lines[String(line)] = 'duplicate';
    st.anomalies.push({ kind: 'exact_duplicate_line', itemId: id, line, duplicateOf: prev.line });
    return;
  }
  if (prev !== undefined) return markUnknown(st, line, { kind: 'conflicting_completion', itemId: id, line });
  st.completed.set(id, { line, raw });
  flagCompletion(st, item, id, line);
}

/** One parsed line (rules 1, 5, 6, 7 and the per-event cases). */
function handleLine(st: State, line: number, value: JsonValue, raw: string): void {
  st.parsed.set(line, value);
  const v = isObject(value) ? value : undefined;
  const type = v?.type;
  if (st.terminal !== null) return markUnknown(st, line, { kind: 'event_after_terminal', line });
  if (v === undefined || !isEventType(type)) return markUnknown(st, line, { kind: 'unknown_event_type', type: safeType(type), line });
  st.lines[String(line)] = 'ok';
  if (type.startsWith('item.')) return handleItem(st, type, v, line, raw);
  if (type === 'thread.started') {
    const tid = v.thread_id;
    if (typeof tid !== 'string' || !THREAD_ID.test(tid)) return markUnknown(st, line, { kind: 'invalid_shape', line });
    st.threadId ??= tid;
  } else if (type === 'error') {
    st.flags.push({ kind: 'error_event_seen', line });
  } else if (type === 'turn.completed') {
    st.terminal = line;
    st.runState = 'completed_self_reported';
    st.usage = usageState(v.usage);
  } else if (type === 'turn.failed') {
    st.terminal = line;
    st.runState = 'failed';
  }
}

/** Rule 12: completed exits 0, failed exits 1; an interrupt that reconciled its items exits 1; otherwise unpredictable. */
function expectedExit(st: State, hasError: boolean, openCount: number): 0 | 1 | null {
  if (st.runState === 'completed_self_reported') return 0;
  if (st.runState === 'failed') return 1;
  return !hasError && openCount === 0 && st.reconciled.length > 0 ? 1 : null;
}

/** Rules 4-6: unknown lines keep a minimal row (never dropped, never given a known shape); duplicates and errors none. */
function buildRows(st: State): RedactedRow[] {
  return [...st.parsed]
    .filter(([n]) => st.lines[String(n)] === 'ok' || st.lines[String(n)] === 'unknown')
    .map(([n, value]) => (st.lines[String(n)] === 'unknown' ? { line: n, eventType: 'unknown', textLengths: {} } : redactEvent(value, n)));
}

function finish(st: State, lineCount: number): Derivation {
  if (st.terminal === null) st.anomalies.push({ kind: 'missing_terminal_event' });
  const open = [...st.started].filter(([id]) => !st.completed.has(id)).map(([itemId, line]) => ({ itemId, line }));
  for (const u of [...open, ...st.reconciled].sort((a, b) => a.line - b.line)) st.anomalies.push({ kind: 'unfinished_item', itemId: u.itemId, line: u.line });
  const hasError = Object.values(st.lines).includes('error');
  const degrading = st.anomalies.some((a) => a.kind !== 'exact_duplicate_line');
  return {
    threadId: st.threadId,
    runState: st.runState,
    summaryEvidenceState: hasError ? 'error' : degrading ? 'unknown' : 'ok',
    outcome: 'not_verified',
    usage: st.usage,
    expectedExitCode: expectedExit(st, hasError, open.length),
    lineCount,
    lines: st.lines,
    anomalies: st.anomalies,
    flags: st.flags,
    rows: buildRows(st),
  };
}

/** Applies P0 §3 rules 1-10 and 12 to scanned lines. */
export function deriveCapture(scanned: readonly ScannedLine[]): Derivation {
  const st: State = {
    lines: {},
    anomalies: [],
    flags: [],
    parsed: new Map(),
    started: new Map(),
    completed: new Map(),
    reconciled: [],
    threadId: null,
    terminal: null,
    runState: 'interrupted_or_unknown',
    usage: 'unknown',
  };
  for (const s of scanned) {
    if (s.ok) handleLine(st, s.line, s.value, s.raw);
    else handleProblem(st, s.line, s.problem);
  }
  return finish(st, scanned.length);
}

export interface ExitCodeMismatch {
  readonly kind: 'exit_code_mismatch';
  readonly expected: 0 | 1;
  readonly reported: number;
}

export type ManifestCheck =
  | { readonly parsed: false; readonly summaryEvidenceState: 'unknown'; readonly anomalies: ReadonlyArray<{ readonly kind: 'schema_version_mismatch' }> }
  | {
      readonly parsed: true;
      readonly runState: RunState;
      readonly summaryEvidenceState: SummaryState;
      readonly anomalies: readonly Anomaly[];
      readonly flags: readonly ExitCodeMismatch[];
    };

/** The schema pin of the P0 contract: openai/codex rust-v0.170.0. */
export const CLI_VERSION_PIN = /^codex-cli 0\.170\.[0-9]+$/;

/** Rule 11 (version gate) and the exit-code cross-check (a flag, never an anomaly). */
export function checkManifest(d: Derivation, manifest: { readonly cliVersion: string; readonly exitCode: number | null }): ManifestCheck {
  if (!CLI_VERSION_PIN.test(manifest.cliVersion)) return { parsed: false, summaryEvidenceState: 'unknown', anomalies: [{ kind: 'schema_version_mismatch' }] };
  const { expectedExitCode: expected } = d;
  const { exitCode: reported } = manifest;
  const flags: ExitCodeMismatch[] = expected !== null && reported !== null && reported !== expected ? [{ kind: 'exit_code_mismatch', expected, reported }] : [];
  return { parsed: true, runState: d.runState, summaryEvidenceState: d.summaryEvidenceState, anomalies: d.anomalies, flags };
}

// BACK-167 P1a: G6 §3 redaction, deny by default, with the owner decisions of BACK-167 comment 19249:
// D-G6-7 (file paths kept as depth and extension only; rejection rules kept), D-G6-4 amended (free text kept as
// byte length only; no hash, no HMAC). Pure: no file system, process, environment or network.
import { LIMITS, type JsonValue } from './scan';

export type FileKind = 'add' | 'delete' | 'update' | 'unknown';
export type FileEntry =
  | { readonly kind: FileKind; readonly depth: number; readonly ext: string }
  | { readonly kind: FileKind; readonly rejected: true };

export type PathShape = { readonly rejected: true } | { readonly rejected: false; readonly depth: number; readonly ext: string };

export interface RedactedUsage {
  readonly input_tokens: number;
  readonly cached_input_tokens: number;
  readonly cache_write_input_tokens: number;
  readonly output_tokens: number;
  readonly reasoning_output_tokens: number;
}

/** The only shape a derived row may take. Every string is an enum value, `item_N`, a UUID or a fixed literal. */
export interface RedactedRow {
  readonly line: number;
  readonly eventType: string;
  readonly threadId?: string;
  readonly itemType?: string;
  readonly itemId?: string;
  readonly status?: string;
  readonly exitCode?: number | null;
  readonly usageState?: 'reported' | 'unknown';
  readonly usage?: RedactedUsage;
  readonly files?: { readonly count: number; readonly truncated: boolean; readonly entries: readonly FileEntry[] };
  readonly textLengths: Readonly<Record<string, number>>;
}

export const EVENT_TYPES = ['thread.started', 'turn.started', 'item.started', 'item.updated', 'item.completed', 'turn.completed', 'turn.failed', 'error'] as const;
export const ITEM_TYPES = ['agent_message', 'reasoning', 'command_execution', 'file_change', 'mcp_tool_call', 'collab_tool_call', 'web_search', 'todo_list', 'error'] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export type ItemType = (typeof ITEM_TYPES)[number];
export type UsageState = 'reported' | 'unknown';
const EVENTS: ReadonlySet<string> = new Set(EVENT_TYPES);
const ITEMS: ReadonlySet<string> = new Set(ITEM_TYPES);
export const isEventType = (v: JsonValue | undefined): v is EventType => typeof v === 'string' && EVENTS.has(v);
export const isItemType = (v: JsonValue | undefined): v is ItemType => typeof v === 'string' && ITEMS.has(v);
/** Integers stored in a row are bounded (no covert large-number channel); anything else is not stored. */
const MAX_INT = 2 ** 31 - 1;
const boundedInt = (v: JsonValue | undefined): v is number => typeof v === 'number' && Number.isInteger(v) && v >= -MAX_INT && v <= MAX_INT;
const STATUSES = new Set(['in_progress', 'completed', 'failed', 'declined']);
const FILE_KINDS = new Set(['add', 'delete', 'update']);
const USAGE_KEYS = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'output_tokens', 'reasoning_output_tokens'] as const;

export const ITEM_ID = /^item_[0-9]{1,6}$/;
export const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SAFE_PATH = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;
const RESERVED = /^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])$/i;
const EXTENSION = /^[a-z0-9]{1,10}$/;

const encoder = new TextEncoder();
const byteLength = (s: string): number => encoder.encode(s).length;

export function isObject(v: JsonValue | undefined): v is { [key: string]: JsonValue } {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
const str = (v: JsonValue | undefined): string | undefined => (typeof v === 'string' ? v : undefined);

/** D-G6-7: depth and extension only. Anything that is not a plain relative path is rejected with no trace of it. */
export function pathShape(path: string): PathShape {
  const rejected = { rejected: true } as const;
  if (path.length === 0 || path.length > 300) return rejected;
  if (/^[A-Za-z]:/.test(path) || path.startsWith('/') || path.startsWith('\\') || path.includes(':')) return rejected;
  const normalized = path.replaceAll('\\', '/');
  if (!SAFE_PATH.test(normalized)) return rejected;
  const segments = normalized.split('/');
  if (segments.some((s) => s === '.' || s === '..' || RESERVED.test(s.split('.')[0]!))) return rejected;
  const last = segments[segments.length - 1]!;
  const dot = last.lastIndexOf('.');
  const raw = dot > 0 ? last.slice(dot + 1).toLowerCase() : 'none';
  return { rejected: false, depth: segments.length, ext: raw === 'none' || EXTENSION.test(raw) ? raw : 'other' };
}

function lengthOf(v: JsonValue | undefined): number | undefined {
  if (v === undefined || v === null) return undefined;
  return byteLength(typeof v === 'string' ? v : JSON.stringify(v));
}

/** Free-text fields per item type, recorded as byte lengths only (G6 §3, D-G6-4 amended). */
const TEXT_FIELDS: Readonly<Record<string, ReadonlyArray<readonly [field: string, label: string]>>> = {
  command_execution: [['command', 'command'], ['aggregated_output', 'aggregated_output']],
  agent_message: [['text', 'agent_message.text']],
  reasoning: [['text', 'reasoning.text']],
  error: [['message', 'error.message']],
  mcp_tool_call: [['arguments', 'mcp.arguments'], ['result', 'mcp.result'], ['error', 'mcp.error']],
  web_search: [['query', 'web_search.query'], ['results', 'web_search.results']],
  collab_tool_call: [['prompt', 'collab.prompt']],
  todo_list: [['items', 'todo_list.items']],
};

function textLengths(item: { [key: string]: JsonValue }, itemType: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [field, label] of TEXT_FIELDS[itemType] ?? []) {
    const n = lengthOf(item[field]);
    if (n !== undefined) out[label] = n;
  }
  return out;
}

/** Usage counters as bounded non-negative integers, or null; all-zero is "not reported" (P0 rule 7). */
function readUsage(v: JsonValue | undefined): RedactedUsage | null {
  if (!isObject(v)) return null;
  const counters: number[] = [];
  for (const k of USAGE_KEYS) {
    const n = v[k];
    if (!boundedInt(n) || n < 0) return null;
    counters.push(n);
  }
  if (!counters.some((n) => n > 0)) return null;
  const [input_tokens, cached_input_tokens, cache_write_input_tokens, output_tokens, reasoning_output_tokens] = counters as [number, number, number, number, number];
  return { input_tokens, cached_input_tokens, cache_write_input_tokens, output_tokens, reasoning_output_tokens };
}

/** The one usage rule, shared by derivation and redaction. */
export function usageState(v: JsonValue | undefined): UsageState {
  return readUsage(v) === null ? 'unknown' : 'reported';
}

function redactUsage(v: JsonValue | undefined): Pick<RedactedRow, 'usageState' | 'usage'> {
  const usage = readUsage(v);
  return usage === null ? { usageState: 'unknown' } : { usageState: 'reported', usage };
}

type RedactedFiles = NonNullable<RedactedRow['files']>;

function redactFiles(changes: JsonValue | undefined): RedactedFiles {
  const list = Array.isArray(changes) ? changes : [];
  const entries: FileEntry[] = list.slice(0, LIMITS.maxFileEntries).map((c) => {
    const kindRaw = isObject(c) ? str(c.kind) : undefined;
    const kind: FileKind = kindRaw !== undefined && FILE_KINDS.has(kindRaw) ? (kindRaw as FileKind) : 'unknown';
    const path = isObject(c) ? str(c.path) : undefined;
    const shape = path === undefined ? ({ rejected: true } as const) : pathShape(path);
    return shape.rejected ? { kind, rejected: true } : { kind, depth: shape.depth, ext: shape.ext };
  });
  return { count: list.length, truncated: list.length > entries.length, entries };
}

/** One derived row for one capture line: structure only (G6 §3). Unknown values become the literal "unknown". */
export function redactEvent(event: JsonValue, line: number): RedactedRow {
  const e = isObject(event) ? event : {};
  const type = e.type;
  if (!isEventType(type)) return { line, eventType: 'unknown', textLengths: {} };

  if (type === 'thread.started') {
    const id = str(e.thread_id);
    return { line, eventType: type, threadId: id !== undefined && THREAD_ID.test(id) ? id : 'unknown', textLengths: {} };
  }
  if (type === 'turn.completed') return { line, eventType: type, ...redactUsage(e.usage), textLengths: {} };
  if (type === 'turn.failed') {
    const n = lengthOf(isObject(e.error) ? e.error.message : undefined);
    return { line, eventType: type, textLengths: n === undefined ? {} : { 'error.message': n } };
  }
  if (type === 'error') {
    const n = lengthOf(e.message);
    return { line, eventType: type, textLengths: n === undefined ? {} : { 'error.message': n } };
  }
  if (!type.startsWith('item.')) return { line, eventType: type, textLengths: {} };

  const item = isObject(e.item) ? e.item : {};
  const itemType: ItemType | 'unknown' = isItemType(item.type) ? item.type : 'unknown';
  const rawId = str(item.id);
  const row: { -readonly [K in keyof RedactedRow]: RedactedRow[K] } = {
    line,
    eventType: type,
    itemType,
    itemId: rawId !== undefined && ITEM_ID.test(rawId) ? rawId : 'unknown',
    textLengths: itemType === 'unknown' ? {} : textLengths(item, itemType),
  };
  if ('status' in item) {
    const s = str(item.status);
    row.status = s !== undefined && STATUSES.has(s) ? s : 'unknown';
  }
  if (itemType === 'command_execution' && 'exit_code' in item) {
    const code = item.exit_code;
    row.exitCode = boundedInt(code) ? code : null;
  }
  if (itemType === 'file_change') {
    const files = redactFiles(item.changes);
    row.files = files;
    // The 64 KB payload check (D-G7-3): drop entries, keep the count, before a row could ever exceed it.
    if (byteLength(JSON.stringify(row)) > LIMITS.maxPayloadBytes) row.files = { count: files.count, truncated: true, entries: [] };
  }
  return row;
}

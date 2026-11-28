// BACK-167 P1a: line scanner for `codex exec --json` captures (P0 contract §1.1, G7 §3.3 step 6, D-G7-3 limits).
// Pure: no file system, process, environment or network. A strict JSON parser is used instead of JSON.parse because
// JSON.parse has no depth cap, silently keeps the last of two duplicate keys (G11), and builds objects whose
// prototype keys could pollute. Objects are created without a prototype.

export const LIMITS = Object.freeze({
  maxBytes: 5 * 1024 * 1024,
  maxLines: 20_000,
  maxLineBytes: 1024 * 1024,
  maxDepth: 32,
  maxPayloadBytes: 65_536,
  maxFileEntries: 200,
  windowDays: 7,
});

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type ParseProblem = 'malformed' | 'duplicate_key' | 'forbidden_key' | 'too_deep';
export type LineProblem = ParseProblem | 'line_too_long';
export type ParseResult = { readonly ok: true; readonly value: JsonValue } | { readonly ok: false; readonly problem: ParseProblem };

/** `raw` is the line text; it never leaves the verifier process (D-G6-2). */
export type ScannedLine =
  | { readonly line: number; readonly raw: string; readonly ok: true; readonly value: JsonValue }
  | { readonly line: number; readonly raw: string; readonly ok: false; readonly problem: LineProblem };

export type ScanRefusal = 'too_large' | 'too_many_lines' | 'not_utf8';
export type ScanResult = { readonly ok: true; readonly lines: readonly ScannedLine[] } | { readonly ok: false; readonly refused: ScanRefusal };

// Objects are prototype-less, so only `__proto__` could ever matter; `constructor` and `prototype` are refused too as a
// deliberate policy: no Codex event uses them, and refusing keeps every downstream consumer safe by construction.
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
const ESCAPES: Readonly<Record<string, string>> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

class ParseFailure {
  constructor(readonly problem: ParseProblem) {}
}

/** Parses one line of strict JSON (RFC 8259), with a depth cap, duplicate-key and prototype-key detection. */
export function parseJsonLine(text: string, maxDepth: number = LIMITS.maxDepth): ParseResult {
  let i = 0;
  const fail = (problem: ParseProblem): never => {
    throw new ParseFailure(problem);
  };
  const skipSpace = (): void => {
    while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i++;
  };
  const expect = (ch: string): void => {
    if (text[i] !== ch) fail('malformed');
    i++;
  };

  const parseString = (): string => {
    expect('"');
    let out = '';
    for (;;) {
      if (i >= text.length) fail('malformed');
      const ch = text[i]!;
      const code = ch.charCodeAt(0);
      if (ch === '"') {
        i++;
        return out;
      }
      if (code < 0x20) fail('malformed');
      if (ch !== '\\') {
        out += ch;
        i++;
        continue;
      }
      const esc = text[i + 1];
      if (esc === 'u') {
        const hex = text.slice(i + 2, i + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('malformed');
        out += String.fromCharCode(Number.parseInt(hex, 16));
        i += 6;
      } else if (esc !== undefined && esc in ESCAPES) {
        out += ESCAPES[esc];
        i += 2;
      } else {
        fail('malformed');
      }
    }
  };

  const parseLiteral = <T extends JsonValue>(word: string, value: T): T => {
    if (text.slice(i, i + word.length) !== word) fail('malformed');
    i += word.length;
    return value;
  };

  const parseNumber = (): number => {
    NUMBER.lastIndex = i;
    const token = NUMBER.exec(text)?.[0] ?? '';
    if (token.length === 0) fail('malformed');
    i += token.length;
    const n = Number(token);
    if (!Number.isFinite(n)) fail('malformed'); // e.g. 1e999
    return n;
  };

  const parseValue = (depth: number): JsonValue => {
    skipSpace();
    const ch = text[i];
    if (ch === '{') return parseObject(depth + 1);
    if (ch === '[') return parseArray(depth + 1);
    if (ch === '"') return parseString();
    if (ch === 't') return parseLiteral('true', true);
    if (ch === 'f') return parseLiteral('false', false);
    if (ch === 'n') return parseLiteral('null', null);
    return parseNumber();
  };

  const parseArray = (depth: number): JsonValue[] => {
    if (depth > maxDepth) fail('too_deep');
    expect('[');
    const out: JsonValue[] = [];
    skipSpace();
    if (text[i] === ']') {
      i++;
      return out;
    }
    for (;;) {
      out.push(parseValue(depth));
      skipSpace();
      if (text[i] === ']') {
        i++;
        return out;
      }
      expect(',');
    }
  };

  const parseObject = (depth: number): { [key: string]: JsonValue } => {
    if (depth > maxDepth) fail('too_deep');
    expect('{');
    const out = Object.create(null) as { [key: string]: JsonValue };
    const seen = new Set<string>();
    skipSpace();
    if (text[i] === '}') {
      i++;
      return out;
    }
    for (;;) {
      skipSpace();
      const key = parseString();
      if (FORBIDDEN_KEYS.has(key)) fail('forbidden_key');
      if (seen.has(key)) fail('duplicate_key');
      seen.add(key);
      skipSpace();
      expect(':');
      out[key] = parseValue(depth);
      skipSpace();
      if (text[i] === '}') {
        i++;
        return out;
      }
      expect(',');
    }
  };

  try {
    const value = parseValue(0);
    skipSpace();
    if (i !== text.length) fail('malformed');
    return { ok: true, value };
  } catch (err) {
    if (err instanceof ParseFailure) return { ok: false, problem: err.problem };
    throw err;
  }
}

const encoder = new TextEncoder();

/** Splits a capture into numbered lines (1-based; blank lines skipped) and parses each, under the D-G7-3 limits. */
export function scanCapture(bytes: Uint8Array): ScanResult {
  if (bytes.length > LIMITS.maxBytes) return { ok: false, refused: 'too_large' };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, refused: 'not_utf8' };
  }
  const segments = text.split('\n');
  if (segments.length > 0 && segments[segments.length - 1] === '') segments.pop();
  if (segments.length > LIMITS.maxLines) return { ok: false, refused: 'too_many_lines' };

  const lines: ScannedLine[] = [];
  segments.forEach((segment, index) => {
    const raw = segment.endsWith('\r') ? segment.slice(0, -1) : segment;
    // Only empty or ASCII-blank lines are skipped; a line of other Unicode whitespace is parsed (and is malformed).
    if (/^[ \t]*$/.test(raw)) return;
    const line = index + 1;
    if (raw.length > LIMITS.maxLineBytes || encoder.encode(raw).length > LIMITS.maxLineBytes) {
      lines.push({ line, raw, ok: false, problem: 'line_too_long' });
      return;
    }
    const parsed = parseJsonLine(raw);
    lines.push(parsed.ok ? { line, raw, ok: true, value: parsed.value } : { line, raw, ok: false, problem: parsed.problem });
  });
  return { ok: true, lines };
}

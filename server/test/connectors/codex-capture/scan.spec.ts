// BACK-167 P1a: the custom line scanner (G7 §3.3 step 6, D-G7-3 limits, G11 duplicate keys, prototype keys).
import { LIMITS, parseJsonLine, scanCapture } from '../../../src/connectors/codex-capture/scan';
import { deriveCapture } from '../../../src/connectors/codex-capture/derive';

const bytes = (text: string) => Buffer.from(text, 'utf8');

describe('parseJsonLine', () => {
  it('parses strict JSON into plain values', () => {
    expect(parseJsonLine('{"a":[1,-2.5e3,true,null,"x\\u0041"],"b":{}}')).toEqual({ ok: true, value: { a: [1, -2500, true, null, 'xA'], b: {} } });
  });

  it.each(['{"a":1,}', "{'a':1}", '{"a":01}', '[1 2]', '{"a":1} x', '', 'NaN', '{"a":"\u0001"}', '{"a":1', '"\\x"', '1e999', '-', ' '])('rejects malformed %j', (text) => {
    expect(parseJsonLine(text)).toEqual({ ok: false, problem: 'malformed' });
  });

  it('flags a duplicate key instead of keeping the last value', () => {
    expect(parseJsonLine('{"item":{"id":"item_0","id":"item_9"}}')).toEqual({ ok: false, problem: 'duplicate_key' });
  });

  it.each(['__proto__', 'constructor', 'prototype'])('rejects the prototype key %s', (key) => {
    expect(parseJsonLine(`{"a":{"${key}":{"polluted":true}}}`)).toEqual({ ok: false, problem: 'forbidden_key' });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it(`caps nesting at depth ${LIMITS.maxDepth}`, () => {
    const at = (n: number) => '['.repeat(n) + ']'.repeat(n);
    expect(parseJsonLine(at(LIMITS.maxDepth)).ok).toBe(true);
    expect(parseJsonLine(at(LIMITS.maxDepth + 1))).toEqual({ ok: false, problem: 'too_deep' });
  });

  it('returns objects with no prototype, so parsed keys cannot shadow Object methods', () => {
    const r = parseJsonLine('{"toString":1}');
    expect(r.ok && Object.getPrototypeOf(r.value)).toBeNull();
  });
});

describe('scanCapture limits (D-G7-3)', () => {
  it('numbers lines from 1 and ignores a trailing newline and blank lines', () => {
    const r = scanCapture(bytes('{"type":"turn.started"}\n\n{"type":"turn.started"}\n'));
    expect(r.ok && r.lines.map((l) => l.line)).toEqual([1, 3]);
  });

  it('parses (and flags) a line of Unicode-only whitespace instead of silently skipping it', () => {
    const r = scanCapture(bytes('{"type":"turn.started"}\n  \n'));
    expect(r.ok && r.lines.map((l) => [l.line, l.ok])).toEqual([[1, true], [2, false]]);
  });

  it('measures the line limit in UTF-8 bytes, not characters', () => {
    const multiByte = `"${'é'.repeat(LIMITS.maxLineBytes / 2 + 1)}"`; // under the limit in chars, over it in bytes
    const r = scanCapture(bytes(`${multiByte}\n`));
    expect(r.ok && r.lines[0]).toEqual(expect.objectContaining({ ok: false, problem: 'line_too_long' }));
  });

  it('accepts CRLF line endings', () => {
    const r = scanCapture(bytes('{"type":"turn.started"}\r\n{"type":"turn.started"}\r\n'));
    expect(r.ok && r.lines.every((l) => l.ok)).toBe(true);
  });

  it(`refuses more than ${LIMITS.maxBytes} bytes`, () => {
    expect(scanCapture(Buffer.alloc(LIMITS.maxBytes + 1, 0x20))).toEqual({ ok: false, refused: 'too_large' });
  });

  it(`refuses more than ${LIMITS.maxLines} lines (many small lines)`, () => {
    expect(scanCapture(bytes('{}\n'.repeat(LIMITS.maxLines + 1)))).toEqual({ ok: false, refused: 'too_many_lines' });
  });

  it(`marks a line over ${LIMITS.maxLineBytes} bytes as an error line without parsing it`, () => {
    const long = `{"type":"error","message":"${'x'.repeat(LIMITS.maxLineBytes)}"}`;
    const r = scanCapture(bytes(`${long}\n`));
    expect(r.ok && r.lines[0]).toEqual(expect.objectContaining({ line: 1, ok: false, problem: 'line_too_long' }));
  });

  it('refuses bytes that are not valid UTF-8', () => {
    expect(scanCapture(Buffer.from([0x7b, 0xff, 0x7d]))).toEqual({ ok: false, refused: 'not_utf8' });
  });
});

describe('scanner problems become derivation anomalies', () => {
  it('a duplicate-key line is unknown and degrades the summary', () => {
    const scanned = scanCapture(
      bytes(
        [
          '{"type":"thread.started","thread_id":"0199a000-0000-7000-8000-00000000abcd"}',
          '{"type":"turn.started"}',
          '{"type":"item.completed","item":{"id":"item_0","type":"web_search","id":"item_7","query":"q","action":{}}}',
          '{"type":"turn.completed","usage":{"input_tokens":1,"cached_input_tokens":0,"cache_write_input_tokens":0,"output_tokens":1,"reasoning_output_tokens":0}}',
        ].join('\n'),
      ),
    );
    if (!scanned.ok) throw new Error('refused');
    const d = deriveCapture(scanned.lines);
    expect(d.lines['3']).toBe('unknown');
    expect(d.anomalies).toContainEqual({ kind: 'duplicate_json_key', line: 3 });
    expect(d.summaryEvidenceState).toBe('unknown');
    // Preserved, not dropped (contract rules 5-6): the line keeps a minimal unknown row, in line order.
    expect(d.rows.map((r) => [r.line, r.eventType])).toEqual([[1, 'thread.started'], [2, 'turn.started'], [3, 'unknown'], [4, 'turn.completed']]);
  });

  it.each([
    ['{"type":"turn.started","__proto__":{}}', 'forbidden_key'],
    [`${'['.repeat(40)}${']'.repeat(40)}`, 'too_deep'],
    ['{"type":', 'malformed_line'],
  ])('%s is an error line (%s) and makes the summary error', (text, kind) => {
    const scanned = scanCapture(bytes(`${text}\n`));
    if (!scanned.ok) throw new Error('refused');
    const d = deriveCapture(scanned.lines);
    expect(d.lines['1']).toBe('error');
    expect(d.anomalies).toContainEqual({ kind, line: 1 });
    expect(d.summaryEvidenceState).toBe('error');
  });
});

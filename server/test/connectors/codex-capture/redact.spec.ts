// BACK-167 P1a: G6 §3 allowlist with D-G6-7 (path depth and extension only) and D-G6-4 amended (lengths only, no hash, no HMAC).
import { LIMITS } from '../../../src/connectors/codex-capture/scan';
import { pathShape, redactEvent } from '../../../src/connectors/codex-capture/redact';

const SECRET = 'ghp_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

describe('pathShape (D-G6-7)', () => {
  it.each([
    ['src/fixture.ts', { rejected: false, depth: 2, ext: 'ts' }],
    ['README', { rejected: false, depth: 1, ext: 'none' }],
    ['docs\\guide\\Intro.MD', { rejected: false, depth: 3, ext: 'md' }],
    ['a/b.verylongextension1', { rejected: false, depth: 2, ext: 'other' }],
    ['a/b.t-s', { rejected: false, depth: 2, ext: 'other' }],
  ])('%s keeps depth and extension only', (path, shape) => {
    expect(pathShape(path)).toEqual(shape);
  });

  it.each([
    '../etc/passwd',
    'a/../../b',
    '/etc/passwd',
    'C:\\Windows\\win.ini',
    'C:foo.txt',
    '\\\\server\\share\\x.txt',
    '\\\\?\\C:\\x.txt',
    'notes.txt:secret',
    'CON.txt',
    'dir/nul',
    'lpt1',
    'a/./b',
    'a//b',
    'x'.repeat(301),
    'a b.txt',
    '',
  ])('rejects %j with no trace of the path', (path) => {
    expect(pathShape(path)).toEqual({ rejected: true });
  });
});

describe('redactEvent (G6 §3, deny by default)', () => {
  it('keeps structure and byte lengths of free text, never the text or a hash of it', () => {
    const event = {
      type: 'item.completed',
      item: { id: 'item_0', type: 'command_execution', command: `export TOKEN=${SECRET}`, aggregated_output: `${SECRET}\n`, exit_code: 0, status: 'completed' },
    };
    const row = redactEvent(event, 4);
    expect(row).toEqual({
      line: 4,
      eventType: 'item.completed',
      itemType: 'command_execution',
      itemId: 'item_0',
      status: 'completed',
      exitCode: 0,
      textLengths: { command: Buffer.byteLength(event.item.command), aggregated_output: Buffer.byteLength(event.item.aggregated_output) },
    });
    const text = JSON.stringify(row);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('TOKEN');
    expect(text).not.toMatch(/[0-9a-f]{32,}/);
  });

  it('reduces agent, reasoning and error text to lengths', () => {
    for (const [type, field] of [
      ['agent_message', 'text'],
      ['reasoning', 'text'],
      ['error', 'message'],
    ] as const) {
      const row = redactEvent({ type: 'item.completed', item: { id: 'item_1', type, [field]: SECRET } }, 2);
      expect(JSON.stringify(row)).not.toContain(SECRET);
      expect(row.textLengths).toEqual({ [`${type}.${field}`]: SECRET.length });
    }
    const failed = redactEvent({ type: 'turn.failed', error: { message: SECRET } }, 3);
    expect(failed.textLengths).toEqual({ 'error.message': SECRET.length });
  });

  it('stores file changes as kind, depth and extension; rejected paths leave no trace', () => {
    const row = redactEvent(
      {
        type: 'item.completed',
        item: { id: 'item_2', type: 'file_change', status: 'failed', changes: [{ path: 'src/a.ts', kind: 'update' }, { path: `../${SECRET}.txt`, kind: 'add' }] },
      },
      8,
    );
    expect(row.files).toEqual({ count: 2, truncated: false, entries: [{ kind: 'update', depth: 2, ext: 'ts' }, { kind: 'add', rejected: true }] });
    expect(JSON.stringify(row)).not.toContain(SECRET);
  });

  it('caps file entries at 200 and says so', () => {
    const changes = Array.from({ length: 250 }, (_, i) => ({ path: `src/f${i}.ts`, kind: 'add' }));
    const row = redactEvent({ type: 'item.completed', item: { id: 'item_3', type: 'file_change', status: 'completed', changes } }, 5);
    expect(row.files?.count).toBe(250);
    expect(row.files?.entries).toHaveLength(200);
    expect(row.files?.truncated).toBe(true);
  });

  it('keeps payloads under the 64 KB limit', () => {
    const changes = Array.from({ length: 200 }, (_, i) => ({ path: `${'d/'.repeat(100)}f${i}.ts`, kind: 'update' }));
    const row = redactEvent({ type: 'item.completed', item: { id: 'item_4', type: 'file_change', status: 'completed', changes } }, 6);
    expect(Buffer.byteLength(JSON.stringify(row))).toBeLessThanOrEqual(LIMITS.maxPayloadBytes);
  });

  it('maps unknown event, item, status and kind values to the literal "unknown"', () => {
    expect(redactEvent({ type: 'turn.paused', reason: SECRET }, 3)).toEqual({ line: 3, eventType: 'unknown', textLengths: {} });
    const row = redactEvent({ type: 'item.completed', item: { id: 'item_5', type: 'image_view', status: SECRET, path: 'x.png' } }, 4);
    expect(row).toEqual({ line: 4, eventType: 'item.completed', itemType: 'unknown', itemId: 'item_5', status: 'unknown', textLengths: {} });
  });

  it('drops an item id that does not match item_N', () => {
    const row = redactEvent({ type: 'item.completed', item: { id: SECRET, type: 'agent_message', text: 'hi' } }, 2);
    expect(row.itemId).toBe('unknown');
  });

  it('keeps usage only as non-negative integers and marks all-zero usage unknown', () => {
    const zero = { input_tokens: 0, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0 };
    expect(redactEvent({ type: 'turn.completed', usage: zero }, 9)).toEqual({ line: 9, eventType: 'turn.completed', usageState: 'unknown', textLengths: {} });
    const some = { ...zero, input_tokens: 12, output_tokens: 3 };
    expect(redactEvent({ type: 'turn.completed', usage: some }, 9)).toEqual({ line: 9, eventType: 'turn.completed', usageState: 'reported', usage: some, textLengths: {} });
  });

  it('keeps a valid thread id and drops anything else', () => {
    expect(redactEvent({ type: 'thread.started', thread_id: '0199a000-0000-7000-8000-00000000c0de' }, 1).threadId).toBe('0199a000-0000-7000-8000-00000000c0de');
    expect(redactEvent({ type: 'thread.started', thread_id: SECRET }, 1).threadId).toBe('unknown');
  });
});

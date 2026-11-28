// BACK-167 P1a: the eight synthetic P0 fixtures must reproduce expected.json exactly (P0 contract §3 is the oracle).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { scanCapture } from '../../../src/connectors/codex-capture/scan';
import { checkManifest, deriveCapture } from '../../../src/connectors/codex-capture/derive';

const FIXTURES = resolve(process.cwd(), '../docs/planning/BACK-167/p0-codex-exec-mapping/fixtures');
const expected = JSON.parse(readFileSync(resolve(FIXTURES, 'expected.json'), 'utf8')) as {
  cases: Record<string, Record<string, unknown>>;
  manifestCases: Record<string, { manifest: Record<string, Record<string, unknown>>; capture: string; expect: Record<string, unknown> }>;
};

const COMPARED = ['threadId', 'runState', 'summaryEvidenceState', 'outcome', 'usage', 'expectedExitCode', 'lines', 'anomalies', 'flags'] as const;

function deriveFixture(name: string) {
  const scanned = scanCapture(readFileSync(resolve(FIXTURES, name)));
  if (!scanned.ok) throw new Error(`fixture ${name} refused: ${scanned.refused}`);
  return deriveCapture(scanned.lines);
}

describe('P0 fixtures reproduce expected.json', () => {
  it('covers all eight cases', () => {
    expect(Object.keys(expected.cases)).toHaveLength(8);
  });

  it.each(Object.keys(expected.cases))('%s', (name) => {
    const got = deriveFixture(name) as unknown as Record<string, unknown>;
    const want = expected.cases[name]!;
    for (const key of COMPARED) expect({ [key]: got[key] }).toEqual({ [key]: want[key] });
  });
});

describe('contract rule 3 in isolation', () => {
  it('an exact duplicate alone is recorded once and does not degrade the summary', () => {
    const lines = readFileSync(resolve(FIXTURES, '01-completed.jsonl'), 'utf8').split('\n');
    const withDuplicate = [...lines.slice(0, 6), lines[5], ...lines.slice(6)].join('\n'); // line 6 (agent_message) repeated byte for byte
    const scanned = scanCapture(Buffer.from(withDuplicate, 'utf8'));
    if (!scanned.ok) throw new Error('refused');
    const d = deriveCapture(scanned.lines);
    expect(d.lines['7']).toBe('duplicate');
    expect(d.anomalies).toEqual([{ kind: 'exact_duplicate_line', itemId: 'item_2', line: 7, duplicateOf: 6 }]);
    expect(d.summaryEvidenceState).toBe('ok');
    expect(d.runState).toBe('completed_self_reported');
  });
});

describe('manifest-level cases', () => {
  it('version gate: a CLI outside 0.170.x is not parsed and is unknown', () => {
    const c = expected.manifestCases['version-gate']!;
    const result = checkManifest(deriveFixture(c.capture), { cliVersion: String(c.manifest.runtime!.cliVersion), exitCode: 0 });
    expect(result).toEqual(expect.objectContaining(c.expect));
  });

  it('exit-code mismatch is a flag, not an anomaly', () => {
    const c = expected.manifestCases['exit-code-mismatch']!;
    const result = checkManifest(deriveFixture(c.capture), { cliVersion: 'codex-cli 0.170.0', exitCode: Number(c.manifest.process!.exitCode) });
    expect(result).toEqual(expect.objectContaining(c.expect));
  });

  it('a matching CLI and exit code parses with no flags', () => {
    expect(checkManifest(deriveFixture('01-completed.jsonl'), { cliVersion: 'codex-cli 0.170.3', exitCode: 0 })).toEqual({
      parsed: true,
      runState: 'completed_self_reported',
      summaryEvidenceState: 'ok',
      anomalies: [],
      flags: [],
    });
  });

  it('an unpredictable exit code (null expectation) raises no mismatch flag', () => {
    expect(checkManifest(deriveFixture('02-interrupted.jsonl'), { cliVersion: 'codex-cli 0.170.0', exitCode: 1 })).toEqual(expect.objectContaining({ parsed: true, flags: [] }));
  });
});

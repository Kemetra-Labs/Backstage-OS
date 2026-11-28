// BACK-155 AC1 (COG-10): one reader holds grants in project A and project B of the same workspace. Project A
// stays fixed while B's records and grants change; everything the reader gets for A (the memory projection,
// the live-search projection, search hits, ranking and counts, relationships, reasoning reasons, the
// fingerprint and the validator's verdict) must not move. B's data is built to be leak-sensitive: the same
// Jira refs as A, a title that matches A's search queries, the only copy of a key A's PR mentions, and an
// item A's reasoning spec names by identity. Each phase also reads B, to show the change really landed.
// The #179 case in memory-db.spec.ts adds rows to B only; this one also revokes, re-grants and adds grants.
// Real repository and SQL path on disposable Docker PostgreSQL; synthetic data only.
import { canonicalJson } from '../../src/memory/memory.canonical';
import { MemoryRepository, type MemoryReadInput } from '../../src/memory/memory.repository';
import type { MemoryProjection, MemoryRow } from '../../src/memory/memory.types';
import { evaluate } from '../../src/reasoning/reasoning.evaluator';
import type { ReasoningInput } from '../../src/reasoning/reasoning.types';
import { validateResult } from '../../src/reasoning/reasoning.validator';
import { relationships } from '../../src/retrieval/retrieval.relations';
import { search } from '../../src/retrieval/retrieval.search';
import { freshIds, reconnect, startStore, stopStore, type StoreHarness } from '../db/store-harness';
import { at, jiraIssue, pr, REPO } from '../memory/memory.fixture';

let h: StoreHarness;
let memory: MemoryRepository;
const ids = freshIds();
let jiraA = '';
let projectB = '';
let ghB = '';
let jiraB = '';
let jiraB2 = '';
let baseline = '';
const REPO_B = 'github:kemetra-labs/second-repo';
const KNOWN_AT = new Date(Date.now() + 86_400_000);
const o = (id: string, observedAt = at('11:55')) => ({ id, observedAt });
/** Queries that hit A's items and, if the scope leaked, B's too: a title word, a shared key, a B-only key. */
const QUERIES = ['rollout', 'synthetic', 'BACK-1', 'BACK-9'];

async function ingest(sourceId: string, rows: readonly MemoryRow[], sourceRef?: (r: MemoryRow) => string): Promise<void> {
  await h.repo.ingest(
    ids.ws,
    rows.map((r) => ({ sourceId, type: 'Observation' as const, state: r.state, sourceRef: sourceRef ? sourceRef(r) : r.sourceRef, observedAt: new Date(r.observedAt), payload: { ...r.payload } })),
  );
}
const inRepoB = (r: MemoryRow) => r.sourceRef.replace(REPO, REPO_B);

const query = (projectId: string): MemoryReadInput => ({
  workspaceId: ids.ws,
  userId: ids.owner,
  projectId,
  effectiveAt: new Date(at('12:00')),
  knownAt: KNOWN_AT,
  evaluationAt: new Date(at('12:00')),
});

/** A's spec names A's items and B's items by identity; B's must read exactly as nonexistent ones. */
const spec = (bSource: () => string): ReasoningInput => ({
  specVersion: 'cog-10-ac1',
  tasks: [
    {
      id: 'T1',
      task: { sourceId: jiraA, sourceRef: 'jira:BACK#issue/BACK-1', kind: 'jira_issue' },
      requirements: [
        { id: 'a-dep', kind: 'dependency', target: { sourceId: jiraA, sourceRef: 'jira:BACK#issue/BACK-2', kind: 'jira_issue' }, expected: 'complete' },
        { id: 'b-dep', kind: 'dependency', target: { sourceId: bSource(), sourceRef: 'jira:BACK#issue/BACK-9', kind: 'jira_issue' }, expected: 'complete' },
        { id: 'pr', kind: 'check', target: { sourceId: h.sourceId, sourceRef: `${REPO}#pull/1`, kind: 'pull_request' }, expected: 'closed' },
      ],
    },
    { id: 'T2', task: { sourceId: bSource(), sourceRef: 'jira:BACK#issue/BACK-1', kind: 'jira_issue' }, requirements: [] },
  ],
});
const SPEC = () => spec(() => jiraB);
const NONEXISTENT = () => spec(() => '00000000-0000-4000-8000-00000000dead');

/** Everything the reader gets for project A, as one canonical string. */
async function viewOfA(): Promise<{ text: string; projection: MemoryProjection }> {
  const projection = await memory.read(query(h.projectId));
  const visible = await memory.readVisible(query(h.projectId));
  const reasoning = evaluate(projection, SPEC());
  expect(validateResult(projection, SPEC(), reasoning)).toBe(true);
  const text = canonicalJson({
    projection,
    visible,
    searches: QUERIES.map((q) => search(projection, q)),
    relationships: relationships(projection),
    reasoning,
  });
  return { text, projection };
}

beforeAll(async () => {
  h = await startStore(ids, { provider: 'github', externalRef: 'kemetra-labs/backstage-os' });
  memory = new MemoryRepository(h.db.app);
  jiraA = await h.repo.connectSource(ids.ws, ids.owner, { projectId: h.projectId, provider: 'jira', externalRef: 'a-synthetic.atlassian.net' });
  await ingest(jiraA, [
    jiraIssue('BACK-1', { updatedAt: at('11:00'), statusCategory: 'indeterminate' }, o('a1')),
    jiraIssue('BACK-2', { updatedAt: at('11:00'), statusCategory: 'done' }, o('a2')),
  ]);
  await ingest(h.sourceId, [pr(1, { title: 'Rollout for BACK-1 after BACK-9', state: 'closed', updatedAt: at('11:00') }, o('a3'))]);

  // Project B: same workspace, same reader, granted. Same refs as A, plus the only BACK-9.
  projectB = await h.repo.createProject(ids.ws, ids.owner, { key: 'second', name: 'Second' });
  jiraB = await h.repo.connectSource(ids.ws, ids.owner, { projectId: projectB, provider: 'jira', externalRef: 'b-synthetic.atlassian.net' });
  ghB = await h.repo.connectSource(ids.ws, ids.owner, { projectId: projectB, provider: 'github', externalRef: 'kemetra-labs/second-repo' });
  await ingest(jiraB, [
    jiraIssue('BACK-1', { updatedAt: at('11:00'), statusCategory: 'done' }, o('b1')),
    jiraIssue('BACK-9', { updatedAt: at('11:00'), statusCategory: 'done' }, o('b2')),
  ]);
  await ingest(ghB, [pr(1, { title: 'Rollout for BACK-1', state: 'open', draft: false, updatedAt: at('11:00') }, o('b3'))], inRepoB);
  baseline = (await viewOfA()).text; // here, so any phase can also run alone (-t)
}, 240_000);

afterAll(async () => {
  await stopStore(h);
}, 60_000);

describe('a second project the reader also holds grants in (BACK-155 AC1)', () => {
  it('baseline: A sees only its own items, and B, read by the same reader, holds the leak-sensitive data', async () => {
    const { text, projection } = await viewOfA();
    expect(text).toBe(baseline);
    expect(projection.items.map((i) => i.sourceId).every((s) => s === h.sourceId || s === jiraA)).toBe(true);
    expect(search(projection, 'rollout')).toMatchObject({ outcome: 'match', totalMatches: 1 });
    expect(relationships(projection).unresolved.map((u) => u.text)).toContain('BACK-9');
    const reasoning = evaluate(projection, SPEC());
    expect(reasoning.tasks.find((t) => t.id === 'T2')).toMatchObject({ task: null, state: 'unknown' });
    expect(reasoning.tasks.find((t) => t.id === 'T1')!.reasons.find((r) => r.requirement === 'b-dep')).toEqual({ code: 'dependency-missing', requirement: 'b-dep', evidence: [] });
    // B's item named by identity reads exactly like an item that does not exist.
    expect(canonicalJson(reasoning.tasks)).toBe(canonicalJson(evaluate(projection, NONEXISTENT()).tasks));

    const b = await memory.read(query(projectB));
    expect(search(b, 'rollout').totalMatches).toBe(1);
    expect(b.items.some((i) => i.sourceId === jiraB && i.sourceRef === 'jira:BACK#issue/BACK-9')).toBe(true);
  });

  it('new records in B change B and nothing in A', async () => {
    const before = await memory.read(query(projectB));
    await ingest(jiraB, [
      jiraIssue('BACK-1', { updatedAt: at('11:30'), statusCategory: 'new' }, o('b4', at('11:56'))),
      jiraIssue('BACK-10', { updatedAt: at('11:30'), statusCategory: 'done' }, o('b5', at('11:56'))),
    ]);
    await ingest(ghB, [pr(2, { title: 'Rollout two for BACK-2', state: 'open', draft: false, updatedAt: at('11:30') }, o('b6', at('11:56')))], inRepoB);
    const after = await memory.read(query(projectB));
    expect(after.fingerprint).not.toBe(before.fingerprint);
    expect(search(after, 'rollout').totalMatches).toBe(2);
    expect((await viewOfA()).text).toBe(baseline);
  });

  it('revoking the reader\'s grant on a B source changes B and nothing in A', async () => {
    await h.repo.disconnectSource(ids.ws, ids.owner, jiraB);
    const b = await memory.read(query(projectB));
    expect(b.items.some((i) => i.sourceId === jiraB)).toBe(false);
    expect((await viewOfA()).text).toBe(baseline);
  });

  it('re-granting it changes B and nothing in A', async () => {
    await reconnect(h, ids.owner, jiraB);
    const b = await memory.read(query(projectB));
    expect(b.items.some((i) => i.sourceId === jiraB)).toBe(true);
    expect((await viewOfA()).text).toBe(baseline);
  });

  it('a new source and grant in B changes B and nothing in A', async () => {
    jiraB2 = await h.repo.connectSource(ids.ws, ids.owner, { projectId: projectB, provider: 'jira', externalRef: 'b2-synthetic.atlassian.net' });
    await ingest(jiraB2, [jiraIssue('BACK-2', { updatedAt: at('11:00'), statusCategory: 'new' }, o('b7'))]);
    const b = await memory.read(query(projectB));
    expect(b.items.some((i) => i.sourceId === jiraB2)).toBe(true);
    expect((await viewOfA()).text).toBe(baseline);
  });

  it('revoking every grant in B hides B and changes nothing in A', async () => {
    for (const s of [jiraB, ghB, jiraB2]) await h.repo.disconnectSource(ids.ws, ids.owner, s);
    expect(await memory.readVisible(query(projectB))).toBeNull();
    expect((await viewOfA()).text).toBe(baseline);
  });
});

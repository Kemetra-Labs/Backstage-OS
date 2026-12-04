import { describe, expect, it } from 'vitest';
import { WORLD } from '../fixture/world';
import { missionFacts, missionViewFor } from './missionView';
import { SOURCE_TRUST_STATES, productSources } from './sourceView';

const v = missionViewFor(WORLD);

describe('missionViewFor', () => {
  it('holds exactly the cases, decisions and agents of the world, in code-unit order of the ids', () => {
    expect(v.cases.map((c) => c.id)).toEqual(WORLD.investigations.map((i) => i.id).sort());
    expect(v.decisions.map((d) => d.id)).toEqual(WORLD.decisions.map((d) => d.id).sort());
    expect(v.agents.total).toBe(WORLD.agents.length);
  });

  it('counts decisions by classification and agents by state, and the counts add up', () => {
    expect(v.governance.proposed + v.governance.approved).toBe(v.decisions.length);
    const s = v.agents.byState;
    expect(s.watching + s.idle + s.paused + s.not_enabled).toBe(v.agents.total);
  });

  it('is deterministic and does not depend on input order', () => {
    const reversed = { ...WORLD, investigations: [...WORLD.investigations].reverse(), decisions: [...WORLD.decisions].reverse() };
    expect(missionViewFor(reversed)).toEqual(v);
    expect(missionViewFor(WORLD)).toEqual(v);
  });

  it('has no health, score or activity field: its keys are pinned', () => {
    expect(Object.keys(v).sort()).toEqual(['agents', 'cases', 'decisions', 'governance', 'sources']);
    expect(Object.keys(v.cases[0]!).sort()).toEqual(['evidenceCount', 'id', 'projectId', 'projectName', 'status', 'title']);
    expect(Object.keys(v.decisions[0]!).sort()).toEqual(['classification', 'id', 'priority', 'projectId', 'projectName', 'title']);
  });

  it('says one fact per item plus governance, sources and agents, nothing more', () => {
    const facts = missionFacts(v);
    expect(facts).toHaveLength(v.cases.length + v.decisions.length + 3);
    expect(new Set(facts).size).toBe(facts.length);
  });

  it('carries every displayed value in the fact, so a wrong priority, project or count cannot pass', () => {
    const d = v.decisions[0]!;
    const c = v.cases[0]!;
    expect(missionFacts(v)).toContain(`decision:${d.id}:${d.classification}:${d.priority}:${d.projectId}`);
    expect(missionFacts(v)).toContain(`case:${c.id}:${c.status}:${c.projectId}:${c.evidenceCount}`);
    const other = d.priority === 'high' ? 'low' : 'high';
    const changed = missionViewFor({ ...WORLD, decisions: WORLD.decisions.map((x) => (x.id === d.id ? { ...x, priority: other } : x)) });
    expect(missionFacts(changed)).not.toEqual(missionFacts(v));
  });

  it('counts every product and source reading in exactly one of the eight trust words, and the words add up', () => {
    const rows = productSources(WORLD).flatMap((p) => p.rows);
    expect(v.sources.total).toBe(rows.length);
    expect(SOURCE_TRUST_STATES.reduce((n, t) => n + v.sources.byTrust[t], 0)).toBe(rows.length);
    expect(Object.keys(v.sources.byTrust).sort()).toEqual([...SOURCE_TRUST_STATES].sort());
    for (const t of SOURCE_TRUST_STATES) expect(v.sources.byTrust[t]).toBe(rows.filter((r) => r.trust === t).length);
  });

  it('never counts a synthetic reading as verified, and keeps unknown and unavailable apart from verified', () => {
    const live = { ...WORLD, projects: WORLD.projects.map((p) => ({ ...p, sources: p.sources.map((s) => ({ ...s, synthetic: false })) })) };
    const synthetic = { ...WORLD, projects: WORLD.projects.map((p) => ({ ...p, sources: p.sources.map((s) => ({ ...s, synthetic: true })) })) };
    expect(missionViewFor(synthetic).sources.byTrust.verified).toBe(0);
    expect(missionViewFor(synthetic).sources.byTrust.syntheticDemo).toBe(missionViewFor(synthetic).sources.total);
    expect(missionViewFor(live).sources.byTrust.syntheticDemo).toBe(0);
    // Changing one reading changes the fact, so a wrong count on the page cannot pass.
    const first = WORLD.projects[0]!;
    const flipped = { ...live, projects: live.projects.map((p) => (p.id === first.id ? { ...p, sources: p.sources.map((s, i) => (i === 0 ? { ...s, connectivity: 'unavailable' as const } : s)) } : p)) };
    expect(missionFacts(missionViewFor(flipped))).not.toEqual(missionFacts(missionViewFor(live)));
  });

  it('says nothing for a world with no cases, decisions, agents or sources', () => {
    const empty = missionViewFor({ ...WORLD, investigations: [], decisions: [], agents: [], projects: [] });
    expect(empty.cases).toEqual([]);
    expect(empty.decisions).toEqual([]);
    expect(empty.sources.total).toBe(0);
    expect(missionFacts(empty)).toEqual(['governance:0:0', 'sources:0:0:0:0:0:0:0:0:0', 'agents:0:0:0:0:0']);
  });
});

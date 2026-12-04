import { describe, expect, it } from 'vitest';
import { WORLD } from '../fixture/world';
import { missionFacts, missionViewFor } from './missionView';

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
    expect(Object.keys(v).sort()).toEqual(['agents', 'cases', 'decisions', 'governance']);
    expect(Object.keys(v.cases[0]!).sort()).toEqual(['evidenceCount', 'id', 'projectId', 'projectName', 'status', 'title']);
    expect(Object.keys(v.decisions[0]!).sort()).toEqual(['classification', 'id', 'priority', 'projectId', 'projectName', 'title']);
  });

  it('says one fact per item plus governance and agents, nothing more', () => {
    const facts = missionFacts(v);
    expect(facts).toHaveLength(v.cases.length + v.decisions.length + 2);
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

  it('says nothing for a world with no cases, decisions or agents', () => {
    const empty = missionViewFor({ ...WORLD, investigations: [], decisions: [], agents: [] });
    expect(empty.cases).toEqual([]);
    expect(empty.decisions).toEqual([]);
    expect(missionFacts(empty)).toEqual(['governance:0:0', 'agents:0:0:0:0:0']);
  });
});

// BACK-156 C1 (memory-v7): declared Jira Blocks links are part of a jira_issue's content. A new or removed
// blocker, or a change in whether the list was clipped, is a new revision, never a silent update of the
// current one. Fails on memory-v6, where blockedBy and linksClipped were outside the content key.
import { contentKeyOf } from '../../src/memory/memory.collapse';
import { CONTENT_FIELDS, MEMORY_POLICY_VERSION } from '../../src/memory/memory.policy';
import { project } from '../../src/memory/memory.projector';
import { at, jiraIssue, request } from './memory.fixture';

describe('Jira blockers are content (memory-v7)', () => {
  const payload = (blockedBy: readonly string[], linksClipped = false) => ({
    kind: 'jira_issue',
    key: 'BACK-2',
    summary: 'Synthetic BACK-2',
    statusCategory: 'new',
    updatedAt: at('11:00'),
    blockedBy,
    linksClipped,
  });

  it('blockedBy and linksClipped are content fields of jira_issue', () => {
    expect(CONTENT_FIELDS.jira_issue).toEqual(expect.arrayContaining(['blockedBy', 'linksClipped']));
  });

  it('a new blocker, a removed blocker or a clip change gives a new content key', () => {
    const base = contentKeyOf('jira_issue', payload(['BACK-1']));
    expect(contentKeyOf('jira_issue', payload(['BACK-1', 'BACK-3']))).not.toBe(base);
    expect(contentKeyOf('jira_issue', payload([]))).not.toBe(base);
    expect(contentKeyOf('jira_issue', payload(['BACK-1'], true))).not.toBe(base);
    expect(contentKeyOf('jira_issue', payload(['BACK-1']))).toBe(base);
  });

  it('a blocker added under the same Jira update time is a conflict, not a silent overwrite', () => {
    // Jira bumps `updated` when a link changes; if it did not, two contents share one order key.
    const req = request({ effectiveAt: at('12:00'), knownAt: at('12:00'), evaluationAt: at('12:00') });
    const row = (id: string, observedAt: string, blockers: readonly string[]) => {
      const r = jiraIssue('BACK-2', { updatedAt: at('11:00'), statusCategory: 'new' }, { id, observedAt, receivedAt: observedAt });
      return { ...r, payload: { ...r.payload, blockedBy: blockers, linksClipped: false } };
    };
    const p = project([row('j1', at('11:40'), []), row('j2', at('11:50'), ['BACK-1'])], req);
    expect(p.items[0]).toMatchObject({ status: 'conflict', current: null });
  });

  it('the policy version records the change', () => {
    expect(['memory-v1', 'memory-v2', 'memory-v3', 'memory-v4', 'memory-v5', 'memory-v6']).not.toContain(MEMORY_POLICY_VERSION);
  });
});

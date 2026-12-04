// BACK-230 item 2a: what the city route answers, per reader view. Pure, no database (the route itself is portfolio-city-db.spec.ts).
import { randomUUID } from 'node:crypto';
import { cityRead } from '../../src/portfolio/city-read';
import { identityView, loadCuratedProductMap, NO_CURATED_MAP, type PortfolioSourceRow } from '../../src/portfolio/product-map-file';

const WS = randomUUID();
const PRODUCT = randomUUID();
const PROJECT = randomUUID();
const SOURCE = randomUUID();
const LIMIT = 100;

const row = (projectId = PROJECT, sourceId = SOURCE, key = 'alpha'): PortfolioSourceRow => ({
  project_id: projectId,
  project_key: key,
  project_name: 'Alpha',
  source_id: sourceId,
  provider: 'github',
  external_ref: `kemetra-labs/${key}`,
});
const provenance = { by: 'owner', at: '2026-12-04', basis: 'test' };
const curated = (over: Record<string, unknown> = {}) =>
  loadCuratedProductMap({
    version: 1,
    workspaces: [
      {
        id: WS,
        company: null,
        products: [{ id: PRODUCT, key: 'alpha', name: 'Alpha' }],
        memberships: [{ id: randomUUID(), productId: PRODUCT, projectId: PROJECT, status: 'verified', provenance, supersedes: null, retract: false }],
        mappings: [],
        ...over,
      },
    ],
  });

describe('cityRead', () => {
  it('a whole city carries the limit and the profile: buildings, bridges, Unknown', () => {
    const read = cityRead(identityView(WS, [row()], curated()), false, LIMIT);
    expect(read.state).toBe('ok');
    if (read.state !== 'ok') return;
    expect(read.limit).toBe(LIMIT);
    expect(read.buildings.map((b) => [b.key, b.district, b.floors.map((f) => f.key)])).toEqual([['alpha', 'unknown', ['alpha']]]);
    expect(read.bridges).toEqual([]);
    expect(read.unknown).toEqual({ projects: [], sources: [], locations: [] });
  });

  it('a project with no verified product is Unknown, never placed', () => {
    const read = cityRead(identityView(WS, [row()], NO_CURATED_MAP), false, LIMIT);
    expect(read.state === 'ok' && read.buildings).toEqual([]);
    expect(read.state === 'ok' && read.unknown.projects.map((p) => p.key)).toEqual(['alpha']);
  });

  it('an empty reader gets an empty, honest city, not an error', () => {
    expect(cityRead(identityView(WS, [], curated()), false, LIMIT)).toEqual({ state: 'ok', limit: LIMIT, company: null, buildings: [], bridges: [], unknown: { projects: [], sources: [], locations: [] } });
  });

  it('a capped read sends no city at all, only the limit: never a partial city', () => {
    const read = cityRead(identityView(WS, [row()], curated()), true, LIMIT);
    expect(read).toEqual({ state: 'capped', limit: LIMIT });
  });

  it('records that clash with the live rows are unavailable, with no reason and no content', () => {
    const clash = curated({ mappings: [{ id: randomUUID(), projectId: PROJECT, sourceId: SOURCE, path: '', status: 'verified', provenance, supersedes: null, retract: false }] });
    expect(cityRead(identityView(WS, [row()], clash), false, LIMIT)).toEqual({ state: 'unavailable' });
    expect(cityRead(identityView(WS, [row()], clash), true, LIMIT)).toEqual({ state: 'unavailable' });
  });

  it('an unavailable view is unavailable', () => {
    expect(cityRead({ state: 'error', reason: 'unavailable' }, false, LIMIT)).toEqual({ state: 'unavailable' });
  });

  it('carries no health, score or activity: structure and identity only', () => {
    const read = cityRead(identityView(WS, [row()], curated()), false, LIMIT);
    expect(JSON.stringify(read)).not.toMatch(/health|score|status|activity|severity|risk/i);
  });
});

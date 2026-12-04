// BACK-230 item 2a: the list draws exactly the facts the data holds (AJ-02), for a server-shaped answer with every kind of item, in
// both languages, and says nothing a reader was not sent. The 2b scene reuses cityFacts for the same comparison.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CITY_COPY } from '../../i18n/screens/city';
import { cityFacts, cityViewFor, type CityView } from '../../view/cityView';
import { CityList, type CityLinks } from './CityList';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const loc = (sourceId: string, externalRef: string, paths: string[], provider = 'github') => ({ sourceId, provider, externalRef, paths });
const answer = {
  state: 'ok', limit: 100, company: { id: 'c', name: 'Kemetra' },
  buildings: [
    { productId: A, key: 'a', name: 'Alpha', district: 'unknown', floors: [
      { projectId: 'p1', key: 'one', name: 'One', topology: 'multi-repo', repositories: [loc('s1', 'kemetra-labs/mono', ['', 'apps/web']), loc('s2', 'kemetra-labs/two', [''])], linkedSources: [loc('s3', 'kemetra.atlassian.net', [''], 'jira')] },
    ] },
    { productId: B, key: 'b', name: 'Beta', district: 'unknown', floors: [{ projectId: 'p2', key: 'two', name: 'Two', topology: 'single-repo', repositories: [loc('s1', 'kemetra-labs/mono', ['apps/web'])], linkedSources: [] }] },
  ],
  bridges: [{ productIds: [A, B], sourceIds: ['s1'] }],
  unknown: { projects: [{ projectId: 'p9', key: 'z', name: 'Zed' }], sources: [{ sourceId: 's9', provider: 'github', externalRef: 'kemetra-labs/orphan' }], locations: [{ projectId: 'p1', sourceId: 's9', path: 'x', status: 'unresolved' }] },
};

const draw = (city: Extract<CityView, { state: 'ok' }>, copy: (typeof CITY_COPY)['en'], links?: CityLinks) =>
  renderToStaticMarkup(createElement(CityList, { city, copy, ...(links ? { links } : {}) }));
const factsOf = (html: string) => [...html.matchAll(/data-fact="([^"]*)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'));
const ok = (b: unknown): Extract<CityView, { state: 'ok' }> => {
  const v = cityViewFor(b);
  if (v.state !== 'ok') throw new Error('not ok');
  return v;
};

describe.each(['en', 'ar'] as const)('CityList %s', (lang) => {
  const copy = CITY_COPY[lang];

  it('draws every fact the data holds, in order, and no other', () => {
    const v = ok(answer);
    expect(factsOf(draw(v, copy))).toEqual(cityFacts(v));
  });

  it('draws a bridge only with its evidence, naming the two buildings and the shared repository', () => {
    const html = draw(ok(answer), copy);
    expect(html).toContain('class="city-bridge"');
    expect(html).toContain('kemetra-labs/mono');
    expect(html).toContain('Alpha');
    expect(html).toContain('Beta');
  });

  it('says no bridge when there is none, instead of drawing one', () => {
    const html = draw(ok({ ...answer, bridges: [] }), copy);
    expect(html).not.toContain('class="city-bridge"');
    expect(html).toContain('city-no-bridges');
  });

  it('every district and every unplaced or unresolved item says Unknown or its status in words', () => {
    const html = draw(ok(answer), copy);
    expect(html.match(/data-unknown/g)?.length).toBe(2 + 1 + 1); // two districts, the Unknown heading, one candidate status
    expect(html).toContain(copy.unknown.status.unresolved);
    expect(html).toContain(copy.district.unknown);
  });

  it('counts are the listed items, nothing else', () => {
    const html = draw(ok(answer), copy);
    const count = (k: string) => html.match(new RegExp(`data-count="${k}"><bdi dir="ltr">(\\d+)<`))?.[1];
    expect([count('buildings'), count('floors'), count('bridges'), count('unknown')]).toEqual(['2', '2', '1', '3']);
  });

  it('a floor is linked only when the caller gives it a page', () => {
    const v = ok(answer);
    expect(draw(v, copy)).not.toContain('<a ');
    expect(draw(v, copy, { floor: (_b, f) => (f.key === 'one' ? '#/x' : null) }).match(/<a /g)).toHaveLength(1);
  });

  it('draws no health, score or status of any kind', () => {
    expect(draw(ok(answer), copy)).not.toMatch(/data-health|data-state|score|severity/i);
  });
});

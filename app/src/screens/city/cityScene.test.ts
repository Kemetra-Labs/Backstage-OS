// BACK-230 item 2b: the scene host's honest fallbacks and the list's shared selection mark (the drawn scene itself is proved in
// e2e/city-scene.spec.ts, where a real browser has WebGL2).
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WORLD } from '../../fixture/world';
import { CITY_COPY } from '../../i18n/screens/city';
import { cityViewFromWorld } from '../../view/cityView';
import { CityList } from './CityList';
import { CityScene } from './CityScene';

const city = cityViewFromWorld(WORLD);

describe.each(['en', 'ar'] as const)('CityScene %s', (lang) => {
  const copy = CITY_COPY[lang];

  it('without a browser (no WebGL2) says so and draws no scene, never a blank', () => {
    const html = renderToStaticMarkup(createElement(CityScene, { city, copy, selectedId: null, onSelect: () => {} }));
    expect(html).toContain('data-testid="city-scene-fallback"');
    expect(html).toContain('data-reason="unsupported"');
    expect(html).toContain(copy.scene.fallback.unsupported);
    expect(html).not.toContain('city-scene-stage');
    expect(html).not.toContain('<canvas');
  });

  it('marks the selected building in the list, and only that one, so list and scene point at the same thing', () => {
    const pick = city.buildings[1]!;
    const html = renderToStaticMarkup(createElement(CityList, { city, copy, selectedId: pick.id }));
    expect([...html.matchAll(/data-testid="city-building-([^"]+)"[^>]*aria-current="true"/g)].map((m) => m[1])).toEqual([pick.id]);
    expect(renderToStaticMarkup(createElement(CityList, { city, copy }))).not.toContain('aria-current');
  });
});

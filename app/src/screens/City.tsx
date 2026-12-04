import { useMemo } from 'react';
import { useApp } from '../app/AppContext';
import { useLiveRead } from '../app/useLiveRead';
import { LiveMark, LiveState } from '../components/LiveState';
import { Panel } from '../components/Panel';
import { ScreenHeader } from '../components/ScreenHeader';
import { StateBlock } from '../components/StateBlock';
import { Text } from '../components/Text';
import { hostCopy } from '../i18n/host';
import { LIVE, readCity, reviewSearchFor } from '../live/reads';
import { cityViewFor, cityViewFromWorld, type CityView } from '../view/cityView';
import { CityList, type CityLinks } from './city/CityList';
import '../styles/screens/city.css';

/**
 * BACK-230 item 2a: the Living City, list first (the complete accessible alternative of the scene that 2b adds on this same route).
 * Live mode reads GET /api/portfolio/city and shows exactly that answer: the city, or, in words, that it is capped, unavailable,
 * unreadable, still loading or failed (never a partial city). The default build derives the same shape from the committed
 * fixture and marks it as demo data. The two are never mixed.
 */
export function City() {
  const { lang, shell, world, carry } = useApp();
  const c = hostCopy('CITY_COPY', lang);
  const live = useLiveRead(LIVE ? readCity : null, 'city');
  const view: CityView | null = useMemo(
    () => (LIVE ? (live?.status === 'ok' ? cityViewFor(live.body) : null) : cityViewFromWorld(world)),
    [live, world],
  );

  // Fixture: a floor is a component of a product page. Live: a floor is a project, whose own page is the Code Review Room.
  const links: CityLinks = {
    floor: (b, f) => {
      if (!LIVE) return carry({ name: 'project', projectId: b.id, componentId: f.key });
      const search = reviewSearchFor(window.location.search, f.id);
      return search === null ? null : `${search}${carry({ name: 'review' })}`;
    },
  };

  return (
    <>
      <ScreenHeader title={shell.nav.city} lede={c.lede} />
      <Panel
        id="city-main"
        title={<Text s={c.title} />}
        tone="raised"
        testId="city"
        live={LIVE}
        aside={LIVE ? <LiveMark testId="city-live" /> : <span className="demo" data-testid="city-demo">{c.demo}</span>}
      >
        {live && live.status !== 'ok' && <LiveState state={live.status === 'loading' ? 'loading' : live.failure} />}
        {view?.state === 'unreadable' && <StateBlock kind="error" title={c.unreadable.title} body={c.unreadable.body} />}
        {view?.state === 'unavailable' && <StateBlock kind="unavailable" title={c.unavailable.title} body={c.unavailable.body} />}
        {view?.state === 'capped' && <StateBlock kind="restricted" title={c.capped.title} body={c.capped.body(view.limit)} />}
        {view?.state === 'ok' && view.buildings.length === 0 && view.unknown.projects.length + view.unknown.sources.length + view.unknown.locations.length === 0 && (
          <StateBlock kind="empty" title={c.empty.title} body={c.empty.body} />
        )}
        {view?.state === 'ok' && (view.buildings.length > 0 || view.unknown.projects.length + view.unknown.sources.length + view.unknown.locations.length > 0) && (
          <CityList city={view} copy={c} links={links} />
        )}
      </Panel>
    </>
  );
}

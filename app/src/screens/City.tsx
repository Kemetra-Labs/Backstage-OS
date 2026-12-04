import { useCallback, useMemo, useState } from 'react';
import { useApp } from '../app/AppContext';
import { useLiveRead } from '../app/useLiveRead';
import { LiveMark, LiveState } from '../components/LiveState';
import { Panel } from '../components/Panel';
import { Segmented } from '../components/Segmented';
import { ScreenHeader } from '../components/ScreenHeader';
import { StateBlock } from '../components/StateBlock';
import { Text } from '../components/Text';
import { hostCopy } from '../i18n/host';
import { LIVE, readCity, reviewSearchFor } from '../live/reads';
import { cityViewFor, cityViewFromWorld, type CityView } from '../view/cityView';
import { sceneModeFrom, withSceneMode, type SceneMode } from '../view/sceneFlag';
import { CityScene } from './city/CityScene';
import { CityList, type CityLinks } from './city/CityList';
import '../styles/screens/city.css';

/**
 * BACK-230 items 2a and 2b: the Living City. The list is the screen and the complete accessible alternative; the immersive scene is an
 * opt-in enhancement (?scene=webgl2 or the view switch, the Review Room's convention) drawn from the same CityView, with the list kept
 * below it. The scene is never the only way to read the city.
 * Live mode reads GET /api/portfolio/city and shows exactly that answer: the city, or, in words, that it is capped, unavailable,
 * unreadable, still loading or failed (never a partial city). The default build derives the same shape from the committed
 * fixture and marks it as demo data. The two are never mixed.
 */
export function City() {
  const { lang, shell, world, carry } = useApp();
  const c = hostCopy('CITY_COPY', lang);
  const live = useLiveRead(LIVE ? readCity : null, 'city');
  const [sceneMode, setSceneMode] = useState<SceneMode>(() => sceneModeFrom(window.location.search));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const onModeChange = useCallback((next: SceneMode) => {
    setSceneMode(next);
    window.history.replaceState(null, '', `${withSceneMode(window.location.search, next)}${window.location.hash}`);
  }, []);
  const view: CityView | null = useMemo(
    () => (LIVE ? (live?.status === 'ok' ? cityViewFor(live.body) : null) : cityViewFromWorld(world)),
    [live, world],
  );

  // Fixture: a floor is a component of a product page. Live: a floor is a project, whose own page is the Code Review Room.
  const open = hostCopy('ANATOMY_COPY', lang).open;
  const links: CityLinks = {
    building: (b) => ({ href: carry({ name: 'anatomy', productId: b.id }), label: open }),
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
        className={sceneMode === 'webgl2' ? 'city-panel' : undefined}
        testId="city"
        live={LIVE}
        aside={LIVE ? <LiveMark testId="city-live" /> : <span className="demo" data-testid="city-demo">{c.demo}</span>}
      >
        {live && live.status !== 'ok' && <LiveState state={live.status === 'loading' ? 'loading' : live.failure} />}
        {view?.state === 'unreadable' && <StateBlock kind="error" title={c.unreadable.title} body={c.unreadable.body} />}
        {view?.state === 'unavailable' && <StateBlock kind="unavailable" title={c.unavailable.title} body={c.unavailable.body} />}
        {view?.state === 'capped' && <StateBlock kind="unknown" title={c.capped.title} body={c.capped.body(view.limit)} />}
        {view?.state === 'ok' && view.buildings.length === 0 && view.unknown.projects.length + view.unknown.sources.length + view.unknown.locations.length === 0 && (
          <StateBlock kind="empty" title={c.empty.title} body={c.empty.body} />
        )}
        {view?.state === 'ok' && (view.buildings.length > 0 || view.unknown.projects.length + view.unknown.sources.length + view.unknown.locations.length > 0) && (
          <>
            {view.buildings.length > 0 && (
              <div className="city-toolbar" data-testid="city-view-switch">
                <Segmented
                  label={c.scene.switchLabel}
                  value={sceneMode}
                  options={[
                    { value: 'dom', label: c.scene.modeList },
                    { value: 'webgl2', label: c.scene.modeScene },
                  ]}
                  onChange={onModeChange}
                />
              </div>
            )}
            {sceneMode === 'webgl2' && view.buildings.length > 0 && <CityScene city={view} copy={c} selectedId={selectedId} onSelect={setSelectedId} links={links} />}
            <CityList city={view} copy={c} links={links} selectedId={sceneMode === 'webgl2' ? selectedId : null} />
          </>
        )}
      </Panel>
    </>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../app/AppContext';
import { useLiveRead } from '../app/useLiveRead';
import { LiveMark, LiveState } from '../components/LiveState';
import { Panel } from '../components/Panel';
import { ScreenHeader } from '../components/ScreenHeader';
import { StateBlock } from '../components/StateBlock';
import { Text } from '../components/Text';
import { hostCopy } from '../i18n/host';
import { LIVE, readCity, reviewSearchFor } from '../live/reads';
import { anatomyFacts, anatomyFor } from '../view/anatomyView';
import { cityViewFor, cityViewFromWorld, type CityView } from '../view/cityView';
import { Location, Ref } from './city/CityList';
import { Elevation } from './city/Elevation';
import '../styles/screens/anatomy.css';
import '../styles/screens/city.css';

/**
 * Workspace Anatomy, first slice: one building of the Living City as a page of its own (`#/city/<productId>`). It reads the same
 * answer the city reads (GET /api/portfolio/city live, the committed fixture otherwise, never mixed) and shows only this product's
 * part of it, as a list: floors with their repositories and linked sources, and the bridges that touch it with their evidence. Every
 * item carries `data-fact`, the string cityFacts() gives for it, so a test proves it says nothing the city does not (AJ-02). A product
 * the reader was not sent is said in words, never an empty building. Nothing here encodes health, activity or value.
 */
export function Anatomy({ productId }: { readonly productId: string }) {
  const { lang, shell, world, carry } = useApp();
  const a = hostCopy('ANATOMY_COPY', lang);
  const c = hostCopy('CITY_COPY', lang);
  const live = useLiveRead(LIVE ? readCity : null, 'city');
  const city: CityView | null = useMemo(
    () => (LIVE ? (live?.status === 'ok' ? cityViewFor(live.body) : null) : cityViewFromWorld(world)),
    [live, world],
  );
  // The floor a reader picked on the drawing (pointer only). It counts only while the building still has that floor.
  const [picked, setPicked] = useState<string | null>(null);
  const view = city?.state === 'ok' ? anatomyFor(city, productId) : null;
  const cityHref = carry({ name: 'city' });
  // The tab names the building the page is about; App leaves the title of this route to the page (it knows the name, App does not).
  const heading = view ? a.title(view.building.name) : c.title;
  useEffect(() => {
    document.title = `Kawalys · ${heading.replace(/[{}]/g, '')}`;
  }, [heading]);
  const crumbs = [
    { label: shell.nav.city, href: cityHref },
    view ? { label: `{${view.building.name}}` } : { label: `{${productId}}` },
  ];

  return (
    <>
      <ScreenHeader title={view ? a.title(view.building.name) : c.title} crumbs={crumbs} lede={a.lede} />
      <Panel
        id="anatomy-main"
        title={<Text s={a.panelTitle} />}
        tone="raised"
        testId="anatomy"
        live={LIVE}
        aside={LIVE ? <LiveMark testId="anatomy-live" /> : <span className="demo" data-testid="anatomy-demo">{c.demo}</span>}
      >
        {live && live.status !== 'ok' && <LiveState state={live.status === 'loading' ? 'loading' : live.failure} />}
        {city?.state === 'unreadable' && <StateBlock kind="error" title={c.unreadable.title} body={c.unreadable.body} />}
        {city?.state === 'unavailable' && <StateBlock kind="unavailable" title={c.unavailable.title} body={c.unavailable.body} />}
        {city?.state === 'capped' && <StateBlock kind="unknown" title={c.capped.title} body={c.capped.body(city.limit)} />}
        {city?.state === 'ok' && view === null && (
          <div data-testid="anatomy-not-found">
            <StateBlock kind="empty" title={a.notFound.title} body={a.notFound.body} />
          </div>
        )}
        {view && (
          <div className="city-list anatomy" data-testid="anatomy-body" data-facts={anatomyFacts(view).length}>
            <dl className="city-counts kv" aria-label={a.counts.label} data-testid="anatomy-counts">
              <dt>{a.counts.floors}</dt><dd data-count="floors"><bdi dir="ltr">{view.counts.floors}</bdi></dd>
              <dt>{a.counts.repositories}</dt><dd data-count="repositories"><bdi dir="ltr">{view.counts.repositories}</bdi></dd>
              <dt>{a.counts.linkedSources}</dt><dd data-count="linked"><bdi dir="ltr">{view.counts.linkedSources}</bdi></dd>
              <dt>{a.counts.bridges}</dt><dd data-count="bridges"><bdi dir="ltr">{view.counts.bridges}</bdi></dd>
            </dl>
            <p className="city-district" data-fact={`building:${view.building.id}`} data-testid="anatomy-building">
              <bdi dir="ltr" className="anatomy-name">{view.building.name}</bdi>
            </p>
            <p className="city-district" data-fact={`district:${view.building.id}:unknown`} data-testid="city-district">
              <span className="city-district-label">{c.district.label}</span>{' '}
              <span className="city-unknown" data-unknown>{c.district.unknown}</span>
              <span className="note"> {c.district.why}</span>
            </p>

            <section aria-labelledby="anatomy-floors-h" className="city-section">
              <h3 id="anatomy-floors-h">{a.floors.title}</h3>
              {view.building.floors.length > 0 && (
                <div className="anatomy-elevation" data-testid="anatomy-elevation">
                  <Elevation floors={view.building.floors.length} label={c.scene.inspector.elevation} floorIds={view.building.floors.map((f) => f.id)} selectedId={picked} onSelect={setPicked} />
                  <p className="note">{a.floors.elevationHint}</p>
                </div>
              )}
              {view.building.floors.length === 0 ? (
                <p className="note">{c.noFloors}</p>
              ) : (
                <ul className="city-floors">
                  {view.building.floors.map((f) => {
                    const href = !LIVE ? carry({ name: 'project', projectId: view.building.id, componentId: f.key }) : floorReview(f.id, carry);
                    return (
                      <li key={f.id} className="city-floor" data-selected={picked === f.id ? 'true' : undefined} aria-current={picked === f.id ? 'true' : undefined} data-testid={`city-floor-${f.id}`} data-fact={`floor:${view.building.id}/${f.id}`}>
                        <span className="city-floor-name">{href ? <a href={href}><bdi dir="ltr">{f.name}</bdi></a> : <bdi dir="ltr">{f.name}</bdi>}</span>
                        <span className="note city-topology">{c.topology[f.topology]}</span>
                        {f.repositories.length > 0 && (
                          <ul className="city-locations">
                            {f.repositories.map((r) => (
                              <li key={r.sourceId} data-fact={`repository:${f.id}:${r.sourceId}:${r.paths.join('|')}`}><span className="city-loc-label">{c.repository.label}</span> <Location l={r} copy={c} /></li>
                            ))}
                          </ul>
                        )}
                        {f.linkedSources.length > 0 && (
                          <ul className="city-locations" aria-label={c.linkedSources}>
                            {f.linkedSources.map((s) => (
                              <li key={s.sourceId} data-fact={`linked:${f.id}:${s.sourceId}`}><span className="city-loc-label">{c.linkedSources}</span> <Location l={s} copy={c} /></li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section aria-labelledby="anatomy-bridges-h" className="city-section">
              <h3 id="anatomy-bridges-h">{a.bridges.title}</h3>
              {view.bridges.length === 0 ? (
                <p className="note" data-testid="anatomy-no-bridges">{a.bridges.none}</p>
              ) : (
                <ul className="city-bridges">
                  {view.bridges.map((x) => (
                    <li key={x.other.id} className="city-bridge" data-fact={`bridge:${x.bridge.productIds[0]}|${x.bridge.productIds[1]}:${x.sourceIds.join(',')}`}>
                      <a href={carry({ name: 'anatomy', productId: x.other.id })}><Text s={a.bridges.to(x.other.name)} /></a>
                      <span className="note"> {c.bridges.evidence}: {x.sourceIds.map((s, i) => <span key={s}>{i > 0 ? ', ' : ''}<Ref v={view.refOf.get(s) ?? ''} /></span>)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
        <p className="anatomy-back"><a href={cityHref} data-testid="anatomy-back">{a.back}</a></p>
      </Panel>
    </>
  );
}

/** Live: a floor is a project, whose own page is the Code Review Room (the same link the city gives it). */
function floorReview(projectId: string, carry: (r: { readonly name: 'review' }) => string): string | null {
  const search = reviewSearchFor(window.location.search, projectId);
  return search === null ? null : `${search}${carry({ name: 'review' })}`;
}

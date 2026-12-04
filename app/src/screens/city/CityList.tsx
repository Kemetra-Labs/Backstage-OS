import type { CityCopy } from '../../i18n/screens/city';
import { Text } from '../../components/Text';
import type { CityBuilding, CityFloor, CityLocation, CityView } from '../../view/cityView';

type Ok = Extract<CityView, { state: 'ok' }>;

export interface CityLinks {
  /** Where a floor's own page is, or null when it has none (a floor is then shown, never linked to nothing). */
  readonly floor?: (building: CityBuilding, floor: CityFloor) => string | null;
  /** The building's own page (its anatomy) with the words of the link, or null when it has none. */
  readonly building?: (building: CityBuilding) => { readonly href: string; readonly label: string } | null;
}

interface Props {
  readonly city: Ok;
  readonly copy: CityCopy;
  readonly links?: CityLinks;
  /** The building the scene has selected, marked here too so the list and the scene point at the same thing. */
  readonly selectedId?: string | null;
}

export const Ref = ({ v }: { readonly v: string }) => <bdi dir="ltr" className="city-ref">{v}</bdi>;

export function Location({ l, copy }: { readonly l: CityLocation; readonly copy: CityCopy }) {
  return (
    <>
      <Ref v={l.externalRef} />
      {l.paths.map((p) => (p === '' ? <span key="whole" className="city-path">{copy.repository.whole}</span> : <span key={p} className="city-path">{copy.repository.path}: <Ref v={p} /></span>))}
    </>
  );
}

/**
 * The whole city as a list (BACK-230 item 2a): the complete accessible alternative to the scene, drawn from the same CityView. Every
 * item carries `data-fact`, the string cityFacts() gives for it, so a test can prove the list says exactly what the data holds and
 * nothing else (AJ-02). Unknown is said as a word with a dashed outline, never as a colour alone, and nothing here encodes health.
 */
export function CityList({ city, copy, links, selectedId = null }: Props) {
  const nameOf = new Map(city.buildings.map((b) => [b.id, b.name]));
  const refOf = new Map(city.buildings.flatMap((b) => b.floors.flatMap((f) => f.repositories.map((r) => [r.sourceId, r.externalRef] as const))));
  const floors = city.buildings.reduce((n, b) => n + b.floors.length, 0);
  const unknown = city.unknown.projects.length + city.unknown.sources.length + city.unknown.locations.length;
  return (
    <div className="city-list" data-testid="city-list">
      <dl className="city-counts kv" aria-label={copy.counts.label} data-testid="city-counts">
        <dt>{copy.counts.buildings}</dt><dd data-count="buildings"><bdi dir="ltr">{city.buildings.length}</bdi></dd>
        <dt>{copy.counts.floors}</dt><dd data-count="floors"><bdi dir="ltr">{floors}</bdi></dd>
        <dt>{copy.counts.bridges}</dt><dd data-count="bridges"><bdi dir="ltr">{city.bridges.length}</bdi></dd>
        <dt>{copy.counts.unknown}</dt><dd data-count="unknown"><bdi dir="ltr">{unknown}</bdi></dd>
      </dl>
      {city.company && <p className="city-company" data-fact={`company:${city.company}`}>{copy.company}: <bdi dir="ltr">{city.company}</bdi></p>}

      <section aria-labelledby="city-buildings-h" className="city-section">
        <h2 id="city-buildings-h">{copy.buildings.title}</h2>
        {city.buildings.length === 0 ? null : (
          <ul className="city-buildings">
            {city.buildings.map((b) => (
              <li key={b.id} className="city-building" data-testid={`city-building-${b.id}`} data-fact={`building:${b.id}`} aria-current={b.id === selectedId ? 'true' : undefined}>
                <h3><bdi dir="ltr">{b.name}</bdi></h3>
                {(() => {
                  const own = links?.building?.(b) ?? null;
                  return own ? <p className="city-open"><a href={own.href} aria-label={`${own.label}: ${b.name}`} data-testid={`city-open-${b.id}`}>{own.label}</a></p> : null;
                })()}
                <p className="city-district" data-fact={`district:${b.id}:unknown`} data-testid="city-district">
                  <span className="city-district-label">{copy.district.label}</span>{' '}
                  <span className="city-unknown" data-unknown>{copy.district.unknown}</span>
                  <span className="note"> {copy.district.why}</span>
                </p>
                {b.floors.length === 0 ? (
                  <p className="note">{copy.noFloors}</p>
                ) : (
                  <ul className="city-floors" aria-label={copy.buildings.floorsOf(b.name).replace(/[{}]/g, '')}>
                    {b.floors.map((f) => {
                      const href = links?.floor?.(b, f) ?? null;
                      return (
                        <li key={f.id} className="city-floor" data-testid={`city-floor-${f.id}`} data-fact={`floor:${b.id}/${f.id}`}>
                          <span className="city-floor-name">{href ? <a href={href}><bdi dir="ltr">{f.name}</bdi></a> : <bdi dir="ltr">{f.name}</bdi>}</span>
                          <span className="note city-topology">{copy.topology[f.topology]}</span>
                          {f.repositories.length > 0 && (
                            <ul className="city-locations">
                              {f.repositories.map((r) => (
                                <li key={r.sourceId} data-fact={`repository:${f.id}:${r.sourceId}:${r.paths.join('|')}`}><span className="city-loc-label">{copy.repository.label}</span> <Location l={r} copy={copy} /></li>
                              ))}
                            </ul>
                          )}
                          {f.linkedSources.length > 0 && (
                            <ul className="city-locations" aria-label={copy.linkedSources}>
                              {f.linkedSources.map((s) => (
                                <li key={s.sourceId} data-fact={`linked:${f.id}:${s.sourceId}`}><span className="city-loc-label">{copy.linkedSources}</span> <Location l={s} copy={copy} /></li>
                              ))}
                            </ul>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="city-bridges-h" className="city-section">
        <h2 id="city-bridges-h">{copy.bridges.title}</h2>
        {city.bridges.length === 0 ? (
          <p className="note" data-testid="city-no-bridges">{copy.bridges.none}</p>
        ) : (
          <ul className="city-bridges">
            {city.bridges.map((b) => (
              <li key={b.productIds.join('|')} className="city-bridge" data-fact={`bridge:${b.productIds[0]}|${b.productIds[1]}:${b.sourceIds.join(',')}`}>
                <Text s={copy.bridges.between(nameOf.get(b.productIds[0]) ?? '', nameOf.get(b.productIds[1]) ?? '')} />
                <span className="note"> {copy.bridges.evidence}: {b.sourceIds.map((s, i) => <span key={s}>{i > 0 ? ', ' : ''}<Ref v={refOf.get(s) ?? ''} /></span>)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="city-unknown-h" className="city-section" data-testid="city-unknown">
        <h2 id="city-unknown-h"><span className="city-unknown" data-unknown>{copy.unknown.title}</span></h2>
        <p className="note">{copy.unknown.lede}</p>
        {unknown === 0 && <p className="note">{copy.unknown.none}</p>}
        {city.unknown.projects.length > 0 && (
          <>
            <h3>{copy.unknown.projects}</h3>
            <ul className="city-plain">{city.unknown.projects.map((p) => <li key={p.id} data-fact={`unknown-project:${p.id}`}><bdi dir="ltr">{p.name}</bdi></li>)}</ul>
          </>
        )}
        {city.unknown.sources.length > 0 && (
          <>
            <h3>{copy.unknown.sources}</h3>
            <ul className="city-plain">{city.unknown.sources.map((s) => <li key={s.id} data-fact={`unknown-source:${s.id}`}><Ref v={s.externalRef} /></li>)}</ul>
          </>
        )}
        {city.unknown.locations.length > 0 && (
          <>
            <h3>{copy.unknown.locations}</h3>
            <ul className="city-plain">
              {city.unknown.locations.map((l) => (
                <li key={`${l.projectId}|${l.sourceId}|${l.path}`} data-fact={`unknown-location:${l.projectId}:${l.sourceId}:${l.path}:${l.status}`}>
                  <span className="city-unknown" data-unknown>{copy.unknown.status[l.status]}</span>{' '}
                  <Ref v={refOf.get(l.sourceId) ?? l.sourceId} />{l.path !== '' && <> <Ref v={l.path} /></>}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}

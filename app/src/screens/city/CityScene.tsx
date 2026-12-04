import { Suspense, lazy, useCallback, useMemo, useState } from 'react';
import { Text } from '../../components/Text';
import type { CityCopy } from '../../i18n/screens/city';
import { BASE, FLOOR, LANTERN, ROOF, heightFor, layoutCityScene } from '../../view/cityScene';
import type { CityBuilding, CityView } from '../../view/cityView';
import { SceneBoundary } from '../review/WebglHostShell';
import { hasWebGL2 } from '../review/webgl/capabilities';
import type { CityLinks } from './CityList';

type Ok = Extract<CityView, { state: 'ok' }>;
type Reason = 'unsupported' | 'context-lost' | 'error';

const CityWebglCanvas = lazy(() => import('./CityWebglCanvas'));

interface Props {
  readonly city: Ok;
  readonly copy: CityCopy;
  readonly selectedId: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly links?: CityLinks;
}

/** The Inspector's elevation drawing: one band per known part, so its height is the count of floors and nothing else. */
function Elevation({ floors, label }: { readonly floors: number; readonly label: string }) {
  const k = 30;
  const w = 150;
  const total = heightFor(floors) * k;
  const base = total + 4 - BASE * k;
  const top = base - floors * FLOOR * k;
  return (
    <svg className="city-elev" viewBox={`0 0 ${w + 60} ${total + 12}`} width={w + 60} height={total + 12} role="img" aria-label={label} data-testid="city-elevation" data-floors={floors}>
      <line className="city-elev-ground" x1="0" x2={w + 60} y1={total + 4} y2={total + 4} />
      <rect className="city-elev-base" x="22" y={base} width={w + 16} height={BASE * k} />
      {Array.from({ length: floors }, (_, i) => {
        const y = base - (i + 1) * FLOOR * k;
        return (
          <g key={i}>
            <rect className="city-elev-floor" x="38" y={y + 2} width={w - 16} height={FLOOR * k - 2} />
            {[0.25, 0.5, 0.75].map((t) => <line key={t} className="city-elev-mullion" x1={38 + t * (w - 16)} x2={38 + t * (w - 16)} y1={y + 2} y2={y + FLOOR * k} />)}
          </g>
        );
      })}
      {floors > 0 && <><rect className="city-elev-col" x="32" y={top} width="4" height={floors * FLOOR * k} /><rect className="city-elev-col" x={w + 2} y={top} width="4" height={floors * FLOOR * k} /></>}
      <rect className="city-elev-roof" x="14" y={top - ROOF * k} width={w + 32} height={ROOF * k} />
      <rect className="city-elev-lantern" x={30 + w / 2 - 18} y={top - ROOF * k - LANTERN * k * 0.7} width="36" height={LANTERN * k * 0.7} />
      {floors > 0 && <text className="city-elev-count" x={w + 44} y={top + (floors * FLOOR * k) / 2 + 4}>{floors}</text>}
    </svg>
  );
}

function Inspector({ b, copy, links }: { readonly b: CityBuilding | null; readonly copy: CityCopy; readonly links?: CityLinks }) {
  const sc = copy.scene.inspector;
  const refs = b ? [...new Set(b.floors.flatMap((f) => f.repositories.map((r) => r.externalRef)))] : [];
  return (
    <aside className="city-inspector" aria-label={sc.title} data-testid="city-inspector" data-selected={b?.id ?? ''}>
      <h2 className="city-inspector-eyebrow">{sc.title}</h2>
      {b === null ? (
        <p className="note" data-testid="city-inspector-none">{sc.none}</p>
      ) : (
        <>
          <p className="city-inspector-name" data-testid="city-inspector-name"><bdi dir="ltr">{b.name}</bdi></p>
          {(() => {
            const own = links?.building?.(b) ?? null;
            return own ? <p className="city-open"><a href={own.href} aria-label={`${own.label}: ${b.name}`} data-testid="city-inspector-open">{own.label}</a></p> : null;
          })()}
          <Elevation floors={b.floors.length} label={sc.elevation} />
          <dl className="kv city-inspector-rows">
            <dt>{sc.parts}</dt>
            <dd>
              {b.floors.length === 0 ? (
                <span className="note">{copy.noFloors}</span>
              ) : (
                <ul className="city-plain">
                  {b.floors.map((f) => {
                    const href = links?.floor?.(b, f) ?? null;
                    return <li key={f.id}>{href ? <a href={href}><bdi dir="ltr">{f.name}</bdi></a> : <bdi dir="ltr">{f.name}</bdi>}</li>;
                  })}
                </ul>
              )}
            </dd>
            <dt>{sc.source}</dt>
            <dd>
              {refs.length === 0 ? (
                <span className="note">{sc.noSource}</span>
              ) : (
                <ul className="city-plain">{refs.map((r) => <li key={r}><bdi dir="ltr" className="city-ref">{r}</bdi></li>)}</ul>
              )}
            </dd>
            <dt>{copy.district.label}</dt>
            <dd><span className="city-unknown" data-unknown>{copy.district.unknown}</span></dd>
          </dl>
        </>
      )}
    </aside>
  );
}

/**
 * BACK-230 item 2b: the immersive city, an opt-in enhancement of the list (the list stays below it, whole, and says the same).
 * WebGL2 is a progressive enhancement: where it is missing, lost or fails, a note says so and the list is the screen. Nothing here
 * animates, so reduced motion changes nothing and nothing needs to be switched off.
 */
export function CityScene({ city, copy, selectedId, onSelect, links }: Props) {
  const sc = copy.scene;
  const [supported, setSupported] = useState(hasWebGL2);
  const [lost, setLost] = useState(false);
  const layout = useMemo(() => layoutCityScene(city, selectedId), [city, selectedId]);
  const selected = city.buildings.find((b) => b.id === selectedId) ?? null;
  const onContextLost = useCallback(() => setLost(true), []);
  const onUnsupported = useCallback(() => setSupported(false), []);
  const retry = useCallback(() => { setSupported(hasWebGL2()); setLost(false); }, []);

  const note = (reason: Reason) => (
    <p className="note city-scene-note" role="status" data-testid="city-scene-fallback" data-reason={reason}>
      <span>{sc.fallback[reason]}</span>
      {reason === 'context-lost' && <button type="button" className="city-retry" data-testid="city-scene-retry" onClick={retry}>{sc.retry}</button>}
    </p>
  );

  if (!supported) return note('unsupported');
  if (lost) return note('context-lost');
  return (
    <SceneBoundary fallback={note('error')}>
      <div className="city-scene" data-testid="city-scene" data-renderer="webgl2">
        <div className="city-scene-main">
          <Suspense fallback={<p className="note city-scene-note" role="status" data-testid="city-scene-loading">{sc.loading}</p>}>
            <CityWebglCanvas city={city} layout={layout} copy={copy} selectedId={selectedId} onSelect={onSelect} onContextLost={onContextLost} onUnsupported={onUnsupported} />
          </Suspense>
          <ul className="city-legend" aria-label={sc.legend.label} data-testid="city-legend">
            <li><span className="city-glyph city-glyph-building" aria-hidden="true" />{sc.legend.building}</li>
            <li><span className="city-glyph city-glyph-floor" aria-hidden="true" />{sc.legend.floor}</li>
            <li><span className="city-glyph city-glyph-bridge" aria-hidden="true" />{sc.legend.bridge}</li>
            <li><span className="city-glyph city-glyph-district" aria-hidden="true" />{sc.legend.district}</li>
          </ul>
          <p className="note"><Text s={sc.hint} /></p>
        </div>
        <Inspector b={selected} copy={copy} links={links} />
      </div>
    </SceneBoundary>
  );
}

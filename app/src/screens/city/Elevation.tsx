import { BASE, FLOOR, LANTERN, ROOF, heightFor } from '../../view/cityScene';
import { floorIdForBand } from '../../view/anatomyView';

interface Props {
  readonly floors: number;
  readonly label: string;
  /**
   * Optional, for a page that lists the same floors (Workspace Anatomy): the floor ids in the list's order (the first floor is the lowest band,
   * as in the city scene), the selected one, and a handler. A band is then a pointer target that selects its floor. The drawing stays role="img";
   * the list is the keyboard and assistive-technology way to every floor, so nothing is reachable only here.
   */
  readonly floorIds?: readonly string[];
  readonly selectedId?: string | null;
  readonly onSelect?: (id: string | null) => void;
}

/** The elevation drawing: one band per known part, so its height is the count of floors and nothing else (no state, activity or size). */
export function Elevation({ floors, label, floorIds, selectedId = null, onSelect }: Props) {
  const k = 30;
  const w = 150;
  const total = heightFor(floors) * k;
  const base = total + 4 - BASE * k;
  const top = base - floors * FLOOR * k;
  const pickable = floorIds !== undefined && onSelect !== undefined;
  return (
    <svg className="city-elev" viewBox={`0 0 ${w + 60} ${total + 12}`} width={w + 60} height={total + 12} role="img" aria-label={label} data-testid="city-elevation" data-floors={floors}>
      <line className="city-elev-ground" x1="0" x2={w + 60} y1={total + 4} y2={total + 4} />
      <rect className="city-elev-base" x="22" y={base} width={w + 16} height={BASE * k} />
      {Array.from({ length: floors }, (_, i) => {
        const y = base - (i + 1) * FLOOR * k;
        const id = pickable ? floorIdForBand(floorIds, i) : null;
        const selected = id !== null && id === selectedId;
        return (
          <g key={i} className={pickable ? 'city-elev-band' : undefined} data-testid={id === null ? undefined : `city-elev-band-${id}`} data-selected={selected ? 'true' : undefined} onClick={id === null ? undefined : () => onSelect?.(selected ? null : id)}>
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

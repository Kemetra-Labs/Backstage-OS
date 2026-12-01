// SIM-04: Station props are architecture, not a health signal.
// Only a current simulated source uses the crisp color. Stale, down, and unknown stay dull.
import type { SimSourceState } from '../../../../sim/types';

export const PROP_COLOR_CURRENT = '#7E96B0';
export const PROP_COLOR_QUIET = '#6A6458';

export function stationPropColor(sourceState: SimSourceState): string {
  return sourceState === 'current' ? PROP_COLOR_CURRENT : PROP_COLOR_QUIET;
}

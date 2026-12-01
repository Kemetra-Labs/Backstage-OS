// SIM-04: Which CC0 Kenney Factory Kit mesh dresses each Delivery Bay station.
// The files under ./models are the stripped flat-material copies. See PROVENANCE.md.
import type { StationId } from '../../../../sim/types';

/** shorepine/kenney commit that mirrors Kenney's CC0 library. */
export const KENNEY_MIRROR_COMMIT = '3694c6879e487c108f55677be7dd2ca75b07cc3b';

export interface StationPropSource {
  readonly id: StationId;
  readonly file: string;
  /** Path inside the Kenney mirror, before texture stripping. */
  readonly kitFile: string;
}

export const STATION_PROP_SOURCES: readonly StationPropSource[] = [
  { id: 'dev', file: 'machine.glb', kitFile: '3d/factory/machine.glb' },
  { id: 'review', file: 'screen-wide.glb', kitFile: '3d/factory/screen-wide.glb' },
  { id: 'verify', file: 'scanner-high.glb', kitFile: '3d/factory/scanner-high.glb' },
  { id: 'gate', file: 'door.glb', kitFile: '3d/factory/door.glb' },
];

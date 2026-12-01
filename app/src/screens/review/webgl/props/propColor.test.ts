import { describe, expect, it } from 'vitest';
import { PROP_COLOR_QUIET, stationPropColor } from './propColor';

describe('SIM-04 station prop color', () => {
  it('keeps a crisp color only while the source is current', () => {
    expect(stationPropColor('current')).not.toBe(PROP_COLOR_QUIET);
    expect(stationPropColor('stale')).toBe(PROP_COLOR_QUIET);
    expect(stationPropColor('down')).toBe(PROP_COLOR_QUIET);
    expect(stationPropColor('unknown')).toBe(PROP_COLOR_QUIET);
  });
});

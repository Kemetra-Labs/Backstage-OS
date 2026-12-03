// LI-B04 (W03-D03 Material Intelligence, BACK-225/86): the W03 palette sits in the role layer as CANDIDATE values. This records the
// measured WCAG 2.x contrast of every candidate pair (the snapshot is the record, not a certification), keeps the pairs the shell
// actually renders at AA, and keeps Unknown apart from Verified. Static checks over tokens.css and semantic.css.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = read('./tokens.css');
const semantic = read('./semantic.css');

type Rgb = readonly [number, number, number];

function hexOf(name: string): string {
  const m = new RegExp(`${name}:\\s*#([0-9a-fA-F]{6})\\b`).exec(tokens);
  if (!m) throw new Error(`${name} is not a 6-digit hex in tokens.css`);
  return m[1]!.toUpperCase();
}
const rgb = (hex: string): Rgb => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as unknown as Rgb;
const lum = (c: Rgb): number => {
  const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as unknown as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string): number => {
  const [hi, lo] = [lum(rgb(a)), lum(rgb(b))].sort((x, y) => y - x) as [number, number];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
};
const hue = (hex: string): number => {
  const [r, g, b] = rgb(hex);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};

/** The --sem-cand-* roles of one rule set, each resolved through its --w03-* token to a hex value. */
function candidates(selector: string): Map<string, string> {
  const body = new RegExp(`${selector.replace(/[[\]()".]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(semantic)?.[1];
  if (body === undefined) throw new Error(`no ${selector} rule in semantic.css`);
  const out = new Map<string, string>();
  for (const m of body.matchAll(/--sem-cand-([a-z-]+)\s*:\s*([^;]+);/g)) {
    const token = /^var\((--w03-[a-z]+)\)$/.exec(m[2]!.trim())?.[1];
    if (!token) throw new Error(`--sem-cand-${m[1]} is not a var() of a --w03-* token: ${m[2]}`);
    out.set(m[1]!, hexOf(token));
  }
  return out;
}

const dark = candidates(':root');
const lightOverrides = candidates(':root[data-theme="light"]');
/** The light set overrides only the roles that differ; the rest come from :root through the cascade. */
const light = new Map([...dark, ...lightOverrides]);
const W03 = { slate: '15212B', steel: '263744', teal: '8BBDB5', limestone: 'E9E7E1', amber: 'D9A441', red: 'DC6666', green: '479B78', unknown: '8796A5' };

describe('W03-D03 candidate palette (LI-B04)', () => {
  it('carries exactly the ratified W03-D03 values as --w03-* tokens', () => {
    for (const [name, hex] of Object.entries(W03)) expect(hexOf(`--w03-${name}`), name).toBe(hex);
  });

  it('defines every candidate role in dark, and light overrides only roles dark defines, each a var() of a --w03-* token', () => {
    expect([...dark.keys()].sort()).toEqual(['attention', 'danger', 'ground', 'ink', 'line', 'selection', 'selection-ink', 'surface', 'unknown', 'verified']);
    for (const k of lightOverrides.keys()) expect(dark.has(k), k).toBe(true);
  });

  it('keeps Unknown apart from Verified in both themes: its own token and a clearly different hue (Unknown is never Healthy)', () => {
    for (const set of [dark, light]) {
      expect(set.get('unknown')).not.toBe(set.get('verified'));
      const gap = Math.abs(hue(set.get('unknown')!) - hue(set.get('verified')!));
      expect(Math.min(gap, 360 - gap)).toBeGreaterThanOrEqual(30);
      // Their lightness is almost the same (1.11:1), so a state may never be told by colour alone: the words carry it.
      expect(ratio(set.get('unknown')!, set.get('verified')!)).toBeLessThan(1.5);
    }
  });

  it('keeps the text pairs the shell renders at WCAG AA (4.5:1) in dark, the only theme the app uses', () => {
    const ground = dark.get('ground')!;
    expect(ratio(dark.get('ink')!, ground)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(dark.get('ink')!, dark.get('surface')!)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(dark.get('selection-ink')!, ground)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(hexOf('--muted'), ground)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the selected item readable in light too: its text is not the faint teal there', () => {
    expect(ratio(light.get('ink')!, light.get('ground')!)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(light.get('selection-ink')!, light.get('ground')!)).toBeGreaterThanOrEqual(4.5);
  });

  it('records every candidate colour against each candidate ground (measured, not certified)', () => {
    const table = (set: Map<string, string>): Record<string, Record<string, number>> => {
      const grounds = { ground: set.get('ground')!, surface: set.get('surface')! };
      return Object.fromEntries(Object.entries(grounds).map(([g, bg]) => [g, Object.fromEntries(
        [...set].filter(([k]) => !['ground', 'surface', 'line'].includes(k)).map(([k, fg]) => [k, ratio(fg, bg)]),
      )]));
    };
    expect({ dark: table(dark), light: table(light) }).toMatchSnapshot();
  });
});

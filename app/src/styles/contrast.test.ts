// LI-B04 / V1 (W03-D03 Material Intelligence, BACK-225/86): the ratified V1 palette sits in the role layer as the --sem-v1-* roles.
// This holds the owner's contrast matrix (2026-12-04, "V1 token ratification: contrast matrix across surfaces and states") as
// tests: every role against every surface and state it is used on, in both themes, with the two failing pairs as negative cases
// and the two usage rules that follow from them. Ratios are WCAG 2.x relative luminance; they are a measurement, not a
// certification. Static checks over tokens.css and semantic.css.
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
/** `fg` at `alpha` over `bg`, as a 6-digit hex (the matrix's soft tints are 13% of a status colour over steel). */
const over = (fg: string, bg: string, alpha: number): string => {
  const [f, b] = [rgb(fg), rgb(bg)];
  return [0, 1, 2].map((i) => Math.round((f[i]! * alpha + b[i]! * (1 - alpha)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
};

/** The --sem-v1-* roles of one rule set, each resolved through its --w03-* token to a hex value. */
function roles(selector: string): Map<string, string> {
  const body = new RegExp(`${selector.replace(/[[\]()".]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(semantic)?.[1];
  if (body === undefined) throw new Error(`no ${selector} rule in semantic.css`);
  const out = new Map<string, string>();
  for (const m of body.matchAll(/--sem-v1-([a-z-]+)\s*:\s*([^;]+);/g)) {
    const token = /^var\((--w03-[a-z-]+)\)$/.exec(m[2]!.trim())?.[1];
    if (!token) throw new Error(`--sem-v1-${m[1]} is not a var() of a --w03-* token: ${m[2]}`);
    out.set(m[1]!, hexOf(token));
  }
  return out;
}

const dark = roles(':root');
const lightOverrides = roles(':root[data-theme="light"]');
/** The light set overrides roles; the rest come from :root through the cascade. */
const light = new Map([...dark, ...lightOverrides]);

// The raw W03-D03 palette and the V1 additions, exactly as ratified.
const W03 = {
  slate: '15212B', steel: '263744', teal: '8BBDB5', limestone: 'E9E7E1', amber: 'D9A441', red: 'DC6666', green: '479B78', unknown: '8796A5',
  'ink-muted': 'B9C0C6', control: '6B8494', 'red-text': 'E38585', 'green-text': '53B089', 'unknown-text': '93A0AE', white: 'FFFFFF',
  'light-ink-muted': '4A5A66', 'light-control': '7D848A', 'light-teal': '518E85', 'light-teal-text': '3F6E66', 'light-amber': 'A97A22',
  'light-amber-text': '85601B', 'light-red': 'D95A5A', 'light-red-text': 'C22C2C', 'light-green': '429170', 'light-green-text': '347158',
  'light-unknown': '748597', 'light-unknown-text': '596877',
};
const ROLES = ['ground', 'surface', 'line', 'ink', 'ink-muted', 'control-border', 'selection', 'selection-ink', 'selected-fill', 'selected-ink',
  'attention', 'attention-text', 'danger', 'danger-text', 'verified', 'verified-text', 'unknown', 'unknown-text'];

// Surfaces (the matrix columns): the W03 surfaces and the app's own, dark; limestone, paper and white, light.
const DARK_SURFACES: Record<string, string> = {
  slate: '15212B', panel: '1A2833', 'row-selected': '22343F', steel: '263744',
  'app-bg': hexOf('--bg'), 'app-surface': hexOf('--surface'), 'app-surface-2': hexOf('--surface-2'), 'app-surface-3': hexOf('--surface-3'),
};
const LIGHT_SURFACES: Record<string, string> = { limestone: 'E9E7E1', paper: 'F4F3EF', white: 'FFFFFF' };

describe('V1 palette (LI-B04): tokens and roles', () => {
  it('carries exactly the ratified values as --w03-* tokens', () => {
    for (const [name, hex] of Object.entries(W03)) expect(hexOf(`--w03-${name}`), name).toBe(hex);
  });

  it('matches the matrix columns for the app surfaces', () => {
    expect(DARK_SURFACES['app-bg']).toBe('060B13');
    expect(DARK_SURFACES['app-surface']).toBe('0C1622');
    expect(DARK_SURFACES['app-surface-2']).toBe('132134');
    expect(DARK_SURFACES['app-surface-3']).toBe('1A2B44');
  });

  it('defines every role in dark, and light overrides only roles dark defines, each a var() of a --w03-* token', () => {
    expect([...dark.keys()].sort()).toEqual([...ROLES].sort());
    for (const k of lightOverrides.keys()) expect(dark.has(k), k).toBe(true);
  });

  it('resolves each role to the ratified value, dark and light', () => {
    const d = Object.fromEntries(dark);
    expect(d).toMatchObject({
      ink: 'E9E7E1', 'ink-muted': 'B9C0C6', 'control-border': '6B8494', selection: '8BBDB5', 'selection-ink': '8BBDB5', attention: 'D9A441',
      'attention-text': 'D9A441', danger: 'DC6666', 'danger-text': 'E38585', verified: '479B78', 'verified-text': '53B089', unknown: '8796A5',
      'unknown-text': '93A0AE', 'selected-fill': '8BBDB5', 'selected-ink': '15212B',
    });
    expect(Object.fromEntries(light)).toMatchObject({
      ink: '15212B', 'ink-muted': '4A5A66', 'control-border': '7D848A', selection: '518E85', 'selection-ink': '3F6E66', attention: 'A97A22',
      'attention-text': '85601B', danger: 'D95A5A', 'danger-text': 'C22C2C', verified: '429170', 'verified-text': '347158', unknown: '748597',
      'unknown-text': '596877', 'selected-fill': '3F6E66', 'selected-ink': 'FFFFFF',
    });
  });

  it('keeps Unknown apart from Verified in both themes and both uses: its own token and a clearly different hue (Unknown is never Healthy)', () => {
    for (const set of [dark, light]) {
      for (const [u, v] of [['unknown', 'verified'], ['unknown-text', 'verified-text']] as const) {
        expect(set.get(u)).not.toBe(set.get(v));
        const gap = Math.abs(hue(set.get(u)!) - hue(set.get(v)!));
        expect(Math.min(gap, 360 - gap), `${u} / ${v}`).toBeGreaterThanOrEqual(30);
      }
      // Their lightness is almost the same (1.11:1 in the marks), so a state may never be told by colour alone: the words carry it.
      expect(ratio(set.get('unknown')!, set.get('verified')!)).toBeLessThan(1.5);
    }
  });

  it('records every role against each ground (measured, not certified)', () => {
    const table = (set: Map<string, string>): Record<string, Record<string, number>> => {
      const grounds = { ground: set.get('ground')!, surface: set.get('surface')! };
      return Object.fromEntries(Object.entries(grounds).map(([g, bg]) => [g, Object.fromEntries(
        [...set].filter(([k]) => !['ground', 'surface', 'line'].includes(k)).map(([k, fg]) => [k, ratio(fg, bg)]),
      )]));
    };
    expect({ dark: table(dark), light: table(light) }).toMatchSnapshot();
  });
});

describe('V1 matrix, dark theme: plain surfaces', () => {
  const textRoles = ['ink', 'ink-muted', 'selection-ink', 'attention-text', 'danger-text', 'verified-text', 'unknown-text'];
  const nonTextRoles = ['control-border', 'selection', 'danger', 'verified', 'unknown', 'attention'];

  it.each(Object.entries(DARK_SURFACES))('every text role keeps 4.5:1 on %s', (_name, bg) => {
    for (const r of textRoles) expect(ratio(dark.get(r)!, bg), r).toBeGreaterThanOrEqual(4.5);
  });

  it.each(Object.entries(DARK_SURFACES))('every border, focus and mark role keeps 3:1 on %s', (_name, bg) => {
    for (const r of nonTextRoles) expect(ratio(dark.get(r)!, bg), r).toBeGreaterThanOrEqual(3);
  });

  it('matches the measured values of the matrix for the shell surfaces', () => {
    expect(ratio(dark.get('ink')!, DARK_SURFACES.slate!)).toBe(13.22);
    expect(ratio(dark.get('ink-muted')!, DARK_SURFACES.steel!)).toBe(6.67);
    expect(ratio(dark.get('danger-text')!, DARK_SURFACES.steel!)).toBe(4.65);
    expect(ratio(dark.get('control-border')!, DARK_SURFACES.steel!)).toBe(3.13);
  });

  it('keeps the decorative divider out of controls: the line is not the control border', () => {
    expect(dark.get('line')).not.toBe(dark.get('control-border'));
    expect(ratio(dark.get('control-border')!, DARK_SURFACES.slate!)).toBeGreaterThanOrEqual(3);
  });
});

describe('V1 matrix, dark theme: state surfaces', () => {
  const steel = DARK_SURFACES.steel!;
  const hover = over(DARK_SURFACES.steel!, DARK_SURFACES.panel!, 0.5);
  // The 13% soft tints of the status and selection colours over steel (danger, verified, attention, selection).
  const TINTS = {
    danger: over(dark.get('danger')!, steel, 0.13), verified: over(dark.get('verified')!, steel, 0.13),
    attention: over(dark.get('attention')!, steel, 0.13), selection: over(dark.get('selection')!, steel, 0.13),
  };

  it('computes the matrix tints', () => {
    expect(hover).toBe('20303C');
    expect(TINTS).toEqual({ danger: '3E3D48', verified: '2A444B', attention: '3D4544', selection: '334853' });
  });

  it('keeps ink, ink-muted and the selection text on the hover row at AA', () => {
    for (const r of ['ink', 'ink-muted', 'selection-ink', 'attention-text', 'danger-text', 'verified-text', 'unknown-text']) {
      expect(ratio(dark.get(r)!, hover), r).toBeGreaterThanOrEqual(4.5);
    }
  });

  // Usage rule 1: on steel, a tinted badge's label is ink; the hue carries only the mark and the border.
  it('rule 1: ink and ink-muted keep AA on every tint over steel, so a tinted badge on steel labels itself in ink', () => {
    for (const bg of Object.values(TINTS)) {
      expect(ratio(dark.get('ink')!, bg)).toBeGreaterThanOrEqual(7.5);
      expect(ratio(dark.get('ink-muted')!, bg)).toBeGreaterThanOrEqual(5);
    }
  });

  // The matrix says the hue "carries the mark and the border (3:1 checked)". Measured here for every mark on every tint: a status
  // colour keeps 3:1 on its own tint (and the selection and attention marks and the Unknown mark everywhere), but the danger and
  // verified marks fall to 2.80 to 2.92 on the attention and selection tints. So a tinted badge carries its OWN status mark.
  it('rule 1: a status mark or border keeps 3:1 on its own tint over steel, and the Unknown mark on every tint', () => {
    for (const r of ['danger', 'verified', 'attention', 'selection']) expect(ratio(dark.get(r)!, TINTS[r as keyof typeof TINTS]), `${r} on its own tint`).toBeGreaterThanOrEqual(3);
    for (const [tint, bg] of Object.entries(TINTS)) {
      for (const r of ['attention', 'selection', 'unknown']) expect(ratio(dark.get(r)!, bg), `${r} on the ${tint} tint`).toBeGreaterThanOrEqual(3);
    }
  });

  it.each([['danger', 'attention', 2.88], ['danger', 'selection', 2.8], ['verified', 'attention', 2.92], ['verified', 'selection', 2.84]] as const)(
    'NEGATIVE: the %s mark on the %s tint over steel is under 3:1 (%s), so a badge never carries another status colour as its mark',
    (mark, tint, measured) => {
      const r = ratio(dark.get(mark)!, TINTS[tint]);
      expect(r).toBe(measured);
      expect(r).toBeLessThan(3);
    },
  );

  // The failing pairs, as negatives: status text on a tint over steel is under AA, so it is not used there.
  it.each([
    ['danger-text', 'danger', 4.05], ['danger-text', 'verified', 3.93], ['danger-text', 'attention', 3.73], ['danger-text', 'selection', 3.63],
    ['verified-text', 'danger', 4.04], ['verified-text', 'verified', 3.92], ['verified-text', 'attention', 3.72], ['verified-text', 'selection', 3.62],
    ['unknown-text', 'danger', 4.01], ['unknown-text', 'verified', 3.89], ['unknown-text', 'attention', 3.69], ['unknown-text', 'selection', 3.59],
    ['attention-text', 'attention', 4.38], ['attention-text', 'selection', 4.26],
  ] as const)('NEGATIVE: %s on the %s tint over steel is under AA (%s), so the label there is ink', (role, tint, measured) => {
    const r = ratio(dark.get(role)!, TINTS[tint]);
    expect(r).toBe(measured);
    expect(r).toBeLessThan(4.5);
  });

  it('keeps the selected (filled) controls readable: slate text on each fill', () => {
    const slate = DARK_SURFACES.slate!;
    expect(ratio(slate, dark.get('selected-fill')!)).toBe(7.82);
    expect(ratio(slate, dark.get('attention')!)).toBe(7.27);
    expect(ratio(slate, dark.get('danger')!)).toBe(4.78);
    expect(ratio(slate, dark.get('verified-text')!)).toBe(6.18);
    expect(ratio(dark.get('selected-ink')!, dark.get('selected-fill')!)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('V1 matrix, light theme', () => {
  const textRoles = ['ink', 'ink-muted', 'selection-ink', 'attention-text', 'danger-text', 'verified-text', 'unknown-text'];
  const nonTextRoles = ['control-border', 'selection', 'attention', 'danger', 'verified', 'unknown'];

  it.each(Object.entries(LIGHT_SURFACES))('every text role keeps 4.5:1 on %s', (_name, bg) => {
    for (const r of textRoles) expect(ratio(light.get(r)!, bg), r).toBeGreaterThanOrEqual(4.5);
  });

  it.each(Object.entries(LIGHT_SURFACES))('every border and fill role keeps 3:1 on %s', (_name, bg) => {
    for (const r of nonTextRoles) expect(ratio(light.get(r)!, bg), r).toBeGreaterThanOrEqual(3);
  });

  it('matches the measured values of the matrix on limestone', () => {
    const l = LIGHT_SURFACES.limestone!;
    expect(ratio(light.get('ink')!, l)).toBe(13.22);
    expect(ratio(light.get('selection-ink')!, l)).toBe(4.67);
    expect(ratio(light.get('danger-text')!, l)).toBe(4.6);
  });

  // Usage rule 2: a selected control in light is white on the selection text variant.
  it('rule 2: white on the selection text variant is AA, and white on the danger text variant too', () => {
    expect(ratio(light.get('selected-ink')!, light.get('selected-fill')!)).toBe(5.78);
    expect(ratio(light.get('selected-ink')!, light.get('danger-text')!)).toBe(5.69);
  });

  it('NEGATIVE: slate text on the pale selection fill (#518E85) is under AA (4.33), so that fill is never behind text', () => {
    const r = ratio(light.get('ink')!, light.get('selection')!);
    expect(r).toBe(4.33);
    expect(r).toBeLessThan(4.5);
    expect(light.get('selected-fill')).not.toBe(light.get('selection'));
  });

  it('keeps the light selected item text from being the faint teal (1.69:1 on limestone)', () => {
    expect(ratio(dark.get('selection')!, LIGHT_SURFACES.limestone!)).toBeLessThan(2);
    expect(ratio(light.get('selection-ink')!, LIGHT_SURFACES.limestone!)).toBeGreaterThanOrEqual(4.5);
  });
});

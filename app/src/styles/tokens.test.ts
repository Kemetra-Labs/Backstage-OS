// BACK-225 polish: attention (amber) must never read as the brand gold. The host used gold for selection, links and focus and
// amber for stale, hypothesis and medium severity; the two sat 1 degree of hue apart. Static check over tokens.css.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const tokens = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8');

function hex(name: string): [number, number, number] {
  const m = new RegExp(`--${name}:\\s*#([0-9a-fA-F]{6})\\b`).exec(tokens);
  if (!m) throw new Error(`token --${name} is not a 6-digit hex in tokens.css`);
  const v = m[1]!;
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255) as [number, number, number];
}

function hue([r, g, b]: [number, number, number]): number {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

function luminance(c: [number, number, number]): number {
  const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: [number, number, number], b: [number, number, number]): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe('host colour roles (BACK-225 polish)', () => {
  it('keeps attention (amber) at least 12 degrees of hue away from the brand gold', () => {
    const gap = Math.abs(hue(hex('amber')) - hue(hex('gold')));
    expect(Math.min(gap, 360 - gap)).toBeGreaterThanOrEqual(12);
  });

  it('keeps attention text readable on every host surface (WCAG AA, 4.5:1)', () => {
    for (const s of ['bg', 'surface', 'surface-2', 'surface-3']) expect(contrast(hex('amber'), hex(s))).toBeGreaterThanOrEqual(4.5);
  });
});

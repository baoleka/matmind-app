/**
 * Off the mat's colour tokens (tokens.css "Off the mat", SPEC §8), both
 * themes, read statically from tokens.css (light-dark / var / oklch, and the
 * translucent belt marks composited over what they sit on):
 *
 * - text: the belt's embroidery on its body, a club block's start time on
 *   its fill, a session tab's icon on its fill — at least 4.5:1;
 * - marks: a taped stripe, the to-do, not-planned and half-done slots on the
 *   black bar — at least 3:1 (WCAG 1.4.11; review of section 3: the to-do
 *   slot read 2.91:1);
 * - fills: a club block and a session tab stand apart from the cell or card
 *   they sit on (at least 1.5:1, both themes: the tab vanished into a dark
 *   card at 1.00:1) — what they say is their text, held to 4.5:1 above;
 * - belt.css and offmat.css hold no raw colour: tokens, or tokens mixed.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { contrastRatio, cssColorToLegacy, parseCssColor } from '../src/app/ui/color';
import { code } from './helpers/staticImports';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOKENS = readFileSync(join(ROOT, 'src/app/ui/tokens.css'), 'utf8');
const BELT_CSS = readFileSync(join(ROOT, 'src/app/screens/offmat/belt.css'), 'utf8');
const OFFMAT_CSS = readFileSync(join(ROOT, 'src/app/screens/offmat/offmat.css'), 'utf8');
type Theme = 'light' | 'dark';

function tokenText(name: string): string {
  const m = new RegExp(`^\\s*${name}\\s*:\\s*([^;]+);`, 'm').exec(TOKENS);
  if (m === null) throw new Error(`${name} is not declared in tokens.css`);
  return m[1] ?? '';
}

/** Splits a function's arguments at its top-level commas. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else current += ch;
  }
  parts.push(current.trim());
  return parts;
}

/** A colour expression, resolved for a theme, as legacy rgb()/rgba() text. */
function color(expr: string, theme: Theme): string {
  const v = expr.trim();
  const ref = /^var\((--[a-z0-9-]+)\)$/.exec(v);
  if (ref !== null) return color(tokenText(ref[1] ?? ''), theme);
  const ld = /^light-dark\((.*)\)$/s.exec(v);
  if (ld !== null) {
    const [light, dark] = splitTop(ld[1] ?? '');
    return color((theme === 'light' ? light : dark) ?? '', theme);
  }
  const legacy = cssColorToLegacy(v);
  if (legacy === null) throw new Error(`unsupported colour ${v}`);
  return legacy;
}

/** `top` (possibly translucent) composited over the opaque `under`, as #rrggbb. */
function over(top: string, under: string): string {
  const t = parseCssColor(top);
  const u = parseCssColor(under);
  if (t === null || u === null) throw new Error('unparsed colour');
  const mix = (a: number, b: number) => Math.round(a * t.a + b * (1 - t.a));
  return `#${[mix(t.r, u.r), mix(t.g, u.g), mix(t.b, u.b)]
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('')}`;
}

function ratio(a: string, b: string): number {
  const r = contrastRatio(a, b);
  if (r === null) throw new Error(`no ratio for ${a} / ${b}`);
  return r;
}

describe.each(['light', 'dark'] as const)('Off the mat colours, %s theme', (theme) => {
  const t = (name: string) => color(`var(${name})`, theme);

  it('text: the embroidery on the belt, a club start time, a session tab icon (>= 4.5:1)', () => {
    for (const body of [t('--belt-blue'), t('--belt-blue-deep')]) {
      expect(ratio(t('--belt-ink'), over(t('--belt-stitch'), body))).toBeGreaterThanOrEqual(4.5);
    }
    expect(ratio(t('--belt-tape'), t('--om-club-fill'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(t('--belt-tape'), t('--om-tab-fill'))).toBeGreaterThanOrEqual(4.5);
  });

  it('marks: stripes and slots on the bar, club blocks in their cells, tabs on their cards (>= 3:1)', () => {
    const bar = t('--belt-bar');
    expect(ratio(t('--belt-tape'), bar)).toBeGreaterThanOrEqual(3);
    expect(ratio(over(t('--belt-slot'), bar), bar)).toBeGreaterThanOrEqual(3);
    expect(ratio(over(t('--belt-slot-off'), bar), bar)).toBeGreaterThanOrEqual(3);
    expect(ratio(over(t('--belt-hatch'), bar), bar)).toBeGreaterThanOrEqual(3);
  });

  it('Progress: the bars and sparklines >= 3:1 on the card, the "!" on its amber >= 3:1', () => {
    expect(ratio(t('--om-bar'), t('--surface'))).toBeGreaterThanOrEqual(3);
    expect(ratio(t('--on-warning'), t('--warning'))).toBeGreaterThanOrEqual(3);
  });

  it('fills: a club block and a session tab stand apart from their cell and card (>= 1.5:1)', () => {
    expect(ratio(t('--om-club-fill'), t('--surface'))).toBeGreaterThanOrEqual(1.5);
    expect(ratio(t('--om-tab-fill'), t('--surface'))).toBeGreaterThanOrEqual(1.5);
  });

  it('Progress: the picked week’s column stands apart from the card; its bar, line and label read on it (review s5)', () => {
    const col = t('--om-col');
    expect(ratio(col, t('--surface'))).toBeGreaterThanOrEqual(1.5);
    expect(ratio(t('--om-bar'), col)).toBeGreaterThanOrEqual(3);
    expect(ratio(t('--text-2'), col)).toBeGreaterThanOrEqual(3); // the mean line, its dots
    expect(ratio(t('--text-1'), col)).toBeGreaterThanOrEqual(4.5); // the end label
  });
});

describe('the belt and the off-mat styles take their colours from tokens', () => {
  it('the picked week’s column wears its own fill (review s5)', () => {
    expect(code(OFFMAT_CSS, 'offmat.css')).toMatch(/\.om-chart__col \{\n {2}fill: var\(--om-col\);/);
  });

  it('belt.css and offmat.css hold no raw colour (color-mix of tokens is fine)', () => {
    const literal = /(?:oklch|oklab|rgba?|hsla?)\(|#[0-9a-f]{3,8}\b/i;
    const lines = (css: string, file: string) =>
      code(css, file)
        .split('\n')
        .filter((line) => literal.test(line));
    expect(lines(BELT_CSS, 'belt.css')).toEqual([]);
    expect(lines(OFFMAT_CSS, 'offmat.css')).toEqual([]);
  });
});

/**
 * Off the mat's colour tokens (tokens.css "Off the mat", SPEC §8), both
 * themes, read statically from tokens.css (light-dark / var / oklch, and the
 * translucent belt marks composited over what they sit on):
 *
 * - text: the belt's embroidery on its body (each of the five belts), a club
 *   block's start time on its fill, a session tab's icon on its fill — at
 *   least 4.5:1;
 * - marks: a taped stripe, the to-do, not-planned and half-done slots on each
 *   belt's bar — at least 3:1 (WCAG 1.4.11; review of section 3: the to-do
 *   slot read 2.91:1);
 * - shape: each belt's bar apart from its body, and its outline apart from the
 *   card (at least 1.5:1): a white belt on a light card and a black one on a
 *   dark card have only their edge line;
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
import { PROFILE_BELTS, type ProfileBelt } from '../src/shared/offmatEntry';
import { code } from './helpers/staticImports';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOKENS = readFileSync(join(ROOT, 'src/app/ui/tokens.css'), 'utf8');
const BELT_CSS = readFileSync(join(ROOT, 'src/app/screens/offmat/belt.css'), 'utf8');
const OFFMAT_CSS = readFileSync(join(ROOT, 'src/app/screens/offmat/offmat.css'), 'utf8');
type Theme = 'light' | 'dark';

function declaredIn(css: string, name: string): string | null {
  return new RegExp(`^\\s*${name}\\s*:\\s*([^;]+);`, 'm').exec(css)?.[1] ?? null;
}

/** The declarations of tokens.css's rule for one belt (`[data-belt='…']`). */
function beltRule(belt: ProfileBelt): string {
  const m = new RegExp(`\\[data-belt='${belt}'\\] \\{([^}]*)\\}`).exec(TOKENS);
  if (m === null) throw new Error(`tokens.css has no rule for the ${belt} belt`);
  return m[1] ?? '';
}

/** tokens.css without the belts' rules: what everything else on the page reads. */
const PAGE = TOKENS.replace(/\[data-belt='[a-z]+'\] \{[^}]*\}/g, '');

/** A token's text; inside a belt, the belt's own word first, then the page's. */
function tokenText(name: string, belt?: ProfileBelt): string {
  const own = belt === undefined ? null : declaredIn(beltRule(belt), name);
  const text = own ?? declaredIn(PAGE, name);
  if (text === null) throw new Error(`${name} is not declared in tokens.css`);
  return text;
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
function color(expr: string, theme: Theme, belt?: ProfileBelt): string {
  const v = expr.trim();
  const ref = /^var\((--[a-z0-9-]+)\)$/.exec(v);
  if (ref !== null) return color(tokenText(ref[1] ?? '', belt), theme, belt);
  const ld = /^light-dark\((.*)\)$/s.exec(v);
  if (ld !== null) {
    const [light, dark] = splitTop(ld[1] ?? '');
    return color((theme === 'light' ? light : dark) ?? '', theme, belt);
  }
  if (v === 'transparent') return 'rgba(0, 0, 0, 0)';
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

  it('text: a club start time, a session tab icon (>= 4.5:1)', () => {
    expect(ratio(t('--belt-tape'), t('--om-club-fill'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(t('--belt-tape'), t('--om-tab-fill'))).toBeGreaterThanOrEqual(4.5);
  });

  it('a session tab keeps its hairline on the dark card, whatever a belt’s own edge does', () => {
    const fill = t('--om-tab-fill');
    const edge = over(t('--om-tab-edge'), fill);
    if (theme === 'dark') expect(ratio(edge, fill)).toBeGreaterThanOrEqual(1.2);
    else expect(edge).toBe(over('rgba(0, 0, 0, 0)', fill));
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

describe.each(PROFILE_BELTS)('the %s belt', (belt) => {
  it.each(['light', 'dark'] as const)('reads in the %s theme', (theme) => {
    const t = (name: string) => color(`var(${name})`, theme, belt);
    const bodies = [t('--belt-body'), t('--belt-body-deep')];
    const bar = t('--belt-bar');
    const surface = t('--surface');
    for (const body of bodies) {
      // Text: the embroidery, on the cloth and on its stitching.
      expect(ratio(t('--belt-ink'), body), 'ink').toBeGreaterThanOrEqual(4.5);
      expect(
        ratio(t('--belt-ink'), over(t('--belt-stitch'), body)),
        'ink on a stitch',
      ).toBeGreaterThanOrEqual(4.5);
      // Shape: the bar on the cloth; the outline on the card (the edge is drawn over the cloth).
      expect(ratio(bar, body), 'bar').toBeGreaterThanOrEqual(1.5);
      expect(ratio(over(t('--belt-edge'), body), surface), 'outline').toBeGreaterThanOrEqual(1.5);
    }
    // Marks: a taped stripe, and the slots to do / not planned / half done.
    expect(ratio(t('--belt-tape'), bar), 'tape').toBeGreaterThanOrEqual(3);
    for (const slot of ['--belt-slot', '--belt-slot-off', '--belt-hatch']) {
      expect(ratio(over(t(slot), bar), bar), slot).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('the belts, told apart', () => {
  it('five cloths, each its own; the page has none: only DEFAULT_BELT says which one stands in', () => {
    for (const name of ['--belt-body', '--belt-body-deep']) {
      const cloths = PROFILE_BELTS.map((belt) => declaredIn(beltRule(belt), name));
      expect(cloths, name).not.toContain(null);
      expect(new Set(cloths).size, name).toBe(PROFILE_BELTS.length);
      expect(declaredIn(PAGE, name), name).toBeNull();
    }
  });

  it('only a black belt’s bar is red; the club blocks and the tabs keep the page’s bar', () => {
    for (const belt of PROFILE_BELTS) {
      expect(declaredIn(beltRule(belt), '--belt-bar') !== null, belt).toBe(belt === 'black');
      expect(beltRule(belt), belt).not.toMatch(/--om-/);
    }
    const red = parseCssColor(color('var(--belt-bar)', 'light', 'black'));
    if (red === null) throw new Error('unparsed colour');
    expect(red.r).toBeGreaterThan(2 * Math.max(red.g, red.b));
  });

  it('the edge line is drawn over the belt’s parts, which cover the belt itself', () => {
    const css = code(BELT_CSS, 'belt.css');
    expect(css).toMatch(/\.om-belt \{[^}]*position: relative;/);
    expect(css).not.toMatch(/\.om-belt \{[^}]*box-shadow/);
    expect(css).toMatch(
      /\.om-belt::after \{[^}]*position: absolute;[^}]*inset: 0;[^}]*box-shadow: inset 0 0 0 1px var\(--belt-edge\);/,
    );
  });
});

describe('the belt and the off-mat styles take their colours from tokens', () => {
  it('nothing on the page but a belt reads what each belt sets: there, it is only a stand-in', () => {
    const own = new Set(
      PROFILE_BELTS.flatMap((belt) =>
        [...beltRule(belt).matchAll(/^\s*(--belt-[a-z-]+)\s*:/gm)].map((m) => m[1] ?? ''),
      ),
    );
    expect(own.size).toBeGreaterThan(4);
    const read = [...code(OFFMAT_CSS, 'offmat.css').matchAll(/var\((--belt-[a-z-]+)\)/g)];
    expect(read.map((m) => m[1]).filter((name) => own.has(name ?? ''))).toEqual([]);
  });

  it('the picked week’s column wears its own fill (review s5)', () => {
    expect(code(OFFMAT_CSS, 'offmat.css')).toMatch(
      /\.om-chart__col \{\n {2}fill: var\(--om-col\);/,
    );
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

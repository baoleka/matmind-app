/**
 * F4 tests: design-system contract (tokens.css v3 "Lines & Stations":
 * light-dark() OKLCH tokens, three-way theme, reduced motion through the
 * duration tokens, every var(--x) used under src resolves — since P4-T8
 * deleted the v1 alias block, the src-wide proof that nothing dangles), the
 * surface steps, what a category hue may paint (a line, a stop, a bullet:
 * never text) and how full a mark is,
 * haptics, sync pill labels, and the toast entry-chunk guard (Toast.tsx must
 * stay off motion/react). Sheet v2 lives in tests/sheet.test.tsx.
 * Phase 3 (P3-T3): the grade row's --on-positive ink, --dur-tick under both
 * reduced-motion switches, the --rh-phase-color channel, confirm/complete haptics.
 * Phase 4 (P4-T1, phase4 spec §4.6 / §4.7): the text-size scale, the list-row
 * and layout tokens, hover states only under (hover: hover), the ≥ 840px rail,
 * the page crossfade and its reduced-motion pair, the --z-* layers, the three
 * copies of the theme background (RISK-9), the toast stack / exit / swipe CSS.
 * Plan audit (technique, round 3): the (hover: hover) guard is scanned in
 * every stylesheet under src, and the Technique / Review / Today hovers
 * (plan §1.4 "No :hover rules at all") are pinned.
 */
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HAPTIC_PATTERNS, haptic } from '../src/app/pwa/haptics';
import { CATEGORY_TONES, categoryToken } from '../src/app/ui/category';
import {
  contrastRatio,
  cssColorToLegacy,
  parseCssColor,
  relativeLuminance,
} from '../src/app/ui/color';
import { PageHeader } from '../src/app/ui/kit/PageHeader';
import { toastPopoverAction } from '../src/app/ui/kit/Toast';
import { TEXT_SCALE } from '../src/app/screens/settings/textSizeStore';
import { cascadedValue, type ElementModel } from './helpers/cssCascade';
import { displayMoments, displaySelectors, selectorOf } from './helpers/displayTier';
import { LEGACY_ALIASES } from './helpers/legacyAliases';
import { code } from './helpers/staticImports';
import { entryKind, listDir } from './helpers/walk';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = join(ROOT, 'src');
const TOKENS_CSS = readFileSync(join(SRC_DIR, 'app/ui/tokens.css'), 'utf8');
const FONTS_CSS = readFileSync(join(SRC_DIR, 'app/ui/fonts.css'), 'utf8');
const MAIN_TSX = readFileSync(join(SRC_DIR, 'app/main.tsx'), 'utf8');
const INDEX_HTML = readFileSync(join(ROOT, 'index.html'), 'utf8');
const VITE_CONFIG = readFileSync(join(ROOT, 'vite.config.ts'), 'utf8');
const FONT_FILE = join(ROOT, 'public/fonts/inter-latin-opsz.woff2');
const TOAST_TSX = readFileSync(join(SRC_DIR, 'app/ui/kit/Toast.tsx'), 'utf8');
const INBOX_CSS = readFileSync(join(SRC_DIR, 'app/screens/inbox/inbox.css'), 'utf8');
const REHEARSE_CSS = readFileSync(join(SRC_DIR, 'app/screens/rehearse/rehearse.css'), 'utf8');

/** Custom properties declared anywhere in tokens.css (`--name:` at line start). */
function definedTokens(css: string): Set<string> {
  const names = new Set<string>();
  for (const m of css.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)) names.add(m[1] ?? '');
  return names;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of listDir(dir)) {
    const full = join(dir, entry);
    const kind = entryKind(full);
    if (kind === null) continue;
    if (kind === 'dir') walk(full, out);
    else if (/\.(tsx?|css)$/.test(entry)) out.push(full);
  }
  return out;
}

const DEFINED = definedTokens(TOKENS_CSS);

// ─── Static token evaluator: tokens.css text → '#rrggbb' per theme ────────────
// Covers the forms tokens.css uses for colours: var() chains, light-dark(),
// color-mix(in oklab, X p%, Y) and oklch()/hex literals. No DOM, so the
// contrast of a fill/ink pair can be locked for BOTH themes in one run.

type Theme = 'light' | 'dark';

/** First `--name: value;` declaration (the :root block comes first). */
function tokenText(name: string): string {
  const m = new RegExp(`^\\s*${name}\\s*:\\s*([^;]+);`, 'm').exec(TOKENS_CSS);
  if (m === null) throw new Error(`${name} is not defined in tokens.css`);
  return m[1] ?? '';
}

function splitTopLevel(text: string): string[] {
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

/** sRGB hex → OKLab (Björn Ottosson's forward matrices). */
function toOklab(hex: string): [number, number, number] {
  const c = parseCssColor(hex);
  if (c === null) throw new Error(`unparsable ${hex}`);
  const lin = (v: number) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [lin(c.r), lin(c.g), lin(c.b)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** color-mix(in oklab, a t, b (1-t)) — a plain OKLab lerp, as CSS Color 5 defines it. */
function mixOklab(a: string, t: number, b: string): string {
  const A = toOklab(a);
  const B = toOklab(b);
  const mixed = A.map((v, i) => v * t + (B[i] ?? 0) * (1 - t));
  const hex = cssColorToLegacy(`oklab(${mixed[0]} ${mixed[1]} ${mixed[2]})`);
  if (hex === null) throw new Error('mix failed');
  return hex;
}

function themeColor(expr: string, theme: Theme): string {
  const value = expr.trim();
  const ref = /^var\((--[a-z0-9-]+)\)$/.exec(value);
  if (ref !== null) return themeColor(tokenText(ref[1] ?? ''), theme);
  const ld = /^light-dark\((.*)\)$/s.exec(value);
  if (ld !== null) {
    const [light, dark] = splitTopLevel(ld[1] ?? '');
    return themeColor((theme === 'light' ? light : dark) ?? '', theme);
  }
  const mix = /^color-mix\(in oklab,(.*)\)$/s.exec(value);
  if (mix !== null) {
    const [a, b] = splitTopLevel(mix[1] ?? '');
    const weighted = /^(.*?)\s+([\d.]+)%$/.exec(a ?? '');
    if (weighted === null || b === undefined) throw new Error(`unsupported mix: ${value}`);
    return mixOklab(
      themeColor(weighted[1] ?? '', theme),
      Number(weighted[2]) / 100,
      themeColor(b, theme),
    );
  }
  const hex = cssColorToLegacy(value);
  if (hex === null) throw new Error(`unsupported colour: ${value}`);
  return hex;
}

function contrast(fg: string, bg: string, theme: Theme): number {
  return contrastRatio(themeColor(fg, theme), themeColor(bg, theme)) ?? 0;
}

const THEMES: readonly Theme[] = ['light', 'dark'];
const SRS_STATUSES = ['new', 'learning', 'reviewing', 'mastered', 'due'] as const;
const CATEGORY_TOKENS = [
  '--cat-sweep',
  '--cat-pass',
  '--cat-submission',
  '--cat-transition',
  '--cat-escape',
  '--cat-takedown',
  '--cat-other',
  '--cat-position',
] as const;

describe('tokens.css v3 — Lines & Stations', () => {
  const expectDefined = (name: string) => {
    expect(DEFINED.has(name), `${name} must be defined in tokens.css`).toBe(true);
  };

  it('defines the surface, text-tier and accent tokens', () => {
    for (const name of [
      '--bg',
      '--surface',
      '--elevated',
      '--overlay',
      '--ground',
      '--raise',
      '--card',
      '--card-raise',
      '--pop',
      '--pop-raise',
      '--map',
      '--border',
      '--border-strong',
      '--outline',
      '--scrim',
      '--text-1',
      '--text-2',
      '--text-3',
      '--on-ink',
      '--accent',
      '--accent-vivid',
      '--accent-text',
      '--on-accent',
      '--accent-tint',
      '--plate',
      '--on-plate',
      '--on-plate-2',
      '--track-done',
      '--track-rest',
      '--positive',
      '--warning',
      '--danger',
      '--info',
    ]) {
      expectDefined(name);
    }
  });

  it('defines every mastery token: the ink of a mark, and how FULL it is (0 → 100 %)', () => {
    for (const status of SRS_STATUSES) expectDefined(`--m-${status}`);
    const levels = [0, 1, 2, 3].map((step) => tokenText(`--level-${step}`).trim());
    expect(levels[0]).toBe('0%');
    expect(levels[3]).toBe('100%');
    const heights = levels.map((level) => Number(/^(\d+)%$/.exec(level)?.[1]));
    for (let i = 1; i < heights.length; i += 1) {
      // A step of the fill is at least a quarter of the mark: told apart at 10 px.
      expect((heights[i] ?? 0) - (heights[i - 1] ?? 0), `level ${i}`).toBeGreaterThanOrEqual(25);
    }
  });

  it('defines every category token (Okabe-Ito) plus the neutral position + the ink on a hue', () => {
    for (const cat of [
      'sweep',
      'pass',
      'submission',
      'transition',
      'escape',
      'takedown',
      'other',
      'position',
    ]) {
      expectDefined(`--cat-${cat}`);
    }
    expectDefined('--on-cat');
  });

  it('is a one-block light-dark() system with the data-theme override selectors', () => {
    expect(TOKENS_CSS).toContain('color-scheme: light dark');
    expect(TOKENS_CSS).toContain('light-dark(');
    expect(TOKENS_CSS).toMatch(/:root\[data-theme=['"]dark['"]\]\s*\{\s*color-scheme: dark/);
    expect(TOKENS_CSS).toMatch(/:root\[data-theme=['"]light['"]\]\s*\{\s*color-scheme: light/);
    // No duplicated palette block for light mode.
    expect(TOKENS_CSS).not.toContain('prefers-color-scheme: light');
  });

  it('honours reduced motion through the duration tokens, never a 0.01ms blanket', () => {
    expect(TOKENS_CSS).not.toContain('0.01ms');
    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(TOKENS_CSS);
    expect(reduced).not.toBeNull();
    const block = reduced?.[1] ?? '';
    for (const dur of ['--dur-instant', '--dur-fast', '--dur-base', '--dur-slow']) {
      expect(block).toContain(`${dur}: 0ms`);
    }
    expect(block).toContain('--dur-sheet: 150ms');
    // The spinner keeps rotating: its class is never touched by the media query.
    expect(block).not.toContain('k-spinner');
  });

  it('the countdown tick (--dur-tick) collapses under BOTH reduced-motion switches, with no late default', () => {
    const media = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(
      TOKENS_CSS,
    )?.[1];
    const toggle = /:root\[data-reduced-motion\]\s*\{([^}]*)\}/.exec(TOKENS_CSS)?.[1];
    expect(media).toContain('--dur-tick: 0ms');
    expect(toggle).toContain('--dur-tick: 0ms');
    expectDefined('--dur-tick');
    // Exactly those two declarations: a :root default (read as var(--dur-tick, 1000ms)
    // instead) placed after the media query would override it at equal specificity.
    expect(TOKENS_CSS.match(/^\s*--dur-tick\s*:/gm)).toHaveLength(2);
  });

  it('declares the Phase 3 channels screens read: --rh-phase-color falls back to the accent', () => {
    expectDefined('--rh-phase-color');
    for (const theme of THEMES) {
      expect(themeColor('var(--rh-phase-color)', theme)).toBe(themeColor('var(--accent)', theme));
    }
  });

  it('uses a rem type scale and the v2 layout/motion tokens', () => {
    for (const [name, value] of [
      ['--fs-caption', '0.75rem'],
      ['--fs-small', '0.8125rem'],
      ['--fs-ui', '0.9375rem'],
      ['--fs-body', '1rem'],
      ['--fs-title', '1.125rem'],
      ['--fs-heading', '1.375rem'],
      ['--fs-display', '1.75rem'],
      ['--fs-numeral', '2.75rem'],
      ['--fs-countdown', 'clamp(72px, 22vw, 128px)'],
      ['--tabbar-h', '64px'],
      ['--touch', '48px'],
      ['--row-h', '56px'],
      ['--r-lg', '24px'],
      ['--dur-base', '220ms'],
    ]) {
      expect(TOKENS_CSS).toContain(`${name}: ${value}`);
    }
    expect(TOKENS_CSS).toContain('env(safe-area-inset-bottom');
    expect(TOKENS_CSS).toMatch(/--font-sans:\s*'Inter Variable'/);
  });

  it('keeps the accent rare: tabs, the capture stop, buttons and links are ink; the focus ring is --outline', () => {
    expect(TOKENS_CSS).toMatch(/\.k-tab--active\s*\{[^}]*color: var\(--text-1\)/);
    expect(TOKENS_CSS).toMatch(/\.k-chip__count\s*\{[^}]*background: var\(--overlay\)/);
    expect(TOKENS_CSS).not.toMatch(/\.k-chip__count\s*\{[^}]*var\(--(?:danger|accent)/);
    expect(TOKENS_CSS).toMatch(/:focus-visible\s*\{[^}]*outline: 2px solid var\(--outline\)/);
    // The accent says "needs you now" (due): an action is ink, filled or not.
    for (const selector of ['.k-fab', '.k-btn--primary']) {
      const rule = ruleOf(TOKENS_CODE, selector);
      expect(rule, selector).toContain('background: var(--text-1);');
      expect(rule, selector).toContain('color: var(--on-ink);');
    }
    expect(ruleOf(TOKENS_CODE, '.k-link')).toContain('color: var(--text-1);');
    for (const theme of THEMES) {
      expect(contrast('var(--on-ink)', 'var(--text-1)', theme), theme).toBeGreaterThanOrEqual(7);
    }
  });
});

describe('token contrast in BOTH themes (fills are always paired with a same-theme ink)', () => {
  it('evaluates the forms tokens.css uses (sanity of the static evaluator)', () => {
    expect(themeColor('var(--bg)', 'dark')).toBe('#0a111e');
    expect(themeColor('var(--bg)', 'light')).toBe('#eff1f4');
    expect(themeColor('var(--m-mastered)', 'dark')).toBe(themeColor('var(--text-1)', 'dark'));
    expect(themeColor('var(--m-mastered)', 'light')).toBe(themeColor('var(--text-1)', 'light'));
    // 50/50 of black and white in OKLab is mid grey.
    expect(themeColor('color-mix(in oklab, #000 50%, #fff)', 'dark')).toMatch(
      /^#6[0-9a-f]6[0-9a-f]6[0-9a-f]$/,
    );
  });

  it('toggle: the knob reads at 3:1 on its track in both states (WCAG 1.4.11)', () => {
    const onKnob = /\.k-toggle--on \.k-toggle__knob\s*\{[^}]*?background:\s*([^;]+);/.exec(
      TOKENS_CSS,
    )?.[1];
    const offKnob = /\.k-toggle__knob\s*\{[^}]*?background:\s*([^;]+);/.exec(TOKENS_CSS)?.[1];
    expect(onKnob).toBeDefined();
    expect(offKnob).toBeDefined();
    const track = (selector: string): string =>
      /(?:^|\s)background: ([^;]+);/.exec(ruleOf(TOKENS_CODE, selector))?.[1] ?? '';
    const onTrack = track('.k-toggle--on');
    const offTrack = track('.k-toggle');
    expect(onTrack).toBe('var(--positive)');
    for (const theme of THEMES) {
      expect(contrast(onKnob ?? '', onTrack, theme), `${theme} on`).toBeGreaterThanOrEqual(3);
      expect(contrast(offKnob ?? '', offTrack, theme), `${theme} off`).toBeGreaterThanOrEqual(3);
    }
  });

  it('grade row: the Easy fill (--positive) carries --on-positive at 4.5:1 in both themes', () => {
    for (const theme of THEMES) {
      expect(
        contrast('var(--on-positive)', 'var(--positive)', theme),
        `${theme} --on-positive on --positive`,
      ).toBeGreaterThanOrEqual(4.5);
    }
    // Why the fallback token exists: --on-accent misses AA on the dark fill.
    expect(contrast('var(--on-accent)', 'var(--positive)', 'dark')).toBeLessThan(4.5);
  });

  it('semantic text on its 14% tint (badges, danger button) and on --bg is AA', () => {
    for (const theme of THEMES) {
      for (const token of ['--positive', '--warning', '--info', '--danger'] as const) {
        const tint = `color-mix(in oklab, var(${token}) 14%, var(--surface))`;
        expect(
          contrast(`var(${token})`, tint, theme),
          `${theme} ${token} on tint`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrast(`var(${token})`, 'var(--bg)', theme),
          `${theme} ${token} on bg`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

// ─── Follow-up B5: the four rehearse phase colours ────────────────────────────

/** Machado et al. 2009, severity 1.0, on linear sRGB: what a dichromat sees. */
const CVD: Readonly<Record<'normal' | 'protan' | 'deutan', readonly (readonly number[])[]>> = {
  normal: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
};

/** A '#rrggbb' as a dichromat sees it (simulated), back to '#rrggbb'. */
function simulate(hex: string, kind: keyof typeof CVD): string {
  const c = parseCssColor(hex);
  if (c === null) throw new Error(`unparsable ${hex}`);
  const lin = [c.r, c.g, c.b].map((v) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  const out = CVD[kind].map((row) =>
    Math.min(
      1,
      Math.max(
        0,
        row.reduce((sum, k, i) => sum + k * (lin[i] ?? 0), 0),
      ),
    ),
  );
  const enc = (x: number): string => {
    const v = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
    return Math.round(v * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${out.map(enc).join('')}`;
}

/** OKLab distance × 100 (≈ ΔE; 2 is a just-noticeable difference). */
function deltaE(a: string, b: string): number {
  const A = toOklab(a);
  const B = toOklab(b);
  return 100 * Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]);
}

describe('rehearse phase colours (follow-up B5): four distinct, colour-blind-safe tokens', () => {
  const PHASE_TOKENS = ['--phase-cyan', '--phase-green', '--phase-red', '--phase-yellow'] as const;

  it('are declared per theme with light-dark() OKLCH values', () => {
    for (const name of PHASE_TOKENS) {
      expect(DEFINED.has(name), name).toBe(true);
      expect(tokenText(name)).toMatch(/^light-dark\(oklch\([^)]*\), oklch\([^)]*\)\)$/);
    }
  });

  it('each clears 3:1 against the 6 px ring track (--elevated) and the page (--bg), both themes', () => {
    for (const theme of THEMES) {
      for (const name of PHASE_TOKENS) {
        for (const bg of ['var(--elevated)', 'var(--bg)', 'var(--surface)']) {
          expect(
            contrast(`var(${name})`, bg, theme),
            `${name} on ${bg} (${theme})`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it('every pair stays apart for normal, protan and deutan vision, in both themes', () => {
    const floor = { normal: 12, protan: 8, deutan: 8 } as const;
    for (const theme of THEMES) {
      const hexes = PHASE_TOKENS.map((name) => themeColor(`var(${name})`, theme));
      for (const kind of ['normal', 'protan', 'deutan'] as const) {
        const seen = hexes.map((hex) => simulate(hex, kind));
        for (let i = 0; i < seen.length; i += 1) {
          for (let j = i + 1; j < seen.length; j += 1) {
            const d = deltaE(seen[i] ?? '', seen[j] ?? '');
            expect(
              d,
              `${PHASE_TOKENS[i]} vs ${PHASE_TOKENS[j]}, ${kind}, ${theme}`,
            ).toBeGreaterThanOrEqual(floor[kind]);
          }
        }
      }
    }
  });

  it('B22: on a selected (inverted) chip the dot is ringed in the chip’s own ink — an outline, never a box-shadow', () => {
    // A selected chip is --text-1 with --on-ink: the page-theme phase colour
    // then sits on the opposite luminance (the dark theme's yellow on the
    // near-white fill, the light theme's blue on the near-black one).
    const chip = ruleOf(TOKENS_CODE, '.k-chip--selected');
    const fill = /(?:^|\s)background: ([^;]+);/.exec(chip)?.[1] ?? '';
    const ink = /(?:^|\s)color: ([^;]+);/.exec(chip)?.[1] ?? '';
    expect([fill, ink]).toEqual(['var(--text-1)', 'var(--on-ink)']);
    for (const theme of THEMES) {
      const under3 = PHASE_TOKENS.filter((name) => contrast(`var(${name})`, fill, theme) < 3);
      expect(under3.length, `${theme}: the defect`).toBeGreaterThan(0);
    }
    // The ring: the chip's ink (currentColor) as an outline around the dot.
    const css = code(REHEARSE_CSS, 'rehearse.css');
    const ring = ruleOf(css, '.k-chip--selected .rh-dot');
    expect(ring).toMatch(/(?:^|\s)outline: [\d.]+px solid currentColor;/);
    expect(ring).not.toContain('box-shadow');
    for (const theme of THEMES) {
      // The ring reads on the chip's fill (non-text 3:1)…
      expect(contrast(ink, fill, theme), `${theme} ring on the fill`).toBeGreaterThanOrEqual(3);
      // …and every phase colour reads inside it.
      for (const name of PHASE_TOKENS) {
        expect(
          contrast(`var(${name})`, ink, theme),
          `${theme} ${name} in the ring`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
    // An unselected chip needs none: every phase colour reads on its --elevated fill.
    expect(css).not.toMatch(/\n\.rh-dot \{[^}]*outline/);
  });

  it('the defect it fixed: the old cyan borrowed --cat-pass; the new cyan and red read true', () => {
    // The old cyan WAS --cat-pass, then an amber twin of --warning (ΔE 2.4 light
    // / 5.4 dark). --cat-pass has since moved off the warning amber itself
    // (category block below); the phases never borrow a category again.
    expect(tokenText('--phase-cyan')).not.toContain('--cat-');
    // The new cyan reads blue (OKLCH hue in the Okabe-Ito sky-blue band), the red reads red.
    expect(tokenText('--phase-cyan')).toMatch(/oklch\(0\.\d+ 0\.\d+ 2[34]\d\)/);
    expect(tokenText('--phase-red')).toMatch(/oklch\(0\.\d+ 0\.\d+ 3\d\)/);
  });
});

// ─── Plan §3.1: the category palette, simulated (plan-audit round 1) ─────────

describe('category colours (plan §3.1): Okabe-Ito, spread in lightness, colour-blind-safe', () => {
  /** The seven hued categories (--cat-position is the neutral, not a hue). */
  const HUED = [
    '--cat-sweep',
    '--cat-pass',
    '--cat-submission',
    '--cat-transition',
    '--cat-escape',
    '--cat-takedown',
    '--cat-other',
  ] as const;
  /**
   * Pairwise ΔE floors, the same in both themes (the rehearse floors): a hue
   * is a line or a stop now, never text, so light needs 3:1 and not 4.5:1,
   * which gives back the lightness room dichromats rely on. Every category
   * also carries its glyph (TYPE_GLYPHS) as the second channel. SPEC §8.
   */
  const FLOOR: Readonly<Record<keyof typeof CVD, number>> = { normal: 12, protan: 8, deutan: 8 };
  const lightness = (token: string, theme: Theme): number =>
    toOklab(themeColor(`var(${token})`, theme))[0];

  it('are declared per theme with light-dark() OKLCH values', () => {
    for (const name of HUED) {
      expect(tokenText(name)).toMatch(/^light-dark\(oklch\([^)]*\), oklch\([^)]*\)\)$/);
    }
  });

  it('every pair stays apart for normal, protan and deutan vision, in both themes', () => {
    for (const theme of THEMES) {
      const hexes = HUED.map((name) => themeColor(`var(${name})`, theme));
      for (const kind of ['normal', 'protan', 'deutan'] as const) {
        const seen = hexes.map((hex) => simulate(hex, kind));
        for (let i = 0; i < seen.length; i += 1) {
          for (let j = i + 1; j < seen.length; j += 1) {
            expect(
              deltaE(seen[i] ?? '', seen[j] ?? ''),
              `${HUED[i]} vs ${HUED[j]}, ${kind}, ${theme}`,
            ).toBeGreaterThanOrEqual(FLOOR[kind]);
          }
        }
      }
    }
  });

  it('keeps a lightness spread with Okabe-Ito order: sky blue light, blue + vermillion darker', () => {
    for (const theme of THEMES) {
      const Ls = HUED.map((name) => lightness(name, theme));
      // The defect: one shared L per theme (spread 0.02) left dichromats hue alone.
      expect(Math.max(...Ls) - Math.min(...Ls), theme).toBeGreaterThanOrEqual(0.15);
      const dark = Math.max(
        lightness('--cat-takedown', theme),
        lightness('--cat-submission', theme),
      );
      expect(lightness('--cat-sweep', theme) - dark, theme).toBeGreaterThanOrEqual(0.04);
    }
    // Yellow leads in dark; on white it cannot reach 3:1, so light draws it as
    // a brown line, the darkest of the seven.
    const others = HUED.filter((name) => name !== '--cat-other');
    expect(lightness('--cat-other', 'dark')).toBeGreaterThan(
      Math.max(...others.map((name) => lightness(name, 'dark'))),
    );
    expect(lightness('--cat-other', 'light')).toBeLessThan(
      Math.min(...others.map((name) => lightness(name, 'light'))),
    );
  });

  it('a submission never reads as due: the vermillion stays off the due red', () => {
    for (const theme of THEMES) {
      const submission = themeColor('var(--cat-submission)', theme);
      const due = themeColor('var(--m-due)', theme);
      for (const kind of ['normal', 'protan', 'deutan'] as const) {
        expect(
          deltaE(simulate(submission, kind), simulate(due, kind)),
          `${kind}, ${theme}`,
        ).toBeGreaterThanOrEqual(kind === 'normal' ? 10 : 7);
      }
    }
  });

  it('a hue is a line, a stop or a bullet: ≥ 3:1 wherever one is drawn, its glyph ≥ 3:1 on it', () => {
    for (const theme of THEMES) {
      for (const token of CATEGORY_TOKENS) {
        for (const ground of ['var(--map)', 'var(--bg)', 'var(--surface)']) {
          expect(
            contrast(`var(${token})`, ground, theme),
            `${theme} ${token} on ${ground}`,
          ).toBeGreaterThanOrEqual(3);
        }
        expect(
          contrast('var(--on-cat)', `var(${token})`, theme),
          `${theme} glyph on ${token}`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('a hue is NEVER text: no rule under src reads a --cat-* token (or --tone, --hue) as its ink', () => {
    // `color` is also what currentColor paints: an icon draws with it (no text in one).
    const DRAWN = [/ svg$/];
    const offenders: string[] = [];
    let scanned = 0;
    for (const [path, css] of SRC_CSS) {
      for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const ink = /(?:^|[;\s])color\s*:\s*([^;]+)/.exec(rule[2] ?? '')?.[1] ?? '';
        if (ink !== '') scanned += 1;
        if (!/var\(--(?:cat-|tone\)|hue\))/.test(ink)) continue;
        const selectors = (rule[1] ?? '').split(',').map((one) => one.trim());
        if (selectors.every((one) => DRAWN.some((drawn) => drawn.test(one)))) continue;
        offenders.push(`${path}: ${selectors.join(', ')} { color: ${ink.trim()} }`);
      }
    }
    expect(offenders).toEqual([]);
    expect(scanned).toBeGreaterThan(200); // not vacuous
    // Nor inline, from a component.
    const inline = walk(SRC_DIR).filter(
      (file) =>
        file.endsWith('.tsx') && /\bcolor: `?['"]?var\(--cat-/.test(readFileSync(file, 'utf8')),
    );
    expect(inline.map((file) => file.slice(ROOT.length + 1))).toEqual([]);
  });

  it('the amber pass never doubles as the warning amber (learning, Hard, update)', () => {
    for (const theme of THEMES) {
      const pass = themeColor('var(--cat-pass)', theme);
      const warning = themeColor('var(--warning)', theme);
      for (const kind of ['normal', 'protan', 'deutan'] as const) {
        expect(
          deltaE(simulate(pass, kind), simulate(warning, kind)),
          `${kind}, ${theme}`,
        ).toBeGreaterThanOrEqual(12);
      }
    }
  });

  it('the map writes on its fills: the glyph on a stop, the name on a station, at every level', () => {
    const css = SRC_CSS.get('src/app/screens/graph/graph.css') ?? '';
    const value = (selector: string, prop: string): string =>
      new RegExp(`(?:^|[\\s;])${prop}: ([^;]+);`).exec(ruleOf(css, selector))?.[1] ?? '';
    // A technique fills with its own colour: 45 % until it is mastered, then solid.
    const part = value('.n-disc', 'background-color');
    expect(part).toBe('color-mix(in oklab, var(--hue) 45%, var(--station))');
    expect(value('.n-disc', 'color')).toBe('var(--text-1)');
    const stop: ElementModel = { tag: 'button', classes: ['n-stop', 'm-3'] };
    const mastered: ElementModel = { tag: 'span', classes: ['n-disc'], parent: stop };
    expect(cascadedValue(css, 'background-color', mastered)).toBe('var(--hue)');
    expect(cascadedValue(css, 'color', mastered)).toBe('var(--on-cat)');
    // A position fills with ink: its name stands on it.
    const filled = value('.n-station-shape', 'background-color');
    expect(filled).toBe(
      'color-mix(in oklab, var(--text-1) calc(var(--dim) * 22%), var(--station))',
    );
    const station = filled.replace('calc(var(--dim) * 22%)', '22%');
    for (const theme of THEMES) {
      for (const name of HUED) {
        for (const fill of ['var(--station)', part.replace('var(--hue)', `var(${name})`)]) {
          expect(
            contrast('var(--text-1)', fill, theme),
            `glyph on ${name}, ${fill} (${theme})`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
      // In the pill, at any fill; beside it, on the map itself; on an open one, which is all ink.
      for (const fill of ['var(--station)', station, 'var(--map)']) {
        expect(contrast('var(--text-1)', fill, theme), `${theme} name`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast('var(--on-ink)', 'var(--text-1)', theme)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('surface steps, category chips and the A-game badge (completeness review fixes)', () => {
  const SURFACE_STEPS = ['--bg', '--surface', '--elevated', '--overlay'] as const;
  const TEXT_TIERS = ['--text-1', '--text-2', '--text-3'] as const;
  const luminance = (token: string, theme: Theme): number => {
    const rgba = parseCssColor(themeColor(`var(${token})`, theme));
    if (rgba === null) throw new Error(`${token} did not resolve`);
    return relativeLuminance(rgba);
  };

  it('surface → elevated → overlay stay delineated in both themes', () => {
    // Light is the fix under test (elevated used to equal the surface, overlay
    // sat 1.04:1 away): EVERY step ≥ 1.1:1 (overlay L .93 — at .935 the
    // elevated→overlay step was 1.095), two steps ≥ 1.2:1.
    expect(contrast('var(--surface)', 'var(--elevated)', 'light')).toBeGreaterThanOrEqual(1.1);
    expect(contrast('var(--surface)', 'var(--overlay)', 'light')).toBeGreaterThanOrEqual(1.2);
    expect(contrast('var(--elevated)', 'var(--overlay)', 'light')).toBeGreaterThanOrEqual(1.1);
    // Dark keeps the plan's L .20/.24/.28 steps untouched (1.10 / 1.24 / 1.13).
    expect(contrast('var(--surface)', 'var(--elevated)', 'dark')).toBeGreaterThanOrEqual(1.09);
    expect(contrast('var(--surface)', 'var(--overlay)', 'dark')).toBeGreaterThanOrEqual(1.2);
    expect(contrast('var(--elevated)', 'var(--overlay)', 'dark')).toBeGreaterThanOrEqual(1.1);
  });

  it('a box a screen draws keeps its buttons in sight: they stand one step above it, tinted or not', () => {
    // Off the surface tokens for once: the step is mixed from the box itself,
    // so it follows a tint. (Buttons used to take the box's own fill: "Check
    // again" and "Undo" were bare words in their grey boxes.)
    const raised = /\.k-box > \*,\n\.k-callout > \* \{[^}]*--raise: ([^;]+);/.exec(
      TOKENS_CODE,
    )?.[1];
    expect(raised).toBe('color-mix(in oklab, var(--step) 8%, var(--box))');
    const tint = (tone: string, pct: number): string =>
      `color-mix(in oklab, var(--${tone}) ${pct}%, var(--surface))`;
    const boxes = [
      ...['var(--surface)', 'var(--elevated)', 'var(--overlay)', 'var(--bg)'],
      ...[tint('info', 12), tint('warning', 14), tint('danger', 12), tint('positive', 14)],
    ];
    for (const theme of THEMES) {
      for (const box of boxes) {
        const fill = (raised ?? '').replace('var(--box)', box);
        expect(contrast(fill, box, theme), `${theme} on ${box}`).toBeGreaterThanOrEqual(1.09);
        expect(
          contrast('var(--text-1)', fill, theme),
          `${theme} a button's words on ${box}`,
        ).toBeGreaterThanOrEqual(7);
      }
    }
  });

  it('light keeps a white surface and steps DARKER for elevated/overlay (M3 container tones); dark climbs', () => {
    expect(themeColor('var(--surface)', 'light')).toBe('#ffffff');
    expect(luminance('--elevated', 'light')).toBeLessThan(luminance('--surface', 'light'));
    expect(luminance('--overlay', 'light')).toBeLessThan(luminance('--elevated', 'light'));
    expect(luminance('--surface', 'dark')).toBeGreaterThan(luminance('--bg', 'dark'));
    expect(luminance('--elevated', 'dark')).toBeGreaterThan(luminance('--surface', 'dark'));
    expect(luminance('--overlay', 'dark')).toBeGreaterThan(luminance('--elevated', 'dark'));
  });

  it('every text tier reads at 4.5:1 on every surface step, both themes', () => {
    for (const theme of THEMES) {
      for (const step of SURFACE_STEPS) {
        for (const tier of TEXT_TIERS) {
          expect(
            contrast(`var(${tier})`, `var(${step})`, theme),
            `${theme} ${tier} on ${step}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('the focus ring (--outline) clears 3:1 on every surface step, both themes', () => {
    // A thin ring stands on this alone — e.g. the 1px revealed-step ring (A8).
    for (const theme of THEMES) {
      for (const step of SURFACE_STEPS) {
        expect(
          contrast('var(--outline)', `var(${step})`, theme),
          `${theme} --outline on ${step}`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('segmented control: the selected pill reads on its track in both themes', () => {
    const track = /\.k-seg\s*\{[^}]*?background:\s*([^;]+);/.exec(TOKENS_CSS)?.[1];
    const pill = /\.k-seg__opt--on\s*\{[^}]*?background:\s*([^;]+);/.exec(TOKENS_CSS)?.[1];
    expect(track).toBeDefined();
    expect(pill).toBeDefined();
    for (const theme of THEMES) {
      expect(contrast(pill ?? '', track ?? '', theme), `${theme} seg`).toBeGreaterThanOrEqual(1.1);
    }
  });

  it('categoryToken: position kinds share the neutral, unknown and prototype names fall back to other', () => {
    expect(categoryToken('guard')).toBe('--cat-position');
    expect(categoryToken('top')).toBe('--cat-position');
    expect(categoryToken('bottom')).toBe('--cat-position');
    expect(categoryToken('sweep')).toBe('--cat-sweep');
    expect(categoryToken('submission')).toBe('--cat-submission');
    expect(categoryToken('weird-new-type')).toBe('--cat-other');
    expect(categoryToken('toString')).toBe('--cat-other');
  });

  it('a mark is drawn at ≥ 3:1 on every surface step; the word beside it reads at 4.5:1', () => {
    for (const theme of THEMES) {
      expect(
        contrast('var(--warning)', 'var(--surface)', theme),
        `${theme} warning`,
      ).toBeGreaterThanOrEqual(4.5);
      for (const step of SURFACE_STEPS) {
        for (const status of SRS_STATUSES) {
          expect(
            contrast(`var(--m-${status})`, `var(${step})`, theme),
            `${theme} --m-${status} on ${step}`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
      // Due is the one mark in colour; its word is the accent TEXT.
      for (const status of SRS_STATUSES.filter((one) => one !== 'due')) {
        expect(
          contrast(`var(--m-${status})`, 'var(--surface)', theme),
          `${theme} --m-${status} word`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(ruleOf(TOKENS_CODE, '.k-mastery--due .k-mastery__label')).toContain(
      'color: var(--accent-text);',
    );
  });

  it('accent as small text is --accent-text: the fill accent misses AA on the dark surface', () => {
    expect(contrast('var(--accent)', 'var(--surface)', 'dark')).toBeLessThan(4.5);
    for (const theme of THEMES) {
      expect(contrast('var(--accent-text)', 'var(--surface)', theme)).toBeGreaterThanOrEqual(4.5);
    }
    // No rule under src writes words in the fill accent.
    const inks = [...SRC_CSS].flatMap(([path, css]) =>
      [...css.matchAll(/(?:^|[;{\s])color\s*:\s*var\(--accent(?:-vivid)?\)/g)].map(() => path),
    );
    expect(inks).toEqual([]);
    // On the accent's own tint too (3.98:1 light / 3.34:1 dark with --accent).
    expect(contrast('var(--accent-text)', 'var(--accent-tint)', 'light')).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrast('var(--accent-text)', 'var(--accent-tint)', 'dark')).toBeGreaterThanOrEqual(
      4.5,
    );
  });

  it('Inbox: what an entry adds reads on its green ground, and one left out is never dimmed', () => {
    const rule = (selector: string): string => ruleOf(INBOX_CSS, selector);
    const value = (selector: string, name: string): string =>
      new RegExp(`(?:^|\\s)${name}: ([^;]+);`).exec(rule(selector))?.[1] ?? '';
    const added = value('.ib-diff__part--added', '--ground');
    expect(added).toBe('color-mix(in oklab, var(--positive) 14%, var(--surface))');
    const tag = value('.ib-diff__part--added > .ib-diff__tag', 'color');
    expect(tag).toBe('var(--positive)');
    for (const theme of THEMES) {
      for (const ink of ['var(--text-1)', 'var(--text-2)', tag]) {
        expect(contrast(ink, added, theme), `${theme} ${ink} on added`).toBeGreaterThanOrEqual(4.5);
      }
    }
    // Its state is a word and an icon in the head (entryHead): no bar on the
    // edge, no fade (owner decision).
    expect(INBOX_CSS).not.toMatch(/opacity|box-shadow/);
  });

  it('Find duplicates (§7, §8): the question tint, the cards and the lines read in both themes', () => {
    const css = readFileSync(join(SRC_DIR, 'app/screens/dedup/deck.css'), 'utf8');
    const prop = (selector: string, name: string): string =>
      new RegExp(`\\n${selector.replace(/[.]/g, '\\.')} \\{[^}]*\\n  ${name}: ([^;]+);`).exec(
        css,
      )?.[1] ?? '';
    // The open question wears the Inbox question's tint (the kit Callout's info
    // ground), no side bar; the rest are cards of the sheet they stand on.
    const askBg = prop('.dk-item--ask', '--box');
    expect(askBg).toBe('color-mix(in oklab, var(--info) 12%, var(--surface))');
    expect(css).not.toContain('inset 3px 0 0');
    // Kit boxes: painted one step up, and their buttons one step above that.
    const sheet = readFileSync(join(SRC_DIR, 'app/screens/dedup/DeckCheckSheet.tsx'), 'utf8');
    for (const box of ['dk-item', 'dk-item dk-item--ask', 'dk-note']) {
      expect(sheet, box).toContain(`<div className="k-box ${box}">`);
      expect(sheet, box).not.toContain(`<div className="${box}">`);
    }
    // Lines inside a question are --text-1 (the reason, the why, an error).
    for (const selector of ['.dk-item__reason', '.dk-item__why', '.dk-item__error']) {
      expect(prop(selector, 'color'), selector).toBe('var(--text-1)');
    }
    for (const theme of THEMES) {
      // A card is --surface on the page, --elevated in a sheet.
      for (const bg of [askBg, 'var(--surface)', 'var(--elevated)', 'var(--overlay)']) {
        for (const ink of ['var(--text-1)', 'var(--text-2)']) {
          expect(contrast(ink, bg, theme), `${theme} ${ink} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      // The error icon beside its words: a non-text 3:1 on every background.
      for (const bg of [askBg, 'var(--surface)', 'var(--elevated)']) {
        expect(
          contrast('var(--danger)', bg, theme),
          `${theme} danger on ${bg}`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('Dedup check (§3, §8): the question, the repeat lines and the covered lines read in both themes', () => {
    const css = readFileSync(join(SRC_DIR, 'app/screens/dedup/dedup.css'), 'utf8');
    const prop = (selector: string, name: string): string =>
      new RegExp(`\\n${selector.replace(/[.]/g, '\\.')} \\{[^}]*\\n  ${name}: ([^;]+);`).exec(
        css,
      )?.[1] ?? '';
    // A question is the entry's own card, on the tint Find duplicates uses.
    const askBg = /\n\.ib-entry--ask \{[^}]*\n {2}--box: ([^;]+);/.exec(INBOX_CSS)?.[1] ?? '';
    const warnBg = prop('.dd-repeat--warning', '--box');
    expect(askBg).toBe('color-mix(in oklab, var(--info) 12%, var(--surface))');
    expect(css).not.toContain('inset 3px 0 0');
    expect(warnBg).toBe('color-mix(in oklab, var(--warning) 14%, var(--surface))');
    // "Add to it instead" on the warning tint is a secondary button: it has a
    // ground of its own there, a ghost would be words on a tint.
    expect(readFileSync(join(SRC_DIR, 'app/screens/dedup/DedupParts.tsx'), 'utf8')).toMatch(
      /<Button variant="secondary" onClick=\{action\.onClick\}>/,
    );
    const parts = readFileSync(join(SRC_DIR, 'app/screens/dedup/DedupParts.tsx'), 'utf8');
    expect(parts).toContain('`k-box dd-repeat dd-repeat--${tone}`');
    expect(readFileSync(join(SRC_DIR, 'app/screens/inbox/EntryCard.tsx'), 'utf8')).toContain(
      "'ib-entry ib-entry--ask k-box'",
    );
    for (const theme of THEMES) {
      // Text at full contrast on every tint (the question, its reason, the lines).
      for (const bg of [askBg, warnBg, 'var(--elevated)', 'var(--surface)']) {
        expect(
          contrast('var(--text-1)', bg, theme),
          `${theme} text-1 on ${bg}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      // The covered lines and the comparison's meta lines.
      for (const bg of ['var(--elevated)', 'var(--surface)']) {
        expect(
          contrast('var(--text-2)', bg, theme),
          `${theme} text-2 on ${bg}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      // Non-text marks ≥ 3:1: the question's icon on its tint, the warning icon
      // on its tint, the neutral line's icon on --elevated.
      expect(contrast('var(--info)', askBg, theme), `${theme} info icon`).toBeGreaterThanOrEqual(3);
      expect(
        contrast('var(--warning)', warnBg, theme),
        `${theme} warning icon`,
      ).toBeGreaterThanOrEqual(3);
      expect(contrast('var(--text-2)', 'var(--elevated)', theme)).toBeGreaterThanOrEqual(3);
    }
  });

  it('A-game star badge is neutral — never the learning amber', () => {
    expect(TOKENS_CSS).not.toMatch(/\.k-badge--warning,\s*\.k-badge--star/);
    const star = /\.k-badge--star\s*\{([^}]*)\}/.exec(TOKENS_CSS)?.[1] ?? '';
    expect(star).not.toContain('--warning');
    expect(star).not.toContain('--gold');
    expect(star).toMatch(/color: var\(--text-1\)/);
  });

  it('a category has one colour, in tokens.css: no hex table of them is left under src', () => {
    // TYPE_COLORS (the dark-theme hexes the old canvas needed) went with it.
    const offenders = walk(SRC_DIR)
      .map((file) => file.slice(ROOT.length + 1))
      .filter((rel) => /\bTYPE_COLORS?\b/.test(readFileSync(join(ROOT, rel), 'utf8')));
    expect(offenders).toEqual([]);
  });
});

describe('notes timeline (SPEC §7 Steps, §8): the line, its stops and its words read in both themes', () => {
  const css = readFileSync(join(SRC_DIR, 'app/screens/technique/technique.css'), 'utf8');
  /** A declaration of the rule whose selector is exactly `selector` ('' when absent). */
  const prop = (selector: string, name: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return (new RegExp(`\\n${escaped} \\{[^}]*\\n  ${name}: ([^;]+);`).exec(css)?.[1] ?? '').trim();
  };
  /** What --ground is, wherever notes stand: the page, a card or a sheet, a card in a sheet. */
  const GROUNDS = ['var(--bg)', 'var(--surface)', 'var(--elevated)'] as const;

  it('--tone is declared in tokens.css: the neutral until a tone is set', () => {
    expect(tokenText('--tone').trim()).toBe('var(--cat-position)');
  });

  it('each data-tone sets --tone to its own --cat-* hue, once for the whole app', () => {
    for (const tone of CATEGORY_TONES) {
      expect(ruleOf(TOKENS_CODE, `[data-tone='${tone}']`), tone).toContain(
        `--tone: var(--cat-${tone});`,
      );
    }
    // No screen keeps a table of its own.
    for (const [path, sheet] of SRC_CSS) {
      if (path === 'src/app/ui/tokens.css') continue;
      expect(sheet, path).not.toMatch(/--tone\s*:/);
    }
  });

  it('a numbered stop is ink on the ground, ringed by its line: every tone draws at 3:1, both themes', () => {
    expect(prop('.t-step__num', 'background')).toBe('var(--ground)');
    expect(prop('.t-step__num', 'color')).toBe('var(--text-1)');
    expect(prop('.t-step__num', 'box-shadow')).toBe('inset 0 0 0 3.5px var(--tone)');
    for (const theme of THEMES) {
      for (const ground of GROUNDS) {
        expect(contrast('var(--text-1)', ground, theme), `${theme} number`).toBeGreaterThanOrEqual(
          7,
        );
        for (const tone of CATEGORY_TONES) {
          expect(
            contrast(`var(--cat-${tone})`, ground, theme),
            `${theme} ${tone} on ${ground}`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it('a condition chip is amber on its 14% tint; "Otherwise" is --text-2, one step up; both AA', () => {
    const chipBg = prop('.t-branch__condition', 'background');
    const chipFg = prop('.t-branch__condition', 'color');
    expect(chipBg).toBe('color-mix(in oklab, var(--warning) 14%, var(--surface))');
    expect(chipFg).toBe('var(--warning)');
    const neutralBg = prop('.t-branch--neutral > .t-branch__condition', 'background');
    const neutralFg = prop('.t-branch--neutral > .t-branch__condition', 'color');
    expect(neutralBg).toBe('var(--raise)');
    expect(neutralFg).toBe('var(--text-2)');
    // The same amber as the kit's "When" tag (Situation): one look for a condition.
    expect(ruleOf(TOKENS_CODE, '.k-when__tag')).toContain(`background: ${chipBg};`);
    expect(ruleOf(TOKENS_CODE, '.k-when__tag')).toContain(`color: ${chipFg};`);
    for (const theme of THEMES) {
      expect(contrast(chipFg, chipBg, theme), `${theme} amber chip`).toBeGreaterThanOrEqual(4.5);
      // --raise is one step up from the page, a card or a sheet, and a card in a sheet.
      for (const raised of ['var(--surface)', 'var(--elevated)', 'var(--overlay)']) {
        expect(contrast(neutralFg, raised, theme), `${theme} grey chip`).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    }
  });

  it('the words around them read on every ground the notes sit on (page, panel, sheet)', () => {
    const words = [
      ['.t-step__text', 'var(--text-1)'],
      ['.t-branch__response', 'var(--text-1)'],
      ['.t-section__count', 'var(--text-3)'],
      ['.t-arrow', 'var(--text-3)'],
    ] as const;
    for (const [selector, token] of words) expect(prop(selector, 'color'), selector).toBe(token);
    // Details sit in a list whose colour they inherit.
    expect(prop('.t-details', 'color')).toBe('var(--text-2)');
    for (const theme of THEMES) {
      for (const ground of GROUNDS) {
        for (const token of ['var(--text-1)', 'var(--text-2)', 'var(--text-3)']) {
          expect(
            contrast(token, ground, theme),
            `${theme} ${token} on ${ground}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("the line runs on in the card's own colour: the dot, the rail and the forks", () => {
    expect(prop('.t-step__dot', 'background')).toBe('var(--tone)');
    expect(
      prop(
        '.t-steps--timeline > .t-step:not(:last-child)::after,\n.t-steps--timeline:has(+ .t-fork) > .t-step:last-child::after',
        'background',
      ),
    ).toBe('var(--tone)');
    expect(prop('.t-fork > .t-branch::before,\n.t-fork > .t-branch::after', 'background')).toBe(
      'var(--tone)',
    );
  });
});

describe('self-hosted Inter Variable (plan §3.1 Type, SPEC §1/§8/§11)', () => {
  /** The @font-face block whose font-family is `family`, or '' if absent. */
  const fontFace = (family: string): string => {
    for (const m of FONTS_CSS.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
      const body = m[1] ?? '';
      if (new RegExp(`font-family:\\s*'${family}'`).test(body)) return body;
    }
    return '';
  };

  it("declares 'Inter Variable' as a variable weight face with font-display swap", () => {
    const face = fontFace('Inter Variable');
    expect(face).not.toBe('');
    expect(face).toMatch(/font-display:\s*swap/);
    expect(face).toMatch(/font-weight:\s*100 900/);
    expect(face).toContain("url('/fonts/inter-latin-opsz.woff2')");
    // Latin subset only — the precache must stay small (plan §1.6).
    expect(face).toMatch(/unicode-range:\s*U\+0000-00FF/);
  });

  it("declares a metrics-matched 'Inter Fallback' (size-adjust + overrides)", () => {
    const face = fontFace('Inter Fallback');
    expect(face).not.toBe('');
    expect(face).toMatch(/local\('Arial'\)/);
    expect(face).toMatch(/size-adjust:\s*1\d\d(\.\d+)?%/);
    expect(face).toMatch(/ascent-override:\s*\d/);
    expect(face).toMatch(/descent-override:\s*\d/);
    expect(face).toMatch(/line-gap-override:\s*0%/);
  });

  it('is imported before tokens.css and heads --font-sans with both families', () => {
    const fonts = MAIN_TSX.indexOf("'./ui/fonts.css'");
    const tokens = MAIN_TSX.indexOf("'./ui/tokens.css'");
    expect(fonts).toBeGreaterThan(-1);
    expect(tokens).toBeGreaterThan(fonts);
    expect(TOKENS_CSS).toMatch(/--font-sans:\s*'Inter Variable',\s*'Inter Fallback'/);
    // No @font-face rule anywhere else: fonts.css is the single source.
    expect(TOKENS_CSS).not.toMatch(/@font-face\s*\{/);
  });

  it('ships the latin opsz woff2 under public/fonts at under 90 kB', () => {
    const size = statSync(FONT_FILE).size;
    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThan(90 * 1024);
  });

  it('preloads the woff2 in index.html before the module script (with crossorigin)', () => {
    const preload =
      /<link[^>]*rel="preload"[^>]*href="\/fonts\/inter-latin-opsz\.woff2"[^>]*as="font"[^>]*type="font\/woff2"[^>]*crossorigin/s;
    const m = preload.exec(INDEX_HTML);
    expect(m).not.toBeNull();
    expect(m?.index ?? Infinity).toBeLessThan(INDEX_HTML.indexOf('type="module"'));
  });

  it('precaches the woff2 through globPatterns only, without touching the /api ban', () => {
    expect(VITE_CONFIG).toMatch(/globPatterns:\s*\[[^\]]*woff2/);
    // includeAssets entries are additionalManifestEntries, which workbox never
    // dedupes against globbed files: listing the font there doubles its entry.
    expect(VITE_CONFIG).not.toMatch(/includeAssets:\s*\[[^\]]*woff2/);
    expect(VITE_CONFIG).toContain('navigateFallbackDenylist: [/^\\/api\\//]');
    // The fontsource CSS would precache every subset — never import it
    // (quoted specifier: catches `import`/`@import`, not prose comments).
    const importers = walk(SRC_DIR).filter((f) =>
      /['"]@fontsource[^'"]*['"]/.test(readFileSync(f, 'utf8')),
    );
    expect(importers).toEqual([]);
  });

  it('turns on tabular figures and the display features only where numbers live', () => {
    expect(TOKENS_CSS).toMatch(/\.num,\s*\.k-num\s*\{[^}]*font-variant-numeric: tabular-nums/);
    for (const cls of ['.k-numeral', '.k-countdown']) {
      const block = new RegExp(`\\${cls}\\s*\\{([^}]*)\\}`).exec(TOKENS_CSS)?.[1] ?? '';
      expect(block, `${cls} block`).toMatch(/font-variant-numeric: tabular-nums/);
      expect(block, `${cls} block`).toMatch(/font-feature-settings:\s*'cv11',\s*'ss01'/);
    }
    // cv11/ss01 are display-only: never on body text.
    const bodyBlock = /html,\s*body\s*\{([^}]*)\}/.exec(TOKENS_CSS)?.[1] ?? '';
    expect(bodyBlock).not.toContain('font-feature-settings');
  });
});

describe('chrome type is rem, numbers that change are tabular (plan §3.1 Type)', () => {
  /**
   * A literal px `font-size` ignores Settings → Text size (`--text-scale`) and
   * the OS font scale. Allowed: the graph's flow-space canvas text (`.n-*` /
   * `.e-*`: it scales with the map's zoom and is counter-scaled at Map tier),
   * and the exemptions SPEC §8 names — Rehearse's countdown clamp and the
   * GradeRow label's narrow-container fit, 11 px under a 356 px row and 10 px
   * under a 328 px one, capped at 13 px under a 452 px one (text size L / XL;
   * StatRing's computed label is an inline style, checked below).
   */
  const EXEMPT = new Map<string, readonly string[]>([
    ['.k-countdown.rh-clock', ['min(var(--fs-countdown), 96px)']],
    // Off the mat's timer digits: capped so "10:00" fits its 280 px ring (§7).
    ['.k-countdown.om-clock', ['min(var(--fs-countdown), 88px)']],
    ['.k-graderow__label', ['11px', '10px', 'min(var(--fs-caption), 13px)']],
    // The interval under it, on one line: the same steps, and one px less at L / XL.
    ['.k-graderow__hint', ['11px', '10px', 'min(var(--fs-caption), 12px)']],
  ]);
  const canvas = (selector: string): boolean =>
    /(?:^|[\s>+~])[^\s>+~]*\.(?:n|e)-[\w-]+[^\s>+~]*$/.test(selector.trim());

  it('finds no literal px font-size outside the canvas and the documented exemptions', () => {
    const offenders: string[] = [];
    let canvasRules = 0;
    for (const file of walk(SRC_DIR)) {
      if (!file.endsWith('.css')) continue;
      const css = code(readFileSync(file, 'utf8'), file);
      for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        for (const decl of (rule[2] ?? '').matchAll(/(?:^|[;{\s])font-size\s*:\s*([^;]+)/g)) {
          const value = (decl[1] ?? '').trim();
          if (!/\d(?:\.\d+)?px/.test(value)) continue;
          const selectors = (rule[1] ?? '').split(',').map((x) => x.trim());
          if (selectors.every(canvas)) {
            canvasRules++;
            continue;
          }
          if (selectors.every((one) => EXEMPT.get(one)?.includes(value) === true)) continue;
          offenders.push(
            `${file.slice(ROOT.length + 1)}: ${selectors.join(', ')} { font-size: ${value} }`,
          );
        }
      }
    }
    expect(offenders).toEqual([]);
    expect(canvasRules).toBeGreaterThan(0); // not vacuous: the canvas text is px on purpose
    // Computed type sizes: StatRing's label is the only inline fontSize.
    const inline = walk(SRC_DIR).filter(
      (f) => f.endsWith('.tsx') && /\bfontSize\s*:/.test(readFileSync(f, 'utf8')),
    );
    expect(inline.map((f) => f.slice(ROOT.length + 1))).toEqual(['src/app/ui/kit/StatRing.tsx']);
  });

  it('hierarchy is weight 400/500/600, and one sign weight (--fw-sign) on titles and big numbers only', () => {
    // SPEC §8 Type. Allowed: a number ≤ 600, `normal`, `inherit`, and
    // var(--fw-sign) on the classes below. The @font-face range (100 900) is a
    // descriptor, not a declaration, so the face blocks are skipped.
    const SIGNS = new Set([
      // Titles: a page, a sheet, a card's subject, an empty state, a phase.
      '.k-pagehead__title',
      '.k-sheethead__title',
      '.k-sheet__heading',
      '.k-empty__title',
      '.k-crash__title',
      '.k-onboarding__title',
      '.rv-card__name',
      '.rv-summary__title',
      '.rh-intro__name',
      '.rh-paused__title',
      // Today: the week's theme, or the ask for one; the technique of a drill.
      '.td-theme',
      '.td-week__pick',
      '.td-drill__name',
      // What a card over the map is about.
      '.g-card__name',
      '.g-recall-name',
      // The screen's one moment.
      '.k-when--sign',
      '.rv-situation--name',
      // Numbers read as signs.
      '.k-numeral',
      '.k-ring__label',
      '.k-graderow__num',
    ]);
    const signs = new Set<string>();
    expect(tokenText('--fw-sign').trim()).toBe('700');
    const offenders: string[] = [];
    let declarations = 0;
    for (const file of walk(SRC_DIR)) {
      if (!file.endsWith('.css')) continue;
      const css = code(readFileSync(file, 'utf8'), file).replace(/@font-face\s*\{[^}]*\}/g, '');
      for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        for (const decl of (rule[2] ?? '').matchAll(/(?:^|[;{\s])font-weight\s*:\s*([^;]+)/g)) {
          declarations++;
          const value = (decl[1] ?? '').trim();
          const n = Number(value);
          const selectors = (rule[1] ?? '').split(',').map((one) => one.trim());
          const sign = value === 'var(--fw-sign)' && selectors.every((one) => SIGNS.has(one));
          if (sign) for (const one of selectors) signs.add(one);
          const ok = sign || /^(?:normal|inherit)$/.test(value) || (Number.isFinite(n) && n <= 600);
          if (!ok) {
            offenders.push(
              `${file.slice(ROOT.length + 1)}: ${(rule[1] ?? '').trim()} { font-weight: ${value} }`,
            );
          }
        }
        // The `font` shorthand would smuggle a weight past the scan (`inherit` is fine).
        for (const decl of (rule[2] ?? '').matchAll(/(?:^|[;{\s])font\s*:\s*([^;]+)/g)) {
          expect((decl[1] ?? '').trim(), file).toBe('inherit');
        }
      }
    }
    expect(offenders).toEqual([]);
    expect([...signs].sort()).toEqual([...SIGNS].sort()); // the list names no dead class
    expect(declarations).toBeGreaterThan(50); // not vacuous
    // No inline weight either, and the UA's `bolder` <strong> is pinned to 600.
    const inline = walk(SRC_DIR).filter(
      (f) => f.endsWith('.tsx') && /\bfontWeight\s*:/.test(readFileSync(f, 'utf8')),
    );
    expect(inline).toEqual([]);
    expect(TOKENS_CSS).toMatch(/\nb,\s*strong\s*\{\s*font-weight: 600;\s*\}/);
  });

  it('the graph count badges read on their neutral fill in both themes (plan §3.1)', () => {
    for (const theme of THEMES) {
      // .n-due: accent TEXT on the pop ground; .g-toolbar-badge and the "on"
      // state (toolbar button, filter chip): --on-ink on ink.
      expect(contrast('var(--accent-text)', 'var(--pop)', theme), theme).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrast('var(--on-ink)', 'var(--text-1)', theme), theme).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('every var(--x) used under src resolves in tokens.css', () => {
  it('finds no undefined custom property reference', () => {
    const missing = new Set<string>();
    for (const file of walk(SRC_DIR)) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/var\((--[a-z0-9-]+)/g)) {
        const name = m[1] ?? '';
        // Template prefixes such as `var(--type-${type})` — some defined token
        // must extend the prefix.
        const ok = name.endsWith('-')
          ? [...DEFINED].some((d) => d.startsWith(name))
          : DEFINED.has(name);
        if (!ok) missing.add(`${name} (${file.slice(ROOT.length + 1)})`);
      }
    }
    expect([...missing]).toEqual([]);
  });

  it('declares none of the 66 retired v1 names: a leftover reference dangles by name (P4-T8)', () => {
    expect(LEGACY_ALIASES).toHaveLength(66);
    expect(LEGACY_ALIASES.filter((alias) => DEFINED.has(alias))).toEqual([]);
    // Each one had a v2 home, so the scale families the aliases mapped onto stay.
    for (const token of ['--text-1', '--elevated', '--sp-4', '--r-md', '--fs-small', '--touch']) {
      expect(DEFINED.has(token), token).toBe(true);
    }
  });
});

describe('toast entry-chunk guard', () => {
  it('Toast.tsx must not import motion/react — ToastHost mounts in the eager shell', () => {
    // Quoted specifier: catches static and dynamic imports, not prose comments.
    expect(TOAST_TSX).not.toMatch(/['"]motion\/react['"]/);
  });

  it('tokens.css carries the CSS enter animation instead', () => {
    expect(TOKENS_CSS).toContain('@keyframes k-toast-in');
    expect(TOKENS_CSS).toMatch(/\.k-toast\s*\{[^}]*animation: k-toast-in/);
  });
});

describe('toastPopoverAction (re-show replays every enter animation, so only when needed)', () => {
  const editor = { name: 'editor' };
  const confirm = { name: 'confirm' };
  const shownOver = (newestId: number, ...dialogs: object[]) => ({
    newestId,
    dialogs: new Set(dialogs),
  });

  it('shows a closed popover, whatever the stack holds', () => {
    expect(
      toastPopoverAction({
        isOpen: false,
        newestId: undefined,
        lastShow: shownOver(0),
        openDialogs: [],
      }),
    ).toBe('show');
    expect(
      toastPopoverAction({
        isOpen: false,
        newestId: 3,
        lastShow: shownOver(0),
        openDialogs: [editor],
      }),
    ).toBe('show');
  });

  it('never re-shows on a dismissal — even with a dialog open (the surviving toasts must not flash)', () => {
    const lastShow = shownOver(2);
    expect(toastPopoverAction({ isOpen: true, newestId: 1, lastShow, openDialogs: [editor] })).toBe(
      'none',
    );
    expect(
      toastPopoverAction({ isOpen: true, newestId: undefined, lastShow, openDialogs: [editor] }),
    ).toBe('none');
  });

  it('a new toast with no dialog, or over a dialog that was already under the popover, is left alone', () => {
    expect(
      toastPopoverAction({ isOpen: true, newestId: 3, lastShow: shownOver(2), openDialogs: [] }),
    ).toBe('none');
    expect(
      toastPopoverAction({
        isOpen: true,
        newestId: 3,
        lastShow: shownOver(2, editor),
        openDialogs: [editor],
      }),
    ).toBe('none');
  });

  it('re-shows only when a toast was added AND a dialog opened since the last show', () => {
    expect(
      toastPopoverAction({
        isOpen: true,
        newestId: 3,
        lastShow: shownOver(2),
        openDialogs: [editor],
      }),
    ).toBe('reshow');
    // A second dialog on top of the one already covered.
    expect(
      toastPopoverAction({
        isOpen: true,
        newestId: 3,
        lastShow: shownOver(2, editor),
        openDialogs: [editor, confirm],
      }),
    ).toBe('reshow');
    // Eviction keeps the length but the newest id still moves: an add.
    expect(
      toastPopoverAction({
        isOpen: true,
        newestId: 9,
        lastShow: shownOver(6),
        openDialogs: [editor],
      }),
    ).toBe('reshow');
  });
});

describe('haptics', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('vibrates with the pattern for each kind', () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    haptic('tick');
    haptic('success');
    haptic('warn');
    expect(vibrate).toHaveBeenNthCalledWith(1, HAPTIC_PATTERNS.tick);
    expect(vibrate).toHaveBeenNthCalledWith(2, HAPTIC_PATTERNS.success);
    expect(vibrate).toHaveBeenNthCalledWith(3, HAPTIC_PATTERNS.warn);
  });

  it('grade confirm (12 ms) and session complete (20 ms) vibrate once each', () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    haptic('confirm');
    haptic('complete');
    expect(HAPTIC_PATTERNS.confirm).toBe(12);
    expect(HAPTIC_PATTERNS.complete).toBe(20);
    expect(vibrate).toHaveBeenNthCalledWith(1, 12);
    expect(vibrate).toHaveBeenNthCalledWith(2, 20);
  });

  it('no-ops without navigator.vibrate and swallows throws', () => {
    vi.stubGlobal('navigator', {});
    expect(() => haptic('tick')).not.toThrow();
    vi.stubGlobal('navigator', {
      vibrate: () => {
        throw new Error('gesture required');
      },
    });
    expect(() => haptic('warn')).not.toThrow();
  });
});

// ─── Phase 4 (P4-T1): the one appended tokens.css block + the toast section ──

/** tokens.css without its comments (prose may say "hover" or name a selector). */
const TOKENS_CODE = code(TOKENS_CSS, 'tokens.css');

interface CssBlock {
  /** Index of the opening brace / closing brace in the searched text. */
  open: number;
  close: number;
  body: string;
}

/** Every brace-matched block whose prelude starts with `prelude` (e.g. '@media (hover: hover)'). */
function blocksOf(css: string, prelude: string): CssBlock[] {
  const out: CssBlock[] = [];
  let from = 0;
  for (;;) {
    const at = css.indexOf(prelude, from);
    if (at < 0) return out;
    const open = css.indexOf('{', at);
    let depth = 0;
    let close = -1;
    for (let i = open; i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          close = i;
          break;
        }
      }
    }
    if (close < 0) throw new Error(`unbalanced block after ${prelude}`);
    out.push({ open, close, body: css.slice(open + 1, close) });
    from = close;
  }
}

/** The declarations of the first rule whose selector list is exactly `selector` ('' when absent). */
function ruleOf(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[\\n}])\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
}

const ALIAS_NAMES =
  /var\(--(?:text|muted|faint|surface-2|surface-3|success|warn|accent-soft|success-soft|warn-soft|danger-soft|gold|srs-[a-z]+|type-[a-z-]+|space-\d+|radius-(?:sm|md|lg|full)|fs-(?:xs|sm|md|lg|xl)|dur-med|spring|shadow-[123]|fab-glow|touch-target|tabbar-height)\)/g;

describe('Phase 4 tokens (P4-T1): text size, layout, list rows', () => {
  it('text size: --text-scale 1 by default, three data-text-size overrides, matching textSizeStore', () => {
    expect(TOKENS_CODE).toMatch(/:root\s*\{[^}]*--text-scale:\s*1;/);
    for (const size of ['sm', 'lg', 'xl'] as const) {
      const block = ruleOf(TOKENS_CODE, `:root[data-text-size='${size}']`);
      expect(block, size).toMatch(new RegExp(`--text-scale:\\s*${TEXT_SCALE[size]};`));
    }
    // 'md' is the default: no attribute, no block.
    expect(TOKENS_CODE).not.toContain("data-text-size='md'");
    expect(TEXT_SCALE.md).toBe(1);
  });

  it('html { font-size: calc(1rem * var(--text-scale)) } comes AFTER the base html, body rule', () => {
    const base = TOKENS_CODE.search(/\nhtml,\s*body\s*\{/);
    const scaled = TOKENS_CODE.search(
      /\nhtml\s*\{\s*font-size:\s*calc\(1rem \* var\(--text-scale\)\);\s*\}/,
    );
    expect(base).toBeGreaterThan(-1);
    expect(scaled).toBeGreaterThan(base);
  });

  it('every --fs-* resolves to rem (the countdown clamp is the one exemption)', () => {
    const names = [...TOKENS_CSS.matchAll(/^\s*(--fs-[a-z]+)\s*:/gm)].map((m) => m[1] ?? '');
    expect(names.length).toBeGreaterThan(8);
    const resolve = (name: string): string => {
      const value = tokenText(name).trim();
      const ref = /^var\((--fs-[a-z]+)\)$/.exec(value);
      return ref === null ? value : resolve(ref[1] ?? '');
    };
    for (const name of new Set(names)) {
      if (name === '--fs-countdown') {
        expect(tokenText(name)).toBe('clamp(72px, 22vw, 128px)');
        continue;
      }
      expect(resolve(name), name).toMatch(/^[\d.]+rem$/);
    }
  });

  it('declares the layout and row tokens (breakpoints as documentation only)', () => {
    for (const [name, value] of [
      ['--rail-w', '76px'],
      ['--pane-list-w', '320px'],
      ['--row-avatar', '36px'],
      ['--row-pad-x', 'var(--sp-1)'],
      ['--bp-rail', '840px'],
      ['--bp-panel', '1024px'],
    ]) {
      expect(tokenText(name ?? ''), name).toBe(value);
    }
    // No media query reads a custom property (illegal): the literals are written out.
    expect(TOKENS_CODE).not.toMatch(/@media[^{]*var\(/);
  });

  it('exactly one content-visibility declaration, on the rows of a .k-list--virtual', () => {
    expect(TOKENS_CSS.match(/content-visibility/g)).toHaveLength(1);
    expect(ruleOf(TOKENS_CODE, '.k-list--virtual > *')).toMatch(/content-visibility: auto;/);
    expect(ruleOf(TOKENS_CODE, '.k-list--virtual > *')).toMatch(
      /contain-intrinsic-size: auto var\(--row-h\);/,
    );
  });

  it('.k-row lost its full-bleed border; the separator is an inset ::after', () => {
    const row = ruleOf(TOKENS_CODE, '.k-row');
    expect(row).not.toContain('border-bottom');
    expect(row).toContain('position: relative;');
    expect(row).toContain('padding: var(--sp-3) var(--row-pad-x);');
    expect(row).toContain('--row-sep-inset: var(--row-pad-x);');
  });

  it('tokens.css has no compat block and references no legacy alias (P4-T8 deleted it)', () => {
    expect(TOKENS_CSS).not.toContain('/* ── compat');
    expect(TOKENS_CSS).not.toMatch(/\bcompat\b/);
    expect(TOKENS_CSS.match(ALIAS_NAMES) ?? []).toEqual([]);
    // The two Phase 0 kit rules that read --shadow-1 are in-flow controls, so
    // (plan §3.1, plan-audit round 2) they carry no shadow at all now.
    for (const selector of ['.k-seg__opt--on', '.k-toggle__knob']) {
      expect(ruleOf(TOKENS_CODE, selector), selector).not.toContain('box-shadow');
    }
  });
});

describe('Phase 4 tokens (P4-T1): hover, rail, crossfade, layers', () => {
  it('@media (hover: hover) exists and EVERY :hover rule in tokens.css lives inside one', () => {
    const blocks = blocksOf(TOKENS_CODE, '@media (hover: hover)');
    expect(blocks.length).toBeGreaterThan(0);
    const hovers = [...TOKENS_CODE.matchAll(/:hover/g)].map((m) => m.index ?? 0);
    expect(hovers.length).toBeGreaterThan(15);
    for (const at of hovers) {
      const inside = blocks.some((b) => at > b.open && at < b.close);
      const line = TOKENS_CODE.slice(TOKENS_CODE.lastIndexOf('\n', at) + 1, at + 20);
      expect(inside, `unguarded ${line.trim()}`).toBe(true);
    }
  });

  it('hover treatments: surfaces step up, the primary keeps its fill, the tab never reads active', () => {
    const hover = blocksOf(TOKENS_CODE, '@media (hover: hover)')
      .map((b) => b.body)
      .join('\n');
    // One step up from whatever they stand on: --raise (a page, a card, a sheet).
    for (const selector of [
      '.k-row--tappable:hover,\n  .k-row__main:hover',
      ".k-iconbtn:hover:not(:disabled, [aria-disabled='true'])",
    ]) {
      expect(ruleOf(hover, selector), selector).toContain('background: var(--raise);');
    }
    // …and the press is the same step.
    for (const selector of ['.k-row--tappable:active', '.k-row__main:active']) {
      expect(ruleOf(TOKENS_CODE, selector), selector).toContain('background: var(--raise);');
    }
    expect(ruleOf(hover, '.k-input:hover:not(:focus):not(:disabled)')).toContain(
      'border-color: var(--border-strong);',
    );
    // Solid ink has no step left to climb: the primary and the capture stop
    // keep their fill and gain a halo of it.
    for (const selector of [
      ".k-btn--primary:hover:not(:disabled, [aria-disabled='true'])",
      '.k-fab:hover,\n  .k-tab--fab:hover .k-fab',
    ]) {
      const rule = ruleOf(hover, selector);
      expect(rule, selector).not.toContain('background');
      expect(rule, selector).toContain(
        'box-shadow: 0 0 0 3px color-mix(in oklab, var(--text-1) 25%, transparent);',
      );
    }
    for (const theme of THEMES) {
      expect(contrast('var(--on-accent)', 'var(--accent)', theme)).toBeGreaterThanOrEqual(4.5);
    }
    // H-7: only an inactive, non-FAB tab tints; active stays --text-1 + the pill.
    expect(ruleOf(hover, '.k-tab:not(.k-tab--active):not(.k-tab--fab):hover')).toContain(
      'color: var(--text-2);',
    );
    for (const selector of ['.k-chip--tappable', '.k-seg__opt', '.k-ring--tappable']) {
      expect(hover, selector).toContain(selector);
    }
    expect(hover).toContain('cursor: pointer;');
  });

  it('≥ 840px: one media block turns the tab bar into a rail beside #root and the graph', () => {
    const blocks = blocksOf(TOKENS_CODE, '@media (min-width: 840px)');
    expect(blocks).toHaveLength(1);
    const rail = blocks[0]?.body ?? '';
    expect(rail).toContain('--tabbar-h: 0px;');
    expect(ruleOf(rail, '.k-tabbar')).toMatch(/width: calc\(var\(--rail-w\) \+ var\(--safe-l\)\);/);
    expect(ruleOf(rail, '.k-tabbar')).toContain('height: 100dvh;');
    expect(ruleOf(rail, '.k-tabbar__inner')).toContain('flex-direction: column;');
    expect(ruleOf(rail, '.k-tab--fab')).toContain('order: 9;');
    expect(ruleOf(rail, '.k-tab--fab')).toContain('margin-top: auto;');
    expect(ruleOf(rail, '#root')).toContain('padding-bottom: 0;');
    // Not while the unlock screen shows beside the hidden shell (SignedInShell).
    expect(ruleOf(rail, '#root:has(> .k-tabbar):not(:has(> .k-onboarding))')).toContain(
      'var(--rail-w)',
    );
    // Out-specifies graph.css's `.g-screen { left: 0 }` (a lazy chunk, loaded after tokens.css).
    expect(ruleOf(rail, '#root .g-screen')).toContain('var(--rail-w)');
    // The kit's other breakpoint is the second column's: a page widens for it
    // where each column has a phone's width (SPEC §8, the same 1024 as the side panel's).
    expect(TOKENS_CODE.match(/@media \(min-width: \d+px\)/g)).toEqual([
      '@media (min-width: 1024px)',
      '@media (min-width: 840px)',
    ]);
    const columns = blocksOf(TOKENS_CODE, '@media (min-width: 1024px)')[0]?.body ?? '';
    expect(columns.replace(/\s+/g, ' ').trim()).toBe('.k-screen--columns { max-width: 1080px; }');
  });

  it('the page crossfade is opacity-only, exits faster, and the 6px rise only plays without VT', () => {
    expect(ruleOf(TOKENS_CODE, '::view-transition-new(.page-in)')).toMatch(
      /animation: k-page-in var\(--dur-base\) var\(--ease-decel\) both;/,
    );
    expect(ruleOf(TOKENS_CODE, '::view-transition-old(.page-out)')).toMatch(
      /animation: k-page-out var\(--dur-fast\) var\(--ease-accel\) both;/,
    );
    for (const name of ['k-page-in', 'k-page-out']) {
      const frames = blocksOf(TOKENS_CODE, `@keyframes ${name}`)[0]?.body ?? '';
      expect(frames, name).toContain('opacity: 0;');
      expect(frames, name).not.toContain('transform');
    }
    // VT-7: the base .k-screen rule no longer animates; @supports not (VT) does.
    expect(ruleOf(TOKENS_CODE, '.k-screen')).not.toContain('animation');
    const fallback = blocksOf(TOKENS_CODE, '@supports not (view-transition-name: none)');
    expect(fallback).toHaveLength(1);
    expect(fallback[0]?.body).toMatch(/\.k-screen\s*\{\s*animation: k-screen-in/);
    expect(TOKENS_CODE).toContain('@keyframes k-screen-in');
  });

  it('the .page-in / .page-out reduced-motion pair — and every UA default (*) — under BOTH switches', () => {
    // Every name too (`*`: root, k-tabbar, any later one): the root's UA
    // crossfade (~250ms) otherwise outlives the zeroed pages and keeps the
    // tap-swallowing transition overlay up (follow-up A2). `*` has zero
    // specificity, so the page classes stay listed on their own.
    const pseudos = [
      ...['group', 'old', 'new'].flatMap((part) =>
        ['page-in', 'page-out'].map((cls) => `::view-transition-${part}(.${cls})`),
      ),
      ...['group', 'image-pair', 'old', 'new'].map((part) => `::view-transition-${part}(*)`),
    ];
    expect(pseudos).toHaveLength(10);
    const media = blocksOf(TOKENS_CODE, '@media (prefers-reduced-motion: reduce)')
      .map((b) => b.body)
      .find((body) => body.includes('::view-transition-'));
    expect(media).toBeDefined();
    const mediaRule = /([^{}]*::view-transition-[^{]*)\{([^}]*)\}/.exec(media ?? '');
    expect(mediaRule?.[2]).toContain('animation-duration: 0s;');
    for (const pseudo of pseudos) expect(mediaRule?.[1], pseudo).toContain(pseudo);
    const toggle =
      /((?::root\[data-reduced-motion\]::view-transition-[^,{]*,?\s*)+)\{([^}]*)\}/.exec(
        TOKENS_CODE,
      );
    expect(toggle?.[2]).toContain('animation-duration: 0s;');
    for (const pseudo of pseudos) {
      expect(toggle?.[1], pseudo).toContain(`:root[data-reduced-motion]${pseudo}`);
    }
  });

  it('the fixed layers use the --z-* tokens, never a positive literal', () => {
    expect(ruleOf(TOKENS_CODE, '.k-tabbar')).toContain('z-index: var(--z-tabbar);');
    expect(ruleOf(TOKENS_CODE, '.k-toasts')).toContain('z-index: var(--z-toast);');
    // Stuck parts of a page (a dock, a session's head) share the lowest layer.
    for (const selector of ['.k-dock', '.k-session']) {
      expect(ruleOf(TOKENS_CODE, selector), selector).toContain('z-index: var(--z-sticky);');
    }
    // The capture stop sits IN the bar: no layer of its own (SPEC §8).
    expect(ruleOf(TOKENS_CODE, '.k-fab')).not.toContain('z-index');
    expect(TOKENS_CODE).not.toMatch(/z-index:\s*[1-9]/);
  });

  it('safe-area-max-inset-bottom (Chrome 135) steadies the tab bar, with the plain inset as floor', () => {
    const block = blocksOf(TOKENS_CODE, '@supports (bottom: env(safe-area-max-inset-bottom))');
    expect(block).toHaveLength(1);
    expect(block[0]?.body).toContain(
      '--safe-b: max(env(safe-area-inset-bottom, 0px), env(safe-area-max-inset-bottom, 0px));',
    );
    expect(ruleOf(block[0]?.body ?? '', '.k-tabbar')).toContain('padding-bottom: var(--safe-b);');
  });

  it('RISK-9: the theme background agrees in index.html (×2), vite.config.ts and tokens.css --bg', () => {
    const meta = (scheme: Theme): string =>
      new RegExp(
        `<meta name="theme-color" media="\\(prefers-color-scheme: ${scheme}\\)" content="(#[0-9a-f]{6})"`,
      ).exec(INDEX_HTML)?.[1] ?? '';
    const themeBg = /const THEME_BG = '(#[0-9a-f]{6})'/.exec(VITE_CONFIG)?.[1];
    for (const theme of THEMES) expect(meta(theme), theme).toBe(themeColor('var(--bg)', theme));
    expect(themeBg).toBe(themeColor('var(--bg)', 'dark'));
  });

  it('the onboarding form classes App.tsx moves its inline styles onto exist', () => {
    expect(ruleOf(TOKENS_CODE, '.k-onboarding__form')).toMatch(
      /width: 100%;\s*display: flex;\s*flex-direction: column;\s*gap: var\(--sp-3\);/,
    );
    expect(ruleOf(TOKENS_CODE, '.k-onboarding__anchor')).toMatch(
      /position: absolute;\s*width: 0;\s*height: 0;\s*opacity: 0;\s*pointer-events: none;/,
    );
  });
});

// ─── Hover states src-wide (plan §1.4 / §6 Phase 4, phase4 spec H-1 / H-8) ───

/** Every stylesheet under src, comments stripped, keyed by its repo-relative path. */
const SRC_CSS: ReadonlyMap<string, string> = new Map(
  walk(SRC_DIR)
    .filter((file) => file.endsWith('.css'))
    .map((file) => [
      file.slice(ROOT.length + 1).replaceAll('\\', '/'),
      code(readFileSync(file, 'utf8'), file),
    ]),
);

/** The selector list of the rule the character at `at` belongs to. */
function selectorAt(css: string, at: number): string {
  const start = Math.max(css.lastIndexOf('}', at), css.lastIndexOf('{', at)) + 1;
  return css.slice(start, css.indexOf('{', at)).trim();
}

/** The body of every `@media (hover: hover)` block in one stylesheet, joined. */
function hoverCss(path: string): string {
  return blocksOf(SRC_CSS.get(path) ?? '', '@media (hover: hover)')
    .map((b) => b.body)
    .join('\n');
}

describe('a button centred in its box stays there under the finger', () => {
  it("the password's eye: `translate` centres it, `transform` is the press's own", () => {
    // Centred by its transform, it fell 22 px as it was pressed (2026-12-30).
    const eye = ruleOf(TOKENS_CODE, '.k-passwrap__eye');
    expect(eye).toContain('translate: 0 -50%;');
    expect(eye).not.toContain('transform');
    expect(ruleOf(TOKENS_CODE, ".k-iconbtn:active:not(:disabled, [aria-disabled='true'])")).toMatch(
      /transform: scale\(0\.9\);/,
    );
  });
});

describe('hover states under (hover: hover), in every stylesheet under src', () => {
  it('EVERY :hover under src lives in @media (hover: hover)', () => {
    // H-1: an unguarded :hover sticks after a tap on Android / iOS. Nothing is
    // only shown on hover any more either: the map names everything it draws.
    const unguarded: string[] = [];
    let hovers = 0;
    for (const [path, css] of SRC_CSS) {
      const blocks = blocksOf(css, '@media (hover: hover)');
      for (const m of css.matchAll(/:hover/g)) {
        hovers += 1;
        const at = m.index ?? 0;
        if (blocks.some((b) => at > b.open && at < b.close)) continue;
        unguarded.push(`${path}: ${selectorAt(css, at)}`);
      }
    }
    expect(unguarded).toEqual([]);
    expect(hovers).toBeGreaterThan(40); // not vacuous
    // The screens plan §1.4 found with no hover at all have one: Review's is
    // the kit's (buttons, TextLink, rows), the other two keep their own.
    for (const path of [
      'src/app/ui/tokens.css',
      'src/app/screens/technique/technique.css',
      'src/app/screens/today/today.css',
    ]) {
      expect(hoverCss(path), path).toContain(':hover');
    }
  });

  it('every hover transition rides --dur-fast / --ease-out (both reduced-motion switches zero it)', () => {
    // H-8: no hover block brings its own duration literal or a slower token.
    for (const [path] of SRC_CSS) {
      for (const m of hoverCss(path).matchAll(/transition:([^;]+);/g)) {
        const parts = (m[1] ?? '').split(',').map((part) => part.trim());
        for (const part of parts) {
          expect(part, `${path}: ${part}`).toMatch(
            /^[a-z-]+ var\(--dur-(?:fast|base)\) var\(--ease-(?:out|decel)\)$/,
          );
        }
      }
    }
    for (const path of [
      'src/app/screens/technique/technique.css',
      'src/app/screens/today/today.css',
    ]) {
      const transitions = [...hoverCss(path).matchAll(/transition:([^;]+);/g)];
      expect(transitions.length, path).toBeGreaterThan(0);
      for (const m of transitions) {
        for (const part of (m[1] ?? '').split(',')) {
          expect(part.trim(), path).toMatch(/ var\(--dur-fast\) var\(--ease-out\)$/);
        }
      }
    }
  });

  it('technique.css: a concept card steps up; a stop of the Flow line underlines its name', () => {
    const hover = hoverCss('src/app/screens/technique/technique.css');
    expect(ruleOf(hover, '.t-concept--tappable:hover')).toContain('background: var(--overlay);');
    // Text tiers on that step.
    for (const theme of THEMES) {
      for (const ink of ['var(--text-1)', 'var(--text-2)']) {
        expect(contrast(ink, 'var(--overlay)', theme), `${theme} ${ink}`).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    }
    // A stop is a line, not a box: no ground to raise, its name is the link.
    expect(ruleOf(hover, '.t-line__stop--tap:hover .t-line__name')).toContain(
      'text-decoration-color: currentColor;',
    );
  });

  it('links underline in their own ink on hover, laid out at rest: the kit, the Flow line, Today’s names', () => {
    const kit = ruleOf(TOKENS_CODE, '.k-link__text');
    const line = ruleOf(
      hoverCss('src/app/screens/technique/technique.css'),
      '.t-line__stop--tap .t-line__name',
    );
    const today = hoverCss('src/app/screens/today/today.css');
    const drill = hoverCss('src/app/screens/today/drill.css');
    for (const [name, rest] of [
      ['kit', kit],
      ['line', line],
      ['theme', ruleOf(today, '.td-theme__name')],
      ['fading', ruleOf(today, '.td-fade__name')],
      ['drill', ruleOf(drill, '.td-drill__name')],
    ] as const) {
      expect(rest, name).toContain('text-decoration: underline;');
      expect(rest, name).toContain('text-decoration-color: transparent;');
      expect(rest, name).toContain(
        'transition: text-decoration-color var(--dur-fast) var(--ease-out);',
      );
    }
    expect(ruleOf(hoverCss('src/app/ui/tokens.css'), '.k-link:hover .k-link__text')).toContain(
      'text-decoration-color: currentColor;',
    );
    expect(today).toMatch(
      /\.td-theme__stop:hover \.td-theme__name,\s*\.td-fade__name:hover \{\s*text-decoration-color: currentColor;/,
    );
    expect(ruleOf(drill, '.td-drill:hover .td-drill__name')).toContain(
      'text-decoration-color: currentColor;',
    );
    // Review writes no link of its own any more: every way on is the kit's.
    expect(SRC_CSS.get('src/app/screens/review/review.css')).not.toContain('text-decoration');
  });
});

describe('Phase 4 toast CSS (P4-T1, phase4 spec §4.7 TO-1..TO-6)', () => {
  it('TO-1: above the tab bar on phones, beside the rail at ≥ 840px, and over what a screen docks there', () => {
    // --toast-lift: how high a card at the bottom of the map stands (GraphModes).
    expect(tokenText('--toast-lift').trim()).toBe('0px');
    expect(ruleOf(TOKENS_CODE, '.k-toasts')).toContain(
      'bottom: calc(var(--tabbar-h) + var(--safe-b) + var(--sp-4) + var(--toast-lift));',
    );
    const rail = blocksOf(TOKENS_CODE, '@media (min-width: 840px)')[0]?.body ?? '';
    const toasts = ruleOf(rail, '.k-toasts');
    expect(toasts).toContain('bottom: calc(var(--safe-b) + var(--sp-4) + var(--toast-lift));');
    expect(toasts).toMatch(/left: calc\(var\(--rail-w\)[^;]*\+ var\(--sp-4\)\);/);
  });

  it('TO-2: one grid cell, the older two peeking at 0.95 / 0.9025, fanned out on focus and hover', () => {
    const stack = ruleOf(TOKENS_CODE, '.k-toasts');
    expect(stack).toContain('display: grid;');
    expect(stack).toContain('pointer-events: none;');
    expect(ruleOf(TOKENS_CODE, '.k-toast')).toContain('grid-area: 1 / 1;');
    expect(
      ruleOf(
        TOKENS_CODE,
        ".k-toast:where(:nth-last-child(2 of :not([data-exiting]))),\n.k-toast[data-exiting='1']",
      ),
    ).toMatch(/transform: translateY\(calc\(-1 \* var\(--sp-2\)\)\) scale\(0\.95\);/);
    expect(
      ruleOf(
        TOKENS_CODE,
        ".k-toast:where(:nth-last-child(3 of :not([data-exiting]))),\n.k-toast[data-exiting='2']",
      ),
    ).toMatch(/transform: translateY\(calc\(-2 \* var\(--sp-2\)\)\) scale\(0\.9025\);/);
    expect(ruleOf(TOKENS_CODE, '.k-toasts:focus-within')).toContain('flex-direction: column;');
    const hover = blocksOf(TOKENS_CODE, '@media (hover: hover)')
      .map((b) => b.body)
      .join('\n');
    expect(ruleOf(hover, '.k-toasts:hover')).toContain('flex-direction: column;');
  });

  it('TO-2 / TO-5 (A3): an exiting card leaves the live stacking and holds the depth it left from', () => {
    // Every rule that places a card by its position in the stack.
    const stacking = [
      ...TOKENS_CODE.matchAll(/(?:^|[\n}])\s*([^{}@/]*nth-last-child[^{]*)\{/g),
    ].map((m) => (m[1] ?? '').trim());
    expect(stacking.length).toBeGreaterThan(0);
    for (const selector of stacking) {
      for (const part of selector.split(/,\s*/).filter((p) => p.includes('nth-last-child'))) {
        // Counted among live cards only, and never more specific than one
        // class (the fan-out `.k-toasts:hover .k-toast` and the drag must win).
        expect(part, selector).toMatch(
          /^\.k-toast:where\(:nth-last-child\(\d of :not\(\[data-exiting\]\)\)\)$/,
        );
      }
    }
    // Each live peek depth has its exiting twin, in the SAME rule (one transform).
    for (const depth of [1, 2]) {
      const live = `.k-toast:where(:nth-last-child(${depth + 1} of :not([data-exiting])))`;
      const rule = stacking.find((selector) => selector.includes(live)) ?? '';
      expect(rule, live).toContain(`.k-toast[data-exiting='${depth}']`);
    }
    // A swipe exit keeps the finger's offset, whatever the depth.
    expect(
      ruleOf(
        TOKENS_CODE,
        '.k-toast[data-exiting]:where(.k-toast--exit-left, .k-toast--exit-right, .k-toast--exit-down)',
      ),
    ).toContain('transform: translate(var(--toast-dx), var(--toast-dy));');
    // Toast.tsx renders the depth it recorded.
    expect(TOAST_TSX).toContain('data-exiting={leaving ? (item.exitDepth ?? 0) : undefined}');
  });

  it('TO-4: the swipe offset is two declared custom properties; the card owns its touches', () => {
    const card = ruleOf(TOKENS_CODE, '.k-toast');
    expect(card).toContain('--toast-dx: 0px;');
    expect(card).toContain('--toast-dy: 0px;');
    expect(card).toContain('transform: translate(var(--toast-dx), var(--toast-dy));');
    expect(card).toContain('touch-action: none;');
    expect(card).toMatch(/transition: transform var\(--dur-fast\)/);
    expect(DEFINED.has('--toast-dx') && DEFINED.has('--toast-dy')).toBe(true);
  });

  it('TO-5: a real exit — k-toast-out on .k-toast--leaving, faster than the entry', () => {
    expect(TOKENS_CODE).toContain('@keyframes k-toast-out {');
    for (const dir of ['left', 'right', 'down']) {
      expect(TOKENS_CODE, dir).toContain(`@keyframes k-toast-out-${dir} {`);
      expect(ruleOf(TOKENS_CODE, `.k-toast--exit-${dir}`)).toContain(
        `animation-name: k-toast-out-${dir};`,
      );
    }
    const leaving = ruleOf(TOKENS_CODE, '.k-toast--leaving');
    expect(leaving).toMatch(
      /animation: k-toast-out var\(--dur-fast\) var\(--ease-accel\) forwards;/,
    );
    expect(leaving).toContain('pointer-events: none;');
    expect(ruleOf(TOKENS_CODE, '.k-toast')).toMatch(/animation: k-toast-in var\(--dur-base\)/);
    // The old "enter-only / immediate removal" note is gone.
    expect(TOKENS_CSS).not.toMatch(/Enter-only animation/i);
  });

  it('the action label clears 4.5:1 on the toast in BOTH themes, at rest and under its hover wash', () => {
    const value = (rule: string, prop: string): string =>
      (new RegExp(`(?:^|[\\s;])${prop}:\\s*([^;]+);`).exec(rule)?.[1] ?? '')
        .replace(/\s+/g, ' ')
        .trim();
    const toastBg = value(ruleOf(TOKENS_CODE, '.k-toast'), 'background');
    expect(toastBg).toBe('var(--elevated)');
    // A dark notice in both themes: `color-scheme` switches every token on it.
    expect(ruleOf(TOKENS_CODE, '.k-toast')).toContain('color-scheme: dark;');
    const ink = value(ruleOf(TOKENS_CODE, '.k-toast__action'), 'color');
    const hover = blocksOf(TOKENS_CODE, '@media (hover: hover)')
      .map((b) => b.body)
      .join('\n');
    const wash = value(ruleOf(hover, '.k-toast__action:hover'), 'background');
    // A `color-mix(in oklab, X p%, transparent)` wash is X at alpha p, painted
    // over the toast (sRGB source-over, as the browser composites it).
    const washed = (bg: string, theme: Theme): string => {
      const ld = /^light-dark\((.*)\)$/s.exec(wash);
      const pick =
        ld === null ? wash : (splitTopLevel(ld[1] ?? '')[theme === 'light' ? 0 : 1] ?? '');
      const m = /^color-mix\(in oklab, (.+) ([\d.]+)%, transparent\)$/.exec(pick.trim());
      if (m === null) throw new Error(`not a wash: ${pick}`);
      const top = parseCssColor(themeColor(m[1] ?? '', theme));
      const under = parseCssColor(bg);
      if (top === null || under === null) throw new Error('unparsable wash');
      const alpha = Number(m[2]) / 100;
      const channel = (a: number, b: number): string =>
        Math.round(a * alpha + b * (1 - alpha))
          .toString(16)
          .padStart(2, '0');
      return `#${channel(top.r, under.r)}${channel(top.g, under.g)}${channel(top.b, under.b)}`;
    };
    const bg = themeColor(toastBg, 'dark');
    const fg = themeColor(ink, 'dark');
    expect(contrastRatio(fg, bg), 'at rest').toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(fg, washed(bg, 'dark')), 'hovered').toBeGreaterThanOrEqual(4.5);
    // The icon that says how it went stands on the same ground.
    for (const tone of ['var(--positive)', 'var(--danger)']) {
      expect(contrast(tone, toastBg, 'dark'), tone).toBeGreaterThanOrEqual(3);
    }
  });

  it('a session moves the notices under its head: never over the dock, the next tap', () => {
    const phone = blocksOf(TOKENS_CODE, '@media (width < 840px)')
      .map((b) => b.body)
      .join('\n');
    const toasts = ruleOf(phone, ':root[data-session] .k-toasts');
    expect(toasts).toContain('top: calc(var(--safe-t) + 60px);');
    expect(toasts).toContain('bottom: auto;');
  });

  it('TO-6: fades only, on --dur-sheet, under BOTH reduced-motion switches', () => {
    expect(TOKENS_CODE).toContain('@keyframes k-toast-fade-in');
    expect(TOKENS_CODE).toContain('@keyframes k-toast-fade-out');
    const media = blocksOf(TOKENS_CODE, '@media (prefers-reduced-motion: reduce)')
      .map((b) => b.body)
      .find((body) => body.includes('.k-toast'));
    expect(ruleOf(media ?? '', '.k-toast')).toContain(
      'animation: k-toast-fade-in var(--dur-sheet) var(--ease-out);',
    );
    expect(ruleOf(media ?? '', '.k-toast--leaving')).toMatch(
      /animation: k-toast-fade-out .*--dur-sheet/,
    );
    expect(ruleOf(TOKENS_CODE, ':root[data-reduced-motion] .k-toast')).toContain(
      'animation: k-toast-fade-in var(--dur-sheet) var(--ease-out);',
    );
    expect(ruleOf(TOKENS_CODE, ':root[data-reduced-motion] .k-toast--leaving')).toMatch(
      /animation: k-toast-fade-out .*--dur-sheet/,
    );
    for (const name of ['k-toast-fade-in', 'k-toast-fade-out']) {
      const frames = blocksOf(TOKENS_CODE, `@keyframes ${name}`)[0]?.body ?? '';
      expect(frames, name).not.toContain('transform');
    }
  });
});

// ─── Plan-audit round 2 (kit-tokens): one display moment, tabular counters,
// shadows only under floating things and only in light (plan §3.1) ──────────

describe('one moment per screen (SPEC §8 Type)', () => {
  it('the page title is a sign (28/32, 700, tight); the tiers above it are the moments', () => {
    const title = ruleOf(TOKENS_CODE, '.k-pagehead__title');
    expect(title).toContain('font-size: var(--fs-display);');
    expect(title).toContain('line-height: var(--lh-display);');
    expect(title).toContain('font-weight: var(--fw-sign);');
    expect(title).toContain('letter-spacing: var(--ls-sign);');
    expect(title).not.toMatch(/--fs-(?:sign|numeral|countdown)/);
    // A moment is larger than a title, or it would not be one.
    const rem = (name: string): number => Number(/^([\d.]+)rem$/.exec(tokenText(name).trim())?.[1]);
    expect(rem('--fs-sign')).toBeGreaterThan(rem('--fs-display'));
    expect(rem('--fs-numeral')).toBeGreaterThan(rem('--fs-sign'));
  });

  it("the tiers above a title (--fs-sign and up) are reserved for the screens' own moments", () => {
    // Today's theme of the week (its names together), the summary ring
    // (.k-numeral), Review's question (the kit Situation at sign size, or the
    // name-first one), Rehearse's clock and lead-in digit, Off the mat's, and
    // the two stand-alone pages (crash, onboarding). A new class at that size
    // must be added here on purpose.
    expect(displaySelectors(SRC_DIR).map(selectorOf).sort()).toEqual(
      [
        '.k-countdown',
        '.k-countdown.rh-clock',
        // Off the mat's timer digits (§7), capped inside its 280 px ring,
        // and Compete's countdown to the competition ("D-14").
        '.k-countdown.om-clock',
        '.om-cd__days',
        '.k-crash__title',
        '.k-numeral',
        '.k-onboarding__title',
        '.k-when--sign',
        // Rehearse's next phase, on its own card before the clock starts.
        '.rh-intro__name',
        '.rv-situation--name',
        '.td-theme',
      ].sort(),
    );
  });

  it('a rendered PageHeader holds no display moment: it leaves the tier to the body', () => {
    const html = renderToStaticMarkup(
      createElement(PageHeader, {
        title: 'Review',
        subtitle: '2 / 5',
        back: { onBack: () => undefined },
        right: createElement('span', { className: 'k-num' }, 3),
      }),
    );
    expect(html).toContain('<h1 class="k-pagehead__title">Review</h1>');
    expect(displayMoments(html, displaySelectors(SRC_DIR))).toEqual([]);
  });

  it('counts the OUTERMOST element at that size: a sign wrapping a numeral is one moment', () => {
    const selectors = displaySelectors(SRC_DIR);
    const ring =
      '<div class="k-ring"><svg><circle class="k-ring__arc"></circle></svg>' +
      '<span class="k-ring__label"><span class="k-numeral">3</span></span></div>';
    expect(displayMoments(ring, selectors)).toEqual(['k-numeral']);
    const nested = '<p class="k-when--sign">x <b class="k-numeral">3</b></p>';
    expect(displayMoments(`<main>${ring}${nested}<input/></main>`, selectors)).toEqual([
      'k-numeral',
      'k-when--sign',
    ]);
    // A compound selector needs every class: a bare .rh-clock is not display.
    expect(displayMoments('<span class="rh-clock">0:40</span>', selectors)).toEqual([]);
  });
});

describe('numbers that change are tabular, words are not (SPEC §8 Type)', () => {
  const source = (path: string): string => readFileSync(join(SRC_DIR, 'app', path), 'utf8');

  // Inter's tabular figures widen the hyphen from 6.5 to 9.1 px and the brackets with it:
  // Rehearse's line read "First - person mental reps" (2026-12-29).
  it("a page's subtitle, a theme's score and a grade's interval are lines of words", () => {
    expect(ruleOf(TOKENS_CODE, '.k-pagehead__subtitle')).not.toContain('font-variant-numeric');
    const hint = [...TOKENS_CODE.matchAll(/\.k-graderow__hint \{([^}]*)\}/g)];
    expect(hint.length).toBeGreaterThan(0);
    expect(hint.map((m) => m[1]).join('')).not.toContain('font-variant-numeric');
    expect(source('screens/weekly/WeeklyThemePicker.tsx')).not.toContain('k-num');
  });

  it('a count that changes in place keeps them', () => {
    expect(ruleOf(TOKENS_CODE, '.num,\n.k-num')).toContain('font-variant-numeric: tabular-nums;');
    expect(source('ui/kit/SessionBar.tsx')).toContain('className="k-session__count k-num"');
  });
});

describe('shadows only under floating things, and only in light (plan §3.1 Surfaces)', () => {
  const QUICKNAV_CSS = SRC_CSS.get('src/app/screens/graph/graph-quicknav.css') ?? '';

  it('--shadow-color is light-only: its dark branch is transparent', () => {
    const value = tokenText('--shadow-color').trim();
    const ld = /^light-dark\((.*)\)$/s.exec(value);
    expect(ld, value).not.toBeNull();
    const [light, dark] = splitTopLevel(ld?.[1] ?? '');
    expect(dark).toBe('transparent');
    expect(Number(/\/\s*([\d.]+)\)$/.exec(light ?? '')?.[1])).toBeGreaterThan(0);
    // --shadow-float is built from it alone, so every float is light-only too.
    expect(tokenText('--shadow-float').match(/var\(--[a-z-]+\)/g)).toEqual([
      'var(--shadow-color)',
      'var(--shadow-color)',
    ]);
  });

  it('every drop shadow under src is light-only (--shadow-color / -float, or light-dark(…, transparent))', () => {
    // A ring (`0 0 0 <spread>`, focus / selection / hover halos) and an inset
    // marker are not elevation; any layer with an offset or a blur is. Nor is
    // the soft edge of the map's own colour around an open strip's ground: it
    // hides the lines that run under it, in both themes.
    const SOFT_EDGE = '0 0 14px 14px var(--map)';
    const offenders: string[] = [];
    const edges: string[] = [];
    let shadows = 0;
    for (const file of walk(SRC_DIR)) {
      if (!file.endsWith('.css')) continue;
      const css = code(readFileSync(file, 'utf8'), file);
      for (const decl of css.matchAll(/(?:^|[;{\s])box-shadow\s*:\s*([^;]+)/g)) {
        for (const layer of splitTopLevel((decl[1] ?? '').trim())) {
          if (layer === 'none' || layer.startsWith('inset ') || /^0 0 0 /.test(layer)) continue;
          if (layer === SOFT_EDGE) {
            edges.push(selectorAt(css, css.lastIndexOf('{', decl.index) - 1));
            continue;
          }
          shadows++;
          const lightOnly =
            layer === 'var(--shadow-float)' ||
            /var\(--shadow-color\)$/.test(layer) ||
            /light-dark\([^,]+,\s*transparent\)$/.test(layer);
          if (!lightOnly) offenders.push(`${file.slice(ROOT.length + 1)}: ${layer}`);
        }
      }
    }
    expect(offenders).toEqual([]);
    expect(edges).toEqual(['.g-plate']);
    expect(shadows).toBeGreaterThan(10); // not vacuous: the floats are scanned
  });

  it('in-flow controls cast none: the selected option reads by lightness step + hairline', () => {
    for (const selector of ['.k-seg__opt--on', '.k-toggle__knob', '.k-reveal__cta']) {
      const body = ruleOf(TOKENS_CODE, selector);
      expect(body, selector).not.toBe('');
      expect(body, selector).not.toContain('box-shadow');
    }
    expect(ruleOf(TOKENS_CODE, '.k-seg__opt')).toContain('border: 1px solid transparent;');
    expect(ruleOf(TOKENS_CODE, '.k-seg__opt--on')).toContain('border-color: var(--border);');
    // The tabs of the map's lists, eight of them: the one that is on is ink.
    const tab = ruleOf(QUICKNAV_CSS, '.g-qn-tab.is-active');
    expect(tab).toContain('background: var(--text-1);');
    expect(tab).toContain('color: var(--on-ink);');
    expect(tab).not.toContain('box-shadow');
  });

  it('the floating things keep their (light) shadow: sheet, toast; the capture stop sits in the bar', () => {
    expect(ruleOf(TOKENS_CODE, '.k-fab')).not.toContain('box-shadow');
    expect(ruleOf(TOKENS_CODE, '.k-toast')).toContain('box-shadow: var(--shadow-float);');
    expect(ruleOf(TOKENS_CODE, '.k-sheet')).toMatch(
      /box-shadow: 0 -8px 32px light-dark\([^,]+, transparent\);/,
    );
  });
});

describe('focus never hides behind the tab bar (WCAG 2.4.11; keyboard pass of 2026-12-17)', () => {
  it('the page keeps the bar’s height clear when the browser scrolls to what has focus', () => {
    expect(TOKENS_CSS).toMatch(
      /\nhtml \{[^}]*scroll-padding-bottom: calc\(var\(--bar-h\) \+ [^;]+\);/,
    );
  });
});

describe('a name in a list of names is never cut (SPEC §8 `.k-list--wrap`; review 2026-12-17)', () => {
  it('no stylesheet clamps or ellipsizes a row’s name beyond the kit’s one-line default', () => {
    const offenders: string[] = [];
    for (const file of walk(join(ROOT, 'src/app')).filter((f) => f.endsWith('.css'))) {
      const css = code(readFileSync(file, 'utf8'), file);
      for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = (m[1] ?? '').trim();
        if (!selector.includes('k-row__primary')) continue;
        // The kit's default row is one line; `.k-list--wrap` lifts it for lists of names.
        if (selector === '.k-row__primary') continue;
        if (/line-clamp|text-overflow:\s*ellipsis|white-space:\s*nowrap/.test(m[2] ?? '')) {
          offenders.push(`${relative(ROOT, file)}: ${selector}`);
        }
      }
    }
    // The search's answers once stopped at two lines, the rest drawn over the hint.
    expect(offenders).toEqual([]);
  });
});

/**
 * ui/color.ts: computed CSS colour serialisations → legacy sRGB strings that
 * consumers outside CSS (the theme-color meta) can use. Reference
 * values come from the CSS Color 4 OKLab matrices (and match Chrome's
 * `rgb(from …)` output for the dark --bg).
 */
import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  cssColorToLegacy,
  parseCssColor,
  relativeLuminance,
  resolveCssColor,
} from '../src/app/ui/color';

describe('parseCssColor / cssColorToLegacy', () => {
  it('passes legacy forms through normalised', () => {
    expect(cssColorToLegacy('#0C0D11')).toBe('#0c0d11');
    expect(cssColorToLegacy('#fff')).toBe('#ffffff');
    expect(cssColorToLegacy('#ffffff80')).toBe('rgba(255, 255, 255, 0.502)');
    expect(cssColorToLegacy('rgb(12, 13, 17)')).toBe('#0c0d11');
    expect(cssColorToLegacy('rgba(12, 13, 17, 0.5)')).toBe('rgba(12, 13, 17, 0.5)');
    expect(cssColorToLegacy('rgb(255 0 0 / 50%)')).toBe('rgba(255, 0, 0, 0.5)');
    expect(cssColorToLegacy('rgb(100% 0% 0%)')).toBe('#ff0000');
  });

  it('converts oklch() — the dark --bg oklch(0.16 0.008 265) is #0c0d11', () => {
    expect(cssColorToLegacy('oklch(0.16 0.008 265)')).toBe('#0c0d11');
    expect(cssColorToLegacy('oklch(0.975 0.004 265)')).toBe('#f5f7fa');
    expect(cssColorToLegacy('oklch(0.58 0.21 15)')).toBe('#da2751');
    expect(cssColorToLegacy('oklch(1 0 0)')).toBe('#ffffff');
    expect(cssColorToLegacy('oklch(1 0 0 / 0.08)')).toBe('rgba(255, 255, 255, 0.08)');
    expect(cssColorToLegacy('oklch(0.78 0.11 237deg)')).toBe('#6dc2f5');
    expect(cssColorToLegacy('oklch(0.16 none 265)')).toBe(cssColorToLegacy('oklch(0.16 0 265)'));
  });

  it('converts oklab() and color(srgb …) (Chrome computed forms)', () => {
    // oklab of oklch(0.16 0.008 265)
    expect(cssColorToLegacy('oklab(0.16 -0.000697 -0.00797)')).toBe('#0c0d11');
    expect(cssColorToLegacy('color(srgb 0.0452841 0.0519789 0.0658331)')).toBe('#0c0d11');
    expect(cssColorToLegacy('color(srgb 1 0 0 / 0.25)')).toBe('rgba(255, 0, 0, 0.25)');
  });

  it('clips out-of-gamut OKLCH to sRGB instead of failing', () => {
    const rgba = parseCssColor('oklch(0.5 0.3 155)');
    expect(rgba).not.toBeNull();
    expect(rgba?.r).toBe(0);
    expect(rgba?.g).toBeGreaterThan(0);
  });

  it('returns null for unresolved or unsupported input', () => {
    expect(cssColorToLegacy('')).toBeNull();
    expect(cssColorToLegacy('light-dark(#fff, #000)')).toBeNull();
    expect(cssColorToLegacy('var(--bg)')).toBeNull();
    expect(cssColorToLegacy('color-mix(in oklab, red 14%, white)')).toBeNull();
    expect(cssColorToLegacy('rebeccapurple')).toBeNull();
    expect(cssColorToLegacy('rgb(1, 2)')).toBeNull();
    expect(cssColorToLegacy('color(display-p3 1 0 0)')).toBeNull();
  });
});

describe('resolveCssColor', () => {
  it('short-circuits parsable input and returns null for the rest without a DOM', () => {
    expect(resolveCssColor('oklch(0.16 0.008 265)')).toBe('#0c0d11');
    expect(resolveCssColor('var(--nope)')).toBeNull();
  });
});

describe('relativeLuminance / contrastRatio (WCAG 2.x)', () => {
  it('spans 0 (black) to 1 (white) and 1:1 to 21:1', () => {
    expect(relativeLuminance({ r: 0, g: 0, b: 0, a: 1 })).toBe(0);
    expect(relativeLuminance({ r: 255, g: 255, b: 255, a: 1 })).toBeCloseTo(1, 6);
    expect(contrastRatio('#000', '#fff')).toBeCloseTo(21, 6);
    expect(contrastRatio('#fff', '#000')).toBeCloseTo(21, 6); // symmetric
    expect(contrastRatio('#fff', '#ffffff')).toBeCloseTo(1, 6);
  });

  it('accepts every parseCssColor form and matches known pairs', () => {
    // #767676 on white is the classic 4.54:1 AA boundary grey.
    expect(contrastRatio('#767676', 'rgb(255, 255, 255)')).toBeCloseTo(4.54, 2);
    // Dark-theme toggle track (--positive) under the surface ink.
    expect(contrastRatio('oklch(0.16 0.008 265)', 'oklch(0.78 0.15 155)')).toBeCloseTo(10.3, 1);
  });

  it('returns null when either colour does not parse', () => {
    expect(contrastRatio('var(--bg)', '#fff')).toBeNull();
    expect(contrastRatio('#fff', 'light-dark(#fff, #000)')).toBeNull();
  });
});

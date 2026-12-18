/**
 * CSS colour → legacy sRGB serialisation ('#rrggbb' or 'rgba(r, g, b, a)').
 *
 * tokens.css defines every colour with light-dark() + oklch() + color-mix().
 * Reading a custom property through getComputedStyle().getPropertyValue()
 * returns that text UNRESOLVED, and even a computed `color` comes back as
 * oklch()/oklab()/color(srgb …) (verified Chrome 153) — forms that consumers
 * outside CSS (the theme-color meta tag, ui/theme.ts) cannot take. resolveCssColor()
 * therefore (1) resolves the value through a probe element so light-dark(),
 * var() and color-mix() collapse to one colour, then (2) converts the computed
 * serialisation with the CSS Color 4 reference math (OKLab → linear sRGB).
 */

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const LEGACY_HEX = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function channel(v: number): number {
  return Math.round(clamp01(v) * 255);
}

/** Parses one numeric CSS component ('0.16', '16%', '265deg', 'none'). */
function num(token: string, percentBase = 1): number | null {
  if (token === 'none') return 0;
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg)?$/i.exec(token);
  if (m === null) return null;
  const value = Number(m[1]);
  if (!Number.isFinite(value)) return null;
  return m[2] === '%' ? (value / 100) * percentBase : value;
}

/** Splits 'a b c / d' or 'a, b, c, d' into components + optional alpha. */
function components(body: string): { parts: string[]; alpha: number | null } | null {
  const [main, alphaRaw] = body.split('/').map((s) => s.trim());
  const parts = main === undefined || main === '' ? [] : main.split(/[\s,]+/).filter(Boolean);
  let alpha: number | null = null;
  if (alphaRaw !== undefined) {
    alpha = num(alphaRaw);
    if (alpha === null) return null;
  } else if (parts.length === 4) {
    // Legacy rgba(r, g, b, a) — alpha rides as the 4th comma component.
    alpha = num(parts[3] ?? '');
    if (alpha === null) return null;
    parts.length = 3;
  }
  return { parts, alpha };
}

function linearToSrgb(c: number): number {
  const v = clamp01(c);
  return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

/** OKLab → sRGB (gamma-encoded, clipped to gamut). CSS Color 4 §10.3 matrices. */
function oklabToSrgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  return [
    linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/**
 * Parses a CSS colour serialisation into 8-bit sRGB + alpha. Supported:
 * #hex (3/4/6/8), rgb()/rgba() (legacy or modern syntax, numbers or %),
 * color(srgb …), oklch(), oklab(). Anything else (keywords, light-dark(),
 * var(), color-mix()) returns null — resolve those through the DOM first.
 */
export function parseCssColor(input: string): Rgba | null {
  const value = input.trim().toLowerCase();
  if (LEGACY_HEX.test(value)) {
    const hex = value.slice(1);
    const wide = hex.length >= 6;
    const at = (i: number) => {
      const s = wide ? hex.slice(i * 2, i * 2 + 2) : (hex[i] ?? '0').repeat(2);
      return parseInt(s, 16);
    };
    const hasAlpha = hex.length === 4 || hex.length === 8;
    return { r: at(0), g: at(1), b: at(2), a: hasAlpha ? at(3) / 255 : 1 };
  }
  const fn = /^([a-z-]+)\((.*)\)$/.exec(value);
  if (fn === null) return null;
  const name = fn[1] ?? '';
  const body = fn[2] ?? '';
  const parsed = components(name === 'color' ? body.replace(/^srgb\s+/, '') : body);
  if (parsed === null || parsed.parts.length !== 3) return null;
  if (name === 'color' && !/^srgb\s/.test(body)) return null;
  const [p0, p1, p2] = parsed.parts as [string, string, string];
  const a = parsed.alpha ?? 1;

  if (name === 'rgb' || name === 'rgba') {
    const r = num(p0, 255);
    const g = num(p1, 255);
    const b = num(p2, 255);
    if (r === null || g === null || b === null) return null;
    return { r: channel(r / 255), g: channel(g / 255), b: channel(b / 255), a: clamp01(a) };
  }
  if (name === 'color') {
    const r = num(p0);
    const g = num(p1);
    const b = num(p2);
    if (r === null || g === null || b === null) return null;
    return { r: channel(r), g: channel(g), b: channel(b), a: clamp01(a) };
  }
  if (name === 'oklab' || name === 'oklch') {
    const L = num(p0);
    const c1 = num(p1, name === 'oklab' ? 0.4 : 0.4);
    const c2 = num(p2, name === 'oklab' ? 0.4 : 1);
    if (L === null || c1 === null || c2 === null) return null;
    let labA = c1;
    let labB = c2;
    if (name === 'oklch') {
      const hue = (c2 * Math.PI) / 180;
      labA = c1 * Math.cos(hue);
      labB = c1 * Math.sin(hue);
    }
    const [r, g, b] = oklabToSrgb(L, labA, labB);
    return { r: channel(r), g: channel(g), b: channel(b), a: clamp01(a) };
  }
  return null;
}

/** '#rrggbb' when opaque, 'rgba(r, g, b, a)' otherwise — the legacy sRGB forms. */
export function formatLegacyColor({ r, g, b, a }: Rgba): string {
  if (a >= 1) {
    return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  }
  return `rgba(${r}, ${g}, ${b}, ${Math.round(a * 1000) / 1000})`;
}

/** Pure conversion for an already-computed colour string; null if unparsable. */
export function cssColorToLegacy(input: string): string | null {
  const rgba = parseCssColor(input);
  return rgba === null ? null : formatLegacyColor(rgba);
}

/**
 * Resolves ANY CSS colour value (a var() token reference, light-dark(), color-mix(), …)
 * to a legacy sRGB string using the live document's theme. Returns null when
 * there is no DOM or the value cannot be resolved — callers keep a fallback.
 */
export function resolveCssColor(value: string): string | null {
  const direct = cssColorToLegacy(value);
  if (direct !== null) return direct;
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return null;
  const host = document.body ?? document.documentElement;
  const probe = document.createElement('span');
  probe.style.display = 'none';
  probe.style.color = value;
  if (probe.style.color === '') return null; // rejected by the CSS parser
  host.appendChild(probe);
  try {
    return cssColorToLegacy(getComputedStyle(probe).color);
  } finally {
    probe.remove();
  }
}

/** WCAG 2.x relative luminance of an sRGB colour (alpha ignored). */
export function relativeLuminance({ r, g, b }: Rgba): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * WCAG contrast ratio (1–21) between two parsable colours (see parseCssColor);
 * null when either does not parse. AA: 4.5 for text, 3 for large text and
 * non-text indicators (1.4.11).
 */
export function contrastRatio(a: string, b: string): number | null {
  const pa = parseCssColor(a);
  const pb = parseCssColor(b);
  if (pa === null || pb === null) return null;
  const la = relativeLuminance(pa);
  const lb = relativeLuminance(pb);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

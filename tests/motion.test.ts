/**
 * Motion presets (src/app/ui/motion.ts) and the reduced-motion preference
 * (screens/settings/motionStore.ts): the documented spring numbers, every
 * preset a valid spring Transition, JS durations/easings mirroring the CSS
 * --dur-* / --ease-* tokens, no inline spring literal left under src outside
 * motion.ts, the :root[data-reduced-motion] CSS mirror of the media query,
 * and the MotionConfig wiring at the root.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { durations, easings, springs, tween } from '../src/app/ui/motion';
import {
  applyReducedMotion,
  getReducedMotion,
  REDUCED_MOTION_KEY,
  setReducedMotion,
  subscribeReducedMotion,
  toMotionConfigReducedMotion,
} from '../src/app/screens/settings/motionStore';
import { entryKind, listDir } from './helpers/walk';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = join(ROOT, 'src');
const MOTION_TS = 'src/app/ui/motion.ts';
const TOKENS_CSS = readFileSync(join(SRC_DIR, 'app/ui/tokens.css'), 'utf8');
const APP_TSX = readFileSync(join(SRC_DIR, 'app/App.tsx'), 'utf8');
const MAIN_TSX = readFileSync(join(SRC_DIR, 'app/main.tsx'), 'utf8');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of listDir(dir)) {
    const full = join(dir, entry);
    const kind = entryKind(full);
    if (kind === null) continue;
    if (kind === 'dir') walk(full, out);
    else if (/\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

/** First `--name: value;` declaration in tokens.css (the base :root block). */
function firstToken(name: string): string {
  const m = new RegExp(`^\\s*${name}:\\s*([^;]+);`, 'm').exec(TOKENS_CSS);
  if (m === null) throw new Error(`${name} not defined in tokens.css`);
  return m[1] ?? '';
}

/** Damping ratio for a unit-mass spring. */
function dampingRatio(stiffness: number, damping: number): number {
  return damping / (2 * Math.sqrt(stiffness));
}

describe('motion.ts spring presets', () => {
  it('carries the documented M3-derived numbers', () => {
    expect(springs).toEqual({
      uiFast: { type: 'spring', stiffness: 1400, damping: 67 },
      ui: { type: 'spring', stiffness: 700, damping: 48 },
      uiSlow: { type: 'spring', stiffness: 300, damping: 31 },
      gesture: { type: 'spring', stiffness: 380, damping: 31 },
      effects: { type: 'spring', stiffness: 1600, damping: 80 },
    });
  });

  it('every preset is a valid spring Transition (positive stiffness/damping)', () => {
    for (const [name, preset] of Object.entries(springs)) {
      expect(preset.type, name).toBe('spring');
      expect(Number.isFinite(preset.stiffness) && preset.stiffness > 0, name).toBe(true);
      expect(Number.isFinite(preset.damping) && preset.damping > 0, name).toBe(true);
    }
  });

  it('only gesture overshoots visibly; effects never overshoots', () => {
    // ζ ≈ 0.9 for the ui family (no visible bounce), 0.8 for gesture
    // (visible landing), 1.0 for effects (critically damped colour/opacity).
    for (const name of ['uiFast', 'ui', 'uiSlow'] as const) {
      const z = dampingRatio(springs[name].stiffness, springs[name].damping);
      expect(z, name).toBeGreaterThan(0.85);
      expect(z, name).toBeLessThan(1);
    }
    const gesture = dampingRatio(springs.gesture.stiffness, springs.gesture.damping);
    expect(gesture).toBeGreaterThan(0.75);
    expect(gesture).toBeLessThan(0.85);
    expect(dampingRatio(springs.effects.stiffness, springs.effects.damping)).toBeCloseTo(1, 5);
  });
});

describe('motion.ts durations / easings mirror the CSS tokens', () => {
  it('durations (seconds) equal --dur-* (ms)', () => {
    for (const [name, seconds] of Object.entries(durations)) {
      expect(firstToken(`--dur-${name}`), name).toBe(`${Math.round(seconds * 1000)}ms`);
    }
  });

  it('easings equal the --ease-* cubic-bezier control points', () => {
    const cssName = { easeOut: 'out', decel: 'decel', accel: 'accel', sheet: 'sheet' } as const;
    for (const [name, points] of Object.entries(easings)) {
      const token = firstToken(`--ease-${cssName[name as keyof typeof cssName]}`);
      const m = /cubic-bezier\(([^)]+)\)/.exec(token);
      expect(m, name).not.toBeNull();
      const parsed = (m?.[1] ?? '').split(',').map((s) => Number(s.trim()));
      expect(parsed, name).toEqual(points);
    }
  });

  it('tween() builds a tween Transition from the presets', () => {
    expect(tween()).toEqual({ type: 'tween', duration: 0.22, ease: [0.2, 0, 0, 1] });
    expect(tween('slow', 'decel')).toEqual({
      type: 'tween',
      duration: 0.32,
      ease: [0.05, 0.7, 0.1, 1],
    });
  });
});

describe('no inline spring literal under src (motion.ts is the only source)', () => {
  it('finds `type: "spring"` nowhere but motion.ts', () => {
    const offenders: string[] = [];
    for (const file of walk(SRC_DIR)) {
      const rel = relative(ROOT, file);
      if (rel === MOTION_TS) continue;
      if (/type:\s*['"]spring['"]/.test(readFileSync(file, 'utf8'))) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it('the three former call sites use a preset', () => {
    expect(readFileSync(join(SRC_DIR, 'app/ui/kit/Sheet.tsx'), 'utf8')).toContain(
      'springs.gesture',
    );
    // EditorSheet is a Sheet variant now: no motion of its own.
    const editorSheet = readFileSync(join(SRC_DIR, 'app/screens/library/EditorSheet.tsx'), 'utf8');
    expect(editorSheet).toContain("from '../../ui/kit/Sheet'");
    expect(editorSheet).not.toContain('motion/react');
    expect(readFileSync(join(SRC_DIR, 'app/screens/review/ReviewScreen.tsx'), 'utf8')).toContain(
      'transition={springs.ui}',
    );
  });
});

describe('the spinner waits before it shows (2026-12-29)', () => {
  it('a read shorter than 200 ms shows nothing; the wrapper fades in, the disc only turns', () => {
    const wrapper = /\n\.k-spinner \{([\s\S]*?)\}/.exec(TOKENS_CSS)?.[1] ?? '';
    expect(wrapper).toContain(
      'animation: k-spinner-in var(--dur-base) var(--ease-out) 200ms both;',
    );
    expect(TOKENS_CSS).toMatch(/@keyframes k-spinner-in \{\s*from \{\s*opacity: 0;/);
    // A button's own (Spinner inline) has no wrapper: it answers the tap at once.
    const disc = /\n\.k-spinner__disc \{([\s\S]*?)\}/.exec(TOKENS_CSS)?.[1] ?? '';
    expect(disc).toContain('animation: k-spin 0.8s linear infinite;');
  });

  it('one status a wait: the spinner says what loads, and stands in no other', () => {
    for (const file of walk(SRC_DIR).filter((path) => path.endsWith('.tsx'))) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/role="status"[^>]*>\s*<Spinner/);
    }
    for (const file of [
      'screens/offmat/OffmatScreen.tsx',
      'screens/rules/RulesScreen.tsx',
      'screens/library/LibraryResults.tsx',
      'search/SearchSheet.tsx',
    ]) {
      const source = readFileSync(join(SRC_DIR, 'app', file), 'utf8');
      expect(source, file).toMatch(/<Spinner label=\{(?:SEARCH_)?COPY\.loading\} \/>/);
    }
  });
});

describe('reduced motion wiring', () => {
  it('tokens.css keys :root[data-reduced-motion] on the same overrides as the media query', () => {
    const block = /:root\[data-reduced-motion\]\s*\{([\s\S]*?)\}/.exec(TOKENS_CSS)?.[1] ?? '';
    expect(block).not.toBe('');
    for (const dur of ['--dur-instant', '--dur-fast', '--dur-base', '--dur-slow']) {
      expect(block).toContain(`${dur}: 0ms`);
    }
    expect(block).toContain('--dur-sheet: 150ms');
    // Looping attention pulses stop; the spinner is never touched.
    expect(TOKENS_CSS).toMatch(/:root\[data-reduced-motion\] \.k-mastery--pulse/);
    expect(TOKENS_CSS).not.toMatch(/:root\[data-reduced-motion\][^{]*k-spinner/);
  });

  it('App.tsx wraps the tree in <MotionConfig reducedMotion> and main.tsx inits the store', () => {
    expect(APP_TSX).toMatch(/import \{ MotionConfig \} from ['"]motion\/react['"]/);
    expect(APP_TSX).toMatch(/<MotionConfig reducedMotion=\{toMotionConfigReducedMotion\(/);
    expect(MAIN_TSX).toContain('initReducedMotion();');
  });

  it('maps the preference onto the MotionConfig union', () => {
    expect(toMotionConfigReducedMotion('reduce')).toBe('always');
    expect(toMotionConfigReducedMotion('system')).toBe('user');
  });

  it('with the live OS value the MotionConfig value is explicit (an OS change applies at once)', () => {
    expect(toMotionConfigReducedMotion('system', true)).toBe('always');
    expect(toMotionConfigReducedMotion('system', false)).toBe('never');
    expect(toMotionConfigReducedMotion('reduce', false)).toBe('always');
    expect(APP_TSX).toMatch(/toMotionConfigReducedMotion\(reducedMotion, osReducedMotion\)/);
  });
});

describe('reduced-motion preference store', () => {
  const store = new Map<string, string>();
  let dataset: Record<string, string>;

  beforeEach(() => {
    store.clear();
    dataset = {};
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    vi.stubGlobal('document', { documentElement: { dataset } });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('defaults to system; unknown stored values read as system', () => {
    expect(getReducedMotion()).toBe('system');
    store.set(REDUCED_MOTION_KEY, 'always');
    expect(getReducedMotion()).toBe('system');
  });

  it('persists reduce, removes the key for system, and mirrors <html data-reduced-motion>', () => {
    setReducedMotion('reduce');
    expect(store.get(REDUCED_MOTION_KEY)).toBe('reduce');
    expect(getReducedMotion()).toBe('reduce');
    expect(dataset.reducedMotion).toBe('reduce');
    setReducedMotion('system');
    expect(store.has(REDUCED_MOTION_KEY)).toBe(false);
    expect(getReducedMotion()).toBe('system');
    expect('reducedMotion' in dataset).toBe(false);
  });

  it('applyReducedMotion reads the stored preference by default', () => {
    store.set(REDUCED_MOTION_KEY, 'reduce');
    applyReducedMotion();
    expect(dataset.reducedMotion).toBe('reduce');
  });

  it('notifies subscribers on change and supports unsubscribe', () => {
    const fn = vi.fn();
    const off = subscribeReducedMotion(fn);
    setReducedMotion('reduce');
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    setReducedMotion('system');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('survives a missing localStorage / document (private mode, non-browser)', () => {
    vi.stubGlobal('localStorage', undefined);
    vi.stubGlobal('document', undefined);
    expect(getReducedMotion()).toBe('system');
    expect(() => setReducedMotion('reduce')).not.toThrow();
    expect(() => applyReducedMotion('reduce')).not.toThrow();
  });
});

/**
 * Reduced-motion preference store (plan §3.1 "Motion"): an in-app "Reduce
 * motion" toggle next to the OS setting, because iOS/Android hide theirs
 * deep in accessibility menus and some people only want it for THIS app.
 *
 * - Persists under 'matmind.reduced-motion' ('reduce'; absent = 'system',
 *   i.e. follow prefers-reduced-motion).
 * - Two consumers: `<MotionConfig reducedMotion>` in App.tsx (motion/react
 *   turns transform/layout animations into instant sets) and tokens.css,
 *   which keys `:root[data-reduced-motion]` on the same duration overrides as
 *   the media query — so CSS transitions collapse too.
 * - The OS setting is read LIVE here as well (`useOsReducedMotion`). motion's
 *   own `useReducedMotion()` reads the media query once and never
 *   re-renders (facts-react-motion G-M1), so under `reducedMotion="user"`
 *   turning on Android's "Remove animations" with the PWA open stopped the
 *   CSS half while every sheet and camera move kept springing until a
 *   reload. App.tsx therefore hands MotionConfig an explicit
 *   'always' / 'never', and the graph's JS animations read
 *   `useReducedMotionActive()`: the same two inputs, both live.
 *
 * Same shape as settingsStore.ts / ui/theme.ts: imperative get/set, a
 * subscribe, and a useSyncExternalStore hook.
 */
import { useSyncExternalStore } from 'react';
import type { MotionConfigProps } from 'motion/react';

export const REDUCED_MOTION_KEY = 'matmind.reduced-motion';

/** 'system' = follow prefers-reduced-motion; 'reduce' = always reduce. */
export type ReducedMotionPreference = 'system' | 'reduce';

const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

/**
 * The value a refused write keeps for the session (private mode, a quota):
 * it wins over storage until a write lands or another tab writes. The getter
 * used to re-read storage, so the switch snapped back while the page kept
 * the new value (max review run 5, motionStore.ts:93).
 */
let sessionValue: ReducedMotionPreference | null = null;

/** Stored preference; anything missing or unknown reads as 'system'. */
export function getReducedMotion(): ReducedMotionPreference {
  if (sessionValue !== null) return sessionValue;
  try {
    return localStorage.getItem(REDUCED_MOTION_KEY) === 'reduce' ? 'reduce' : 'system';
  } catch {
    return 'system';
  }
}

/**
 * The value `<MotionConfig reducedMotion>` wants for a preference. With the
 * live OS value it is always explicit; without one 'system' defers to
 * motion's own (read-once) media query.
 */
export function toMotionConfigReducedMotion(
  pref: ReducedMotionPreference,
  osReduced?: boolean,
): NonNullable<MotionConfigProps['reducedMotion']> {
  if (pref === 'reduce') return 'always';
  if (osReduced === undefined) return 'user';
  return osReduced ? 'always' : 'never';
}

const OS_QUERY = '(prefers-reduced-motion: reduce)';

function osQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  return window.matchMedia(OS_QUERY);
}

function subscribeOs(onChange: () => void): () => void {
  const query = osQuery();
  if (query === null) return () => undefined;
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/** The OS `prefers-reduced-motion` setting right now. */
export function getOsReducedMotion(): boolean {
  return osQuery()?.matches ?? false;
}

/** Mirrors the preference onto <html data-reduced-motion> for tokens.css. */
export function applyReducedMotion(pref: ReducedMotionPreference = getReducedMotion()): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (pref === 'reduce') root.dataset.reducedMotion = 'reduce';
  else delete root.dataset.reducedMotion;
}

export function setReducedMotion(pref: ReducedMotionPreference): void {
  try {
    if (pref === 'reduce') localStorage.setItem(REDUCED_MOTION_KEY, 'reduce');
    else localStorage.removeItem(REDUCED_MOTION_KEY);
    sessionValue = null;
  } catch {
    // Private mode / quota — keep the in-session value only.
    sessionValue = pref;
  }
  applyReducedMotion(pref);
  emit();
}

export function subscribeReducedMotion(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Reactive read: App.tsx (MotionConfig) and the Settings toggle. */
export function useReducedMotionPreference(): ReducedMotionPreference {
  return useSyncExternalStore(subscribeReducedMotion, getReducedMotion, () => 'system');
}

/** The OS `prefers-reduced-motion` setting, re-rendering when it changes. */
export function useOsReducedMotion(): boolean {
  return useSyncExternalStore(subscribeOs, getOsReducedMotion, () => false);
}

/**
 * Reduce motion right now: the in-app toggle OR the OS setting, both live —
 * for JS-driven animations that `<MotionConfig>` does not reach (a value
 * `animate()` ignores it, facts-react-motion 3.4.5): the graph camera, fan
 * emergence and node moves.
 */
export function useReducedMotionActive(): boolean {
  const preference = useReducedMotionPreference();
  const os = useOsReducedMotion();
  return preference === 'reduce' || os;
}

let initialized = false;

/**
 * Call once at app start (main.tsx, next to initTheme): applies the stored
 * preference to <html> and mirrors cross-tab changes (storage event).
 */
export function initReducedMotion(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  applyReducedMotion();
  window.addEventListener('storage', (e) => {
    // e.key === null: another tab cleared the whole storage.
    if (e.key === REDUCED_MOTION_KEY || e.key === null) {
      sessionValue = null;
      applyReducedMotion();
      emit();
    }
  });
}

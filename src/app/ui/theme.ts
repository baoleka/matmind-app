/**
 * Theme store (plan §3.1 "Theme"): System / Dark / Light three-way.
 *
 * - The preference persists in localStorage under 'matmind.theme' ('dark' |
 *   'light'; absent = system). index.html reads the same key in an inline
 *   script and sets <html data-theme> BEFORE first paint, so this module only
 *   keeps the attribute and the browser-chrome colour in sync afterwards.
 * - tokens.css picks the palette through `color-scheme` + light-dark():
 *   :root[data-theme="dark|light"] forces it, no attribute means system.
 * - The theme-color meta is refreshed from the RESOLVED body background
 *   (custom properties read back unresolved — see ui/color.ts) on every
 *   change, including OS scheme flips while the preference is 'system'.
 */
import { useSyncExternalStore } from 'react';
import { resolveCssColor } from './color';

export const THEME_KEY = 'matmind.theme';

export type ThemePreference = 'system' | 'dark' | 'light';
export type ResolvedTheme = 'dark' | 'light';

export const THEME_OPTIONS: readonly { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];

const DARK_QUERY = '(prefers-color-scheme: dark)';
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'dark' || value === 'light';
}

/**
 * The value a refused write keeps for the session (private mode, a quota):
 * it wins over storage until a write lands or another tab writes. The getter
 * used to re-read storage, so the page repainted under a control showing the
 * old value (max review run 5, motionStore.ts:93).
 */
let sessionValue: ThemePreference | null = null;

/** Stored preference; anything missing or unknown reads as 'system'. */
export function getTheme(): ThemePreference {
  if (sessionValue !== null) return sessionValue;
  try {
    const stored = localStorage.getItem(THEME_KEY);
    return isThemePreference(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

/** The theme actually on screen for a preference (system → media query). */
export function resolveTheme(pref: ThemePreference = getTheme()): ResolvedTheme {
  if (pref !== 'system') return pref;
  try {
    return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light';
  } catch {
    return 'dark';
  }
}

function syncThemeColorMeta(): void {
  const body = document.body;
  if (body === null) return;
  const color = resolveCssColor(getComputedStyle(body).backgroundColor);
  if (color === null) return;
  let meta = document.head.querySelector<HTMLMetaElement>('meta[name="theme-color"][data-managed]');
  if (meta === null) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.setAttribute('data-managed', '');
    // The first theme-color meta in document order wins, so the managed one
    // goes ahead of the media-scoped pair index.html ships for the pre-JS paint.
    document.head.insertBefore(meta, document.head.firstChild);
  }
  meta.content = color;
}

/** Writes data-theme (removed for 'system') and refreshes the theme-color meta. */
export function applyTheme(pref: ThemePreference = getTheme()): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (pref === 'system') root.removeAttribute('data-theme');
  else root.dataset.theme = pref;
  syncThemeColorMeta();
}

export function setTheme(pref: ThemePreference): void {
  try {
    if (pref === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, pref);
    sessionValue = null;
  } catch {
    // Private mode / quota — keep the in-session value only.
    sessionValue = pref;
  }
  applyTheme(pref);
  emit();
}

export function subscribeTheme(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Reactive read for screens (the Settings "Appearance" control). */
export function useTheme(): ThemePreference {
  return useSyncExternalStore(subscribeTheme, getTheme, () => 'system');
}

let initialized = false;

/**
 * Call once at app start: applies the stored preference, follows OS scheme
 * changes while on 'system', and mirrors cross-tab changes (storage event).
 */
export function initTheme(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  applyTheme();
  try {
    window.matchMedia(DARK_QUERY).addEventListener('change', () => {
      if (getTheme() === 'system') applyTheme('system');
    });
  } catch {
    // matchMedia unavailable (non-browser) — nothing to follow.
  }
  window.addEventListener('storage', (e) => {
    // e.key === null: another tab cleared the whole storage.
    if (e.key === THEME_KEY || e.key === null) {
      sessionValue = null;
      applyTheme();
      emit();
    }
  });
}

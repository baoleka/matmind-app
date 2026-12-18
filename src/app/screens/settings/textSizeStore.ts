/**
 * Text-size preference store (plan Phase 4 "Settings (theme, text size, …)";
 * phase4 spec §2.2): S / M / L / XL scale every text size in the app while
 * taps, spacing and radii stay put.
 *
 * - Persists under 'matmind.text-size' ('sm' | 'lg' | 'xl'; absent = 'md').
 * - Mirrored onto `<html data-text-size>` (the attribute is REMOVED for 'md').
 *   tokens.css keys `--text-scale` on it (0.9 / 1.125 / 1.25) and sets
 *   `html { font-size: calc(1rem * var(--text-scale)) }`: the whole type scale
 *   is rem, so it follows — and a larger browser default is multiplied, never
 *   overridden. `--sp-*`, `--touch`, `--row-h`, `--r-*` stay px on purpose.
 * - index.html's pre-paint script reads the same key, so the first paint is
 *   already at the chosen size (no reflow once the app boots).
 * - In-memory fallback: when storage is missing or a write throws (private
 *   mode, quota, plain-node tests) the value is kept for the session, like
 *   `settingsStore.createSetting`.
 *
 * Same shape as motionStore.ts / ui/theme.ts: imperative get/set, a
 * subscribe, a useSyncExternalStore hook and an idempotent init.
 */
import { useSyncExternalStore } from 'react';

export const TEXT_SIZE_KEY = 'matmind.text-size';

export type TextSizePreference = 'sm' | 'md' | 'lg' | 'xl';

/** The Settings segmented control, smallest first. */
export const TEXT_SIZE_OPTIONS: readonly { value: TextSizePreference; label: string }[] = [
  { value: 'sm', label: 'S' },
  { value: 'md', label: 'M' },
  { value: 'lg', label: 'L' },
  { value: 'xl', label: 'XL' },
];

/** The `--text-scale` each preference sets (tokens.css `:root[data-text-size]`). */
export const TEXT_SCALE: Readonly<Record<TextSizePreference, number>> = {
  sm: 0.9,
  md: 1,
  lg: 1.125,
  xl: 1.25,
};

const listeners = new Set<() => void>();
/** Session value when storage is unavailable; `null` = read storage. */
let memory: TextSizePreference | null = null;

function emit(): void {
  for (const fn of listeners) fn();
}

/** 'md' unless the raw value is exactly 'sm', 'lg' or 'xl'. */
export function parseTextSize(raw: string | null): TextSizePreference {
  return raw === 'sm' || raw === 'lg' || raw === 'xl' ? raw : 'md';
}

/** Stored preference; missing, unknown or unreadable reads as 'md'. */
export function getTextSize(): TextSizePreference {
  if (memory !== null) return memory;
  try {
    return parseTextSize(localStorage.getItem(TEXT_SIZE_KEY));
  } catch {
    return 'md';
  }
}

/** Mirrors the preference onto <html data-text-size> ('md' removes it). */
export function applyTextSize(pref: TextSizePreference = getTextSize()): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (pref === 'md') delete root.dataset.textSize;
  else root.dataset.textSize = pref;
}

export function setTextSize(pref: TextSizePreference): void {
  try {
    if (pref === 'md') localStorage.removeItem(TEXT_SIZE_KEY);
    else localStorage.setItem(TEXT_SIZE_KEY, pref);
    memory = null;
  } catch {
    // Private mode / quota — keep the in-session value only.
    memory = pref;
  }
  applyTextSize(pref);
  emit();
}

export function subscribeTextSize(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Reactive read for the Settings control; the server snapshot is 'md'. */
export function useTextSize(): TextSizePreference {
  return useSyncExternalStore(subscribeTextSize, getTextSize, () => 'md');
}

let initialized = false;

/**
 * Call once at app start (main.tsx, next to initTheme): applies the stored
 * preference to <html> and mirrors cross-tab changes (storage event).
 */
export function initTextSize(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  applyTextSize();
  window.addEventListener('storage', (e) => {
    // e.key === null: another tab cleared the whole storage.
    if (e.key !== TEXT_SIZE_KEY && e.key !== null) return;
    memory = null;
    applyTextSize();
    emit();
  });
}

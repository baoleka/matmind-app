/**
 * Haptics preference store (plan §3.2 "Haptics: … settings toggle"; phase4
 * spec §1.1, §3.4 S-3 / S-4): one switch for every vibration in the app.
 *
 * - Persists under 'matmind.haptics'; default ON — only an explicit '0'
 *   turns it off (the AI toggle's convention).
 * - The gate lives in `pwa/haptics.ts` — the single choke point every
 *   vibration goes through — so no call site reads this store.
 * - `hapticsSupported()` is a feature test, not a call: Firefox dropped
 *   `navigator.vibrate` in 129 and iOS never had it, so Settings shows the
 *   row disabled there ("Not supported in this browser").
 * - In-memory fallback: when storage is missing or a write throws (private
 *   mode, quota, plain-node tests) the value is kept for the session.
 *
 * Same shape as motionStore.ts: imperative get/set, a subscribe, a
 * useSyncExternalStore hook and an idempotent init (the storage-event
 * mirror). It must not import pwa/haptics.ts, which imports it.
 */
import { useSyncExternalStore } from 'react';

export const HAPTICS_KEY = 'matmind.haptics';

const listeners = new Set<() => void>();
/** Session value when storage is unavailable; `null` = read storage. */
let memory: boolean | null = null;

function emit(): void {
  for (const fn of listeners) fn();
}

/** Haptics default ON; only an explicit '0' disables them. */
export function getHapticsEnabled(): boolean {
  if (memory !== null) return memory;
  try {
    return localStorage.getItem(HAPTICS_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setHapticsEnabled(on: boolean): void {
  try {
    localStorage.setItem(HAPTICS_KEY, on ? '1' : '0');
    memory = null;
  } catch {
    // Private mode / quota — keep the in-session value only.
    memory = on;
  }
  emit();
}

export function subscribeHaptics(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Reactive read for the Settings toggle; the server snapshot is ON. */
export function useHapticsEnabled(): boolean {
  return useSyncExternalStore(subscribeHaptics, getHapticsEnabled, () => true);
}

/** This browser can vibrate at all (a feature test — nothing vibrates here). */
export function hapticsSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

let initialized = false;

/** Call once at app start (main.tsx): mirrors cross-tab changes (storage event). */
export function initHaptics(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  window.addEventListener('storage', (e) => {
    // e.key === null: another tab cleared the whole storage.
    if (e.key !== HAPTICS_KEY && e.key !== null) return;
    memory = null;
    emit();
  });
}

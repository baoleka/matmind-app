/**
 * Tiny persisted settings module (SPEC §7 Settings): the AI toggle lives in
 * localStorage and is exposed both imperatively (getAiEnabled — for non-React
 * code) and as a hook (useAiEnabled — screens hide AI buttons reactively).
 * Phase 3 settings (weekly target, review mix, rehearse imagery cues) are
 * built on the generic `createSetting` factory below.
 */
import { useSyncExternalStore } from 'react';
import {
  DEFAULT_WEEKLY_TARGET,
  WEEKLY_TARGET_MAX,
  WEEKLY_TARGET_MIN,
} from '../../../shared/constants';

export const AI_ENABLED_KEY = 'matmind.ai-enabled';

const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

/**
 * The value a refused write keeps for the session (private mode, a quota),
 * as `createSetting` does: it wins over storage until a write lands or
 * another tab writes (max review run 5, motionStore.ts:93 — AI could not be
 * switched off).
 */
let aiSessionValue: boolean | null = null;

/** AI features default ON; only an explicit '0' disables them. */
export function getAiEnabled(): boolean {
  if (aiSessionValue !== null) return aiSessionValue;
  try {
    return localStorage.getItem(AI_ENABLED_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setAiEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AI_ENABLED_KEY, enabled ? '1' : '0');
    aiSessionValue = null;
  } catch {
    // Private mode / quota — keep the in-session value only.
    aiSessionValue = enabled;
  }
  emit();
}

export function subscribeAiEnabled(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

// Cross-tab changes (two open tabs) propagate via the storage event.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    // e.key === null: another tab cleared the whole storage (as createSetting reads it).
    if (e.key !== AI_ENABLED_KEY && e.key !== null) return;
    aiSessionValue = null;
    emit();
  });
}

/** Reactive read for screens: `if (!useAiEnabled()) hide AI buttons`. */
export function useAiEnabled(): boolean {
  return useSyncExternalStore(subscribeAiEnabled, getAiEnabled, () => true);
}

// ─── Generic persisted settings (Phase 3 spec §2.11, D16) ────────────────────

/** One persisted setting: imperative get/set/subscribe plus a React hook. */
export interface Setting<T> {
  /** The localStorage key. */
  readonly key: string;
  /** Current value — `parse` of the stored string (`parse(null)` when unset). */
  get(): T;
  /** Persist and notify subscribers (in-memory when storage is unavailable). */
  set(value: T): void;
  subscribe(fn: () => void): () => void;
  /** Reactive read for screens (`useSyncExternalStore`; SSR/tests get `parse(null)`). */
  use(): T;
}

/**
 * A localStorage-backed setting, same pattern as the AI toggle above:
 * subscribers are notified on `set` and on the cross-tab `storage` event.
 *
 * In-memory fallback: when storage is missing or a write throws (private
 * mode, quota, plain-node tests), the value is kept for the session and wins
 * over whatever storage still reads — a set never silently reverts. A later
 * successful write, or another tab's write (`storage` event), clears it.
 *
 * `get` is snapshot-stable (cached per stored string), as
 * `useSyncExternalStore` requires even when `T` is an object. The `storage`
 * listener is attached only while someone subscribes.
 */
export function createSetting<T>(
  key: string,
  parse: (raw: string | null) => T,
  serialize: (value: T) => string,
): Setting<T> {
  const subscribers = new Set<() => void>();
  let memory: { raw: string } | null = null;
  let cache: { raw: string | null; value: T } | null = null;
  let serverSnapshot: { value: T } | null = null;

  const notify = (): void => {
    for (const fn of subscribers) fn();
  };

  const readRaw = (): string | null => {
    if (memory !== null) return memory.raw;
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };

  const get = (): T => {
    const raw = readRaw();
    if (cache === null || cache.raw !== raw) cache = { raw, value: parse(raw) };
    return cache.value;
  };

  const set = (value: T): void => {
    const raw = serialize(value);
    try {
      localStorage.setItem(key, raw);
      memory = null;
    } catch {
      memory = { raw };
    }
    notify();
  };

  const onStorage = (e: StorageEvent): void => {
    // e.key === null: another tab cleared the whole storage.
    if (e.key !== key && e.key !== null) return;
    memory = null;
    notify();
  };

  const subscribe = (fn: () => void): (() => void) => {
    if (subscribers.size === 0 && typeof window !== 'undefined') {
      window.addEventListener('storage', onStorage);
    }
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
      if (subscribers.size === 0 && typeof window !== 'undefined') {
        window.removeEventListener('storage', onStorage);
      }
    };
  };

  /** The server snapshot must be stable too: `parse(null)`, computed once. */
  const getServerSnapshot = (): T => {
    if (serverSnapshot === null) serverSnapshot = { value: parse(null) };
    return serverSnapshot.value;
  };

  return {
    key,
    get,
    set,
    subscribe,
    use(): T {
      return useSyncExternalStore(subscribe, get, getServerSnapshot);
    },
  };
}

/**
 * The weekly target (active days per week): an integer in
 * WEEKLY_TARGET_MIN..WEEKLY_TARGET_MAX, else DEFAULT_WEEKLY_TARGET. Only
 * numbers and numeric strings count (`true` is not 1).
 */
export function clampWeeklyTarget(raw: unknown): number {
  const n = typeof raw === 'number' || typeof raw === 'string' ? Number(raw) : Number.NaN;
  return Number.isInteger(n) && n >= WEEKLY_TARGET_MIN && n <= WEEKLY_TARGET_MAX
    ? n
    : DEFAULT_WEEKLY_TARGET;
}

/** Weeks-on-track target (spec §2.5); default 5 = the 4 training days + 1. */
export const weeklyTarget = createSetting<number>(
  'matmind.weekly-target',
  (raw) => clampWeeklyTarget(raw),
  String,
);

/** Review interleaving preference (`?mix` wins when present); default off. */
export const reviewMix = createSetting<boolean>(
  'matmind.review-mix',
  (raw) => raw === '1',
  (value) => (value ? '1' : '0'),
);

/** Rehearse "Imagery cues" (PETTLEP lines); default on — only '0' disables. */
export const rehearsePettlep = createSetting<boolean>(
  'matmind.rehearse-pettlep',
  (raw) => raw !== '0',
  (value) => (value ? '1' : '0'),
);

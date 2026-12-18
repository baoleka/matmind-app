/**
 * A preference whose write fails (private mode, a quota, storage revoked
 * mid-session) keeps the value for the session, like `createSetting`, the
 * text size and haptics (max review run 5, motionStore.ts:93). Reduce
 * motion, the AI toggle and the theme said "keep the in-session value" but
 * kept nothing: their getters re-read storage, so the control snapped back
 * while the page kept the new value — `<html data-reduced-motion>` set and
 * MotionConfig told 'never', the theme repainted under a control showing the
 * old one, and AI could not be switched off.
 *
 * Plain node: no `document`, so applying a value to the page is skipped.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getReducedMotion,
  REDUCED_MOTION_KEY,
  setReducedMotion,
} from '../src/app/screens/settings/motionStore';
import {
  AI_ENABLED_KEY,
  getAiEnabled,
  setAiEnabled,
} from '../src/app/screens/settings/settingsStore';
import { getTheme, setTheme, THEME_KEY } from '../src/app/ui/theme';

/** A storage that reads what it holds and refuses every write. */
function refusingStorage(held: Record<string, string> = {}): Map<string, string> {
  const store = new Map(Object.entries(held));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
    removeItem: () => {
      throw new Error('SecurityError');
    },
  });
  return store;
}

/** A storage that works, for the write that clears the session value. */
function workingStorage(): Map<string, string> {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
  return store;
}

afterEach(() => {
  // Leave every store as a fresh page finds it.
  workingStorage();
  setReducedMotion('system');
  setAiEnabled(true);
  setTheme('system');
  vi.unstubAllGlobals();
});

describe('a refused write keeps the value for the session', () => {
  it('Reduce motion: on, though storage refused it', () => {
    const store = refusingStorage();
    setReducedMotion('reduce');
    expect(getReducedMotion()).toBe('reduce');
    expect(store.has(REDUCED_MOTION_KEY)).toBe(false);
    // Turned off again (the removal refused too): off.
    setReducedMotion('system');
    expect(getReducedMotion()).toBe('system');
  });

  it('AI: switched off, though storage refused it', () => {
    const store = refusingStorage();
    setAiEnabled(false);
    expect(getAiEnabled()).toBe(false);
    expect(store.has(AI_ENABLED_KEY)).toBe(false);
  });

  it('Theme: light, though storage refused it — and System over a stored Dark', () => {
    refusingStorage();
    setTheme('light');
    expect(getTheme()).toBe('light');
    refusingStorage({ [THEME_KEY]: 'dark' });
    setTheme('system');
    expect(getTheme()).toBe('system');
  });

  it('a later write that lands clears the session value: storage rules again', () => {
    refusingStorage();
    setAiEnabled(false);
    const store = workingStorage();
    setAiEnabled(true);
    expect(store.get(AI_ENABLED_KEY)).toBe('1');
    store.set(AI_ENABLED_KEY, '0'); // another tab's write
    expect(getAiEnabled()).toBe(false);
  });
});

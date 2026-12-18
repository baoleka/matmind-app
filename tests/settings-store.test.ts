/**
 * Phase 3 settings (spec §2.11, D16): the `createSetting` factory and the
 * three settings built on it — weekly target (1–7, default 5), review mix
 * (default off) and rehearse imagery cues (default on).
 *
 * Vitest runs in plain node: there is no `localStorage` and no `window`, so
 * the in-memory fallback is the default path here; a Map-backed stub covers
 * persistence, a throwing stub covers quota / private mode.
 *
 * Phase 4 (P4-T1): the text-size store (in-memory in node, the <html
 * data-text-size> mirror) and the haptics store — the Settings switch gates
 * every vibration inside `haptic` itself.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clampWeeklyTarget,
  createSetting,
  rehearsePettlep,
  reviewMix,
  weeklyTarget,
} from '../src/app/screens/settings/settingsStore';
import {
  DEFAULT_WEEKLY_TARGET,
  TRAINING_DAY_INDICES,
  WEEKLY_TARGET_MAX,
  WEEKLY_TARGET_MIN,
} from '../src/shared/constants';
import { haptic } from '../src/app/pwa/haptics';
import {
  getHapticsEnabled,
  HAPTICS_KEY,
  initHaptics,
  setHapticsEnabled,
  subscribeHaptics,
  useHapticsEnabled,
} from '../src/app/screens/settings/hapticsStore';
import {
  applyTextSize,
  getTextSize,
  initTextSize,
  setTextSize,
  subscribeTextSize,
  TEXT_SIZE_KEY,
  useTextSize,
} from '../src/app/screens/settings/textSizeStore';

let keySeq = 0;
/** A fresh key per case — settings keep their in-memory value for the module's life. */
const freshKey = (): string => `matmind.test-setting-${++keySeq}`;

const numberSetting = (key = freshKey()) =>
  createSetting<number>(key, (raw) => (raw === null ? 3 : Number(raw)), String);

function stubStorage(): Map<string, string> {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('weekly target constants', () => {
  it('default = the training days + 1 = 5; bounds 1..7', () => {
    expect(DEFAULT_WEEKLY_TARGET).toBe(TRAINING_DAY_INDICES.length + 1);
    expect(DEFAULT_WEEKLY_TARGET).toBe(5);
    expect(WEEKLY_TARGET_MIN).toBe(1);
    expect(WEEKLY_TARGET_MAX).toBe(7);
  });
});

describe('clampWeeklyTarget', () => {
  it('spec §6 cases: null → 5, "3" → 3, 0 → 5, 8 → 5, 2.5 → 5', () => {
    expect(clampWeeklyTarget(null)).toBe(5);
    expect(clampWeeklyTarget('3')).toBe(3);
    expect(clampWeeklyTarget(0)).toBe(5);
    expect(clampWeeklyTarget(8)).toBe(5);
    expect(clampWeeklyTarget(2.5)).toBe(5);
  });

  it('accepts every integer 1..7 as a number or a numeric string', () => {
    for (let n = 1; n <= 7; n += 1) {
      expect(clampWeeklyTarget(n)).toBe(n);
      expect(clampWeeklyTarget(String(n))).toBe(n);
    }
  });

  it('rejects garbage without coercing non-numbers', () => {
    for (const raw of [undefined, '', 'abc', '-1', 'NaN', Number.NaN, true, [3], {}]) {
      expect(clampWeeklyTarget(raw)).toBe(DEFAULT_WEEKLY_TARGET);
    }
  });
});

describe('createSetting — in node (no localStorage): in-memory fallback', () => {
  it('get default, set, get', () => {
    const setting = numberSetting();
    expect(setting.get()).toBe(3);
    setting.set(6);
    expect(setting.get()).toBe(6);
    setting.set(2);
    expect(setting.get()).toBe(2);
  });

  it('a missing localStorage (private mode) never throws', () => {
    vi.stubGlobal('localStorage', undefined);
    const setting = numberSetting();
    expect(setting.get()).toBe(3);
    expect(() => setting.set(4)).not.toThrow();
    expect(setting.get()).toBe(4);
  });

  it('a throwing write (quota) keeps the value for the session instead of reverting', () => {
    const store = stubStorage();
    const key = freshKey();
    store.set(key, '2');
    const setting = numberSetting(key);
    expect(setting.get()).toBe(2);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    });
    setting.set(7);
    expect(setting.get()).toBe(7);
    expect(store.get(key)).toBe('2');
  });
});

describe('createSetting — with localStorage', () => {
  it('persists through serialize and reads back through parse', () => {
    const store = stubStorage();
    const setting = numberSetting();
    expect(setting.get()).toBe(3);
    setting.set(5);
    expect(store.get(setting.key)).toBe('5');
    expect(setting.get()).toBe(5);
    // Another writer (e.g. another tab) — get() always reflects storage.
    store.set(setting.key, '1');
    expect(setting.get()).toBe(1);
  });

  it('get() is snapshot-stable for object values (useSyncExternalStore contract)', () => {
    stubStorage();
    const setting = createSetting<{ n: number }>(
      freshKey(),
      (raw) => ({ n: raw === null ? 0 : Number(raw) }),
      (v) => String(v.n),
    );
    expect(setting.get()).toBe(setting.get());
    setting.set({ n: 2 });
    const snapshot = setting.get();
    expect(snapshot).toEqual({ n: 2 });
    expect(setting.get()).toBe(snapshot);
  });

  it('notifies subscribers on set and supports unsubscribe', () => {
    stubStorage();
    const setting = numberSetting();
    let calls = 0;
    const unsubscribe = setting.subscribe(() => {
      calls += 1;
    });
    setting.set(4);
    expect(calls).toBe(1);
    unsubscribe();
    setting.set(5);
    expect(calls).toBe(1);
  });

  it('cross-tab: a storage event for its key (or a clear) notifies; other keys do not', () => {
    const store = stubStorage();
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    const setting = numberSetting();
    let calls = 0;
    const unsubscribe = setting.subscribe(() => {
      calls += 1;
    });
    const storageEvent = (key: string | null): Event =>
      Object.assign(new Event('storage'), { key });
    store.set(setting.key, '6');
    target.dispatchEvent(storageEvent(setting.key));
    expect(calls).toBe(1);
    expect(setting.get()).toBe(6);
    target.dispatchEvent(storageEvent('matmind.something-else'));
    expect(calls).toBe(1);
    target.dispatchEvent(storageEvent(null));
    expect(calls).toBe(2);
    unsubscribe();
    target.dispatchEvent(storageEvent(setting.key));
    expect(calls).toBe(2);
  });
});

describe('the Phase 3 settings', () => {
  it('keys are the documented localStorage keys', () => {
    expect(weeklyTarget.key).toBe('matmind.weekly-target');
    expect(reviewMix.key).toBe('matmind.review-mix');
    expect(rehearsePettlep.key).toBe('matmind.rehearse-pettlep');
  });

  it('defaults: weekly target 5, review mix off, imagery cues on', () => {
    expect(weeklyTarget.get()).toBe(5);
    expect(reviewMix.get()).toBe(false);
    expect(rehearsePettlep.get()).toBe(true);
  });

  it('parse / serialize round trips through storage', () => {
    const store = stubStorage();
    store.set('matmind.weekly-target', '9');
    expect(weeklyTarget.get()).toBe(5); // out of range → default
    store.set('matmind.weekly-target', '3');
    expect(weeklyTarget.get()).toBe(3);
    reviewMix.set(true);
    expect(store.get('matmind.review-mix')).toBe('1');
    expect(reviewMix.get()).toBe(true);
    rehearsePettlep.set(false);
    expect(store.get('matmind.rehearse-pettlep')).toBe('0');
    expect(rehearsePettlep.get()).toBe(false);
    store.set('matmind.rehearse-pettlep', 'garbage');
    expect(rehearsePettlep.get()).toBe(true); // only an explicit '0' disables
  });

  it('use() renders the default on the server (SSR snapshot = parse(null))', () => {
    function Probe() {
      return createElement(
        'span',
        null,
        `${weeklyTarget.use()}|${String(reviewMix.use())}|${String(rehearsePettlep.use())}`,
      );
    }
    expect(renderToStaticMarkup(createElement(Probe))).toBe('<span>5|false|true</span>');
  });
});

// ─── Phase 4 P4-T1: text size + haptics ──────────────────────────────────────

/** A fake <html> whose dataset the store writes. */
function stubDocument(): Record<string, string> {
  const dataset: Record<string, string> = {};
  vi.stubGlobal('document', { documentElement: { dataset } });
  return dataset;
}

describe('textSizeStore (phase4 spec §2.2)', () => {
  it('in node (no localStorage): default md, set lg, read back — in memory', () => {
    expect(getTextSize()).toBe('md');
    expect(() => setTextSize('lg')).not.toThrow();
    expect(getTextSize()).toBe('lg');
    // A working storage write clears the session value again.
    const store = stubStorage();
    setTextSize('md');
    expect(getTextSize()).toBe('md');
    expect(store.has(TEXT_SIZE_KEY)).toBe(false);
  });

  it('persists sm / lg / xl under matmind.text-size; md removes the key', () => {
    const store = stubStorage();
    setTextSize('xl');
    expect(store.get(TEXT_SIZE_KEY)).toBe('xl');
    expect(getTextSize()).toBe('xl');
    store.set(TEXT_SIZE_KEY, 'huge');
    expect(getTextSize()).toBe('md');
    store.set(TEXT_SIZE_KEY, 'sm');
    expect(getTextSize()).toBe('sm');
    setTextSize('md');
    expect(store.has(TEXT_SIZE_KEY)).toBe(false);
  });

  it('mirrors onto <html data-text-size>; md REMOVES the attribute', () => {
    stubStorage();
    const dataset = stubDocument();
    applyTextSize('lg');
    expect(dataset.textSize).toBe('lg');
    applyTextSize('md');
    expect('textSize' in dataset).toBe(false);
    setTextSize('sm');
    expect(dataset.textSize).toBe('sm');
    setTextSize('md');
    expect('textSize' in dataset).toBe(false);
  });

  it('notifies subscribers; SSR renders md; init is a no-op without window', () => {
    stubStorage();
    const seen: string[] = [];
    const off = subscribeTextSize(() => seen.push(getTextSize()));
    setTextSize('lg');
    off();
    setTextSize('md');
    expect(seen).toEqual(['lg']);
    function Probe() {
      return createElement('span', null, useTextSize());
    }
    expect(renderToStaticMarkup(createElement(Probe))).toBe('<span>md</span>');
    expect(() => initTextSize()).not.toThrow();
  });
});

describe('hapticsStore + the gate in haptic() (phase4 spec S-3)', () => {
  it('in node (no localStorage): default on; off is kept for the session', () => {
    expect(getHapticsEnabled()).toBe(true);
    setHapticsEnabled(false);
    expect(getHapticsEnabled()).toBe(false);
    setHapticsEnabled(true);
    expect(getHapticsEnabled()).toBe(true);
  });

  it('switched off, haptic() never reaches navigator.vibrate; on, it vibrates once', () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    setHapticsEnabled(false);
    haptic('tick');
    haptic('confirm');
    haptic('complete');
    expect(vibrate).toHaveBeenCalledTimes(0);
    setHapticsEnabled(true);
    haptic('tick');
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenCalledWith(10);
  });

  it('persists "0" / "1" under matmind.haptics and notifies subscribers', () => {
    const store = stubStorage();
    let calls = 0;
    const off = subscribeHaptics(() => {
      calls += 1;
    });
    setHapticsEnabled(false);
    expect(store.get(HAPTICS_KEY)).toBe('0');
    expect(getHapticsEnabled()).toBe(false);
    setHapticsEnabled(true);
    expect(store.get(HAPTICS_KEY)).toBe('1');
    off();
    setHapticsEnabled(false);
    expect(calls).toBe(2);
    setHapticsEnabled(true);
  });

  it('SSR renders on; init is a no-op without window', () => {
    function Probe() {
      return createElement('span', null, String(useHapticsEnabled()));
    }
    expect(renderToStaticMarkup(createElement(Probe))).toBe('<span>true</span>');
    expect(() => initHaptics()).not.toThrow();
  });
});

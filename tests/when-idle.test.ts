/**
 * Code loaded while nobody waits (SPEC §7 "Shell", "Loaded ahead"): one idle
 * moment each, in order, from the service worker's cache only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadAhead, whenIdle } from '../src/app/ui/whenIdle';

/** What was asked of `requestIdleCallback`, in order; a cancelled one is null. */
let idle: ((() => void) | null)[] = [];

beforeEach(() => {
  idle = [];
  vi.stubGlobal('requestIdleCallback', (run: () => void) => idle.push(run));
  vi.stubGlobal('cancelIdleCallback', (id: number) => {
    idle[id - 1] = null;
  });
  vi.stubGlobal('navigator', { serviceWorker: { controller: {} } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const settle = () => new Promise((done) => setTimeout(done));

describe('loadAhead', () => {
  it('loads one screen per idle moment, in order', async () => {
    const loaded: string[] = [];
    loadAhead(['review', 'library'].map((name) => async () => void loaded.push(name)));
    expect(loaded).toEqual([]);
    expect(idle).toHaveLength(1);
    idle[0]?.();
    await settle();
    expect(loaded).toEqual(['review']);
    expect(idle).toHaveLength(2);
    idle[1]?.();
    await settle();
    expect(loaded).toEqual(['review', 'library']);
    expect(idle).toHaveLength(2);
  });

  it('a load that fails says nothing and does not hold up the next', async () => {
    const second = vi.fn(async () => undefined);
    loadAhead([() => Promise.reject(new Error('gone')), second]);
    idle[0]?.();
    await settle();
    idle[1]?.();
    expect(second).toHaveBeenCalledOnce();
  });

  it('stops where it is when the screens go', async () => {
    const second = vi.fn(async () => undefined);
    const stop = loadAhead([async () => undefined, second]);
    idle[0]?.();
    stop(); // while the first is on its way
    await settle();
    expect(idle).toHaveLength(1);
    const stopEarly = loadAhead([second]);
    stopEarly();
    expect(idle[1]).toBeNull();
    expect(second).not.toHaveBeenCalled();
  });

  it('asks for nothing without a service worker: that would be the network', () => {
    for (const nav of [{}, { serviceWorker: { controller: null } }]) {
      vi.stubGlobal('navigator', nav);
      loadAhead([async () => undefined])();
    }
    expect(idle).toEqual([]);
  });
});

describe('whenIdle', () => {
  it('waits two seconds where the browser has no idle callback (iOS)', () => {
    vi.stubGlobal('requestIdleCallback', undefined);
    vi.useFakeTimers();
    const run = vi.fn();
    whenIdle(run)();
    vi.advanceTimersByTime(5000);
    expect(run).not.toHaveBeenCalled();
    whenIdle(run);
    vi.advanceTimersByTime(1999);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledOnce();
  });
});

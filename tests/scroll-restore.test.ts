/**
 * Scroll restoration (phase4 spec §2.3, §4.2 SR-1..SR-5): the pure rules in
 * src/app/ui/layout/useScrollRestore.ts — the graph is never restored (and
 * a path that merely starts with "graph" is), the router's `'default'` key
 * never is, POP returns to the saved offset and PUSH / REPLACE go to the
 * top — and the LIVE hook under a MemoryRouter in the fake DOM: it saves the
 * offset of the entry being left, restores it on Back, re-applies while the
 * page is still too short (bounded, and cancelled by the user's own
 * scrolling), and never scrolls on the graph.
 */
import { createElement, useEffect } from 'react';
import { act } from 'react';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installFakeDom } from './helpers/fakeDom';
import {
  isRestorableKey,
  isRestorablePath,
  SCROLL_RESTORE_FRAMES,
  SCROLL_RESTORE_MS,
  scrollTargetFor,
} from '../src/app/ui/layout/useScrollRestore';
import { ScrollRestore } from '../src/app/ui/layout/ScrollRestore';

describe('scroll restoration rules', () => {
  it('bounds: 10 frames, 300 ms', () => {
    expect(SCROLL_RESTORE_FRAMES).toBe(10);
    expect(SCROLL_RESTORE_MS).toBe(300);
  });

  it('isRestorablePath: never the graph; a path that only starts with "graph" is fine', () => {
    expect(isRestorablePath('/graph')).toBe(false);
    expect(isRestorablePath('/graph/x')).toBe(false);
    expect(isRestorablePath('/library')).toBe(true);
    expect(isRestorablePath('/')).toBe(true);
    expect(isRestorablePath('/graphology')).toBe(true);
    expect(isRestorablePath('/library/graph')).toBe(true);
  });

  it("isRestorableKey: never the router's placeholder key", () => {
    expect(isRestorableKey('default')).toBe(false);
    expect(isRestorableKey('')).toBe(false);
    expect(isRestorableKey('k3j9x2')).toBe(true);
  });

  it('scrollTargetFor: POP → the saved offset (0 when none); PUSH / REPLACE → the top', () => {
    const saved = new Map([['a1', 840]]);
    expect(scrollTargetFor('POP', 'a1', saved)).toBe(840);
    expect(scrollTargetFor('POP', 'b2', saved)).toBe(0);
    expect(scrollTargetFor('PUSH', 'a1', saved)).toBe(0);
    expect(scrollTargetFor('REPLACE', 'a1', saved)).toBe(0);
  });

  it("scrollTargetFor: null (leave it) for the 'default' key, whatever the navigation", () => {
    const saved = new Map([['default', 500]]);
    for (const nav of ['POP', 'PUSH', 'REPLACE'] as const) {
      expect(scrollTargetFor(nav, 'default', saved), nav).toBeNull();
    }
  });
});

// ─── LIVE ─────────────────────────────────────────────────────────────────────

interface Listener {
  type: string;
  fn: () => void;
}

describe('useScrollRestore (live, fake DOM + MemoryRouter)', () => {
  let uninstall: () => void = () => undefined;
  let scrollCalls: number[] = [];
  let frames: (() => void)[] = [];
  let windowListeners: Listener[] = [];
  let scrollY = 0;
  let scrollHeight = 10_000;
  let navigate: NavigateFunction = () => undefined;

  beforeEach(() => {
    const dom = installFakeDom();
    uninstall = dom.uninstall;
    scrollCalls = [];
    frames = [];
    windowListeners = [];
    scrollY = 0;
    scrollHeight = 10_000;
    // A getter (Object.assign would copy its value once).
    Object.defineProperty(globalThis.window, 'scrollY', {
      get: () => scrollY,
      configurable: true,
    });
    Object.assign(globalThis.window, {
      innerHeight: 800,
      scrollTo(opts: { top: number }) {
        scrollCalls.push(opts.top);
        scrollY = Math.max(0, Math.min(opts.top, scrollHeight - 800));
      },
      addEventListener(type: string, fn: () => void) {
        windowListeners.push({ type, fn });
      },
      removeEventListener(type: string, fn: () => void) {
        windowListeners = windowListeners.filter((l) => l.type !== type || l.fn !== fn);
      },
    });
    Object.defineProperty(dom.document.documentElement, 'scrollHeight', {
      get: () => scrollHeight,
      configurable: true,
    });
    Object.assign(dom.document, { visibilityState: 'visible' });
    Object.assign(globalThis, {
      requestAnimationFrame: (fn: () => void) => {
        frames.push(fn);
        return frames.length;
      },
      cancelAnimationFrame: (id: number) => {
        frames[id - 1] = () => undefined;
      },
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
    Reflect.deleteProperty(globalThis, 'cancelAnimationFrame');
    uninstall();
  });

  function NavHandle() {
    const nav = useNavigate();
    useEffect(() => {
      navigate = nav;
    }, [nav]);
    return null;
  }

  async function mount(initial: string) {
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(document.createElement('div'));
    await act(async () => {
      root.render(
        createElement(
          MemoryRouter,
          { initialEntries: [initial] },
          createElement(ScrollRestore),
          createElement(NavHandle),
        ),
      );
    });
    return root;
  }

  const go = async (to: string | number): Promise<void> => {
    await act(async () => {
      if (typeof to === 'number') void navigate(to);
      else void navigate(to);
    });
  };

  const runFrames = (): void => {
    const pending = frames;
    frames = [];
    for (const fn of pending) fn();
  };

  it("the first entry (key 'default') is left alone", async () => {
    const root = await mount('/library');
    expect(scrollCalls).toEqual([]);
    await act(async () => root.unmount());
  });

  it('a push goes to the top; Back returns to where the entry was left', async () => {
    const root = await mount('/');
    await go('/library'); // PUSH, a real key
    expect(scrollCalls).toEqual([0]);
    scrollY = 1200; // the user scrolls the list
    await go('/library/half_guard'); // PUSH: saves 1200 for /library, goes to the top
    expect(scrollCalls).toEqual([0, 0]);
    await go(-1); // POP back to /library
    expect(scrollCalls).toEqual([0, 0, 1200]);
    expect(scrollY).toBe(1200);
    await go(1); // POP forward: the detail was left at the top
    expect(scrollCalls.at(-1)).toBe(0);
    await act(async () => root.unmount());
  });

  it('never scrolls on the graph, and never records it', async () => {
    const root = await mount('/');
    await go('/library');
    scrollY = 600;
    await go('/graph');
    expect(scrollCalls).toEqual([0]); // nothing on the way to the graph
    await go(-1); // POP back to /library: its own offset
    expect(scrollCalls).toEqual([0, 600]);
    await go(1); // POP forward to the graph: still nothing
    expect(scrollCalls).toEqual([0, 600]);
    await act(async () => root.unmount());
  });

  it('re-applies each frame while the page is too short, then stops once it fits', async () => {
    const root = await mount('/');
    await go('/library');
    scrollY = 3000;
    await go('/settings');
    scrollHeight = 900; // the list has not loaded yet
    await go(-1);
    expect(scrollCalls.at(-1)).toBe(3000);
    expect(frames).toHaveLength(1);
    runFrames(); // still short: tries again
    expect(frames).toHaveLength(1);
    scrollHeight = 5000; // the rows arrived
    runFrames();
    expect(scrollY).toBe(3000);
    expect(frames).toHaveLength(0);
    expect(windowListeners.filter((l) => l.type === 'wheel')).toEqual([]);
    await act(async () => root.unmount());
  });

  it('gives up after SCROLL_RESTORE_FRAMES frames, and the user scrolling cancels it at once', async () => {
    const root = await mount('/');
    await go('/library');
    scrollY = 3000;
    await go('/settings');
    scrollHeight = 900;
    await go(-1);
    for (let i = 0; i < SCROLL_RESTORE_FRAMES + 5; i++) runFrames();
    expect(frames).toHaveLength(0);
    const tries = scrollCalls.filter((y) => y === 3000).length;
    expect(tries).toBe(1 + SCROLL_RESTORE_FRAMES);

    // Leaving saves where the list really is: pretend it grew and was scrolled again.
    scrollY = 3000;
    await go(1);
    await go(-1);
    expect(frames).toHaveLength(1);
    for (const l of windowListeners.filter((x) => x.type === 'wheel')) l.fn();
    expect(windowListeners.filter((x) => x.type === 'wheel')).toEqual([]);
    runFrames(); // the cancelled frame does nothing
    expect(frames).toHaveLength(0);
    await act(async () => root.unmount());
  });
});

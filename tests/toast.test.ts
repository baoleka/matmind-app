/**
 * The toast contract (plan §3.2 "Sonner defaults"; phase4 spec §4.7 TO-1..TO-7,
 * P4-T1): the pure dismiss clock (TO-3), the pure swipe decision (TO-4), the
 * list rules — coalescing, MAX_VISIBLE, a real exit (TO-2 / TO-5) — and a LIVE
 * ToastHost in the fake DOM, driven through the handlers React attached
 * (hover, focus, visibility, swipe, animationend), so the behaviour is
 * asserted, never the source's event-name spelling (residual minor 3). The
 * tokens.css half of the contract is pinned in tests/f4-design.test.ts.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addToast,
  ACTION_DURATION,
  DEFAULT_DURATION,
  dismissToast,
  isToastExitAnimation,
  leaveToast,
  liftToasts,
  MAX_VISIBLE,
  pauseToastClock,
  removeToast,
  resumeToastClock,
  startsOnAction,
  startToastClock,
  SWIPE_DISMISS_PX,
  SWIPE_DISMISS_SPEED,
  SWIPE_SLOP_PX,
  swipeAxis,
  swipeDismisses,
  swipeExit,
  swipeOffset,
  swipeStarted,
  toast,
  toastDepth,
  toastSign,
  TOAST_EXIT_FALLBACK_MS,
  TOAST_EXIT_MS,
  ToastHost,
  toastTimeLeft,
  type ToastClock,
  type ToastItem,
} from '../src/app/ui/kit/Toast';
import {
  FakeElement,
  installFakeDom,
  reactProps,
  recordDocumentListeners,
  type RecordedListener,
} from './helpers/fakeDom';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOAST_TSX = readFileSync(join(ROOT, 'src/app/ui/kit/Toast.tsx'), 'utf8');

// ─── TO-3: the dismiss clock ─────────────────────────────────────────────────

describe('ToastClock (TO-3): pause banks the time run, resume continues what is left', () => {
  it('a 4000 ms clock started at 0 and paused at 1000 has 3000 left', () => {
    const paused = pauseToastClock(startToastClock(4000, 0), 1000);
    expect(paused).toEqual({ remaining: 3000, runningSince: null });
  });

  it('resumed at 9000 and paused at 10000 → 2000: the paused (hidden) time never counts', () => {
    let clock = pauseToastClock(startToastClock(4000, 0), 1000);
    clock = resumeToastClock(clock, 9000);
    expect(clock).toEqual({ remaining: 3000, runningSince: 9000 });
    clock = pauseToastClock(clock, 10_000);
    expect(clock).toEqual({ remaining: 2000, runningSince: null });
  });

  it('a double pause and a double resume are no-ops (the same clock comes back)', () => {
    const paused = pauseToastClock(startToastClock(4000, 0), 500);
    expect(pauseToastClock(paused, 9999)).toBe(paused);
    const running = resumeToastClock(paused, 600);
    expect(resumeToastClock(running, 9999)).toBe(running);
  });

  it('remaining never increases, whatever order pause / resume arrive in', () => {
    // A deterministic walk: the clock only ever banks elapsed time.
    let clock: ToastClock = startToastClock(DEFAULT_DURATION, 0);
    let now = 0;
    let last = clock.remaining;
    let seed = 7;
    for (let step = 0; step < 200; step += 1) {
      seed = (seed * 48271) % 2147483647;
      now += seed % 97;
      clock = seed % 3 === 0 ? resumeToastClock(clock, now) : pauseToastClock(clock, now);
      expect(clock.remaining).toBeLessThanOrEqual(last);
      expect(clock.remaining).toBeGreaterThanOrEqual(0);
      last = clock.remaining;
    }
    // A clock read before it started (a clock skew) loses nothing and gains nothing.
    expect(pauseToastClock(startToastClock(4000, 5000), 4000)).toEqual({
      remaining: 4000,
      runningSince: null,
    });
  });

  it('toastTimeLeft counts down while running, holds while paused, bottoms out at 0', () => {
    const running = startToastClock(4000, 100);
    expect(toastTimeLeft(running, 1100)).toBe(3000);
    expect(toastTimeLeft(running, 99_999)).toBe(0);
    const paused = pauseToastClock(running, 1100);
    expect(toastTimeLeft(paused, 50_000)).toBe(3000);
    expect(DEFAULT_DURATION).toBe(4000);
  });
});

// ─── TO-4: the swipe ─────────────────────────────────────────────────────────

describe('swipeDismisses (TO-4): ≥ 45 px or ≥ 0.11 px/ms along the drag axis, never upward', () => {
  it('distance: 44 px over 1000 ms stays, 45 px goes (sideways either way, or down)', () => {
    expect(SWIPE_DISMISS_PX).toBe(45);
    expect(swipeDismisses({ dx: 44, dy: 0, ms: 1000 })).toBe(false);
    expect(swipeDismisses({ dx: 45, dy: 0, ms: 1000 })).toBe(true);
    expect(swipeDismisses({ dx: -45, dy: 0, ms: 1000 })).toBe(true);
    expect(swipeDismisses({ dx: 0, dy: 44, ms: 1000 })).toBe(false);
    expect(swipeDismisses({ dx: 0, dy: 45, ms: 1000 })).toBe(true);
  });

  it('speed: 20 px in 100 ms (0.2 px/ms) flicks it away; 0 ms carries no speed', () => {
    expect(SWIPE_DISMISS_SPEED).toBe(0.11);
    expect(swipeDismisses({ dx: 20, dy: 0, ms: 100 })).toBe(true);
    expect(swipeDismisses({ dx: 0, dy: 20, ms: 100 })).toBe(true);
    expect(swipeDismisses({ dx: 10, dy: 0, ms: 100 })).toBe(false); // 0.1 px/ms
    expect(swipeDismisses({ dx: 20, dy: 0, ms: 0 })).toBe(false);
  });

  it('a purely upward drag never dismisses, however far or fast', () => {
    expect(swipeDismisses({ dx: 0, dy: -80, ms: 1000 })).toBe(false);
    expect(swipeDismisses({ dx: 0, dy: -30, ms: 10 })).toBe(false);
    expect(swipeDismisses({ dx: 0, dy: 0, ms: 10 })).toBe(false);
  });

  it('the axis locks on the larger component; the card follows sideways or down, never up', () => {
    expect(swipeAxis(30, 10)).toBe('x');
    expect(swipeAxis(-30, 10)).toBe('x');
    expect(swipeAxis(5, 40)).toBe('y');
    expect(swipeOffset(30, 12, 'x')).toEqual({ x: 30, y: 0 });
    expect(swipeOffset(8, 40, 'y')).toEqual({ x: 0, y: 40 });
    expect(swipeOffset(8, -40, 'y')).toEqual({ x: 0, y: 0 });
  });

  it('the exit continues the swipe; the 6 px slop separates a drag from a tap', () => {
    expect(swipeExit(-50, 3)).toBe('left');
    expect(swipeExit(50, 3)).toBe('right');
    expect(swipeExit(3, 50)).toBe('down');
    expect(SWIPE_SLOP_PX).toBe(6);
    expect(swipeStarted(6, 0)).toBe(false);
    expect(swipeStarted(4, 5)).toBe(true); // 6.4 px
  });

  it('a press on the action button is never a drag', () => {
    const inside = { closest: (sel: string) => (sel === '.k-toast__action' ? {} : null) };
    const outside = { closest: () => null };
    expect(startsOnAction(inside as unknown as EventTarget)).toBe(true);
    expect(startsOnAction(outside as unknown as EventTarget)).toBe(false);
    expect(startsOnAction(null)).toBe(false);
    expect(startsOnAction({} as EventTarget)).toBe(false);
  });
});

// ─── TO-2 / TO-5: the list ───────────────────────────────────────────────────

const item = (id: number, message: string, over: Partial<ToastItem> = {}): ToastItem => ({
  id,
  message,
  leaving: null,
  ...over,
});

describe('the list: coalescing, MAX_VISIBLE and the exit (TO-2 / TO-5)', () => {
  it('an identical visible message is coalesced — unless the visible one is already leaving', () => {
    const one = addToast([], item(1, 'Saved'));
    expect(addToast(one, item(2, 'Saved'))).toBe(one);
    const gone = leaveToast(one, 1, 'fade');
    expect(addToast(gone, item(2, 'Saved')).map((t) => t.id)).toEqual([1, 2]);
  });

  it('a toast with a key of its own is coalesced only with its key (two merges, two Undos)', () => {
    const one = addToast([], item(1, 'Merged', { key: 'merge-1' }));
    expect(addToast(one, item(2, 'Merged', { key: 'merge-2' })).map((t) => t.id)).toEqual([1, 2]);
    expect(addToast(one, item(2, 'Merged', { key: 'merge-1' }))).toBe(one);
    expect(addToast(one, item(2, 'Merged')).map((t) => t.id)).toEqual([1, 2]);
  });

  it('past MAX_VISIBLE the oldest auto-dismissing toast LEAVES (plays its exit), never the new one', () => {
    expect(MAX_VISIBLE).toBe(3);
    let list: readonly ToastItem[] = [];
    for (const [id, msg] of [
      [1, 'a'],
      [2, 'b'],
      [3, 'c'],
    ] as const)
      list = addToast(list, item(id, msg));
    list = addToast(list, item(4, 'd'));
    expect(list.map((t) => [t.id, t.leaving])).toEqual([
      [1, 'fade'],
      [2, null],
      [3, null],
      [4, null],
    ]);
  });

  it('leaving toasts count for neither rule; sticky toasts are never evicted', () => {
    let list: readonly ToastItem[] = [
      item(1, 'New version ready', { duration: 0 }),
      item(2, 'b'),
      item(3, 'c'),
    ];
    list = addToast(list, item(4, 'd'));
    // The sticky one survives; the oldest auto one goes.
    expect(list.filter((t) => t.leaving !== null).map((t) => t.id)).toEqual([2]);
    // Three live + one leaving: a fifth evicts again (the leaving one is not counted).
    list = addToast(list, item(5, 'e'));
    expect(list.filter((t) => t.leaving === null).map((t) => t.id)).toEqual([1, 4, 5]);
    // Everything older sticky: the stack briefly exceeds MAX_VISIBLE instead.
    const sticky = [1, 2, 3].map((id) => item(id, `s${id}`, { duration: 0 }));
    expect(addToast(sticky, item(4, 'x')).filter((t) => t.leaving === null)).toHaveLength(4);
  });

  it('an exit records the depth it leaves from, among the LIVE cards (A3)', () => {
    // Three live cards: the 4th evicts the oldest, painted third from the
    // front (depth 2) — recorded BEFORE the new card joins, not as the 4th.
    let list: readonly ToastItem[] = [item(1, 'a'), item(2, 'b'), item(3, 'c')];
    list = addToast(list, item(4, 'd'));
    expect(list.map((t) => [t.id, t.leaving, t.exitDepth])).toEqual([
      [1, 'fade', 2],
      [2, null, undefined],
      [3, null, undefined],
      [4, null, undefined],
    ]);
    // A 5th evicts the next oldest: the leaving card in the DOM is not counted.
    list = addToast(list, item(5, 'e'));
    expect(list.find((t) => t.id === 2)?.exitDepth).toBe(2);
    // The front card leaves from 0, the one behind it from 1.
    const three = [item(1, 'a'), item(2, 'b'), item(3, 'c')];
    expect(leaveToast(three, 3, 'fade')[2]?.exitDepth).toBe(0);
    expect(leaveToast(three, 2, 'right')[1]?.exitDepth).toBe(1);
    // Leaving cards in front do not count either.
    const front = [item(1, 'a'), item(2, 'b'), item(3, 'c', { leaving: 'fade', exitDepth: 0 })];
    expect(leaveToast(front, 1, 'fade')[0]?.exitDepth).toBe(1);
    expect(toastDepth(front, 2)).toBe(0);
    expect(toastDepth(front, 9)).toBe(0);
  });

  it('leaveToast / removeToast: unknown ids and a second leave are no-ops', () => {
    const list = [item(1, 'a'), item(2, 'b')];
    expect(leaveToast(list, 9, 'fade')).toBe(list);
    const leaving = leaveToast(list, 1, 'left');
    expect(leaving[0]?.leaving).toBe('left');
    expect(leaveToast(leaving, 1, 'fade')).toBe(leaving);
    expect(removeToast(leaving, 9)).toBe(leaving);
    expect(removeToast(leaving, 1).map((t) => t.id)).toEqual([2]);
  });

  it('only an exit keyframe ends a toast (the enter animation never does)', () => {
    for (const name of [
      'k-toast-out',
      'k-toast-out-left',
      'k-toast-out-right',
      'k-toast-out-down',
      'k-toast-fade-out',
    ]) {
      expect(isToastExitAnimation(name), name).toBe(true);
    }
    for (const name of ['k-toast-in', 'k-toast-fade-in', 'k-spin', 'k-toast-outer']) {
      expect(isToastExitAnimation(name), name).toBe(false);
    }
    // Exits are faster than the 220 ms entry; the fallback outlasts the exit.
    expect(TOAST_EXIT_MS).toBeLessThan(220);
    expect(TOAST_EXIT_FALLBACK_MS).toBe(TOAST_EXIT_MS + 100);
  });
});

// ─── Markup + source guards ──────────────────────────────────────────────────

describe('ToastHost markup and the entry-chunk guards (TO-1 / TO-7)', () => {
  it('SSR: an empty manual-popover live region', () => {
    expect(renderToStaticMarkup(createElement(ToastHost))).toBe(
      '<div class="k-toasts" popover="manual" aria-live="polite"></div>',
    );
  });

  it('no motion/react, no inline style prop; the two haptic lines are unchanged', () => {
    expect(TOAST_TSX).not.toMatch(/['"]motion\/react['"]/);
    expect(TOAST_TSX).not.toContain('style={{');
    expect(TOAST_TSX).toContain("      if (options.kind === 'error') haptic('warn');\n");
    expect(TOAST_TSX).toContain("      else if (options.kind === 'success') haptic('success');\n");
    expect(TOAST_TSX.match(/haptic\(/g)).toHaveLength(2);
  });
});

// ─── A live ToastHost (fake DOM) ─────────────────────────────────────────────

interface Live {
  container: FakeElement;
  docListeners: RecordedListener[];
  setVisibility: (state: 'visible' | 'hidden') => void;
  cards: () => FakeElement[];
  cleanup: () => Promise<void>;
}

async function mountHost(): Promise<Live> {
  const dom = installFakeDom();
  const docListeners = recordDocumentListeners(dom.document);
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(createElement(ToastHost));
  });
  const doc = dom.document as unknown as { visibilityState?: string };
  return {
    container,
    docListeners,
    setVisibility(state) {
      doc.visibilityState = state;
      act(() => {
        for (const l of docListeners.filter((x) => x.type === 'visibilitychange')) {
          l.listener({});
        }
      });
    },
    cards: () => [...container.walk()].filter((el) => el.getAttribute('role') === 'status'),
    async cleanup() {
      await act(async () => {
        root.unmount();
      });
      dom.uninstall();
    },
  };
}

type Handler = (event?: unknown) => void;
const handler = (el: FakeElement, name: string): Handler => {
  const fn = reactProps(el)[name];
  if (typeof fn !== 'function') throw new Error(`no ${name} on <${el.localName}>`);
  return fn as Handler;
};
const fire = (el: FakeElement, name: string, event: unknown = {}): void => {
  act(() => handler(el, name)(event));
};
const advance = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};
const pointer = (el: FakeElement, x: number, y: number, t: number) => ({
  pointerId: 1,
  button: 0,
  clientX: x,
  clientY: y,
  timeStamp: t,
  target: el,
  currentTarget: el,
});
const classOf = (el: FakeElement | undefined): string => el?.getAttribute('class') ?? '';

describe('dismissToast: what a notice said, or offered, no longer holds', () => {
  it('the one of that key leaves, and no other; with none there, nothing happens', async () => {
    const live = await mountHost();
    const shown = (): string[] =>
      live
        .cards()
        .filter((card) => !classOf(card).includes('k-toast--leaving'))
        .map((card) => card.byClass('k-toast__msg')?.textContent ?? '');
    try {
      act(() => {
        toast('Your changes are kept.', { key: 'kept', actionLabel: 'Keep editing' });
        toast('Technique saved', { kind: 'success' });
      });
      act(() => dismissToast('another'));
      expect(shown()).toEqual(['Your changes are kept.', 'Technique saved']);
      act(() => dismissToast('kept'));
      expect(shown()).toEqual(['Technique saved']);
      // Said again later: shown again.
      act(() => toast('Your changes are kept.', { key: 'kept' }));
      expect(shown()).toEqual(['Technique saved', 'Your changes are kept.']);
    } finally {
      await live.cleanup();
    }
    expect(() => dismissToast('kept')).not.toThrow();
  });
});

describe('liftToasts: a screen with something at its bottom raises the stack over it', () => {
  afterEach(() => liftToasts(0));

  it('on the stack alone, never on the page: everything under <html> would be restyled with it', async () => {
    const live = await mountHost();
    try {
      const lift = (): string | undefined =>
        live.container.byClass('k-toasts')?.style.getPropertyValue('--toast-lift');
      liftToasts(268);
      expect(lift()).toBe('268px');
      expect(live.container.ownerDocument?.documentElement.style.custom.size).toBe(0);
      liftToasts(0);
      expect(lift()).toBe('0px');
    } finally {
      await live.cleanup();
    }
  });

  it('a stack that comes after it stands there too', async () => {
    liftToasts(60);
    const live = await mountHost();
    try {
      expect(live.container.byClass('k-toasts')?.style.getPropertyValue('--toast-lift')).toBe(
        '60px',
      );
    } finally {
      await live.cleanup();
    }
    // Gone with its own element: a lift with no stack on the page is only kept.
    expect(() => liftToasts(12)).not.toThrow();
  });
});

describe('ToastHost live (fake DOM): timer, pause, exit, swipe', () => {
  let live: Live;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    live = await mountHost();
  });

  afterEach(async () => {
    await live.cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('4 s → a real exit (leaving class, aria-hidden) → removed on the exit animation', () => {
    act(() => toast('Saved'));
    const [card] = live.cards();
    expect(classOf(card)).toBe('k-toast');
    advance(3999);
    expect(classOf(card)).toBe('k-toast');
    advance(1);
    expect(classOf(card)).toBe('k-toast k-toast--leaving');
    expect(card?.getAttribute('aria-hidden')).toBe('true');
    if (card === undefined) throw new Error('no card');
    // The entry animation ending changes nothing; the exit ending removes it.
    fire(card, 'onAnimationEnd', {
      animationName: 'k-toast-in',
      target: card,
      currentTarget: card,
    });
    expect(live.cards()).toHaveLength(1);
    fire(card, 'onAnimationEnd', {
      animationName: 'k-toast-out',
      target: card,
      currentTarget: card,
    });
    expect(live.cards()).toHaveLength(0);
  });

  it('with a button, 8 s: long enough to read it and to reach it; a caller’s own time wins (2026-12-29)', () => {
    const undo = { actionLabel: 'Undo', onAction: () => undefined };
    act(() => toast('Discarded', undo));
    advance(7999);
    expect(classOf(live.cards()[0])).toBe('k-toast');
    advance(1);
    expect(classOf(live.cards()[0])).toBe('k-toast k-toast--leaving');
    act(() => toast('Chain cancelled', { ...undo, duration: 6000 }));
    advance(6000);
    expect(classOf(live.cards().at(-1))).toBe('k-toast k-toast--leaving');
  });

  it('A3: an evicted card renders the depth it left from as data-exiting; live cards carry none', () => {
    act(() => {
      toast('one');
      toast('two');
      toast('three');
    });
    expect(live.cards().map((c) => c.getAttribute('data-exiting'))).toEqual([null, null, null]);
    act(() => toast('four'));
    const cards = live.cards();
    expect(cards.map((c) => c.getAttribute('data-exiting'))).toEqual(['2', null, null, null]);
    expect(classOf(cards[0])).toBe('k-toast k-toast--leaving');
    // A tap on the front card: it leaves from the front (0).
    const front = cards[3];
    if (front === undefined) throw new Error('no front card');
    fire(front, 'onClick', {});
    expect(front.getAttribute('data-exiting')).toBe('0');
    expect(cards[0]?.getAttribute('data-exiting')).toBe('2');
  });

  it('a hidden tab plays no exit: the fallback timer removes the toast', () => {
    act(() => toast('Offline'));
    advance(DEFAULT_DURATION);
    expect(live.cards()).toHaveLength(1);
    advance(TOAST_EXIT_FALLBACK_MS - 1);
    expect(live.cards()).toHaveLength(1);
    advance(1);
    expect(live.cards()).toHaveLength(0);
  });

  it('hover pauses every toast; leaving the card continues the REMAINING time', () => {
    act(() => toast('One'));
    act(() => toast('Two'));
    const [first] = live.cards();
    if (first === undefined) throw new Error('no card');
    advance(1000);
    fire(first, 'onPointerEnter');
    advance(20_000);
    expect(live.cards().map(classOf)).toEqual(['k-toast', 'k-toast']);
    fire(first, 'onPointerLeave');
    advance(2999);
    expect(live.cards().map(classOf)).toEqual(['k-toast', 'k-toast']);
    advance(1);
    expect(live.cards().map(classOf)).toEqual([
      'k-toast k-toast--leaving',
      'k-toast k-toast--leaving',
    ]);
  });

  it('a hidden page pauses the clock; visible again resumes it', () => {
    act(() => toast('Synced'));
    advance(1500);
    live.setVisibility('hidden');
    advance(60_000);
    expect(classOf(live.cards()[0])).toBe('k-toast');
    live.setVisibility('visible');
    advance(2499);
    expect(classOf(live.cards()[0])).toBe('k-toast');
    advance(1);
    expect(classOf(live.cards()[0])).toBe('k-toast k-toast--leaving');
  });

  it('focus inside a toast pauses; focus moving out resumes', () => {
    act(() => toast('New version ready', { actionLabel: 'Reload', onAction: () => undefined }));
    const [card] = live.cards();
    if (card === undefined) throw new Error('no card');
    fire(card, 'onFocus');
    advance(10_000);
    expect(classOf(card)).toBe('k-toast');
    fire(card, 'onBlur', { relatedTarget: null, currentTarget: card });
    advance(ACTION_DURATION);
    expect(classOf(card)).toBe('k-toast k-toast--leaving');
  });

  it('a replace of the card holding the focus hands it to the new card’s action, the window blurred meanwhile (B4 review round 4)', () => {
    const focused: string[] = [];
    const spy = vi.spyOn(FakeElement.prototype, 'focus').mockImplementation(function (
      this: FakeElement,
    ) {
      focused.push(this.textContent);
    });
    const doc = globalThis.document as unknown as { activeElement: unknown };
    try {
      act(() =>
        toast('New version ready', {
          key: 'pwa-update',
          duration: 0,
          actionLabel: 'Reload',
          onAction: () => undefined,
        }),
      );
      const [ready] = live.cards();
      if (ready === undefined) throw new Error('no card');
      const reload = [...ready.walk()].find((el) => el.localName === 'button');
      // A keyboard user on its Reload…
      fire(ready, 'onFocus');
      doc.activeElement = reload;
      // …then clicks into the other window to tap ITS Reload: this window
      // blurs (no related target), its active element stays the button.
      fire(ready, 'onBlur', { relatedTarget: null, currentTarget: ready });
      act(() =>
        toast('Updated — reload to use the new version', {
          key: 'pwa-update',
          replace: true,
          duration: 0,
          actionLabel: 'Reload now',
          onAction: () => undefined,
        }),
      );
      expect(focused).toEqual(['Reload now']);
      // The focus elsewhere — on that Reload now, in another card — a replace
      // of the "start" card leaves it where it is (the key and the
      // containment both checked: an active element of null tested neither).
      focused.length = 0;
      const reloadNow = live
        .cards()
        .flatMap((card) => [...card.walk()])
        .find((el) => el.localName === 'button' && el.textContent === 'Reload now');
      if (reloadNow === undefined) throw new Error('no Reload now');
      doc.activeElement = reloadNow;
      act(() =>
        toast('Starts at 1:00', { key: 'start', actionLabel: 'Undo', onAction: () => undefined }),
      );
      act(() =>
        toast('Starts at 1:05', {
          key: 'start',
          replace: true,
          actionLabel: 'Undo it',
          onAction: () => undefined,
        }),
      );
      expect(focused).toEqual([]);
    } finally {
      doc.activeElement = null;
      spy.mockRestore();
    }
  });

  it('a hovered toast that is dismissed stops pausing the others', () => {
    act(() => toast('Tap me'));
    act(() => toast('Other'));
    const [tapped] = live.cards();
    if (tapped === undefined) throw new Error('no card');
    fire(tapped, 'onPointerEnter');
    fire(tapped, 'onClick'); // tap to dismiss; its pointerleave never comes
    expect(classOf(tapped)).toBe('k-toast k-toast--leaving');
    advance(DEFAULT_DURATION);
    // The tapped one is gone (fallback removal); the other left on time.
    expect(live.cards().map((c) => [c.textContent, classOf(c)])).toEqual([
      ['Other', 'k-toast k-toast--leaving'],
    ]);
  });

  it('duration 0 is sticky: no timer ever dismisses it', () => {
    act(() => toast('Sticky', { duration: 0, actionLabel: 'Go', onAction: () => undefined }));
    advance(600_000);
    expect(classOf(live.cards()[0])).toBe('k-toast');
  });

  it('swipe: the card follows through --toast-dx; a fling right leaves right', () => {
    act(() => toast('Swipe me'));
    const [card] = live.cards();
    if (card === undefined) throw new Error('no card');
    fire(card, 'onPointerDown', pointer(card, 100, 100, 0));
    fire(card, 'onPointerMove', pointer(card, 104, 101, 10)); // inside the slop
    expect(card.style.getPropertyValue('--toast-dx')).toBe('');
    fire(card, 'onPointerMove', pointer(card, 130, 104, 40));
    expect(classOf(card)).toBe('k-toast k-toast--dragging');
    expect(card.style.getPropertyValue('--toast-dx')).toBe('30px');
    expect(card.style.getPropertyValue('--toast-dy')).toBe('0px');
    fire(card, 'onPointerUp', pointer(card, 160, 104, 80));
    expect(classOf(card)).toBe('k-toast k-toast--leaving k-toast--exit-right');
    // The exit continues from the release point: the offset stays set.
    expect(card.style.getPropertyValue('--toast-dx')).toBe('60px');
    fire(card, 'onAnimationEnd', {
      animationName: 'k-toast-out-right',
      target: card,
      currentTarget: card,
    });
    expect(live.cards()).toHaveLength(0);
  });

  it('a short, slow drag snaps back and the click it ends with does not dismiss', () => {
    act(() => toast('Stay'));
    const [card] = live.cards();
    if (card === undefined) throw new Error('no card');
    fire(card, 'onPointerDown', pointer(card, 100, 100, 0));
    fire(card, 'onPointerMove', pointer(card, 120, 100, 500));
    fire(card, 'onPointerUp', pointer(card, 120, 100, 1000)); // 20 px, 0.02 px/ms
    expect(classOf(card)).toBe('k-toast');
    expect(card.style.getPropertyValue('--toast-dx')).toBe('0px');
    fire(card, 'onClick');
    expect(classOf(card)).toBe('k-toast');
    // A plain tap still dismisses.
    fire(card, 'onPointerDown', pointer(card, 100, 100, 2000));
    fire(card, 'onPointerUp', pointer(card, 101, 100, 2050));
    fire(card, 'onClick');
    expect(classOf(card)).toBe('k-toast k-toast--leaving');
  });

  it('an upward drag never moves the card up; a press on the action never drags', () => {
    act(() => toast('Up', { actionLabel: 'Undo', onAction: () => undefined }));
    const [card] = live.cards();
    if (card === undefined) throw new Error('no card');
    fire(card, 'onPointerDown', pointer(card, 100, 100, 0));
    fire(card, 'onPointerMove', pointer(card, 101, 20, 30));
    expect(card.style.getPropertyValue('--toast-dy')).toBe('0px');
    fire(card, 'onPointerUp', pointer(card, 101, 20, 40));
    expect(classOf(card)).toBe('k-toast');
    const action = { closest: () => ({}) };
    fire(card, 'onPointerDown', { ...pointer(card, 100, 100, 100), target: action });
    fire(card, 'onPointerMove', pointer(card, 200, 100, 120));
    expect(classOf(card)).toBe('k-toast');
  });

  it('only what worked or failed wears a sign: a plain notice is its words', () => {
    const signsOf = (card: FakeElement | undefined) =>
      card?.childNodes.filter((node) =>
        ((node as FakeElement).getAttribute?.('class') ?? '').includes('k-toast__icon'),
      ).length;
    act(() => toast('Tap a node to test yourself'));
    act(() => toast('Division saved', { kind: 'success' }));
    act(() => toast('Could not save', { kind: 'error' }));
    const [notice, success, error] = live.cards();
    expect(signsOf(notice)).toBe(0);
    expect(signsOf(success)).toBe(1);
    expect(signsOf(error)).toBe(1);
    expect([toastSign(undefined), toastSign('info')]).toEqual([null, null]);
    expect(toastSign('success')).not.toBe(toastSign('error'));
  });

  it('TO-7: an error toast still warns, a success toast still confirms (one vibration each)', () => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    act(() => toast('Sync failed', { kind: 'error' }));
    act(() => toast('Saved', { kind: 'success' }));
    act(() => toast('Plain'));
    expect(vibrate.mock.calls).toEqual([[[40, 40, 40]], [[15, 30, 15]]]);
    expect(live.cards().map(classOf)).toEqual([
      'k-toast k-toast--error',
      'k-toast k-toast--success',
      'k-toast',
    ]);
  });
});

describe('a keyed toast with replace: the live one leaves, it joins in front (B4 review rounds 2–3)', () => {
  const item = (over: Partial<ToastItem>): ToastItem => ({
    id: 1,
    message: 'New version ready',
    key: 'pwa-update',
    duration: 0,
    leaving: null,
    ...over,
  });

  it('same key, replace: the live card leaves, the new one joins in front (its own id and clock)', () => {
    const next = addToast([item({})], item({ id: 2, message: 'Updated', replace: true }));
    expect(next.map((t) => [t.id, t.message, t.leaving])).toEqual([
      [1, 'New version ready', 'fade'],
      [2, 'Updated', null],
    ]);
  });

  it('same key without replace: the newcomer is dropped, as before', () => {
    const next = addToast([item({})], item({ id: 2, message: 'Updated' }));
    expect(next.map((t) => t.message)).toEqual(['New version ready']);
  });

  it('a leaving card is not replaced: the newcomer joins', () => {
    const next = addToast(
      [item({ leaving: 'fade' })],
      item({ id: 2, message: 'Updated', replace: true }),
    );
    expect(next.map((t) => [t.id, t.message])).toEqual([
      [1, 'New version ready'],
      [2, 'Updated'],
    ]);
  });
});

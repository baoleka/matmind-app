/**
 * The PWA update flow (src/app/pwa/updateFlow.ts, SPEC §11; owner decision
 * 2026-10-30: "Reload — ask the other windows first").
 *
 * 1. Reload tapped in one window reloaded EVERY window the new worker took
 *    (vite-plugin-pwa reloads on "controlling" when no `onNeedReload` is
 *    given): another window's half-typed note went without a word (max review
 *    run 5, App.tsx:97). Only the tapped window reloads; the others say so.
 * 2. On a page no worker controls, Reload did nothing at all (run 5,
 *    App.tsx:109): it reloads once the new worker is active.
 * 3. A window taken over by another window's Reload kept its "New version
 *    ready" beside "Updated — reload…", and that stale Reload waited 5 s for
 *    a worker that had already taken over (B4 review round 1,
 *    updateFlow.ts:102): one toast now, and either Reload reloads at once.
 * 4. workbox-window stops listening at the first update found after a page's
 *    first minute. When that one was refused (met in the middle of a deploy,
 *    vite.config.ts `precacheIntegrity`), a window left open heard neither of
 *    the good one that followed nor of another window's Reload:
 *    `watchUpdates` listens to the registration itself.
 */
import { describe, expect, it } from 'vitest';
import { addToast, type ToastItem } from '../src/app/ui/kit/Toast';
import {
  createUpdateFlow,
  RELOAD_FALLBACK_MS,
  UPDATE_COPY,
  watchUpdates,
  type UpdateFlowDeps,
} from '../src/app/pwa/updateFlow';

interface Toasted {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  key: string;
  replace?: boolean;
  duration: number;
}

/** A fake waiting worker whose state the test moves. */
function fakeWorker(state: ServiceWorkerState = 'installed') {
  const listeners: (() => void)[] = [];
  const worker = {
    state,
    addEventListener: (_type: string, fn: () => void) => listeners.push(fn),
  };
  return {
    worker: worker as unknown as ServiceWorker,
    activate: () => {
      worker.state = 'activated';
      for (const fn of listeners) fn();
    },
  };
}

function page({
  controlled,
  waiting = null,
}: {
  controlled: boolean;
  waiting?: ServiceWorker | null;
}) {
  const toasts: Toasted[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  let reloads = 0;
  let skips = 0;
  let outdated = 0;
  const deps: UpdateFlowDeps = {
    toast: (message, options) => toasts.push({ message, ...options }),
    reload: () => {
      reloads += 1;
    },
    skipWaiting: () => {
      skips += 1;
    },
    controlled: () => controlled,
    waiting: () => waiting,
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    outdated: () => {
      outdated += 1;
    },
  };
  const flow = createUpdateFlow(deps);
  return {
    flow,
    toasts,
    timers,
    reloads: () => reloads,
    skips: () => skips,
    outdated: () => outdated,
    tap: (index = toasts.length - 1) => toasts[index]?.onAction?.(),
  };
}

describe('two windows: only the tapped one reloads', () => {
  it('the tapped window reloads when the worker takes it; the other says so and waits', () => {
    const a = page({ controlled: true });
    const b = page({ controlled: true });
    a.flow.onNeedRefresh();
    b.flow.onNeedRefresh();
    expect(a.toasts[0]?.message).toBe(UPDATE_COPY.ready);
    a.tap();
    expect(a.skips()).toBe(1);
    // The new worker takes control of both windows.
    a.flow.onNeedReload();
    b.flow.onNeedReload();
    expect(a.reloads()).toBe(1);
    expect(b.reloads()).toBe(0);
    expect(b.toasts.map((t) => t.message)).toEqual([UPDATE_COPY.ready, UPDATE_COPY.updated]);
    expect(b.toasts[1]?.actionLabel).toBe('Reload');
    // B now runs an older bundle than A: its sync stops until it reloads.
    expect(b.outdated()).toBe(1);
    expect(a.outdated()).toBe(0);
    // B reloads when its owner taps.
    b.tap();
    expect(b.reloads()).toBe(1);
  });

  it('once tapped it says so, with nothing left to tap, until the page goes (2026-12-29)', () => {
    const a = page({ controlled: true });
    a.flow.onNeedRefresh();
    a.tap();
    expect(a.toasts.at(-1)).toEqual({
      message: 'Updating…',
      kind: 'info',
      duration: 0,
      key: a.toasts[0]?.key,
      replace: true,
    });
    // On the real stack it takes the first notice's place, and a second word of the
    // same update adds nothing beside it.
    let stack: readonly ToastItem[] = [];
    a.flow.onNeedRefresh();
    a.toasts.forEach(({ message, ...options }, id) => {
      stack = addToast(stack, { ...options, id, message, leaving: null, kind: 'info' });
    });
    expect(stack.filter((t) => t.leaving === null).map((t) => t.message)).toEqual(['Updating…']);
  });

  it('a tapped window never reloads twice (the event, then its fallback timer)', () => {
    const a = page({ controlled: true });
    a.flow.onNeedRefresh();
    a.tap();
    a.flow.onNeedReload();
    expect(a.timers.map((t) => t.ms)).toEqual([RELOAD_FALLBACK_MS]);
    a.timers[0]?.fn();
    expect(a.reloads()).toBe(1);
  });

  it('a tapped window whose "controlling" never comes still reloads, after the fallback', () => {
    const a = page({ controlled: true });
    a.flow.onNeedRefresh();
    a.tap();
    expect(a.reloads()).toBe(0);
    a.timers[0]?.fn();
    expect(a.reloads()).toBe(1);
  });
});

describe('a page no worker controls', () => {
  it('no worker waiting (it activated already): Reload reloads at once', () => {
    const p = page({ controlled: false });
    p.flow.onNeedRefresh();
    p.tap();
    expect(p.reloads()).toBe(1);
  });

  it('a worker waiting for another window: Reload reloads once it is active', () => {
    const { worker, activate } = fakeWorker();
    const p = page({ controlled: false, waiting: worker });
    p.flow.onNeedRefresh();
    p.tap();
    expect(p.skips()).toBe(1);
    expect(p.reloads()).toBe(0);
    activate();
    expect(p.reloads()).toBe(1);
    // The fallback timer finds it done.
    p.timers[0]?.fn();
    expect(p.reloads()).toBe(1);
  });
});

describe('a window another window’s Reload took over', () => {
  it('its "New version ready" Reload, tapped after the takeover, reloads at once', () => {
    const b = page({ controlled: true });
    b.flow.onNeedRefresh();
    b.flow.onNeedReload();
    b.tap(0);
    expect(b.reloads()).toBe(1);
  });

  it('one update toast, not two: "Updated" replaces "New version ready", still sticky (B4 review round 2)', () => {
    const b = page({ controlled: true });
    b.flow.onNeedRefresh();
    b.flow.onNeedReload();
    expect(new Set(b.toasts.map((t) => t.key)).size).toBe(1);
    // Through the real toast list: one card, the takeover's words and action.
    let stack: readonly ToastItem[] = [];
    for (const [index, t] of b.toasts.entries()) {
      stack = addToast(stack, {
        id: index + 1,
        message: t.message,
        key: t.key,
        replace: t.replace,
        actionLabel: t.actionLabel,
        onAction: t.onAction,
        duration: t.duration,
        leaving: null,
      });
    }
    const live = stack.filter((t) => t.leaving === null);
    expect(live.map((t) => t.message)).toEqual([UPDATE_COPY.updated]);
    expect(live[0]?.duration).toBe(0); // sticky, as the flow asked
    live[0]?.onAction?.();
    expect(b.reloads()).toBe(1);
  });
});

/** A browser's service worker, its registration and the page's container, moved by the test. */
function browser({ controlled }: { controlled: boolean }) {
  class Worker extends EventTarget {
    state: ServiceWorkerState = 'installing';
    become(state: ServiceWorkerState): void {
      this.state = state;
      this.dispatchEvent(new Event('statechange'));
    }
  }
  const registration = Object.assign(new EventTarget(), { installing: null as Worker | null });
  const container = Object.assign(new EventTarget(), { controller: controlled ? {} : null });
  return {
    registration: registration as unknown as ServiceWorkerRegistration,
    container: container as unknown as ServiceWorkerContainer,
    installing: (): Worker => {
      registration.installing = new Worker();
      return registration.installing;
    },
    /** An update check found a new sw.js. */
    found(): Worker {
      const worker = this.installing();
      registration.dispatchEvent(new Event('updatefound'));
      return worker;
    },
    takeOver: () => container.dispatchEvent(new Event('controllerchange')),
  };
}

describe('watchUpdates: a window left open hears of every update', () => {
  it('an update refused, then one that installs: announced', () => {
    const p = page({ controlled: true });
    const sw = browser({ controlled: true });
    watchUpdates(sw.registration, sw.container, p.flow);
    sw.found().become('redundant');
    expect(p.toasts).toEqual([]);
    sw.found().become('installed');
    expect(p.toasts.map((t) => t.message)).toEqual([UPDATE_COPY.ready]);
  });

  it('then Reload: the tapped window reloads, the other says so and stops syncing, once', () => {
    const sw = browser({ controlled: true });
    const a = page({ controlled: true });
    const b = page({ controlled: true });
    for (const p of [a, b]) watchUpdates(sw.registration, sw.container, p.flow);
    sw.found().become('redundant');
    sw.found().become('installed');
    a.tap();
    sw.takeOver();
    expect([a.reloads(), b.reloads()]).toEqual([1, 0]);
    expect([a.outdated(), b.outdated()]).toEqual([0, 1]);
    expect(b.toasts.map((t) => t.message)).toEqual([UPDATE_COPY.ready, UPDATE_COPY.updated]);
  });

  it('an update already on its way when the page registers: announced', () => {
    const p = page({ controlled: true });
    const sw = browser({ controlled: true });
    const worker = sw.installing();
    watchUpdates(sw.registration, sw.container, p.flow);
    worker.become('installed');
    worker.become('activating');
    expect(p.toasts.map((t) => t.message)).toEqual([UPDATE_COPY.ready]);
  });

  it('a page no worker controls (a first visit) has no version to replace: nothing is said', () => {
    const p = page({ controlled: false });
    const sw = browser({ controlled: false });
    const first = sw.installing();
    watchUpdates(sw.registration, sw.container, p.flow);
    first.become('installed');
    sw.found().become('installed');
    expect(p.toasts).toEqual([]);
  });
});

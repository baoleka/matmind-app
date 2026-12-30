/**
 * The PWA update flow (SPEC §11, registerType "prompt"): what each window does
 * when a new version is waiting, and when it has taken control. Pure, with
 * the page's effects injected, so the decisions are tested
 * (tests/pwa-update-flow.test.ts) without a service worker.
 *
 * - "New version ready" (sticky, Reload): the window whose Reload is tapped
 *   asks the waiting worker to take over, then reloads when it has. Until
 *   then "Updating…" stands in its place: the worker can take seconds.
 * - Every OTHER window: the new worker takes control of it too (a worker
 *   controls every page of its scope). It used to reload them all at once
 *   (vite-plugin-pwa's default when `onNeedReload` is not given): their
 *   unsaved work went without a word (max review run 5, App.tsx:97). Now each
 *   says "Updated — Reload" and reloads only when tapped (owner decision
 *   2026-10-30: "ask them first"). One toast: "Updated" REPLACES "New
 *   version ready" under one key (dropped, the stale words stayed: B4 review
 *   round 2; a swipe still dismisses it, as any toast); and a Reload tapped after the
 *   takeover reloads at once — it waited 5 s for a worker that had taken
 *   over already (B4 review round 1, updateFlow.ts:102).
 * - A window the worker does not control (its first visit, a hard reload)
 *   gets no "controlling" event: Reload there used to do nothing at all
 *   (run 5, App.tsx:109). It reloads once the new worker is active — at once
 *   when no worker is waiting (it activated already).
 */

/** How long a tapped Reload waits for the new worker before reloading anyway. */
export const RELOAD_FALLBACK_MS = 5000;

export interface UpdateFlowDeps {
  /** The app's toast (kit/Toast). */
  toast: (
    message: string,
    options: {
      kind: 'info';
      duration: 0;
      actionLabel?: string;
      onAction?: () => void;
      key: string;
      replace?: boolean;
    },
  ) => void;
  /** Reloads the page. */
  reload: () => void;
  /** Asks the waiting worker to take over (vite-plugin-pwa's updateServiceWorker). */
  skipWaiting: () => void;
  /** Whether a service worker controls this page now. */
  controlled: () => boolean;
  /** The registration's waiting worker, if any. */
  waiting: () => ServiceWorker | null;
  setTimer: (fn: () => void, ms: number) => void;
  /**
   * This page now runs an older bundle than the window that took over: its
   * sync stops until a reload (sync/engine.ts `markBundleOutdated`).
   */
  outdated: () => void;
}

export interface UpdateFlow {
  /** A new version is waiting (`onNeedRefresh`). */
  onNeedRefresh: () => void;
  /** The new version took control of this page (`onNeedReload`). */
  onNeedReload: () => void;
}

export const UPDATE_COPY = {
  ready: 'New version ready',
  updated: 'Updated — reload to use the new version',
  reload: 'Reload',
  updating: 'Updating…',
} as const;

/** The one update toast's key: "Updated" replaces "New version ready" under it. */
const UPDATE_TOAST_KEY = 'pwa-update';

export function createUpdateFlow(deps: UpdateFlowDeps): UpdateFlow {
  // Whether THIS window's Reload was tapped (its reload is wanted).
  let asked = false;
  // Whether the new worker took this window over at another window's Reload.
  let taken = false;
  let reloading = false;
  const reloadOnce = (): void => {
    if (reloading) return;
    reloading = true;
    deps.reload();
  };

  /** Reload once `worker` is active (at once when there is none to wait for). */
  const reloadOnceActive = (worker: ServiceWorker | null): void => {
    if (worker === null || worker.state === 'activated') {
      reloadOnce();
      return;
    }
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated') reloadOnce();
    });
    deps.setTimer(reloadOnce, RELOAD_FALLBACK_MS);
  };

  return {
    onNeedRefresh: () => {
      deps.toast(UPDATE_COPY.ready, {
        kind: 'info',
        duration: 0, // sticky until acted on
        actionLabel: UPDATE_COPY.reload,
        key: UPDATE_TOAST_KEY,
        onAction: () => {
          if (taken) {
            reloadOnce();
            return;
          }
          asked = true;
          deps.toast(UPDATE_COPY.updating, {
            kind: 'info',
            duration: 0, // until the page goes
            key: UPDATE_TOAST_KEY,
            replace: true,
          });
          const waiting = deps.waiting();
          deps.skipWaiting();
          if (deps.controlled()) {
            // `onNeedReload` reloads this window once the worker takes it;
            // never left waiting on an event that does not come.
            deps.setTimer(reloadOnce, RELOAD_FALLBACK_MS);
          } else {
            reloadOnceActive(waiting);
          }
        },
      });
    },
    onNeedReload: () => {
      if (asked) {
        reloadOnce();
        return;
      }
      taken = true;
      deps.outdated();
      deps.toast(UPDATE_COPY.updated, {
        kind: 'info',
        duration: 0,
        actionLabel: UPDATE_COPY.reload,
        key: UPDATE_TOAST_KEY,
        // Takes the place of "New version ready", if it still shows: the
        // right words, still sticky (B4 review round 2, updateFlow.ts:90).
        replace: true,
        onAction: reloadOnce,
      });
    },
  };
}

/**
 * Tells `flow` about every update of a page a worker controls, from the registration itself. The
 * plugin misses some: workbox-window stops listening at the first update found after a page's
 * first minute. When that one was refused (met in the middle of a deploy: `precacheIntegrity`,
 * vite.config.ts), a window left open heard neither of the good one that followed nor of another
 * window's Reload.
 *
 * A page no worker controls (a first visit, a hard reload) is left to the plugin.
 */
export function watchUpdates(
  registration: ServiceWorkerRegistration,
  container: ServiceWorkerContainer,
  flow: UpdateFlow,
): void {
  if (container.controller === null) return;
  const follow = (): void => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') flow.onNeedRefresh();
    });
  };
  follow(); // one may be on its way already
  registration.addEventListener('updatefound', follow);
  container.addEventListener('controllerchange', flow.onNeedReload);
}

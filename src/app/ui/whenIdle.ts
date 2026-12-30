/**
 * Work for when nobody is waiting on the app: the search's code
 * (search/SearchHost.tsx), then the tabs' (routes.tsx).
 */

/** Runs once the browser is idle, 5 s from now at the latest; returns the cancel. */
export function whenIdle(run: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(run, { timeout: 5000 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(run, 2000);
  return () => clearTimeout(id);
}

/**
 * Loads each of `loads` in turn, one idle moment each; returns the cancel.
 *
 * Only with the service worker in control, so from its cache: over the network
 * it would cost data for a screen that may never be opened, and some browsers
 * keep a module's failed request for the session, the later tap's with it.
 */
export function loadAhead(loads: readonly (() => Promise<unknown>)[]): () => void {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker?.controller) {
    return () => undefined;
  }
  const left = [...loads];
  let isStopped = false;
  let cancel = (): void => undefined;
  const next = (): void => {
    const load = left.shift();
    if (load === undefined || isStopped) return;
    cancel = whenIdle(() => void load().then(next, next));
  };
  next();
  return () => {
    isStopped = true;
    cancel();
  };
}

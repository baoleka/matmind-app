/**
 * Main-thread client of skeleton.worker.ts (Phase 1 spec §3.1, facts-dagre
 * §10). One lazily created module worker, one promise per request keyed by
 * the caller's id (= the reducer's `layoutIntent`); replies with another id
 * are ignored by that request's listener (each request only resolves its
 * own id — stale replies from cancelled runs simply never match).
 *
 * `new Worker(new URL('./skeleton.worker.ts', import.meta.url), { type:
 * 'module' })` is the literal Vite pattern: the worker becomes its own
 * precached chunk (design plan §9 #11). Not imported by tests.
 */
import type { SkeletonInput, SkeletonResult } from './skeletonData';
import type { SkeletonRequest, SkeletonResponse } from './skeleton.worker';

let worker: Worker | null = null;

function getWorker(): Worker {
  worker ??= new Worker(new URL('./skeleton.worker.ts', import.meta.url), { type: 'module' });
  return worker;
}

/**
 * Lay the skeleton out off the main thread. Rejects if the worker fails
 * (script error / OOM); the worker is then discarded so the next request
 * spins up a fresh one.
 */
export function layoutInWorker(input: SkeletonInput, id: number): Promise<SkeletonResult> {
  const w = getWorker();
  return new Promise<SkeletonResult>((resolve, reject) => {
    const cleanup = (): void => {
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
    };
    const onMessage = (event: MessageEvent<SkeletonResponse>): void => {
      if (event.data.id !== id) return;
      cleanup();
      resolve(event.data.result);
    };
    const onError = (event: ErrorEvent): void => {
      cleanup();
      if (worker === w) disposeSkeletonWorker();
      reject(new Error(`skeleton worker failed: ${event.message}`));
    };
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    const request: SkeletonRequest = { id, input };
    w.postMessage(request);
  });
}

/** Terminate the worker (GraphScreen unmount). Pending requests never settle. */
export function disposeSkeletonWorker(): void {
  worker?.terminate();
  worker = null;
}

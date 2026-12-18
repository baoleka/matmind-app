/**
 * The plans made so far, and the asking (SPEC §7). Main thread.
 *
 * A plan is a pure function of its input, so it is kept under the input itself
 * (written out): opening a position again, or coming back to the map, draws it
 * in the same frame. Made in a worker (lines.worker.ts); a browser that cannot
 * start one gets it from this thread, later but the same.
 */
import type { PlanAsk, PlanRequest, PlanResponse } from './lines.worker';
import type { Plan } from './plan';

/** Kept plans: one arrangement with each of its positions opened in turn, and some more. */
const KEEP = 48;

const plans = new Map<string, Plan>();
const asked = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

let worker: Worker | null = null;
/** A worker failed here: do not try again. */
let alone = typeof Worker === 'undefined';
let lastId = 0;

/** The plan for `ask`, when it is made. */
export const planFor = (key: string): Plan | undefined => plans.get(key);

/** For `useSyncExternalStore`: changes each time a plan arrives. */
export const plansVersion = (): number => version;

export function subscribePlans(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function inWorker(ask: PlanAsk): Promise<Plan> {
  worker ??= new Worker(new URL('./lines.worker.ts', import.meta.url), { type: 'module' });
  const w = worker;
  lastId += 1;
  const id = lastId;
  return new Promise<Plan>((resolve, reject) => {
    const done = (): void => {
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
    };
    const onMessage = (event: MessageEvent<PlanResponse>): void => {
      if (event.data.id !== id) return;
      done();
      resolve(event.data.plan);
    };
    const onError = (event: ErrorEvent): void => {
      done();
      reject(new Error(`lines worker failed: ${event.message}`));
    };
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    const request: PlanRequest = { id, ask };
    w.postMessage(request);
  });
}

async function make(ask: PlanAsk): Promise<Plan> {
  if (!alone) {
    try {
      return await inWorker(ask);
    } catch {
      alone = true;
      worker?.terminate();
      worker = null;
    }
  }
  const { planClosed, planOpen } = await import('./plan');
  return 'strips' in ask ? planOpen(ask) : planClosed(ask);
}

/** Has the plan made once, and tells the subscribers when it is there. */
export function askPlan(key: string, ask: PlanAsk): void {
  if (plans.has(key) || asked.has(key)) return;
  asked.add(key);
  void make(ask)
    .then((plan) => {
      plans.set(key, plan);
      // The oldest goes first: a Map remembers the order of its keys.
      for (const old of plans.keys()) {
        if (plans.size <= KEEP) break;
        plans.delete(old);
      }
      version += 1;
      for (const listener of listeners) listener();
    })
    .finally(() => asked.delete(key));
}

/** Stops the worker (GraphScreen unmount); the plans stay. */
export function disposePlans(): void {
  worker?.terminate();
  worker = null;
  asked.clear();
}

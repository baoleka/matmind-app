/**
 * The map's plan off the main thread (SPEC §7): a thin message wrapper around
 * the pure lines/plan.ts. On a phone the closed map takes a few tenths of a
 * second; the stations, the camera and the gestures never wait for it.
 *
 * Protocol: `{ id, ask }` in, `{ id, plan }` out. Typed against lib.dom only,
 * like layout/skeleton.worker.ts. Never imported by tests (vitest has no
 * worker): every algorithm is in plan.ts.
 */
import { planClosed, planOpen, type ClosedPlanInput, type OpenPlanInput, type Plan } from './plan';

/** A plan to make; an open position's also has its `strips`. */
export type PlanAsk = ClosedPlanInput | OpenPlanInput;

export interface PlanRequest {
  id: number;
  ask: PlanAsk;
}

export interface PlanResponse {
  id: number;
  plan: Plan;
}

addEventListener('message', (event: MessageEvent<PlanRequest>) => {
  const { id, ask } = event.data;
  const response: PlanResponse = { id, plan: 'strips' in ask ? planOpen(ask) : planClosed(ask) };
  postMessage(response);
});

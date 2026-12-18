/**
 * Skeleton layout web worker (Phase 1 spec §3.1, facts-dagre §10): a thin
 * message wrapper around the pure `layoutSkeleton` so the ~20–60 ms dagre run
 * never blocks the main thread on a mid-range phone.
 *
 * Protocol: `{ id, input }` in, `{ id, result }` out; the `Float32Array`
 * buffer is transferred (zero-copy). The request id is the reducer's
 * `layoutIntent`, so a stale reply is dropped by skeletonClient AND by the
 * reducer. Typed against lib.dom only (no `WebWorker` lib — it clashes with
 * DOM): the global `addEventListener` / `postMessage(message, { transfer })`
 * overloads type-check and are valid inside a dedicated worker at runtime.
 *
 * Never imported by tests (vitest has no worker) — keep every algorithm in
 * skeleton.ts.
 */
import { layoutSkeleton, type SkeletonInput, type SkeletonResult } from './skeleton';

export interface SkeletonRequest {
  id: number;
  input: SkeletonInput;
}

export interface SkeletonResponse {
  id: number;
  result: SkeletonResult;
}

addEventListener('message', (event: MessageEvent<SkeletonRequest>) => {
  const result = layoutSkeleton(event.data.input);
  const response: SkeletonResponse = { id: event.data.id, result };
  postMessage(response, { transfer: [result.xy.buffer] });
});

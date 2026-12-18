/**
 * The Phase 1 chain pick flow (spec §2.4) — PURE.
 *
 * `reduceCore` (graphStore.ts) calls `chainPick` for a position tap while the
 * chain is picking its start or end; the `ok` branch starts a tour (origin
 * 'pick', Phase 2 spec §2.4) through the tour slice. It sits in a module of
 * its own, not in store/tour.ts, so the pick flow `graphStore.ts` imports is
 * one small module, apart from the tour slice itself; it stays out of
 * store/helpers.ts, which imports nothing from `store/*` (plan §10.6).
 *
 * The tour slice is lazy (store/registry.ts): the pick reaches it through
 * `startTour`, which the focus slice's path-preview Play shares. Without the
 * slice a start changes nothing — the store holds back every action that
 * reaches one (`needsModeSlices`: a pick-end tap, `preview/play`) until the
 * slice is registered.
 */
import { buildChainRoute } from '../graphLogic';
import type { CoreReduce, Ctx, GraphAction, GraphEffect, GraphUi, Step } from '../graphStore';
import { CHAIN_IDLE, haptic, nameOf, same, toast } from './helpers';
import { modeSlice } from './registry';

/** `tour/start` without its `type`: what a static path hands the tour slice. */
export type TourStart = Omit<Extract<GraphAction, { type: 'tour/start' }>, 'type'>;

/**
 * Start a tour from static code (the chain's end pick, a path preview's
 * Play) through the lazy tour slice: `same(s)` while it is not registered.
 * The one place that policy lives; a new caller must also be one of the
 * actions `needsModeSlices` holds, or it no-ops before the chunk loads.
 */
export function startTour(s: GraphUi, start: TourStart, ctx: Ctx, core: CoreReduce): Step {
  const tour = modeSlice('tour');
  return (tour === null ? null : tour(s, { type: 'tour/start', ...start }, ctx, core)) ?? same(s);
}

/**
 * Spec §2.4 — a pick-phase tap on a position; `ok` starts a tour (origin
 * 'pick'). What to tap next is the mode bar's to say (learn/ModeBar.tsx). A
 * second tap on the start lets it go; an end nothing leads to is said, and
 * another one can be tapped.
 */
export function chainPick(s: GraphUi, id: string, ctx: Ctx, core: CoreReduce): Step {
  const chain = s.chain;
  const tick: GraphEffect[] = [haptic('tick')];
  if (chain.mode === 'pickStart') {
    return {
      state: { ...s, chain: { ...CHAIN_IDLE, mode: 'pickEnd', startId: id } },
      effects: tick,
    };
  }
  if (chain.mode !== 'pickEnd' || chain.startId === null) return same(s);
  if (chain.startId === id) {
    return { state: { ...s, chain: { ...CHAIN_IDLE, mode: 'pickStart' } }, effects: tick };
  }
  const route = buildChainRoute(chain.startId, id, ctx.view.elements, ctx.view.nodes);
  // 'adjacent' is start === end, which let the start go above.
  if (route.kind !== 'ok') {
    const from = nameOf(ctx.view, chain.startId);
    const to = nameOf(ctx.view, id);
    return {
      state: s,
      effects: [toast(`No chain leads from ${from} to ${to} yet`), haptic('warn')],
    };
  }
  return startTour(
    s,
    { startId: chain.startId, targetId: id, origin: 'pick', steps: route.steps },
    ctx,
    core,
  );
}

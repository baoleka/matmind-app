/**
 * The mode-slice registry (plan Item 2 step 3) — the one static module that
 * knows which Phase 2 slices exist and whether the lazy ones have loaded.
 *
 * `SLICE_ORDER` is the interception priority of spec §2.5 (tour → quiz →
 * recall → focus → nav → lens → bloom). `nav` is static: the graph screen
 * renders what it owns (the trail, `?nav=tonight`) on its first view. The
 * other six, with the learn modules only they use (`learn/grades`,
 * `learn/quiz`, `learn/tourPlan`), live in the lazy chunk
 * `store/modeSlices.ts`, which registers them here when it is evaluated. Until
 * then the composed reducer (`graphStore.ts`, cached by `registryVersion()`)
 * runs without them, and their actions are the core's no-ops.
 *
 * Registration always comes before the first dispatch that needs it:
 * - every lazy surface that can dispatch a mode action (`GraphModes`,
 *   `MapTools`, `GraphKeys`, `QuickNav`, `LongPressMenu`) imports
 *   `store/modeSlices` statically, so its chunk cannot run without it;
 * - GraphScreen calls `ensureModeSlices()` on mount, so the chunk is fetched
 *   right after the map whatever is opened first;
 * - `createGraphStore` (useGraphStore.ts) holds back any action for which
 *   `needsModeSlices` is true until `ensureModeSlices()` settles: outside the
 *   reducer, which stays pure and synchronous.
 *
 * No React, no React Flow, no DOM.
 */
import type { GraphAction, GraphUi, Slice } from '../graphStore';
import type { runModeEffect } from './modeEffects';

export const SLICE_ORDER = ['tour', 'quiz', 'recall', 'focus', 'nav', 'lens', 'bloom'] as const;
export type SliceName = (typeof SLICE_ORDER)[number];
/** The slices `store/modeSlices.ts` registers; `nav` is static (store/slices.ts). */
export type ModeSliceName = Exclude<SliceName, 'nav'>;

/**
 * `SLICE_ORDER` minus the static slice, derived so a lazy slice added to the
 * order is registered (and awaited by `modeSlicesReady`) with the rest. The
 * inferred predicate narrows to `ModeSliceName`: a name this filter and the
 * `Exclude` above disagree on fails to compile in `registerModeSlices`.
 */
const MODE_SLICE_NAMES = SLICE_ORDER.filter((name) => name !== 'nav');

const registered = new Map<ModeSliceName, Slice>();
let version = 0;

let effectsOf: typeof runModeEffect | null = null;

/** What runs the effects only these slices ask for (store/modeEffects.ts), or null before them. */
export const modeEffects = (): typeof runModeEffect | null => effectsOf;

/** Called once by `store/modeSlices.ts`; registering the same slices again changes nothing. */
export function registerModeSlices(
  slices: Readonly<Record<ModeSliceName, Slice>>,
  effects: typeof runModeEffect,
): void {
  effectsOf = effects;
  let changed = false;
  for (const name of MODE_SLICE_NAMES) {
    if (registered.get(name) === slices[name]) continue;
    registered.set(name, slices[name]);
    changed = true;
  }
  if (changed) version += 1;
}

/** A registered lazy slice, or null while `store/modeSlices.ts` has not loaded. */
export function modeSlice(name: ModeSliceName): Slice | null {
  return registered.get(name) ?? null;
}

/** Bumps on every registration that changed a slice: the composed reducer's cache key. */
export function registryVersion(): number {
  return version;
}

export function modeSlicesReady(): boolean {
  return registered.size === MODE_SLICE_NAMES.length;
}

let loading: Promise<void> | null = null;

/**
 * Load and register the lazy slices: ONE shared `import('./modeSlices')`. A
 * failed load (offline, chunk not precached) is forgotten, so the next call
 * asks again — which refetches only in browsers that no longer cache a failed
 * module fetch (whatwg/html#10327; not stable Chrome as of 2026-09, whose
 * module map rejects a repeated `import()` of that URL at once until a
 * reload). In the app a failed fetch does more than this: `GraphModes` and
 * `GraphKeys` import the chunk statically and are always mounted, so their
 * lazy loads reject with it and the route's error boundary offers a reload.
 */
export function ensureModeSlices(): Promise<void> {
  if (modeSlicesReady()) return Promise.resolve();
  loading ??= import('./modeSlices').then(
    () => undefined,
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

/**
 * The Phase 2 actions `reduceCore` leaves to the slices, split by owner and
 * declared ONCE: graphStore.ts builds its `SLICE_ACTIONS` from the two lists.
 * The static nav slice owns these…
 */
export const STATIC_SLICE_ACTIONS = [
  'portal/go',
  'trail/pick',
  'wedge/go',
  'quickNav/tab',
] as const satisfies readonly GraphAction['type'][];

/** …and only a lazy slice acts on these: without it they are the core's no-ops. */
export const LAZY_SLICE_ACTIONS = [
  'focus/set',
  'focus/degree',
  'focus/pathTo',
  'focus/back',
  'preview/set',
  'preview/clear',
  'preview/play',
  'recall/toggle',
  'recall/prompt',
  'recall/confidence',
  'recall/reveal',
  'recall/grade',
  'recall/skip',
  'review/recorded',
  'reviews/recorded',
  'quiz/start',
  'quiz/pick',
  'quiz/next',
  'quiz/exit',
  'tour/start',
  'tour/fromHere',
  'tour/reveal',
  'tour/next',
  'tour/prev',
  'tour/branch',
  'tour/pacing',
  'tour/loop',
  'tour/mark',
  'tour/tick',
  'tour/pause',
  'tour/resume',
  'tour/finish',
  'tour/exit',
  'tour/gradeMarked',
  'tour/closeSummary',
  'rehearsal/logLate',
  'lens/toggle',
  'bloom/detected',
  'bloom/settled',
] as const satisfies readonly GraphAction['type'][];

/** The action types `needsModeSlices` holds outright. */
const MODE_ACTIONS: ReadonlySet<GraphAction['type']> = new Set<GraphAction['type']>(
  LAZY_SLICE_ACTIONS,
);

/** A state only a lazy slice can have produced: every action then passes through those slices. */
const inLazyMode = (s: GraphUi): boolean =>
  s.focus !== null ||
  s.tour !== null ||
  s.quiz !== null ||
  s.recall.on ||
  s.recall.pending !== null ||
  s.lens ||
  s.blooms.size > 0;

/**
 * True when reducing `a` in `s` now would miss a lazy slice: a mode action, a
 * long press (a technique's focuses on it) and what its menu offers of a mode,
 * the chain's end pick (it starts a tour, store/chainPick.ts), or any action in
 * a state a lazy slice made. Always false once the slices are registered.
 */
export function needsModeSlices(s: GraphUi, a: GraphAction): boolean {
  if (modeSlicesReady()) return false;
  if (MODE_ACTIONS.has(a.type) || inLazyMode(s)) return true;
  if (a.type === 'node/longPress') return true;
  if (a.type === 'menu/pick') return a.item === 'rehearse' || a.item === 'focus';
  return a.type === 'node/tap' && s.chain.mode === 'pickEnd';
}

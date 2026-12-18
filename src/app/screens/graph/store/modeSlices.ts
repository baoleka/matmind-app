/**
 * The lazy mode slices (plan Item 2 step 3): tour, quiz, recall, focus, lens
 * and bloom, with the effects only they ask for, registered with
 * `store/registry.ts` when this module is evaluated — that is its whole job. It is never on the graph's load path: it arrives
 * through `ensureModeSlices()` (GraphScreen's mount, the store's safety net)
 * or as a static import of a lazy surface (`GraphModes`, `MapTools`,
 * `GraphKeys`, `QuickNav`, `LongPressMenu`), and it brings the learn modules
 * only these slices use (`learn/grades`, `learn/quiz`, `learn/tourPlan`).
 * `tests/graph-bundle-shape.test.ts` asserts GraphScreen's static graph never
 * reaches it.
 */
import type { Slice } from '../graphStore';
import { reduceBloom } from './bloom';
import { reduceFocus } from './focus';
import { reduceLens } from './lens';
import { runModeEffect } from './modeEffects';
import { reduceQuiz } from './quiz';
import { reduceRecall } from './recall';
import { registerModeSlices, type ModeSliceName } from './registry';
import { reduceTour } from './tour';

export const MODE_SLICES: Readonly<Record<ModeSliceName, Slice>> = {
  tour: reduceTour,
  quiz: reduceQuiz,
  recall: reduceRecall,
  focus: reduceFocus,
  lens: reduceLens,
  bloom: reduceBloom,
};

registerModeSlices(MODE_SLICES, runModeEffect);

/**
 * Quick-nav "Tonight" presenter (Phase 2 spec §3.11, REQ-tonight-*) — PURE.
 *
 * Turns Today's own inputs into the tab's rows: the headline (training day
 * or rest day), tonight's drill — the SAME technique Today names
 * (`pickSuggestion`) — with the chain that rehearses it (`drillRoute`: the
 * drilled technique's own step first, then on to an A-game finish), and
 * "This week's theme": the weekly theme's positions (`buildFocusAreas`; the
 * theme replaced the fixed FOCUS_AREAS list, owner decision 2026-10-08) —
 * NOT Phase 3's retrievability "What's fading" list (owner decision O1: the
 * two are never worded as one).
 *
 * No React, no React Flow, no DOM.
 */
import { whenLine } from '../../../../shared/trigger';
import type { FocusAreaModel, RehearseSuggestion } from '../../today/todayLogic';
import type { GraphView } from '../graphData';
import type { ChainStep } from '../graphLogic';
import { QUICK_NAV_EMPTY } from './lists';
import { drillRoute } from './tourPlan';

export const TONIGHT_COPY = {
  training: 'Training day: drill plan',
  rest: 'Rest day: light review',
  areasTitle: "This week's theme",
  areaEmpty: 'no techniques yet',
  /** No theme ever chosen: where to pick one. */
  noTheme: 'No theme yet: pick one on Today',
} as const;

export interface TonightDrill {
  techniqueId: string;
  name: string;
  /** The technique's position (the chain's start); null when unknown. */
  positionId: string | null;
  positionName: string | null;
  aGame: boolean;
  due: boolean;
  ease: number;
  /** `When <trigger>` (situation first, P2); null without a trigger. */
  when: string | null;
  /** On the map (a graph technique) — Go / Rehearse chain need it. */
  onMap: boolean;
  /** Where "Rehearse chain" ends (`drillRoute`); null → "No chain from … yet". */
  finishId: string | null;
  /**
   * The chain "Rehearse chain" plays, the drilled technique FIRST (its
   * position → it → where it leads, then on to `finishId`); null with no
   * chain (off the map, or a technique that leads nowhere).
   */
  steps: ChainStep[] | null;
}

export interface TonightArea {
  name: string;
  /** The theme position (tap → the map, when the map draws it). */
  positionId: string;
  dueCount: number;
  totalCount: number;
  /** `2 due · 5 total`, or `no techniques yet` (muted) when empty. */
  line: string;
  empty: boolean;
}

export interface TonightModel {
  training: boolean;
  headline: string;
  drill: TonightDrill | null;
  /** Shown instead of the drill card when there is no suggestion (`QUICK_NAV_EMPTY.tonight`). */
  emptyLine: string;
  areasTitle: string;
  areas: TonightArea[];
  /** Shown instead of the rows when no theme was ever chosen (`TONIGHT_COPY.noTheme`). */
  areasEmptyLine: string;
}

// `drillRoute` lives with `pickFinish` in learn/tourPlan.ts: the reducer's
// "rehearse from here" (store/tour.ts) needs it too, and this module (the
// lazy quick-nav's presenter) must stay off the reducer's import graph.
export { drillRoute, type DrillRoute } from './tourPlan';

export function tonightModel(
  suggestion: RehearseSuggestion | null,
  areas: readonly FocusAreaModel[],
  training: boolean,
  view: GraphView,
): TonightModel {
  let drill: TonightDrill | null = null;
  if (suggestion !== null) {
    const t = suggestion.technique;
    const onMap = view.nodes.get(t.id)?.kind === 'option';
    const positionId = onMap ? (view.nodes.get(t.id)?.parent ?? null) : t.position_id;
    const trigger = t.trigger?.trim() ?? '';
    const route = onMap ? drillRoute(view, t.id) : null;
    drill = {
      techniqueId: t.id,
      name: t.name,
      positionId,
      positionName: suggestion.positionName,
      aGame: suggestion.aGame,
      due: suggestion.due,
      ease: suggestion.ease,
      when: trigger === '' ? null : whenLine(trigger),
      onMap,
      finishId: route?.targetId ?? null,
      steps: route?.steps ?? null,
    };
  }
  return {
    training,
    headline: training ? TONIGHT_COPY.training : TONIGHT_COPY.rest,
    drill,
    emptyLine: QUICK_NAV_EMPTY.tonight,
    areasTitle: TONIGHT_COPY.areasTitle,
    areasEmptyLine: TONIGHT_COPY.noTheme,
    areas: areas.map((a) => ({
      name: a.name,
      positionId: a.positionId,
      dueCount: a.dueCount,
      totalCount: a.totalCount,
      empty: a.totalCount === 0,
      line:
        a.totalCount === 0 ? TONIGHT_COPY.areaEmpty : `${a.dueCount} due · ${a.totalCount} total`,
    })),
  };
}

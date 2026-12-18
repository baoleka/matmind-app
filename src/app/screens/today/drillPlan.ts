/**
 * A technique as a drill (SPEC §7): the moment that calls for it, its cue and
 * the ways on. One shape for Today's suggestion and for the card a Review
 * session ends on, so `DrillCard` draws both. Pure, no IO.
 */
import { drillHrefs, hasTrigger, type DrillHrefs } from '../../../shared/situation';
import type { TechniqueRow } from '../../../shared/types';

/** What a drill reads of its technique. */
export type DrillTechnique = Pick<
  TechniqueRow,
  'id' | 'name' | 'type' | 'priority' | 'trigger' | 'cue'
>;

export interface DrillPlan {
  techniqueId: string;
  name: string;
  type: TechniqueRow['type'];
  priority: TechniqueRow['priority'];
  /** What calls for it: "When" its trigger, else "From" its position. */
  moment: { tag: string; text: string };
  /** Trimmed cue, or null when blank. */
  cue: string | null;
  /** SM-2 has it due. */
  due: boolean;
  hrefs: DrillHrefs;
}

/** Words of the drill card, in the copy lint with Today's and the summary's. */
export const DRILL_COPY = {
  when: 'When',
  from: 'From',
  /** No trigger and no position to name. */
  anyPosition: 'your position',
  due: 'due',
  rehearse: 'Rehearse',
  seeOnMap: 'See on the map',
} as const;

export function drillPlan(
  technique: DrillTechnique,
  positionName: string | null,
  due: boolean,
): DrillPlan {
  const cue = technique.cue?.trim() ?? '';
  return {
    techniqueId: technique.id,
    name: technique.name,
    type: technique.type,
    priority: technique.priority,
    moment: hasTrigger(technique)
      ? { tag: DRILL_COPY.when, text: technique.trigger?.trim() ?? '' }
      : { tag: DRILL_COPY.from, text: positionName ?? DRILL_COPY.anyPosition },
    cue: cue === '' ? null : cue,
    due,
    hrefs: drillHrefs(technique.id),
  };
}

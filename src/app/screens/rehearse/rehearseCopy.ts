/**
 * The words of Rehearse's setup and its end (SPEC §7), under the copy lint.
 * The phases, their prompts and the lines around them are the legacy tool's,
 * verbatim: they live in rehearseLogic.ts and on the stage.
 */
import { countNoun } from '../../../shared/plural';

export const REHEARSE_COPY = {
  title: 'Rehearse',
  subtitle: 'First-person mental reps, eyes closed',
  /** The card of what is rehearsed; its row opens the sheet. */
  technique: 'Technique',
  choose: 'Choose a technique',
  search: 'Search techniques',
  byDue: 'Most due first',
  chosen: 'Chosen',
  freePractice: 'Free practice',
  freeHint: 'No technique in particular: your own game',
  session: 'Session',
  length: 'Session length',
  full: 'Full',
  quick: 'Quick, half the time',
  phases: 'Phases',
  total: (phases: number, clock: string): string => `${countNoun(phases, 'phase')} · ${clock}`,
  noPhase: 'Pick at least one phase.',
  beep: 'Beep',
  beepHint: 'A chime at each phase change',
  imagery: 'Imagery cues',
  imageryHint: 'Stance, room and feeling under each prompt',
  start: 'Start session',
  doneTitle: 'Session complete',
  parting: 'Parting thought',
  journal: 'Journal insights',
  grade: 'Grade what you recalled',
  done: 'Done',
} as const;

/**
 * Off the mat's names, on their own (SPEC §7 "Off the mat"): what Today's
 * card needs from the screen's words — the sessions, the competition types,
 * the belt — so Today never loads the screen's copy or the research texts
 * (`offmatCopy.ts` and `researchCopy.ts` re-export these).
 */
import type { CompTypeId, OffSessionId } from '../../../shared/offmatEntry';

export const SESSION_NAME: Readonly<Record<OffSessionId, string>> = {
  run1: '4×4 run #1',
  run2: '4×4 run #2',
  hiit: 'HIIT 20/10',
  force1: 'Strength circuit #1',
  force2: 'Strength circuit #2',
};

/** The competition types, as the planner names them. */
export const COMP_TYPE_LABEL: Readonly<Record<CompTypeId, string>> = {
  'ibjjf-gi': 'IBJJF gi',
  'ibjjf-nogi': 'IBJJF no-gi',
  'fj-open': 'Open France Judo BJJ (gi)',
  jjif: 'Jujitsu ne-waza (JJIF rules)',
  // Added with the Rules section (not in the French planner).
  'adcc-open': 'ADCC Open (no-gi)',
  'grappling-gi': 'Grappling Industries gi',
  'grappling-nogi': 'Grappling Industries no-gi',
};

/** The belt's words (its accessible name, its embroidery). */
export const BELT_COPY = {
  label: (taped: number) => `Belt: ${taped} of 4 stripes taped (4×4 #1, 4×4 #2, HIIT, circuits)`,
  embroidery: 'Off the mat',
} as const;

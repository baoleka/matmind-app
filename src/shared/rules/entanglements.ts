/**
 * Rules (SPEC §7 "Rules") — common leg entanglements read against knee
 * reaping. IBJJF's text names no position: its test (thigh behind the leg,
 * calf over the body above the knee, foot past the midline, inside pressure,
 * foot trapped) and its special cases decide. Where an independent
 * explainer classifies a position, the row says so (`secondary`, shown as
 * "commonly read as"); where nothing reliable does, it reads `unclear`.
 * Only the official cases ever become questions. Pure.
 */
import type { Sourced } from './types';

export const ENTANGLEMENTS = [
  'ashi_garami',
  'single_leg_x',
  'outside_ashi',
  'inside_sankaku',
  'fifty_fifty',
  'cross_ashi',
] as const;
export type Entanglement = (typeof ENTANGLEMENTS)[number];

/** Is it a reap? `when`: only in the graded case named by `becomes`. */
export type ReapReading = 'no' | 'yes' | 'unclear';

export interface EntanglementRow extends Sourced {
  position: Entanglement;
  reading: ReapReading;
  /**
   * The IBJJF case that turns this position into a foul, from the rulebook
   * itself (a code of the reaping row's graded cases), if any.
   */
  becomes?: string;
}

const FLO = 'flo-leg-entanglements-2020';
const IBJJF_REAP = { doc: 'ibjjf-rules-2024', loc: 'Knee reaping, pp. 32–33' };

export const ENTANGLEMENT_ROWS: readonly EntanglementRow[] = [
  // "does not include a knee reap" (irimi ashi garami) — and single leg X is
  // "identical"; it becomes a reap once the hip foot crosses the midline
  // (and a standing opponent's weighted foot counts as trapped).
  {
    position: 'ashi_garami',
    reading: 'no',
    becomes: 'foot_past_midline',
    src: { doc: FLO, loc: 'Irimi ashi garami' },
    status: 'secondary',
  },
  {
    position: 'single_leg_x',
    reading: 'no',
    becomes: 'foot_past_midline',
    src: { doc: FLO, loc: 'Irimi ashi garami ("identical to the single-leg X-guard")' },
    status: 'secondary',
  },
  // "Outside ashi positions do not technically reap the knee".
  {
    position: 'outside_ashi',
    reading: 'no',
    src: { doc: FLO, loc: 'Inside ashi vs outside ashi' },
    status: 'secondary',
  },
  // "Inside ashi variations commonly result in knee reaps" (saddle, 4-11,
  // honey hole): the reaping leg crosses their body, the foot usually past
  // their far hip — the shape of IBJJF's body-limit photos (p. 32): a DQ.
  {
    position: 'inside_sankaku',
    reading: 'yes',
    becomes: 'foot_past_body_limit',
    src: { doc: FLO, loc: 'Inside ashi vs outside ashi' },
    status: 'secondary',
  },
  // IBJJF treats 50/50 as normal play (it regulates stalling and sweeps in
  // it, 6.2.1 F and 5.7.5) and singles out one case on its reaping page: the
  // inside turn while they stand on the foot in your guard (severe foul). It
  // never says in so many words that 50/50 itself isn't a reap: a reading.
  {
    position: 'fifty_fifty',
    reading: 'no',
    becomes: 'inside_turn_5050',
    src: { doc: IBJJF_REAP.doc, loc: `${IBJJF_REAP.loc}; 6.2.1 F p. 26; 5.7.5 p. 25` },
    status: 'secondary',
  },
  {
    position: 'cross_ashi',
    reading: 'unclear',
    src: { doc: FLO, loc: 'Cross ashi (legality not addressed)' },
    status: 'unverified',
  },
];

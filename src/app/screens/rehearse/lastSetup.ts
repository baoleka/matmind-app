/**
 * The session as it was last set up (SPEC §7 Rehearse), per device: its length
 * and its phases. With every phase in, none is listed: that reads as all of
 * them, and so does a list emptied by hand, which nothing could start.
 */
import { createSetting } from '../settings/settingsStore';
import { ALL_PHASE_INDEXES } from './rehearseLogic';

export interface SessionSetup {
  /** Every phase at half its time. */
  quick: boolean;
  phases: readonly number[];
}

export const lastSetup = createSetting<SessionSetup>(
  'matmind.rehearse-setup',
  (raw) => {
    let kept: { quick?: unknown; phases?: unknown } = {};
    try {
      const value: unknown = JSON.parse(raw ?? '{}');
      if (typeof value === 'object' && value !== null) kept = value;
    } catch {
      // Unreadable: the usual session.
    }
    const listed = Array.isArray(kept.phases) ? kept.phases : [];
    const phases = ALL_PHASE_INDEXES.filter((index) => listed.includes(index));
    return {
      quick: kept.quick === true,
      phases: phases.length === 0 ? ALL_PHASE_INDEXES : phases,
    };
  },
  ({ quick, phases }) =>
    JSON.stringify({ quick, phases: phases.length === ALL_PHASE_INDEXES.length ? [] : phases }),
);

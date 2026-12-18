/**
 * The Standing retag (owner decision 2026-10-09, SPEC §12): Ankle Pick, Foot
 * Sweep and Single Leg are takedowns, though the legacy notes typed all three
 * `sweep`. `migrations/0008_standing_takedowns.sql` writes it on D1 (one
 * guarded UPDATE per row, the seq bookkeeping of the 0006 fill); `applyRetag`
 * is the same guarded change over plain rows, for `scripts/migrate/verify.ts`
 * and the tests, which run the two against each other on D1.
 */
import type { TechniqueRow } from '../../src/shared/types';

/** The rows the retag targets, by id, with the name each must still carry. */
export const STANDING_RETAG: readonly { id: string; name: string }[] = [
  { id: 'ankle_pick', name: 'Ankle Pick' },
  { id: 'foot_sweep', name: 'Foot Sweep' },
  { id: 'single_leg', name: 'Single Leg' },
];

export const RETAG_POSITION = 'standing';
export const RETAG_FROM = 'sweep';
export const RETAG_TO = 'takedown';

export type RetaggableRow = Pick<
  TechniqueRow,
  'id' | 'name' | 'position_id' | 'type' | 'deleted_at'
>;

/**
 * The migration's guarded retag applied to plain technique rows (pure): a
 * live target row that still carries its name, the Standing position and the
 * type `sweep` becomes a `takedown`; every other row is returned as it is.
 */
export function applyRetag<T extends RetaggableRow>(rows: readonly T[]): T[] {
  const names = new Map(STANDING_RETAG.map((entry) => [entry.id, entry.name]));
  return rows.map((row) =>
    names.get(row.id) === row.name &&
    row.deleted_at === null &&
    row.position_id === RETAG_POSITION &&
    row.type === RETAG_FROM
      ? { ...row, type: RETAG_TO }
      : row,
  );
}

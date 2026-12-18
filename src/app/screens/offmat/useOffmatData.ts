/**
 * Off the mat's data on screen: every off-mat row of this device, folded
 * once per change (SPEC §7). One live query with no deps: a week is a few
 * dozen rows, so week navigation reads from memory and never waits.
 */
import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { loadOffmatRows } from '../../db/offmat';
import { foldOffmat, type OffmatData } from '../../../shared/offmatWeek';

/** The folded data, or undefined while the first read is in flight. */
export function useOffmatData(): OffmatData | undefined {
  const rows = useLiveQuery(loadOffmatRows, []);
  return useMemo(() => (rows === undefined ? undefined : foldOffmat(rows)), [rows]);
}

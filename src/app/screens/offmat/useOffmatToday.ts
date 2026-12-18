/**
 * Today's card's data (SPEC §7 Today, "Off the mat"): its OWN live query —
 * this week's rows on, the competitions and the profile
 * (`loadOffmatRowsFrom`) — folded into `todayOffmat`, on Today's wall clock.
 * Today's screen keeps its one live query; this one lives with the card.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import { localDayKey, weekKey } from '../../../shared/day';
import { foldOffmat, todayOffmat, type TodayOffmat } from '../../../shared/offmatWeek';
import { loadOffmatRowsFrom } from '../../db/offmat';

/** undefined while the first read lands. */
export function useOffmatToday(now: Date): TodayOffmat | undefined {
  const todayKey = localDayKey(now);
  const monday = weekKey(todayKey);
  const rows = useLiveQuery(() => loadOffmatRowsFrom(monday), [monday]);
  return useMemo(
    () => (rows === undefined ? undefined : todayOffmat(foldOffmat(rows), todayKey)),
    [rows, todayKey],
  );
}

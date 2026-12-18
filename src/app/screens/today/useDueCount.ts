/**
 * The tab bar's live queue count (SPEC §7, Phase 3 spec §3.3) — its own small
 * module so the always-mounted tab bar pulls only this, `dueCount.ts` and
 * the Dexie layer into the ENTRY chunk, never todayHooks / todayLogic
 * (follow-up A6). todayHooks re-exports both functions for screen callers.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '../../db/dexie';
import { useClockWake } from '../../ui/useWallClock';
import { countThemeQueue, nextThemeQueueIso, queueLogSince } from './dueCount';

/**
 * Live weekly theme queue count — dueCount.countThemeQueue, the same
 * review-card filter and queue rule as Today's ring (reference pages never
 * count, nor cards outside the theme), so the tab bar's Review badge and
 * Today always agree. Pass the ISO string of a useWallClock() `now`: it is
 * the query dependency, so the count re-evaluates at local midnight (and the
 * Monday rollover) and on refocus, not only when a grade or a pick writes.
 * `undefined` while loading (and under SSR), and after a failed read
 * (`loadDueCount`).
 *
 * It also asks the wall clock to wake when a theme card next comes due
 * (`nextThemeQueueIso`, `useClockWake`): the badge counts it at that very
 * instant, and every screen on the shared clock moves on with it — a
 * re-plan on Review never freezes from an instant a theme card came due
 * after (review round 5).
 */
export function useDueCount(nowIso: string): number | undefined {
  const queue = useLiveQuery(() => loadThemeQueue(nowIso), [nowIso]);
  useClockWake(queue?.nextIso ?? null);
  return queue?.count;
}

/**
 * The due count's query, CONTAINED: a failed IndexedDB read (iOS "Connection
 * to Indexed Database server lost" after backgrounding, a DatabaseClosedError
 * once another tab upgrades the schema) resolves to `undefined` — no badge —
 * instead of rejecting. dexie-react-hooks re-throws a rejected query during
 * render; the badge also sits in its own error boundary (TabBar), since the
 * tab bar mounts OUTSIDE the route error boundary. The next wall-clock change
 * (refocus, local midnight) re-runs it.
 */
export async function loadDueCount(nowIso: string): Promise<number | undefined> {
  return (await loadThemeQueue(nowIso))?.count;
}

/** The queue count and when the queue next grows (`nextThemeQueueIso`), from one contained read. */
export async function loadThemeQueue(
  nowIso: string,
): Promise<{ count: number; nextIso: string | null } | undefined> {
  try {
    const db = getDb();
    const [positions, techniques, srsStates, weeklyThemes, reviews] = await Promise.all([
      db.positions.toArray(),
      db.techniques.toArray(),
      db.srs_state.toArray(),
      db.weekly_themes.toArray(),
      // This week's rows only: "asked this week" needs nothing older.
      db.review_log.where('reviewed_at').aboveOrEqual(queueLogSince(nowIso)).toArray(),
    ]);
    const inputs = { positions, techniques, srsStates, weeklyThemes, reviews };
    const now = new Date(nowIso);
    return { count: countThemeQueue(inputs, now), nextIso: nextThemeQueueIso(inputs, now) };
  } catch {
    return undefined;
  }
}

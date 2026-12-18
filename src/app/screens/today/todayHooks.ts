/**
 * [F4] Today-owned live hooks shared across screens (SPEC §7). They wrap
 * todayLogic's PURE functions in useLiveQuery so Today, the tab bar, Review,
 * Rehearse and the graph's Quick-nav derive due counts, weeks on track and
 * suggestions from one implementation — and so the db layer (repo.ts) never
 * has to import from a screen folder. todayLogic itself stays IO-free (unit
 * tested under node without Dexie).
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '../../db/dexie';
import { useWallClock } from '../../ui/useWallClock';
import { weeklyTarget } from '../settings/settingsStore';
import {
  activityDays,
  activityWindowStart,
  buildFocusAreas,
  localDayKey,
  pickSuggestion,
  weeksOnTrack,
  type FocusAreaModel,
  type RehearseSuggestion,
  type WeeksOnTrack,
} from './todayLogic';

/**
 * The live due count and its contained query live in ./useDueCount (the tab
 * bar imports that small module directly, so todayHooks / todayLogic stay
 * out of the entry chunk — follow-up A6); re-exported for screen callers.
 */
export { loadDueCount, useDueCount } from './useDueCount';

/**
 * Weeks on track against the live weekly target (Phase 3 spec §2.5) — the
 * Review summary's week line. Reads only the log rows of the evaluated weeks
 * (activityWindowStart), re-runs on every log write, on a target change
 * (REQ-week-8) and when the wall clock crosses into a new local day. The
 * query closes over the render's `now`: within one day key every `now`
 * yields the same weeks, so a re-run on a log write stays exact.
 */
export function useWeekProgress(): WeeksOnTrack | undefined {
  const now = useWallClock();
  const target = weeklyTarget.use();
  const dayKey = localDayKey(now);
  return useLiveQuery(async () => {
    const db = getDb();
    const since = activityWindowStart(now).toISOString();
    const [reviews, rehearsals] = await Promise.all([
      db.review_log.where('reviewed_at').aboveOrEqual(since).toArray(),
      db.rehearsal_log.where('completed_at').aboveOrEqual(since).toArray(),
    ]);
    return weeksOnTrack(activityDays(reviews, rehearsals), now, target);
  }, [dayKey, target]);
}

/**
 * THE rehearse suggestion (§7): weakest due A-game → A-game → due → any,
 * exactly todayLogic.pickSuggestion — so the Today card and the Rehearse
 * default picker name the same technique in every state (incl. zero-due),
 * inside the weekly theme when one is in force.
 */
export function useRehearseSuggestion(now: string): RehearseSuggestion | null | undefined {
  // `now`: the screen's wall clock, a query dependency (a clock read inside
  // froze which card is due at the last re-run, repo.ts `useDueTechniques`).
  return useLiveQuery(async () => {
    const db = getDb();
    const [positions, techniques, srsStates, weeklyThemes] = await Promise.all([
      db.positions.toArray(),
      db.techniques.toArray(),
      db.srs_state.toArray(),
      db.weekly_themes.toArray(),
    ]);
    return pickSuggestion({ positions, techniques, srsStates, weeklyThemes }, now);
  }, [now]);
}

/**
 * This week's theme positions, exactly todayLogic's buildFocusAreas — the
 * graph's Quick-nav "Tonight" tab lists them as "This week's theme" (Phase 2
 * spec §3.11; the weekly theme replaced the fixed FOCUS_AREAS list, owner
 * decision 2026-10-08; NOT Phase 3's retrievability "What's fading" panel).
 * buildFocusAreas reads positions, techniques, srs_state and the theme rows
 * only, so the logs are not loaded and do not wake this query. `now`: the
 * screen's wall clock, a query dependency — the areas' due counts and the
 * week's theme follow it like the drill beside them (B4 review round 1,
 * todayHooks.ts:84: the clock read inside the query left them stale).
 */
export function useFocusAreas(now: string): FocusAreaModel[] | undefined {
  return useLiveQuery(async () => {
    const db = getDb();
    const [positions, techniques, srsStates, weeklyThemes] = await Promise.all([
      db.positions.toArray(),
      db.techniques.toArray(),
      db.srs_state.toArray(),
      db.weekly_themes.toArray(),
    ]);
    return buildFocusAreas({ positions, techniques, srsStates, weeklyThemes }, now);
  }, [now]);
}

/**
 * [F6a] Live graph view (SPEC §4 "all UI reads via useLiveQuery"): positions,
 * techniques, srs_state, concepts, technique_concepts, media and the weekly
 * theme rows (the home suggestion's theme) from Dexie,
 * derived into the pure GraphView (graphData.ts). The rows re-emit on any
 * local or pulled change — the screen diffs structure vs SRS-only updates.
 *
 * The CLOCK is not the query's (plan §5.3 "recomputed only when srs_state
 * changes or at local midnight", §4.4 "decays daily"): nothing in this read
 * set changes at midnight, and a refocus sync writes only syncMeta, so a view
 * stamped inside the querier kept yesterday's due pulses, due counts and
 * retrievability fades on a graph left open (or resumed) past midnight while
 * Today and the Review badge moved on. The screen passes the shared wall
 * clock's instant (`useWallClock`, Phase 3 D15) and the view is re-derived
 * from the SAME rows when it ticks — no re-query. A clock-only rebuild keeps
 * `structureKey`, so it never reconciles the map; the model's identity cache
 * hands back every node whose encoding did not move.
 */
import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '../../db/dexie';
import { buildGraphView, type GraphView, type GraphViewInput } from './graphData';

/** The Dexie rows a view derives from — everything `buildGraphView` reads but the clock. */
export type GraphRows = Omit<GraphViewInput, 'nowIso'>;

/** The graph's tables, live (undefined while the first read is in flight). */
export function useGraphRows(): GraphRows | undefined {
  return useLiveQuery(async () => {
    const db = getDb();
    const [positions, techniques, srsRows, concepts, links, media, weeklyThemes] =
      await Promise.all([
        db.positions.toArray(),
        db.techniques.toArray(),
        db.srs_state.toArray(),
        db.concepts.toArray(),
        db.technique_concepts.toArray(),
        db.media.toArray(),
        // The home suggestion drills the weekly theme (§7), like Today's.
        db.weekly_themes.toArray(),
      ]);
    return { positions, techniques, srsRows, concepts, links, media, weeklyThemes };
  }, []);
}

/** The view of `rows` at the instant `nowIso` (pure; what the hook memoises). */
export function graphViewAt(rows: GraphRows, nowIso: string): GraphView {
  return buildGraphView({ ...rows, nowIso });
}

/**
 * The live view at `nowIso` — pass the ISO string of a `useWallClock()` `now`
 * so due-ness and retrievability re-derive at local midnight and on refocus,
 * exactly when Today and the tab bar's Review badge do.
 */
export function useGraphView(nowIso: string): GraphView | undefined {
  const rows = useGraphRows();
  return useMemo(
    () => (rows === undefined ? undefined : graphViewAt(rows, nowIso)),
    [rows, nowIso],
  );
}

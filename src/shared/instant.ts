/**
 * Write instants that land after a stored row (SPEC §4: last-write-wins is
 * strict-greater on `updated_at`). Import-free and tiny on purpose: the repo
 * writers on the graph's budgeted load path use them, and importing them
 * from cardMerge.ts would bring the matcher along (§13).
 */

/** How far past the stored row a floored write may land: 1..FLOOR_SPREAD_MS ms. */
export const FLOOR_SPREAD_MS = 999;

/**
 * `clock`, or — when the clock is not past `previous` — an instant 1 to 999 ms
 * after it, at random. Always +1 ms, two devices trailing one stored row
 * stamped the same instant, and the second push tied the first: nothing
 * written, the edit reverted without a trace (owner decision 2026-10-31
 * "sync ties — rare + visible", max review findings #35, #43–#45). A tie is
 * now about 1 in 1,000 of those, and the server keeps a differing tie in
 * revisions. `random`: a test's fixed draw.
 */
export function instantAfter(
  clock: string,
  previous: string,
  random: () => number = Math.random,
): string {
  const at = Date.parse(clock);
  const floor = Date.parse(previous) + 1;
  // An unparsable stored instant (never written by this app) floors nothing.
  if (!Number.isFinite(floor) || at >= floor) return clock;
  const spread = Math.min(Math.floor(random() * FLOOR_SPREAD_MS), FLOOR_SPREAD_MS - 1);
  return new Date(floor + spread).toISOString();
}

/**
 * Two instants in time order: negative, 0 (the same millisecond) or
 * positive. By value, never as strings: the schema accepts any fraction
 * length (migrated rows keep 6 digits or none), and "…:00Z" sorts after
 * "…:00.500Z" as text though it is 500 ms earlier (max review run 1,
 * schemas.ts:20). An unparsable instant falls back to text order.
 */
export function compareInstants(a: string, b: string): number {
  const left = Date.parse(a);
  const right = Date.parse(b);
  if (Number.isNaN(left) || Number.isNaN(right)) return a < b ? -1 : a > b ? 1 : 0;
  return left - right;
}

/** The latest of some instants ('' when none): what a write must come after. */
export function latestInstant(instants: readonly (string | null | undefined)[]): string {
  let latest = '';
  for (const at of instants) {
    if (at !== null && at !== undefined && (latest === '' || compareInstants(at, latest) > 0)) {
      latest = at;
    }
  }
  return latest;
}

/**
 * The instant of a write that replaces `existing`: now, or just after the
 * row as this device holds it when the clock trails it — a device whose
 * clock runs behind the other's still writes after what it read, so a
 * causally later edit or delete never loses the server's last-write-wins to
 * the row it replaced (max review run 1, repo.ts:142). A new row: now.
 */
export function stampAfter(
  now: string,
  existing: { updated_at?: string | null } | null | undefined,
): string {
  const stored = existing?.updated_at;
  return typeof stored === 'string' && stored !== '' ? instantAfter(now, stored) : now;
}

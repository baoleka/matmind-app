/**
 * A list of results whose rows send a typed character on into their search
 * field (search/resultKeys.ts: the search sheet and the Library's list; the
 * map's MapSearch). A key typed on one of its rows is typing: the kit's
 * GradeRow grades nothing with it and the shell's shortcuts leave it alone,
 * so a "3" meant for the field never grades the self-test behind the search,
 * and a "/" never opens a second one (review 2026-12-17).
 */
export const TYPEAHEAD_ATTR = 'data-typeahead';

/** Spread on the element that hears the rows' keys: `<div {...TYPEAHEAD_PROPS}>`. */
export const TYPEAHEAD_PROPS = { [TYPEAHEAD_ATTR]: '' } as const;

/** Whether `target` is such a list or sits inside one (duck-typed: tests pass plain objects). */
export function inTypeahead(target: unknown): boolean {
  if (target === null || typeof target !== 'object') return false;
  const closest = (target as { closest?: unknown }).closest;
  if (typeof closest !== 'function') return false;
  try {
    return (closest as (selector: string) => unknown).call(target, `[${TYPEAHEAD_ATTR}]`) !== null;
  } catch {
    return false;
  }
}

/**
 * Count copy: "1 card due", "2 cards due", "0 cards due". English only — the
 * singular for exactly 1, the plural for every other count (0 included).
 * Every count string on Today, Review and Rehearse goes through here, so a
 * "1 cards" can never be rendered (tests/copy-lint.test.ts renders each
 * copy function with 1 and with 2). Pure, IO-free.
 */

/** The noun for `n`: `singular` when n === 1, else `plural` (default: singular + "s"). */
export function pluralNoun(n: number, singular: string, plural: string = `${singular}s`): string {
  return n === 1 ? singular : plural;
}

/** "<n> <noun>" — the count and its noun, agreed ("1 card", "3 cards"). */
export function countNoun(n: number, singular: string, plural?: string): string {
  return `${n} ${pluralNoun(n, singular, plural)}`;
}

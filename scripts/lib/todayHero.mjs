/**
 * How the browser scripts read the week's sign on Today (SPEC §7) — plain
 * patterns, no imports, so the unit tests pin TODAY_COPY against the very ones
 * smoke, a11y and screenshots match (tests/f4-today-screen.test.tsx).
 */

/**
 * The sign's region: "Today's reviews" in EVERY state — the weekly theme with
 * its queue, or the "Pick this week’s theme" prompt of a device with no theme
 * yet. Wait on it after a login: a fresh profile may bootstrap before the
 * first pick reaches it.
 */
export const TODAY_HERO = "Today's reviews";

/** Its button once a theme is in force: "Review 12 cards", or "Review ahead" with none left. */
export const REVIEW_BUTTON = /^Review (?:\d+ cards?|ahead)$/;

/**
 * How many cards that button announces.
 *
 * @param {string | null} name its text
 */
export function queueCount(name) {
  const found = /^Review (\d+) cards?$/.exec((name ?? '').trim());
  return found === null ? 0 : Number(found[1]);
}

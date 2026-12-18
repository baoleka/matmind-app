/**
 * How wide the map's words are, without asking the browser: the strip
 * (layout/strip.ts) gives each stop the height its name wraps to, and the
 * overview (lines/names.ts, in a worker) finds each station's name a free side.
 *
 * Measured in Chromium on the app's own Inter at weight 650. Kerning only ever
 * takes a little away, so a sum of advances is a close upper bound (+0 to 2 %).
 */

/** Hundredths of an em, from the space (U+0020) to the tilde (U+007E). */
const ADVANCE: readonly number[] = [
  24, 33, 54, 65, 65, 101, 67, 33, 38, 38, 55, 68, 33, 47, 33, 38, 67, 43, 63, 64, 67, 62, 65, 60,
  65, 65, 33, 34, 68, 68, 68, 55, 101, 75, 66, 74, 72, 61, 59, 75, 75, 28, 58, 71, 57, 93, 76, 77,
  65, 78, 66, 65, 66, 73, 75, 105, 73, 72, 66, 38, 34, 38, 48, 47, 36, 58, 63, 59, 63, 59, 35, 63,
  62, 27, 27, 58, 27, 91, 62, 61, 63, 63, 41, 56, 35, 62, 59, 85, 58, 60, 57, 46, 37, 46, 68,
];
/** Any other character: about the widest of the common letters. */
const OTHER = 68;
/** How much kerning may take away: words a little too long for a line may still share it. */
const KERNED = 0.98;

/** Width of `text` on one line, in px, at `px` font size. */
export function textWidth(text: string, px: number): number {
  let hundredths = 0;
  // Decomposed, an accented letter is its bare letter and a mark of no width.
  for (const ch of text.normalize('NFD').replace(/\p{M}/gu, '')) {
    hundredths += ADVANCE[(ch.codePointAt(0) ?? 0) - 32] ?? OTHER;
  }
  return (hundredths * px) / 100;
}

/** The pieces a line can break between: at a space, after a hyphen or a slash. */
const piecesOf = (text: string): string[] => text.match(/[^\s/-]*[/-]+|[^\s/-]+\s*|\s+/g) ?? [];

/**
 * How many lines `text` takes in a column `maxW` px wide (a longer word breaks
 * anywhere), with a mark `tail` px wide that stays by its last word, and how
 * wide the widest is at most (a balanced text is narrower).
 */
export function wrapped(
  text: string,
  px: number,
  maxW: number,
  tail = 0,
): { lines: number; w: number } {
  let lines = 1;
  let used = 0;
  let w = 0;
  const pieces = piecesOf(text);
  for (const [i, piece] of pieces.entries()) {
    // A space at a line's end hangs: it never sends its word to the next line.
    const word = textWidth(piece.trimEnd(), px) + (i === pieces.length - 1 ? tail : 0);
    if (used > 0 && used + word > maxW) {
      if ((used + word) * KERNED <= maxW) w = maxW;
      lines += 1;
      used = 0;
    }
    w = Math.max(w, Math.min(used + word, maxW));
    if (word > maxW) {
      lines += Math.ceil(word / maxW) - 1;
      used = word % maxW;
    } else {
      used += textWidth(piece, px);
    }
  }
  return { lines, w };
}

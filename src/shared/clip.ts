/**
 * Cutting text to a length the way the request schemas count it: in UTF-16
 * units (`string.length`, what a zod `.max()` checks), never inside a
 * surrogate pair. A cut between the two halves of an emoji leaves a lone
 * high surrogate, which the Messages API refuses as a whole request (400 "no
 * low surrogate in string"), so one long trigger or note failed every AI call
 * it rode in (max review runs 3 and 4: deckCheck.ts:187, prompts.ts:129).
 */

/** The first `n` UTF-16 units of `text`, one fewer when the cut would split a surrogate pair. */
export function headUnits(text: string, n: number): string {
  if (text.length <= n) return text;
  if (n <= 0) return '';
  const last = text.charCodeAt(n - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? n - 1 : n);
}

/** `text` within `max` UTF-16 units, an ellipsis marking a cut. */
export function clipText(text: string, max: number): string {
  return text.length <= max ? text : `${headUnits(text, max - 1)}…`;
}

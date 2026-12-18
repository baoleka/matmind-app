/**
 * A trigger as typed often starts with its own "When" ("When he posts"), and
 * is written as a sentence of its own ("Opponent posts a hand"). Every surface
 * that shows one already says "when" — the amber tag (kit Situation), a line
 * of text (`whenLine`) — so here are the two things they all need: the trigger without its own connective, and
 * its first letter as it reads mid-sentence. Import-free: the kit and the map
 * load it.
 */

/** A leading "When" / "If" the learner typed into the trigger itself. */
const LEADING_CONNECTIVE = /^(?:when|if)\b[\s,:]*/iu;
/** A lone "A" before another word: the article, never an initialism. */
const LEADING_ARTICLE = /^A\s+\S/u;

/** The trigger without its own leading "When" / "If"; as typed when nothing else is left. */
export function bareTrigger(trigger: string): string {
  const trimmed = trigger.trim();
  const bare = trimmed.replace(LEADING_CONNECTIVE, '');
  return bare === '' ? trimmed : bare;
}

/**
 * Words as the middle of a sentence: the first letter lower-cased — unless the
 * first word looks like an acronym or a proper noun, which keeps its capital:
 * its first capital is NOT followed by a lower-case letter ("DLR", "SLX",
 * "X-guard", "I") or a capital comes later in the word ("McGregor").
 * "Opponent reaches…" → "opponent reaches…". The article "A" before another
 * word is lower-cased like any first word ("A collar grip is set" → "a collar
 * grip is set"); a lone "A" is not touched. A Title-case proper noun ("Kimura
 * grip set") cannot be told from a sentence-case first word without a
 * dictionary, so it is lower-cased too.
 */
export function midSentence(words: string): string {
  const first = /^\S+/u.exec(words)?.[0] ?? '';
  const keepsCapital =
    !LEADING_ARTICLE.test(words) &&
    (/^\p{Lu}(?!\p{Ll})/u.test(first) || /\p{Lu}/u.test(first.slice(1)));
  if (keepsCapital) return words;
  return words.charAt(0).toLocaleLowerCase('en') + words.slice(1);
}

/**
 * The trigger as words, where no tag can stand (a row's meta line, an edge's
 * label): "When opponent posts a hand", never "When: When he posts".
 */
export function whenLine(trigger: string): string {
  return `When ${midSentence(bareTrigger(trigger))}`;
}

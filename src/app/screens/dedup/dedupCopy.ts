/**
 * The words of the dedup check (SPEC §3 "One card per move per position",
 * §7 Inbox and Library): the Inbox summary and entry heads, the "Goes to"
 * select, the question panel, the Apply gate, the announcements, and the
 * technique editor's repeat line and panel. Linted by tests/copy-lint.test.ts:
 * no loss framing, and every count agrees with its noun (countNoun /
 * pluralNoun, rendered at 1 and 2).
 */
import { countNoun, pluralNoun } from '../../../shared/plural';

/** The fields a merge can fill, as their labels read in the editor and the Inbox. */
export const FIELD_LABELS = {
  type: 'Type',
  leads_to: 'Leads to',
  trigger: 'When',
  priority: 'Priority',
  cue: 'Cue',
} as const;

/** "When", "When and Cue", "Type, When and Cue". */
export function listWords(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`;
}

export const DEDUP_COPY = {
  // While the AI structures a note — it checks it against the deck too.
  structuring: (cards: number) =>
    `Structuring your note and checking it against your ${countNoun(cards, 'card')}…`,
  structuringDeck: 'Structuring your note and checking it against your cards…',

  // The plan's summary line.
  checkedAgainst: (cards: number) => `Checked against your ${countNoun(cards, 'card')}`,
  noRepeats: 'no repeats.',
  intoExisting: (n: number) =>
    `${n} ${pluralNoun(n, 'goes into an existing card', 'go into existing cards')}`,
  alreadyThere: (n: number) => `${n} already there`,
  questionsForYou: (n: number) => `${countNoun(n, 'question')} for you`,
  namesToChange: (n: number) => `${countNoun(n, 'name')} to change`,

  // An entry's head (inbox/entryHead.ts): where it goes, then why.
  goesInto: (card: string, position: string | null) =>
    position === null ? `Add to “${card}”` : `Add to “${card}” · ${position}`,
  whyExact: 'Same name in this position.',
  whyYou: 'Your choice.',
  leftOut: (n: number) =>
    `${countNoun(n, 'line')} already there ${pluralNoun(n, 'is', 'are')} left out.`,
  // Editing a merge's notes edits the whole note; Apply adds what the card lacks.
  editWholeNote: (card: string) =>
    `Your whole note. Apply adds only what “${card}” doesn’t say yet.`,
  // Lines the card already has, written again over or before the new ones.
  comeAlong: (n: number) =>
    `${countNoun(n, 'line')} already there ${pluralNoun(n, 'comes', 'come')} along, to keep what’s new in place.`,
  alsoElsewhere: (n: number, card: string) =>
    `${countNoun(n, 'line')} here ${pluralNoun(n, 'is', 'are')} also in “${card}” in another place: kept, in case ${pluralNoun(n, 'it belongs', 'they belong')} here too.`,
  alreadyIn: (card: string, position: string | null) =>
    position === null ? `Already in “${card}”` : `Already in “${card}” · ${position}`,
  nothingNew: 'Nothing new to add, so it starts off. Turn it on to add it anyway.',
  newCard: 'New card',
  keptApart: (card: string) => `You said it differs from “${card}”.`,
  folded: (n: number) =>
    `Your note mentions this move ${n === 1 ? 'twice' : `${n + 1} times`}: every part is here.`,
  updates: (card: string, position: string | null) =>
    position === null ? `Update “${card}”` : `Update “${card}” · ${position}`,

  // The "Goes to" select.
  goesTo: 'Goes to',
  aNewCard: 'A new card',

  // The question panel.
  yourCall: 'Your call',
  askTitle: (card: string) => `Same card as “${card}”?`,
  whyAiUnsure: 'The AI could not tell.',
  whyProbable: 'Their names are close.',
  whyBothEnds: (position: string) => `It may be the same move, filed under ${position}.`,
  whyOtherPosition: (position: string) =>
    `The AI added it to a card that starts in ${position}, another starting position.`,
  whyReferencePage: 'A reference page here has this name.',
  // A merge by name into another card than the one the AI had picked.
  aiPicked: (card: string, position: string | null) =>
    `The AI had picked “${card}”${position === null ? '' : ` · ${position}`}; this card has the name it gave.`,
  // An AI correction the app can only add (it never sees the card's notes).
  correctionAdds:
    'The AI says this corrects the card: Apply only adds the corrected lines. Take the old ones out on the card.',
  correctionNothingNew: 'Nothing new to add. To correct the card, edit it.',
  correctionFills: (fields: string) =>
    `The AI says this corrects the card: Apply fills its ${fields}; no line is added.`,
  sideExisting: 'Already a card',
  sideNew: 'From this note',
  /** A card with no When of its own. */
  reviewAsks: (what: string) => `Review asks: ${what}`,
  moreLines: (n: number) => `+ ${countNoun(n, 'more line')}`,
  fewerLines: 'Fewer lines',
  noNotes: 'No notes yet.',
  answerSame: 'Yes, add to it',
  answerDifferent: 'No, keep both',

  // A kept-new entry (or a renamed card) whose name repeats another card of its position.
  renameNeeded: (card: string) =>
    `“${card}” is already a card here: rename this one to keep it separate.`,
  renameNeededEntry: (name: string) =>
    `Another entry of this note is also called “${name}”: rename one of them.`,
  // A new card whose name repeats a review card: Apply adds its lines to that card.
  joinsOnApply: (card: string) =>
    `“${card}” is already a card here: Apply adds the new lines to it.`,
  // The comparison's side for an entry under a position this apply creates.
  newPositionSide: (position: string) => `${position} (new position)`,

  // The Apply gate.
  answerToApply: (n: number) => `Answer ${countNoun(n, 'question')} to apply.`,
  renameToApply: (n: number) => `Rename ${countNoun(n, 'entry', 'entries')} to apply.`,
  goToQuestion: 'Go to the question',
  goToName: 'Go to the name',

  // Announcements (a visually hidden status line).
  liveInto: (card: string) => `Goes into “${card}”.`,
  liveAlreadyIn: (card: string) => `Already in “${card}”: nothing new to add.`,
  liveNew: 'Kept as a new card.',
  liveGone: (card: string) => `“${card}” is no longer in your cards: kept as a new card.`,
  liveQuestionsLeft: (n: number) =>
    n === 0 ? 'No questions left: ready to apply.' : `${countNoun(n, 'question')} left.`,
  liveNothingToApply: 'Nothing new to apply.',

  // After Apply (toast).
  applied: (changes: number, into: number) =>
    `Applied ${countNoun(changes, 'change')}.${
      into > 0
        ? ` ${into} ${pluralNoun(into, 'went into an existing card', 'went into existing cards')}.`
        : ''
    }`,
  guardedOne: (name: string) => `“${name}” was already a card, so its new lines went there.`,
  guardedMany: (n: number) =>
    `${countNoun(n, 'entry', 'entries')} already had a card, so their new lines went there.`,

  // The technique editor.
  editorRepeat: (card: string, position: string) => `“${card}” is already a card in ${position}.`,
  editorProbable: (card: string) => `Close to “${card}” in this position.`,
  editorMoveRepeat: (position: string) =>
    `Another card in ${position} has this name: rename it to save.`,
  addToInstead: 'Add to it instead',
  repeatTitle: (card: string, position: string) => `“${card}” is already a card in ${position}`,
  repeatBody: 'Add your notes to it, or rename this one.',
  addTo: (card: string) => `Add to “${card}”`,
  addedOverlay: (lines: number, filled: string, repeated = 0) => {
    if (lines === 0 && filled === '') return 'It already has every line you wrote.';
    const parts: string[] = [];
    // Lines it already has, written again so the new ones read in place.
    const along =
      repeated > 0
        ? ` (with ${countNoun(repeated, 'line')} it already has, so ${pluralNoun(lines, 'it reads', 'they read')} in place)`
        : '';
    if (lines > 0) parts.push(`added ${countNoun(lines, 'new line')}${along}`);
    if (filled !== '') parts.push(`filled ${filled}`);
    const text = parts.join(' and ');
    return `${text.charAt(0).toUpperCase()}${text.slice(1)}. Save to keep the changes.`;
  },
  addedToToast: (card: string) => `Added to “${card}”`,

  // Apply held after its sync, or the note re-structured meanwhile.
  applyHeld: 'Not applied: something changed while syncing. See the line above Apply.',
  applyRestructured: 'This note was structured again on another device. Check it, then apply.',
} as const;

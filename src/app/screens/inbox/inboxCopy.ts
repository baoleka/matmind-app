/**
 * The words of the Inbox (SPEC §7 Inbox), and of the places that lead to it:
 * the Library's card, Today's row, Capture's link. Linted by
 * tests/copy-lint.test.ts: counts go through `countNoun`, nothing is framed as
 * a loss. What the dedup check says of an entry is dedupCopy.ts's.
 */
import { countNoun } from '../../../shared/plural';

export const INBOX_COPY = {
  title: 'Inbox',
  /** What waits, wherever the Inbox is named. */
  toFile: (notes: number): string =>
    notes === 0 ? 'Nothing to file' : `${countNoun(notes, 'note')} to file`,

  // ── The list ──
  ready: 'Ready to file',
  /** Its read goes on without the note being open. */
  reading: 'The AI is reading it…',
  emptyTitle: 'Nothing to file',
  empty:
    'Write what you learned after training, share text from another app, or import a file (.md,\u00a0.txt or\u00a0.docx). It waits here until you file it.',
  capture: 'Go to Capture',

  // ── A note you discarded ──
  discarded: 'Discarded',
  discardedHint: 'Kept here in case you want one back.',
  restore: 'Restore',
  restoreNote: (text: string): string => `Restore “${text}”`,
  restored: 'Back in your inbox.',

  // ── A note ──
  itemTitle: 'Inbox note',
  back: 'Back to inbox',
  missingTitle: 'Note not found',
  missing: 'It may have been filed or discarded on another device.',
  filedTitle: 'Filed note',
  filed: 'Its moves are in your library.',
  discardedTitle: 'Discarded note',
  rawNote: 'Your note, as captured',
  structure: 'Structure with AI',
  /** Under "Structure with AI" without a connection: what still works. */
  structureOffline: 'You can convert the note yourself meanwhile.',
  convert: 'Convert manually',
  discard: 'Discard note',
  discardedToast: 'Note discarded.',
  undo: 'Undo',
  saveFailed: 'That did not save. Try again.',

  // ── The AI did not answer: it stays on the note ──
  aiRefusal: {
    title: 'The AI declined this note',
    body: 'Convert it manually, or discard it and capture it again in other words.',
  },
  aiCutOff: {
    title: 'The AI’s answer was cut off',
    body: 'Try again, or discard it and capture it again in parts.',
  },
  aiFailed: {
    title: 'The AI did not finish',
    body: 'Try again, or convert the note manually.',
  },

  // ── What the AI proposes ──
  newPosition: 'New position',
  positionUnknown: 'The AI named a position you don’t have, so this adds it.',
  cardUnknown: 'The AI named a card you don’t have, so this makes a new one.',
  include: (name: string): string => `Include ${name}`,
  leftOut: 'Left out',
  name: 'Name',
  notes: 'Notes',
  noNotesYet: 'No notes yet.',
  editNotes: 'Edit notes',
  doneEditing: 'Done editing',
  /** The two parts of what a card will hold: its own notes, then what is added. */
  currentNotes: 'Current notes',
  currentEnd: 'End of the current notes',
  added: 'Added',
  addedUnder: 'Added under the end of the current notes.',
  replaces: 'Replaces the current notes, or only adds if the card changes before you apply.',
  details: 'Details',
  /** The details of a new card, when none is filled. */
  noDetails: 'None filled',
  /** The details of a card this goes into. */
  noChange: 'No change',
  changes: (what: string): string => `Changes ${what}`,
  whenHint: 'What you see just before it.',
  apply: 'Apply',
  nothingToApply: 'Nothing new to apply',
  applyFailed: 'That did not apply, and nothing was changed. Try again.',

  // ── After it is applied ──
  appliedTitle: 'Filed',
  tagNew: 'Tag the new cards with the ideas behind them, if you like.',
  noSuggestions: 'No suggestions for this one.',
  suggestionsFailed: 'No suggestions right now. You can tag it later, when you edit the card.',
  tagFailed: 'That tag did not save. Try again.',
  done: 'Done',
} as const;

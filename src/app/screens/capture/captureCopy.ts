/** The words of Capture (SPEC §7 Capture). Linted by tests/copy-lint.test.ts. */
export const CAPTURE_COPY = {
  title: 'Capture',
  subtitle: 'Type it before you forget it',
  subtitleOffline: 'You’re offline: it saves here and syncs later',
  inbox: (open: number): string => (open > 0 ? `Inbox (${open})` : 'Inbox'),

  // ── The note ──
  label: 'Capture note',
  placeholder: 'What did you learn on the mat?',
  save: 'Save to inbox',
  saveHint: 'to save',
  saveFailed: 'That did not save. Try again.',
  tooLong: 'Too long to save: over 1 MB of text. Split it into smaller notes.',
  clear: 'Clear',
  clearLabel: 'Clear draft',
  cleared: 'Draft cleared.',
  undo: 'Undo',

  // ── A file ──
  /** The whole name: the button is an icon, and a wrong file names the kinds again. */
  importFile: 'Import a file (.md, .txt or .docx)',
  reading: 'Reading the file…',
  wrongKind: 'That kind of file can’t be read. Use .md, .txt or .docx.',
  emptyFile: 'That file is empty.',
  longFile: 'That file is too long: over 1 MB of text. Split it into smaller files.',
  unreadable: 'That file could not be read.',

  // ── Once it is saved ──
  saved: 'Saved to inbox',
  structureNow: 'Structure now',
  retry: 'It waits in your inbox: try again from here or there.',
  /** A refusal: trying again cannot cure it (the Inbox's callout says the same). */
  refusedNext: 'It waits in your inbox: convert it manually there.',
  /** Structured while the next note was being typed: Capture stays (review 2026-12-17). */
  structured: 'Structured: it waits in your inbox, to review there.',
  structureOffline: 'You can structure it later, from the inbox.',
  view: 'View in inbox',
  dismiss: 'Close',

  // ── A video link in the note ──
  videoHint: 'Attach it to a position or technique instead of the inbox.',
  attach: 'Attach',
  attachTitle: 'Attach video',
  attachSearch: 'Search positions and techniques',
  attachNone: 'No position or technique by that name.',
  attachNear: 'No position or technique by that name. Close to it:',
  /** Under the list, when it stops before the end of the deck. */
  attachMore: (n: number) => `${n} more. Search to see the rest.`,
  /** The same with words in the field. */
  attachMoreFound: (n: number) => `${n} more. Add a word to see the rest.`,
  attachEmpty: 'There is nothing to attach it to yet. Save the link to your inbox for now.',
} as const;

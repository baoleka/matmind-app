/**
 * The words of Library → "Check formatting" (SPEC §7 Library, §10 the notes
 * house format). Counts go through shared/plural, so "1 cards" cannot render
 * (tests/copy-lint.test.ts renders each function at 1 and at 2); no loss
 * framing anywhere.
 */
import { countNoun } from '../../../shared/plural';

export const FORMAT_COPY = {
  /** The Library's row. */
  checkFormatting: 'Check formatting',
  entry: 'Make every card read as steps',

  /** The sheet. */
  title: 'Check formatting',
  syncing: 'Syncing first…',
  reading: 'Reading your cards…',
  failed: 'Could not read your cards.',
  checkAgain: 'Check again',
  readOnly:
    'The last sync didn’t finish, so this check only reads. Check again once you’re online to tidy.',
  /** The tool in one line; the rest is under "How it works". */
  layoutOnly: 'Tidy changes the layout, never a word.',
  howLayout:
    'The layout is the bullets, the indents, the bold on a condition and the section titles.',
  /** Fix with AI (owner decision 2026-11-03, SPEC §7 Library, §10 the word rule). */
  howFix:
    'Fix with AI follows the advice too: long steps are split, long runs of steps go under titles, numbered lines become steps.',
  howWords:
    'It keeps every word you wrote, in order. It may only add section titles, or drop “and”, “or” and “then” where it splits a line. If a word changed, nothing is written.',
  howHeld:
    'The “all” buttons leave out a card you merged lately, so that its merge can still be undone exactly.',
  howUndo: 'Every change has its Undo here, until you close this sheet.',
  summary: (checked: number, toTidy: number, advised: number): string =>
    [
      `Checked ${countNoun(checked, 'card')}`,
      toTidy > 0 ? `${countNoun(toTidy, 'card')} to tidy` : 'nothing to tidy',
      ...(advised > 0 ? [`${countNoun(advised, 'card')} with advice`] : []),
    ].join(' · '),
  allGoodTitle: 'Every card is in shape',
  allGoodBody:
    'Every card reads as numbered steps. New captures are formatted as they are structured.',

  /** One card. */
  badgeTidy: 'To tidy',
  badgeTidied: 'Tidied',
  badgeAdvice: 'Advice',
  badgeHeld: 'Merged recently',
  whatChanges: (summary: string): string => `A tidy: ${summary}.`,
  showChange: 'Show the change',
  lineNow: 'Now',
  lineTidied: 'Tidied',
  whitespaceOnly: 'Only spaces and blank lines change.',
  tidy: 'Tidy',
  undo: 'Undo',
  tidied: 'The words, their order and their nesting are as they were.',
  editCard: 'Edit card',
  held: 'A card was merged into this one lately. If you tidy it, undoing that merge brings the other card back but leaves these notes as they are.',
  tidyAnyway: 'Tidy anyway',
  errorTidy: 'Not tidied: the card changed since the check. Check again.',
  errorUndo: 'Not undone: the card changed since it was tidied, and that change stands.',

  /** The whole list. */
  tidyAll: (n: number): string => `Tidy all (${n})`,
  undoAll: 'Undo all',
  announceTidied: (n: number): string => `${countNoun(n, 'card')} tidied`,
  announceUndone: (n: number): string => `${countNoun(n, 'tidy', 'tidies')} undone`,

  fix: 'Fix with AI',
  fixAnyway: 'Fix with AI anyway',
  fixAll: (n: number): string => `Fix all with AI (${n})`,
  stop: 'Stop',
  fixing: 'Fixing with AI…',
  badgeFixed: 'Fixed with AI',
  fixedLine: (applied: string): string =>
    applied === ''
      ? 'Fixed with AI. The words and their order are as they were.'
      : `Fixed with AI: ${applied}. The words and their order are as they were.`,
  lineBefore: 'Before',
  lineFixed: 'Fixed',
  noLine: '(none)',
  heldFix:
    'A card was merged into this one lately. If you fix it, undoing that merge brings the other card back but leaves these notes as they are.',
  heldTidyFix:
    'A card was merged into this one lately. If you tidy or fix it, undoing that merge brings the other card back but leaves these notes as they are.',
  inboxInto:
    'A note in your Inbox goes into this card. Apply or discard it first, then fix this card with AI.',
  inboxMaybe:
    'A note in your Inbox may go into this card, so Fix all leaves it out. Apply the note first, or fix this card anyway.',
  errorFixStale: 'Not fixed: the card changed since the check. Check again.',
  errorFixWords:
    "Not fixed: the AI's version changed a word, so nothing was written. Try again, or edit the card.",
  errorFixShape:
    'Not fixed: the AI’s version kept your words but not their shape (a title, a bold or a step), so nothing was written. Try again, or edit the card.',
  errorFixNoGain: "Not fixed: the AI's version did not apply the advice. Edit the card by hand.",
  errorFixUndo: 'Not undone: the card changed since it was fixed, and that change stands.',
  errorFixRefusal: 'Not fixed: the AI declined this card. Edit it by hand.',
  errorFixCutOff: "Not fixed: the AI's answer was cut off. Try again.",
  errorFixUnreachable: 'Not fixed: no answer from the AI. Try again later.',
  announceFixing: (name: string): string => `Fixing ${name} with AI…`,
  announceFixed: (n: number): string => `${countNoun(n, 'card')} fixed with AI`,
  announceFixUndone: 'Fix undone',
  announceChangesUndone: (n: number): string => `${countNoun(n, 'change')} undone`,
  fixingProgress: (done: number, total: number): string =>
    `Fixing with AI: ${done} of ${countNoun(total, 'card')}`,
  fixAllDone: (tidied: number, fixed: number, notFixed: number): string =>
    [
      ...(tidied > 0 ? [`${countNoun(tidied, 'card')} tidied`] : []),
      `${countNoun(fixed, 'card')} fixed with AI`,
      ...(notFixed > 0 ? [`${countNoun(notFixed, 'card')} not fixed`] : []),
    ].join(' · '),
  fixAllStopped: (fixed: number, notSent: number): string =>
    `Stopped: ${countNoun(fixed, 'card')} fixed with AI · ${countNoun(notSent, 'card')} not sent`,
} as const;

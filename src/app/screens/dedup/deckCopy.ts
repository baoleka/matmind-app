/**
 * The words of "Find duplicates", the deck check (SPEC §7 Library): the
 * Library's entry point, the sheet's progress and summary, each pair, and
 * the "Recently merged" list. Linted by tests/copy-lint.test.ts: no loss
 * framing, and every count agrees with its noun (countNoun, rendered at 1
 * and 2). Kept apart from DEDUP_COPY so these load with the sheet.
 */
import { countNoun } from '../../../shared/plural';

export const DECK_COPY = {
  // The Library's row.
  findDuplicates: 'Find duplicates',
  entry: 'Merge cards that say the same thing',

  // The sheet while it checks.
  title: 'Find duplicates',
  reading: 'Looking for repeats among your cards…',
  judging: (pairs: number) =>
    `Asking the AI about ${countNoun(pairs, 'close pair')}: this can take half a minute…`,
  merging: 'Merging the certain repeats…',

  // The summary.
  checked: (cards: number) => `Checked your ${countNoun(cards, 'card')}`,
  mergedForYou: (n: number) => `${n} merged for you`,
  mergedByYou: (n: number) => `${n} merged by you`,
  keptApart: (n: number) => `${n} kept apart`,
  toDecide: (n: number) => `${n} for you to decide`,
  noDuplicatesTitle: 'No duplicates',
  noDuplicatesBody: 'Every card is distinct.',
  offline: 'You’re offline, so the AI didn’t look at close calls. Check again once you’re online.',
  offlineNoMerge:
    'You’re offline, so nothing was merged for you and the AI didn’t look at close calls. Check again once you’re online.',
  notSynced:
    'The sync didn’t finish, so nothing was merged for you: the repeats are yours to decide.',
  judgeFailed: 'The AI didn’t answer, so close calls weren’t checked this time.',
  judgePartial: 'The AI answered part of the check, so some close calls weren’t checked this time.',
  aiOff: 'AI features are off in Settings, so close calls weren’t checked.',
  checkAgain: 'Check again',
  failed: 'The check didn’t finish. Try again.',
  announceDone: (items: number) =>
    items === 0 ? 'No duplicates: every card is distinct.' : 'The check is done.',

  // A pair.
  badgeMergedForYou: 'Merged for you',
  badgeMerged: 'Merged',
  badgeYourCall: 'Your call',
  badgeKept: 'Kept apart',
  mergedTitle: (absorbed: string, survivor: string) => `“${absorbed}” went into “${survivor}”`,
  askTitle: (a: string, b: string) => `Are “${a}” and “${b}” the same card?`,
  keptTitle: (a: string, b: string) => `“${a}” and “${b}” stay separate`,
  whyExact: 'Same name in the same position.',
  whyProbable: 'Their names are close.',
  whyBothEnds: 'It may be one move, filed where it starts and where it ends.',
  whySimilar: 'Their names, notes or triggers look alike.',
  /** By the buttons: what a merge does; the rest is under "How it works". */
  mergeExplain: 'The other card’s notes, tags and videos move into the one you pick.',
  howSure:
    'Two cards with the same name in the same position are merged for you. So are two that the AI is sure are one move.',
  howAsk: 'When it isn’t certain, you decide.',
  howStays: 'The card you merge into keeps its name and its review dates.',
  howKept: 'A pair you keep apart won’t come up again.',
  howUndo: 'Every merge has its Undo: here, and later under “Recently merged” on this device.',
  mergeInto: (card: string) => `Merge into “${card}”`,
  keepBoth: 'Keep both',
  undo: 'Undo',
  keptNote: 'This pair won’t come up again.',
  backFull: 'Both cards are back.',
  backPartial: (card: string) =>
    `Both cards are back. “${card}” was changed since the merge, so it keeps what the merge added.`,
  backShared: (card: string) =>
    `Both cards are back. “${card}” keeps what the merge added: another card was merged into it too.`,
  backGone: (card: string, gone: string) =>
    `“${card}” is back. “${gone}” was deleted or merged since.`,
  /** An undo that first undid the later merges of the same card (a chain). */
  alsoUndone: (n: number) =>
    `${countNoun(n, 'later merge')} of the same card ${n === 1 ? 'was' : 'were'} undone too.`,
  /**
   * The same chain that then failed part-way — on the merge itself, or on a
   * later merge between: the ones undone before the failure stay undone.
   */
  undoneFirst: (n: number) =>
    `${countNoun(n, 'later merge')} of the same card ${n === 1 ? 'was' : 'were'} undone first.`,
  reviewed: (n: number) => (n === 0 ? 'Not reviewed yet' : `Reviewed ${countNoun(n, 'time')}`),
  errorMerge: 'The merge didn’t go through. Try again.',
  errorKeep: 'That didn’t save. Check your connection and try again.',
  errorKeepFull: 'That didn’t save: the list of pairs kept apart is full.',
  errorUndo: 'The undo didn’t go through. Try again.',

  // The technique editor: a card renamed onto another card of its position.
  editorMergeOffer: (card: string, position: string) =>
    `“${card}” is already a card in ${position}: rename this one, or merge the two.`,
  mergeIntoIt: (card: string) => `Merge into “${card}”`,
  mergedToast: (absorbed: string, survivor: string) => `“${absorbed}” went into “${survivor}”.`,
  undoneToast: 'Both cards are back.',
  alreadyUndone: 'That merge was undone already.',

  // Recently merged (this device).
  recentTitle: 'Recently merged',
  recentUndone: 'Undone',
  when: (days: number) =>
    days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${countNoun(days, 'day')} ago`,
} as const;

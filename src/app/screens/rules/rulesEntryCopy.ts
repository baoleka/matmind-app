/**
 * Rules (SPEC §7 "Rules") — the words of the section's entry points outside
 * it: the Library's way to the rules and Today's two.
 * Light on purpose (no rules model, no rules wording): the Library and Today
 * import it without the Rules chunk. Registered in the copy guard
 * (tests/copy-lint.test.ts); counts go through `countNoun`.
 */
import { countNoun } from '../../../shared/plural';
import type { Attire, OrgId } from '../../../shared/rules/types';

/** The federations as the entry points name them. */
const ORG_LABEL: Readonly<Record<OrgId, string>> = {
  ibjjf: 'IBJJF',
  adcc: 'ADCC Open',
  grappling: 'Grappling Industries',
};

const ATTIRE_LABEL: Readonly<Record<Attire, string>> = { gi: 'gi', nogi: 'no-gi' };

const inDays = (days: number): string =>
  days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${countNoun(days, 'day')}`;

export const RULES_ENTRY_COPY = {
  // The Library's card
  libraryTitle: 'Rules',
  libraryHint: 'Is it legal?',
  // Today's cards: the next competition, the questions due
  todayComp: (name: string | null, org: OrgId): string => name ?? `${ORG_LABEL[org]} competition`,
  /** "In 12 days · gi · the IBJJF rules"; an ADCC Open's are the European Opens', as the app teaches them. */
  todayCompHint: (days: number, attire: Attire, org: OrgId): string =>
    `${inDays(days)} · ${ATTIRE_LABEL[attire]} · the ${ORG_LABEL[org]} rules${org === 'adcc' ? ' (Europe)' : ''}`,
  todayTitle: 'Rules',
  todayDue: (n: number): string => `${countNoun(n, 'question')} due`,
  todayUpdated: (n: number): string =>
    n === 1 ? 'a rule changed, 1 asks again' : `rules changed, ${n} ask again`,
} as const;

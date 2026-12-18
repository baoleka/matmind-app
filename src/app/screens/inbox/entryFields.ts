/**
 * An entry's fields as its form shows them (SPEC §7 Inbox): the options of its
 * selects, what a draft value writes, and what its folded Details say. Pure:
 * no React.
 *
 * Type, leads-to and priority are the technique editor's controls (one set of
 * options, library/libraryLogic.ts), so the Inbox and the editor cannot
 * disagree about a column; an AI value the lists lack stays selected (as a
 * disabled option), so an untouched apply writes it unchanged.
 */
import { isReference, REFERENCE_TYPE } from '../../../shared/reviewCard';
import type { PositionRow } from '../../../shared/types';
import { categoryLabel } from '../../ui/category';
import type { SelectOption } from '../../ui/kit/SelectField';
import { FIELD_LABELS, listWords } from '../dedup/dedupCopy';
import {
  initialLeadsToValue,
  leadsToOptions,
  PRIORITY_OPTIONS,
  TECHNIQUE_TYPES,
  typeOptions,
} from '../library/libraryLogic';
import { INBOX_COPY } from './inboxCopy';
import type { MergeEntryDraft } from './inboxLogic';

/**
 * A field's draft value: blank → null. The free-text inputs always wrote
 * this, and the two selects write through it too — an option value is the
 * exact string the free-text input would have written, and the '' option
 * clears the column (I-10).
 */
export function textOrNull(value: string): string | null {
  return value.trim() === '' ? null : value;
}

/**
 * The reference sentinel's option in the Inbox Type select; the hint under the
 * select says what it means.
 */
export const REFERENCE_TYPE_OPTION_LABEL = 'Reference page';

/** The line under the Type select of an append onto a reference page. */
export const REFERENCE_TYPE_HINT = 'Not a review card. A type makes it one.';

/** The same line once the learner picked a listed type there. */
export const REFERENCE_TYPE_PICKED_HINT = 'Applying makes it a review card.';

/**
 * The line under the Type select (which the select is `aria-describedby`):
 * only on a row that was a reference page at plan time (`wasReference`), and
 * keyed on the current pick, so it never says "Not a review card" once a
 * listed type will make it one.
 */
export function typeSelectHint(type: string | null, wasReference: boolean): string | undefined {
  if (!wasReference) return undefined;
  return isReference({ type }) ? REFERENCE_TYPE_HINT : REFERENCE_TYPE_PICKED_HINT;
}

/**
 * Type select options: the technique editor's (`typeOptions`). A type the AI
 * wrote that the list lacks is kept as a disabled-but-selected option so it
 * shows as it is and an untouched apply writes it unchanged.
 *
 * An append onto a row that was a reference page when the preview was planned
 * (`wasReference`, the plan-time `entry.existing`, never the draft type) always
 * lists the page itself, enabled, first: an untouched apply keeps it, a listed
 * pick makes it a review card, and picking the page again takes that pick
 * back. Keyed on the plan-time row, so the choice survives a first pick.
 */
export function typeSelectOptions(type: string | null, wasReference = false): SelectOption[] {
  const page = { value: REFERENCE_TYPE, label: REFERENCE_TYPE_OPTION_LABEL };
  if (wasReference) return [page, ...typeOptions(null)];
  if (isReference({ type })) return [{ ...page, disabled: true }, ...typeOptions(null)];
  return typeOptions(type);
}

/** No type, or one the editor's list holds. */
function isListedType(type: string | null): boolean {
  return type === null || type === '' || TECHNIQUE_TYPES.includes(type);
}

/**
 * The Type select's empty ("—") option, or none. On a reference page there is
 * none, before a pick or after one (`wasReference`, the plan-time row): "—"
 * would write `type = null`, an untyped review card asked by name, so the way
 * off the sentinel is a listed type, the learner's own switch back (SPEC §8).
 */
export function typeSelectPlaceholder(
  type: string | null,
  wasReference = false,
): string | undefined {
  return wasReference || isReference({ type }) ? undefined : '—';
}

export interface LeadsToSelect {
  /** The select's value: a live position id, the raw stored value, or ''. */
  value: string;
  options: SelectOption[];
  /** The stored value names none of the positions. */
  implicit: boolean;
}

/**
 * Leads-to select, resolved exactly like the technique editor's
 * (`initialLeadsToValue`): a name or id that matches a live position selects
 * it; anything else stays visible, disabled (`leadsToOptions`). Only a user
 * pick writes a new value, so an untouched apply keeps the raw one.
 */
export function leadsToSelect(
  leadsTo: string | null,
  positions: readonly PositionRow[],
): LeadsToSelect {
  const init = initialLeadsToValue(leadsTo, new Set(positions.map((row) => row.id)));
  return { ...init, options: leadsToOptions(init, positions) };
}

// ─── The folded Details ──────────────────────────────────────────────────────

const blankToNull = (value: string | null): string | null =>
  value === null || value.trim() === '' ? null : value;

/** The details of the card an entry goes into that it would change, as their labels read. */
export function changedDetails(entry: MergeEntryDraft): string[] {
  const card = entry.existing;
  if (card === null) return [];
  const differs = (now: string | null, was: string | null): boolean =>
    blankToNull(now) !== blankToNull(was);
  const details: [string, boolean][] = [
    [INBOX_COPY.name, differs(entry.name, card.name)],
    [FIELD_LABELS.type, differs(entry.type, card.type)],
    [FIELD_LABELS.leads_to, differs(entry.leadsTo, card.leads_to)],
    [FIELD_LABELS.trigger, differs(entry.trigger, card.trigger)],
    [FIELD_LABELS.cue, differs(entry.cue, card.cue)],
    [FIELD_LABELS.priority, entry.priority !== card.priority],
    ['Gi only', entry.giOnly !== (card.gi_only === 1)],
  ];
  return details.flatMap(([label, changed]) => (changed ? [label] : []));
}

/** What the closed Details say they hold: a new card's, or what changes on a card. */
export function detailsMeta(entry: MergeEntryDraft, positions: readonly PositionRow[]): string {
  if (entry.existing !== null) {
    const changed = changedDetails(entry);
    return changed.length === 0 ? INBOX_COPY.noChange : INBOX_COPY.changes(listWords(changed));
  }
  const type = blankToNull(entry.type);
  const leads = blankToNull(entry.leadsTo);
  const to = leads === null ? null : leadsToSelect(leads, positions);
  const filled = [
    type === null ? null : categoryLabel(type),
    to === null
      ? null
      : `to ${to.options.find((option) => option.value === to.value)?.label ?? to.value}`,
    PRIORITY_OPTIONS.find(
      (option) => option.value !== 'none' && option.value === String(entry.priority),
    )?.label ?? null,
    entry.giOnly ? 'gi only' : null,
  ].filter((part): part is string => part !== null);
  return filled.length === 0 ? INBOX_COPY.noDetails : filled.join(' · ');
}

/**
 * Whether something in the Details needs a look before Apply: a value that is
 * none of the app's own (a type or a place the AI made up), a reference page a
 * type would turn into a card, or a change to a card you already have.
 */
export function detailsNeedYou(entry: MergeEntryDraft, positions: readonly PositionRow[]): boolean {
  if (entry.existing !== null) {
    return isReference(entry.existing) || changedDetails(entry).length > 0;
  }
  // No positions yet: they are loading, not unknown.
  const leads = positions.length > 0 && leadsToSelect(entry.leadsTo, positions).implicit;
  return !isListedType(entry.type) || leads;
}

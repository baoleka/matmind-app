/**
 * The merge preview (SPEC §7 Inbox): what filing a note does, position by
 * position and entry by entry (EntryCard), before anything is written. Apply
 * stands in the dock with what it waits for; the ways out of the proposal are
 * under the entries.
 *
 * An answer to a question moves the focus on: to the next question, else to a
 * name to change, else to Apply, or back to the entry when nothing is left to
 * apply. A hidden line says where the entry went.
 */
import { useEffect, useId, useState } from 'react';
import type { InboxItemRow, PositionRow } from '../../../shared/types';
import { pluralNoun } from '../../../shared/plural';
import { Plus } from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { CategoryAvatar } from '../../ui/kit/CategoryAvatar';
import { Disclosure } from '../../ui/kit/Disclosure';
import { Dock } from '../../ui/kit/Dock';
import { PositionAvatar } from '../../ui/kit/PositionAvatar';
import { Stack } from '../../ui/kit/Stack';
import { answerAnnouncement, CheckSummary } from '../dedup/DedupParts';
import { DEDUP_COPY } from '../dedup/dedupCopy';
import { EntryCard } from './EntryCard';
import { INBOX_COPY } from './inboxCopy';
import {
  answerFocus,
  countAccepted,
  type EntryChoice,
  type MergeEntryDraft,
  type MergePlan,
  type MergeTargetDraft,
  type NameClash,
  type PlanTotals,
} from './inboxLogic';

// ─── A position and what goes into it ────────────────────────────────────────

export interface TargetSectionProps {
  target: MergeTargetDraft;
  positions: readonly PositionRow[];
  onPatchEntry: (key: string, patch: Partial<MergeEntryDraft>) => void;
  onChooseEntry?: (key: string, choice: EntryChoice) => void;
  /** Keys of entries whose name must change before Apply. */
  renameNeeded?: readonly string[];
  /** What each of them repeats (`PlanTotals.clashes`). */
  clashes?: Readonly<Record<string, NameClash>>;
  /** New cards Apply adds to a review card (`PlanTotals.joins`). */
  joins?: Readonly<Record<string, string>>;
  /** The focus targets' ids, by entry key. */
  askHeadingId?: (key: string) => string;
  nameInputId?: (key: string) => string;
  noteId?: (key: string) => string;
}

export function TargetSection({
  target,
  positions,
  onPatchEntry,
  onChooseEntry,
  renameNeeded = [],
  clashes = {},
  joins = {},
  askHeadingId,
  nameInputId,
  noteId,
}: TargetSectionProps) {
  const headingId = useId();
  const { position } = target;
  return (
    <section className="ib-target" aria-labelledby={headingId}>
      <div className="ib-target__head">
        {position !== null ? (
          <PositionAvatar position={position} size={28} />
        ) : (
          <CategoryAvatar type="guard" size={28} icon={Plus} />
        )}
        <div className="ib-target__body">
          {position === null && <p className="ib-target__new">{INBOX_COPY.newPosition}</p>}
          <h2 id={headingId} className="ib-target__name">
            {position?.name ?? target.newPosition?.name ?? INBOX_COPY.newPosition}
          </h2>
          {target.danglingPosition && <p className="ib-quiet">{INBOX_COPY.positionUnknown}</p>}
        </div>
      </div>
      {target.entries.map((entry) => (
        <EntryCard
          key={entry.key}
          entry={entry}
          positions={positions}
          onPatch={(patch) => onPatchEntry(entry.key, patch)}
          onChoose={
            onChooseEntry !== undefined ? (choice) => onChooseEntry(entry.key, choice) : undefined
          }
          renameNeeded={renameNeeded.includes(entry.key)}
          repeats={clashes[entry.key]}
          joins={joins[entry.key]}
          newPositionName={position === null ? target.newPosition?.name : undefined}
          askHeadingId={askHeadingId?.(entry.key)}
          nameInputId={nameInputId?.(entry.key)}
          noteId={noteId?.(entry.key)}
        />
      ))}
    </section>
  );
}

// ─── The preview ─────────────────────────────────────────────────────────────

export interface MergePreviewProps {
  item: Pick<InboxItemRow, 'raw_text'>;
  plan: MergePlan;
  /** Live positions, for the leads-to selects. */
  positions: readonly PositionRow[];
  applying: boolean;
  onPatchEntry: (key: string, patch: Partial<MergeEntryDraft>) => void;
  onApply: () => void;
  onConvertManually: () => void;
  onDiscard: () => void;
  /**
   * The dedup check (SPEC §3, §7): the plan's counts (its summary line and
   * the Apply gate), the deck's review-card count, and the decision handler,
   * which returns the plan it made so the screen can move focus on from it.
   */
  totals?: PlanTotals;
  cards?: number;
  onChooseEntry?: (key: string, choice: EntryChoice) => { plan: MergePlan; totals: PlanTotals };
}

/**
 * Focus an element by id (a button inside a wrapper too) and bring it into
 * view. A question's title goes to the top: what it asks and its two answers
 * are under it.
 */
function focusById(id: string): void {
  const element = document.getElementById(id);
  const target =
    element instanceof HTMLButtonElement ? element : (element?.querySelector('button') ?? element);
  if (!(target instanceof HTMLElement)) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: target.closest('.dd-ask') === null ? 'center' : 'start' });
}

export function MergePreview({
  item,
  plan,
  positions,
  applying,
  onPatchEntry,
  onApply,
  onConvertManually,
  onDiscard,
  totals,
  cards,
  onChooseEntry,
}: MergePreviewProps) {
  const accepted = countAccepted(plan);
  const uid = useId();
  const [live, setLive] = useState('');
  const [focusTarget, setFocusTarget] = useState<{ id: string } | null>(null);
  const askHeadingId = (key: string): string => `${uid}-ask-${key}`;
  const nameInputId = (key: string): string => `${uid}-name-${key}`;
  const noteId = (key: string): string => `${uid}-note-${key}`;
  const applyId = `${uid}-apply`;
  const gateId = `${uid}-gate`;
  const questions = totals?.questions ?? 0;
  const renames = totals?.renameNeeded ?? [];
  const blocked = questions > 0 || renames.length > 0;

  useEffect(() => {
    if (focusTarget !== null) focusById(focusTarget.id);
  }, [focusTarget]);

  const firstQuestionKey = (): string | null =>
    plan.targets
      .flatMap((target) => target.entries)
      .find((entry) => entry.accepted && entry.resolution.kind === 'ask')?.key ?? null;

  const goToBlocker = (): void => {
    const question = firstQuestionKey();
    if (question !== null) setFocusTarget({ id: askHeadingId(question) });
    else if (renames[0] !== undefined) setFocusTarget({ id: nameInputId(renames[0]) });
  };

  const choose =
    onChooseEntry === undefined
      ? undefined
      : (key: string, choice: EntryChoice): void => {
          const entryOf = (p: MergePlan) =>
            p.targets.flatMap((target) => target.entries).find((e) => e.key === key);
          const before = entryOf(plan);
          const { plan: next, totals: nextTotals } = onChooseEntry(key, choice);
          if (before !== undefined) {
            setLive(answerAnnouncement(before, entryOf(next), choice, nextTotals));
          }
          const focus = answerFocus(next, key, nextTotals);
          setFocusTarget({
            id:
              focus.kind === 'question'
                ? askHeadingId(focus.key)
                : focus.kind === 'name'
                  ? nameInputId(focus.key)
                  : focus.kind === 'entry'
                    ? noteId(focus.key)
                    : applyId,
          });
        };

  return (
    <>
      <Stack gap={3} className="ib-intro">
        {plan.summary !== '' && <p className="ib-summary">{plan.summary}</p>}
        {totals !== undefined && cards !== undefined && (
          <CheckSummary cards={cards} totals={totals} />
        )}
        <Disclosure label={INBOX_COPY.rawNote}>
          <p className="ib-raw">{item.raw_text}</p>
        </Disclosure>
      </Stack>
      <p className="k-visually-hidden" role="status" aria-atomic="true">
        {live}
      </p>
      <Stack gap={6} className="ib-targets">
        {plan.targets.map((target) => (
          <TargetSection
            key={target.key}
            target={target}
            positions={positions}
            onPatchEntry={onPatchEntry}
            onChooseEntry={choose}
            renameNeeded={renames}
            clashes={totals?.clashes}
            joins={totals?.joins}
            askHeadingId={askHeadingId}
            nameInputId={nameInputId}
            noteId={noteId}
          />
        ))}
      </Stack>
      <div className="ib-ways">
        <Button variant="secondary" onClick={onConvertManually}>
          {INBOX_COPY.convert}
        </Button>
        <Button variant="ghost" onClick={onDiscard}>
          {INBOX_COPY.discard}
        </Button>
      </div>
      <Dock>
        {blocked && (
          <div className="dd-gate">
            <p id={gateId} className="dd-gate__text">
              {questions > 0
                ? DEDUP_COPY.answerToApply(questions)
                : DEDUP_COPY.renameToApply(renames.length)}
            </p>
            <Button variant="ghost" onClick={goToBlocker}>
              {questions > 0 ? DEDUP_COPY.goToQuestion : DEDUP_COPY.goToName}
            </Button>
          </div>
        )}
        <div id={applyId}>
          <Button
            size="lg"
            full
            loading={applying}
            disabled={accepted === 0 || blocked}
            describedBy={blocked ? gateId : undefined}
            onClick={onApply}
          >
            {accepted === 0 ? (
              INBOX_COPY.nothingToApply
            ) : (
              <span>
                {INBOX_COPY.apply} <span className="k-num">{accepted}</span>{' '}
                {pluralNoun(accepted, 'change')}
              </span>
            )}
          </Button>
        </div>
      </Dock>
    </>
  );
}

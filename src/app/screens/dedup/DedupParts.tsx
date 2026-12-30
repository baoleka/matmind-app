/**
 * The dedup check's UI parts (SPEC §7 Inbox and Library; the rule in
 * shared/dedup.ts): the plan's summary line, the lines a card already has, an
 * entry's "Goes to" select, its question with the side-by-side comparison, and
 * the repeat line under a name field. Where an entry goes, and why, is the
 * head of its card (inbox/entryHead.ts).
 *
 * Design rules (SPEC §8): colour is never the only channel (a word and an
 * icon say each state); what the app settled is neutral — only an open
 * question carries a hue (`--info`), only a repeat that blocks a save the
 * warning tint; nothing is dimmed; no filled button (the screen's one
 * stays Apply / Save). Styles in dedup.css (`dd-*`), no inline style.
 */
import { useId, useState, type ReactNode } from 'react';
import { situationFor } from '../../../shared/situation';
import type { PositionRow, TechniqueRow } from '../../../shared/types';
import { CopyCheck, Icon, Info, TriangleAlert } from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { Disclosure } from '../../ui/kit/Disclosure';
import { SelectField } from '../../ui/kit/SelectField';
import { Situation } from '../../ui/kit/Situation';
import { TextLink } from '../../ui/kit/TextLink';
import type { EntryChoice, MergeEntryDraft, PlanTotals } from '../inbox/inboxLogic';
import { DEDUP_COPY } from './dedupCopy';
import './dedup.css';

/** A position's name by id (the id itself when the position is unknown). */
export type PositionName = (id: string) => string;

export function positionNameOf(positions: readonly PositionRow[]): PositionName {
  const names = new Map(positions.map((row) => [row.id, row.name] as const));
  return (id) => names.get(id) ?? id;
}

/** A notes line as plain text: list markers and bold markers dropped. */
function plainLine(line: string): string {
  return line
    .trim()
    .replace(/^(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+)/u, '')
    .replace(/\*\*|__|`/gu, '');
}

// ─── The plan's summary line ─────────────────────────────────────────────────

/** "Checked against your 63 cards · 2 go into existing cards · 1 question for you". */
export function checkSummaryText(cards: number, totals: PlanTotals): string {
  const outcomes: string[] = [];
  // New cards Apply adds to a card of the same name go into it too.
  const into = totals.merges + Object.keys(totals.joins).length;
  if (into > 0) outcomes.push(DEDUP_COPY.intoExisting(into));
  if (totals.skips > 0) outcomes.push(DEDUP_COPY.alreadyThere(totals.skips));
  if (totals.questions > 0) outcomes.push(DEDUP_COPY.questionsForYou(totals.questions));
  if (totals.renameNeeded.length > 0) {
    outcomes.push(DEDUP_COPY.namesToChange(totals.renameNeeded.length));
  }
  const head = DEDUP_COPY.checkedAgainst(cards);
  return outcomes.length === 0
    ? `${head}: ${DEDUP_COPY.noRepeats}`
    : [head, ...outcomes].join(' · ');
}

export function CheckSummary({ cards, totals }: { cards: number; totals: PlanTotals }) {
  return (
    <p className="dd-summary">
      <Icon icon={CopyCheck} size={20} className="dd-summary__icon" />
      <span>{checkSummaryText(cards, totals)}</span>
    </p>
  );
}

// ─── The lines a card already has ─────────────────────────────────────────────

export function CoveredLines({ lines }: { lines: readonly string[] }) {
  return (
    <Disclosure label={DEDUP_COPY.leftOut(lines.length)}>
      <ul className="dd-covered__lines">
        {lines.map((line, index) => (
          <li key={`${index}:${line}`}>{plainLine(line)}</li>
        ))}
      </ul>
    </Disclosure>
  );
}

// ─── After an answer ─────────────────────────────────────────────────────────

/** What Apply needs now, in words: the next question, a name, nothing, or nothing left. */
export function applyStateText(totals: PlanTotals): string {
  if (totals.questions > 0) return DEDUP_COPY.liveQuestionsLeft(totals.questions);
  if (totals.renameNeeded.length > 0) return DEDUP_COPY.renameToApply(totals.renameNeeded.length);
  if (totals.changes === 0) return DEDUP_COPY.liveNothingToApply;
  return DEDUP_COPY.liveQuestionsLeft(0);
}

/**
 * The live line after an answer or a "Goes to" pick: where the entry went
 * (into a card, already there, a new card, or a new card because the card
 * picked is gone since), then what Apply needs.
 */
export function answerAnnouncement(
  before: MergeEntryDraft,
  after: MergeEntryDraft | undefined,
  choice: EntryChoice,
  totals: PlanTotals,
): string {
  let said: string = DEDUP_COPY.liveNew;
  const card = after?.existing ?? null;
  if (choice !== 'new' && card?.id !== choice.goTo) {
    const asked =
      before.resolution.kind === 'ask' && before.resolution.match.id === choice.goTo
        ? before.resolution.match.name
        : (before.choices.find((option) => option.id === choice.goTo)?.name ?? choice.goTo);
    said = DEDUP_COPY.liveGone(asked);
  } else if (after?.resolution.kind === 'merge' && card !== null) {
    said = DEDUP_COPY.liveInto(card.name);
  } else if (after?.resolution.kind === 'skip' && card !== null) {
    said = DEDUP_COPY.liveAlreadyIn(card.name);
  }
  return `${said} ${applyStateText(totals)}`;
}

// ─── The "Goes to" select ────────────────────────────────────────────────────

export function GoesToSelect({
  id,
  entry,
  onChoose,
}: {
  id: string;
  entry: MergeEntryDraft;
  onChoose: (choice: EntryChoice) => void;
}) {
  const value = entry.action === 'new' ? '' : (entry.existing?.id ?? '');
  return (
    <SelectField
      id={id}
      label={DEDUP_COPY.goesTo}
      value={value}
      placeholder={DEDUP_COPY.aNewCard}
      options={entry.choices.map((choice) => ({ value: choice.id, label: choice.label }))}
      onChange={(next) => onChoose(next === '' ? 'new' : { goTo: next })}
    />
  );
}

// ─── The question panel ──────────────────────────────────────────────────────

export interface CompareSide {
  label: string;
  name: string;
  position: string;
  /** Its When; null: Review asks for it by name (`asks`). */
  when: string | null;
  asks: string;
  /** Its notes, a line each: the first ones show, `more` of them wait. */
  lines: string[];
  more: number;
}

/** One side of the comparison: what Review would ask, and the notes, from their first lines. */
export function compareSide(
  label: string,
  card: Pick<TechniqueRow, 'name' | 'trigger' | 'type' | 'notes_md'>,
  position: string,
  maxLines = 4,
): CompareSide {
  const lines = card.notes_md
    .split('\n')
    .map(plainLine)
    .filter((line) => line !== '');
  const situation = situationFor(card);
  return {
    label,
    name: card.name,
    position,
    when: situation.when,
    asks: situation.text,
    lines,
    more: Math.max(0, lines.length - maxLines),
  };
}

function CompareCard({ side }: { side: CompareSide }) {
  const [open, setOpen] = useState(false);
  const lines = open ? side.lines : side.lines.slice(0, side.lines.length - side.more);
  return (
    <div className="dd-compare__side">
      <p className="dd-compare__label">{side.label}</p>
      <p className="dd-compare__name">{side.name}</p>
      <p className="dd-compare__meta">{side.position}</p>
      {side.when !== null ? (
        <Situation>{side.when}</Situation>
      ) : (
        <p className="dd-compare__meta">{DEDUP_COPY.reviewAsks(side.asks)}</p>
      )}
      {side.lines.length === 0 ? (
        <p className="dd-compare__meta">{DEDUP_COPY.noNotes}</p>
      ) : (
        <ul className="dd-compare__lines">
          {lines.map((line, index) => (
            <li key={`${index}:${line}`}>{line}</li>
          ))}
        </ul>
      )}
      {side.more > 0 && (
        <TextLink quiet expanded={open} onClick={() => setOpen(!open)}>
          {open ? DEDUP_COPY.fewerLines : DEDUP_COPY.moreLines(side.more)}
        </TextLink>
      )}
    </div>
  );
}

export function CardCompare({
  existing,
  incoming,
}: {
  existing: CompareSide;
  incoming: CompareSide;
}) {
  return (
    <div className="dd-compare">
      <CompareCard side={existing} />
      <CompareCard side={incoming} />
    </div>
  );
}

/** Why the panel asks, when the AI gave no reason of its own. */
export function askWhyText(entry: MergeEntryDraft, positionName: PositionName): string {
  const resolution = entry.resolution;
  if (resolution.kind !== 'ask') return '';
  if (resolution.reason !== null) return resolution.reason;
  const where = positionName(resolution.match.position_id);
  switch (resolution.why) {
    case 'ai-unsure':
      return DEDUP_COPY.whyAiUnsure;
    case 'probable-name':
      return DEDUP_COPY.whyProbable;
    case 'both-ends':
      return DEDUP_COPY.whyBothEnds(where);
    case 'other-position':
      return DEDUP_COPY.whyOtherPosition(where);
    case 'reference-page':
      return DEDUP_COPY.whyReferencePage;
  }
}

export function AskPanel({
  entry,
  positionName,
  headingId,
  newPositionName,
  onAnswer,
}: {
  entry: MergeEntryDraft;
  positionName: PositionName;
  /** The question's id — the screen moves focus to it. */
  headingId: string;
  /** The position this apply creates for the entry, when it has no live one. */
  newPositionName?: string;
  onAnswer: (choice: EntryChoice) => void;
}) {
  const reasonId = useId();
  const resolution = entry.resolution;
  if (resolution.kind !== 'ask') return null;
  const match = resolution.match;
  const here =
    entry.positionId !== null
      ? positionName(entry.positionId)
      : newPositionName !== undefined
        ? DEDUP_COPY.newPositionSide(newPositionName)
        : '';
  const incoming = compareSide(
    DEDUP_COPY.sideNew,
    {
      name: entry.name,
      trigger: entry.trigger,
      type: entry.type,
      notes_md: entry.notesMd,
    },
    here,
    8,
  );
  return (
    <section className="dd-ask" aria-labelledby={headingId}>
      <h4 id={headingId} className="dd-ask__title" tabIndex={-1}>
        {DEDUP_COPY.askTitle(match.name)}
      </h4>
      <CardCompare
        existing={compareSide(DEDUP_COPY.sideExisting, match, positionName(match.position_id))}
        incoming={incoming}
      />
      <p id={reasonId} className="dd-ask__reason">
        {askWhyText(entry, positionName)}
      </p>
      <div className="dd-ask__answers">
        <Button
          variant="secondary"
          describedBy={reasonId}
          onClick={() => onAnswer({ goTo: match.id })}
        >
          {DEDUP_COPY.answerSame}
        </Button>
        <Button variant="secondary" describedBy={reasonId} onClick={() => onAnswer('new')}>
          {DEDUP_COPY.answerDifferent}
        </Button>
      </div>
    </section>
  );
}

// ─── The repeat line under a name field ──────────────────────────────────────

export function RepeatLine({
  id,
  tone,
  children,
  action,
}: {
  id?: string;
  /** 'warning': a repeat that blocks (warning tint); 'neutral': information. */
  tone: 'warning' | 'neutral';
  children: ReactNode;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div id={id} className={`k-box dd-repeat dd-repeat--${tone}`}>
      <Icon
        icon={tone === 'warning' ? TriangleAlert : Info}
        size={20}
        className="dd-repeat__icon"
      />
      <p className="dd-repeat__text">{children}</p>
      {/* Secondary: on a tinted box a ghost is bare words; this one stands one
          step above the tint. */}
      {action !== undefined && (
        <Button variant="secondary" onClick={action.onClick}>
          {action.label}
        </Button>
      )}
    </div>
  );
}

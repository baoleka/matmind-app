/**
 * One entry of the merge preview (SPEC §7 Inbox): its head says where it goes
 * and why, with one switch to leave it out; then what it writes, as it will
 * read on the card; then everything else it fills, folded under Details with
 * what they hold in a few words. They open by themselves when one of them
 * needs a look (`detailsNeedYou`), and never close by themselves.
 *
 * An entry left out is its head and its name at full contrast, nothing else
 * (owner decision: it is never dimmed). A question is the card itself, on the
 * one tinted ground, and nothing to fill in until it is answered.
 */
import { useId, useState } from 'react';
import type { PositionRow } from '../../../shared/types';
import { isReference } from '../../../shared/reviewCard';
import { Icon, Plus } from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { Card } from '../../ui/kit/Card';
import { Cue } from '../../ui/kit/Cue';
import { Disclosure } from '../../ui/kit/Disclosure';
import { closesKeyboard } from '../../ui/kit/enterKey';
import { Field } from '../../ui/kit/Field';
import { SegmentedControl } from '../../ui/kit/SegmentedControl';
import { SelectField } from '../../ui/kit/SelectField';
import { Situation } from '../../ui/kit/Situation';
import { TextLine } from '../../ui/kit/TextLine';
import { Toggle } from '../../ui/kit/Toggle';
import {
  AskPanel,
  CoveredLines,
  GoesToSelect,
  positionNameOf,
  RepeatLine,
} from '../dedup/DedupParts';
import { DEDUP_COPY, FIELD_LABELS } from '../dedup/dedupCopy';
import { choiceToPriority, PRIORITY_OPTIONS, priorityToChoice } from '../library/libraryLogic';
import { NotesPreview } from '../library/NotesPreview';
import { notesTone } from '../technique/techniqueLogic';
import {
  detailsMeta,
  detailsNeedYou,
  leadsToSelect,
  textOrNull,
  typeSelectHint,
  typeSelectOptions,
  typeSelectPlaceholder,
} from './entryFields';
import { entryHead } from './entryHead';
import { INBOX_COPY } from './inboxCopy';
import {
  appendTail,
  editableNotes,
  matchOf,
  type EntryChoice,
  type MergeEntryDraft,
  type NameClash,
} from './inboxLogic';

type Patch = (patch: Partial<MergeEntryDraft>) => void;

export interface EntryCardProps {
  entry: MergeEntryDraft;
  /** Live positions, for the leads-to select. */
  positions: readonly PositionRow[];
  onPatch: Patch;
  /** The dedup check's decisions (SPEC §3): an answer, a "Goes to" pick. */
  onChoose?: (choice: EntryChoice) => void;
  /** Its name repeats a card of its position: Apply waits for a rename. */
  renameNeeded?: boolean;
  /** What its name repeats, for the rename line. */
  repeats?: NameClash;
  /** A review card its new name repeats: Apply adds its lines there (said, not held). */
  joins?: string;
  /** The position this apply creates for it, for the question's comparison. */
  newPositionName?: string;
  /** Ids the screen moves focus to: the question, the name input, the entry's head. */
  askHeadingId?: string;
  nameInputId?: string;
  noteId?: string;
}

// ─── Its name ────────────────────────────────────────────────────────────────

function NameField({
  id,
  entry,
  renameNeeded,
  repeats,
  joins,
  onPatch,
}: Pick<EntryCardProps, 'entry' | 'renameNeeded' | 'repeats' | 'joins' | 'onPatch'> & {
  id: string;
}) {
  const said = renameNeeded === true || joins !== undefined;
  return (
    <Field label={INBOX_COPY.name} htmlFor={id}>
      <input
        id={id}
        className="k-input"
        autoComplete="off"
        autoCapitalize="words"
        enterKeyHint="done"
        onKeyDown={closesKeyboard}
        aria-describedby={said ? `${id}-repeat` : undefined}
        value={entry.name}
        onChange={(event) => onPatch({ name: event.target.value })}
      />
      {renameNeeded === true ? (
        <RepeatLine id={`${id}-repeat`} tone="warning">
          {repeats?.pending === true
            ? DEDUP_COPY.renameNeededEntry(repeats.name)
            : DEDUP_COPY.renameNeeded(repeats?.name ?? matchOf(entry)?.name ?? entry.name)}
        </RepeatLine>
      ) : (
        joins !== undefined && (
          <RepeatLine id={`${id}-repeat`} tone="neutral">
            {DEDUP_COPY.joinsOnApply(joins)}
          </RepeatLine>
        )
      )}
    </Field>
  );
}

// ─── Its notes ───────────────────────────────────────────────────────────────

/** What happens to the card's notes, when the two parts drawn do not say it. */
function notesHint(entry: MergeEntryDraft, editing: boolean): string | undefined {
  if (entry.action === 'update') return INBOX_COPY.replaces;
  if (entry.action === 'new' || !editing) return undefined;
  return entry.resolution.kind === 'merge' && !entry.resolution.verbatim && entry.existing !== null
    ? DEDUP_COPY.editWholeNote(entry.existing.name)
    : INBOX_COPY.addedUnder;
}

/**
 * The notes as the card will show them. Into a card: the end of what it says
 * now, then what is added, on the green ground and under its name. Dots, not
 * numbers: what is added goes on from the card's own steps.
 */
function NotesRead({ entry }: { entry: MergeEntryDraft }) {
  const tone = notesTone(entry);
  if (entry.action !== 'append' || entry.existing === null) {
    if (entry.notesMd.trim() === '') return <p className="ib-quiet">{INBOX_COPY.noNotesYet}</p>;
    return (
      <NotesPreview
        notesMd={entry.notesMd}
        mode="decision"
        subheadLevel={4}
        tone={tone}
        numbered={!isReference(entry)}
      />
    );
  }
  const { tail, truncated } = appendTail(entry.existing.notes_md);
  return (
    <div className="ib-diff">
      {tail !== '' && (
        <div className="ib-diff__part ib-diff__part--now">
          <p className="ib-diff__tag">
            {truncated ? INBOX_COPY.currentEnd : INBOX_COPY.currentNotes}
          </p>
          <NotesPreview
            notesMd={tail}
            mode="decision"
            subheadLevel={4}
            tone={tone}
            numbered={false}
          />
        </div>
      )}
      {entry.notesMd.trim() !== '' && (
        <div className="ib-diff__part ib-diff__part--added">
          <p className="ib-diff__tag">
            <Icon icon={Plus} size={16} />
            {INBOX_COPY.added}
          </p>
          <NotesPreview
            notesMd={entry.notesMd}
            mode="decision"
            subheadLevel={4}
            tone={tone}
            numbered={false}
          />
        </div>
      )}
    </div>
  );
}

function NotesField({
  id,
  entry,
  onPatch,
}: {
  id: string;
  entry: MergeEntryDraft;
  onPatch: Patch;
}) {
  // Nothing to read: straight to the box.
  const [editing, setEditing] = useState(() => entry.notesMd.trim() === '');
  /** Asked for: the box then opens with the cursor in it. */
  const [asked, setAsked] = useState(false);
  return (
    <Field
      label={INBOX_COPY.notes}
      htmlFor={editing ? id : undefined}
      hint={notesHint(entry, editing)}
      action={
        <Button
          variant="ghost"
          onClick={() => {
            setEditing(!editing);
            setAsked(true);
          }}
        >
          {editing ? INBOX_COPY.doneEditing : INBOX_COPY.editNotes}
        </Button>
      }
    >
      {editing ? (
        <textarea
          id={id}
          className="k-input k-textarea"
          autoFocus={asked}
          value={editableNotes(entry)}
          onChange={(event) => onPatch({ notesMd: event.target.value })}
        />
      ) : (
        <NotesRead entry={entry} />
      )}
    </Field>
  );
}

// ─── The rest of it ──────────────────────────────────────────────────────────

function DetailsFields({
  uid,
  entry,
  positions,
  onPatch,
}: Pick<EntryCardProps, 'entry' | 'positions' | 'onPatch'> & { uid: string }) {
  const leads = leadsToSelect(entry.leadsTo, positions);
  // The row was a reference page when the preview was planned (not the draft type).
  const wasReference = entry.existing !== null && isReference(entry.existing);
  return (
    <div className="ib-fields">
      <SelectField
        id={`${uid}-type`}
        label={FIELD_LABELS.type}
        value={entry.type ?? ''}
        onChange={(value) => onPatch({ type: textOrNull(value) })}
        options={typeSelectOptions(entry.type, wasReference)}
        placeholder={typeSelectPlaceholder(entry.type, wasReference)}
        hint={typeSelectHint(entry.type, wasReference)}
      />
      <SelectField
        id={`${uid}-leads`}
        label={FIELD_LABELS.leads_to}
        value={leads.value}
        onChange={(value) => onPatch({ leadsTo: textOrNull(value) })}
        options={leads.options}
        placeholder="—"
      />
      <Field
        label={FIELD_LABELS.trigger}
        hint={INBOX_COPY.whenHint}
        htmlFor={`${uid}-trigger`}
        className="ib-fields__wide"
      >
        <TextLine
          id={`${uid}-trigger`}
          value={entry.trigger ?? ''}
          onChange={(trigger) => onPatch({ trigger: textOrNull(trigger) })}
        />
      </Field>
      <Field label={FIELD_LABELS.cue} htmlFor={`${uid}-cue`} className="ib-fields__wide">
        <TextLine
          id={`${uid}-cue`}
          value={entry.cue ?? ''}
          onChange={(cue) => onPatch({ cue: textOrNull(cue) })}
        />
      </Field>
      <div className="ib-fields__wide ib-extras">
        <Field label={FIELD_LABELS.priority} className="ib-extras__priority">
          <SegmentedControl
            ariaLabel={FIELD_LABELS.priority}
            options={PRIORITY_OPTIONS}
            value={priorityToChoice(entry.priority)}
            onChange={(value) => onPatch({ priority: choiceToPriority(value) })}
          />
        </Field>
        <Field label="Gi only" className="ib-extras__gi">
          <Toggle
            on={entry.giOnly}
            onChange={(on) => onPatch({ giOnly: on })}
            ariaLabel="Gi only"
          />
        </Field>
      </div>
    </div>
  );
}

// ─── The entry ───────────────────────────────────────────────────────────────

export function EntryCard({
  entry,
  positions,
  onPatch,
  onChoose,
  renameNeeded = false,
  repeats,
  joins,
  newPositionName,
  askHeadingId,
  nameInputId,
  noteId,
}: EntryCardProps) {
  const uid = useId();
  const positionName = positionNameOf(positions);
  const head = entryHead(entry, positionName);
  const isNew = entry.existing === null;
  const asking = entry.resolution.kind === 'ask' && entry.accepted && onChoose !== undefined;
  const choosable =
    onChoose !== undefined &&
    entry.choices.length > 0 &&
    entry.resolution.kind !== 'ask' &&
    entry.resolution.kind !== 'update' &&
    (entry.accepted || entry.resolution.kind === 'skip');

  // The details open when one starts to need a look, and then stay as you
  // leave them; a card's own name is among them, so a name to change keeps
  // them open.
  const mustRename = renameNeeded && !isNew;
  const needed = mustRename || detailsNeedYou(entry, positions);
  const [wasNeeded, setWasNeeded] = useState(needed);
  const [open, setOpen] = useState(needed);
  if (needed !== wasNeeded) {
    setWasNeeded(needed);
    if (needed) setOpen(true);
  }

  const name = (
    <NameField
      id={nameInputId ?? `${uid}-name`}
      entry={entry}
      renameNeeded={renameNeeded}
      repeats={repeats}
      joins={joins}
      onPatch={onPatch}
    />
  );

  return (
    <Card as="article" className={asking ? 'ib-entry ib-entry--ask k-box' : 'ib-entry'}>
      <div className="ib-head">
        <Icon icon={head.icon} size={20} className="ib-head__icon" />
        <h3 id={noteId} className="ib-head__title" tabIndex={noteId === undefined ? undefined : -1}>
          {head.title}
          {isNew && entry.accepted && !asking && (
            <span className="k-visually-hidden">: {entry.name}</span>
          )}
        </h3>
        <Toggle
          on={entry.accepted}
          onChange={(on) => onPatch({ accepted: on })}
          ariaLabel={INBOX_COPY.include(entry.name)}
        />
      </div>
      {!entry.accepted && entry.resolution.kind !== 'skip' && (
        <p className="ib-name">{entry.existing?.name ?? entry.name}</p>
      )}
      {head.lines.length > 0 && (
        <div className="ib-why">
          {head.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
      {entry.accepted && entry.resolution.kind === 'merge' && entry.covered.length > 0 && (
        <CoveredLines lines={entry.covered} />
      )}

      {asking && (
        <AskPanel
          entry={entry}
          positionName={positionName}
          headingId={askHeadingId ?? `${uid}-ask`}
          newPositionName={newPositionName}
          onAnswer={onChoose}
        />
      )}
      {choosable && <GoesToSelect id={`${uid}-goes`} entry={entry} onChoose={onChoose} />}

      {entry.accepted && !asking && (
        <>
          {isNew && name}
          {isNew && (entry.trigger !== null || entry.cue !== null) && (
            <div className="ib-recall">
              {entry.trigger !== null && <Situation>{entry.trigger}</Situation>}
              {entry.cue !== null && <Cue>{entry.cue}</Cue>}
            </div>
          )}
          <NotesField id={`${uid}-notes`} entry={entry} onPatch={onPatch} />
          <Disclosure
            label={INBOX_COPY.details}
            meta={detailsMeta(entry, positions)}
            open={open || mustRename}
            onToggle={setOpen}
            className="ib-details"
          >
            {!isNew && name}
            <DetailsFields uid={uid} entry={entry} positions={positions} onPatch={onPatch} />
          </Disclosure>
        </>
      )}
    </Card>
  );
}

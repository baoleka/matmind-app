/**
 * [F7] Technique editor (SPEC §7): what it is (name, position, type, priority,
 * when, cue), its notes with the live decision-tree preview (F1 parser), where
 * it leads and the concepts behind it, its videos, then its options: the
 * "Review card" switch (off = a reference page, `type = 'reference'`,
 * shared/reviewCard.ts — the Type select gives its place to those words; on
 * again = the select's type back), Gi only and Delete. Create mode derives the
 * id from the name (collision → `_2` suffix); edits/renames NEVER change the
 * id, and nothing here says one. One card
 * per move per position (SPEC §3, shared/dedup.ts): a name that repeats a
 * card of the chosen position blocks the save, and on a new card "Add to it
 * instead" reopens the editor on that card with the new lines added (saved
 * only on Save). All
 * writes are optimistic via the repo mutation helpers (writeTechnique also
 * creates the default srs_state row on creation). Delete = tombstone behind
 * a two-step confirm.
 */
import { useId, useRef, useState } from 'react';
import {
  appendNotes,
  fillBlankFields,
  novelNotes,
  probableNameCard,
  sameNameCard,
  type CardFields,
} from '../../../shared/dedup';
import type { ConceptRow, PositionRow, TechniqueRow } from '../../../shared/types';
import { isReference, REFERENCE_TYPE } from '../../../shared/reviewCard';
import {
  deleteTechnique,
  setTechniqueConcept,
  useConcepts,
  useTechnique,
  writeTechnique,
} from '../../db/repo';
import { categoryLabel } from '../../ui/category';
import { Card } from '../../ui/kit/Card';
import { useHeld } from '../../ui/hooks/useHeld';
import { useOpeningFocus } from '../../ui/hooks/useOpeningFocus';
import { ConfirmButton } from '../../ui/kit/ConfirmButton';
import { closesKeyboard } from '../../ui/kit/enterKey';
import { Field } from '../../ui/kit/Field';
import { SegmentedControl } from '../../ui/kit/SegmentedControl';
import { SelectField } from '../../ui/kit/SelectField';
import { SwitchRow } from '../../ui/kit/SwitchRow';
import { TextLine } from '../../ui/kit/TextLine';
import { toast } from '../../ui/kit/Toast';
import { haptic } from '../../pwa/haptics';
import { ConceptPicker } from './ConceptPicker';
import { EDITOR_COPY, REVIEW_CARD_HINT } from './editorCopy';
import {
  forgetEditor,
  keptEditor,
  NOTHING_ASIDE,
  reopenedLine,
  reopenEditor,
  useEditorDraft,
} from './editorDraft';
import { EditorAside, EditorGroup, EditorLine, EditorNotes, type EditorWork } from './EditorParts';
import { EditorLoading, EditorSheet } from './EditorSheet';
import { VideoManager } from './VideoManager';
import { useAllContentIds, useLiveTechniqueRows, usePositionOptions } from './libraryData';
import { RepeatLine } from '../dedup/DedupParts';
import { DECK_COPY } from '../dedup/deckCopy';
import {
  isMergeUndone,
  markMergesUndone,
  mergesInEffect,
  rememberMerge,
} from '../dedup/deckMemory';
import { DEDUP_COPY, FIELD_LABELS, listWords } from '../dedup/dedupCopy';
import {
  choiceToPriority,
  deriveNewId,
  diffConceptTags,
  editorTypeState,
  editorTypeValue,
  initialLeadsToValue,
  leadsToOptions,
  PRIORITY_OPTIONS,
  priorityToChoice,
  typeOptions,
  type PriorityChoice,
} from './libraryLogic';
import { NotesPreview } from './NotesPreview';
import { notesTone } from '../technique/techniqueLogic';
import './library.css';

/**
 * A new card's draft taken into the card it repeats ("Add to it instead",
 * SPEC §3): the editor reopens on that card with the draft's new lines added
 * and only its blank fields filled — nothing is written until Save.
 */
export interface AddToDraft {
  targetId: string;
  notes: string;
  fields: CardFields;
  tags: readonly string[];
}

const NO_FIELDS: CardFields = {
  type: null,
  leads_to: null,
  trigger: null,
  priority: null,
  cue: null,
};

/**
 * The editor values an "Add to" opens with, and the line that says what
 * changed. The draft's reference sentinel (its Review-card switch off) is
 * never a type to fill: only the card's own switch makes a page.
 */
export function addToOverlay(
  card: TechniqueRow,
  draft: AddToDraft,
): { notes: string; fields: CardFields; status: string } {
  const { novel, newLines, repeatedLines } = novelNotes(draft.notes, card.notes_md, [card.name]);
  const offered: CardFields = isReference({ type: draft.fields.type })
    ? { ...draft.fields, type: null }
    : draft.fields;
  const { fields, filled } = fillBlankFields(
    {
      type: card.type,
      leads_to: card.leads_to,
      trigger: card.trigger,
      priority: card.priority,
      cue: card.cue,
    },
    offered,
  );
  // The new lines; the ones it already has come along to keep them in place.
  const repeated = repeatedLines.length;
  return {
    notes: appendNotes(card.notes_md, novel, [card.name]),
    fields,
    status: DEDUP_COPY.addedOverlay(
      newLines.length,
      listWords(filled.map((key) => FIELD_LABELS[key])),
      repeated,
    ),
  };
}

/** The form's fields; a concept's is its tag, on or off. */
type TechniqueFields = {
  name: string;
  reviewCard: boolean;
  type: string;
  positionId: string;
  leadsTo: string;
  trigger: string;
  priority: PriorityChoice;
  cue: string;
  giOnly: boolean;
  notes: string;
} & Record<`tag:${string}`, boolean>;

const tagFields = (
  concepts: readonly ConceptRow[],
  tags: ReadonlySet<string>,
): Record<`tag:${string}`, boolean> =>
  Object.fromEntries(concepts.map(({ id }) => [`tag:${id}`, tags.has(id)]));

/** What a field is called on the form: the ones a kept change was left out of are named. */
const FORM_LABELS: Readonly<Record<string, string>> = {
  name: EDITOR_COPY.name,
  reviewCard: EDITOR_COPY.reviewCard,
  type: FIELD_LABELS.type,
  positionId: EDITOR_COPY.position,
  leadsTo: FIELD_LABELS.leads_to,
  trigger: FIELD_LABELS.trigger,
  priority: FIELD_LABELS.priority,
  cue: FIELD_LABELS.cue,
  giOnly: EDITOR_COPY.giOnly,
  notes: EDITOR_COPY.notes,
};
/** The other fields are its concepts, one each. */
const formLabel = (field: string): string => FORM_LABELS[field] ?? EDITOR_COPY.concepts;

export interface TechniqueEditorProps {
  /** undefined → create mode. */
  techniqueId?: string;
  /** Position preselected in create mode. */
  defaultPositionId: string;
  /** What its unsaved changes are kept under: the card's own, or the position's new one. */
  draftKey?: string;
  /** Create-mode prefill (Inbox "Convert manually" router-state contract). */
  prefill?: { name: string; notesMd: string };
  /** Called after a successful save (Inbox marks its item merged here). */
  onSaved?: (techniqueId: string) => void;
  onClose: () => void;
  /** In place of `onClose` once the card is gone: deleted, or merged into another. */
  onGone?: () => void;
}

/**
 * Loader wrapper: waits for the technique (edit mode), positions, concepts
 * and the collision id set before mounting the form once with stable initial
 * values (live pulls must not clobber in-progress edits — the form owns its
 * draft after mount).
 */
export function TechniqueEditor({
  techniqueId,
  defaultPositionId,
  draftKey = techniqueId !== undefined ? `technique:${techniqueId}` : `new:${defaultPositionId}`,
  prefill,
  onSaved,
  onClose,
  onGone = onClose,
}: TechniqueEditorProps) {
  // "Add to it instead": the editor moves onto the card the new one repeats —
  // or is there again, left unsaved: what it added is among its kept changes.
  const [addTo, setAddTo] = useState<AddToDraft | null>(() => {
    const targetId = techniqueId === undefined ? (keptEditor(draftKey)?.addTo ?? null) : null;
    return targetId === null ? null : { targetId, notes: '', fields: NO_FIELDS, tags: [] };
  });
  const editId = addTo?.targetId ?? techniqueId;
  const [work, setWork] = useState<EditorWork>(null);
  const { detail, positions, concepts, takenIds, techniques } = useHeld(
    {
      detail: useTechnique(editId),
      positions: usePositionOptions(),
      concepts: useConcepts(),
      takenIds: useAllContentIds(),
      techniques: useLiveTechniqueRows(),
    },
    work !== null,
  );

  const isEdit = editId !== undefined;
  const title = isEdit ? EDITOR_COPY.editTechnique : EDITOR_COPY.newTechnique;

  if (
    positions === undefined ||
    concepts === undefined ||
    takenIds === undefined ||
    techniques === undefined ||
    (isEdit && detail === undefined)
  ) {
    return <EditorLoading title={title} onClose={onClose} />;
  }
  if (isEdit && (detail === null || detail === undefined)) {
    return (
      <EditorSheet
        title={title}
        onClose={() => {
          forgetEditor(draftKey);
          onGone();
        }}
      >
        <p className="lb-ed__missing">{EDITOR_COPY.missingTechnique}</p>
      </EditorSheet>
    );
  }

  return (
    <TechniqueForm
      key={editId ?? 'new'}
      draftKey={draftKey}
      existing={isEdit && detail ? detail.technique : null}
      initialTags={isEdit && detail ? detail.concepts.map((c) => c.id) : []}
      defaultPositionId={defaultPositionId}
      prefill={isEdit ? undefined : prefill}
      positions={positions}
      concepts={concepts}
      takenIds={takenIds}
      techniques={techniques}
      overlay={addTo ?? undefined}
      work={work}
      onWork={setWork}
      onAddTo={isEdit ? undefined : setAddTo}
      onSaved={onSaved}
      onClose={onClose}
      onGone={onGone}
    />
  );
}

function TechniqueForm({
  draftKey,
  existing,
  initialTags,
  defaultPositionId,
  prefill,
  positions,
  concepts,
  takenIds,
  techniques,
  overlay,
  work,
  onWork,
  onAddTo,
  onSaved,
  onClose,
  onGone,
}: {
  /** What its unsaved changes are kept under (editorDraft.ts). */
  draftKey: string;
  existing: TechniqueRow | null;
  initialTags: readonly string[];
  defaultPositionId: string;
  prefill?: { name: string; notesMd: string };
  positions: readonly PositionRow[];
  concepts: readonly ConceptRow[];
  takenIds: ReadonlySet<string>;
  /** Live technique rows, for the same-name check (SPEC §3). */
  techniques: readonly TechniqueRow[];
  /** A new card's draft taken into `existing` ("Add to it instead"). */
  overlay?: AddToDraft;
  work: EditorWork;
  onWork: (work: EditorWork) => void;
  /** Create mode: move the draft into the card it repeats. */
  onAddTo?: (draft: AddToDraft) => void;
  onSaved?: (techniqueId: string) => void;
  onClose: () => void;
  onGone: () => void;
}) {
  // Mount-time snapshot of the persisted values. The form owns its draft, and
  // BOTH the dirty check and the save-time concept diff compare against this
  // snapshot — diffing against the live props would tombstone concept links
  // added concurrently on another device while the editor was open.
  const [initial] = useState(() => ({
    name: existing?.name ?? prefill?.name ?? '',
    ...editorTypeState(existing?.type ?? null),
    positionId: existing?.position_id ?? defaultPositionId,
    // leads_to may hold a raw NAME (migrated rows) instead of a position id.
    leadsTo: initialLeadsToValue(existing?.leads_to ?? null, new Set(positions.map((p) => p.id))),
    trigger: existing?.trigger ?? '',
    priority: priorityToChoice(existing?.priority ?? null),
    cue: existing?.cue ?? '',
    giOnly: existing?.gi_only === 1,
    notes: existing?.notes_md ?? prefill?.notesMd ?? '',
  }));
  const [baseline] = useState<ReadonlySet<string>>(() => new Set(initialTags));
  // "Add to": the draft's new lines and only the card's blank fields — the
  // form starts dirty, the stored row stays the `initial` it compares with.
  const [merged] = useState(() =>
    overlay !== undefined && existing !== null ? addToOverlay(existing, overlay) : null,
  );
  const mergedType = merged !== null ? editorTypeState(merged.fields.type) : null;
  const asStored: TechniqueFields = {
    ...tagFields(concepts, baseline),
    name: initial.name,
    reviewCard: initial.reviewCard,
    type: initial.type,
    positionId: initial.positionId,
    leadsTo: initial.leadsTo.value,
    trigger: initial.trigger,
    priority: initial.priority,
    cue: initial.cue,
    giOnly: initial.giOnly,
    notes: initial.notes,
  };
  // Changes left unsaved here come back over the card, before "Add to"'s own:
  // they were made after it.
  const [reopened] = useState(() =>
    reopenEditor(draftKey, overlay?.targetId ?? null, asStored, (field, value) => {
      if (field === 'priority') return PRIORITY_OPTIONS.some((option) => option.value === value);
      if (field !== 'positionId' && field !== 'leadsTo') return true;
      return value === '' || positions.some((p) => p.id === value);
    }),
  );
  const back = reopened?.values;

  const [name, setName] = useState(back?.name ?? initial.name);
  const [reviewCard, setReviewCard] = useState(
    back?.reviewCard ?? mergedType?.reviewCard ?? initial.reviewCard,
  );
  const [type, setType] = useState(back?.type ?? mergedType?.type ?? initial.type);
  const [positionId, setPositionId] = useState(back?.positionId ?? initial.positionId);
  const [leadsTo, setLeadsTo] = useState(
    back?.leadsTo ??
      (merged !== null
        ? initialLeadsToValue(merged.fields.leads_to, new Set(positions.map((p) => p.id))).value
        : initial.leadsTo.value),
  );
  const [trigger, setTrigger] = useState(
    back?.trigger ?? merged?.fields.trigger ?? initial.trigger,
  );
  const [priority, setPriority] = useState<PriorityChoice>(
    back?.priority ??
      (merged !== null ? priorityToChoice(merged.fields.priority) : initial.priority),
  );
  const [cue, setCue] = useState(back?.cue ?? merged?.fields.cue ?? initial.cue);
  const [giOnly, setGiOnly] = useState<boolean>(back?.giOnly ?? initial.giOnly);
  const [notes, setNotes] = useState(back?.notes ?? merged?.notes ?? initial.notes);
  const [tags, setTags] = useState<ReadonlySet<string>>(() => {
    if (back === undefined) {
      return overlay !== undefined ? new Set([...baseline, ...overlay.tags]) : baseline;
    }
    const next = new Set(baseline);
    for (const { id } of concepts) {
      if (back[`tag:${id}`] === true) next.add(id);
      else next.delete(id);
    }
    return next;
  });
  // Save pressed with no position: the field says so, and has the focus.
  const [asked, setAsked] = useState(false);
  const uid = useId();
  // A new card starts with its name; one that has it opens as it is.
  const nameField = useRef<HTMLInputElement>(null);
  useOpeningFocus(nameField, existing === null && name.trim() === '');

  const onForm: TechniqueFields = {
    ...tagFields(concepts, tags),
    name,
    reviewCard,
    type,
    positionId,
    leadsTo,
    trigger,
    priority,
    cue,
    giOnly,
    notes,
  };
  const aside = reopened?.aside ?? NOTHING_ASIDE;
  const settleDraft = useEditorDraft(draftKey, overlay?.targetId ?? null, asStored, onForm, aside);
  const line = reopenedLine(reopened, asStored, formLabel, 'card') ?? merged?.status ?? null;

  // One card per move per position (SPEC §3): a name that repeats a card of
  // the position it goes to blocks the save — on a new card, and on a rename
  // or a move of this one. A close name is only said. Checked on what Save
  // WRITES: an untouched name or position is the live row's (the save below),
  // so a card moved elsewhere meanwhile is checked where it is (B5 review
  // round 1: the form's mount-time position let a repeat through there).
  const untouchedName = existing !== null && name.trim() === initial.name.trim();
  const untouchedPosition = existing !== null && positionId === initial.positionId;
  const writtenName = untouchedName ? existing.name : name;
  const writtenPositionId = untouchedPosition ? existing.position_id : positionId;
  const nameMoved =
    existing === null ||
    writtenName.trim() !== existing.name.trim() ||
    writtenPositionId !== existing.position_id;
  const repeat =
    nameMoved && writtenPositionId !== ''
      ? sameNameCard(writtenName, writtenPositionId, techniques, positions, {
          excludeId: existing?.id,
        })
      : null;
  const close =
    nameMoved && writtenPositionId !== '' && repeat === null
      ? probableNameCard(writtenName, writtenPositionId, techniques, positions, {
          excludeId: existing?.id,
        })
      : null;
  const positionName = positions.find((p) => p.id === writtenPositionId)?.name ?? '';
  const repeatLineId = `${uid}-repeat`;
  // Renamed (or moved) onto another review card, nothing else changed: the
  // two can be merged right here (the deck check's merge, its Undo too).
  const tagsChanged = tags.size !== baseline.size || [...tags].some((id) => !baseline.has(id));
  const mergeable =
    existing !== null &&
    repeat !== null &&
    !isReference(existing) &&
    !isReference(repeat) &&
    reviewCard === initial.reviewCard &&
    type === initial.type &&
    leadsTo === initial.leadsTo.value &&
    trigger === initial.trigger &&
    priority === initial.priority &&
    cue === initial.cue &&
    giOnly === initial.giOnly &&
    notes === initial.notes &&
    !tagsChanged;

  const isDirty =
    name !== initial.name ||
    reviewCard !== initial.reviewCard ||
    type !== initial.type ||
    positionId !== initial.positionId ||
    leadsTo !== initial.leadsTo.value ||
    trigger !== initial.trigger ||
    priority !== initial.priority ||
    cue !== initial.cue ||
    giOnly !== initial.giOnly ||
    notes !== initial.notes ||
    tagsChanged;

  const positionOptions = positions.map((p) => ({ value: p.id, label: p.name }));

  const toggleTag = (conceptId: string, tagged: boolean) => {
    setTags((prev) => {
      const next = new Set(prev);
      if (tagged) next.add(conceptId);
      else next.delete(conceptId);
      return next;
    });
  };

  const save = async () => {
    const trimmedName = name.trim();
    if (positionId === '') {
      setAsked(true);
      document.getElementById(`${uid}-position`)?.focus();
      return;
    }
    // Save is disabled: the name is blank, or the line under it says why.
    if (trimmedName === '' || repeat !== null || work !== null) return;
    onWork('save');
    try {
      // Renames never change ids — only creation derives one (§7). takenIds
      // is the position+technique UNION: the graph keys nodes by bare id.
      const id = existing?.id ?? deriveNewId(trimmedName, takenIds);
      // An existing card: only what was changed in the form is written. A
      // field left as it was at mount goes as `undefined`, so writeTechnique
      // keeps the row AS STORED at write time (its name and position: the
      // live row's). Writing the mount snapshot back reverted a merge, its
      // Undo or an Inbox append that landed while the editor was open — no
      // conflict, no revision (max review run 3, TechniqueEditor.tsx:393).
      const kept = existing !== null;
      const changed = <T,>(now: T, then: T): boolean => !kept || now !== then;
      await writeTechnique({
        id,
        position_id: kept && positionId === initial.positionId ? existing.position_id : positionId,
        name: kept && trimmedName === initial.name.trim() ? existing.name : trimmedName,
        // An existing row's type resolves against the row as stored at write
        // time (`resolveTypeWrite`, the Inbox apply's rule too): untouched,
        // the switch and select never revert a flip made elsewhere since mount.
        ...(existing !== null
          ? {
              typeWrite: {
                shown: editorTypeValue(initial),
                written: editorTypeValue({ reviewCard, type }),
              },
            }
          : { type: editorTypeValue({ reviewCard, type }) }),
        leads_to: changed(leadsTo, initial.leadsTo.value)
          ? leadsTo === ''
            ? null
            : leadsTo
          : undefined,
        trigger: changed(trigger, initial.trigger)
          ? trigger.trim() === ''
            ? null
            : trigger.trim()
          : undefined,
        priority: changed(priority, initial.priority) ? choiceToPriority(priority) : undefined,
        cue: changed(cue, initial.cue) ? (cue.trim() === '' ? null : cue.trim()) : undefined,
        gi_only: changed(giOnly, initial.giOnly) ? (giOnly ? 1 : 0) : undefined,
        notes_md: changed(notes, initial.notes) ? notes : undefined,
      });
      // Diff against the mount-time baseline, NOT the live initialTags prop —
      // see the `initial` snapshot comment above.
      const diff = diffConceptTags(baseline, tags);
      for (const conceptId of diff.add) await setTechniqueConcept(id, conceptId, true);
      for (const conceptId of diff.remove) await setTechniqueConcept(id, conceptId, false);
      toast(
        overlay !== undefined && existing !== null && isDirty
          ? DEDUP_COPY.addedToToast(existing.name)
          : existing
            ? EDITOR_COPY.savedTechnique
            : EDITOR_COPY.added(trimmedName),
        { kind: 'success' },
      );
      const isHere = settleDraft();
      onSaved?.(id);
      if (isHere) onClose();
    } catch {
      onWork(null);
      toast(EDITOR_COPY.saveFailed, { kind: 'error' });
    }
  };

  /** Merge this card, as stored, into `target` (SPEC §7 Library); Undo stays in the toast. */
  const mergeIntoRepeat = async (target: TechniqueRow): Promise<void> => {
    if (existing === null || work !== null) return;
    onWork('save');
    try {
      const { mergeTechniques, undoMergeChain } = await import('../../db/merge');
      const snapshot = await mergeTechniques(target.id, existing.id);
      rememberMerge({ snapshot, survivorName: target.name, absorbedName: existing.name });
      haptic('success');
      // Pressed again while its undo runs: that one press is the undo.
      let undoing = false;
      toast(DECK_COPY.mergedToast(existing.name, target.name), {
        kind: 'success',
        actionLabel: DECK_COPY.undo,
        duration: 0, // sticky until acted on: the Undo of a merge is never timed
        // Its own toast: two merges whose cards share their names never share one Undo.
        key: snapshot.id,
        onAction: () => {
          if (undoing) return;
          // A toast left open may outlive its merge (undone from Recently merged).
          if (isMergeUndone(snapshot.id)) {
            toast(DECK_COPY.alreadyUndone, { kind: 'info' });
            return;
          }
          undoing = true;
          // Any later merge of the same card first (a chain), each marked as
          // it goes — and counted, so a chain that fails part-way still says
          // what it undid.
          let laterUndone = 0;
          void undoMergeChain(snapshot, mergesInEffect(), ({ snapshot: merge }) => {
            markMergesUndone([merge]);
            if (merge.id !== snapshot.id) laterUndone += 1;
          })
            .finally(() => {
              undoing = false;
            })
            .then(
              (undone) => {
                const own = undone.find((merge) => merge.snapshot.id === snapshot.id);
                const partial = own?.partial ?? null;
                // A later merge of the same card is undone first (a chain):
                // said, as the sheet says it (SPEC §7) — it used to go
                // without a word (max review run 3, TechniqueEditor.tsx:451).
                const later = undone.filter((merge) => merge.snapshot.id !== snapshot.id).length;
                const also = later > 0 ? ` ${DECK_COPY.alsoUndone(later)}` : '';
                if (partial === 'already') {
                  toast(`${DECK_COPY.alreadyUndone}${also}`, { kind: 'info' });
                  return;
                }
                const words =
                  partial === 'edited'
                    ? DECK_COPY.backPartial(target.name)
                    : partial === 'shared'
                      ? DECK_COPY.backShared(target.name)
                      : partial === 'gone'
                        ? DECK_COPY.backGone(existing.name, target.name)
                        : DECK_COPY.undoneToast;
                toast(`${words}${also}`, { kind: 'success' });
              },
              () =>
                toast(
                  laterUndone > 0
                    ? `${DECK_COPY.errorUndo} ${DECK_COPY.undoneFirst(laterUndone)}`
                    : DECK_COPY.errorUndo,
                  { kind: 'error' },
                ),
            );
        },
      });
      settleDraft();
      onGone();
    } catch {
      onWork(null);
      toast(DECK_COPY.errorMerge, { kind: 'error' });
    }
  };

  const remove = async () => {
    if (!existing || work !== null) return;
    onWork('delete');
    try {
      await deleteTechnique(existing.id);
      toast(EDITOR_COPY.deleted(existing.name), { kind: 'success' });
      settleDraft();
      onGone();
    } catch {
      onWork(null);
      toast(EDITOR_COPY.deleteFailed, { kind: 'error' });
    }
  };

  return (
    <EditorSheet
      title={existing ? EDITOR_COPY.editTechnique : EDITOR_COPY.newTechnique}
      onClose={() => {
        settleDraft();
        onClose();
      }}
      isDirty={isDirty || aside.length > 0}
      onSave={() => void save()}
      saving={work === 'save'}
      canSave={name.trim() !== '' && repeat === null}
    >
      <EditorLine>{line}</EditorLine>
      <EditorAside texts={aside} label={formLabel} />
      <div className="lb-ed">
        <EditorGroup title={EDITOR_COPY.basics} titleHidden>
          <div className="lb-ed__fields">
            {/* SM-4: the name input's accessible name stays "Technique name" (smoke). */}
            <Field
              label={EDITOR_COPY.name}
              htmlFor={`${uid}-name`}
              hint={
                existing !== null && nameMoved && !untouchedName ? EDITOR_COPY.renamed : undefined
              }
            >
              <input
                ref={nameField}
                id={`${uid}-name`}
                className="k-input"
                aria-label="Technique name"
                aria-describedby={repeat !== null || close !== null ? repeatLineId : undefined}
                autoComplete="off"
                autoCapitalize="words"
                enterKeyHint="done"
                onKeyDown={closesKeyboard}
                placeholder={EDITOR_COPY.namePlaceholder}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <div role="status">
                {repeat !== null && (
                  <RepeatLine
                    id={repeatLineId}
                    tone="warning"
                    action={
                      mergeable
                        ? {
                            label: DECK_COPY.mergeIntoIt(repeat.name),
                            onClick: () => void mergeIntoRepeat(repeat),
                          }
                        : onAddTo !== undefined
                          ? {
                              label: DEDUP_COPY.addToInstead,
                              onClick: () =>
                                onAddTo({
                                  targetId: repeat.id,
                                  notes,
                                  fields: {
                                    type: editorTypeValue({ reviewCard, type }),
                                    leads_to: leadsTo === '' ? null : leadsTo,
                                    trigger: trigger.trim() === '' ? null : trigger.trim(),
                                    priority: choiceToPriority(priority),
                                    cue: cue.trim() === '' ? null : cue.trim(),
                                  },
                                  tags: [...tags],
                                }),
                            }
                          : undefined
                    }
                  >
                    {existing === null
                      ? DEDUP_COPY.editorRepeat(repeat.name, positionName)
                      : mergeable
                        ? DECK_COPY.editorMergeOffer(repeat.name, positionName)
                        : DEDUP_COPY.editorMoveRepeat(positionName)}
                  </RepeatLine>
                )}
                {close !== null && (
                  <RepeatLine id={repeatLineId} tone="neutral">
                    {DEDUP_COPY.editorProbable(close.name)}
                  </RepeatLine>
                )}
              </div>
            </Field>

            <SelectField
              id={`${uid}-position`}
              label={EDITOR_COPY.position}
              value={positionId}
              onChange={setPositionId}
              options={positionOptions}
              placeholder={EDITOR_COPY.positionPlaceholder}
              error={asked && positionId === '' ? EDITOR_COPY.positionMissing : undefined}
            />

            {reviewCard ? (
              <SelectField
                id={`${uid}-type`}
                label={FIELD_LABELS.type}
                value={type}
                onChange={setType}
                options={typeOptions(type)}
                placeholder={EDITOR_COPY.noType}
              />
            ) : (
              // A page has no type to pick: "Review card", under Options, decides it.
              <Field label={FIELD_LABELS.type}>
                <p className="lb-ed__fixed">{categoryLabel(REFERENCE_TYPE)} page</p>
              </Field>
            )}

            <Field label={FIELD_LABELS.priority}>
              <SegmentedControl
                options={PRIORITY_OPTIONS}
                value={priority}
                onChange={setPriority}
                ariaLabel={FIELD_LABELS.priority}
              />
            </Field>

            <Field label={FIELD_LABELS.trigger} htmlFor={`${uid}-trigger`}>
              <TextLine
                id={`${uid}-trigger`}
                placeholder={EDITOR_COPY.whenPlaceholder}
                value={trigger}
                onChange={setTrigger}
              />
            </Field>

            <Field label={FIELD_LABELS.cue} htmlFor={`${uid}-cue`}>
              <TextLine
                id={`${uid}-cue`}
                placeholder={EDITOR_COPY.cuePlaceholder}
                value={cue}
                onChange={setCue}
              />
            </Field>
          </div>
        </EditorGroup>

        <EditorGroup title={EDITOR_COPY.notes}>
          <EditorNotes
            id={`${uid}-notes`}
            label="Notes (markdown)"
            placeholder={EDITOR_COPY.stepsPlaceholder}
            hint={EDITOR_COPY.stepsHint}
            value={notes}
            onChange={setNotes}
          >
            <NotesPreview
              notesMd={notes}
              mode="decision"
              emptyText={EDITOR_COPY.emptySteps}
              subheadLevel={3} // under the group's h2
              tone={notesTone({ type: editorTypeValue({ reviewCard, type }) })}
              numbered={reviewCard}
            />
          </EditorNotes>
        </EditorGroup>

        <EditorGroup title={EDITOR_COPY.links}>
          <div className="lb-ed__fields">
            <SelectField
              id={`${uid}-leads`}
              label={FIELD_LABELS.leads_to}
              value={leadsTo}
              onChange={setLeadsTo}
              options={leadsToOptions(initial.leadsTo, positions)}
              placeholder={EDITOR_COPY.nowhere}
            />
            <Field label={EDITOR_COPY.concepts}>
              <ConceptPicker
                concepts={concepts}
                selected={tags}
                onToggle={toggleTag}
                techniqueName={name}
                notesMd={notes}
                trigger={trigger}
              />
            </Field>
          </div>
        </EditorGroup>

        <div className="lb-ed__pair">
          <EditorGroup title={EDITOR_COPY.videos}>
            {existing !== null ? (
              <VideoManager owner={{ kind: 'technique', id: existing.id }} />
            ) : (
              <p className="lb-ed__hint">{EDITOR_COPY.videosLater}</p>
            )}
          </EditorGroup>

          <EditorGroup title={EDITOR_COPY.options}>
            <Card padding="none">
              <SwitchRow
                label="Review card"
                hint={reviewCard ? REVIEW_CARD_HINT.on : REVIEW_CARD_HINT.off}
                on={reviewCard}
                onChange={setReviewCard}
              />
              <SwitchRow
                label={EDITOR_COPY.giOnly}
                hint={EDITOR_COPY.giOnlyHint}
                on={giOnly}
                onChange={setGiOnly}
              />
            </Card>
            {existing !== null && (
              <div className="lb-ed__danger">
                <ConfirmButton
                  label={EDITOR_COPY.deleteTechnique}
                  armedLabel={EDITOR_COPY.deleteArmed}
                  loading={work === 'delete'}
                  onConfirm={() => void remove()}
                />
                <p className="lb-ed__hint">{EDITOR_COPY.deleteTechniqueNote}</p>
              </div>
            )}
          </EditorGroup>
        </div>
      </div>
    </EditorSheet>
  );
}

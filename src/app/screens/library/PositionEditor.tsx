/**
 * [F7] Position editor (SPEC §7): name, kind (position = on the graph /
 * thematic = notes-only), the type its sign draws, notes with their preview,
 * videos. Create derives the id from the name (`_2` on collision); renames
 * never change ids. Delete = tombstone behind a two-step confirm (its
 * techniques disappear from every read but are not themselves tombstoned, §4).
 */
import { useId, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { PositionKind, PositionRow } from '../../../shared/types';
import { getDb } from '../../db/dexie';
import { deletePosition, writePosition } from '../../db/repo';
import { useHeld } from '../../ui/hooks/useHeld';
import { useOpeningFocus } from '../../ui/hooks/useOpeningFocus';
import { ConfirmButton } from '../../ui/kit/ConfirmButton';
import { closesKeyboard } from '../../ui/kit/enterKey';
import { Field } from '../../ui/kit/Field';
import { SegmentedControl } from '../../ui/kit/SegmentedControl';
import { SelectField } from '../../ui/kit/SelectField';
import { toast } from '../../ui/kit/Toast';
import { FIELD_LABELS } from '../dedup/dedupCopy';
import { EDITOR_COPY, POSITION_KIND_HINT } from './editorCopy';
import { NOTHING_ASIDE, reopenedLine, reopenEditor, useEditorDraft } from './editorDraft';
import { EditorAside, EditorGroup, EditorLine, EditorNotes, type EditorWork } from './EditorParts';
import { EditorLoading, EditorSheet } from './EditorSheet';
import { VideoManager } from './VideoManager';
import { useAllContentIds } from './libraryData';
import { deriveNewId, positionTypeOptions } from './libraryLogic';
import { NotesPreview } from './NotesPreview';
import './library.css';

const KIND_OPTIONS = [
  { value: 'position', label: 'Position' },
  { value: 'thematic', label: 'Thematic notes' },
] as const;

/** The form's fields. */
type PositionFields = { name: string; kind: PositionKind; type: string; notes: string };

/** What a field is called on the form: the ones a kept change was left out of are named. */
const FORM_LABELS: Readonly<Record<string, string>> = {
  name: EDITOR_COPY.name,
  kind: EDITOR_COPY.kind,
  type: FIELD_LABELS.type,
  notes: EDITOR_COPY.notes,
};
const formLabel = (field: string): string => FORM_LABELS[field] ?? field;

export interface PositionEditorProps {
  /** undefined → create mode. */
  positionId?: string;
  onClose: () => void;
  /** Called after a successful delete (navigate away from the dead route). */
  onDeleted?: () => void;
}

export function PositionEditor({ positionId, onClose, onDeleted }: PositionEditorProps) {
  const [work, setWork] = useState<EditorWork>(null);
  const { takenIds, existing } = useHeld(
    {
      takenIds: useAllContentIds(),
      existing: useLiveQuery(async () => {
        if (positionId === undefined) return null;
        const row = await getDb().positions.get(positionId);
        return row && row.deleted_at === null ? row : null;
      }, [positionId]),
    },
    work !== null,
  );

  const isEdit = positionId !== undefined;
  const title = isEdit ? EDITOR_COPY.editPosition : EDITOR_COPY.newPosition;

  if (takenIds === undefined || (isEdit && existing === undefined)) {
    return <EditorLoading title={title} onClose={onClose} />;
  }
  if (isEdit && (existing === null || existing === undefined)) {
    return (
      <EditorSheet title={title} onClose={onClose}>
        <p className="lb-ed__missing">{EDITOR_COPY.missingPosition}</p>
      </EditorSheet>
    );
  }

  return (
    <PositionForm
      key={positionId ?? 'new'}
      existing={existing ?? null}
      takenIds={takenIds}
      work={work}
      onWork={setWork}
      onClose={onClose}
      onDeleted={onDeleted}
    />
  );
}

function PositionForm({
  existing,
  takenIds,
  work,
  onWork,
  onClose,
  onDeleted,
}: {
  existing: PositionRow | null;
  takenIds: ReadonlySet<string>;
  work: EditorWork;
  onWork: (work: EditorWork) => void;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  // Mount-time snapshot — the dirty check compares the draft against what was
  // seeded, never against live props (same rule as the technique editor).
  const [initial] = useState<PositionFields>(() => ({
    name: existing?.name ?? '',
    kind: existing?.kind ?? 'position',
    type: existing?.type ?? '',
    notes: existing?.notes_md ?? '',
  }));
  // Changes left unsaved here come back over the position (editorDraft.ts).
  const draftKey = existing === null ? 'new-position' : `position:${existing.id}`;
  const [reopened] = useState(() =>
    reopenEditor(
      draftKey,
      null,
      initial,
      (field, value) => field !== 'kind' || KIND_OPTIONS.some((option) => option.value === value),
    ),
  );
  const opening = reopened?.values ?? initial;
  const [name, setName] = useState(opening.name);
  const [kind, setKind] = useState<PositionKind>(opening.kind);
  const [type, setType] = useState(opening.type);
  const [notes, setNotes] = useState(opening.notes);
  const aside = reopened?.aside ?? NOTHING_ASIDE;
  const settleDraft = useEditorDraft(draftKey, null, initial, { name, kind, type, notes }, aside);
  const line = reopenedLine(reopened, initial, formLabel, 'position');
  const uid = useId();
  // A new position starts with its name; one that has it opens as it is.
  const nameField = useRef<HTMLInputElement>(null);
  useOpeningFocus(nameField, existing === null && name.trim() === '');

  const isDirty =
    name !== initial.name ||
    kind !== initial.kind ||
    type !== initial.type ||
    notes !== initial.notes;

  const save = async () => {
    const trimmedName = name.trim();
    if (trimmedName === '' || work !== null) return; // Save is disabled until it has one.
    onWork('save');
    try {
      // Renames never change ids — only creation derives one (§7). takenIds
      // is the position+technique UNION: the graph keys nodes by bare id.
      const id = existing?.id ?? deriveNewId(trimmedName, takenIds);
      await writePosition({
        id,
        name: trimmedName,
        kind,
        type: type === '' ? null : type,
        notes_md: notes,
      });
      toast(existing ? EDITOR_COPY.savedPosition : EDITOR_COPY.added(trimmedName), {
        kind: 'success',
      });
      if (settleDraft()) onClose();
    } catch {
      onWork(null);
      toast(EDITOR_COPY.saveFailed, { kind: 'error' });
    }
  };

  const remove = async () => {
    if (!existing || work !== null) return;
    onWork('delete');
    try {
      await deletePosition(existing.id);
      toast(EDITOR_COPY.deleted(existing.name), { kind: 'success' });
      settleDraft();
      if (onDeleted) onDeleted();
      else onClose();
    } catch {
      onWork(null);
      toast(EDITOR_COPY.deleteFailed, { kind: 'error' });
    }
  };

  return (
    <EditorSheet
      title={existing ? EDITOR_COPY.editPosition : EDITOR_COPY.newPosition}
      onClose={() => {
        settleDraft();
        onClose();
      }}
      isDirty={isDirty || aside.length > 0}
      onSave={() => void save()}
      saving={work === 'save'}
      canSave={name.trim() !== ''}
    >
      <EditorLine>{line}</EditorLine>
      <EditorAside texts={aside} label={formLabel} />
      <div className="lb-ed">
        <EditorGroup title={EDITOR_COPY.basics} titleHidden>
          <div className="lb-ed__fields">
            <Field
              label={EDITOR_COPY.name}
              htmlFor={`${uid}-name`}
              hint={
                existing !== null && name.trim() !== initial.name.trim()
                  ? EDITOR_COPY.renamed
                  : undefined
              }
            >
              <input
                ref={nameField}
                id={`${uid}-name`}
                className="k-input"
                aria-label="Position name"
                autoComplete="off"
                autoCapitalize="words"
                enterKeyHint="done"
                onKeyDown={closesKeyboard}
                placeholder={EDITOR_COPY.positionNamePlaceholder}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>

            <Field label={EDITOR_COPY.kind} hint={POSITION_KIND_HINT[kind]}>
              <SegmentedControl
                options={KIND_OPTIONS}
                value={kind}
                onChange={setKind}
                ariaLabel={EDITOR_COPY.kind}
              />
            </Field>

            {/* Its type is the sign it wears on the map: a theme has none. */}
            {kind === 'position' && (
              <SelectField
                id={`${uid}-type`}
                label={FIELD_LABELS.type}
                value={type}
                onChange={setType}
                options={positionTypeOptions(type)}
                placeholder={EDITOR_COPY.noType}
              />
            )}
          </div>
        </EditorGroup>

        <EditorGroup title={EDITOR_COPY.notes}>
          <EditorNotes
            id={`${uid}-notes`}
            label="Position notes (markdown)"
            placeholder={EDITOR_COPY.positionNotesPlaceholder}
            value={notes}
            onChange={setNotes}
          >
            <NotesPreview
              notesMd={notes}
              mode="plain"
              emptyText={EDITOR_COPY.emptyNotes}
              subheadLevel={3} // under the group's h2
            />
          </EditorNotes>
        </EditorGroup>

        {existing !== null && (
          <div className="lb-ed__pair">
            <EditorGroup title={EDITOR_COPY.videos}>
              <VideoManager owner={{ kind: 'position', id: existing.id }} />
            </EditorGroup>
            <EditorGroup title={EDITOR_COPY.options}>
              <div className="lb-ed__danger">
                <ConfirmButton
                  label={EDITOR_COPY.deletePosition}
                  armedLabel={EDITOR_COPY.deleteArmed}
                  loading={work === 'delete'}
                  onConfirm={() => void remove()}
                />
                <p className="lb-ed__hint">{EDITOR_COPY.deletePositionNote}</p>
              </div>
            </EditorGroup>
          </div>
        )}
      </div>
    </EditorSheet>
  );
}

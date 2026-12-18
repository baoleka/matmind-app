/**
 * [F7] Position editor (SPEC §7): name, kind (position = on the graph /
 * thematic = notes-only), the type its sign draws, notes with their preview,
 * videos. Create derives the id from the name (`_2` on collision); renames
 * never change ids. Delete = tombstone behind a two-step confirm (its
 * techniques disappear from every read but are not themselves tombstoned, §4).
 */
import { useId, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { PositionKind, PositionRow } from '../../../shared/types';
import { getDb } from '../../db/dexie';
import { deletePosition, writePosition } from '../../db/repo';
import { ConfirmButton } from '../../ui/kit/ConfirmButton';
import { Field } from '../../ui/kit/Field';
import { SegmentedControl } from '../../ui/kit/SegmentedControl';
import { SelectField } from '../../ui/kit/SelectField';
import { Spinner } from '../../ui/kit/Spinner';
import { toast } from '../../ui/kit/Toast';
import { FIELD_LABELS } from '../dedup/dedupCopy';
import { EDITOR_COPY, POSITION_KIND_HINT } from './editorCopy';
import { EditorGroup, EditorNotes } from './EditorParts';
import { EditorSheet } from './EditorSheet';
import { VideoManager } from './VideoManager';
import { useAllContentIds } from './libraryData';
import { deriveNewId, positionTypeOptions } from './libraryLogic';
import { NotesPreview } from './NotesPreview';
import './library.css';

const KIND_OPTIONS = [
  { value: 'position', label: 'Position' },
  { value: 'thematic', label: 'Thematic notes' },
] as const;

export interface PositionEditorProps {
  /** undefined → create mode. */
  positionId?: string;
  onClose: () => void;
  /** Called after a successful delete (navigate away from the dead route). */
  onDeleted?: () => void;
}

export function PositionEditor({ positionId, onClose, onDeleted }: PositionEditorProps) {
  const takenIds = useAllContentIds();
  const existing = useLiveQuery(async () => {
    if (positionId === undefined) return null;
    const row = await getDb().positions.get(positionId);
    return row && row.deleted_at === null ? row : null;
  }, [positionId]);

  const isEdit = positionId !== undefined;
  const title = isEdit ? EDITOR_COPY.editPosition : EDITOR_COPY.newPosition;

  if (takenIds === undefined || (isEdit && existing === undefined)) {
    return (
      <EditorSheet title={title} onClose={onClose}>
        <Spinner />
      </EditorSheet>
    );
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
      onClose={onClose}
      onDeleted={onDeleted}
    />
  );
}

function PositionForm({
  existing,
  takenIds,
  onClose,
  onDeleted,
}: {
  existing: PositionRow | null;
  takenIds: ReadonlySet<string>;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  // Mount-time snapshot — the dirty check compares the draft against what was
  // seeded, never against live props (same rule as the technique editor).
  const [initial] = useState(() => ({
    name: existing?.name ?? '',
    kind: existing?.kind ?? 'position',
    type: existing?.type ?? '',
    notes: existing?.notes_md ?? '',
  }));
  const [name, setName] = useState(initial.name);
  const [kind, setKind] = useState<PositionKind>(initial.kind);
  const [type, setType] = useState(initial.type);
  const [notes, setNotes] = useState(initial.notes);
  const [saving, setSaving] = useState(false);
  const uid = useId();

  const isDirty =
    name !== initial.name ||
    kind !== initial.kind ||
    type !== initial.type ||
    notes !== initial.notes;

  const save = async () => {
    const trimmedName = name.trim();
    if (trimmedName === '') return; // Save is disabled until it has one.
    setSaving(true);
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
      onClose();
    } catch {
      toast(EDITOR_COPY.saveFailed, { kind: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!existing) return;
    try {
      await deletePosition(existing.id);
      toast(EDITOR_COPY.deleted(existing.name), { kind: 'success' });
      if (onDeleted) onDeleted();
      else onClose();
    } catch {
      toast(EDITOR_COPY.deleteFailed, { kind: 'error' });
    }
  };

  return (
    <EditorSheet
      title={existing ? EDITOR_COPY.editPosition : EDITOR_COPY.newPosition}
      onClose={onClose}
      isDirty={isDirty}
      onSave={() => void save()}
      saving={saving}
      canSave={name.trim() !== ''}
    >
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
                id={`${uid}-name`}
                className="k-input"
                aria-label="Position name"
                autoComplete="off"
                placeholder={EDITOR_COPY.positionNamePlaceholder}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoFocus={existing === null}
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

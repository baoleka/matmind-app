/**
 * An editor's unsaved changes, kept on this device (SPEC §7 Library): the
 * phone's Back, a reload or a phone that closes the app used to lose them. The
 * last five editors left that way are kept, each until it is saved or
 * discarded, or its card deleted.
 *
 * Only the fields that were changed are kept, each with what it was. Laid over
 * the card as it opens again, one that was changed meanwhile (another device,
 * a merge, an Inbox append) stays as it is now — a kept change never writes
 * over a newer one — and the editor says which. What was typed there is set
 * aside: shown under that line, to read or copy, and kept as the rest is.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { dismissToast, toast } from '../../ui/kit/Toast';
import { createSetting } from '../settings/settingsStore';
import { EDITOR_COPY } from './editorCopy';
import { entryState } from './libraryLogic';
import { pageAddress } from './useLibraryNav';

export type FieldValue = string | boolean;
/** A form's fields, by name. */
export type FormFields = Readonly<Record<string, FieldValue>>;

interface KeptField {
  then: FieldValue;
  now: FieldValue;
}

/** What was typed in a field that was then changed elsewhere. */
export interface AsideText {
  field: string;
  text: string;
}

export interface KeptEditor {
  /** The editor: a card's, a position's, or the place a new one is made from. */
  key: string;
  /** The card a new one was being added to ("Add to it instead"); null: a card of its own. */
  addTo: string | null;
  fields: Readonly<Record<string, KeptField>>;
  aside?: readonly AsideText[];
}

export const EDITOR_DRAFTS_KEY = 'matmind.editor-drafts';
export const EDITOR_DRAFTS_MAX = 5;
/** Typing never waits on the storage, and little is lost to a crash. */
export const EDITOR_REST_MS = 700;
/** The fields that are typed; the others are choices, one tap to make again. */
const TYPED_FIELDS: ReadonlySet<string> = new Set(['name', 'trigger', 'cue', 'notes']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isValue = (value: unknown): value is FieldValue =>
  typeof value === 'string' || typeof value === 'boolean';

function readEditor(raw: unknown): KeptEditor[] {
  if (!isRecord(raw) || typeof raw.key !== 'string' || !isRecord(raw.fields)) return [];
  const fields: Record<string, KeptField> = {};
  for (const [name, field] of Object.entries(raw.fields)) {
    if (isRecord(field) && isValue(field.then) && isValue(field.now)) {
      fields[name] = { then: field.then, now: field.now };
    }
  }
  const aside = (Array.isArray(raw.aside) ? raw.aside : []).flatMap((item: unknown) =>
    isRecord(item) && typeof item.field === 'string' && typeof item.text === 'string'
      ? [{ field: item.field, text: item.text }]
      : [],
  );
  return [
    {
      key: raw.key,
      addTo: typeof raw.addTo === 'string' ? raw.addTo : null,
      fields,
      ...(aside.length > 0 ? { aside } : {}),
    },
  ];
}

/** The kept editors, the last one left first. */
export const editorDrafts = createSetting<readonly KeptEditor[]>(
  EDITOR_DRAFTS_KEY,
  (raw) => {
    if (raw === null || raw === '') return [];
    try {
      const list: unknown = JSON.parse(raw);
      return Array.isArray(list) ? list.flatMap(readEditor) : [];
    } catch {
      return [];
    }
  },
  (list) => (list.length === 0 ? '' : JSON.stringify(list)),
);

export function keptEditor(key: string): KeptEditor | null {
  return editorDrafts.get().find((editor) => editor.key === key) ?? null;
}

export function keepEditor(editor: KeptEditor): void {
  const others = editorDrafts.get().filter((other) => other.key !== editor.key);
  editorDrafts.set([editor, ...others].slice(0, EDITOR_DRAFTS_MAX));
}

export function forgetEditor(key: string): void {
  if (keptEditor(key) === null) return;
  editorDrafts.set(editorDrafts.get().filter((editor) => editor.key !== key));
}

/** What `now` changed of the form as it opened, each field with what it was. */
export function changedFields(initial: FormFields, now: FormFields): Record<string, KeptField> {
  const fields: Record<string, KeptField> = {};
  for (const [name, value] of Object.entries(now)) {
    const then = initial[name];
    if (then !== undefined && then !== value) fields[name] = { then, now: value };
  }
  return fields;
}

export interface OpenedFields<T extends FormFields> {
  /** The form's fields, with the kept changes over them. */
  values: T;
  /** The fields that were changed meanwhile: they stay as they are now. */
  left: string[];
  /** What was typed in those, this time or an earlier one. */
  aside: readonly AsideText[];
}

/**
 * The kept changes over `initial`, the form as it opens now; null when the
 * editor has none. `fits` turns away a value the form can no longer hold (a
 * position deleted since).
 */
export function reopenEditor<T extends FormFields>(
  key: string,
  addTo: string | null,
  initial: T,
  fits: (field: string, value: FieldValue) => boolean,
): OpenedFields<T> | null {
  const kept = keptEditor(key);
  if (kept === null || kept.addTo !== addTo) return null;
  const back: Record<string, FieldValue> = {};
  const aside = [...(kept.aside ?? [])];
  const left = aside.map(({ field }) => field);
  for (const [field, { then, now }] of Object.entries(kept.fields)) {
    const current = initial[field];
    // A field the form has no more, or already as it was changed to.
    if (current === undefined || current === now) continue;
    if (current === then && typeof now === typeof current && fits(field, now)) {
      back[field] = now;
      continue;
    }
    left.push(field);
    if (typeof now !== 'string' || now.trim() === '' || !TYPED_FIELDS.has(field)) continue;
    const isThere = aside.some((item) => item.field === field && item.text === now);
    if (!isThere) aside.push({ field, text: now });
  }
  return {
    values: { ...initial, ...back },
    left: left.filter((field) => back[field] === undefined),
    aside,
  };
}

/** The line over the form: what came back of its unsaved changes; null when nothing was kept. */
export function reopenedLine(
  opened: OpenedFields<FormFields> | null,
  initial: FormFields,
  label: (field: string) => string,
  what: 'card' | 'position',
): string | null {
  if (opened === null) return null;
  const isBack = Object.keys(changedFields(initial, opened.values)).length > 0;
  if (opened.left.length === 0) return isBack ? EDITOR_COPY.draftBack : null;
  return isBack
    ? EDITOR_COPY.draftPartly([...new Set(opened.left.map(label))])
    : EDITOR_COPY.draftLeft(what);
}

const NOTICE = 'editor-kept';
/** The editor that notice leads back to. */
let noticeFor: string | null = null;

/** That editor is open again, or has nothing unsaved: its way back leads nowhere new. */
function dropNotice(key: string): void {
  if (noticeFor === key) dismissToast(NOTICE);
}

/** Nothing set aside: one array, so that a form draws nothing new for it. */
export const NOTHING_ASIDE: readonly AsideText[] = [];

/**
 * Keeps the form's unsaved changes, and what it opened with set `aside`: once
 * the typing rests, and as the page or the form goes. A form left without Save
 * or Cancel (the phone's Back) says they are kept, with the way back to it.
 *
 * Returns `settle`: they are saved, discarded or have no card any more, and
 * nothing of them is kept. False when this form has gone since, a save landing
 * after the phone's Back: the editor may be open again by then, as another
 * form, and neither that one nor what was typed in it is this save's to end.
 */
export function useEditorDraft(
  key: string,
  addTo: string | null,
  initial: FormFields,
  now: FormFields,
  aside: readonly AsideText[],
): () => boolean {
  const navigate = useNavigate();
  const location = useLocation();
  /** Where the editor was opened: what "Keep editing" goes back to. */
  const [opened] = useState(location);
  const held = useRef({ initial, now, navigate });
  /** What this editor last kept: a second window never writes an older state back. */
  const stored = useRef<string | null>(null);
  const settled = useRef(false);
  const isLeft = useRef(false);

  /** Keeps what is not saved; false when there is nothing. */
  const keep = useCallback((): boolean => {
    if (settled.current) return false;
    const fields = changedFields(held.current.initial, held.current.now);
    const isUnsaved = Object.keys(fields).length > 0 || aside.length > 0;
    const raw = JSON.stringify(fields);
    // Kept already, unless another window has saved or discarded it since.
    if (raw === stored.current) return isUnsaved && keptEditor(key) !== null;
    stored.current = raw;
    if (isUnsaved) keepEditor({ key, addTo, fields, ...(aside.length > 0 ? { aside } : {}) });
    else forgetEditor(key);
    return isUnsaved;
  }, [key, addTo, aside]);

  // After every render: whatever it changed, the form is kept once it rests.
  useEffect(() => {
    held.current = { initial, now, navigate };
    const rest = setTimeout(keep, EDITOR_REST_MS);
    return () => clearTimeout(rest);
  });

  useEffect(() => {
    isLeft.current = false;
    dropNotice(key);
    const from = pageAddress();
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') keep();
    };
    const onHide = (): void => void keep();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onHide);
      // The same address: only hidden, under a sign-in, and it comes back as it is.
      isLeft.current = pageAddress() !== from;
      if (!keep() || !isLeft.current) return;
      noticeFor = key;
      toast(EDITOR_COPY.draftKept, {
        key: NOTICE,
        replace: true,
        actionLabel: EDITOR_COPY.keepEditing,
        onAction: () => {
          const state: unknown = opened.state;
          void held.current.navigate(opened.pathname + opened.search, {
            // Pushed here: closing it comes back to the page it was tapped on.
            state: { ...(isRecord(state) ? state : {}), ...entryState('libraryEditor') },
          });
        },
      });
    };
  }, [key, keep, opened]);

  return useCallback((): boolean => {
    settled.current = true;
    const isIts = JSON.stringify(keptEditor(key)?.fields) === stored.current;
    if (!isLeft.current || isIts) {
      forgetEditor(key);
      dropNotice(key);
    }
    return !isLeft.current;
  }, [key]);
}

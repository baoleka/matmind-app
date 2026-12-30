/**
 * The editors' unsaved changes, kept on the device (SPEC §7 Library,
 * `library/editorDraft.ts`): the last five, only the fields that were changed,
 * back over the card as it opens again unless it changed meanwhile. Live
 * (fake DOM), both editors: left by the phone's Back, hidden under a sign-in,
 * saved, discarded, deleted, moved onto another card with "Add to it instead".
 *
 * The data hooks are stubbed; the sheet is its Cancel, its Save and the form.
 */
import { act, useLayoutEffect, type ReactElement, type ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEDUP_COPY } from '../src/app/screens/dedup/dedupCopy';
import { EDITOR_COPY } from '../src/app/screens/library/editorCopy';
import {
  EDITOR_DRAFTS_KEY,
  EDITOR_DRAFTS_MAX,
  EDITOR_REST_MS,
  editorDrafts,
  forgetEditor,
  keepEditor,
  keptEditor,
  reopenEditor,
} from '../src/app/screens/library/editorDraft';
import { PositionEditor } from '../src/app/screens/library/PositionEditor';
import { TechniqueEditor } from '../src/app/screens/library/TechniqueEditor';
import type { ConceptRow, PositionRow, TechniqueRow } from '../src/shared/types';
import { card, DECK_CARDS, DECK_POSITIONS } from './helpers/dedupDeck';
import {
  FakeElement,
  fireListeners,
  installFakeDom,
  reactProps,
  recordListeners,
} from './helpers/fakeDom';

const T0 = '2026-12-01T10:00:00.000Z';
const NOTES = '- Drop the knee\n- Hide the far arm';

const state = vi.hoisted(() => ({
  /** The cards by id, as the live query has them now. */
  techniques: {} as Record<string, unknown>,
  position: null as unknown,
  tagged: [] as string[],
  written: [] as Record<string, unknown>[],
  tags: [] as unknown[],
  refuse: false,
  /** A write waits for it. */
  hold: null as Promise<void> | null,
  toasts: [] as { message: string; actionLabel?: string; onAction?: () => void }[],
  /** The notices still up, by their key (or their words). */
  up: new Map<string, string>(),
}));

const CONCEPTS = ['frames', 'torque'].map((id): ConceptRow => ({
  id,
  name: id,
  layer: 1,
  universal: 0,
  description: '',
  updated_at: T0,
  deleted_at: null,
}));

vi.mock('../src/app/db/repo', async (importOriginal) => {
  const write = async (input: Record<string, unknown>): Promise<void> => {
    await state.hold;
    if (state.refuse) throw new Error('refused');
    state.written.push(input);
  };
  return {
    ...(await importOriginal<typeof import('../src/app/db/repo')>()),
    useConcepts: () => CONCEPTS,
    useTechnique: (id: string | undefined) => {
      if (id === undefined) return undefined;
      const technique = state.techniques[id];
      if (technique === undefined) return null;
      return { technique, concepts: CONCEPTS.filter((c) => state.tagged.includes(c.id)) };
    },
    useMedia: () => [],
    writeTechnique: write,
    writePosition: write,
    deleteTechnique: async () => undefined,
    deletePosition: async () => undefined,
    setTechniqueConcept: async (...args: unknown[]) => void state.tags.push(args),
  };
});

vi.mock('../src/app/screens/library/libraryData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/screens/library/libraryData')>()),
  usePositionOptions: () => DECK_POSITIONS,
  useAllContentIds: () => new Set([...DECK_POSITIONS, ...DECK_CARDS].map((row) => row.id)),
  useLiveTechniqueRows: () => DECK_CARDS,
}));
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => state.position }));
vi.mock('../src/app/ui/hooks/useOnline', () => ({ useOnline: () => true }));
vi.mock('../src/app/ui/kit/Toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/ui/kit/Toast')>()),
  toast: (message: string, options: { key?: string } = {}) => {
    state.toasts.push({ message, ...options });
    state.up.set(options.key ?? message, message);
  },
  dismissToast: (key: string) => void state.up.delete(key),
}));
vi.mock('../src/app/screens/library/EditorSheet', () => ({
  EditorSheet: (props: {
    onClose: () => void;
    onSave?: () => void;
    isDirty?: boolean;
    children?: ReactNode;
  }) => (
    <div className="stub-sheet" data-dirty={String(props.isDirty === true)}>
      <button type="button" aria-label="Cancel" onClick={props.onClose} />
      <button type="button" aria-label="Save" onClick={() => props.onSave?.()} />
      {props.children}
    </div>
  ),
}));

const KNEE_SLIDE: TechniqueRow = {
  ...card('knee_slide', 'half_guard_top', 'Knee Slide', 'pass', null, null),
  notes_md: NOTES,
};
const MOUNT: PositionRow = {
  id: 'mount',
  name: 'Mount',
  kind: 'position',
  type: null,
  notes_md: 'Stay heavy.',
  sort_order: 0,
  created_at: T0,
  updated_at: T0,
  deleted_at: null,
};

/** A device whose storage works, unlike plain node's. */
function stubStorage(): Map<string, string> {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
  return store;
}

beforeEach(() => {
  stubStorage();
  state.techniques = { knee_slide: KNEE_SLIDE };
  state.position = MOUNT;
});

afterEach(() => {
  state.tagged = [];
  state.written = [];
  state.tags = [];
  state.refuse = false;
  state.hold = null;
  state.toasts = [];
  state.up.clear();
  editorDrafts.set([]);
  vi.unstubAllGlobals();
});

/** The window's address follows the router's, as BrowserRouter's does; every one it had. */
function AddressFollows({ seen }: { seen: { url: string; state: unknown }[] }) {
  const at = useLocation();
  useLayoutEffect(() => {
    Object.assign(window, { location: { pathname: at.pathname, search: at.search } });
    seen.push({ url: at.pathname + at.search, state: at.state });
  }, [at, seen]);
  return null;
}

const EDIT = '/library/half_guard_top?edit=knee_slide';
const PAGE = '/library/half_guard_top';

/** The editor shows only at its own address, as LibraryScreen has it. */
function At({ url, children }: { url: string; children: ReactNode }) {
  const at = useLocation();
  return at.pathname + at.search === url ? children : null;
}

async function open(element: ReactElement, url = EDIT) {
  const dom = installFakeDom();
  Object.assign(dom.document, { getElementById: () => null, visibilityState: 'visible' });
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  dom.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const listeners = {
    visibilitychange: recordListeners(dom.document),
    pagehide: recordListeners(globalThis.window),
  };
  const seen: { url: string; state: unknown }[] = [];
  const router: { go: ((to: string | number) => void) | null } = { go: null };
  const { useNavigate } = await import('react-router');
  function Go() {
    const navigate = useNavigate();
    useLayoutEffect(() => {
      router.go = (to) => void (typeof to === 'number' ? navigate(to) : navigate(to));
    }, [navigate]);
    return null;
  }
  const [path = '', search = ''] = url.split('?');
  await act(async () =>
    root.render(
      <MemoryRouter
        initialEntries={[PAGE, { pathname: path, search: search === '' ? '' : `?${search}` }]}
        initialIndex={1}
      >
        {/* Before the editor: the address has moved by the time it goes. */}
        <AddressFollows seen={seen} />
        <Go />
        <Routes>
          <Route path="*" element={<At url={url}>{element}</At>} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  const all = (): FakeElement[] => [...container.walk()];
  const named = (label: string): FakeElement => {
    const el = all().find(
      (e) =>
        ['button', 'input', 'textarea'].includes(e.localName) &&
        (e.getAttribute('aria-label') ?? e.textContent) === label,
    );
    if (el === undefined) throw new Error(`no "${label}"`);
    return el;
  };
  return {
    seen,
    named,
    all,
    text: (): string => container.textContent,
    isOpen: (): boolean => container.byClass('stub-sheet') !== null,
    isDirty: (): boolean => container.byClass('stub-sheet')?.getAttribute('data-dirty') === 'true',
    /** The line over the form, when there is one. */
    line: (): string | null => container.byClass('dd-status')?.textContent ?? null,
    value: (label: string): unknown => reactProps(named(label)).value,
    type: async (label: string, value: string): Promise<void> => {
      await act(async () => {
        (reactProps(named(label)).onChange as (e: unknown) => void)({ target: { value } });
      });
    },
    click: async (label: string): Promise<void> => {
      await act(async () => {
        await (reactProps(named(label)).onClick as () => unknown)();
        await Promise.resolve();
      });
    },
    /** The phone's Back: the page under the editor. */
    back: async (): Promise<void> => {
      await act(async () => router.go?.(-1));
    },
    /** Forward: the editor again, another form of it. */
    forward: async (): Promise<void> => {
      await act(async () => router.go?.(1));
    },
    hide: (how: 'visibilitychange' | 'pagehide'): void => {
      Object.assign(dom.document, { visibilityState: 'hidden' });
      fireListeners(listeners[how], how);
    },
    done: async (): Promise<void> => {
      await act(async () => root.unmount());
      dom.uninstall();
    },
  };
}

const kneeSlide = (onClose: () => void = () => undefined): ReactElement => (
  <TechniqueEditor techniqueId="knee_slide" defaultPositionId="half_guard_top" onClose={onClose} />
);

describe('what is kept', () => {
  const editor = (key: string, now = 'b') => ({
    key,
    addTo: null,
    fields: { name: { then: 'a', now } },
  });

  it('the last five editors left, the newest first, one of each', () => {
    for (const key of ['1', '2', '3', '4', '5', '6']) keepEditor(editor(key));
    expect(EDITOR_DRAFTS_MAX).toBe(5);
    expect(editorDrafts.get().map((e) => e.key)).toEqual(['6', '5', '4', '3', '2']);
    keepEditor(editor('3', 'again'));
    expect(editorDrafts.get().map((e) => e.key)).toEqual(['3', '6', '5', '4', '2']);
    expect(keptEditor('3')?.fields.name?.now).toBe('again');
    forgetEditor('3');
    expect(keptEditor('3')).toBeNull();
    expect(editorDrafts.get()).toHaveLength(4);
  });

  it('what does not read is nothing kept, an entry or a field at a time', () => {
    const store = stubStorage();
    const read = (raw: string) => {
      store.set(EDITOR_DRAFTS_KEY, raw);
      return editorDrafts.get();
    };
    for (const raw of ['', 'no json', 'null', '{}', '7']) expect(read(raw), raw).toEqual([]);
    expect(read(JSON.stringify([7, {}, { key: 1, fields: {} }, editor('ok')]))).toEqual([
      editor('ok'),
    ]);
    expect(
      read(
        '[{"key":"k","addTo":3,"fields":{"name":{"then":"a","now":1},"cue":{"then":"","now":"c"}}}]',
      ),
    ).toEqual([{ key: 'k', addTo: null, fields: { cue: { then: '', now: 'c' } } }]);
    expect(
      read('[{"key":"k","fields":{},"aside":[{"field":"cue","text":"c"},{"field":"cue"},7]}]'),
    ).toEqual([{ key: 'k', addTo: null, fields: {}, aside: [{ field: 'cue', text: 'c' }] }]);
  });

  it('over the card as it opens: a field changed meanwhile stays as it is now', () => {
    keepEditor({
      key: 'k',
      addTo: null,
      fields: {
        name: { then: 'Knee Slide', now: 'Knee Cut' },
        notes: { then: 'old', now: 'mine' },
        cue: { then: '', now: 'low' },
        leadsTo: { then: '', now: 'gone' },
        dropped: { then: 'x', now: 'y' },
      },
    });
    const now = { name: 'Knee Slide', notes: 'theirs', cue: 'low', leadsTo: '' };
    const fits = (field: string): boolean => field !== 'leadsTo';
    expect(reopenEditor('k', null, now, fits)).toEqual({
      values: { ...now, name: 'Knee Cut' },
      left: ['notes', 'leadsTo'],
      // What was typed; a choice is one tap to make again.
      aside: [{ field: 'notes', text: 'mine' }],
    });
    expect(reopenEditor('other', null, now, fits)).toBeNull();
    // It was moving onto another card then: not the same form.
    expect(reopenEditor('k', 'knee_slide', now, fits)).toBeNull();
  });
});

describe('the technique editor, live', () => {
  it('left by Back: a notice, the way back, everything as it was, and only that is written', async () => {
    state.tagged = ['frames'];
    const editor = await open(kneeSlide());
    try {
      expect(editor.line()).toBeNull();
      await editor.type('Technique name', 'Knee Cut');
      await editor.type('Notes (markdown)', `${NOTES}\n- Pin the hip`);
      await editor.back();
      expect(editor.isOpen()).toBe(false);
      expect(state.toasts).toMatchObject([
        { message: EDITOR_COPY.draftKept, actionLabel: EDITOR_COPY.keepEditing },
      ]);
      expect(keptEditor('technique:knee_slide')?.fields).toEqual({
        name: { then: 'Knee Slide', now: 'Knee Cut' },
        notes: { then: NOTES, now: `${NOTES}\n- Pin the hip` },
      });
      await act(async () => state.toasts[0]?.onAction?.());
      // Pushed, and marked: its Cancel comes back to the page it was tapped on.
      expect(editor.seen.at(-1)).toEqual({ url: EDIT, state: { libraryEditor: true } });
      expect(editor.isOpen()).toBe(true);
      expect(editor.line()).toBe(EDITOR_COPY.draftBack);
      expect(editor.isDirty()).toBe(true);
      expect(editor.value('Technique name')).toBe('Knee Cut');
      expect(editor.value('Notes (markdown)')).toBe(`${NOTES}\n- Pin the hip`);
      await editor.click('Save');
      expect(state.written).toEqual([
        expect.objectContaining({
          id: 'knee_slide',
          name: 'Knee Cut',
          notes_md: `${NOTES}\n- Pin the hip`,
          trigger: undefined,
          cue: undefined,
        }),
      ]);
      expect(state.tags).toEqual([]);
      expect(editorDrafts.get()).toEqual([]);
    } finally {
      await editor.done();
    }
    // Saved: nothing is left to say, nor to bring back.
    expect(state.toasts.map((t) => t.message)).toEqual([
      EDITOR_COPY.draftKept,
      EDITOR_COPY.savedTechnique,
    ]);
    expect(editorDrafts.get()).toEqual([]);
  });

  it('its notice goes as that editor opens again, by its pencil too; never for another', async () => {
    const editor = await open(kneeSlide());
    await editor.type('Technique name', 'Knee Cut');
    await editor.back();
    expect([...state.up.values()]).toEqual([EDITOR_COPY.draftKept]);
    // Another editor, while the way back to this one still holds.
    const other = await open(
      <PositionEditor positionId="mount" onClose={() => undefined} />,
      '/library/mount?editpos=1',
    );
    await other.done();
    expect([...state.up.values()]).toEqual([EDITOR_COPY.draftKept]);
    // Open: "Keep editing" would put a second one over it.
    const again = await open(kneeSlide());
    try {
      expect(again.line()).toBe(EDITOR_COPY.draftBack);
      expect([...state.up.values()]).toEqual([]);
    } finally {
      await again.done();
      await editor.done();
    }
  });

  it('a save that lands after Back takes it down: nothing is unsaved any more', async () => {
    let land: () => void = () => undefined;
    state.hold = new Promise((resolve) => (land = resolve));
    const editor = await open(kneeSlide());
    try {
      await editor.type('Technique name', 'Knee Cut');
      await editor.click('Save');
      await editor.back();
      expect([...state.up.values()]).toEqual([EDITOR_COPY.draftKept]);
      await act(async () => land());
      expect(state.written).toMatchObject([{ name: 'Knee Cut' }]);
      expect([...state.up.values()]).toEqual([EDITOR_COPY.savedTechnique]);
      expect(editorDrafts.get()).toEqual([]);
    } finally {
      await editor.done();
    }
  });

  it('landing once that editor is open again, it closes nothing and loses nothing typed since (review 2026-12-30)', async () => {
    for (const since of ['typed since', null]) {
      let land: () => void = () => undefined;
      state.hold = new Promise((resolve) => (land = resolve));
      const onClose = vi.fn();
      const editor = await open(kneeSlide(onClose));
      try {
        await editor.type('Technique name', 'Knee Cut');
        await editor.click('Save');
        await editor.back();
        await editor.forward();
        expect(editor.value('Technique name')).toBe('Knee Cut');
        if (since !== null) await editor.type('Notes (markdown)', since);
        editor.hide('visibilitychange');
        await act(async () => land());
        expect(state.written.at(-1)).toMatchObject({ name: 'Knee Cut', notes_md: undefined });
        // It used to close the form that is open now, and to forget what it had kept.
        expect(onClose).not.toHaveBeenCalled();
        expect(keptEditor('technique:knee_slide')?.fields.notes?.now ?? null).toBe(since);
        await editor.back();
        // Only what is kept is said to be.
        expect(state.up.get('editor-kept')).toBe(
          since === null ? undefined : EDITOR_COPY.draftKept,
        );
      } finally {
        await editor.done();
        editorDrafts.set([]);
        state.up.clear();
      }
    }
  });

  it('nothing changed, nothing kept: Back says nothing', async () => {
    const editor = await open(kneeSlide());
    try {
      await editor.type('Technique name', 'Knee Cut');
      editor.hide('visibilitychange');
      expect(editorDrafts.get()).toHaveLength(1);
      // Typed back to what it was.
      await editor.type('Technique name', 'Knee Slide');
      await editor.back();
      expect(state.toasts).toEqual([]);
      expect(editorDrafts.get()).toEqual([]);
    } finally {
      await editor.done();
    }
  });

  it('kept once the typing rests, and at once as the page goes', async () => {
    const editor = await open(kneeSlide());
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await editor.type('Technique name', 'K');
      vi.advanceTimersByTime(EDITOR_REST_MS - 1);
      await editor.type('Technique name', 'Kn');
      vi.advanceTimersByTime(EDITOR_REST_MS - 1);
      expect(editorDrafts.get()).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(keptEditor('technique:knee_slide')?.fields.name?.now).toBe('Kn');
      await editor.type('Technique name', 'Knee');
      editor.hide('pagehide');
      expect(keptEditor('technique:knee_slide')?.fields.name?.now).toBe('Knee');
    } finally {
      vi.useRealTimers();
      await editor.done();
    }
  });

  it('discarded or deleted, they are gone; a refused save keeps them', async () => {
    for (const end of ['Cancel', EDITOR_COPY.deleteTechnique] as const) {
      const editor = await open(kneeSlide());
      try {
        await editor.type('Technique name', 'Knee Cut');
        editor.hide('visibilitychange');
        expect(editorDrafts.get(), end).toHaveLength(1);
        await editor.click(end);
        if (end !== 'Cancel') await editor.click(EDITOR_COPY.deleteArmed);
        expect(editorDrafts.get(), end).toEqual([]);
        await editor.back();
        expect(editorDrafts.get(), end).toEqual([]);
        expect(state.toasts.map((t) => t.message)).not.toContain(EDITOR_COPY.draftKept);
      } finally {
        await editor.done();
      }
    }
    state.refuse = true;
    const editor = await open(kneeSlide());
    try {
      await editor.type('Technique name', 'Knee Cut');
      await editor.click('Save');
      expect(state.toasts.at(-1)?.message).toBe(EDITOR_COPY.saveFailed);
      await editor.back();
      expect(editorDrafts.get()).toHaveLength(1);
    } finally {
      await editor.done();
    }
  });

  it('gone with the page (a reload): back as it opens, the notice has no use', async () => {
    const before = await open(kneeSlide());
    await before.type('Technique name', 'Knee Cut');
    await before.done(); // the address never moved
    expect(state.toasts).toEqual([]);
    const after = await open(kneeSlide());
    try {
      expect(after.line()).toBe(EDITOR_COPY.draftBack);
      expect(after.value('Technique name')).toBe('Knee Cut');
    } finally {
      await after.done();
    }
  });

  it('changed meanwhile: that field stays as it is now and is named; the others come back', async () => {
    const before = await open(kneeSlide());
    await before.type('Technique name', 'Knee Cut');
    await before.type('Notes (markdown)', 'mine');
    await before.done();
    state.techniques = { knee_slide: { ...KNEE_SLIDE, notes_md: 'theirs' } };
    const after = await open(kneeSlide());
    try {
      expect(after.value('Technique name')).toBe('Knee Cut');
      expect(after.value('Notes (markdown)')).toBe('theirs');
      expect(after.line()).toBe(EDITOR_COPY.draftPartly(['Notes']));
    } finally {
      await after.done();
    }
    // Nothing of it can come back: said, and the form is clean.
    state.techniques = { knee_slide: { ...KNEE_SLIDE, name: 'Knee Slice', notes_md: 'theirs' } };
    const last = await open(kneeSlide());
    try {
      expect(last.value('Technique name')).toBe('Knee Slice');
      expect(last.line()).toBe(EDITOR_COPY.draftLeft('card'));
    } finally {
      await last.done();
    }
  });

  it('what was typed over it is set aside, to read or copy, until a Save or a discard', async () => {
    const typed = `${NOTES}\n- A long paragraph, typed after training`;
    for (const end of ['Cancel', 'Save']) {
      state.techniques = { knee_slide: KNEE_SLIDE };
      const before = await open(kneeSlide());
      await before.type('Technique name', 'Knee Cut');
      await before.type('Notes (markdown)', typed);
      await before.back();
      await before.done();
      // An Inbox apply, a Tidy or another device: one line more in the notes.
      const theirs = `${NOTES}\n- One line more`;
      state.techniques = { knee_slide: { ...KNEE_SLIDE, name: 'Knee Slice', notes_md: theirs } };

      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const looked = await open(kneeSlide());
      try {
        expect(looked.line()).toBe(EDITOR_COPY.draftLeft('card'));
        expect(looked.value('Notes (markdown)')).toBe(theirs);
        expect(looked.text()).not.toContain('A long paragraph');
        await looked.click(EDITOR_COPY.draftAside);
        expect(looked.text()).toContain(typed);
        expect(looked.text()).toContain('Knee Cut');
        // Only looked at, for longer than the typing rests: it is not over.
        await act(async () => vi.advanceTimersByTime(EDITOR_REST_MS));
        await looked.back();
        expect(state.up.get('editor-kept')).toBe(EDITOR_COPY.draftKept);
      } finally {
        vi.useRealTimers();
        await looked.done();
      }

      const again = await open(kneeSlide());
      try {
        expect(again.line(), end).toBe(EDITOR_COPY.draftLeft('card'));
        // Cancel asks first: it is what throws it away.
        expect(again.isDirty(), end).toBe(true);
        await again.click(EDITOR_COPY.draftAside);
        expect(again.text(), end).toContain(typed);
        await again.click(end);
        expect(editorDrafts.get(), end).toEqual([]);
      } finally {
        await again.done();
      }
    }
    // Saved as it stood: nothing of it was written for the person.
    expect(state.written).toMatchObject([{ name: 'Knee Slice', notes_md: undefined }]);
  });

  it('beside changes that come back, and one more typed since, all of them are kept', async () => {
    const before = await open(kneeSlide());
    await before.type('Technique name', 'Knee Cut');
    await before.type('Notes (markdown)', 'mine');
    await before.done();
    state.techniques = { knee_slide: { ...KNEE_SLIDE, notes_md: 'theirs' } };
    const partly = await open(kneeSlide());
    await partly.type('Notes (markdown)', 'theirs, and more');
    await partly.back();
    await partly.done();
    expect(editorDrafts.get()).toMatchObject([
      {
        fields: {
          name: { then: 'Knee Slide', now: 'Knee Cut' },
          notes: { then: 'theirs', now: 'theirs, and more' },
        },
        aside: [{ field: 'notes', text: 'mine' }],
      },
    ]);
    const after = await open(kneeSlide());
    try {
      expect(after.value('Notes (markdown)')).toBe('theirs, and more');
      // The notes came back this time: not said to be left as they are.
      expect(after.line()).toBe(EDITOR_COPY.draftBack);
      await after.click(EDITOR_COPY.draftAside);
      expect(after.text()).toContain('mine');
    } finally {
      await after.done();
    }
  });

  it('a new one is kept for its position, one made from a note for that note', async () => {
    const make = (draftKey?: string): ReactElement => (
      <TechniqueEditor
        defaultPositionId="mount"
        draftKey={draftKey}
        prefill={draftKey === undefined ? undefined : { name: 'From a note', notesMd: '- x' }}
        onClose={() => undefined}
      />
    );
    const page = '/library/mount?new=1';
    const blank = await open(make(), page);
    await blank.type('Technique name', 'Brand New Sweep');
    await blank.done();
    const note = await open(make('inbox:01J'), '/library');
    expect(note.line()).toBeNull();
    await note.type('Notes (markdown)', '- x\n- y');
    await note.back();
    await note.done();
    expect(editorDrafts.get().map((e) => [e.key, Object.keys(e.fields)])).toEqual([
      ['inbox:01J', ['notes']],
      ['new:mount', ['name']],
    ]);
    const again = await open(make(), page);
    try {
      expect(again.value('Technique name')).toBe('Brand New Sweep');
      expect(again.line()).toBe(EDITOR_COPY.draftBack);
    } finally {
      await again.done();
    }
  });

  it('"Add to it instead", left unsaved: opens on that card again, with what was added to it', async () => {
    const page = '/library/half_guard_top?new=1';
    const make = (): ReactElement => (
      <TechniqueEditor
        defaultPositionId="half_guard_top"
        prefill={{ name: 'Knee Slide', notesMd: '- Pin the hip with your own' }}
        onClose={() => undefined}
      />
    );
    const editor = await open(make(), page);
    await editor.type('Notes (markdown)', '- Pin the hip with your own hand');
    await editor.click('Add to it instead');
    const added = editor.value('Notes (markdown)') as string;
    expect(added).toContain(NOTES);
    expect(added).toContain('- Pin the hip with your own hand');
    await editor.type('Notes (markdown)', `${added}\n- And breathe`);
    await editor.back();
    await editor.done();
    expect(editorDrafts.get()).toMatchObject([{ key: 'new:half_guard_top', addTo: 'knee_slide' }]);
    const again = await open(make(), page);
    try {
      expect(again.line()).toBe(EDITOR_COPY.draftBack);
      expect(again.value('Technique name')).toBe('Knee Slide');
      expect(again.value('Notes (markdown)')).toBe(`${added}\n- And breathe`);
      await again.click('Save');
      expect(state.written).toMatchObject([
        { id: 'knee_slide', notes_md: `${added}\n- And breathe` },
      ]);
      expect(editorDrafts.get()).toEqual([]);
      expect(state.toasts.at(-1)?.message).toBe(DEDUP_COPY.addedToToast('Knee Slide'));
    } finally {
      await again.done();
    }

    // That card changed since, and all of it is set aside: a Save adds nothing, and says no more.
    const more = await open(make(), page);
    await more.click('Add to it instead');
    await more.back();
    await more.done();
    state.techniques = { knee_slide: { ...KNEE_SLIDE, notes_md: 'theirs' } };
    const last = await open(make(), page);
    try {
      expect(last.line()).toBe(EDITOR_COPY.draftLeft('card'));
      await last.click('Save');
      expect(state.written.at(-1)).toMatchObject({ id: 'knee_slide', notes_md: undefined });
      expect(state.toasts.at(-1)?.message).toBe(EDITOR_COPY.savedTechnique);
    } finally {
      await last.done();
    }
  });

  it('a second window left on the card never brings back what the first one saved', async () => {
    const other = await open(kneeSlide());
    await other.type('Technique name', 'Knee Cut');
    other.hide('visibilitychange');
    editorDrafts.set([]); // saved in the first window
    await other.back();
    expect(editorDrafts.get()).toEqual([]);
    // Nor does it say that it is kept (review 2026-12-30).
    expect(state.toasts).toEqual([]);
    await other.done();
  });

  it('typed again and changed again elsewhere, a text is set aside once', async () => {
    for (const theirs of ['theirs', 'theirs again', 'and again']) {
      const editor = await open(kneeSlide());
      await editor.type('Notes (markdown)', 'mine');
      await editor.done();
      state.techniques = { knee_slide: { ...KNEE_SLIDE, notes_md: theirs } };
    }
    const last = await open(kneeSlide());
    try {
      await last.click(EDITOR_COPY.draftAside);
      expect(last.text().split('mine')).toHaveLength(2);
    } finally {
      await last.done();
    }
  });
});

describe('the position editor, live', () => {
  const mount = <PositionEditor positionId="mount" onClose={() => undefined} />;
  const url = '/library/mount?editpos=1';

  it('kept and back the same way; saved or discarded, gone', async () => {
    const before = await open(mount, url);
    await before.type('Position notes (markdown)', 'Stay heavy, chest low.');
    await before.back();
    await before.done();
    expect(state.toasts.map((t) => t.message)).toEqual([EDITOR_COPY.draftKept]);
    const after = await open(mount, url);
    try {
      expect(after.line()).toBe(EDITOR_COPY.draftBack);
      expect(after.value('Position notes (markdown)')).toBe('Stay heavy, chest low.');
      await after.click('Save');
      expect(state.written).toMatchObject([{ id: 'mount', notes_md: 'Stay heavy, chest low.' }]);
      expect(editorDrafts.get()).toEqual([]);
    } finally {
      await after.done();
    }
  });

  it('changed meanwhile: left as it is now, and said', async () => {
    const before = await open(mount, url);
    await before.type('Position notes (markdown)', 'mine');
    await before.done();
    state.position = { ...MOUNT, notes_md: 'theirs' };
    const after = await open(mount, url);
    try {
      expect(after.value('Position notes (markdown)')).toBe('theirs');
      expect(after.line()).toBe(EDITOR_COPY.draftLeft('position'));
      expect(after.isDirty()).toBe(true);
      await after.click(EDITOR_COPY.draftAside);
      expect(after.text()).toContain('mine');
      await after.click('Cancel');
      expect(editorDrafts.get()).toEqual([]);
    } finally {
      await after.done();
    }
  });
});

describe('the cursor as an editor opens (3.8)', () => {
  const NEW = '/library/mount?new=1';
  const named = async (
    element: ReactElement,
    url: string,
    label: string,
  ): Promise<{ asked: boolean; took: number }> => {
    const took: FakeElement[] = [];
    const focus = vi.spyOn(FakeElement.prototype, 'focus').mockImplementation(function (
      this: FakeElement,
    ) {
      took.push(this);
    });
    const editor = await open(element, url);
    try {
      const field = editor.named(label);
      return {
        asked: field.hasAttribute('autofocus'),
        took: took.filter((el) => el === field).length,
      };
    } finally {
      await editor.done();
      focus.mockRestore();
    }
  };
  const newCard = (prefill?: { name: string; notesMd: string }): ReactElement => (
    <TechniqueEditor defaultPositionId="mount" prefill={prefill} onClose={() => undefined} />
  );
  const NAME = 'Technique name';

  it('a new technique, a new position: in the name', async () => {
    expect(await named(newCard(), NEW, NAME)).toEqual({ asked: true, took: 1 });
    state.position = null;
    expect(await named(<PositionEditor onClose={() => undefined} />, NEW, 'Position name')).toEqual(
      { asked: true, took: 1 },
    );
  });

  it('a card there already, or a new one that has its name: nowhere', async () => {
    const none = { asked: false, took: 0 };
    expect(await named(kneeSlide(), EDIT, NAME)).toEqual(none);
    expect(await named(newCard({ name: 'From a note', notesMd: '- x' }), NEW, NAME)).toEqual(none);
    expect(
      await named(
        <PositionEditor positionId="mount" onClose={() => undefined} />,
        '/library/mount?editpos=1',
        'Position name',
      ),
    ).toEqual(none);
  });
});

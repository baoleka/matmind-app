/**
 * The technique editor's same-name check (SPEC §3 "One card per move per
 * position", §7 Library): a name that repeats a card of the chosen position
 * says so under the field and blocks Save; "Add to it instead" reopens the
 * editor on that card with only the new lines added and only its blank
 * fields filled — written on Save, onto that card. A close name is only
 * said; the same name in another position is another card. Over the real
 * deck (tests/helpers/dedupDeck.ts).
 */
import { act, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetUndoneForTesting } from '../src/app/screens/dedup/deckMemory';
import { editorDrafts } from '../src/app/screens/library/editorDraft';
import { addToOverlay, TechniqueEditor } from '../src/app/screens/library/TechniqueEditor';
import { novelNotes } from '../src/shared/dedup';
import type { TechniqueRow } from '../src/shared/types';
import { card, DECK_CARDS, DECK_POSITIONS } from './helpers/dedupDeck';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';

const KNEE_SLIDE: TechniqueRow = card(
  'knee_slide',
  'half_guard_top',
  'Knee Slide',
  'pass',
  'Side Control Top',
  'They hold the knee shield, hips stuck on the mat',
  "- Drop your knee over the opponent's thigh (low knee cut across the thigh while gripping the collar)",
);
const CARDS = DECK_CARDS.map((row) => (row.id === 'knee_slide' ? KNEE_SLIDE : row));

const writes = vi.hoisted(() => ({ technique: [] as unknown[] }));
const merges = vi.hoisted(() => ({
  calls: [] as [string, string][],
  toasts: [] as unknown[][],
  undone: [] as string[],
  /** Later merges of the same card the chain undoes first (their ids). */
  later: [] as string[],
  /** The chain fails on the merge itself, after the later ones. */
  failOwn: false,
}));

// The merge itself is tested on the memory sync DB (tests/card-merge.test.ts).
vi.mock('../src/app/db/merge', () => ({
  mergeTechniques: async (survivorId: string, absorbedId: string) => {
    merges.calls.push([survivorId, absorbedId]);
    return {
      id: `2026-10-20T10:00:00.000Z|${survivorId}|${absorbedId}`,
      mergedAt: '2026-10-20T10:00:00.000Z',
      survivorBefore: { id: survivorId, name: survivorId },
      absorbedBefore: { id: absorbedId, name: absorbedId },
      appended: '',
      filled: {},
      inGameplan: { before: 1, after: 1 },
      addedTags: [],
      absorbedTags: [],
      movedMedia: [],
    };
  },
  undoMergeChain: async (
    snapshot: { id: string },
    _known: unknown,
    onUndone?: (merge: { snapshot: { id: string }; partial: null }) => void,
  ) => {
    // A transaction: the undo lands a moment after the press.
    await new Promise((resolve) => setTimeout(resolve, 0));
    // A later merge's id is `<at>|<survivor>|<absorbed>`, like the mock's own.
    const later = merges.later.map((id) => {
      const [, survivor = '', absorbed = ''] = id.split('|');
      return {
        snapshot: { id, survivorBefore: { id: survivor }, absorbedBefore: { id: absorbed } },
        partial: null,
      };
    });
    const chain = [...later, { snapshot, partial: null }];
    for (const merge of chain) {
      if (merges.failOwn && merge.snapshot.id === snapshot.id) throw new Error('undo failed');
      merges.undone.push(merge.snapshot.id);
      onUndone?.(merge);
    }
    return chain;
  },
}));

vi.mock('../src/app/ui/kit/Toast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/ui/kit/Toast')>();
  return { ...actual, toast: (...args: unknown[]) => void merges.toasts.push(args) };
});

vi.mock('../src/app/db/repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/db/repo')>();
  return {
    ...actual,
    useConcepts: () => [],
    useTechnique: (id: string | undefined) =>
      id === undefined
        ? undefined
        : id === 'knee_slide'
          ? { technique: (live.kneeSlide as TechniqueRow | null) ?? KNEE_SLIDE, concepts: [] }
          : null,
    writeTechnique: async (input: unknown) => {
      writes.technique.push(input);
    },
    setTechniqueConcept: async () => undefined,
  };
});

vi.mock('../src/app/screens/library/libraryData', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/screens/library/libraryData')>();
  return {
    ...actual,
    usePositionOptions: () => DECK_POSITIONS,
    useAllContentIds: () => new Set([...DECK_POSITIONS, ...CARDS].map((row) => row.id)),
    useLiveTechniqueRows: () => CARDS,
  };
});

vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => undefined }));

// Not under test here (and it reads `navigator.onLine`, which the fake DOM lacks).
vi.mock('../src/app/screens/library/ConceptPicker', () => ({ ConceptPicker: () => null }));

// The sheet itself (native <dialog>, focus scope) is the kit's and tested
// there; here it is its Save button — `canSave` and `onSave` — and the form.
vi.mock('../src/app/screens/library/EditorSheet', () => ({
  EditorSheet: (props: {
    title: string;
    onSave?: () => void;
    canSave?: boolean;
    children?: ReactNode;
  }) => (
    <div className="stub-sheet" data-title={props.title}>
      <button
        type="button"
        aria-label="Save"
        disabled={props.canSave === false}
        onClick={() => props.onSave?.()}
      >
        Save
      </button>
      {props.children}
    </div>
  ),
}));

// The fake DOM has no <select>: the live case swaps the kit select for a stub.
const live = vi.hoisted(() => ({
  stubSelect: false,
  /** Knee Slide as the live query has it now (a merge landed): null = as fixed. */
  kneeSlide: null as unknown,
}));
vi.mock('../src/app/ui/kit/SelectField', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/ui/kit/SelectField')>();
  return {
    ...actual,
    SelectField: (props: Parameters<typeof actual.SelectField>[0]) =>
      live.stubSelect ? (
        <div className="stub-select" id={props.id}>
          {props.value}
        </div>
      ) : (
        <actual.SelectField {...props} />
      ),
  };
});

afterEach(() => {
  writes.technique = [];
  live.stubSelect = false;
  live.kneeSlide = null;
  merges.calls = [];
  merges.toasts = [];
  merges.undone = [];
  merges.later = [];
  merges.failOwn = false;
  // This session's undos are module state: one test's Undo is not the next one's.
  forgetUndoneForTesting();
  // Nor are the changes it left unsaved (in plain node, kept in the module).
  editorDrafts.set([]);
});

const noop = (): void => undefined;
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

function renderNew(name: string, positionId: string, notesMd = '- x'): string {
  return renderToStaticMarkup(
    <MemoryRouter>
      <TechniqueEditor defaultPositionId={positionId} prefill={{ name, notesMd }} onClose={noop} />
    </MemoryRouter>,
  );
}

/** The editor sheet's Save button tag. */
const saveTag = (html: string): string =>
  /<button[^>]*aria-label="Save"[^>]*>/.exec(html)?.[0] ?? '';

describe('the line under Name', () => {
  it('a repeat in the chosen position: said in words, "Add to it instead", Save disabled', () => {
    const html = renderNew('Knee Cut', 'half_guard_top');
    expect(text(html)).toContain('“Knee Slide” is already a card in Half Guard Top.');
    expect(text(html)).toContain('Add to it instead');
    expect(html).toContain('dd-repeat--warning');
    expect(saveTag(html)).toContain('disabled=""');
    // The name input is described by the line.
    const lineId = /<div id="([^"]+)" class="k-box dd-repeat dd-repeat--warning">/.exec(html)?.[1];
    expect(html).toMatch(
      new RegExp(`aria-label="Technique name" aria-describedby="${lineId ?? ''}"`),
    );
  });

  it('a close name: only said, Save stays on', () => {
    const html = renderNew('Hip Bump', 'closed_guard');
    expect(text(html)).toContain('Close to “Hip Bump Sweep” in this position.');
    expect(html).toContain('dd-repeat--neutral');
    expect(saveTag(html)).not.toContain('disabled=""');
  });

  it('the same name in another position is another card: nothing said', () => {
    const html = renderNew('Kimura', 'mount');
    expect(html).not.toContain('dd-repeat');
    expect(saveTag(html)).not.toContain('disabled=""');
  });

  it('no position yet (Convert manually): nothing to compare', () => {
    expect(renderNew('Knee Cut', '')).not.toContain('dd-repeat');
  });
});

describe('addToOverlay: what "Add to" opens with', () => {
  it('only the new lines, only the card’s blank fields, and a line that says so', () => {
    const overlay = addToOverlay(KNEE_SLIDE, {
      targetId: 'knee_slide',
      notes:
        '- Grip the collar and knee\n- drop your knee over the opponent’s thigh (low knee cut across the thigh while gripping the collar)',
      fields: { type: 'sweep', leads_to: null, trigger: 'Other', priority: 1, cue: 'Hips low' },
      tags: [],
    });
    expect(overlay.notes).toBe(`${KNEE_SLIDE.notes_md}\n\n- Grip the collar and knee`);
    expect(overlay.fields).toMatchObject({
      type: 'pass',
      trigger: KNEE_SLIDE.trigger,
      priority: 1,
      cue: 'Hips low',
    });
    expect(overlay.status).toBe(
      'Added 1 new line and filled Priority and Cue. Save to keep the changes.',
    );
  });

  it('never makes the card a reference page (a draft with Review card off)', () => {
    const untyped = { ...KNEE_SLIDE, type: null };
    const overlay = addToOverlay(untyped, {
      targetId: 'knee_slide',
      notes: '- Grip the collar and knee',
      fields: { type: 'reference', leads_to: null, trigger: null, priority: null, cue: null },
      tags: [],
    });
    expect(overlay.fields.type).toBeNull();
    expect(overlay.status).toBe('Added 1 new line. Save to keep the changes.');
  });
  it('counts only the new lines, and says which lines it already has come along', () => {
    const labelled = { ...KNEE_SLIDE, notes_md: '**If he posts:**\n- Kimura grip' };
    const overlay = addToOverlay(labelled, {
      targetId: 'knee_slide',
      notes: '**If he posts:**\n- Kimura grip\n- Armbar',
      fields: { type: null, leads_to: null, trigger: null, priority: null, cue: null },
      tags: [],
    });
    expect(overlay.notes).toBe('**If he posts:**\n- Kimura grip\n\n**If he posts:**\n- Armbar');
    expect(overlay.status).toBe(
      'Added 1 new line (with 1 line it already has, so it reads in place). Save to keep the changes.',
    );
  });

  it('a card whose own title heads an indented body keeps its places', () => {
    const titled = {
      ...KNEE_SLIDE,
      notes_md: '## Knee Slide\n  ## Grips\n  - Collar\n  ### Detail\n  - Thumb in',
    };
    const overlay = addToOverlay(titled, {
      targetId: 'knee_slide',
      notes: '- Hips low',
      fields: { type: null, leads_to: null, trigger: null, priority: null, cue: null },
      tags: [],
    });
    expect(novelNotes(titled.notes_md, overlay.notes, ['Knee Slide']).novel).toBe('');
  });
});

describe('"Add to it instead", live (fake DOM)', () => {
  it('reopens on the card with the new line, and Save writes that card', async () => {
    live.stubSelect = true;
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const saved: string[] = [];
    try {
      await act(async () => {
        root.render(
          <MemoryRouter>
            <TechniqueEditor
              defaultPositionId="half_guard_top"
              prefill={{ name: 'Knee Cut', notesMd: '- Grip the collar and knee' }}
              onSaved={(id) => saved.push(id)}
              onClose={noop}
            />
          </MemoryRouter>,
        );
      });
      const els = (): FakeElement[] => [...container.walk()];
      const button = (label: string): FakeElement => {
        const el = els().find(
          (e) =>
            e.localName === 'button' &&
            (e.getAttribute('aria-label') === label || e.textContent.trim() === label),
        );
        if (el === undefined) throw new Error(`no button ${label}`);
        return el;
      };
      await act(async () => {
        (reactProps(button('Add to it instead'))['onClick'] as () => void)();
      });
      const status = els().find((e) => (e.getAttribute('class') ?? '').startsWith('dd-status'));
      expect(status?.textContent).toBe('Added 1 new line. Save to keep the changes.');
      const name = els().find((e) => e.getAttribute('aria-label') === 'Technique name');
      expect(name !== undefined ? reactProps(name)['value'] : undefined).toBe('Knee Slide');
      const notes = els().find((e) => e.getAttribute('aria-label') === 'Notes (markdown)');
      expect(notes !== undefined ? reactProps(notes)['value'] : undefined).toBe(
        `${KNEE_SLIDE.notes_md}\n\n- Grip the collar and knee`,
      );
      await act(async () => {
        (reactProps(button('Save'))['onClick'] as () => void)();
        await Promise.resolve();
      });
      expect(writes.technique).toEqual([
        expect.objectContaining({
          id: 'knee_slide',
          name: 'Knee Slide',
          notes_md: `${KNEE_SLIDE.notes_md}\n\n- Grip the collar and knee`,
          // Untouched: left out, writeTechnique keeps the row as stored.
          trigger: undefined,
        }),
      ]);
      expect(saved).toEqual(['knee_slide']);
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.uninstall();
    }
  });
});

describe('"Merge into it": a card renamed onto another card of its position, live (fake DOM)', () => {
  it('merges this card into the other, closes, and keeps the Undo in a toast that waits', async () => {
    live.stubSelect = true;
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const closed: string[] = [];
    try {
      await act(async () => {
        root.render(
          <MemoryRouter>
            <TechniqueEditor
              techniqueId="knee_slide"
              defaultPositionId="half_guard_top"
              onClose={() => closed.push('closed')}
            />
          </MemoryRouter>,
        );
      });
      const els = (): FakeElement[] => [...container.walk()];
      const named = (label: string): FakeElement | undefined =>
        els().find(
          (e) =>
            e.localName === 'button' &&
            (e.getAttribute('aria-label') === label || e.textContent.trim() === label),
        );
      const input = (label: string): FakeElement => {
        const el = els().find((e) => e.getAttribute('aria-label') === label);
        if (el === undefined) throw new Error(`no ${label}`);
        return el;
      };
      await act(async () => {
        (reactProps(input('Technique name'))['onChange'] as (e: unknown) => void)({
          target: { value: 'Long Step' },
        });
      });
      const line = els().find((e) =>
        (e.getAttribute('class') ?? '').includes('dd-repeat--warning'),
      );
      expect(line?.textContent).toContain(
        '“Long Step” is already a card in Half Guard Top: rename this one, or merge the two.',
      );
      // An unsaved note edit would be lost by a merge of the stored card: no offer then.
      await act(async () => {
        (reactProps(input('Notes (markdown)'))['onChange'] as (e: unknown) => void)({
          target: { value: '- An edit' },
        });
      });
      expect(named('Merge into “Long Step”')).toBeUndefined();
      await act(async () => {
        (reactProps(input('Notes (markdown)'))['onChange'] as (e: unknown) => void)({
          target: { value: KNEE_SLIDE.notes_md },
        });
      });
      const merge = named('Merge into “Long Step”');
      if (merge === undefined) throw new Error('no Merge into');
      await act(async () => {
        (reactProps(merge)['onClick'] as () => void)();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(merges.calls).toEqual([['long_step', 'knee_slide']]);
      expect(closed).toEqual(['closed']);
      // Named after both cards: two merges never share one toast (and one Undo).
      expect(merges.toasts[0]).toEqual([
        '“Knee Slide” went into “Long Step”.',
        expect.objectContaining({
          actionLabel: 'Undo',
          duration: 0,
          // Its own key: a second merge's toast with the same words stays apart.
          key: '2026-10-20T10:00:00.000Z|long_step|knee_slide',
        }),
      ]);
      expect(writes.technique).toEqual([]);
      // The toast's Undo takes the merge back, and says so — pressed twice
      // before the first undo lands, it undoes once.
      const options = merges.toasts[0]?.[1] as { onAction: () => void };
      await act(async () => {
        options.onAction();
        options.onAction();
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      expect(merges.undone).toEqual(['2026-10-20T10:00:00.000Z|long_step|knee_slide']);
      expect(merges.toasts[1]?.[0]).toBe('Both cards are back.');
      expect(merges.toasts).toHaveLength(2);
      // The same toast's Undo again (or after an undo elsewhere): nothing, and said.
      await act(async () => {
        options.onAction();
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      expect(merges.undone).toHaveLength(1);
      expect(merges.toasts[2]?.[0]).toBe('That merge was undone already.');
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.uninstall();
    }
  });

  it('an Undo that first undid a later merge of the same card says so (run 3, TechniqueEditor.tsx:451)', async () => {
    live.stubSelect = true;
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    try {
      await act(async () => {
        root.render(
          <MemoryRouter>
            <TechniqueEditor
              techniqueId="knee_slide"
              defaultPositionId="half_guard_top"
              onClose={() => undefined}
            />
          </MemoryRouter>,
        );
      });
      const els = (): FakeElement[] => [...container.walk()];
      const name = els().find((e) => e.getAttribute('aria-label') === 'Technique name');
      if (name === undefined) throw new Error('no Technique name');
      await act(async () => {
        (reactProps(name)['onChange'] as (e: unknown) => void)({ target: { value: 'Long Step' } });
      });
      const merge = els().find(
        (e) => e.localName === 'button' && e.textContent.trim() === 'Merge into “Long Step”',
      );
      if (merge === undefined) throw new Error('no Merge into');
      await act(async () => {
        (reactProps(merge)['onClick'] as () => void)();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      // Since then, "Long Step" went into another card: the chain undoes that first.
      merges.later = ['2026-10-21T10:00:00.000Z|guard_pass|long_step'];
      const options = merges.toasts[0]?.[1] as { onAction: () => void };
      await act(async () => {
        options.onAction();
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      expect(merges.undone).toEqual([
        '2026-10-21T10:00:00.000Z|guard_pass|long_step',
        '2026-10-20T10:00:00.000Z|long_step|knee_slide',
      ]);
      expect(merges.toasts[1]?.[0]).toBe(
        'Both cards are back. 1 later merge of the same card was undone too.',
      );
      // A chain that fails on the merge itself still says what it undid.
      merges.failOwn = true;
      merges.later = ['2026-10-22T10:00:00.000Z|other|long_step'];
      forgetUndoneForTesting();
      await act(async () => {
        options.onAction();
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      expect(merges.toasts[2]?.[0]).toBe(
        'The undo didn’t go through. Try again. 1 later merge of the same card was undone first.',
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.uninstall();
    }
  });
});

describe('Save writes only what the form changed (max review run 3, TechniqueEditor.tsx:393)', () => {
  it('a merge that landed while the editor was open is not reverted by a trigger fix', async () => {
    live.stubSelect = true;
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const ui = (
      <MemoryRouter>
        <TechniqueEditor
          techniqueId="knee_slide"
          defaultPositionId="half_guard_top"
          onClose={noop}
        />
      </MemoryRouter>
    );
    try {
      await act(async () => {
        root.render(ui);
      });
      // Another tab merged Knee Cut into it: notes and the cue filled.
      const mergedNotes = `${KNEE_SLIDE.notes_md}\n\n### Knee Cut\n- Cut through`;
      live.kneeSlide = { ...KNEE_SLIDE, notes_md: mergedNotes, cue: 'Knee to the mat' };
      await act(async () => {
        root.render(ui);
      });
      const els = (): FakeElement[] => [...container.walk()];
      const trigger = els().find(
        (e) => e.localName === 'textarea' && (e.getAttribute('id') ?? '').endsWith('-trigger'),
      );
      if (trigger === undefined) throw new Error('no trigger field');
      await act(async () => {
        (reactProps(trigger)['onChange'] as (e: unknown) => void)({
          target: { value: 'He turns in' },
        });
      });
      const save = els().find((e) => e.localName === 'button' && e.textContent.trim() === 'Save');
      if (save === undefined) throw new Error('no Save');
      await act(async () => {
        (reactProps(save)['onClick'] as () => void)();
        await Promise.resolve();
      });
      expect(writes.technique).toEqual([
        expect.objectContaining({
          id: 'knee_slide',
          name: 'Knee Slide',
          trigger: 'He turns in',
          notes_md: undefined,
          cue: undefined,
        }),
      ]);
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.uninstall();
    }
  });

  it('a card moved meanwhile is checked where it is: renamed onto a card there, Save is blocked (B5 review round 1)', async () => {
    live.stubSelect = true;
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    // A fresh element each time: React skips re-rendering an identical one.
    const ui = () => (
      <MemoryRouter>
        <TechniqueEditor
          techniqueId="knee_slide"
          defaultPositionId="half_guard_top"
          onClose={noop}
        />
      </MemoryRouter>
    );
    try {
      await act(async () => {
        root.render(ui());
      });
      // The other device moved it to Closed Guard; the form still shows Half Guard Top.
      live.kneeSlide = { ...KNEE_SLIDE, position_id: 'closed_guard' };
      await act(async () => {
        root.render(ui());
      });
      const els = (): FakeElement[] => [...container.walk()];
      const nameField = els().find(
        (e) => e.localName === 'input' && (e.getAttribute('id') ?? '').endsWith('-name'),
      );
      if (nameField === undefined) throw new Error('no name field');
      await act(async () => {
        (reactProps(nameField)['onChange'] as (e: unknown) => void)({
          target: { value: 'Prisoner Choke' },
        });
      });
      const save = els().find((e) => e.localName === 'button' && e.textContent.trim() === 'Save');
      if (save === undefined) throw new Error('no Save');
      await act(async () => {
        (reactProps(save)['onClick'] as () => void)();
        await Promise.resolve();
      });
      // Save writes the live position: a second Prisoner Choke in Closed Guard.
      expect(writes.technique).toEqual([]);
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.uninstall();
    }
  });
});

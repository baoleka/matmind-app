/**
 * The two card editors (SPEC §7 Library, the redesign of 2026-12): every field
 * in its group, what a save still needs said where it is missing, the concepts
 * behind a card with and without the AI, and a video list whose arrows come
 * with the second video. The same-name check has its own file
 * (tests/f7-editor-dedup.test.tsx), the "Review card" switch is in
 * tests/f7-library-screen.test.tsx.
 *
 * The data hooks are stubbed; the sheet is its Save button and its children.
 */
import { act, useState, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConceptPicker } from '../src/app/screens/library/ConceptPicker';
import { EDITOR_COPY, POSITION_KIND_HINT } from '../src/app/screens/library/editorCopy';
import { editorDrafts } from '../src/app/screens/library/editorDraft';
import {
  initialLeadsToValue,
  leadsToOptions,
  positionTypeOptions,
  typeOptions,
} from '../src/app/screens/library/libraryLogic';
import { PositionEditor } from '../src/app/screens/library/PositionEditor';
import { TechniqueEditor } from '../src/app/screens/library/TechniqueEditor';
import { VideoManager } from '../src/app/screens/library/VideoManager';
import { CATEGORY_TYPES } from '../src/app/ui/category';
import { closesKeyboard } from '../src/app/ui/kit/enterKey';
import { NEEDS_CONNECTION } from '../src/app/ui/kit/OfflineNote';
import type {
  ConceptRow,
  ConceptSuggestion,
  MediaRow,
  PositionRow,
  TechniqueRow,
} from '../src/shared/types';
import { card, DECK_CARDS, DECK_POSITIONS } from './helpers/dedupDeck';
import { FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';

const T0 = '2026-12-01T10:00:00.000Z';

const state = vi.hoisted(() => ({
  technique: null as unknown,
  /** The position the editor opens on (its one `useLiveQuery`). */
  position: null as unknown,
  media: [] as unknown[],
  online: true,
  ai: true,
  written: [] as unknown[],
  ask: null as unknown,
  asked: [] as unknown[],
}));

vi.mock('../src/app/db/repo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/db/repo')>()),
  useConcepts: () => [],
  useTechnique: (id: string | undefined) =>
    id === undefined ? undefined : { technique: state.technique, concepts: [] },
  useMedia: () => state.media,
  writeTechnique: async (input: unknown) => {
    state.written.push(input);
  },
  writePosition: async (input: unknown) => {
    state.written.push(input);
  },
  setTechniqueConcept: async () => undefined,
}));

vi.mock('../src/app/screens/library/libraryData', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/screens/library/libraryData')>()),
  usePositionOptions: () => DECK_POSITIONS,
  useAllContentIds: () => new Set([...DECK_POSITIONS, ...DECK_CARDS].map((row) => row.id)),
  useLiveTechniqueRows: () => DECK_CARDS,
}));

vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => state.position }));
vi.mock('../src/app/ui/hooks/useOnline', () => ({ useOnline: () => state.online }));
vi.mock('../src/app/screens/settings/settingsStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/screens/settings/settingsStore')>()),
  useAiEnabled: () => state.ai,
}));
vi.mock('../src/app/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/api/client')>()),
  apiAiConcepts: (body: unknown) => {
    state.asked.push(body);
    return state.ask as Promise<unknown>;
  },
}));

vi.mock('../src/app/screens/library/EditorSheet', () => ({
  EditorSheet: (props: {
    title: string;
    onSave?: () => void;
    canSave?: boolean;
    isDirty?: boolean;
    children?: ReactNode;
  }) => (
    <div className="stub-sheet" data-title={props.title} data-dirty={String(props.isDirty)}>
      <button
        type="button"
        aria-label="Save"
        disabled={props.canSave === false}
        onClick={() => props.onSave?.()}
      />
      {props.children}
    </div>
  ),
}));

const noop = (): void => undefined;
const text = (html: string): string =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

const KNEE_SLIDE: TechniqueRow = card(
  'knee_slide',
  'half_guard_top',
  'Knee Slide',
  'pass',
  null,
  null,
);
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

afterEach(() => {
  state.technique = null;
  state.position = null;
  state.media = [];
  state.online = true;
  state.ai = true;
  state.written = [];
  state.ask = null;
  state.asked = [];
  // What a test left unsaved is kept in the module here: not the next one's.
  editorDrafts.set([]);
  vi.restoreAllMocks();
});

const render = (element: ReactElement): string =>
  renderToStaticMarkup(<MemoryRouter>{element}</MemoryRouter>);

/** The groups' headings, in order. */
const groups = (html: string): string[] =>
  [...html.matchAll(/<section class="lb-ed__group"><h2 class="([^"]+)">([^<]+)<\/h2>/g)].map((m) =>
    m[1] === 'k-visually-hidden' ? `(${m[2] ?? ''})` : (m[2] ?? ''),
  );

/** The labels of the fields, in order. */
const labels = (html: string): string[] =>
  [...html.matchAll(/<(?:label|div) class="k-field__label"[^>]*>([^<]+)<\/(?:label|div)>/g)].map(
    (m) => m[1] ?? '',
  );

async function live(element: ReactElement) {
  const dom = installFakeDom();
  // `document.getElementById`: what a refused save looks its field up with.
  Object.assign(dom.document, {
    getElementById: (id: string) =>
      [...dom.document.documentElement.walk()].find((el) => el.getAttribute('id') === id) ?? null,
  });
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  dom.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  await act(async () => root.render(<MemoryRouter>{element}</MemoryRouter>));
  const all = (): FakeElement[] => [...container.walk()];
  const find = (what: string, test: (el: FakeElement) => boolean): FakeElement => {
    const el = all().find(test);
    if (el === undefined) throw new Error(`no ${what}`);
    return el;
  };
  return {
    container,
    all,
    button: (label: string): FakeElement =>
      find(
        `button "${label}"`,
        (el) =>
          el.localName === 'button' &&
          (el.getAttribute('aria-label') ?? el.textContent).trim() === label,
      ),
    byId: (end: string): FakeElement =>
      find(`#…${end}`, (el) => (el.getAttribute('id') ?? '').endsWith(end)),
    named: (label: string): FakeElement =>
      find(`"${label}"`, (el) => el.getAttribute('aria-label') === label),
    click: async (el: FakeElement): Promise<void> => {
      await act(async () => {
        await (reactProps(el).onClick as () => unknown)();
        await Promise.resolve();
      });
    },
    type: async (el: FakeElement, value: string): Promise<void> => {
      await act(async () => {
        (reactProps(el).onChange as (event: unknown) => void)({ target: { value } });
      });
    },
    done: async (): Promise<void> => {
      await act(async () => root.unmount());
      dom.uninstall();
    },
  };
}

// ─── What the selects offer ──────────────────────────────────────────────────

describe('the selects keep what they do not know', () => {
  it('Type: the app’s own types; another stored one stays, greyed, and is not offered to others', () => {
    expect(typeOptions('pass').map((option) => option.value)).toEqual([...CATEGORY_TYPES]);
    expect(typeOptions(null)).toEqual(typeOptions(''));
    expect(typeOptions('leg-entry')[0]).toEqual({
      value: 'leg-entry',
      label: 'leg-entry (custom)',
      disabled: true,
    });
    expect(typeOptions('leg-entry')).toHaveLength(CATEGORY_TYPES.length + 1);
  });

  it('a position’s type: only the kinds its sign can draw, in the Library’s own words', () => {
    const offered = positionTypeOptions('');
    expect(offered.length).toBeGreaterThan(0);
    expect(offered.length).toBeLessThan(CATEGORY_TYPES.length);
    for (const option of offered) expect(option.disabled).toBeUndefined();
    expect(positionTypeOptions('sweep')[0]).toMatchObject({ value: 'sweep', disabled: true });
  });

  it('Leads to: a place without a page is said to have none, and stays as stored', () => {
    const ids = new Set(DECK_POSITIONS.map((row) => row.id));
    const gone = leadsToOptions(initialLeadsToValue('Crucifix Alley', ids), DECK_POSITIONS);
    expect(gone[0]).toEqual({
      value: 'Crucifix Alley',
      label: 'Crucifix Alley (no page yet)',
      disabled: true,
    });
    const known = leadsToOptions(initialLeadsToValue('mount', ids), DECK_POSITIONS);
    expect(known.map((option) => option.value)).toEqual(DECK_POSITIONS.map((row) => row.id));
  });
});

// ─── The technique editor ────────────────────────────────────────────────────

describe('the technique editor', () => {
  it('its groups and their fields, in order: what it is, its notes, where it leads, videos, options', () => {
    state.technique = KNEE_SLIDE;
    const html = render(
      <TechniqueEditor techniqueId="knee_slide" defaultPositionId="" onClose={noop} />,
    );
    expect(groups(html)).toEqual(['(Basics)', 'Notes', 'Links and concepts', 'Videos', 'Options']);
    expect(labels(html)).toEqual([
      'Name',
      'Position',
      'Type',
      'Priority',
      'When',
      'Cue',
      'Leads to',
      'Concepts',
    ]);
    // Delete is the last thing in the form, after the two switches.
    const order = ['Review card', 'Gi only', EDITOR_COPY.deleteTechnique].map((label) =>
      html.indexOf(`>${label}<`),
    );
    expect(order.every((at) => at > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('no id, no table, no sync word in what it says', () => {
    state.technique = KNEE_SLIDE;
    const shown = text(
      render(<TechniqueEditor techniqueId="knee_slide" defaultPositionId="" onClose={noop} />),
    );
    expect(shown).not.toMatch(/knee_slide|tombstone|\bid\b|\bsync|markdown/i);
  });

  it('the notes: how to write them is read with the box, and the preview is beside it', () => {
    const html = render(
      <TechniqueEditor
        defaultPositionId="mount"
        prefill={{ name: 'New one', notesMd: '- Frame first' }}
        onClose={noop}
      />,
    );
    const box = /<textarea[^>]*aria-label="Notes \(markdown\)"[^>]*>/.exec(html)?.[0] ?? '';
    const hintId = /aria-describedby="([^"]+)"/.exec(box)?.[1] ?? '';
    expect(html).toContain(`<p id="${hintId}" class="lb-ed__hint">${EDITOR_COPY.stepsHint}</p>`);
    const read = html.slice(html.indexOf('lb-ed__read'));
    expect(text(read)).toMatch(/Preview .*Frame first/);
  });

  it('a new card: its videos come after the first save, and there is nothing to delete', () => {
    const html = render(<TechniqueEditor defaultPositionId="mount" onClose={noop} />);
    expect(text(html)).toContain(EDITOR_COPY.videosLater);
    expect(html).not.toContain(EDITOR_COPY.deleteTechnique);
  });

  it('a reference page says what it is where its type would be', () => {
    state.technique = { ...KNEE_SLIDE, type: 'reference' };
    const html = render(
      <TechniqueEditor techniqueId="knee_slide" defaultPositionId="" onClose={noop} />,
    );
    expect(html).toContain('<p class="lb-ed__fixed">Reference page</p>');
    expect(labels(html)).toContain('Type');
    expect(html).not.toMatch(/<select id="[^"]+-type"/);
  });

  it('LIVE: Save without a position says which field is missing and goes to it; nothing is written', async () => {
    const focused: string[] = [];
    vi.spyOn(FakeElement.prototype, 'focus').mockImplementation(function (this: FakeElement) {
      focused.push(this.getAttribute('id') ?? '');
    });
    const view = await live(
      <TechniqueEditor
        defaultPositionId=""
        prefill={{ name: 'Brand New Sweep', notesMd: '' }}
        onClose={noop}
      />,
    );
    const shown = (): string => view.container.textContent;
    expect(shown()).not.toContain(EDITOR_COPY.positionMissing);
    focused.length = 0;
    await view.click(view.button('Save'));
    expect(shown()).toContain(EDITOR_COPY.positionMissing);
    expect(focused).toHaveLength(1);
    expect(focused[0]).toMatch(/-position$/);
    expect(state.written).toEqual([]);
    // Picked, the line goes; Save writes it.
    await view.type(view.byId('-position'), 'mount');
    expect(shown()).not.toContain(EDITOR_COPY.positionMissing);
    await view.click(view.button('Save'));
    expect(state.written).toEqual([
      expect.objectContaining({
        id: 'brand_new_sweep',
        name: 'Brand New Sweep',
        position_id: 'mount',
      }),
    ]);
    await view.done();
  });

  it('LIVE: a renamed card says what does not change with it, and keeps its id', async () => {
    state.technique = KNEE_SLIDE;
    const view = await live(
      <TechniqueEditor techniqueId="knee_slide" defaultPositionId="" onClose={noop} />,
    );
    expect(view.container.textContent).not.toContain(EDITOR_COPY.renamed);
    await view.type(view.named('Technique name'), 'Knee Slide Far Side');
    expect(view.container.textContent).toContain(EDITOR_COPY.renamed);
    await view.click(view.button('Save'));
    expect(state.written).toEqual([
      expect.objectContaining({ id: 'knee_slide', name: 'Knee Slide Far Side' }),
    ]);
    await view.done();
  });

  it('LIVE: a When pasted over two lines is saved as one sentence', async () => {
    state.technique = KNEE_SLIDE;
    const view = await live(
      <TechniqueEditor techniqueId="knee_slide" defaultPositionId="" onClose={noop} />,
    );
    await view.type(view.byId('-trigger'), 'He frames\nwith the far arm ');
    await view.click(view.button('Save'));
    expect(state.written).toEqual([
      expect.objectContaining({ trigger: 'He frames with the far arm' }),
    ]);
    await view.done();
  });
});

// ─── The position editor ─────────────────────────────────────────────────────

describe('the position editor', () => {
  it('the same groups; its kind says what it is, and only a place on the map has a type', async () => {
    state.position = MOUNT;
    const view = await live(<PositionEditor positionId="mount" onClose={noop} />);
    const html = render(<PositionEditor positionId="mount" onClose={noop} />);
    expect(groups(html)).toEqual(['(Basics)', 'Notes', 'Videos', 'Options']);
    expect(labels(html)).toEqual(['Name', 'Kind', 'Type']);
    const shown = (): string => view.container.textContent;
    expect(shown()).toContain(POSITION_KIND_HINT.position);
    const theme = view
      .all()
      .find((el) => el.getAttribute('role') === 'radio' && el.textContent === 'Thematic notes');
    if (theme === undefined) throw new Error('no Thematic notes');
    await view.click(theme);
    expect(shown()).toContain(POSITION_KIND_HINT.thematic);
    expect(() => view.byId('-type')).toThrow();
    await view.done();
  });

  it('what Delete takes with it is under the button, before the first tap', () => {
    state.position = MOUNT;
    const html = render(<PositionEditor positionId="mount" onClose={noop} />);
    expect(text(html)).toContain(`${EDITOR_COPY.deletePosition} ${EDITOR_COPY.deletePositionNote}`);
    state.position = null;
    const fresh = render(<PositionEditor onClose={noop} />);
    expect(groups(fresh)).toEqual(['(Basics)', 'Notes']);
    expect(fresh).not.toContain(EDITOR_COPY.deletePosition);
  });
});

describe('a name on a phone’s keyboard (2026-12-29)', () => {
  it('starts each word with a capital, and Enter says Done and closes it', async () => {
    const editors: [ReactElement, string][] = [
      [<TechniqueEditor defaultPositionId="mount" onClose={noop} />, 'Technique name'],
      [<PositionEditor onClose={noop} />, 'Position name'],
    ];
    for (const [editor, label] of editors) {
      const view = await live(editor);
      const props = reactProps(view.named(label));
      expect(props.autoCapitalize, label).toBe('words');
      expect(props.enterKeyHint, label).toBe('done');
      expect(props.onKeyDown, label).toBe(closesKeyboard);
      await view.done();
    }
  });
});

// ─── The concepts behind a card ──────────────────────────────────────────────

const concept = (id: string, name: string, layer: number): ConceptRow => ({
  id,
  name,
  layer,
  universal: 0,
  description: `${name} in a few words`,
  updated_at: T0,
  deleted_at: null,
});
const CONCEPTS: readonly ConceptRow[] = [
  concept('leverage', 'Leverage', 1),
  concept('kuzushi', 'Kuzushi', 2),
  concept('underhook', 'Underhook', 3),
];

function Picker({ name = 'Knee Slide', start = [] }: { name?: string; start?: string[] }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(start));
  return (
    <ConceptPicker
      concepts={CONCEPTS}
      selected={selected}
      onToggle={(id, on) =>
        setSelected((prev) => {
          const next = new Set(prev);
          if (on) next.add(id);
          else next.delete(id);
          return next;
        })
      }
      techniqueName={name}
      notesMd="- Frame"
      trigger=" he posts "
    />
  );
}

const suggest = (...ids: string[]): Promise<{ suggestions: ConceptSuggestion[] }> =>
  Promise.resolve({
    suggestions: ids.map((conceptId) => ({ conceptId, confidence: 'high', reason: 'It fits.' })),
  });

describe('ConceptPicker: the ones it has, what the AI would add, all of them folded', () => {
  it('the ones it has come first, each a tap away from going', async () => {
    const view = await live(<Picker start={['underhook', 'leverage']} />);
    const chips = (): string[] =>
      view
        .all()
        .filter((el) => el.getAttribute('aria-pressed') === 'true')
        .map((el) => el.textContent);
    expect(chips()).toEqual(['Leverage', 'Underhook']);
    await view.click(view.button('Leverage'));
    expect(chips()).toEqual(['Underhook']);
    await view.done();
  });

  it('every concept is folded under its count, and grouped by the layer’s name when opened', async () => {
    const view = await live(<Picker />);
    expect(view.container.textContent).not.toContain('Kuzushi');
    await view.click(
      view.all().find((el) => (el.getAttribute('class') ?? '') === 'k-disc__head') as FakeElement,
    );
    const shown = view.container.textContent;
    for (const one of CONCEPTS) expect(shown).toContain(one.name);
    expect(shown).not.toMatch(/Layer \d/);
    await view.done();
  });

  it('a search unfolds what matches, and says so when nothing does', async () => {
    const view = await live(<Picker />);
    const field = view.named(EDITOR_COPY.searchConcepts);
    await view.type(field, 'kuz');
    expect(view.button('Kuzushi').getAttribute('aria-pressed')).toBe('false');
    expect(view.container.textContent).not.toContain('Underhook');
    await view.type(field, 'zzz ');
    expect(view.container.textContent).toContain(EDITOR_COPY.noConceptFound('zzz'));
    await view.done();
  });

  it('LIVE: what a search or the AI found is said, in lines that were there before', async () => {
    // A live region says what changes in it: one that mounts with its text says nothing.
    const view = await live(<Picker />);
    const lines = view.all().filter((el) => el.getAttribute('role') === 'status');
    const heard = (): string[] => lines.map((el) => el.textContent);
    const [ai, search] = lines;
    expect(heard()).toEqual(['', '']);
    const field = view.named(EDITOR_COPY.searchConcepts);
    await view.type(field, 'kuz');
    expect(heard()).toEqual(['', '1 result']);
    // Shown only when it is all there is: found, the chips are what you see.
    expect(search?.getAttribute('class')).toBe('k-visually-hidden');
    await view.type(field, 'zzz');
    expect(heard()).toEqual(['', EDITOR_COPY.noConceptFound('zzz')]);
    expect(search?.getAttribute('class')).toBe('lb-ed__hint');
    await view.type(field, '');
    expect(heard()).toEqual(['', '']);

    state.ask = suggest('kuzushi', 'underhook');
    await view.click(view.button(EDITOR_COPY.suggest));
    expect(heard()).toEqual(['2 suggestions', '']);
    expect(ai?.getAttribute('class')).toBe('k-visually-hidden');
    state.ask = suggest();
    await view.click(view.button(EDITOR_COPY.suggest));
    expect(heard()).toEqual([EDITOR_COPY.nothingToAdd, '']);
    expect(ai?.getAttribute('class')).toBe('lb-ed__hint');
    expect(view.all()).toEqual(expect.arrayContaining(lines));
    await view.done();
  });

  it('AI off in Settings: no button and no line about it', () => {
    state.ai = false;
    const html = render(<Picker />);
    expect(html).not.toContain(EDITOR_COPY.suggest);
    expect(html).toContain(`aria-label="${EDITOR_COPY.searchConcepts}"`);
  });

  it('offline, or without a name: the button is off and the line under it says why', () => {
    state.online = false;
    const offline = render(<Picker />);
    const button = (html: string): string =>
      [...html.matchAll(/<button[^>]*>[\s\S]*?<\/button>/g)].find((m) =>
        m[0].includes(EDITOR_COPY.suggest),
      )?.[0] ?? '';
    expect(button(offline)).toContain('disabled=""');
    const noteId = /aria-describedby="([^"]+)"/.exec(button(offline))?.[1] ?? '';
    expect(offline).toContain(`id="${noteId}"`);
    expect(text(offline)).toContain(`${NEEDS_CONNECTION} ${EDITOR_COPY.suggestOffline}`);
    state.online = true;
    const unnamed = render(<Picker name="  " />);
    expect(button(unnamed)).toContain('disabled=""');
    expect(text(unnamed)).toContain(EDITOR_COPY.suggestNeedsName);
  });

  it('LIVE: what it suggests stays on the list once added, and can be taken back', async () => {
    state.ask = suggest('kuzushi', 'made_up', 'underhook');
    const view = await live(<Picker start={['underhook']} />);
    await view.click(view.button(EDITOR_COPY.suggest));
    expect(state.asked).toEqual([
      { name: 'Knee Slide', notesMd: '- Frame', existing: ['underhook'], trigger: 'he posts' },
    ]);
    // Neither one it made up, nor one the card already has.
    const rows = view.all().filter((el) => el.getAttribute('class') === 'lb-sugg__row');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain('Kuzushi');
    expect(rows[0]?.textContent).toContain('A clear match');
    await view.click(view.button('Add Kuzushi'));
    expect(view.button('Added Kuzushi').getAttribute('aria-pressed')).toBe('true');
    await view.click(view.button('Added Kuzushi'));
    expect(view.button('Add Kuzushi').getAttribute('aria-pressed')).toBe('false');
    await view.done();
  });

  it('LIVE: nothing to add, or no answer: one line, and picking by hand goes on', async () => {
    state.ask = suggest();
    const view = await live(<Picker />);
    await view.click(view.button(EDITOR_COPY.suggest));
    expect(view.container.textContent).toContain(EDITOR_COPY.nothingToAdd);
    const refused = Promise.reject(new Error('no answer'));
    refused.catch(noop);
    state.ask = refused;
    await view.click(view.button(EDITOR_COPY.suggest));
    expect(view.container.textContent).toContain(EDITOR_COPY.suggestFailed);
    expect(view.container.textContent).not.toContain(EDITOR_COPY.nothingToAdd);
    expect(view.named(EDITOR_COPY.searchConcepts)).toBeDefined();
    await view.done();
  });
});

// ─── The videos ──────────────────────────────────────────────────────────────

describe('the video list of an editor', () => {
  const video = (id: string, title: string): MediaRow => ({
    id,
    owner_kind: 'technique',
    owner_id: 'knee_slide',
    provider: 'youtube',
    provider_id: id,
    url: `https://youtu.be/${id}`,
    title,
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
  });
  const owner = { kind: 'technique', id: 'knee_slide' } as const;

  it('one video has nowhere to move; with two, each arrow at its end is off', () => {
    state.media = [video('aaaaaaaaaaa', 'One')];
    const one = render(<VideoManager owner={owner} />);
    expect(one).not.toMatch(/Move video (?:up|down)/);
    expect(one).toContain('aria-label="Edit video"');
    expect(one).toContain('aria-label="Remove video"');
    state.media = [video('aaaaaaaaaaa', 'One'), video('bbbbbbbbbbb', 'Two')];
    const two = render(<VideoManager owner={owner} />);
    const moves = [...two.matchAll(/<button[^>]*aria-label="Move video (up|down)"[^>]*>/g)].map(
      (m) => `${m[1] ?? ''}${m[0].includes('disabled') ? ' off' : ''}`,
    );
    expect(moves).toEqual(['up off', 'down', 'up', 'down off']);
  });
});

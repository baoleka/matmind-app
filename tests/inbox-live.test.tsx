/**
 * The Inbox over a real database held in memory (SPEC §7 Inbox): what the AI
 * reads goes on when its note is left, and is asked once; a note discarded or
 * filed meanwhile stays so; a preview left half-checked keeps its answers; and
 * an Apply that lands once the Inbox is left takes nobody back to it.
 */
import { act, useLayoutEffect } from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDbForTesting } from '../src/app/db/dexie';
import { proposeInboxItem, restoreInboxItem } from '../src/app/db/repo';
import { suggestionsHeard } from '../src/app/screens/inbox/ConceptSuggest';
import { INBOX_COPY } from '../src/app/screens/inbox/inboxCopy';
import InboxScreen from '../src/app/screens/inbox/InboxScreen';
import { dropAnswers } from '../src/app/screens/inbox/keptAnswers';
import { readNote } from '../src/app/screens/inbox/noteReads';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import type {
  ConceptSuggestion,
  InboxItemRow,
  PositionRow,
  StructureProposal,
  TechniqueRow,
} from '../src/shared/types';
import { card, DECK_POSITIONS } from './helpers/dedupDeck';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';
import { memorySyncDb } from './helpers/memorySyncDb';

const live = vi.hoisted(() => ({
  version: 0,
  listeners: new Set<() => void>(),
  /** The AI calls under way: settle one by hand. */
  asked: [] as { text: string; answer: (p: unknown) => void; fail: (e: unknown) => void }[],
  /** Hold the sync before Apply (and before the AI) until the test lets it finish. */
  holdSync: false,
  syncs: [] as (() => void)[],
  toasts: [] as { message: string; onAction?: () => void }[],
}));

vi.mock('dexie-react-hooks', async () => {
  const React = await import('react');
  return {
    useLiveQuery: (querier: () => unknown, deps: unknown[] = []) => {
      const version = React.useSyncExternalStore(
        (listener: () => void) => {
          live.listeners.add(listener);
          return () => live.listeners.delete(listener);
        },
        () => live.version,
      );
      const [value, setValue] = React.useState<unknown>(undefined);
      React.useEffect(() => {
        let alive = true;
        void Promise.resolve(querier()).then((next) => {
          if (alive) setValue(next);
        });
        return () => {
          alive = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the querier's own deps, plus the store version
      }, [...deps, version]);
      return value;
    },
  };
});
vi.mock('../src/app/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/api/client')>()),
  apiAiStructure: ({ rawText }: { rawText: string }) =>
    new Promise((answer, fail) => {
      live.asked.push({ text: rawText, answer, fail });
    }),
}));
vi.mock('../src/app/sync/syncBeforeAi', () => ({
  syncBeforeAi: () =>
    live.holdSync ? new Promise<void>((done) => void live.syncs.push(done)) : Promise.resolve(),
}));
vi.mock('../src/app/ui/kit/Toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/ui/kit/Toast')>()),
  toast: (message: string, options: object = {}) => {
    live.toasts.push({ message, ...options });
  },
}));

const T0 = '2026-12-01T10:00:00.000Z';
const KNEE_SLIDE = {
  ...card('knee_slide', 'half_guard_top', 'Knee Slide', 'pass', null, null),
  notes_md: '- Drop the knee',
};
const PROPOSAL: StructureProposal = {
  targets: [
    {
      positionId: 'half_guard_top',
      entries: [
        {
          action: 'append',
          techniqueId: 'knee_slide',
          name: 'Knee Slide',
          notesMd: '- Pin the hip',
        },
        {
          action: 'append',
          techniqueId: 'knee_slide',
          name: 'Knee Slide',
          notesMd: '- Hide the far arm',
        },
      ],
    },
  ],
  summary: 'Two lines for the Knee Slide.',
};

let tables: ReturnType<typeof memorySyncDb>['tables'];
let writes = 0;

const note = (id: string, over: Partial<InboxItemRow> = {}): InboxItemRow => ({
  id,
  raw_text: `The note ${id}`,
  source: 'typed',
  status: 'pending',
  proposal_json: null,
  created_at: T0,
  updated_at: T0,
  deleted_at: null,
  ...over,
});
const put = (table: string, row: { id: string }): void =>
  void tables[table]?.rows.set(row.id, structuredClone(row) as Record<string, unknown>);
const stored = (id: string): InboxItemRow =>
  tables.inbox_items?.rows.get(id) as unknown as InboxItemRow;
/** The live queries read the database again. */
const refresh = (): void => {
  live.version += 1;
  for (const listener of [...live.listeners]) listener();
};

beforeEach(() => {
  const memory = memorySyncDb();
  tables = memory.tables;
  writes = 0;
  setDbForTesting(memory.db);
  setSyncEngineForTesting({
    noteLocalMutation: () => {
      writes += 1;
      refresh();
    },
    triggerSync: () => undefined,
  } as unknown as SyncEngine);
  for (const position of DECK_POSITIONS) put('positions', position);
  put('techniques', KNEE_SLIDE);
  vi.stubGlobal('navigator', { onLine: true });
});

afterEach(() => {
  live.asked = [];
  live.holdSync = false;
  live.syncs = [];
  live.toasts = [];
  dropAnswers('a');
  setDbForTesting(null);
  setSyncEngineForTesting(null);
  vi.unstubAllGlobals();
});

async function open(url: string) {
  const dom = installFakeDom();
  Object.assign(dom.document, { getElementById: () => null });
  // The browser's address: it follows the router, as BrowserRouter's does.
  Object.assign(globalThis.window, { location: { pathname: '', search: '' } });
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  const at = { url: '' };
  const router: { go: (to: string) => void } = { go: () => undefined };
  function Probe() {
    const location = useLocation();
    const navigate = useNavigate();
    useLayoutEffect(() => {
      at.url = location.pathname + location.search;
      Object.assign(globalThis.window.location, {
        pathname: location.pathname,
        search: location.search,
      });
      router.go = (to) => void navigate(to);
    }, [location, navigate]);
    return null;
  }
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[url]}>
        <Probe />
        <Routes>
          <Route path="/inbox" element={<InboxScreen />} />
          <Route path="*" element={<p>Another screen</p>} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await settle();
  const all = (): FakeElement[] => [...container.walk()];
  const button = (name: string): FakeElement => {
    const el = all().find(
      (e) =>
        e.localName === 'button' &&
        (e.getAttribute('aria-label') ?? e.textContent).trim().startsWith(name),
    );
    if (el === undefined) throw new Error(`no button "${name}" in: ${container.textContent}`);
    return el;
  };
  return {
    at,
    button,
    settle,
    text: (): string => container.textContent,
    /** The page's own live line, first in it. */
    heard: (): FakeElement | undefined =>
      all().find(
        (e) =>
          e.getAttribute('role') === 'status' && e.getAttribute('class') === 'k-visually-hidden',
      ),
    alert: (): string | null =>
      all().find((e) => e.getAttribute('role') === 'alert')?.textContent ?? null,
    isOn: (name: string): boolean => button(name).getAttribute('aria-checked') === 'true',
    click: async (name: string): Promise<void> => {
      await act(async () => {
        (reactProps(button(name)).onClick as (e: unknown) => void)({
          preventDefault: () => undefined,
        });
      });
      await settle();
    },
    go: async (to: string): Promise<void> => {
      await act(async () => router.go(to));
      await settle();
    },
    done: async (): Promise<void> => {
      await act(async () => root.unmount());
      dom.uninstall();
    },
  };
}

const isBusy = (el: FakeElement): boolean => el.getAttribute('aria-busy') === 'true';

describe('what a screen reader hears of the AI’s work', () => {
  it('the note becomes the preview: what it found is said, once, in a line that was there', async () => {
    put('inbox_items', note('a'));
    const inbox = await open('/inbox?item=a');
    try {
      const line = inbox.heard();
      expect(line?.textContent).toBe('');
      await inbox.click(INBOX_COPY.structure);
      expect(line?.textContent).toBe(''); // the page's own line says that it is read
      await act(async () => live.asked[0]?.answer(PROPOSAL));
      await inbox.settle();
      expect(inbox.text()).toContain('Two lines for the Knee Slide.');
      // The very element: a line that mounts with its words is not read out.
      expect(inbox.heard()).toBe(line);
      const said = line?.textContent ?? '';
      expect(said).toMatch(/^Checked against your 1 card/);
      expect(inbox.text().split(said)).toHaveLength(3); // and shown, where you look for it
      // An answer has its own line: this one does not speak again.
      await inbox.click('Include Knee Slide');
      expect(line?.textContent).toBe(said);
    } finally {
      await inbox.done();
    }
  });

  it('a note opened with its proposal says nothing: nobody waited', async () => {
    put('inbox_items', note('a', { status: 'proposed', proposal_json: JSON.stringify(PROPOSAL) }));
    const inbox = await open('/inbox?item=a');
    try {
      expect(inbox.text()).toContain('Two lines for the Knee Slide.');
      expect(inbox.heard()?.textContent).toBe('');
    } finally {
      await inbox.done();
    }
  });

  it('the ideas behind the new cards: how many, once every card has its answer', () => {
    const idea = (conceptId: string): ConceptSuggestion => ({
      conceptId,
      confidence: 'high',
      reason: '',
    });
    expect(suggestionsHeard(['loading', [idea('a')]])).toBe('');
    expect(suggestionsHeard([[idea('a')], [idea('b'), idea('c')]])).toBe('3 suggestions');
    expect(suggestionsHeard(['error', [idea('a')]])).toBe('1 suggestion');
    expect(suggestionsHeard([[], []])).toBe('The AI found nothing to add.');
    expect(suggestionsHeard([[], 'error'])).toBe(INBOX_COPY.suggestionsFailed);
  });
});

describe('what the AI reads', () => {
  it('goes on when the note is left: its row says so, the note too, and it is asked once', async () => {
    put('inbox_items', note('a'));
    put('inbox_items', note('b'));
    const inbox = await open('/inbox?item=a');
    try {
      await inbox.click(INBOX_COPY.structure);
      expect(isBusy(inbox.button(INBOX_COPY.structure))).toBe(true);
      await inbox.click(INBOX_COPY.back);
      expect(inbox.at.url).toBe('/inbox');
      expect(inbox.button('The note a').textContent).toContain(INBOX_COPY.reading);
      expect(inbox.button('The note b').textContent).not.toContain(INBOX_COPY.reading);
      // Opened again: still being read, and pressing once more asks nothing.
      await inbox.click('The note a');
      expect(isBusy(inbox.button(INBOX_COPY.structure))).toBe(true);
      await inbox.click(INBOX_COPY.structure);
      expect(live.asked.map((ask) => ask.text)).toEqual(['The note a']);
      await inbox.click(INBOX_COPY.back);
      await act(async () => live.asked[0]?.answer(PROPOSAL));
      await inbox.settle();
      expect(inbox.button('The note a').textContent).toContain(INBOX_COPY.ready);
      expect(inbox.text()).not.toContain(INBOX_COPY.reading);
      expect(stored('a')).toMatchObject({
        status: 'proposed',
        proposal_json: JSON.stringify(PROPOSAL),
      });
    } finally {
      await inbox.done();
    }
  });

  it('stopped is over at once: the note can be asked about, and the new read is its own', async () => {
    put('inbox_items', note('a'));
    live.holdSync = true; // the sync before it, up to 4 s
    const run = new AbortController();
    const end = readNote(note('a'), run.signal);
    const inbox = await open('/inbox?item=a');
    const isBusy = (): boolean =>
      inbox.button(INBOX_COPY.structure).getAttribute('aria-busy') === 'true';
    try {
      expect(isBusy()).toBe(true);
      await act(async () => run.abort()); // "Structure now", and Capture left at once
      expect(isBusy()).toBe(false);
      await inbox.click(INBOX_COPY.structure);
      expect(isBusy()).toBe(true);
      // The first one ends only now: it takes nothing from the second.
      await act(async () => live.syncs[0]?.());
      await inbox.settle();
      expect(await end).toEqual({ status: 'stopped' });
      expect(isBusy()).toBe(true);
      await act(async () => live.syncs[1]?.());
      await inbox.settle();
      expect(live.asked).toHaveLength(1);
      await act(async () => live.asked[0]?.answer(PROPOSAL));
      await inbox.settle();
      expect(stored('a').status).toBe('proposed');
    } finally {
      await inbox.done();
    }
  });

  it('that failed while away: the note says why when it is opened, until the next try', async () => {
    put('inbox_items', note('a'));
    const inbox = await open('/inbox?item=a');
    try {
      await inbox.click(INBOX_COPY.structure);
      await inbox.go('/');
      await act(async () => live.asked[0]?.fail(new Error('offline')));
      await inbox.go('/inbox');
      expect(inbox.text()).not.toContain(INBOX_COPY.reading);
      await inbox.click('The note a');
      expect(inbox.alert()).toContain(INBOX_COPY.aiFailed.title);
      await inbox.click(INBOX_COPY.structure);
      expect(inbox.alert()).toBeNull();
      expect(live.asked).toHaveLength(2);
      await act(async () => live.asked[1]?.answer(PROPOSAL));
      await inbox.settle();
      expect(inbox.text()).toContain('Two lines for the Knee Slide.');
    } finally {
      await inbox.done();
    }
  });

  it('for a note discarded meanwhile: it stays discarded, with the proposal for its return', async () => {
    put('inbox_items', note('a'));
    const inbox = await open('/inbox?item=a');
    try {
      await inbox.click(INBOX_COPY.structure);
      await inbox.click(INBOX_COPY.discard);
      expect(stored('a').status).toBe('discarded');
      await act(async () => live.asked[0]?.answer(PROPOSAL));
      await inbox.settle();
      expect(stored('a')).toMatchObject({
        status: 'discarded',
        proposal_json: JSON.stringify(PROPOSAL),
      });
      await act(async () => live.toasts.at(-1)?.onAction?.());
      await inbox.settle();
      expect(inbox.button('The note a').textContent).toContain(INBOX_COPY.ready);
    } finally {
      await inbox.done();
    }
  });

  it('for a note filed by hand meanwhile: nothing is written', async () => {
    put('inbox_items', note('a', { status: 'merged' }));
    await proposeInboxItem('a', '{}');
    expect(stored('a')).toMatchObject({ status: 'merged', proposal_json: null });
    expect(tables.outbox?.rows.size).toBe(0);
    put('inbox_items', note('b', { status: 'discarded' }));
    await proposeInboxItem('b', '{}');
    await restoreInboxItem('b');
    expect(stored('b').status).toBe('proposed');
    expect(writes).toBeGreaterThan(0);
  });
});

describe('a preview left half-checked', () => {
  const read = { status: 'proposed', proposal_json: JSON.stringify(PROPOSAL) } as const;
  const INCLUDE = INBOX_COPY.include('Knee Slide');

  it('keeps its answers, even through a discard and its Undo; another proposal starts over', async () => {
    put('inbox_items', note('a', read));
    const inbox = await open('/inbox?item=a');
    try {
      expect(inbox.button(INBOX_COPY.apply).textContent).toContain('Apply 2 changes');
      await inbox.click(INCLUDE);
      expect(inbox.button(INBOX_COPY.apply).textContent).toContain('Apply 1 change');
      await inbox.go('/technique/knee_slide');
      await inbox.go('/inbox?item=a');
      expect(inbox.button(INBOX_COPY.apply).textContent).toContain('Apply 1 change');
      expect(inbox.isOn(INCLUDE)).toBe(false);
      await inbox.click(INBOX_COPY.discard);
      await act(async () => live.toasts.at(-1)?.onAction?.());
      await inbox.click('The note a');
      expect(inbox.button(INBOX_COPY.apply).textContent).toContain('Apply 1 change');
      // Read again elsewhere: those answers were to another proposal.
      const other = JSON.stringify({ ...PROPOSAL, summary: 'Read again.' });
      put('inbox_items', note('a', { ...read, proposal_json: other }));
      await act(async () => refresh());
      await inbox.settle();
      expect(inbox.text()).toContain('Read again.');
      expect(inbox.button(INBOX_COPY.apply).textContent).toContain('Apply 2 changes');
      await inbox.go('/');
      await inbox.go('/inbox?item=a');
      expect(inbox.button(INBOX_COPY.apply).textContent).toContain('Apply 2 changes');
    } finally {
      await inbox.done();
    }
  });

  // Kept as it stood, it was never compared again with the cards: a note applied meanwhile
  // left a near-duplicate, and a card went under a deleted position (review 2026-12-30).
  it('is read again from the cards as they are when you come back', async () => {
    const one = (name: string, notesMd: string): Partial<InboxItemRow> => ({
      status: 'proposed',
      proposal_json: JSON.stringify({
        targets: [{ positionId: 'half_guard_top', entries: [{ action: 'new', name, notesMd }] }],
        summary: '',
      }),
    });
    put('inbox_items', note('a', one('Leg Drag', '- Pull the leg across')));
    put('inbox_items', note('b', one('Leg Drag Pass', '- Drag the leg over')));
    const inbox = await open('/inbox?item=a');
    const LEG_DRAG = INBOX_COPY.include('Leg Drag');
    try {
      await inbox.click(LEG_DRAG);
      await inbox.click(LEG_DRAG);
      await inbox.click(INBOX_COPY.back);
      await inbox.click('The note b');
      await inbox.click(INBOX_COPY.apply);
      expect(stored('b').status).toBe('merged');
      await inbox.go('/inbox?item=a');
      expect(inbox.text()).toContain('Same card as “Leg Drag Pass”?');
      // Its position deleted since: the card gets a live one, never a grave.
      await inbox.go('/library');
      const home = tables.positions?.rows.get('half_guard_top') as unknown as PositionRow;
      const gone: PositionRow = { ...home, deleted_at: T0 };
      put('positions', gone);
      const pass = [...(tables.techniques?.rows.values() ?? [])].find(
        (row) => row.name === 'Leg Drag Pass',
      ) as unknown as TechniqueRow;
      const goneToo: TechniqueRow = { ...pass, deleted_at: T0 };
      put('techniques', goneToo);
      await act(async () => refresh());
      await inbox.go('/inbox?item=a');
      await inbox.click(INBOX_COPY.apply);
      const made = [...(tables.techniques?.rows.values() ?? [])].find(
        (row) => row.name === 'Leg Drag',
      );
      expect(tables.positions?.rows.get(String(made?.position_id))?.deleted_at).toBeNull();
    } finally {
      await inbox.done();
      dropAnswers('b');
    }
  });

  it('applied once the Inbox is left: written, and nobody is taken back to it', async () => {
    put('inbox_items', note('a', read));
    const inbox = await open('/inbox?item=a');
    try {
      live.holdSync = true;
      await inbox.click(INBOX_COPY.apply);
      await inbox.go('/review');
      expect(inbox.at.url).toBe('/review');
      await act(async () => live.syncs[0]?.());
      await inbox.settle();
      expect(stored('a').status).toBe('merged');
      expect(tables.techniques?.rows.get('knee_slide')?.notes_md).toContain('- Pin the hip');
      expect(inbox.at.url).toBe('/review');
      expect(inbox.text()).toBe('Another screen');
    } finally {
      await inbox.done();
    }
  });

  it('applied as you leave, the address gone and the screen still here: nor then', async () => {
    put('inbox_items', note('a', read));
    const inbox = await open('/inbox?item=a');
    try {
      live.holdSync = true;
      await inbox.click(INBOX_COPY.apply);
      // The router moves the address at once, and the screen in a transition.
      Object.assign(globalThis.window.location, { pathname: '/', search: '' });
      await act(async () => live.syncs[0]?.());
      await inbox.settle();
      expect(stored('a').status).toBe('merged');
      expect(inbox.at.url).toBe('/inbox?item=a');
    } finally {
      await inbox.done();
    }
  });

  it('applied from the page: back to the list, as before', async () => {
    put('inbox_items', note('a', read));
    const inbox = await open('/inbox?item=a');
    try {
      await inbox.click(INBOX_COPY.apply);
      expect(stored('a').status).toBe('merged');
      expect(inbox.at.url).toBe('/inbox');
    } finally {
      await inbox.done();
    }
  });
});

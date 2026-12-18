/**
 * "Find duplicates" live (SPEC §7 Library): the real sheet (DeckCheckRun)
 * over the memory mirror, with the real check, merges and undos. Stubbed:
 * the Sheet chrome, the live query (re-read on every settle), the network,
 * the sync, haptics and the wall clock. What the owner sees after an Undo:
 * a partial undo says what the card kept; an undo that first undid a later
 * merge of the same card (a chain) turns that merge back too, and says so.
 */
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDbForTesting } from '../src/app/db/dexie';
import { DECK_COPY } from '../src/app/screens/dedup/deckCopy';
import {
  forgetUndoneForTesting,
  RECENT_MERGES_KEY,
  type RecentMerge,
} from '../src/app/screens/dedup/deckMemory';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { planCardMerge, snapshotOf, type CardMergeInput } from '../src/shared/cardMerge';
import type { SrsStateRow, TechniqueRow } from '../src/shared/types';
import { card, DECK_POSITIONS } from './helpers/dedupDeck';
import { FakeElement, installFakeDom, reactProps } from './helpers/fakeDom';
import { memorySyncDb } from './helpers/memorySyncDb';

const live = vi.hoisted(() => ({ version: 0, listeners: new Set<() => void>() }));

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
vi.mock('../src/app/ui/kit/Sheet', () => ({
  Sheet: (props: { open: boolean; header?: unknown; children?: unknown }) =>
    props.open ? (
      <div>
        {props.header as never}
        {props.children as never}
      </div>
    ) : null,
}));
/** Whether the check's sync finished (`syncCompleted`); false: nothing is merged for the user. */
const sync = vi.hoisted(() => ({ completed: true }));
vi.mock('../src/app/sync/syncBeforeAi', () => ({
  syncBeforeAi: async () => undefined,
  syncCompleted: async () => sync.completed,
}));
vi.mock('../src/app/screens/settings/settingsStore', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getAiEnabled: () => false,
}));
vi.mock('../src/app/screens/dedup/deckApi', () => ({
  apiAiDedupDeck: async () => ({ verdicts: [] }),
  apiPatchKeepPairs: async () => [],
  keptPairsForCheck: async () => [],
}));
vi.mock('../src/app/pwa/haptics', () => ({ haptic: () => undefined }));
vi.mock('../src/app/ui/useWallClock', () => ({
  useWallClock: () => new Date('2026-10-20T12:00:00.000Z'),
}));

const QUIET: SyncEngine = {
  triggerSync: () => undefined,
  syncNow: () => Promise.resolve(),
  bootstrap: () => Promise.resolve(),
  signIn: () => Promise.resolve('resumed' as const),
  discardFailed: () => Promise.resolve(),
  noteLocalMutation: () => undefined,
  getStatus: () => ({ state: 'idle', pending: 0, deadLettered: 0 }),
  subscribe: () => () => undefined,
  start: () => undefined,
  stop: () => undefined,
};

let store: Map<string, string>;
const focused: string[] = [];

beforeEach(() => {
  forgetUndoneForTesting();
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
  vi.stubGlobal(
    'requestAnimationFrame',
    (cb: () => void) => setTimeout(cb, 1) as unknown as number,
  );
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => clearTimeout(handle));
  vi.stubGlobal('HTMLElement', FakeElement);
  (FakeElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () =>
    undefined;
  FakeElement.prototype.focus = function focus(this: FakeElement) {
    focused.push(this.getAttribute('id') ?? this.localName);
  };
  focused.length = 0;
});

afterEach(() => {
  sync.completed = true;
  vi.unstubAllGlobals();
  setDbForTesting(null);
  setSyncEngineForTesting(null);
});

/** Let effects, writes and the live query catch up (each pass re-reads the rows). */
async function settle(ms = 60): Promise<void> {
  for (let pass = 0; pass < 6; pass += 1) {
    await act(async () => {
      live.version += 1;
      for (const listener of live.listeners) listener();
      await new Promise((resolve) => setTimeout(resolve, ms / 6));
    });
  }
}

type Tables = ReturnType<typeof memorySyncDb>['tables'];

async function mount(seed: (tables: Tables) => Promise<void>) {
  const { db, tables } = memorySyncDb();
  // The sheet's review counts read `where('technique_id').anyOf(ids)`.
  const reviews = tables.review_log;
  if (reviews === undefined) throw new Error('no review_log');
  const where = reviews.where.bind(reviews);
  (reviews as unknown as { where: unknown }).where = (field: string) => ({
    ...where(field),
    anyOf: (values: string[]) => ({
      toArray: async () =>
        ((await reviews.toArray()) as Record<string, unknown>[]).filter((row) =>
          values.includes(String(row[field])),
        ),
    }),
  });
  setDbForTesting(db);
  setSyncEngineForTesting(QUIET);
  await tables.positions?.bulkPut(DECK_POSITIONS as unknown as Record<string, unknown>[]);
  await seed(tables);
  const dom = installFakeDom();
  const { createRoot } = await import('react-dom/client');
  const { DeckCheckSheet } = await import('../src/app/screens/dedup/DeckCheckSheet');
  const container = dom.document.createElement('div');
  (
    dom.document as unknown as { getElementById: (id: string) => FakeElement | null }
  ).getElementById = (id) =>
    [...container.walk()].find((el) => el.getAttribute('id') === id) ?? null;
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(<DeckCheckSheet open onClose={() => undefined} />);
  });
  await settle(120);
  return {
    text: (): string => container.textContent.replace(/\s+/g, ' '),
    status: (): string =>
      [...container.walk()]
        .filter((el) => el.getAttribute('role') === 'status')
        .map((el) => el.textContent)
        .join(' '),
    buttons: (label: string): FakeElement[] =>
      [...container.walk()].filter(
        (el) => el.localName === 'button' && el.textContent.trim() === label,
      ),
    click: async (el: FakeElement): Promise<void> => {
      await act(async () => {
        (reactProps(el)['onClick'] as () => void)();
      });
      await settle(150);
    },
    row: async (id: string) => (await tables.techniques?.get(id)) as unknown as TechniqueRow,
    /** Close the sheet and open it again: a new check over the same rows. */
    reopen: async (): Promise<void> => {
      await act(async () => {
        root.render(<DeckCheckSheet open={false} onClose={() => undefined} />);
      });
      await act(async () => {
        root.render(<DeckCheckSheet open onClose={() => undefined} />);
      });
      await settle(120);
    },
    tables,
    unmount: async () => {
      await act(async () => root.unmount());
      dom.uninstall();
    },
  };
}

function srs(id: string, repetitions: number): SrsStateRow {
  return {
    technique_id: id,
    ease_factor: 2.5,
    interval_days: repetitions * 3,
    repetitions,
    next_review: '2026-10-20T10:00:00.000Z',
    last_review: '2026-10-19T10:00:00.000Z',
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: '2026-10-19T10:00:00.000Z',
  };
}

/** A merge made in an earlier opening: its rows as the merge left them, and its memory. */
function earlierMerge(survivor: TechniqueRow, absorbed: TechniqueRow, at: string) {
  const input: CardMergeInput = {
    survivor,
    absorbed,
    survivorTags: [],
    absorbedTags: [],
    absorbedMedia: [],
    survivorMedia: [],
    positions: DECK_POSITIONS,
    now: at,
  };
  const plan = planCardMerge(input);
  const snapshot = snapshotOf(input, plan);
  const remembered: RecentMerge = {
    snapshot,
    survivorName: survivor.name,
    absorbedName: absorbed.name,
    undone: false,
  };
  return {
    survivorAfter: { ...survivor, ...plan.survivor } as TechniqueRow,
    absorbedAfter: { ...absorbed, ...plan.absorbed } as TechniqueRow,
    remembered,
  };
}

describe('the deck check sheet, live', () => {
  it('"Recently merged" Undo after the merged lines were edited: both back, and it says what stayed', async () => {
    const a = card('a', 'mount', 'Clock Choke', 'submission', null, null, '- A own line');
    const b = card('b', 'mount', 'Collar Clock', 'submission', null, null, '- B only line');
    const merge = earlierMerge(a, b, '2026-10-19T09:00:00.000Z');
    store.set(RECENT_MERGES_KEY, JSON.stringify([merge.remembered]));
    const ui = await mount(async (tables) => {
      await tables.techniques?.bulkPut([
        {
          ...merge.survivorAfter,
          // Edited this morning, inside the merged lines.
          notes_md: merge.survivorAfter.notes_md.replace('- B only line', '- B only line, refined'),
          updated_at: '2026-10-20T08:00:00.000Z',
        },
        merge.absorbedAfter,
      ] as unknown as Record<string, unknown>[]);
    });
    try {
      const undo = ui.buttons('Undo')[0];
      if (undo === undefined) throw new Error(`no Undo: ${ui.text()}`);
      await ui.click(undo);
      expect((await ui.row('b')).deleted_at).toBeNull();
      expect((await ui.row('a')).notes_md).toContain('B only line, refined');
      const words = ui.text();
      expect(words).toContain(DECK_COPY.recentUndone);
      expect(words).toContain(DECK_COPY.backPartial('Clock Choke'));
    } finally {
      await ui.unmount();
    }
  });

  it('Undo of a merge made for you: the pair turns back into its question, focused', async () => {
    const ui = await mount(async (tables) => {
      await tables.techniques?.bulkPut([
        card('a', 'mount', 'Clock Choke', 'submission', null, null, '- a1'),
        card('b', 'mount', 'clock choke', 'submission', null, null, '- b1'),
        card('c', 'mount', 'CLOCK CHOKE', 'submission', null, null, '- c1'),
      ] as unknown as Record<string, unknown>[]);
      await tables.srs_state?.bulkPut([srs('c', 5)] as unknown as Record<string, unknown>[]);
    });
    try {
      // One group: both repeats went into "c", the best-reviewed card.
      expect(ui.text()).toContain('“Clock Choke” went into “CLOCK CHOKE”');
      expect(ui.text()).toContain('“clock choke” went into “CLOCK CHOKE”');
      const undos = ui.buttons('Undo');
      expect(undos).toHaveLength(2);
      focused.length = 0;
      await ui.click(undos[0] as FakeElement);
      expect((await ui.row('a')).deleted_at).toBeNull();
      expect(ui.text()).toContain('Are “CLOCK CHOKE” and “Clock Choke” the same card?');
      // Another card went into the same card after it: it keeps what this merge added.
      expect(ui.text()).toContain(DECK_COPY.backShared('CLOCK CHOKE'));
      expect(focused.some((id) => id.includes('-pair-'))).toBe(true);
    } finally {
      await ui.unmount();
    }
  });

  it('the sync did not finish: nothing is merged for the user, every repeat is asked (owner, 2026-10-30)', async () => {
    // A merge over a mirror the other device has moved past would overwrite
    // its newer edit of the absorbed card (max review run 3, DeckCheckSheet.tsx:725).
    sync.completed = false;
    const ui = await mount(async (tables) => {
      await tables.techniques?.bulkPut([
        card('a', 'mount', 'Clock Choke', 'submission', null, null, '- a1'),
        card('b', 'mount', 'clock choke', 'submission', null, null, '- b1'),
      ] as unknown as Record<string, unknown>[]);
    });
    try {
      expect(ui.text()).not.toContain('went into');
      expect(ui.text()).toContain('Are “');
      expect(ui.text()).toContain(DECK_COPY.notSynced);
      expect((await ui.row('a')).deleted_at).toBeNull();
      expect((await ui.row('b')).deleted_at).toBeNull();
      expect(await ui.tables.outbox?.toArray()).toEqual([]);
    } finally {
      await ui.unmount();
    }
  });

  it('Undo of an earlier merge whose card was merged on since: the later merge turns back first', async () => {
    // Earlier: "Collar Clock" (b) went into "Clock Choke" (a). Now "a" is an exact repeat of "c".
    const a = card('a', 'mount', 'Clock Choke', 'submission', null, null, '- a1');
    const b = card('b', 'mount', 'Collar Clock', 'submission', null, null, '- b1');
    const c = card('c', 'mount', 'clock choke', 'submission', null, null, '- c1');
    const merge = earlierMerge(a, b, '2026-10-19T09:00:00.000Z');
    store.set(RECENT_MERGES_KEY, JSON.stringify([merge.remembered]));
    const ui = await mount(async (tables) => {
      await tables.techniques?.bulkPut([
        merge.survivorAfter,
        merge.absorbedAfter,
        c,
      ] as unknown as Record<string, unknown>[]);
      await tables.srs_state?.bulkPut([srs('c', 5)] as unknown as Record<string, unknown>[]);
    });
    try {
      expect(ui.text()).toContain('“Clock Choke” went into “clock choke”');
      // The last Undo is the "Recently merged" row's.
      const undo = ui.buttons('Undo').at(-1);
      if (undo === undefined) throw new Error('no Undo');
      await ui.click(undo);
      for (const row of [a, b, c]) {
        const now = await ui.row(row.id);
        expect(now.deleted_at, row.id).toBeNull();
        expect(now.notes_md, row.id).toBe(row.notes_md);
      }
      expect(ui.text()).toContain('Are “clock choke” and “Clock Choke” the same card?');
      expect(ui.status()).toContain(DECK_COPY.alsoUndone(1));
      expect(ui.buttons('Undo')).toHaveLength(0);
    } finally {
      await ui.unmount();
    }
  });

  it('Undo after the card it went into was deleted elsewhere: the item says what came back', async () => {
    const ui = await mount(async (tables) => {
      await tables.techniques?.bulkPut([
        card('s', 'mount', 'Clock Choke', 'submission', null, null, '- s1'),
        card('x', 'mount', 'clock choke', 'submission', null, null, '- x1'),
      ] as unknown as Record<string, unknown>[]);
      await tables.srs_state?.bulkPut([srs('s', 5)] as unknown as Record<string, unknown>[]);
    });
    try {
      expect(ui.text()).toContain('“clock choke” went into “Clock Choke”');
      // The other device deleted "Clock Choke"; a sync brought the tombstone.
      const s = await ui.row('s');
      await ui.tables.techniques?.put({
        ...s,
        deleted_at: '2026-10-20T12:01:00.000Z',
        updated_at: '2026-10-20T12:01:00.000Z',
      } as unknown as Record<string, unknown>);
      await settle(120);
      const undo = ui.buttons('Undo')[0];
      if (undo === undefined) throw new Error(`no Undo: ${ui.text()}`);
      focused.length = 0;
      await ui.click(undo);
      expect((await ui.row('x')).deleted_at).toBeNull();
      expect(ui.text()).toContain(DECK_COPY.backGone('clock choke', 'Clock Choke'));
      expect(ui.text()).not.toContain(DECK_COPY.noDuplicatesTitle);
      expect(focused.some((id) => id.includes('-pair-'))).toBe(true);
    } finally {
      await ui.unmount();
    }
  });

  it('storage blocked: a merge undone here is asked on the next check, not merged again', async () => {
    const blocked = (): never => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
    const ui = await mount(async (tables) => {
      await tables.techniques?.bulkPut([
        card('s', 'mount', 'Clock Choke', 'submission', null, null, '- s1'),
        card('x', 'mount', 'clock choke', 'submission', null, null, '- x1'),
      ] as unknown as Record<string, unknown>[]);
      await tables.srs_state?.bulkPut([srs('s', 5)] as unknown as Record<string, unknown>[]);
    });
    try {
      const undo = ui.buttons('Undo')[0];
      if (undo === undefined) throw new Error(`no Undo: ${ui.text()}`);
      await ui.click(undo);
      expect((await ui.row('x')).deleted_at).toBeNull();
      await ui.reopen();
      expect((await ui.row('x')).deleted_at).toBeNull();
      expect(ui.text()).toContain('Are “Clock Choke” and “clock choke” the same card?');
    } finally {
      await ui.unmount();
    }
  });
});

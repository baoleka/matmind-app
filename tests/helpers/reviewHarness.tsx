/**
 * A LIVE Review screen for the node suite (no jsdom, no IndexedDB): the real
 * `ReviewScreen`, the real repo (`recordReview`, `loadReviewCards`) and the
 * real router, over an in-memory database. The test file mocks two modules
 * with the stand-ins below:
 *
 * - `dexie-react-hooks` → `useLiveQueryStandIn`: like Dexie's live query, it
 *   keeps returning the last result while it re-queries, and every query
 *   re-runs after a write commits. `holdLiveReads()` keeps them from
 *   re-running until `releaseLiveReads()` — a live read that lags a
 *   transaction that just committed.
 * - `motion/react` → `motionStandIn`: plain elements, nothing animates.
 *
 * Mount with `mountReview(url)` inside fake timers (`vi.useFakeTimers()` and
 * `vi.setSystemTime`): the wall clock runs on them.
 */
import {
  act,
  createElement,
  forwardRef,
  Fragment,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { Root } from 'react-dom/client';
import {
  MemoryRouter,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
  type Location,
  type NavigateOptions,
  type To,
} from 'react-router';
import { vi } from 'vitest';
import { setDbForTesting, type MatMindDb, type OutboxRecord } from '../../src/app/db/dexie';
import { setSyncEngineForTesting, type SyncEngine } from '../../src/app/sync/engine';
import type {
  PositionRow,
  RehearsalLogRow,
  ReviewLogRow,
  SrsStateRow,
  TechniqueRow,
  WeeklyThemeRow,
} from '../../src/shared/types';
import {
  fireListeners,
  installFakeDom,
  reactProps,
  recordListeners,
  type FakeElement,
} from './fakeDom';

// ─── The live-query stand-in ─────────────────────────────────────────────────

const bus = {
  version: 0,
  listeners: new Set<() => void>(),
  held: false,
  missed: false,
};

/** A write committed: every live query re-runs (unless the reads are held). */
function commit(): void {
  if (bus.held) {
    bus.missed = true;
    return;
  }
  bus.version += 1;
  for (const listener of [...bus.listeners]) listener();
}

/** Live queries keep their last result until `releaseLiveReads()`. */
export function holdLiveReads(): void {
  bus.held = true;
}

/** Live queries catch up with every write held back. */
export function releaseLiveReads(): void {
  bus.held = false;
  if (bus.missed) {
    bus.missed = false;
    commit();
  }
}

function subscribeBus(listener: () => void): () => void {
  bus.listeners.add(listener);
  return () => bus.listeners.delete(listener);
}

/** dexie-react-hooks' `useLiveQuery`, re-run on every committed write. */
export function useLiveQueryStandIn<T>(
  querier: () => Promise<T> | T,
  deps: readonly unknown[] = [],
): T | undefined {
  const version = useSyncExternalStore(subscribeBus, () => bus.version);
  const [result, setResult] = useState<{ value: T } | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void Promise.resolve()
      .then(querier)
      .then((value) => {
        if (!cancelled) setResult({ value });
      });
    return () => {
      cancelled = true;
    };
    // The querier's own deps, like Dexie's, plus the write counter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);
  return result?.value;
}

// ─── The motion stand-in ─────────────────────────────────────────────────────

const MOTION_ONLY = new Set([
  'initial',
  'animate',
  'exit',
  'transition',
  'variants',
  'custom',
  'layout',
  'layoutId',
  'whileTap',
  'whileHover',
  'whileFocus',
  'drag',
  'dragControls',
  'dragListener',
  'dragConstraints',
  'dragElastic',
  'dragMomentum',
  'onDragStart',
  'onDrag',
  'onDragEnd',
  'onAnimationStart',
  'onAnimationComplete',
]);

const motionTags = new Map<string, unknown>();

/** `motion/react` as plain elements: `motion.div` is a <div>, nothing animates. */
export function motionStandIn(): Record<string, unknown> {
  const motion = new Proxy(
    {},
    {
      get(_target, tag: string) {
        let component = motionTags.get(tag);
        if (component === undefined) {
          component = forwardRef<unknown, Record<string, unknown>>(
            function MotionStandIn(props, ref) {
              const plain = Object.fromEntries(
                Object.entries(props).filter(([name]) => !MOTION_ONLY.has(name)),
              );
              return createElement(tag, { ...plain, ref });
            },
          );
          motionTags.set(tag, component);
        }
        return component;
      },
    },
  );
  const passThrough = ({ children }: { children?: ReactNode }): ReactNode =>
    createElement(Fragment, null, children);
  return {
    motion,
    AnimatePresence: passThrough,
    MotionConfig: passThrough,
    useReducedMotionConfig: () => true,
    useIsPresent: () => true,
    usePresence: () => [true, null],
    useDragControls: () => ({ start: () => undefined }),
    useMotionValue: (value: unknown) => ({
      get: () => value,
      set: () => undefined,
      on: () => () => undefined,
    }),
    useTransform: (_value: unknown, transform: unknown) => transform,
    animate: () => ({ stop: () => undefined, then: (done: () => void) => done() }),
  };
}

// ─── The in-memory database ──────────────────────────────────────────────────

interface MemTable<R> {
  name: string;
  rows: Map<string, R>;
  toArray(): Promise<R[]>;
  get(key: string): Promise<R | undefined>;
  put(row: R): Promise<void>;
  where(field: keyof R & string): {
    equals(value: unknown): { toArray(): Promise<R[]> };
    aboveOrEqual(value: string): { toArray(): Promise<R[]> };
  };
}

export interface ReviewDbSeed {
  positions: readonly PositionRow[];
  techniques: readonly TechniqueRow[];
  srs?: readonly SrsStateRow[];
  reviews?: readonly ReviewLogRow[];
  themes?: readonly WeeklyThemeRow[];
}

export interface ReviewDb {
  positions: MemTable<PositionRow>;
  techniques: MemTable<TechniqueRow>;
  srs_state: MemTable<SrsStateRow>;
  review_log: MemTable<ReviewLogRow>;
  weekly_themes: MemTable<WeeklyThemeRow>;
  rehearsal_log: MemTable<RehearsalLogRow>;
  outbox: MemTable<OutboxRecord>;
  /** A write from elsewhere (another device's pull, another tab): committed at once. */
  write(apply: (db: ReviewDb) => void): Promise<void>;
}

/** No sync here: a mutation's ping goes nowhere. */
const QUIET_ENGINE: SyncEngine = {
  triggerSync: () => undefined,
  syncNow: () => Promise.resolve(),
  bootstrap: () => Promise.resolve(),
  signIn: () => Promise.resolve('resumed' as const),
  discardFailed: () => Promise.resolve(),
  noteLocalMutation: () => undefined,
  getStatus: () => {
    throw new Error('getStatus is not used here');
  },
  subscribe: () => () => undefined,
  start: () => undefined,
  stop: () => undefined,
};

/** The tables the Review screen, the repo and the summary's hooks read; installed as the db. */
export function installReviewDb(seed: ReviewDbSeed): ReviewDb {
  let depth = 0;
  let dirty = false;
  const changed = (): void => {
    if (depth > 0) dirty = true;
    else commit();
  };
  function table<R>(name: string, keyOf: (row: R) => string, rows: readonly R[]): MemTable<R> {
    const map = new Map(rows.map((row) => [keyOf(row), structuredClone(row)]));
    const all = (): R[] => [...map.values()].map((row) => structuredClone(row));
    return {
      name,
      rows: map,
      toArray: async () => all(),
      get: async (key) => {
        const row = map.get(key);
        return row === undefined ? undefined : structuredClone(row);
      },
      put: async (row) => {
        map.set(keyOf(row), structuredClone(row));
        changed();
      },
      where: (field) => ({
        equals: (value) => ({ toArray: async () => all().filter((row) => row[field] === value) }),
        aboveOrEqual: (value) => ({
          toArray: async () => all().filter((row) => String(row[field]) >= value),
        }),
      }),
    };
  }
  const db = {
    positions: table<PositionRow>('positions', (row) => row.id, seed.positions),
    techniques: table<TechniqueRow>('techniques', (row) => row.id, seed.techniques),
    srs_state: table<SrsStateRow>('srs_state', (row) => row.technique_id, seed.srs ?? []),
    review_log: table<ReviewLogRow>('review_log', (row) => row.id, seed.reviews ?? []),
    weekly_themes: table<WeeklyThemeRow>(
      'weekly_themes',
      (row) => row.week_start,
      seed.themes ?? [],
    ),
    rehearsal_log: table<RehearsalLogRow>('rehearsal_log', (row) => row.id, []),
    outbox: table<OutboxRecord>('outbox', (row) => row.opId, []),
    // A write's notifications land once its transaction is over (a commit).
    transaction: async (_mode: string, _tables: unknown, fn: () => Promise<void>) => {
      depth += 1;
      try {
        await fn();
      } finally {
        depth -= 1;
        if (depth === 0 && dirty) {
          dirty = false;
          commit();
        }
      }
    },
    write: async (apply: (target: ReviewDb) => void) => {
      apply(db as unknown as ReviewDb);
      commit();
    },
  };
  setDbForTesting(db as unknown as MatMindDb);
  setSyncEngineForTesting(QUIET_ENGINE);
  return db as unknown as ReviewDb;
}

// ─── The mounted screen ──────────────────────────────────────────────────────

/** The router as the test drives it: where it is, and the ways to move. */
interface RouterHandle {
  location: Location;
  navigate: (to: To | number, options?: NavigateOptions) => void;
}

function RouterProbe({ onRouter }: { onRouter: (handle: RouterHandle) => void }) {
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    onRouter({
      location,
      navigate: (to, options) => {
        if (typeof to === 'number') void navigate(to);
        else void navigate(to, options);
      },
    });
  });
  // The tab bar's Review tab: the real NavLink (same URL → a replace).
  return createElement(NavLink, { to: '/review', className: 'probe-review-tab' }, 'Review');
}

export interface MountedReview {
  container: FakeElement;
  /** The URL query the router is on (`?all=1`, '' for none). */
  search(): string;
  /** The router's current location key (a new one per navigation). */
  locationKey(): string;
  /** Everything the screen shows, as text. */
  text(): string;
  /** A push (or, with `{ replace: true }`, a replace) to `to`; a number goes back or forward. */
  go(to: To | number, options?: NavigateOptions): Promise<void>;
  /** A tap on the tab bar's Review tab (a NavLink to /review). */
  tapReviewTab(): Promise<void>;
  /** The first button whose text holds `label`; throws when there is none. */
  button(label: string): FakeElement;
  /** Whether a button whose text holds `label` is on show. */
  hasButton(label: string): boolean;
  /** Taps an element's React `onClick`. */
  tap(el: FakeElement): Promise<void>;
  /** The Mix chip's pressed state (the summary's or the empty states'). */
  mixChip(): boolean;
  /** Reveals the card on show and grades it `quality`. */
  grade(quality: number): Promise<void>;
  /** Fires the window's recorded listeners of `type` (a pointerdown, a focus…). */
  fireWindow(type: string): Promise<void>;
  /** Lets pending promises and the live queries settle. */
  settle(): Promise<void>;
  /** Advances the fake timers (the wall clock's), then settles. */
  advance(ms: number): Promise<void>;
  unmount(): Promise<void>;
}

const CLICK = {
  button: 0,
  metaKey: false,
  altKey: false,
  ctrlKey: false,
  shiftKey: false,
  defaultPrevented: false,
  preventDefault(): void {
    CLICK.defaultPrevented = true;
  },
  stopPropagation: () => undefined,
};

function allButtons(root: FakeElement): FakeElement[] {
  return [...root.walk()].filter((el) => el.localName === 'button' || el.localName === 'a');
}

/**
 * Mounts the real ReviewScreen at `url` (inside a MemoryRouter, with a home
 * route for "Done") over the database `installReviewDb` installed.
 */
export async function mountReview(
  ReviewScreen: () => ReactNode,
  url: string,
  /** The shell's always-mounted tab bar, rendered beside the screen (it shares the clock). */
  TabBar?: () => ReactNode,
): Promise<MountedReview> {
  const dom = installFakeDom();
  const g = globalThis as Record<string, unknown>;
  const savedNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  // Offline: the card offers "Reveal" (the AI check needs the network).
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: false },
  });
  Object.assign(g.window as object, {
    setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    navigator: { onLine: false },
  });
  Object.assign(dom.document, { visibilityState: 'visible' });
  const windowListeners = recordListeners(g.window as object);
  let handle: RouterHandle = {
    location: { pathname: '', search: '', hash: '', state: null, key: '' },
    navigate: () => undefined,
  };
  const onRouter = (next: RouterHandle): void => {
    handle = next;
  };
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root: Root = createRoot(container as unknown as Element);
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  };
  await act(async () => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [url] },
        createElement(
          Routes,
          null,
          createElement(Route, {
            path: '/review',
            element: createElement(
              Fragment,
              null,
              createElement(ReviewScreen),
              createElement(RouterProbe, { onRouter }),
              TabBar === undefined ? null : createElement(TabBar),
            ),
          }),
          createElement(Route, {
            path: '/',
            element: createElement('p', null, 'home'),
          }),
        ),
      ),
    );
  });
  await settle();
  const button = (label: string): FakeElement => {
    // By its words, or by its name (a switch holds no words: its row does).
    const found = allButtons(container).find(
      (el) => el.textContent.includes(label) || el.getAttribute('aria-label') === label,
    );
    if (found === undefined) {
      throw new Error(`no button "${label}" in: ${container.textContent}`);
    }
    return found;
  };
  const tap = async (el: FakeElement): Promise<void> => {
    CLICK.defaultPrevented = false;
    await act(async () => {
      (reactProps(el).onClick as (event: unknown) => void)(CLICK);
    });
    await settle();
  };
  return {
    container,
    search: () => handle.location.search,
    locationKey: () => handle.location.key,
    text: () => container.textContent,
    go: async (to, options) => {
      await act(async () => {
        handle.navigate(to, options);
      });
      await settle();
    },
    tapReviewTab: async () => {
      const tab = [...container.walk()].find((el) =>
        (el.getAttribute('class') ?? '').includes('probe-review-tab'),
      );
      if (tab === undefined) throw new Error('no Review tab');
      await tap(tab);
    },
    button,
    hasButton: (label) => allButtons(container).some((el) => el.textContent.includes(label)),
    tap,
    mixChip: () => button('Mix positions').getAttribute('aria-checked') === 'true',
    grade: async (quality) => {
      await tap(button('Reveal'));
      const gradeButton = allButtons(container).find(
        (el) => el.getAttribute('data-q') === String(quality),
      );
      if (gradeButton === undefined) throw new Error(`no grade ${quality}`);
      await tap(gradeButton);
    },
    fireWindow: async (type) => {
      await act(async () => {
        fireListeners(windowListeners, type);
      });
      await settle();
    },
    settle,
    advance: async (ms) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
      await settle();
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      if (savedNavigator !== undefined)
        Object.defineProperty(globalThis, 'navigator', savedNavigator);
      else Reflect.deleteProperty(globalThis, 'navigator');
      setDbForTesting(null);
      setSyncEngineForTesting(null);
      bus.held = false;
      bus.missed = false;
      dom.uninstall();
    },
  };
}

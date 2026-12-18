/**
 * Live queries that show due-ness follow the wall clock (max review run 1,
 * repo.ts:868): `usePositionList`, `useTechnique`, `useDueTechniques`,
 * `usePositionDetail`, `useRehearseSuggestion` and `useFocusAreas` read their
 * instant from the screen's `useWallClock` as a query dependency. They used
 * to read the clock inside the query: nothing in its read-set changes when a
 * card comes due, so the Library kept "0 due" past 18:00 until some row
 * changed — and Quick-nav's Tonight kept its theme areas' "0 due" beside a
 * drill that followed the clock (B4 review round 1, todayHooks.ts:84).
 *
 * LIVE on the fake DOM, with a stand-in `useLiveQuery` that re-runs its
 * querier when its dependencies change (as dexie-react-hooks does).
 */
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { setDbForTesting } from '../src/app/db/dexie';
import { usePositionList } from '../src/app/db/repo';
import { useFocusAreas } from '../src/app/screens/today/todayHooks';
import type { SrsStateRow } from '../src/shared/types';
import { installFakeDom } from './helpers/fakeDom';
import { memorySyncDb } from './helpers/memorySyncDb';

vi.mock('dexie-react-hooks', async () => {
  const React = await import('react');
  return {
    useLiveQuery: (querier: () => unknown, deps: unknown[] = []) => {
      const [value, setValue] = React.useState<unknown>(undefined);
      React.useEffect(() => {
        let alive = true;
        void Promise.resolve(querier()).then((next) => {
          if (alive) setValue(next);
        });
        return () => {
          alive = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller's own deps, as dexie-react-hooks
      }, deps);
      return value;
    },
  };
});

const BEFORE = '2026-10-30T16:55:00.000Z'; // 17:55 in Paris
const AFTER = '2026-10-30T17:00:00.000Z'; // 18:00, when the card comes due

afterEach(() => {
  setDbForTesting(null);
  vi.useRealTimers();
});

function LibraryProbe({ now }: { now: string }) {
  const list = usePositionList(now);
  const entry = list?.find((row) => row.position.id === 'half_guard_top');
  return <p>{entry === undefined ? 'loading' : `${entry.dueCount} due`}</p>;
}

function TonightProbe({ now }: { now: string }) {
  const area = useFocusAreas(now)?.find((row) => row.positionId === 'half_guard_top');
  return <p>{area === undefined ? 'loading' : `${area.dueCount} due`}</p>;
}

it('the Library’s due count moves when the clock passes a card’s due time, no row changing', async () => {
  expect(await acrossTheClock(LibraryProbe)).toEqual(['0 due', '1 due']);
});

it('Quick-nav Tonight’s theme areas move with it too', async () => {
  // The device clock stays at 17:55: only the shared clock passed in moves.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(BEFORE));
  expect(await acrossTheClock(TonightProbe)).toEqual(['0 due', '1 due']);
});

/** What the probe shows at 17:55, then at 18:00 — the shared clock moving, no row changing. */
async function acrossTheClock(
  Probe: (props: { now: string }) => React.JSX.Element,
): Promise<[string, string]> {
  const { db, tables } = memorySyncDb();
  tables.positions?.rows.set('half_guard_top', {
    id: 'half_guard_top',
    name: 'Half Guard Top',
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: 0,
    created_at: BEFORE,
    updated_at: BEFORE,
    deleted_at: null,
  });
  tables.techniques?.rows.set('knee_cut', {
    id: 'knee_cut',
    position_id: 'half_guard_top',
    name: 'Knee Cut',
    type: 'pass',
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '- Cut',
    sort_order: 0,
    created_at: BEFORE,
    updated_at: BEFORE,
    deleted_at: null,
  });
  const srs: SrsStateRow = {
    technique_id: 'knee_cut',
    ease_factor: 2.5,
    interval_days: 1,
    repetitions: 1,
    next_review: AFTER,
    last_review: '2026-10-29T17:00:00.000Z',
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: '2026-10-29T17:00:00.000Z',
  };
  tables.srs_state?.rows.set('knee_cut', srs as unknown as Record<string, unknown>);
  // This week's theme (Monday 2026-10-26): Quick-nav's Tonight lists it.
  tables.weekly_themes?.rows.set('2026-10-26', {
    week_start: '2026-10-26',
    position_ids: '["half_guard_top"]',
    updated_at: BEFORE,
  });
  setDbForTesting(db);
  const dom = installFakeDom();
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  const settle = (): Promise<void> =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  try {
    await act(async () => {
      root.render(<Probe now={BEFORE} />);
    });
    await settle();
    const before = container.textContent;
    // The shared clock moves, nothing else: the tab badge's wake when a theme
    // card comes due at 18:00 (any other card waits for a refocus or the
    // hourly refresh).
    await act(async () => {
      root.render(<Probe now={AFTER} />);
    });
    await settle();
    return [before, container.textContent];
  } finally {
    act(() => root.unmount());
    dom.uninstall();
  }
}

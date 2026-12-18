/**
 * shared/weeklyTheme.ts — the weekly review theme (SPEC §3 `weekly_themes`,
 * §7 "Weekly theme"; owner decision 2026-10-08).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  countThemeQueue,
  nextThemeQueueIso,
  inThemeQueue,
  livePositionIds,
  queueLogSince,
  themeQueueCards,
  themeState,
  type ThemeQueueInputs,
} from '../src/app/screens/today/dueCount';
import { setDbForTesting, type MatMindDb, type OutboxRecord } from '../src/app/db/dexie';
import { setWeeklyTheme } from '../src/app/db/repo';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { weeklyThemeMutationRowSchema } from '../src/shared/schemas';
import type { ReviewLogRow, WeeklyThemeRow } from '../src/shared/types';
import {
  MAX_THEME_POSITIONS,
  activeTheme,
  askedSince,
  inTheme,
  isThemePositionIdsText,
  parseThemePositionIds,
  themePositionIdsText,
  themeWeekStartIso,
} from '../src/shared/weeklyTheme';
import {
  BACK_ENTRIES_ELSEWHERE,
  BACK_OWN,
  NOT_CARDS,
  POSITIONS,
  SLX_ENTRIES,
  SLX_OWN,
  TECHNIQUES,
  ids,
  review,
  srs,
  technique,
  themeRow,
} from './helpers/weeklyThemeDeck';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const positionIds = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => `position_${String(i).padStart(2, '0')}`);

describe('the position_ids text contract', () => {
  it('themePositionIdsText is canonical: distinct ids, sorted, as JSON', () => {
    expect(themePositionIdsText(['single_leg_x'])).toBe('["single_leg_x"]');
    expect(themePositionIdsText(['single_leg_x', 'back_control', 'single_leg_x'])).toBe(
      '["back_control","single_leg_x"]',
    );
    // The same pick in another order stores the same text.
    expect(themePositionIdsText(['half_guard_top', 'half_guard_bottom'])).toBe(
      themePositionIdsText(['half_guard_bottom', 'half_guard_top']),
    );
    // Real ids keep their characters (sanitizeId keeps / & .).
    expect(themePositionIdsText(['competition_&_progression'])).toBe(
      '["competition_&_progression"]',
    );
  });

  it(`holds 1 to ${MAX_THEME_POSITIONS} positions — a RangeError outside, never a bad row`, () => {
    expect(MAX_THEME_POSITIONS).toBe(12);
    expect(() => themePositionIdsText([])).toThrow(RangeError);
    expect(() => themePositionIdsText(positionIds(13))).toThrow(RangeError);
    expect(() => themePositionIdsText([''])).toThrow(RangeError);
    expect(() => themePositionIdsText(['x'.repeat(201)])).toThrow(RangeError);
    expect(JSON.parse(themePositionIdsText(positionIds(12)))).toHaveLength(12);
    // Duplicates collapse BEFORE the bound: 13 entries of 12 distinct ids are fine.
    expect(JSON.parse(themePositionIdsText([...positionIds(12), 'position_00']))).toHaveLength(12);
  });

  it('isThemePositionIdsText accepts exactly what themePositionIdsText writes', () => {
    expect(isThemePositionIdsText(themePositionIdsText(['single_leg_x', 'back_control']))).toBe(
      true,
    );
    for (const bad of [
      '',
      'single_leg_x',
      '[]',
      '{}',
      '["single_leg_x","back_control"]', // unsorted
      '["a","a"]', // duplicates
      '["a", "b"]', // not the canonical spelling
      '[1,2]',
      '[""]',
      JSON.stringify(positionIds(13)),
    ]) {
      expect(isThemePositionIdsText(bad), bad).toBe(false);
    }
  });

  it('parseThemePositionIds is tolerant: bad text reads as no theme, junk entries drop', () => {
    expect(parseThemePositionIds('["back_control","single_leg_x"]')).toEqual([
      'back_control',
      'single_leg_x',
    ]);
    expect(parseThemePositionIds('not json')).toEqual([]);
    expect(parseThemePositionIds('{"a":1}')).toEqual([]);
    expect(parseThemePositionIds('"single_leg_x"')).toEqual([]);
    expect(parseThemePositionIds('["a",1,"",null,"a","b"]')).toEqual(['a', 'b']);
    expect(parseThemePositionIds(JSON.stringify(positionIds(20)))).toHaveLength(
      MAX_THEME_POSITIONS,
    );
  });
});

describe('module boundary (the tab bar badge reads it from the entry chunk)', () => {
  it('imports only the import-free leaves ./day and ./ids, plus types', () => {
    const src = readFileSync(join(ROOT, 'src/shared/weeklyTheme.ts'), 'utf8');
    const specs = [...src.matchAll(/^import(?!\s+type\b)[^;]*from '([^']+)';/gm)].map(
      (m) => m[1] ?? '',
    );
    for (const spec of specs) expect(['./day', './ids']).toContain(spec);
    expect(src).not.toMatch(/\bimport\s*\(/);
  });
});

// ─── The rule ────────────────────────────────────────────────────────────────

/** Thursday 2026-10-08 noon, local: the week of Monday 2026-10-05. */
const THU = new Date(2026, 9, 8, 12, 0);
const LIVE = livePositionIds(POSITIONS);

describe('activeTheme', () => {
  it("this week's row is in force, not carried", () => {
    const theme = activeTheme([themeRow('2026-10-05', ['single_leg_x'])], LIVE, THU);
    expect(theme).toEqual({
      weekStart: '2026-10-05',
      positionIds: ['single_leg_x'],
      carried: false,
    });
  });

  it('a week without a row carries the LATEST earlier row', () => {
    const rows = [
      themeRow('2026-09-21', ['mount']),
      themeRow('2026-09-28', ['back_control', 'single_leg_x']),
    ];
    expect(activeTheme(rows, LIVE, THU)).toEqual({
      weekStart: '2026-09-28',
      positionIds: ['back_control', 'single_leg_x'],
      carried: true,
    });
  });

  it('a row dated after this week is ignored (a device ahead of this one wrote it)', () => {
    const rows = [themeRow('2026-10-05', ['mount']), themeRow('2026-10-12', ['single_leg_x'])];
    expect(activeTheme(rows, LIVE, THU)?.positionIds).toEqual(['mount']);
    // On the Monday it starts, it is this week's row.
    expect(activeTheme(rows, LIVE, new Date(2026, 9, 12, 0, 0))?.positionIds).toEqual([
      'single_leg_x',
    ]);
  });

  it('the Monday boundary is LOCAL midnight', () => {
    const rows = [themeRow('2026-10-05', ['mount']), themeRow('2026-10-12', ['single_leg_x'])];
    const sundayNight = new Date(2026, 9, 11, 23, 59, 59, 999);
    expect(activeTheme(rows, LIVE, sundayNight)).toMatchObject({ weekStart: '2026-10-05' });
  });

  it('dead positions are filtered out; a row with none live falls back to an earlier one', () => {
    const rows = [
      themeRow('2026-09-28', ['back_control']),
      themeRow('2026-10-05', ['old_position']),
      themeRow('2026-09-21', ['old_position', 'single_leg_x']),
    ];
    // This week's only position is tombstoned: last week's theme runs on —
    // not `carried`, since this week has a pick: Today would ask "New week —
    // still …?" on a Thursday, and its Keep cannot write over this week's row
    // (max review run 2, weeklyTheme.ts:95).
    expect(activeTheme(rows, LIVE, THU)).toEqual({
      weekStart: '2026-09-28',
      positionIds: ['back_control'],
      carried: false,
    });
    // An unknown id is dropped like a dead one.
    expect(
      activeTheme([themeRow('2026-10-05', ['nope', 'mount'])], LIVE, THU)?.positionIds,
    ).toEqual(['mount']);
  });

  it('unusable rows are skipped: a non-Monday week, unparsable ids', () => {
    const odd: WeeklyThemeRow[] = [
      {
        week_start: '2026-10-06',
        position_ids: '["mount"]',
        updated_at: '2026-10-06T08:00:00.000Z',
      },
      {
        week_start: '2026-10-05',
        position_ids: 'not json',
        updated_at: '2026-10-05T08:00:00.000Z',
      },
    ];
    expect(activeTheme(odd, LIVE, THU)).toBeNull();
    // This week's row is there, unreadable: a pick, so the earlier theme runs
    // on without the "New week" prompt (a Keep would not write over it).
    expect(activeTheme([...odd, themeRow('2026-09-28', ['mount'])], LIVE, THU)).toMatchObject({
      weekStart: '2026-09-28',
      carried: false,
    });
    // Only the non-Monday row: no row for this week — carried.
    const notMonday = odd.filter((row) => row.week_start === '2026-10-06');
    expect(activeTheme([...notMonday, themeRow('2026-09-28', ['mount'])], LIVE, THU)).toMatchObject(
      {
        weekStart: '2026-09-28',
        carried: true,
      },
    );
  });

  it('null when no theme was ever chosen', () => {
    expect(activeTheme([], LIVE, THU)).toBeNull();
  });
});

describe('inTheme: own cards and entries (sanitizeId(leads_to), the graph rule)', () => {
  const slx = new Set(['single_leg_x']);
  it('a card filed under a theme position is in', () => {
    expect(inTheme(technique('x', 'single_leg_x'), slx)).toBe(true);
  });
  it('a card leading INTO a theme position is in, by raw name or by id', () => {
    expect(inTheme(technique('x', 'de_la_riva', { leads_to: 'Single Leg X' }), slx)).toBe(true);
    expect(inTheme(technique('x', 'de_la_riva', { leads_to: 'single_leg_x' }), slx)).toBe(true);
  });
  it('a card leading OUT of the theme to elsewhere, or nowhere, is not', () => {
    expect(inTheme(technique('x', 'mount', { leads_to: 'Back Control' }), slx)).toBe(false);
    expect(inTheme(technique('x', 'mount', { leads_to: null }), slx)).toBe(false);
    expect(inTheme(technique('x', 'mount', { leads_to: '' }), slx)).toBe(false);
  });
});

describe('askedSince / themeWeekStartIso', () => {
  it('the week starts at local Monday 00:00', () => {
    expect(themeWeekStartIso(THU)).toBe(new Date(2026, 9, 5).toISOString());
    expect(queueLogSince(THU.toISOString())).toBe(themeWeekStartIso(THU));
  });

  it('any review at or after the cut counts — logged-only included', () => {
    const since = themeWeekStartIso(THU);
    const lastSunday = new Date(2026, 9, 4, 23, 59, 59, 999).toISOString();
    const mondayMidnight = new Date(2026, 9, 5, 0, 0).toISOString();
    const loggedOnly: ReviewLogRow = { ...review('r3', 's_sweep', THU.toISOString()), advances: 0 };
    const asked = askedSince(
      [
        review('r1', 'classic_sweep', lastSunday),
        review('r2', 'deep_x_sweep', mondayMidnight),
        loggedOnly,
      ],
      since,
    );
    expect([...asked].sort()).toEqual(['deep_x_sweep', 's_sweep']);
  });
});

describe('themeState: the theme cards (own + entries, review cards only)', () => {
  const inputs = (rows: WeeklyThemeRow[]) => ({
    positions: POSITIONS,
    techniques: TECHNIQUES,
    weeklyThemes: rows,
    reviews: [],
  });

  it('Single Leg X = its 12 cards + the 2 entries (no reference page, tombstone or dead position)', () => {
    const state = themeState(inputs([themeRow('2026-10-05', ['single_leg_x'])]), THU);
    expect(ids(state.cards)).toEqual(ids([...SLX_OWN, ...SLX_ENTRIES]));
    expect(state.cards).toHaveLength(14);
    for (const notCard of NOT_CARDS) expect(ids(state.cards)).not.toContain(notCard.id);
  });

  it('Back Control = 2 finishes + 7 back takes, one of them filed under SLX', () => {
    const state = themeState(inputs([themeRow('2026-10-05', ['back_control'])]), THU);
    const deepX = SLX_OWN.filter((t) => t.id === 'deep_x_back_take');
    expect(ids(state.cards)).toEqual(ids([...BACK_OWN, ...BACK_ENTRIES_ELSEWHERE, ...deepX]));
    expect(state.cards).toHaveLength(9);
  });

  it('a multi-position theme is the deduped union (Deep X Back Take counts once)', () => {
    const state = themeState(
      inputs([themeRow('2026-10-05', ['single_leg_x', 'back_control'])]),
      THU,
    );
    expect(state.cards).toHaveLength(14 + 9 - 1);
    expect(new Set(ids(state.cards)).size).toBe(state.cards.length);
  });

  it('no theme → no cards, nothing asked', () => {
    const state = themeState(inputs([]), THU);
    expect(state).toEqual({ theme: null, cards: [], asked: new Set() });
  });

  it('asked = the theme cards with a review this week (other cards never listed)', () => {
    const state = themeState(
      {
        ...inputs([themeRow('2026-10-05', ['single_leg_x'])]),
        reviews: [
          review('r1', 'classic_sweep', new Date(2026, 9, 6, 9).toISOString()),
          review('r2', 'knee_slide', new Date(2026, 9, 6, 9).toISOString()),
          review('r3', 'tap_sweep', new Date(2026, 9, 1, 9).toISOString()), // last week
        ],
      },
      THU,
    );
    expect([...state.asked]).toEqual(['classic_sweep']);
  });
});

describe('the queue: in theme AND (due OR not asked this week)', () => {
  const NOW = THU.toISOString();
  const FUTURE = '2026-10-20T10:00:00.000Z';
  const PAST = '2026-10-01T10:00:00.000Z';

  it('the truth table', () => {
    const asked = new Set(['a']);
    expect(inThemeQueue('a', { next_review: PAST }, asked, NOW), 'due + asked').toBe(true);
    expect(inThemeQueue('b', { next_review: PAST }, asked, NOW), 'due + not asked').toBe(true);
    expect(inThemeQueue('a', { next_review: FUTURE }, asked, NOW), 'not due + asked').toBe(false);
    expect(inThemeQueue('b', { next_review: FUTURE }, asked, NOW), 'not due + not asked').toBe(
      true,
    );
    expect(inThemeQueue('a', undefined, asked, NOW), 'no srs row = new = due').toBe(true);
  });

  it('countThemeQueue: once a week for every theme card, then SM-2', () => {
    const base: ThemeQueueInputs = {
      positions: POSITIONS,
      techniques: TECHNIQUES,
      weeklyThemes: [themeRow('2026-10-05', ['single_leg_x'])],
      reviews: [],
      // Every SLX card reviewed long ago and not due for weeks.
      srsStates: [...SLX_OWN, ...SLX_ENTRIES].map((t) =>
        srs(t.id, { repetitions: 3, interval_days: 20, next_review: FUTURE }),
      ),
    };
    // Nothing due, nothing asked yet this week: all 14 come up once.
    expect(countThemeQueue(base, THU)).toBe(14);
    // Two of them were asked on Tuesday (graded 4, next review in 3 weeks): 12 left.
    const tuesday = new Date(2026, 9, 6, 19).toISOString();
    const asked = {
      ...base,
      reviews: [review('r1', 'classic_sweep', tuesday), review('r2', 'entry_to_slx', tuesday)],
    };
    expect(countThemeQueue(asked, THU)).toBe(12);
    // One of those two was forgotten (due again tomorrow — here, already due): back in.
    const forgotten = {
      ...asked,
      srsStates: asked.srsStates.map((row) =>
        row.technique_id === 'classic_sweep' ? { ...row, next_review: PAST } : row,
      ),
    };
    expect(countThemeQueue(forgotten, THU)).toBe(13);
    // Cards outside the theme never count, due or not.
    const outsideDue = {
      ...base,
      srsStates: [...base.srsStates, srs('knee_slide', { next_review: PAST })],
    };
    expect(countThemeQueue(outsideDue, THU)).toBe(14);
  });

  it('a carried theme asks every card again in the new week', () => {
    const lastWeekRow = themeRow('2026-09-28', ['back_control']);
    const inputs: ThemeQueueInputs = {
      positions: POSITIONS,
      techniques: TECHNIQUES,
      weeklyThemes: [lastWeekRow],
      // All nine asked LAST week, none due.
      reviews: [...BACK_OWN, ...BACK_ENTRIES_ELSEWHERE].map((t, i) =>
        review(`r${i}`, t.id, new Date(2026, 8, 30, 9).toISOString()),
      ),
      srsStates: TECHNIQUES.map((t) =>
        srs(t.id, { repetitions: 2, next_review: '2026-11-01T00:00:00.000Z' }),
      ),
    };
    expect(countThemeQueue(inputs, THU)).toBe(9);
  });

  it('nextThemeQueueIso: when a theme card next comes due — the clock wakes then (round 5)', () => {
    const soon = new Date(2026, 9, 8, 19, 10).toISOString(); // Thursday 19:10
    const base: ThemeQueueInputs = {
      positions: POSITIONS,
      techniques: TECHNIQUES,
      weeklyThemes: [themeRow('2026-10-05', ['single_leg_x'])],
      reviews: [],
      srsStates: [...SLX_OWN, ...SLX_ENTRIES].map((t) =>
        srs(t.id, { repetitions: 3, interval_days: 20, next_review: FUTURE }),
      ),
    };
    expect(nextThemeQueueIso(base, THU)).toBe(FUTURE);
    const one = {
      ...base,
      srsStates: base.srsStates.map((row) =>
        row.technique_id === 'classic_sweep' ? { ...row, next_review: soon } : row,
      ),
    };
    expect(nextThemeQueueIso(one, THU)).toBe(soon);
    // A card outside the theme, or one already due, never wakes it.
    const outside = {
      ...base,
      srsStates: [...base.srsStates, srs('knee_slide', { next_review: soon })],
    };
    expect(nextThemeQueueIso(outside, THU)).toBe(FUTURE);
    const past = {
      ...base,
      srsStates: base.srsStates.map((row) =>
        row.technique_id === 'classic_sweep' ? { ...row, next_review: PAST } : row,
      ),
    };
    expect(nextThemeQueueIso(past, THU)).toBe(FUTURE);
    expect(nextThemeQueueIso({ ...base, weeklyThemes: [] }, THU)).toBeNull();
  });

  it('no theme → an empty queue, whatever is due', () => {
    const inputs: ThemeQueueInputs = {
      positions: POSITIONS,
      techniques: TECHNIQUES,
      weeklyThemes: [],
      reviews: [],
      srsStates: [],
    };
    expect(countThemeQueue(inputs, THU)).toBe(0);
    expect(themeQueueCards(themeState(inputs, THU), [], THU.toISOString())).toEqual([]);
  });
});

// ─── The writer (repo.setWeeklyTheme) ────────────────────────────────────────

type ThemeTableRow = WeeklyThemeRow;

/** A two-table Dexie stand-in that enforces the transaction scope, as Dexie does. */
function themeDb(seed: readonly ThemeTableRow[] = [], pendingOps: readonly OutboxRecord[] = []) {
  const scope: { tables: Set<string> | null } = { tables: null };
  const guard = <R>(name: string, op: () => R): Promise<R> =>
    scope.tables !== null && !scope.tables.has(name)
      ? Promise.reject(new Error(`Table ${name} not part of transaction`))
      : Promise.resolve(op());
  const themes = new Map(seed.map((row) => [row.week_start, structuredClone(row)]));
  const outbox = new Map(pendingOps.map((op) => [op.opId, structuredClone(op)]));
  const weekly_themes = {
    name: 'weekly_themes',
    get: (key: string) => guard('weekly_themes', () => themes.get(key)),
    put: (row: ThemeTableRow) => guard('weekly_themes', () => void themes.set(row.week_start, row)),
  };
  const outboxTable = {
    name: 'outbox',
    put: (row: OutboxRecord) => guard('outbox', () => void outbox.set(row.opId, row)),
    delete: (opId: string) => guard('outbox', () => void outbox.delete(opId)),
    where: (field: 'pkKey') => ({
      equals: (value: string) => ({
        toArray: () =>
          guard('outbox', () => [...outbox.values()].filter((op) => op[field] === value)),
      }),
    }),
  };
  const opened: string[][] = [];
  const db = {
    weekly_themes,
    outbox: outboxTable,
    table: (name: string) => (name === 'weekly_themes' ? weekly_themes : outboxTable),
    transaction: async (
      _mode: string,
      tables: readonly { name: string }[],
      fn: () => Promise<void>,
    ) => {
      opened.push(tables.map((t) => t.name));
      scope.tables = new Set(tables.map((t) => t.name));
      try {
        await fn();
      } finally {
        scope.tables = null;
      }
    },
  };
  setDbForTesting(db as unknown as MatMindDb);
  return { themes, outbox, opened };
}

let pings = 0;
const COUNTING_ENGINE: SyncEngine = {
  triggerSync: () => undefined,
  syncNow: () => Promise.resolve(),
  bootstrap: () => Promise.resolve(),
  signIn: () => Promise.resolve('resumed' as const),
  discardFailed: () => Promise.resolve(),
  noteLocalMutation: () => {
    pings += 1;
  },
  getStatus: () => {
    throw new Error('getStatus is not used here');
  },
  subscribe: () => () => undefined,
  start: () => undefined,
  stop: () => undefined,
};

afterEach(() => {
  setDbForTesting(null);
  setSyncEngineForTesting(null);
  pings = 0;
});

describe('repo.setWeeklyTheme', () => {
  it("writes this week's row (keyed by its Monday) and queues one op, in ONE transaction", async () => {
    setSyncEngineForTesting(COUNTING_ENGINE);
    const { themes, outbox, opened } = themeDb();
    await setWeeklyTheme(['single_leg_x', 'back_control', 'single_leg_x'], THU);
    expect(opened).toEqual([['weekly_themes', 'outbox']]);
    expect(themes.get('2026-10-05')).toEqual({
      week_start: '2026-10-05',
      position_ids: '["back_control","single_leg_x"]',
      updated_at: THU.toISOString(),
    });
    const ops = [...outbox.values()];
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ table: 'weekly_themes', pk: '2026-10-05', baseUpdatedAt: null });
    // What it queued is exactly what the strict push schema accepts.
    expect(weeklyThemeMutationRowSchema.safeParse(ops[0]?.row).success).toBe(true);
    expect(pings).toBe(1);
  });

  it('a re-pick the same week replaces the row, chains baseUpdatedAt and coalesces the pending op', async () => {
    setSyncEngineForTesting(COUNTING_ENGINE);
    const { themes, outbox } = themeDb();
    await setWeeklyTheme(['single_leg_x'], THU);
    const later = new Date(THU.getTime() + 60_000);
    await setWeeklyTheme(['mount'], later);
    expect(themes.get('2026-10-05')?.position_ids).toBe('["mount"]');
    const ops = [...outbox.values()];
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ baseUpdatedAt: THU.toISOString() });
    expect(ops[0]?.row).toMatchObject({
      position_ids: '["mount"]',
      updated_at: later.toISOString(),
    });
  });

  it('a trailing clock still writes a LATER updated_at (+1 ms), so the re-pick wins at the server', async () => {
    setSyncEngineForTesting(COUNTING_ENGINE);
    const stored = themeRow('2026-10-05', ['single_leg_x'], '2026-10-08T12:05:00.000Z');
    const { themes } = themeDb([stored]);
    await setWeeklyTheme(['mount'], THU); // this device's clock reads 5 min earlier
    expect(themes.get('2026-10-05')?.updated_at).toBe('2026-10-08T12:05:00.001Z');
  });

  it('a week with a row elsewhere writes only its own week (a new week starts its own row)', async () => {
    setSyncEngineForTesting(COUNTING_ENGINE);
    const { themes } = themeDb([themeRow('2026-09-28', ['back_control'])]);
    await setWeeklyTheme(['back_control'], THU); // a re-pick of the carried theme (not a Keep)
    expect([...themes.keys()].sort()).toEqual(['2026-09-28', '2026-10-05']);
  });

  it("a Keep (keep: true) is stamped at the epoch with no row this week: the other device's pick wins", async () => {
    // The phone had not pulled Monday's pick: its Keep of last week's theme
    // used to be stamped now and overwrite it (max review run 2, repo.ts:734).
    setSyncEngineForTesting(COUNTING_ENGINE);
    const { themes, outbox } = themeDb([themeRow('2026-09-28', ['back_control'])]);
    await setWeeklyTheme(['back_control'], THU, { keep: true });
    expect(themes.get('2026-10-05')?.updated_at).toBe('1970-01-01T00:00:00.000Z');
    expect(outbox.size).toBe(1);
    expect(pings).toBe(1);
  });

  it('a Keep over a row this week writes nothing: the theme in force is already this week’s', async () => {
    setSyncEngineForTesting(COUNTING_ENGINE);
    const stored = themeRow('2026-10-05', ['single_leg_x'], '2026-10-06T08:00:00.000Z');
    const { themes, outbox } = themeDb([stored]);
    await setWeeklyTheme(['single_leg_x'], THU, { keep: true });
    expect(themes.get('2026-10-05')).toEqual(stored);
    expect(outbox.size).toBe(0);
    expect(pings).toBe(0);
  });

  it('0 or 13 positions: a RangeError, nothing written, nothing queued', async () => {
    setSyncEngineForTesting(COUNTING_ENGINE);
    const { themes, outbox } = themeDb();
    await expect(setWeeklyTheme([], THU)).rejects.toThrow(RangeError);
    const thirteen = Array.from({ length: 13 }, (_, i) => `p${i}`);
    await expect(setWeeklyTheme(thirteen, THU)).rejects.toThrow(RangeError);
    expect(themes.size).toBe(0);
    expect(outbox.size).toBe(0);
    expect(pings).toBe(0);
  });
});

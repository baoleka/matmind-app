/**
 * Item 3, step 1 — reference pages are not review cards (SPEC §3 "Reference
 * pages", §7). A technique whose `type` is exactly `'reference'` keeps its
 * row, notes and Library place, but no reader that lists, counts, schedules,
 * suggests or grades CARDS ever sees it.
 *
 * One deck serves every consumer: in "Half Guard Top" (a focus area), two
 * review cards and ONE reference page. The page is built to win wherever it
 * leaks in — due, A-game, the lowest ease, on the game plan with a leads-to,
 * tagged with a concept, reviewed long ago (fading) and today (the ring),
 * captured yesterday, named for the "Back Takes" keyword area — so each
 * assertion below differs from the leaked value.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setDbForTesting, type MatMindDb, type OutboxRecord } from '../src/app/db/dexie';
import {
  isReviewCardId,
  loadPositionList,
  loadReviewCards,
  NotAReviewCardError,
  recordReview,
  writeTechnique,
  type CardEntry,
} from '../src/app/db/repo';
import { buildGraphView } from '../src/app/screens/graph/graphData';
import { planQuiz } from '../src/app/screens/graph/learn/quiz';
import { editorTypeValue, TECHNIQUE_TYPES } from '../src/app/screens/library/libraryLogic';
import {
  buildQueue,
  planSession,
  skipPlan,
  skipSessionCard,
} from '../src/app/screens/review/reviewLogic';
import { setSyncEngineForTesting, type SyncEngine } from '../src/app/sync/engine';
import { computeSrsStats } from '../src/app/screens/settings/settingsLogic';
import { aliveTechniques, countDue, reviewCards } from '../src/app/screens/today/dueCount';
import {
  buildFocusAreas,
  buildTodayModel,
  fadingAreas,
  pickSuggestion,
  yesterdaysCaptures,
  type TodayInputs,
} from '../src/app/screens/today/todayLogic';
import { loadDueCount } from '../src/app/screens/today/useDueCount';
import { CATEGORY_TYPES, categoryGlyph, categoryTone, categoryToken } from '../src/app/ui/category';
import { BookOpen } from '../src/app/ui/icons';
import { TECHNIQUE_TYPE_NAMES } from '../src/shared/constants';
import { buildElements, deriveMetaEdges } from '../src/shared/graph';
import { REFERENCE_TYPE, isReference, isReviewCard } from '../src/shared/reviewCard';
import {
  bootstrapResponseSchema,
  syncRequestSchema,
  techniqueMutationRowSchema,
} from '../src/shared/schemas';
import * as situation from '../src/shared/situation';
import { masteryMark } from '../src/shared/srs';
import type {
  ConceptRow,
  PositionRow,
  ReviewLogRow,
  SrsStateRow,
  TechniqueConceptRow,
  TechniqueRow,
} from '../src/shared/types';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

const T0 = '2026-01-10T10:00:00.000Z';
/** Thursday 2026-09-24, 09:00 local — a morning, so Yesterday's captures show. */
const NOW = new Date(2026, 8, 24, 9, 0, 0);
const NOW_ISO = NOW.toISOString();
/** Yesterday evening, local. */
const YESTERDAY = new Date(2026, 8, 23, 20, 0, 0).toISOString();
/** Long past, both for NOW and for the repo loaders' own wall clock. */
const PAST = '2020-01-01T00:00:00.000Z';
const FUTURE = '2999-01-01T00:00:00.000Z';

function position(id: string, name: string, over: Partial<PositionRow> = {}): PositionRow {
  return {
    id,
    name,
    kind: 'position',
    type: null,
    notes_md: '',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

function technique(
  id: string,
  positionId: string,
  name: string,
  over: Partial<TechniqueRow> = {},
): TechniqueRow {
  return {
    id,
    position_id: positionId,
    name,
    type: null,
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '- a step',
    sort_order: 0,
    created_at: T0,
    updated_at: T0,
    deleted_at: null,
    ...over,
  };
}

function srs(techniqueId: string, over: Partial<SrsStateRow> = {}): SrsStateRow {
  return {
    technique_id: techniqueId,
    ease_factor: 2.5,
    interval_days: 0,
    repetitions: 0,
    next_review: PAST,
    last_review: null,
    seed_ease_factor: 2.5,
    seed_interval_days: 0,
    seed_repetitions: 0,
    seed_next_review: null,
    seed_last_review: null,
    updated_at: T0,
    ...over,
  };
}

function review(id: string, techniqueId: string, reviewedAt: string): ReviewLogRow {
  return {
    id,
    technique_id: techniqueId,
    quality: 4,
    advances: 1,
    recalled_text: null,
    ai_suggested_quality: null,
    reviewed_at: reviewedAt,
  };
}

// ─── The deck ────────────────────────────────────────────────────────────────

const HALF_GUARD_TOP = position('half_guard_top', 'Half Guard Top');
const SIDE_CONTROL = position('side_control', 'Side Control', { sort_order: 1 });

/** Card 1: A-game, due (new), leads to Side Control, captured yesterday. */
const KNEE_CUT = technique('knee_cut', 'half_guard_top', 'Knee Cut', {
  type: 'pass',
  priority: 1,
  trigger: 'Opponent flattens out',
  leads_to: 'side_control',
  created_at: YESTERDAY,
});
/** Card 2: B-game, due (new). */
const UNDERHOOK = technique('underhook_pass', 'half_guard_top', 'Underhook Pass', {
  priority: 2,
});
/** The reference page, built to win every pool it leaks into. */
const PAGE = technique('back_take_principles', 'half_guard_top', 'Back Take Principles', {
  type: REFERENCE_TYPE,
  priority: 1,
  leads_to: 'mount',
  created_at: YESTERDAY,
});

/** The page's srs row: reviewed long ago (fading), overdue, the weakest ease of the deck. */
const PAGE_SRS = srs('back_take_principles', {
  ease_factor: 1.3,
  interval_days: 1,
  repetitions: 3,
  last_review: '2026-08-25T09:00:00.000Z',
  next_review: PAST,
});

const POSITIONS = [HALF_GUARD_TOP, SIDE_CONTROL];
const TECHNIQUES = [KNEE_CUT, UNDERHOOK, PAGE];
const SRS_ROWS = [srs('knee_cut'), srs('underhook_pass'), PAGE_SRS];
const REVIEWS = [
  review('r1', 'knee_cut', NOW_ISO),
  // An old habit: the page was graded today, before it became a reference.
  review('r2', 'back_take_principles', NOW_ISO),
];
const INPUTS: TodayInputs = {
  positions: POSITIONS,
  techniques: TECHNIQUES,
  srsStates: SRS_ROWS,
  reviews: REVIEWS,
  rehearsals: [],
  inbox: [],
  // Half Guard Top is this week's theme (§7): the page's own position.
  weeklyThemes: [
    {
      week_start: '2026-09-21',
      position_ids: '["half_guard_top"]',
      updated_at: '2026-09-21T07:00:00.000Z',
    },
  ],
};

/**
 * A Dexie stand-in: the three tables the card loaders read, plus the weekly
 * theme rows and the review_log range the tab-bar badge reads (§7).
 */
function fakeDb(
  positions: readonly PositionRow[],
  techniques: readonly TechniqueRow[],
  srsRows: readonly SrsStateRow[],
): MatMindDb {
  const table = <T>(rows: readonly T[]) => ({ toArray: async (): Promise<T[]> => [...rows] });
  return {
    positions: table(positions),
    techniques: table(techniques),
    srs_state: table(srsRows),
    weekly_themes: table(INPUTS.weeklyThemes ?? []),
    review_log: { where: () => ({ aboveOrEqual: () => table(REVIEWS) }) },
  } as unknown as MatMindDb;
}

/** The table names of the transaction running now; null outside one. */
interface TxScope {
  tables: ReadonlySet<string> | null;
}

/**
 * One in-memory table: get / put / toArray, and `where(field).equals(v).toArray()`.
 * Inside a transaction it answers only if the transaction was opened on it,
 * as Dexie does: any other access rejects, like Dexie's "Table x not part of
 * transaction" (review round 3: a grade must never touch a table it did not
 * open, or every grade fails "Could not save the review").
 */
function memTable<T extends object>(
  name: string,
  pk: (row: T) => string,
  seed: readonly T[] = [],
  scope: TxScope = { tables: null },
) {
  const rows = new Map<string, T>(seed.map((row) => [pk(row), structuredClone(row)]));
  const run = <R>(op: () => R): Promise<R> =>
    scope.tables !== null && !scope.tables.has(name)
      ? Promise.reject(new Error(`Table ${name} not part of transaction`))
      : Promise.resolve(op());
  return {
    name,
    rows,
    get: (key: string): Promise<T | undefined> => run(() => rows.get(key)),
    put: (row: T): Promise<void> =>
      run(() => {
        rows.set(pk(row), structuredClone(row));
      }),
    toArray: (): Promise<T[]> => run(() => [...rows.values()]),
    where: (field: keyof T) => ({
      equals: (value: unknown) => ({
        toArray: (): Promise<T[]> =>
          run(() => [...rows.values()].filter((row) => row[field] === value)),
      }),
    }),
  };
}

/**
 * A Dexie stand-in for the repo's WRITES as well (recordReview,
 * writeTechnique): the five tables they touch, `table(name)` for the mirror
 * helper, and a transaction that runs its callback over the tables it was
 * opened on only (Dexie's scope: `memTable`).
 */
function memoryDb(seed: {
  positions: readonly PositionRow[];
  techniques: readonly TechniqueRow[];
  srs: readonly SrsStateRow[];
  reviews?: readonly ReviewLogRow[];
}) {
  const scope: TxScope = { tables: null };
  const tables = {
    positions: memTable<PositionRow>('positions', (row) => row.id, seed.positions, scope),
    techniques: memTable<TechniqueRow>('techniques', (row) => row.id, seed.techniques, scope),
    srs_state: memTable<SrsStateRow>('srs_state', (row) => row.technique_id, seed.srs, scope),
    review_log: memTable<ReviewLogRow>('review_log', (row) => row.id, seed.reviews ?? [], scope),
    outbox: memTable<OutboxRecord>('outbox', (row) => row.opId, [], scope),
  };
  /** The table names each transaction was opened on, in call order. */
  const opened: string[][] = [];
  const db = {
    ...tables,
    table: (name: keyof typeof tables) => tables[name],
    transaction: async (
      _mode: string,
      inScope: readonly { name: string }[],
      fn: () => Promise<void>,
    ): Promise<void> => {
      const names = inScope.map((table) => table.name);
      opened.push(names);
      scope.tables = new Set(names);
      try {
        await fn();
      } finally {
        scope.tables = null;
      }
    },
  };
  setDbForTesting(db as unknown as MatMindDb);
  return { ...tables, transaction: db.transaction, opened };
}

/** No sync in these tests: a mutation's ping goes nowhere. */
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

afterEach(() => {
  setDbForTesting(null);
  setSyncEngineForTesting(null);
});

// ─── The sentinel ────────────────────────────────────────────────────────────

describe('the sentinel (shared/reviewCard.ts)', () => {
  it('a reference page is exactly type "reference"; anything else is a review card', () => {
    expect(REFERENCE_TYPE).toBe('reference');
    expect(isReference({ type: 'reference' })).toBe(true);
    expect(isReviewCard({ type: 'reference' })).toBe(false);
    for (const type of [null, undefined, '', 'Reference', ' reference', 'sweep', 'other']) {
      expect(isReference({ type }), String(type)).toBe(false);
      expect(isReviewCard({ type }), String(type)).toBe(true);
    }
  });

  it('situation.ts re-exports the very same functions', () => {
    expect(situation.REFERENCE_TYPE).toBe(REFERENCE_TYPE);
    expect(situation.isReference).toBe(isReference);
    expect(situation.isReviewCard).toBe(isReviewCard);
  });

  it('it is no category: out of TECHNIQUE_TYPE_NAMES / CATEGORY_TYPES / TECHNIQUE_TYPES, still ten', () => {
    expect(TECHNIQUE_TYPE_NAMES).not.toContain(REFERENCE_TYPE);
    expect(CATEGORY_TYPES).not.toContain(REFERENCE_TYPE);
    expect(TECHNIQUE_TYPES).not.toContain(REFERENCE_TYPE);
    expect(CATEGORY_TYPES).toHaveLength(10);
    expect(TECHNIQUE_TYPES).toHaveLength(10);
  });

  it('it is painted neutral with a book (the position kinds’ token, never --cat-other)', () => {
    expect(categoryToken(REFERENCE_TYPE)).toBe('--cat-position');
    expect(categoryGlyph(REFERENCE_TYPE)).toBe(BookOpen);
    expect(categoryTone(REFERENCE_TYPE)).toBe(categoryTone('guard'));
    expect(categoryTone(REFERENCE_TYPE)).toBe('position');
    // An unknown type is still `other` — the sentinel is the one exception.
    expect(categoryToken('reference-ish')).toBe('--cat-other');
    expect(categoryGlyph('reference-ish')).not.toBe(BookOpen);
  });

  it('the zod boundaries accept it: push op rows, pulled rows, the seed import', () => {
    const row = {
      id: PAGE.id,
      position_id: PAGE.position_id,
      name: PAGE.name,
      type: PAGE.type,
      leads_to: PAGE.leads_to,
      trigger: PAGE.trigger,
      priority: PAGE.priority,
      cue: PAGE.cue,
      gi_only: PAGE.gi_only,
      in_gameplan: PAGE.in_gameplan,
      notes_md: PAGE.notes_md,
      sort_order: PAGE.sort_order,
      created_at: PAGE.created_at,
      updated_at: PAGE.updated_at,
      deleted_at: PAGE.deleted_at,
    };
    // The seed import (worker routes/content.ts) validates with this schema.
    expect(techniqueMutationRowSchema.parse(row).type).toBe(REFERENCE_TYPE);
    expect(read('src/worker/routes/content.ts')).toContain(
      'techniques: z.array(techniqueMutationRowSchema).optional(),',
    );
    // Push (/api/sync request): a reference edit is a valid op, never a 400 / dead letter.
    const push = syncRequestSchema.safeParse({
      cursor: 0,
      mutations: [{ opId: 'op1', table: 'techniques', pk: PAGE.id, baseUpdatedAt: null, row }],
    });
    expect(push.success).toBe(true);
    // Pull / bootstrap: the client parses a pulled reference row.
    const pulled = bootstrapResponseSchema.safeParse({
      cursor: 7,
      changes: { techniques: [{ ...row, updated_seq: 7 }] },
    });
    expect(pulled.success).toBe(true);
  });
});

// ─── The db layer (Review, `?ids`, Rehearse, the Library list) ──────────────

describe('repo loaders', () => {
  it('loadReviewCards: the review cards only — the Review queue and the Rehearse picker', async () => {
    setDbForTesting(fakeDb(POSITIONS, TECHNIQUES, SRS_ROWS));
    const ids = (await loadReviewCards()).map((entry) => entry.technique.id).sort();
    expect(ids).toEqual(['knee_cut', 'underhook_pass']);
    const scoped = (await loadReviewCards('half_guard_top')).map((e) => e.technique.id).sort();
    expect(scoped).toEqual(['knee_cut', 'underhook_pass']);
    // No reader of the queue can opt in (item 3 step 2: a trigger-less card is
    // asked by name, so Review no longer reads the Library rows for a place):
    // the Library population is the position list's alone.
    const repo = read('src/app/db/repo.ts');
    expect(repo).toMatch(
      /export async function loadReviewCards\(\s*positionId\?: string,\s*now: string = nowIso\(\),\s*\): Promise<CardEntry\[\]> \{/u,
    );
    expect(repo.match(/includeReference: true/g)).toHaveLength(1);
    expect(repo).toContain('const entries = await loadCards(db, { includeReference: true }, now);');
    expect(read('src/app/screens/review/ReviewScreen.tsx')).toContain(
      'const loaded = await loadReviewCards(positionId);',
    );
    // useDueTechniques (Rehearse's picker, `all: true`) runs the default load.
    expect(repo).toContain('const queue = await loadReviewCards(positionId, now);');
    expect(read('src/app/screens/rehearse/RehearseScreen.tsx')).toContain(
      'const cards = useDueTechniques({ all: true, now: nowIso });',
    );
  });

  it('Review `?ids=`: a reference page id is ignored like an unknown one', async () => {
    setDbForTesting(fakeDb(POSITIONS, TECHNIQUES, SRS_ROWS));
    const cards = await loadReviewCards();
    const queue = buildQueue(cards, NOW_ISO, false, {
      ids: ['back_take_principles', 'knee_cut', 'ghost'],
    });
    expect(queue.map((card) => card.technique.id)).toEqual(['knee_cut']);
    // The due / all pools never hold it either.
    expect(buildQueue(cards, NOW_ISO, true).map((c) => c.technique.id)).not.toContain(PAGE.id);
    expect(buildQueue(cards, NOW_ISO, false).map((c) => c.technique.id)).not.toContain(PAGE.id);
  });

  it('loadPositionList: the count is the Library’s, the due badge and the mastery marks are cards’', async () => {
    // One mastered card and one overdue reference page.
    const card = srs('knee_cut', {
      repetitions: 4,
      interval_days: 40,
      last_review: '2026-09-01T09:00:00.000Z',
      next_review: FUTURE,
    });
    setDbForTesting(fakeDb([HALF_GUARD_TOP], [KNEE_CUT, PAGE], [card, PAGE_SRS]));
    const [entry] = await loadPositionList();
    expect(entry?.position.id).toBe('half_guard_top');
    expect(entry?.techniqueCount).toBe(2);
    expect(entry?.dueCount).toBe(0);
    // One mark, the card's, and not due: the overdue page has none.
    expect(entry?.marks).toEqual([masteryMark(card, new Date().toISOString())]);
    expect(entry?.marks[0]?.due).toBe(false);
  });

  it('a position with reference pages only: listed with its count, no badge, no mastery', async () => {
    setDbForTesting(fakeDb([HALF_GUARD_TOP], [PAGE], [PAGE_SRS]));
    const [entry] = await loadPositionList();
    expect(entry).toMatchObject({ techniqueCount: 1, dueCount: 0, marks: [] });
  });

  it('the tab-bar badge (loadDueCount) counts the review cards only', async () => {
    // The weekly theme is the page's own position: still only the two cards.
    setDbForTesting(fakeDb(POSITIONS, TECHNIQUES, SRS_ROWS));
    await expect(loadDueCount(NOW_ISO)).resolves.toBe(2);
  });
});

// ─── Grading: the one guard every grade passes (review round 1) ─────────────

describe('recordReview refuses what is not a live review card', () => {
  it.each<[string, { technique?: Partial<TechniqueRow>; position?: Partial<PositionRow> }, string]>(
    [
      ['a reference page', {}, PAGE.id],
      ['a tombstoned technique', { technique: { deleted_at: T0 } }, KNEE_CUT.id],
      ['a technique of a tombstoned position', { position: { deleted_at: T0 } }, KNEE_CUT.id],
      ['a technique missing from the mirror', {}, 'ghost'],
    ],
  )('%s: NotAReviewCardError, and nothing is written', async (_name, edit, id) => {
    setSyncEngineForTesting(QUIET_ENGINE);
    const positions = [{ ...HALF_GUARD_TOP, ...edit.position }, SIDE_CONTROL];
    const techniques = TECHNIQUES.map((t) => (t.id === id ? { ...t, ...edit.technique } : t));
    const db = memoryDb({ positions, techniques, srs: SRS_ROWS });
    const srsBefore = structuredClone([...db.srs_state.rows.values()]);
    await expect(recordReview(id, 4, { nowIso: NOW_ISO })).rejects.toBeInstanceOf(
      NotAReviewCardError,
    );
    await expect(isReviewCardId(id)).resolves.toBe(false);
    expect(db.review_log.rows.size).toBe(0);
    expect(db.outbox.rows.size).toBe(0);
    expect([...db.srs_state.rows.values()]).toEqual(srsBefore);
  });

  it('a live review card grades as before (the SM-2 path is untouched)', async () => {
    setSyncEngineForTesting(QUIET_ENGINE);
    const db = memoryDb({ positions: POSITIONS, techniques: TECHNIQUES, srs: SRS_ROWS });
    await expect(isReviewCardId(KNEE_CUT.id)).resolves.toBe(true);
    const outcome = await recordReview(KNEE_CUT.id, 4, { nowIso: NOW_ISO });
    expect(outcome.advanced).toBe(true);
    expect([...db.review_log.rows.values()].map((r) => [r.technique_id, r.quality])).toEqual([
      [KNEE_CUT.id, 4],
    ]);
    expect([...db.outbox.rows.values()].map((op) => op.table)).toEqual(['review_log']);
    expect(db.srs_state.rows.get(KNEE_CUT.id)?.repetitions).toBe(1);
  });

  it('the stand-in holds a transaction to the tables it was opened on, as Dexie does (review round 3)', async () => {
    const db = memoryDb({ positions: POSITIONS, techniques: TECHNIQUES, srs: SRS_ROWS });
    // Outside a transaction, every table answers.
    await expect(db.positions.get(HALF_GUARD_TOP.id)).resolves.toMatchObject({
      id: 'half_guard_top',
    });
    // Inside one, a table left out of its list rejects, reads and writes alike.
    const narrow = [db.review_log, db.srs_state, db.outbox];
    await expect(
      db.transaction('rw', narrow, async () => {
        await db.techniques.get(KNEE_CUT.id);
      }),
    ).rejects.toThrow('Table techniques not part of transaction');
    await expect(
      db.transaction('rw', narrow, async () => {
        await db.positions.put(SIDE_CONTROL);
      }),
    ).rejects.toThrow('Table positions not part of transaction');
    await expect(
      db.transaction('rw', narrow, async () => {
        await db.review_log.where('technique_id').equals(KNEE_CUT.id).toArray();
      }),
    ).resolves.toBeUndefined();
    // The scope ends with the transaction.
    await expect(db.techniques.get(KNEE_CUT.id)).resolves.toMatchObject({ id: 'knee_cut' });
  });

  it('recordReview opens its transaction on the card test’s tables AND the writes’ (review round 3)', async () => {
    setSyncEngineForTesting(QUIET_ENGINE);
    const db = memoryDb({ positions: POSITIONS, techniques: TECHNIQUES, srs: SRS_ROWS });
    // The guard reads techniques and positions INSIDE the grade's transaction:
    // leave either out and every grade, on every surface, rejects.
    await expect(recordReview(KNEE_CUT.id, 4, { nowIso: NOW_ISO })).resolves.toMatchObject({
      advanced: true,
    });
    await expect(recordReview(PAGE.id, 4, { nowIso: NOW_ISO })).rejects.toBeInstanceOf(
      NotAReviewCardError,
    );
    expect(db.opened.map((names) => [...names].sort())).toEqual([
      ['outbox', 'positions', 'review_log', 'srs_state', 'techniques'],
      ['outbox', 'positions', 'review_log', 'srs_state', 'techniques'],
    ]);
  });

  it('a Review session frozen before its card became a reference page skips it, never grades it', async () => {
    setSyncEngineForTesting(QUIET_ENGINE);
    const db = memoryDb({
      positions: POSITIONS,
      techniques: [KNEE_CUT, UNDERHOOK],
      srs: [srs('knee_cut'), srs('underhook_pass')],
    });
    const emission = { positionKey: '', cards: await loadReviewCards() };
    const plan = planSession<CardEntry>({
      emission,
      positionKey: '',
      sessionKey: 'k',
      activeSessionKey: null,
      nowIso: NOW_ISO,
      all: false,
    });
    const first = plan?.cards[0];
    const second = plan?.cards[1];
    if (first === undefined || second === undefined) throw new Error('no two-card session');
    const id = first.technique.id;

    // Another tab (or a pulled edit from another device): the editor's switch off.
    await writeTechnique({
      id,
      position_id: first.technique.position_id,
      name: first.technique.name,
      type: editorTypeValue({ reviewCard: false, type: '' }),
    });
    const outboxBefore = db.outbox.rows.size;
    const srsBefore = structuredClone(db.srs_state.rows.get(id));

    // The screen's live reads: the card on show is no card any more, and the
    // key-matched list agrees, so the frozen card is skipped.
    const isCard = await isReviewCardId(id);
    const listed = (await loadReviewCards()).some((c) => c.technique.id === id);
    expect([isCard, listed]).toEqual([false, false]);
    const cards = plan?.cards ?? [];
    const inputs = { cards, index: 0, refusedId: null, grading: false };
    expect(skipPlan({ ...inputs, read: { id, isCard }, listed })).toEqual({ cards: [second] });
    // Never on the previous card's stale answer, nor before the list caught up,
    // nor while a grade is in flight.
    expect(
      skipPlan({ ...inputs, read: { id: 'previous', isCard: false }, listed: false }),
    ).toBeNull();
    expect(skipPlan({ ...inputs, read: { id, isCard: false }, listed: true })).toBeNull();
    expect(skipPlan({ ...inputs, read: undefined, listed: false })).toBeNull();
    expect(
      skipPlan({ ...inputs, read: { id, isCard: false }, listed: false, grading: true }),
    ).toBeNull();

    // A grade that races the read anyway is refused, and nothing is written.
    await expect(recordReview(id, 4, { nowIso: NOW_ISO })).rejects.toBeInstanceOf(
      NotAReviewCardError,
    );
    expect(db.review_log.rows.size).toBe(0);
    expect(db.outbox.rows.size).toBe(outboxBefore);
    expect(db.srs_state.rows.get(id)).toEqual(srsBefore);
    // The other card still grades.
    await expect(recordReview(second.technique.id, 4, { nowIso: NOW_ISO })).resolves.toMatchObject({
      advanced: true,
    });

    // The screen skips through the one decision in both cases (source contract):
    // the refusal is recorded as `refusedId`, never skipped in the catch.
    const screen = read('src/app/screens/review/ReviewScreen.tsx');
    expect(screen).toContain('error instanceof NotAReviewCardError');
    expect(screen).toContain('setRefused({ key, id: card.technique.id });');
    expect(screen.match(/skipPlan\(\{/g)).toHaveLength(1);
    expect(screen).toMatch(/read: currentRead,\s*refusedId,\s*listed,\s*grading,/);
    expect(screen).not.toContain('skipSessionCard(');
    expect(screen.match(/toast\(SESSION_COPY\.skipped\)/g)).toHaveLength(1);
  });

  it('a refused grade in a one-card session waits for the live list: the card is never re-frozen from the stale one (review round 2)', () => {
    // The race: the grade's transaction was queued ahead of the list's re-read,
    // so the refusal lands while the emission still lists the card.
    const x = { technique: { id: 'x', name: 'X' }, srs: undefined };
    const plan = (cards: readonly (typeof x)[]) =>
      planSession({
        emission: { positionKey: '', cards },
        positionKey: '',
        sessionKey: 'k',
        activeSessionKey: null,
        nowIso: NOW_ISO,
        all: false,
      });
    const frozen = plan([x])?.cards ?? [];
    expect(frozen.map((c) => c.technique.id)).toEqual(['x']);
    const refused = { cards: frozen, index: 0, refusedId: 'x', grading: false };

    // Stale list (still holds x), the live read not in yet or stale: no skip yet.
    expect(skipPlan({ ...refused, read: undefined, listed: true })).toBeNull();
    expect(skipPlan({ ...refused, read: { id: 'x', isCard: true }, listed: true })).toBeNull();
    // Had it skipped now, the emptied session would be planned again from the
    // stale list, and x asked again: exactly what the wait prevents.
    expect(plan([x])?.cards.map((c) => c.technique.id)).toEqual(['x']);

    // The list re-reads without x: the refusal alone skips it (the read may lag),
    // the session is dropped, and the re-plan from that list has nothing to freeze.
    expect(skipPlan({ ...refused, read: { id: 'x', isCard: true }, listed: false })).toEqual({
      cards: null,
    });
    expect(plan([])).toBeNull();
    // A refusal of another card never skips this one.
    expect(
      skipPlan({ ...refused, refusedId: 'y', read: { id: 'x', isCard: true }, listed: false }),
    ).toBeNull();
  });

  it('skipSessionCard: only the card on show, graded cards keep their places, an emptied session is dropped', () => {
    const card = (id: string) => ({ technique: { id, name: id }, srs: undefined });
    const [a, b, c] = [card('a'), card('b'), card('c')];
    const cards = [a, b, c];
    // a was graded (results.length = 1): b is on show.
    expect(skipSessionCard(cards, 1, 'b')).toEqual([a, c]);
    // Index and id disagree (a stale call): the queue comes back as it is.
    expect(skipSessionCard(cards, 1, 'c')).toBe(cards);
    expect(skipSessionCard(cards, 3, 'c')).toBe(cards);
    // The last card, after a graded one: the summary follows (results = 1 = cards).
    expect(skipSessionCard([a, b], 1, 'b')).toEqual([a]);
    // Nothing graded, nothing left: null (the screen plans again from live cards).
    expect(skipSessionCard([a], 0, 'a')).toBeNull();
  });
});

describe('the Review card switch keeps the history (SPEC §3: srs_state and review_log untouched)', () => {
  it('card → reference page → card: srs_state and review_log byte-identical; Review drops it, then restores it with its status', async () => {
    setSyncEngineForTesting(QUIET_ENGINE);
    const learned = srs('knee_cut', {
      ease_factor: 2.18,
      interval_days: 6,
      repetitions: 3,
      last_review: '2026-09-18T09:00:00.000Z',
      next_review: FUTURE,
      updated_seq: 41,
    });
    const db = memoryDb({
      positions: POSITIONS,
      techniques: [KNEE_CUT, UNDERHOOK],
      srs: [learned, srs('underhook_pass')],
      reviews: [
        review('r1', 'knee_cut', '2026-09-12T09:00:00.000Z'),
        review('r2', 'knee_cut', '2026-09-18T09:00:00.000Z'),
      ],
    });
    const history = () => ({
      srs: structuredClone([...db.srs_state.rows.values()]),
      reviews: structuredClone([...db.review_log.rows.values()]),
    });
    const before = history();
    const entry = async () => (await loadReviewCards()).find((c) => c.technique.id === 'knee_cut');
    const status = (await entry())?.status;
    expect(status).toBeDefined();

    const save = (reviewCard: boolean) =>
      writeTechnique({
        id: KNEE_CUT.id,
        position_id: KNEE_CUT.position_id,
        name: KNEE_CUT.name,
        type: editorTypeValue({ reviewCard, type: 'pass' }),
      });

    await save(false);
    expect(db.techniques.rows.get('knee_cut')?.type).toBe(REFERENCE_TYPE);
    expect(await entry()).toBeUndefined();
    expect(history()).toEqual(before);

    await save(true);
    expect(db.techniques.rows.get('knee_cut')?.type).toBe('pass');
    expect((await entry())?.status).toBe(status);
    expect(history()).toEqual(before);
    // Only the technique row was queued, twice; no review or srs op.
    expect([...db.outbox.rows.values()].map((op) => op.table)).toEqual([
      'techniques',
      'techniques',
    ]);
  });
});

// ─── Today (the due count, the week, the suggestion, the panels) ─────────────

describe('Today', () => {
  it('dueCount: reviewCards is the alive techniques minus the reference pages', () => {
    expect(aliveTechniques(INPUTS).map((t) => t.id)).toContain(PAGE.id);
    expect(reviewCards(INPUTS).map((t) => t.id)).toEqual(['knee_cut', 'underhook_pass']);
    expect(countDue(INPUTS, NOW_ISO)).toBe(2);
  });

  it('the week and totals: the page counts nowhere, not even its review today', () => {
    const model = buildTodayModel(INPUTS, NOW);
    expect(model.totalTechniques).toBe(2);
    // The weekly queue: the page's position is the theme, the page still is no card.
    expect(model.queueCount).toBe(2);
    expect(model.theme?.total).toBe(2);
    expect(model.reviewedTodayCount).toBe(1);
  });

  it('a deck of reference pages only is the empty-gameplan state', () => {
    const model = buildTodayModel({ ...INPUTS, techniques: [PAGE] }, NOW);
    expect(model.totalTechniques).toBe(0);
    expect(model.queueCount).toBe(0);
    expect(model.suggestion).toBeNull();
  });

  it('pickSuggestion never names a reference page (it would win: A-game, due, weakest)', () => {
    expect(pickSuggestion(INPUTS, NOW_ISO)?.technique.id).toBe('knee_cut');
    expect(pickSuggestion({ ...INPUTS, techniques: [PAGE] }, NOW_ISO)).toBeNull();
  });

  it('fadingAreas: a reference page’s old history never reads as fading', () => {
    // The cards were never reviewed, so nothing is measured once the page is out.
    expect(fadingAreas(INPUTS, NOW_ISO)).toEqual({ areas: [], evaluated: 0 });
    // Control: the same row as a card fades the position.
    const asCard = TECHNIQUES.map((t) => (t.id === PAGE.id ? { ...t, type: null } : t));
    expect(fadingAreas({ ...INPUTS, techniques: asCard }, NOW_ISO).evaluated).toBe(1);
  });

  it('buildFocusAreas (the weekly theme positions): counts are review cards only', () => {
    // Half Guard Top is the theme, and the page sits in it: it counts nowhere.
    expect(buildFocusAreas(INPUTS, NOW_ISO)).toEqual([
      { name: 'Half Guard Top', positionId: 'half_guard_top', dueCount: 2, totalCount: 2 },
    ]);
  });

  it('yesterdaysCaptures: the page is listed (it was captured) but never in `?ids=`', () => {
    const y = yesterdaysCaptures([], TECHNIQUES, POSITIONS, NOW);
    expect(y?.items.map((i) => i.id)).toEqual(['back_take_principles', 'knee_cut']);
    expect(y?.reviewHref).toBe('/review?ids=knee_cut');
    // Only a page captured: listed, nothing to review.
    const pageOnly = yesterdaysCaptures([], [PAGE], POSITIONS, NOW);
    expect(pageOnly?.count).toBe(1);
    expect(pageOnly?.reviewHref).toBeNull();
  });
});

// ─── Settings stats ──────────────────────────────────────────────────────────

describe('Settings computeSrsStats', () => {
  it('total cards, reviews, the status split and the hardest list skip the page', () => {
    const stats = computeSrsStats(POSITIONS, TECHNIQUES, SRS_ROWS, REVIEWS, NOW_ISO);
    expect(stats.totalCards).toBe(2);
    expect(stats.reviewedAtLeastOnce).toBe(0);
    expect(stats.totalReviews).toBe(1);
    expect(stats.avgEase).toBe(2.5);
    expect(stats.byStatus).toEqual({ new: 2, due: 0, mastered: 0, reviewing: 0, learning: 0 });
    expect(stats.hardest.map((h) => h.techniqueId)).toEqual(['knee_cut', 'underhook_pass']);
  });
});

// ─── The graph's material (map, meta edges, quiz, recall, quick-nav) ─────────

describe('graph material (shared/graph.ts prepare)', () => {
  const concept: ConceptRow = {
    id: 'frames',
    name: 'Frames',
    layer: 1,
    universal: 0,
    description: '',
    updated_at: T0,
    deleted_at: null,
  };
  const links: TechniqueConceptRow[] = ['knee_cut', 'back_take_principles'].map((id) => ({
    technique_id: id,
    concept_id: 'frames',
    updated_at: T0,
    deleted_at: null,
  }));

  it('an in-game-plan reference page is no node, no edge, no implicit leads-to target', () => {
    const elements = buildElements(POSITIONS, TECHNIQUES);
    const ids = elements.map((e) => e.data.id);
    expect(ids).toContain('knee_cut');
    expect(ids).not.toContain('back_take_principles');
    // Its leads_to was the only way to 'mount': no implicit position either.
    expect(ids).not.toContain('mount');
    expect(ids.filter((id) => id.includes('back_take_principles'))).toEqual([]);
    const meta = deriveMetaEdges(POSITIONS, TECHNIQUES);
    expect(meta.map((e) => e.data.id)).toEqual(['me_half_guard_top__side_control']);
  });

  it('the graph view (quick-nav, recall, focus, concepts) and the quiz never offer it', () => {
    const view = buildGraphView({
      positions: POSITIONS,
      techniques: TECHNIQUES,
      srsRows: SRS_ROWS,
      concepts: [concept],
      links,
      nowIso: NOW_ISO,
    });
    expect(view.nodes.has('back_take_principles')).toBe(false);
    expect(view.nodes.get('half_guard_top')?.children).toEqual(['knee_cut', 'underhook_pass']);
    expect(view.nodes.get('knee_cut')?.siblings).toEqual(['underhook_pass']);
    expect(view.concepts.find((c) => c.id === 'frames')?.nodes).toEqual(['knee_cut']);
    const quiz = planQuiz(view, NOW_ISO);
    expect(quiz.map((q) => q.tech)).toEqual(['knee_cut']);
  });
});

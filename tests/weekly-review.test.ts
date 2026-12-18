/**
 * Review under the weekly theme (SPEC §7 "Weekly theme"; owner decision
 * 2026-10-08): the queue's pools, the session key's theme part, the next
 * theme review, the theme derived from the emission's raw inputs — and the
 * screen's source contract that it ALWAYS plans with a theme.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  SESSION_COPY,
  buildQueue,
  effectiveMix,
  finishedDay,
  gradeReflected,
  finishedSessionIsStale,
  idsEmptyModel,
  isThemeCard,
  nextThemeReviewIso,
  planSession,
  replansStaleSummary,
  reviewThemeFor,
  sessionKeyFor,
  summaryQueueModel,
  themeLabel,
  withSessionGrades,
  type QueueCard,
  type QueueTheme,
  type SessionGrade,
  type SessionResult,
} from '../src/app/screens/review/reviewLogic';
import { POSITIONS, review, themeRow } from './helpers/weeklyThemeDeck';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NOW = '2026-10-08T10:00:00.000Z';
const PAST = '2026-10-01T10:00:00.000Z';
const SOON = '2026-10-09T10:00:00.000Z';
const LATER = '2026-10-30T10:00:00.000Z';
const NEXT_MONDAY = new Date(2026, 9, 12).toISOString();

function card(
  id: string,
  positionId: string,
  nextReview: string | undefined,
  leadsTo: string | null = null,
): QueueCard {
  return {
    technique: { id, name: id, position_id: positionId, leads_to: leadsTo },
    srs: nextReview === undefined ? undefined : { next_review: nextReview },
  };
}

const theme = (positionIds: string[], asked: string[] = []): QueueTheme => ({
  positionIds: new Set(positionIds),
  asked: new Set(asked),
});

const CARDS = [
  card('slx_due', 'single_leg_x', PAST),
  card('slx_new', 'single_leg_x', undefined),
  card('slx_later', 'single_leg_x', LATER),
  card('slx_asked', 'single_leg_x', LATER),
  card('entry', 'de_la_riva', LATER, 'Single Leg X'),
  card('mount_due', 'mount', PAST),
];
const ids = (queue: readonly QueueCard[]): string[] => queue.map((c) => c.technique.id);

describe('buildQueue under the weekly theme', () => {
  const slx = theme(['single_leg_x'], ['slx_asked']);

  it('the due pool is the weekly queue: theme cards due OR not yet asked this week', () => {
    // Most overdue first (a new card sorts first), then by next_review.
    expect(ids(buildQueue(CARDS, NOW, false, { theme: slx }))).toEqual([
      'slx_new',
      'slx_due',
      'entry',
      'slx_later',
    ]);
    // Cards outside the theme are never queued, due or not.
    expect(ids(buildQueue(CARDS, NOW, false, { theme: slx }))).not.toContain('mount_due');
  });

  it('?all=1 reviews ahead INSIDE the theme only', () => {
    expect(ids(buildQueue(CARDS, NOW, true, { theme: slx })).sort()).toEqual(
      ['entry', 'slx_asked', 'slx_due', 'slx_later', 'slx_new'].sort(),
    );
  });

  it('?ids= narrows the theme; an id outside it is ignored like an unknown one', () => {
    expect(
      ids(buildQueue(CARDS, NOW, false, { theme: slx, ids: ['slx_asked', 'mount_due'] })),
    ).toEqual(['slx_asked']);
  });

  it('an empty theme queues nothing (never the whole deck)', () => {
    expect(buildQueue(CARDS, NOW, false, { theme: theme([]) })).toEqual([]);
    expect(buildQueue(CARDS, NOW, true, { theme: theme([]) })).toEqual([]);
  });

  it('?cap keeps the first n after the theme pool', () => {
    expect(ids(buildQueue(CARDS, NOW, false, { theme: slx, cap: 2 }))).toEqual([
      'slx_new',
      'slx_due',
    ]);
  });

  it('without the option the pre-theme queue is kept byte for byte (the pure tests)', () => {
    expect(ids(buildQueue(CARDS, NOW, false))).toEqual(['slx_new', 'mount_due', 'slx_due']);
  });

  it('isThemeCard: own cards and entries (the position it leads into, by name)', () => {
    expect(isThemeCard(card('a', 'single_leg_x', PAST), slx)).toBe(true);
    expect(isThemeCard(card('b', 'de_la_riva', PAST, 'Single Leg X'), slx)).toBe(true);
    expect(isThemeCard(card('c', 'de_la_riva', PAST, 'Back Control'), slx)).toBe(false);
    // A structural card without a position never matches.
    expect(isThemeCard({ technique: { id: 'd', name: 'd' }, srs: undefined }, slx)).toBe(false);
  });
});

describe('the session key and the plan', () => {
  const base = { positionKey: '', all: false, mix: false, cap: null, ids: [] as string[] };

  it('the theme part is its sorted position ids — not its week', () => {
    expect(sessionKeyFor(base)).toBe('::0::0::::');
    expect(sessionKeyFor({ ...base, theme: [] })).toBe('::0::0::::::');
    expect(sessionKeyFor({ ...base, theme: ['single_leg_x', 'back_control'] })).toBe(
      sessionKeyFor({ ...base, theme: ['back_control', 'single_leg_x'] }),
    );
    expect(sessionKeyFor({ ...base, theme: ['mount'] })).not.toBe(
      sessionKeyFor({ ...base, theme: ['single_leg_x'] }),
    );
    // Encoded like the ids, so a separator never occurs inside a part.
    expect(sessionKeyFor({ ...base, theme: ['a,b'] })).not.toBe(
      sessionKeyFor({ ...base, theme: ['a', 'b'] }),
    );
  });

  it('planSession freezes the theme queue the emission plans with', () => {
    const plan = planSession({
      emission: { positionKey: '', cards: CARDS },
      positionKey: '',
      sessionKey: sessionKeyFor({ ...base, theme: ['single_leg_x'] }),
      activeSessionKey: null,
      nowIso: NOW,
      all: false,
      options: { theme: theme(['single_leg_x'], ['slx_asked']) },
    });
    expect(plan !== null ? ids(plan.cards) : []).toEqual([
      'slx_new',
      'slx_due',
      'entry',
      'slx_later',
    ]);
    // No theme: nothing to freeze — the live "pick a theme" state stays.
    expect(
      planSession({
        emission: { positionKey: '', cards: CARDS },
        positionKey: '',
        sessionKey: 'k',
        activeSessionKey: null,
        nowIso: NOW,
        all: false,
        options: { theme: theme([]) },
      }),
    ).toBeNull();
  });
});

describe('the next theme review and the ids empty state', () => {
  it('the soonest due theme card, or next Monday — whichever comes first', () => {
    const slx = theme(['single_leg_x']);
    const cards = [card('a', 'single_leg_x', LATER), card('b', 'single_leg_x', SOON)];
    expect(nextThemeReviewIso(cards, NOW, slx, NEXT_MONDAY)).toBe(SOON);
    expect(nextThemeReviewIso([card('a', 'single_leg_x', LATER)], NOW, slx, NEXT_MONDAY)).toBe(
      NEXT_MONDAY,
    );
    // Only theme cards count: a sooner card elsewhere never wins.
    expect(nextThemeReviewIso([card('m', 'mount', SOON)], NOW, slx, NEXT_MONDAY)).toBeNull();
  });

  it('idsEmptyModel counts inside the theme', () => {
    const model = idsEmptyModel(CARDS, NOW, null, false, theme(['mount']));
    expect(model).toMatchObject({ dueCount: 1, aheadCount: 1 });
    expect(model.body).toBe(SESSION_COPY.noIdsBody);
  });
});

describe('reviewThemeFor: the theme from the emission, for the week in force', () => {
  const WEEK = '2026-10-05';
  const reviews = [
    review('r1', 'classic_sweep', new Date(2026, 9, 6, 19).toISOString()),
    review('r2', 'tap_sweep', new Date(2026, 9, 2, 19).toISOString()), // last week
  ];

  it("this week's theme, its names, and the cards asked since local Monday 00:00", () => {
    const t = reviewThemeFor(
      { rows: [themeRow(WEEK, ['single_leg_x', 'back_control'])], positions: POSITIONS, reviews },
      WEEK,
    );
    expect(t.active).toMatchObject({
      carried: false,
      positionIds: ['back_control', 'single_leg_x'],
    });
    expect(t.names).toEqual(['Back Control', 'Single Leg X']);
    expect([...t.theme.positionIds]).toEqual(['back_control', 'single_leg_x']);
    expect([...t.theme.asked]).toEqual(['classic_sweep']);
  });

  it('a Sunday emission read on Monday: last week\'s reviews are not "asked" any more', () => {
    const t = reviewThemeFor(
      { rows: [themeRow('2026-09-28', ['single_leg_x'])], positions: POSITIONS, reviews },
      '2026-10-12',
    );
    expect(t.active?.carried).toBe(true);
    expect([...t.theme.asked]).toEqual([]);
  });

  it('no emission yet, or no theme ever: an empty theme', () => {
    for (const t of [
      reviewThemeFor(undefined, WEEK),
      reviewThemeFor({ rows: [], positions: POSITIONS, reviews }, WEEK),
    ]) {
      expect(t.active).toBeNull();
      expect(t.theme.positionIds.size).toBe(0);
      expect(t.names).toEqual([]);
    }
  });

  it('themeLabel: one line for one, two or many positions', () => {
    expect(themeLabel(['Single Leg X'])).toBe('Single Leg X');
    expect(themeLabel(['Half Guard Top', 'Half Guard Bottom'])).toBe(
      'Half Guard Top + Half Guard Bottom',
    );
    expect(themeLabel(['Mount', 'Back Control', 'Single Leg X'])).toBe('Mount +2');
  });
});

describe('finishedSessionIsStale: a summary from another day gives way to today (review #4)', () => {
  const TODAY = '2026-10-12';
  it('a session FINISHED on an earlier day — last Sunday included — is stale', () => {
    expect(finishedSessionIsStale('2026-10-11', TODAY)).toBe(true);
    expect(finishedSessionIsStale('2026-10-05', TODAY)).toBe(true);
  });
  it('a session finished today stays, whenever it was frozen (23:50 freeze, 00:05 last grade)', () => {
    expect(finishedSessionIsStale(TODAY, TODAY)).toBe(false);
  });
  it('a clock still on yesterday never makes a grade made today stale (round 5, #6)', () => {
    expect(finishedSessionIsStale('2026-10-13', TODAY)).toBe(false);
  });
  it('a running session (not finished) is never dropped', () => {
    expect(finishedSessionIsStale(undefined, TODAY)).toBe(false);
  });
});

describe("finishedDay: the last grade's own local day, never the render clock's (round 5, #6)", () => {
  it('the day of the last result, in local time', () => {
    const late = new Date(2026, 9, 11, 23, 59).toISOString();
    const early = new Date(2026, 9, 12, 0, 0, 35).toISOString();
    expect(finishedDay([{ reviewedAt: late }, { reviewedAt: early }])).toBe('2026-10-12');
    expect(finishedDay([{ reviewedAt: early }, { reviewedAt: late }])).toBe('2026-10-11');
  });
  it('nothing graded: no day', () => {
    expect(finishedDay([])).toBeUndefined();
  });
});

describe('replansStaleSummary: only the plain URL re-plans a stale summary in place (review #4)', () => {
  const TODAY = '2026-10-12';
  const stale = { finishedOn: '2026-10-11', todayKey: TODAY };
  it('a stale summary on the plain URL re-plans — whatever its filter', () => {
    expect(replansStaleSummary({ reviewAhead: false, ...stale })).toBe(true);
  });
  it('a review-ahead or ids summary stays: its own URL would re-ask the same pool', () => {
    expect(replansStaleSummary({ reviewAhead: true, ...stale })).toBe(false);
  });
  it('a fresh summary or a running session: nothing to re-plan', () => {
    expect(replansStaleSummary({ reviewAhead: false, finishedOn: TODAY, todayKey: TODAY })).toBe(
      false,
    );
    expect(
      replansStaleSummary({ reviewAhead: false, finishedOn: undefined, todayKey: TODAY }),
    ).toBe(false);
  });
});

describe('effectiveMix: an in-place re-plan carries the summary chip like "Keep going" (review #4)', () => {
  it('no re-plan pick: `?mix` when present, else the stored preference', () => {
    expect(effectiveMix('1', false, null)).toBe(true);
    expect(effectiveMix('0', true, null)).toBe(false);
    expect(effectiveMix(null, true, null)).toBe(true);
  });
  it("the query's re-plan pick wins — even over `?mix` (useMixChoice drops it on the next query)", () => {
    expect(effectiveMix(null, false, true)).toBe(true);
    expect(effectiveMix('1', true, false)).toBe(false);
    expect(effectiveMix('0', false, true)).toBe(true);
  });
});

describe("summaryQueueModel: the summary's way to today's queue and its Next due (review #4)", () => {
  const slx = theme(['single_leg_x']);
  const WEEK_START = new Date(2026, 9, 5).toISOString(); // NOW's local Monday 00:00
  type Grade = Partial<SessionGrade> & Pick<SessionGrade, 'techniqueId' | 'nextReview'>;
  const grade = (g: Grade): SessionGrade => ({ advanced: true, reviewedAt: NOW, ...g });
  const model = (
    cards: readonly QueueCard[],
    t: QueueTheme,
    results: readonly Grade[] = [],
    cap: number | null = null,
    at: { nowIso: string; askedSinceIso: string; nextWeekIso: string } = {
      nowIso: NOW,
      askedSinceIso: WEEK_START,
      nextWeekIso: NEXT_MONDAY,
    },
  ) => summaryQueueModel({ cards, results: results.map(grade), cap, theme: t, ...at });

  it('a review-ahead summary left on show into a new week: every theme card is queued again', () => {
    // Graded last Sunday 23:00 (review ahead), shown on Monday 09:00: the
    // grades are last week's, so nothing is asked in the new week yet.
    const monday = new Date(2026, 9, 12, 9, 0).toISOString();
    const sunday = new Date(2026, 9, 11, 23, 0).toISOString();
    const cards = [card('slx_a', 'single_leg_x', LATER), card('slx_b', 'single_leg_x', LATER)];
    const m = model(
      cards,
      slx, // the new week's asked set: empty (`reviewThemeFor` at Monday)
      [
        { techniqueId: 'slx_a', nextReview: LATER, reviewedAt: sunday },
        { techniqueId: 'slx_b', nextReview: LATER, reviewedAt: sunday },
      ],
      null,
      {
        nowIso: monday,
        askedSinceIso: new Date(2026, 9, 12).toISOString(),
        nextWeekIso: new Date(2026, 9, 19).toISOString(),
      },
    );
    expect(m.todayCount).toBe(2);
    expect(m.nextDueIso).toBe(monday);
  });

  it('the count is the plain session `startDueSession` starts: theme-scoped and capped', () => {
    expect(model(CARDS, slx, [], 2).todayCount).toBe(2);
    expect(model(CARDS, theme(['mount'])).todayCount).toBe(1);
  });

  it('an empty queue: nothing offered, Next due is the next theme review', () => {
    const asked = theme(
      ['single_leg_x'],
      ['slx_due', 'slx_new', 'slx_later', 'slx_asked', 'entry'],
    );
    // Due and new cards are queued whatever was asked: keep only scheduled ones.
    const cards = CARDS.filter((c) => !['slx_due', 'slx_new'].includes(c.technique.id));
    const m = model(cards, asked);
    expect(m.todayCount).toBe(0);
    expect(m.nextDueIso).toBe(nextThemeReviewIso(cards, NOW, asked, NEXT_MONDAY));
    expect(m.nextDueIso).toBe(NEXT_MONDAY);
    expect(m.nextReviewIso).toBe(NEXT_MONDAY);
  });

  it("the session's own grades beat a live read that has not re-run yet: no flash of today's queue", () => {
    // The summary renders right after the last grade: the read still shows
    // the card due and not asked. Its result says otherwise.
    const cards = [card('slx_due', 'single_leg_x', PAST)];
    const stale = model(cards, slx);
    expect(stale.todayCount).toBe(1);
    const graded = model(cards, slx, [{ techniqueId: 'slx_due', nextReview: SOON }]);
    expect(graded.todayCount).toBe(0);
    expect(graded.nextDueIso).toBe(SOON); // its new next review counts for "Next due"
    expect(graded.nextReviewIso).toBe(SOON); // …and is when the screen wakes
  });

  it('a live row newer than the grade wins: a later grade elsewhere is never pinned back (round 5, #4)', () => {
    // Graded q=2 last week (next review Thursday 09:00); the phone graded it
    // q=5 this morning, synced: the live row is a later grade's.
    const thuMorning = new Date(2026, 9, 8, 9, 0).toISOString();
    const phone = new Date(2026, 9, 8, 8, 0).toISOString();
    const synced: QueueCard = {
      technique: { id: 'slx_x', name: 'slx_x', position_id: 'single_leg_x', leads_to: null },
      srs: { next_review: LATER, last_review: phone },
    };
    const m = model([synced], theme(['single_leg_x'], ['slx_x']), [
      { techniqueId: 'slx_x', nextReview: thuMorning, reviewedAt: PAST },
    ]);
    expect(m.todayCount).toBe(0); // not "Review today's queue (1 card)"
    expect(m.nextDueIso).toBe(NEXT_MONDAY);
    // The reverse: a lapse graded elsewhere since makes it due — the summary says so.
    const lapsed: QueueCard = { ...synced, srs: { next_review: PAST, last_review: phone } };
    const r = model([lapsed], theme(['single_leg_x'], ['slx_x']), [
      { techniqueId: 'slx_x', nextReview: LATER, reviewedAt: PAST },
    ]);
    expect(r.todayCount).toBe(1);
  });

  it('a grade that only logged leaves the live row in charge (round 5, #4)', () => {
    const cards: QueueCard[] = [
      {
        technique: { id: 'slx_x', name: 'slx_x', position_id: 'single_leg_x', leads_to: null },
        srs: { next_review: PAST, last_review: PAST },
      },
    ];
    const m = model(cards, theme(['single_leg_x'], ['slx_x']), [
      { techniqueId: 'slx_x', nextReview: LATER, advanced: false },
    ]);
    expect(m.todayCount).toBe(1);
  });

  it('a grade from before this week is not "asked" this week: the card is queued again', () => {
    const cards = [card('slx_x', 'single_leg_x', LATER)];
    const lastWeek = new Date(2026, 9, 4, 23, 55).toISOString(); // Sunday 23:55
    const m = model(cards, slx, [
      { techniqueId: 'slx_x', nextReview: LATER, reviewedAt: lastWeek },
    ]);
    expect(m.todayCount).toBe(1);
  });

  it("the asked cut is the theme's own (`askedSince` from `askedSinceIso`) (round 5, #11)", () => {
    const cards = [card('slx_x', 'single_leg_x', LATER)];
    const at = (reviewedAt: string) =>
      model(cards, slx, [{ techniqueId: 'slx_x', nextReview: LATER, reviewedAt }]).todayCount;
    expect(at(WEEK_START)).toBe(0); // graded at the cut: asked this week
    expect(at(new Date(Date.parse(WEEK_START) - 1).toISOString())).toBe(1);
    // The same cut `reviewThemeFor` builds the theme's asked set with.
    expect(reviewThemeFor(undefined, '2026-10-05').askedSinceIso).toBe(WEEK_START);
  });

  it('a session result always carries its instant (round 5, #11)', () => {
    // @ts-expect-error `reviewedAt` is required: no grade counts as "just now".
    const missing: SessionResult = {
      techniqueId: 'x',
      techniqueName: 'x',
      quality: 4,
      advanced: true,
      nextReview: null,
    };
    expect(missing.reviewedAt).toBeUndefined();
  });
});

describe('the live read and the session grades (round 5, #4 and #7)', () => {
  const graded = (over: Partial<SessionGrade> = {}): SessionGrade => ({
    techniqueId: 'slx_x',
    advanced: true,
    nextReview: LATER,
    reviewedAt: NOW,
    ...over,
  });
  const WEEK = new Date(2026, 9, 5).toISOString(); // NOW's local Monday 00:00
  const row = (lastReview: string | null | undefined): QueueCard => ({
    technique: { id: 'slx_x', name: 'slx_x', position_id: 'single_leg_x', leads_to: null },
    srs: lastReview === undefined ? undefined : { next_review: PAST, last_review: lastReview },
  });

  it('gradeReflected: the row was advanced at or after the grade, or nothing is left to hold', () => {
    expect(gradeReflected(row(NOW), graded())).toBe(true);
    expect(gradeReflected(row(SOON), graded())).toBe(true); // a later grade
    expect(gradeReflected(row(PAST), graded())).toBe(false); // the read lags
    expect(gradeReflected(row(null), graded())).toBe(false);
    expect(gradeReflected(row(undefined), graded())).toBe(false); // a new card's first grade
    expect(gradeReflected(undefined, graded())).toBe(true); // gone from the read
    expect(gradeReflected(row(PAST), graded({ advanced: false }))).toBe(true); // logged only
  });

  it('withSessionGrades lays only what the read lacks', () => {
    const lagging = withSessionGrades([row(PAST)], [graded()]);
    expect(lagging[0]?.srs).toEqual({ next_review: LATER, last_review: NOW });
    const current = row(SOON);
    expect(withSessionGrades([current], [graded()])[0]).toBe(current);
  });

  it('planSession plans at once from a read that lacks the last grades — never the card just graded', () => {
    const plan = (cards: readonly QueueCard[], asked: string[], all = false) =>
      planSession({
        emission: { positionKey: '', cards },
        positionKey: '',
        sessionKey: 'k',
        activeSessionKey: null,
        nowIso: NOW,
        all,
        options: { theme: theme(['single_leg_x'], asked) },
        graded: [graded()],
        askedSinceIso: WEEK,
      });
    // The midnight re-plan right after the last grade, or after a pull that
    // left the row behind a grade not pushed yet: the read still has it due
    // and not asked. Laid over, it is neither — and nothing waits.
    const lagging = row(PAST);
    const other = card('slx_y', 'single_leg_x', PAST);
    expect(plan([lagging, other], [])?.cards).toEqual([other]);
    // Review ahead keeps every theme card, the read's own objects.
    const ahead = plan([lagging, other], [], true)?.cards ?? [];
    expect(ahead).toHaveLength(2);
    expect(ahead).toContain(lagging);
    // Once the read holds the grade, the same plan.
    const caughtUp: QueueCard = { ...row(NOW), srs: { next_review: LATER, last_review: NOW } };
    expect(plan([caughtUp, other], ['slx_x'])?.cards).toEqual([other]);
  });
});

describe('ReviewScreen source contract (the theme is the only review)', () => {
  const SCREEN = readFileSync(join(ROOT, 'src/app/screens/review/ReviewScreen.tsx'), 'utf8');

  it('the plan ALWAYS carries a theme: an empty one queues nothing, never the whole deck', () => {
    expect(SCREEN).toMatch(/theme: queueTheme,\s*\}\),\s*\[mix, cap, ids, queueTheme\]/);
    // Every count the empty states show is theme-scoped too: they read the
    // session view (`sessionView` — the queue theme, the session's grades laid
    // over it), the one the plan reads.
    expect(SCREEN).toMatch(
      /idsEmptyModel\(\s*view\.cards,\s*nowIso,\s*cap,\s*positionId !== undefined,\s*view\.theme,?\s*\)/,
    );
    const counts = SCREEN.match(/sessionCount\([^)]*\)/g) ?? [];
    expect(counts.length).toBeGreaterThan(0);
    for (const call of counts)
      expect(call).toMatch(/^sessionCount\(view\.cards,.*, view\.theme\)$/);
    expect(SCREEN).toMatch(/sessionView\(cards, queueTheme, graded, askedSinceIso\)/);
    expect(SCREEN).not.toContain('nextDueIso(');
  });

  it('the picker opens from the empty states and the summary, never from the card flow', () => {
    const at = SCREEN.indexOf('// ── Card flow');
    expect(at).toBeGreaterThan(0); // a renamed marker must fail, never pass vacuously
    expect(SCREEN.slice(at)).not.toContain('openPicker');
    expect(SCREEN).toContain('onChangeTheme={openPicker}');
  });

  it('the picker sits at ONE position in every state, so a state change never re-creates it (review #1)', () => {
    const from = SCREEN.indexOf('export default function ReviewScreen');
    const to = SCREEN.indexOf('// ─── Card stage');
    expect(from).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(from);
    const body = SCREEN.slice(from, to);
    // Every state the screen renders goes through `page(…)` — its fragment
    // holds the state's <Screen> first and the picker second, always — and
    // no state returns its JSX directly, nor places the picker itself.
    expect(body.match(/\breturn page\(\s*<Screen\b/g)?.length).toBe(9);
    expect(body).not.toMatch(/\breturn \(\s*</);
    expect(body).not.toMatch(/\{picker\}/);
    expect(body.match(/<LazyWeeklyThemePicker\b/g)).toHaveLength(1);
    expect(body).toMatch(
      /const page = \(screen: ReactNode\): ReactNode => \(\s*<>\s*\{screen\}\s*<LazyWeeklyThemePicker/,
    );
  });

  it('with no theme ever chosen, the pick prompt comes before every other empty state but the empty deck (review #5)', () => {
    const noTheme = SCREEN.indexOf('if (reviewTheme.active === null)');
    const ids = SCREEN.indexOf('if (noIds && !cards.some((card) => idSet.has(card.technique.id)))');
    const emptyDeck = SCREEN.indexOf('if (cards.length === 0)');
    expect(emptyDeck).toBeGreaterThan(0);
    expect(noTheme).toBeGreaterThan(emptyDeck);
    expect(ids).toBeGreaterThan(noTheme);
  });

  it('the screen runs on ONE wall-clock instant: every render branch and the freeze plan (review round 2, F1)', () => {
    // The plan re-runs when the instant moves — a card that comes due while
    // "Theme done for today" is on show freezes then, never a stuck spinner:
    // live in tests/theme-review5-fixes.test.tsx (#5).
    expect(SCREEN).toContain('const now = useWallClock({ freshOnMount: true });');
    // No second clock in the screen body (the query's superset read aside):
    // the one `new Date()` is a skip's own instant, stamped like a grade's.
    const at = SCREEN.indexOf('export default function ReviewScreen');
    expect(at).toBeGreaterThan(0); // a renamed marker must fail, never pass vacuously
    const body = SCREEN.slice(at);
    expect(body.match(/new Date\(\)|Date\.now\(\)/g) ?? []).toEqual(['new Date()']);
    expect(body).toContain('const skippedAt = new Date().toISOString();');
  });
});

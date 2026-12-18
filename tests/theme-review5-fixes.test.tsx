/**
 * Weekly-theme review round 5 (`/code-review max e3715ca..fbbd792`,
 * 2026-10-09), fixed on main. One regression test (or more) per finding, each
 * FAILING before its fix: `~/.claude/plans/matmind-specs/theme-review5-findings.md`
 * holds the scenarios.
 *
 * The screen tests mount the REAL ReviewScreen (tests/helpers/reviewHarness:
 * the real repo over an in-memory database, live reads that re-run after each
 * write) and drive it as the learner would: grade, tap, navigate.
 */
import { readFileSync } from 'node:fs';
import { useState } from 'react';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ReviewScreen from '../src/app/screens/review/ReviewScreen';
import { sessionParams, withMixParam } from '../src/app/screens/review/reviewLogic';
import { reviewMix } from '../src/app/screens/settings/settingsStore';
import type { TechniqueRow } from '../src/shared/types';
import { TabBar } from '../src/app/ui/layout/TabBar';
import { useWallClock } from '../src/app/ui/useWallClock';
import {
  holdLiveReads,
  installReviewDb,
  mountReview,
  releaseLiveReads,
  type MountedReview,
  type ReviewDb,
  type ReviewDbSeed,
} from './helpers/reviewHarness';
import { position, review, srs, technique, themeRow } from './helpers/weeklyThemeDeck';

vi.mock('dexie-react-hooks', async () => {
  const { useLiveQueryStandIn } = await import('./helpers/reviewHarness');
  return { useLiveQuery: useLiveQueryStandIn };
});
vi.mock('motion/react', async () => {
  const { motionStandIn } = await import('./helpers/reviewHarness');
  return motionStandIn();
});
vi.mock('../src/app/ui/kit/CountUp', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/ui/kit/CountUp')>()),
  CountUp: ({ value }: { value: number }) => String(value),
}));
/** How often the screen computes its summary model (#15). */
const counted = vi.hoisted(() => ({ summaryModels: 0 }));
vi.mock('../src/app/screens/review/reviewLogic', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/screens/review/reviewLogic')>();
  return {
    ...actual,
    summaryQueueModel: (...args: Parameters<typeof actual.summaryQueueModel>) => {
      counted.summaryModels += 1;
      return actual.summaryQueueModel(...args);
    },
  };
});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

/** A local instant of October 2026 (the 5th is a Monday). */
const at = (day: number, hour: number, minute = 0, second = 0): Date =>
  new Date(2026, 9, day, hour, minute, second);
const iso = (day: number, hour: number, minute = 0): string => at(day, hour, minute).toISOString();
const MONDAY = '2026-10-05';

const POSITIONS = [position('single_leg_x', 'Single Leg X'), position('mount', 'Mount')];
const NAMES: Record<string, string> = {
  classic_sweep: 'Classic Sweep',
  ankle_lock: 'Ankle Lock',
  s_sweep: 'S Sweep',
  deep_x_sweep: 'Deep X Sweep',
};
const card = (id: string): TechniqueRow =>
  technique(id, 'single_leg_x', { name: NAMES[id] ?? id, trigger: `When ${id}` });

/**
 * Single Leg X's cards, each asked this week (Monday 10:00) and next due at
 * `due` — a weekly theme deck whose queue SM-2 alone decides from Tuesday on.
 */
function seedDeck(due: Record<string, string>, extra: Partial<ReviewDbSeed> = {}): ReviewDb {
  const ids = Object.keys(due);
  return installReviewDb({
    positions: POSITIONS,
    techniques: ids.map(card),
    srs: ids.map((id) =>
      srs(id, {
        next_review: due[id] ?? iso(5, 10),
        last_review: iso(5, 10),
        interval_days: 2,
        repetitions: 2,
      }),
    ),
    reviews: ids.map((id, i) => review(`r-${i}`, id, iso(5, 10))),
    themes: [themeRow(MONDAY, ['single_leg_x'])],
    ...extra,
  });
}

let screen: MountedReview | null = null;
let db: ReviewDb;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(at(7, 19));
  reviewMix.set(false);
});

afterEach(async () => {
  await screen?.unmount();
  screen = null;
  vi.useRealTimers();
});

describe('harness: the real Review screen, live', () => {
  it('freezes the due theme cards, grades them and shows the summary', async () => {
    db = installReviewDb({
      positions: POSITIONS,
      techniques: [card('classic_sweep'), card('ankle_lock'), card('s_sweep')],
      themes: [themeRow(MONDAY, ['single_leg_x'])],
    });
    screen = await mountReview(ReviewScreen, '/review');
    expect(screen.text()).toContain('1/3');
    await screen.grade(4);
    expect(screen.text()).toContain('2/3');
    await screen.grade(4);
    await screen.grade(4);
    expect(screen.text()).toContain('Nice work.');
    expect(db.review_log.rows.size).toBe(3);
  });
});

// ─── A — The Mix pick of an in-place re-plan ─────────────────────────────────

describe('#1 an in-place Mix pick never comes back once the URL query changed', () => {
  /**
   * Wednesday 23:00 on the plain URL: the one due card is graded, and the
   * summary is left on show past midnight. Its re-plan in place finds
   * nothing due on Thursday: "Theme done for today", carrying the summary's
   * Mix pick.
   */
  async function themeDoneAfterMidnight(mixOn: boolean, url = '/review'): Promise<MountedReview> {
    vi.setSystemTime(at(7, 23));
    reviewMix.set(mixOn);
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: iso(9, 10) });
    const s = await mountReview(ReviewScreen, url);
    await s.grade(4);
    expect(s.text()).toContain('Nice work.');
    await s.advance(3_600_000); // Thursday 00:00
    expect(s.text()).toContain('Theme done for today');
    return s;
  }

  it('the Review tab after the "Theme done" chip: the stored choice, not the old pick', async () => {
    screen = await themeDoneAfterMidnight(true);
    expect(screen.mixChip()).toBe(true); // the summary's pick, carried
    await screen.tap(screen.button('Mix positions')); // OFF: ?mix=0 and the preference
    expect(screen.search()).toBe('?mix=0');
    expect(screen.mixChip()).toBe(false);
    await screen.tapReviewTab(); // back on the query the pick was made on
    expect(screen.search()).toBe('');
    expect(reviewMix.get()).toBe(false);
    expect(screen.mixChip()).toBe(false);
  });

  it('…and Back to the same query does not bring it back either', async () => {
    screen = await themeDoneAfterMidnight(true);
    await screen.tap(screen.button('Mix positions')); // a replace: ?mix=0 over ''
    await screen.go('/review?position=single_leg_x');
    await screen.go(-1);
    expect(screen.search()).toBe('?mix=0');
    await screen.go('/review');
    expect(screen.search()).toBe('');
    expect(screen.mixChip()).toBe(false);
  });

  it('a running session is never re-keyed by an old pick (a Review-tab tap keeps it)', async () => {
    vi.setSystemTime(at(7, 23));
    db = seedDeck({
      classic_sweep: iso(7, 10),
      ankle_lock: at(8, 0, 0, 0).toISOString(),
      s_sweep: at(8, 0, 0, 0).toISOString(),
    });
    screen = await mountReview(ReviewScreen, '/review');
    await screen.grade(4); // Wednesday's summary, Mix off
    await screen.advance(3_600_000); // Thursday: re-planned in place, the pick is "off"
    expect(screen.text()).toContain('1/2');
    await screen.go('/review?mix=1'); // a link with ?mix=1: a new session, mixed
    await screen.grade(4);
    expect(screen.text()).toContain('2/2');
    reviewMix.set(true); // the stored choice is "on" now
    await screen.tapReviewTab();
    expect(screen.search()).toBe('');
    // Still the session that was running: mixed, its second card on show.
    expect(screen.text()).toContain('2/2');
  });
});

describe('#9 the contract states the Mix rule the code runs', () => {
  it('SPEC §7: the in-place pick wins over `?mix` itself, inside the `?mix` rules', () => {
    const spec = read('docs/SPEC.md');
    const from = spec.indexOf('**Queue options**');
    const to = spec.indexOf('`?cap=<n>` keeps the first n cards', from);
    expect(from).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(from);
    const rules = spec.slice(from, to);
    expect(rules).toContain('one choice wins over all three, `?mix` included');
    expect(rules).toContain('which drops it for good (`useMixChoice`, `effectiveMix`)');
    // The screen's header says the same, in the same order.
    expect(read('src/app/screens/review/ReviewScreen.tsx')).toContain(
      "pick of a re-plan in place when the URL's query holds one, else `?mix`",
    );
  });
});

describe('#10 the Mix wiring, live (was a source pin): re-read per URL query, never on its own', () => {
  it('the summary chip never re-plans the finished session; the next query plans with it', async () => {
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: iso(7, 11), s_sweep: iso(9, 10) });
    screen = await mountReview(ReviewScreen, '/review?position=single_leg_x');
    await screen.grade(4);
    await screen.grade(4);
    expect(screen.mixChip()).toBe(false);
    await screen.tap(screen.button('Mix positions'));
    expect(reviewMix.get()).toBe(true);
    // Not a live read: the finished session is not re-keyed under the learner.
    expect(screen.text()).toContain('Nice work.');
    expect(screen.mixChip()).toBe(true);
    // The Review tab is a new query: the plan reads the stored choice again.
    await screen.tapReviewTab();
    expect(screen.text()).toContain('Theme done for today');
    expect(screen.mixChip()).toBe(true);
  });
});

describe('#10 the stale summary, live (was a source pin): only the plain URL re-plans in place', () => {
  it("past midnight, a plain summary gives way to today's queue — no URL written", async () => {
    vi.setSystemTime(at(7, 23));
    db = seedDeck({
      classic_sweep: iso(7, 10),
      ankle_lock: at(8, 0, 0, 0).toISOString(),
      s_sweep: iso(9, 10),
    });
    screen = await mountReview(ReviewScreen, '/review');
    await screen.grade(4);
    const key = screen.locationKey();
    await screen.advance(3_600_000); // Thursday 00:00
    expect(screen.text()).toContain('1/1');
    expect(screen.search()).toBe('');
    expect(screen.locationKey()).toBe(key); // the picker's history entry may be current
  });

  it("an ids summary stays past midnight, and offers today's queue instead", async () => {
    vi.setSystemTime(at(7, 23));
    db = seedDeck({ classic_sweep: iso(9, 10), ankle_lock: at(8, 0, 0, 0).toISOString() });
    screen = await mountReview(ReviewScreen, '/review?ids=classic_sweep');
    await screen.grade(4);
    expect(screen.text()).toContain('Nice work.');
    expect(screen.hasButton('Review today’s queue')).toBe(false);
    await screen.advance(3_600_000); // Thursday 00:00: Ankle Lock comes due
    expect(screen.text()).toContain('Nice work.');
    expect(screen.search()).toBe('?ids=classic_sweep');
    expect(screen.button('Review today’s queue').textContent).toContain('(1 card)');
  });
});

// ─── B — The wall clock and the day a session finished ───────────────────────

describe('#2 the first tap after a sleep lands on what the learner saw', () => {
  it('a focus, a pointerdown or a key after a lid sleep never re-plans the summary under it', async () => {
    vi.setSystemTime(at(7, 23, 50));
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: iso(9, 10) });
    screen = await mountReview(ReviewScreen, '/review');
    await screen.grade(4);
    expect(screen.text()).toContain('Nice work.');
    vi.setSystemTime(at(8, 7, 30)); // the lid opens on Thursday: no timer has run
    for (const type of ['focus', 'pointerdown', 'keydown']) {
      await screen.fireWindow(type);
      expect(screen.text()).toContain('Nice work.');
    }
    await screen.tap(screen.button('Done'));
    expect(screen.text()).toBe('home');
  });
});

describe("#6 a finished session's day is its last grade's own", () => {
  it('a grade made right after a short sleep past midnight keeps its summary', async () => {
    vi.setSystemTime(at(7, 23, 59, 10));
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: iso(9, 10) });
    screen = await mountReview(ReviewScreen, '/review');
    await screen.advance(30_000); // 23:59:40: the lid closes…
    vi.setSystemTime(at(8, 0, 0, 35)); // …opens at 00:00:30; the last grade at 00:00:35
    await screen.grade(4);
    expect(screen.text()).toContain('Nice work.');
    await screen.advance(30_000); // the midnight timer and the heartbeat catch up
    expect(screen.text()).toContain('Nice work.');
  });
});

// ─── C — The summary's queue and the live read ───────────────────────────────

describe("#4 the summary never pins a card back to this session's grade once a later one synced", () => {
  it('a review-ahead summary on show into the next day: the phone grade since wins', async () => {
    vi.setSystemTime(at(11, 21)); // Sunday 21:00
    db = seedDeck({ classic_sweep: iso(14, 10) });
    screen = await mountReview(ReviewScreen, '/review?all=1');
    await screen.grade(2); // a lapse: next review Monday 21:00
    expect(screen.text()).toContain('Nice work.');
    await screen.advance(12 * 3_600_000); // Monday 09:00
    // The phone graded it 5 at 09:00, and sync folded that later grade in.
    await db.write((d) => {
      d.srs_state.rows.set(
        'classic_sweep',
        srs('classic_sweep', {
          next_review: iso(13, 9),
          last_review: iso(12, 9),
          interval_days: 1,
          repetitions: 1,
        }),
      );
      d.review_log.rows.set('phone', review('phone', 'classic_sweep', iso(12, 9)));
    });
    await screen.advance(13 * 3_600_000); // Monday 22:00: this session's 21:00 is past
    expect(screen.text()).toContain('Nice work.');
    expect(screen.hasButton('Review today’s queue')).toBe(false);
    expect(screen.text()).toContain('Next duetomorrow');
  });
});

describe('#5 a card that comes due while the screen is on show is offered then', () => {
  it('the summary finished at 19:05 offers the card due at 19:12, at 19:12', async () => {
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: iso(7, 19, 12) });
    screen = await mountReview(ReviewScreen, '/review');
    vi.setSystemTime(at(7, 19, 5));
    await screen.grade(4);
    expect(screen.text()).toContain('Nice work.');
    expect(screen.hasButton('Review today’s queue')).toBe(false);
    expect(screen.text()).toContain('Next duetoday');
    await screen.advance(7 * 60_000); // 19:12
    expect(screen.button('Review today’s queue').textContent).toContain('(1 card)');
  });

  it('"Theme done for today" freezes the card due at 19:12, at 19:12', async () => {
    db = seedDeck({ classic_sweep: iso(7, 19, 12), ankle_lock: iso(9, 10) });
    screen = await mountReview(ReviewScreen, '/review');
    expect(screen.text()).toContain('Theme done for today');
    await screen.advance(12 * 60_000 - 1_000);
    expect(screen.text()).toContain('Theme done for today');
    await screen.advance(1_000);
    expect(screen.text()).toContain('1/1');
  });
});

describe('#7 a re-plan right after the last grade never asks that card again', () => {
  it('the midnight re-plan waits for the live read to hold the grade made at 23:59:59', async () => {
    vi.setSystemTime(at(7, 23, 59, 0));
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: at(8, 0, 0, 0).toISOString() });
    screen = await mountReview(ReviewScreen, '/review');
    expect(screen.text()).toContain('1/1');
    await screen.advance(59_000); // 23:59:59
    holdLiveReads(); // the grade commits; the live read has not re-run yet
    await screen.grade(4);
    expect(screen.text()).toContain('Nice work.');
    await screen.advance(1_000); // 00:00: the summary is stale, re-planned in place
    releaseLiveReads();
    await screen.settle();
    expect(screen.text()).toContain('1/1');
    expect(screen.text()).toContain('When ankle_lock');
    expect(screen.text()).not.toContain('When classic_sweep');
  });
});

describe('#15 the summary model is computed once per change of its inputs', () => {
  it('a chip tap re-renders the summary without computing its queue again', async () => {
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: iso(9, 10) });
    screen = await mountReview(ReviewScreen, '/review');
    await screen.grade(4);
    expect(screen.text()).toContain('Nice work.');
    const computed = counted.summaryModels;
    await screen.tap(screen.button('Mix positions'));
    await screen.tap(screen.button('Mix positions'));
    expect(screen.mixChip()).toBe(false);
    expect(counted.summaryModels).toBe(computed);
  });
});

// ─── E — One way to another session, one count of it ─────────────────────────

describe('#13 every way on builds its URL with sessionParams and counts it with sessionCount', () => {
  it('sessionParams: ids dropped, all set or dropped, position and cap kept, mix only when given', () => {
    const prev = new URLSearchParams('position=single_leg_x&ids=a&ids=b&cap=3&all=1&mix=1');
    expect(sessionParams(prev, { all: false }).toString()).toBe(
      'position=single_leg_x&cap=3&mix=1',
    );
    expect(sessionParams(prev, { all: true, mix: false }).toString()).toBe(
      'position=single_leg_x&cap=3&all=1&mix=0',
    );
    expect(sessionParams(new URLSearchParams('ids=a'), { all: true }).toString()).toBe('all=1');
    expect(withMixParam(new URLSearchParams('all=1'), true).toString()).toBe('all=1&mix=1');
    expect(prev.toString()).toContain('ids=a'); // never mutated
  });

  it('the ids empty state\'s "Review due" starts the capped due session it counts — no Mix written', async () => {
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: iso(7, 11), s_sweep: iso(9, 10) });
    screen = await mountReview(ReviewScreen, '/review?ids=nope&cap=1');
    expect(screen.text()).toContain('Nothing to review here');
    const due = screen.button('Review due');
    expect(due.textContent).toContain('(1 card)'); // capped like the session it starts
    expect(screen.button('Review ahead').textContent).toContain('(1 card)');
    await screen.tap(due);
    expect(screen.search()).toBe('?cap=1');
    expect(screen.text()).toContain('1/1');
  });

  it('the ids empty state\'s "Review ahead" starts review ahead over the theme', async () => {
    db = seedDeck({ classic_sweep: iso(9, 10), ankle_lock: iso(10, 10) });
    screen = await mountReview(ReviewScreen, '/review?ids=nope');
    expect(screen.hasButton('Review due')).toBe(false);
    await screen.tap(screen.button('Review ahead (2 cards)'));
    expect(screen.search()).toBe('?all=1');
    expect(screen.text()).toContain('1/2');
  });

  it('"Keep going" and an ids summary\'s "Review today\'s queue" carry the summary\'s Mix pick', async () => {
    vi.setSystemTime(at(7, 23));
    db = seedDeck({ classic_sweep: iso(9, 10), ankle_lock: at(8, 0, 0, 0).toISOString() });
    screen = await mountReview(ReviewScreen, '/review?ids=classic_sweep');
    await screen.grade(4);
    await screen.tap(screen.button('Mix positions')); // ON for the next session
    await screen.advance(3_600_000); // Thursday: Ankle Lock is due
    await screen.tap(screen.button('Review today’s queue'));
    expect(screen.search()).toBe('?mix=1');
    expect(screen.text()).toContain('1/1');
    await screen.grade(4);
    await screen.tap(screen.button('Mix positions')); // OFF for the next one
    await screen.tap(screen.button('Keep going'));
    expect(screen.search()).toBe('?mix=0&all=1');
    expect(screen.text()).toContain('1/2');
  });
});

describe('#3 the "Theme done" Mix chip always toggles, whatever pick it inherited', () => {
  it('on ?mix=1 with an in-place pick "off", a tap turns it on', async () => {
    vi.setSystemTime(at(7, 23));
    reviewMix.set(true);
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: iso(9, 10) });
    screen = await mountReview(ReviewScreen, '/review?mix=1');
    await screen.grade(4);
    expect(screen.mixChip()).toBe(true);
    await screen.tap(screen.button('Mix positions')); // the summary chip: OFF for the next session
    expect(screen.mixChip()).toBe(false);
    await screen.advance(3_600_000); // Thursday: nothing due, the pick "off" carried
    expect(screen.text()).toContain('Theme done for today');
    expect(screen.mixChip()).toBe(false);
    await screen.tap(screen.button('Mix positions'));
    expect(reviewMix.get()).toBe(true);
    expect(screen.mixChip()).toBe(true);
    await screen.tap(screen.button('Mix positions'));
    expect(reviewMix.get()).toBe(false);
    expect(screen.mixChip()).toBe(false);
  });
});

// ─── The adversarial review of these fixes (round 5, second pass) ────────────

/**
 * A pull of another device's earlier grade of `id` (18:58), folded on the
 * server without this device's still-unpushed one: sync applies srs_state
 * rows always, and skips the refold of a technique with a pending review —
 * so the mirror's row stays BEHIND the local grade until the next sync, and
 * offline at the gym nothing comes.
 */
async function pullOlderServerRow(id: string): Promise<void> {
  await db.write((d) => {
    d.srs_state.rows.set(
      id,
      srs(id, {
        next_review: iso(8, 18, 58),
        last_review: iso(7, 18, 58),
        interval_days: 1,
        repetitions: 3,
      }),
    );
    d.review_log.rows.set('laptop', review('laptop', id, iso(7, 18, 58)));
  });
  await screen?.settle();
}

describe('R1 a live read that stays behind a local grade never leaves Review on a spinner', () => {
  it('"Keep going" after a pulled older srs row plans review ahead at once', async () => {
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: iso(7, 11), s_sweep: iso(9, 10) });
    screen = await mountReview(ReviewScreen, '/review');
    await screen.grade(4);
    await screen.grade(4); // ankle_lock at 19:00, its review still pending
    expect(screen.text()).toContain('Nice work.');
    await pullOlderServerRow('ankle_lock');
    await screen.tap(screen.button('Keep going'));
    expect(screen.search()).toBe('?all=1&mix=0');
    expect(screen.text()).toContain('1/3');
  });

  it("the midnight re-plan after a pulled older srs row plans today's queue, without that card", async () => {
    vi.setSystemTime(at(7, 23));
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: at(8, 0, 0, 0).toISOString() });
    screen = await mountReview(ReviewScreen, '/review');
    await screen.grade(4); // classic_sweep at 23:00
    await pullOlderServerRow('classic_sweep');
    await screen.advance(3_600_000); // Thursday 00:00
    expect(screen.text()).toContain('1/1');
    expect(screen.text()).toContain('When ankle_lock');
  });

  it("a lagging read at midnight: today's queue at once, without the card just graded", async () => {
    vi.setSystemTime(at(7, 23, 59, 0));
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: at(8, 0, 0, 0).toISOString() });
    screen = await mountReview(ReviewScreen, '/review');
    await screen.advance(59_000);
    holdLiveReads();
    await screen.grade(4);
    await screen.advance(1_000); // 00:00 — the read still holds yesterday's row
    expect(screen.text()).toContain('1/1');
    expect(screen.text()).toContain('When ankle_lock');
    releaseLiveReads();
  });
});

describe('R4 a session its last SKIP finished after midnight keeps its summary', () => {
  it('graded at 23:59, its last card skipped at 00:00:30: the summary stays', async () => {
    vi.setSystemTime(at(7, 23, 59, 0));
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: iso(7, 11) });
    screen = await mountReview(ReviewScreen, '/review');
    expect(screen.text()).toContain('1/2');
    await screen.grade(4); // classic_sweep, Wednesday 23:59
    await screen.advance(90_000); // Thursday 00:00:30: a running session is never dropped
    expect(screen.text()).toContain('2/2');
    // Ankle Lock becomes a reference page on another device (pulled): skipped.
    await db.write((d) => {
      const row = d.techniques.rows.get('ankle_lock');
      if (row !== undefined) d.techniques.rows.set('ankle_lock', { ...row, type: 'reference' });
    });
    await screen.settle();
    expect(screen.text()).toContain('Nice work.');
    await screen.advance(60 * 60_000); // and it stays: it finished today
    expect(screen.text()).toContain('Nice work.');
  });
});

// ─── The second adversarial pass (round 5) ───────────────────────────────────

/**
 * Like `pullOlderServerRow`, but the pulled row is DUE: the laptop graded the
 * card Tuesday 18:58 with a one-day interval, and its row lands while this
 * device's grade of the same card is still pending.
 */
async function pullDueServerRow(id: string): Promise<void> {
  await db.write((d) => {
    d.srs_state.rows.set(
      id,
      srs(id, {
        next_review: iso(7, 18, 58),
        last_review: iso(6, 18, 58),
        interval_days: 1,
        repetitions: 1,
      }),
    );
    d.review_log.rows.set('laptop', review('laptop', id, iso(6, 18, 58)));
  });
  await screen?.settle();
}

describe('S1 the screen reads ONE view of the queue: the plan and every state it shows', () => {
  it('a pulled DUE row behind the grade: past midnight, "Theme done for today" — not a spinner', async () => {
    vi.setSystemTime(at(7, 23));
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: iso(9, 10) });
    screen = await mountReview(ReviewScreen, '/review');
    await screen.grade(4); // 23:00, its review still pending
    await pullDueServerRow('classic_sweep');
    expect(screen.text()).toContain('Nice work.');
    await screen.advance(3_600_000); // Thursday 00:00: the plain summary re-plans in place
    expect(screen.text()).toContain('Theme done for today');
  });

  it('an ids empty state never offers the card just graded as due', async () => {
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: iso(9, 10) });
    screen = await mountReview(ReviewScreen, '/review');
    await screen.grade(4); // classic_sweep at 19:00, pending
    await pullDueServerRow('classic_sweep');
    await screen.go('/review?ids=nope');
    expect(screen.text()).toContain('Nothing to review here');
    expect(screen.hasButton('Review due')).toBe(false);
  });
});

/** A tab bar (a clock consumer) is up; Review mounts on a tap, like a navigation. */
function ShellThenReview() {
  const [open, setOpen] = useState(false);
  const now = useWallClock();
  if (open) return <ReviewScreen />;
  return (
    <button type="button" onClick={() => setOpen(true)}>
      open {now.toISOString()}
    </button>
  );
}

describe('S3 Review plans from the wall clock at its mount, not an older shared instant', () => {
  it('a card that came due 15 s before Review opens is in the session it freezes', async () => {
    db = seedDeck({ classic_sweep: iso(7, 18), ankle_lock: at(7, 19, 0, 30).toISOString() });
    screen = await mountReview(ShellThenReview, '/review');
    expect(screen.text()).toContain(`open ${at(7, 19).toISOString()}`);
    await screen.advance(45_000); // 19:00:45 — Ankle Lock has been due for 15 s
    await screen.tap(screen.button('open'));
    expect(screen.text()).toContain('1/2');
  });
});

// ─── The third adversarial pass (round 5) ────────────────────────────────────

describe('T2 a Review that stays open re-plans from an instant no theme card came due after', () => {
  it('30 min on a filtered summary, then the Review tab: the card due meanwhile is frozen too', async () => {
    const mountCard = (id: string): TechniqueRow =>
      technique(id, 'mount', { name: id, trigger: `When ${id}` });
    const due: Record<string, string> = {
      slx_a: iso(7, 18),
      mnt_a: iso(7, 18, 30),
      mnt_b: iso(7, 19, 10), // comes due 10 minutes in
    };
    db = installReviewDb({
      positions: POSITIONS,
      techniques: [card('slx_a'), mountCard('mnt_a'), mountCard('mnt_b')],
      srs: Object.keys(due).map((id) =>
        srs(id, {
          next_review: due[id] ?? iso(5, 10),
          last_review: iso(5, 10),
          interval_days: 2,
          repetitions: 2,
        }),
      ),
      reviews: Object.keys(due).map((id, i) => review(`r-${i}`, id, iso(5, 10))),
      themes: [themeRow(MONDAY, ['single_leg_x', 'mount'])],
    });
    screen = await mountReview(ReviewScreen, '/review?position=single_leg_x', TabBar);
    const badge = (): string => screen?.container.byClass('k-badge__count')?.textContent ?? '';
    expect(screen.text()).toContain('1/1');
    await screen.grade(4);
    expect(screen.text()).toContain('Nice work.');
    expect(badge()).toBe('1'); // Mount's due card
    await screen.advance(10 * 60_000); // 19:10: the tab bar's wake — Mount B comes due
    expect(badge()).toBe('2');
    await screen.advance(20 * 60_000); // 19:30, the summary still on show
    await screen.tapReviewTab();
    expect(screen.search()).toBe('');
    expect(screen.text()).toContain('1/2');
  });
});

describe('the session bar names the theme, and a review ahead says so (review 2026-12-17, C3)', () => {
  const note = (): string | undefined =>
    [...(screen?.container.walk() ?? [])].find(
      (el) => (el.getAttribute('class') ?? '') === 'k-session__note',
    )?.textContent;

  it('the week’s queue: the theme', async () => {
    db = seedDeck({ classic_sweep: iso(7, 10), ankle_lock: iso(7, 10) });
    screen = await mountReview(ReviewScreen, '/review');
    expect(note()).toBe('Single Leg X');
  });

  it('ahead of time: the theme, then "review ahead"', async () => {
    db = seedDeck({ classic_sweep: iso(9, 10) });
    screen = await mountReview(ReviewScreen, '/review?all=1');
    expect(note()).toBe('Single Leg X · review ahead');
  });
});

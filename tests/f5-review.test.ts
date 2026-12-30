/**
 * F5 tests: Review session pure logic (SPEC §7) — queue building (due
 * ordering, ?all=1 review-ahead), zero-due next-due lookup, session summary,
 * grade labels, date formatting. Phase 3 (spec §2.2–2.4, §6): queue options
 * (?mix interleave + confusables, ?cap, ?ids), session keys, the situation
 * front, drill links, session insights and the summary copy. Phase 5 (spec
 * §7.3): the P12 `mastery` progress on insight rows, and its summary tag
 * (plain-node `renderToStaticMarkup`, as tests/f5-review-card.test.tsx does).
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { MotionConfig } from 'motion/react';
import { describe, expect, it } from 'vitest';
import {
  isSelfTestSearch,
  techniqueEditPath,
  techniquePath,
  techniqueSelfTestPath,
} from '../src/app/nav';
import { parseDeepLink } from '../src/app/screens/graph/urlState';
import { ReviewSummaryView } from '../src/app/screens/review/ReviewScreen';
import {
  agreement,
  buildQueue,
  cardFront,
  formatNextDue,
  GRADES,
  interleave,
  isCardDue,
  localDayDiff,
  nextDueIso,
  parseCap,
  planSession,
  queueSortKey,
  SESSION_COPY,
  sessionInsights,
  sessionKeyFor,
  situationGaps,
  summarizeSession,
  SUMMARY_COPY,
  type QueueCard,
  type QueueOptions,
  type SessionResult,
} from '../src/app/screens/review/reviewLogic';
import { CARD_COPY, drillHrefs, hasTrigger, situationFor } from '../src/shared/situation';
import { SM2_MAX_NEXT_REVIEW } from '../src/shared/constants';
import { localDayKey as sharedLocalDayKey, masteryProgress } from '../src/shared/srs';
import type { PositionRow, TechniqueRow } from '../src/shared/types';

/** The migrated real deck (gitignored: present on the owner's machine). */
const SEED_PATH = fileURLToPath(new URL('../scripts/migrate/seed.json', import.meta.url));

const NOW = '2026-07-09T10:00:00.000Z';

function card(id: string, nextReview: string | null, name?: string): QueueCard {
  return {
    technique: { id, name: name ?? id },
    srs: nextReview === null ? undefined : { next_review: nextReview },
  };
}

describe('isCardDue / queueSortKey', () => {
  it('missing srs row is due (new card) and sorts as most overdue', () => {
    const fresh = card('a', null);
    expect(isCardDue(fresh, NOW)).toBe(true);
    expect(queueSortKey(fresh)).toBe('');
  });

  it('next_review <= now is due; strictly future is not', () => {
    expect(isCardDue(card('a', NOW), NOW)).toBe(true);
    expect(isCardDue(card('a', '2026-07-08T00:00:00.000Z'), NOW)).toBe(true);
    expect(isCardDue(card('a', '2026-07-10T00:00:00.000Z'), NOW)).toBe(false);
  });
});

describe('buildQueue — due session (§7)', () => {
  const overdueOld = card('old', '2026-07-01T08:00:00.000Z');
  const overdueRecent = card('recent', '2026-07-09T09:00:00.000Z');
  const brandNew = card('new_card', null);
  const future = card('future', '2026-07-12T08:00:00.000Z');

  it('keeps only due cards, most overdue first, missing srs first of all', () => {
    const queue = buildQueue([future, overdueRecent, brandNew, overdueOld], NOW, false);
    expect(queue.map((c) => c.technique.id)).toEqual(['new_card', 'old', 'recent']);
  });

  it('returns empty when nothing is due', () => {
    expect(buildQueue([future], NOW, false)).toEqual([]);
  });

  it('breaks ties on technique name for a stable order', () => {
    const a = card('x', '2026-07-01T08:00:00.000Z', 'Beta');
    const b = card('y', '2026-07-01T08:00:00.000Z', 'Alpha');
    const queue = buildQueue([a, b], NOW, false);
    expect(queue.map((c) => c.technique.name)).toEqual(['Alpha', 'Beta']);
  });

  it('does not mutate the input array', () => {
    const input = [future, overdueOld];
    buildQueue(input, NOW, false);
    expect(input.map((c) => c.technique.id)).toEqual(['future', 'old']);
  });
});

describe('buildQueue — review-ahead ?all=1 (§7)', () => {
  it('includes every card, soonest next_review first', () => {
    const queue = buildQueue(
      [
        card('c', '2026-07-20T00:00:00.000Z'),
        card('a', null),
        card('b', '2026-07-10T00:00:00.000Z'),
      ],
      NOW,
      true,
    );
    expect(queue.map((c) => c.technique.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('planSession (§7 frozen queue — never freeze empty or stale)', () => {
  const due = card('due_a', '2026-07-01T00:00:00.000Z');
  const future = card('future_b', '2026-08-01T00:00:00.000Z');
  const base = {
    positionKey: '',
    sessionKey: '::0',
    activeSessionKey: null,
    nowIso: NOW,
    all: false,
  };

  it('waits while the loader has not emitted yet', () => {
    expect(planSession({ ...base, emission: undefined })).toBeNull();
  });

  it('never freezes from an EMPTY emission (fresh install mid-bootstrap)', () => {
    // Pre-fix, a first [] emission froze a 0-card session that never
    // un-stuck once bootstrap filled the mirror.
    expect(planSession({ ...base, emission: { positionKey: '', cards: [] } })).toBeNull();
  });

  it('ignores emissions still tagged with the PREVIOUS ?position filter', () => {
    // dexie-react-hooks keeps the last result across dep changes — an
    // in-place filter change must not freeze the old filter's cards.
    expect(
      planSession({
        ...base,
        positionKey: 'half_guard_top',
        sessionKey: 'half_guard_top::0',
        emission: { positionKey: '', cards: [due] },
      }),
    ).toBeNull();
  });

  it('freezes a due queue once a matching non-empty emission arrives', () => {
    const plan = planSession({ ...base, emission: { positionKey: '', cards: [future, due] } });
    expect(plan?.key).toBe('::0');
    expect(plan?.cards.map((c) => c.technique.id)).toEqual(['due_a']);
  });

  it('does not re-freeze while the active session matches the URL', () => {
    expect(
      planSession({
        ...base,
        activeSessionKey: '::0',
        emission: { positionKey: '', cards: [due] },
      }),
    ).toBeNull();
  });

  it('zero-due stays live (no session); review-ahead freezes every card', () => {
    expect(planSession({ ...base, emission: { positionKey: '', cards: [future] } })).toBeNull();
    const ahead = planSession({
      ...base,
      sessionKey: '::1',
      all: true,
      emission: { positionKey: '', cards: [future, due] },
    });
    expect(ahead?.key).toBe('::1');
    expect(ahead?.cards).toHaveLength(2);
  });
});

describe('nextDueIso', () => {
  it('returns the soonest strictly-future next_review', () => {
    const cards = [
      card('past', '2026-07-01T00:00:00.000Z'),
      card('soon', '2026-07-10T06:00:00.000Z'),
      card('later', '2026-08-01T00:00:00.000Z'),
      card('fresh', null),
    ];
    expect(nextDueIso(cards, NOW)).toBe('2026-07-10T06:00:00.000Z');
  });

  it('returns null when nothing is scheduled in the future', () => {
    expect(nextDueIso([card('past', '2026-07-01T00:00:00.000Z'), card('new', null)], NOW)).toBe(
      null,
    );
  });
});

describe('GRADES', () => {
  it('has six labeled buttons 0..5 (legacy quiz anchors)', () => {
    expect(GRADES).toHaveLength(6);
    expect(GRADES.map((g) => g.quality)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(GRADES[0]?.label).toBe('Blackout');
    expect(GRADES[5]?.label).toBe('Easy');
    for (const g of GRADES) expect(g.label.length).toBeGreaterThan(0);
  });
});

describe('summarizeSession', () => {
  function result(id: string, quality: number, advanced = true): SessionResult {
    return {
      techniqueId: id,
      techniqueName: id,
      quality,
      advanced,
      nextReview: null,
      reviewedAt: '2026-07-09T10:00:00.000Z',
    };
  }

  it('computes n, average, weakest (first among ties) and advance counts', () => {
    const summary = summarizeSession([
      result('a', 4),
      result('b', 2, false),
      result('c', 5),
      result('d', 2),
    ]);
    expect(summary.count).toBe(4);
    expect(summary.avgQuality).toBeCloseTo(13 / 4);
    expect(summary.weakest?.techniqueId).toBe('b');
    expect(summary.advancedCount).toBe(3);
    expect(summary.loggedOnlyCount).toBe(1);
  });

  it('handles the empty session', () => {
    const summary = summarizeSession([]);
    expect(summary.count).toBe(0);
    expect(summary.avgQuality).toBeNull();
    expect(summary.weakest).toBeNull();
  });
});

describe('date formatting', () => {
  it('localDayDiff counts local calendar days', () => {
    expect(
      localDayDiff('2026-07-09T01:00:00.000Z', '2026-07-09T23:00:00.000Z'),
    ).toBeLessThanOrEqual(1);
    expect(localDayDiff('2026-07-09T12:00:00.000Z', '2026-07-11T12:00:00.000Z')).toBe(2);
    expect(localDayDiff('2026-07-11T12:00:00.000Z', '2026-07-09T12:00:00.000Z')).toBe(-2);
  });

  it('localDayDiff derives from the SHARED srs.ts day key (one boundary definition)', () => {
    // Local-time instants straddling a local midnight: one calendar day.
    const lateNight = new Date(2026, 6, 8, 23, 59).toISOString();
    const pastMidnight = new Date(2026, 6, 9, 0, 1).toISOString();
    expect(localDayDiff(lateNight, pastMidnight)).toBe(1);
    expect(localDayDiff(pastMidnight, lateNight)).toBe(-1);
    expect(localDayDiff(lateNight, lateNight)).toBe(0);
    // …and the boundary is exactly the shared key's:
    expect(sharedLocalDayKey(new Date(lateNight))).toBe('2026-07-08');
    expect(sharedLocalDayKey(new Date(pastMidnight))).toBe('2026-07-09');
  });

  it('formatNextDue: today / tomorrow / in N days', () => {
    // Same instant → same local day → "today".
    expect(formatNextDue(NOW, NOW)).toBe('today');
    // Past-due also reads "today" (never negative).
    expect(formatNextDue('2026-07-01T10:00:00.000Z', NOW)).toBe('today');
    expect(formatNextDue('2026-07-10T10:00:00.000Z', NOW)).toBe('tomorrow');
    expect(formatNextDue('2026-07-14T10:00:00.000Z', NOW)).toBe('in 5 days');
  });

  it('formatNextDue: far-future dates fall back to a short date', () => {
    const label = formatNextDue('2026-09-20T10:00:00.000Z', NOW);
    expect(label).not.toMatch(/^in \d+ days$/);
    expect(label.length).toBeGreaterThan(0);
  });

  it('formatNextDue: a card at the SM-2 cap is far away in every time zone, never "today"', () => {
    // East of UTC the old cap (23:59:59.999Z) was the year 10000: the day
    // key misread it and a capped card's hover card said "Next review today".
    const before = process.env.TZ;
    try {
      for (const zone of ['Europe/Paris', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC']) {
        process.env.TZ = zone;
        expect(formatNextDue(SM2_MAX_NEXT_REVIEW, '2026-10-30T12:00:00.000Z'), zone).not.toMatch(
          /^(today|tomorrow|in \d+ days?)$/,
        );
      }
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
});

// ─── Phase 3: queue options (spec §2.3) ──────────────────────────────────────

/** A card with an interleaving position and an optional type. */
function mcard(
  id: string,
  positionId: string,
  nextReview: string | null,
  type: string | null = null,
): QueueCard {
  return {
    technique: { id, name: id, position_id: positionId, type },
    srs: nextReview === null ? undefined : { next_review: nextReview },
  };
}

const ids = (cards: readonly QueueCard[]): string[] => cards.map((c) => c.technique.id);

describe('buildQueue — options omitted is the pre-Phase-3 behaviour', () => {
  const fixtures: QueueCard[][] = [
    [card('future', '2026-07-12T08:00:00.000Z'), card('recent', '2026-07-09T09:00:00.000Z')],
    [card('new_card', null), card('old', '2026-07-01T08:00:00.000Z')],
    [
      mcard('x', 'p1', '2026-07-01T08:00:00.000Z'),
      mcard('y', 'p2', '2026-07-01T08:00:00.000Z'),
      mcard('z', 'p1', null),
    ],
  ];

  it('no 4th arg, {} and inert options all give the same queue', () => {
    for (const cards of fixtures) {
      for (const all of [false, true]) {
        const base = ids(buildQueue(cards, NOW, all));
        expect(ids(buildQueue(cards, NOW, all, {}))).toEqual(base);
        expect(ids(buildQueue(cards, NOW, all, { interleave: false, cap: 0 }))).toEqual(base);
      }
    }
  });
});

describe('interleave (?mix — spec §2.3, REQ-mix)', () => {
  // Sorted (most overdue first): a1 a2 a3 from position A, b1 b2 from B.
  const a1 = mcard('a1', 'A', '2026-07-01T00:00:00.000Z');
  const a2 = mcard('a2', 'A', '2026-07-02T00:00:00.000Z');
  const a3 = mcard('a3', 'A', '2026-07-03T00:00:00.000Z');
  const b1 = mcard('b1', 'B', '2026-07-04T00:00:00.000Z');
  const b2 = mcard('b2', 'B', '2026-07-05T00:00:00.000Z');

  it('alternates two positions, keeping each position in urgency order', () => {
    expect(ids(interleave([a1, a2, a3, b1, b2], false))).toEqual(['a1', 'b1', 'a2', 'b2', 'a3']);
  });

  it('a single position comes back in sorted order unchanged (REQ-mix-6)', () => {
    expect(ids(interleave([a1, a2, a3], false))).toEqual(['a1', 'a2', 'a3']);
    expect(ids(interleave([a1, a2, a3], true))).toEqual(['a1', 'a2', 'a3']);
  });

  it('confusables: prefers a SAME-type card from ANOTHER position next', () => {
    const s1 = mcard('s1', 'A', '2026-07-01T00:00:00.000Z', 'sweep');
    const sub = mcard('sub', 'A', '2026-07-02T00:00:00.000Z', 'submission');
    const pass = mcard('pass', 'B', '2026-07-03T00:00:00.000Z', 'pass');
    const s2 = mcard('s2', 'B', '2026-07-04T00:00:00.000Z', 'sweep');
    const s3 = mcard('s3', 'C', '2026-07-05T00:00:00.000Z', 'sweep');
    const sorted = [s1, sub, pass, s2, s3];
    expect(ids(interleave(sorted, true))).toEqual(['s1', 's2', 's3', 'sub', 'pass']);
    // Without confusables only the position alternation applies.
    expect(ids(interleave(sorted, false))).toEqual(['s1', 'pass', 'sub', 's2', 's3']);
  });

  it('confusables never pairs two cards on a null type', () => {
    const n1 = mcard('n1', 'A', '2026-07-01T00:00:00.000Z', null);
    const sw = mcard('sw', 'B', '2026-07-02T00:00:00.000Z', 'sweep');
    const n2 = mcard('n2', 'B', '2026-07-03T00:00:00.000Z', null);
    expect(ids(interleave([n1, sw, n2], true))).toEqual(['n1', 'sw', 'n2']);
  });

  it('a missing position_id is never "same" as a real one; two missing are the same', () => {
    const bare1 = card('bare1', '2026-07-01T00:00:00.000Z');
    const bare2 = card('bare2', '2026-07-02T00:00:00.000Z');
    const real = mcard('real', 'A', '2026-07-03T00:00:00.000Z');
    expect(ids(interleave([bare1, bare2, real], false))).toEqual(['bare1', 'real', 'bare2']);
  });

  it('is deterministic and never mutates its input', () => {
    const sorted = [a1, a2, a3, b1, b2];
    const first = ids(interleave(sorted, true));
    expect(ids(interleave(sorted, true))).toEqual(first);
    expect(ids(sorted)).toEqual(['a1', 'a2', 'a3', 'b1', 'b2']);
  });

  it('buildQueue: sorts BEFORE mixing (also with all=true), whatever the input order', () => {
    const shuffled = [b2, a3, a1, b1, a2];
    const mix: QueueOptions = { interleave: true };
    expect(ids(buildQueue(shuffled, NOW, false, mix))).toEqual(['a1', 'b1', 'a2', 'b2', 'a3']);
    expect(ids(buildQueue([...shuffled].reverse(), NOW, true, mix))).toEqual([
      'a1',
      'b1',
      'a2',
      'b2',
      'a3',
    ]);
  });

  it('buildQueue: cap slices AFTER mixing', () => {
    const cards = [a1, a2, a3, b1, b2];
    expect(ids(buildQueue(cards, NOW, true, { interleave: true, cap: 3 }))).toEqual([
      'a1',
      'b1',
      'a2',
    ]);
    expect(ids(buildQueue(cards, NOW, true, { cap: 3 }))).toEqual(['a1', 'a2', 'a3']);
    expect(ids(buildQueue(cards, NOW, true, { cap: 99 }))).toHaveLength(5);
  });

  it('buildQueue: ids include non-due cards, ignore unknown ids, keep the sort', () => {
    const due = mcard('due', 'A', '2026-07-01T00:00:00.000Z');
    const ahead = mcard('ahead', 'B', '2026-08-01T00:00:00.000Z');
    const other = mcard('other', 'B', '2026-07-02T00:00:00.000Z');
    const queue = buildQueue([ahead, other, due], NOW, false, { ids: ['ahead', 'ghost', 'due'] });
    expect(ids(queue)).toEqual(['due', 'ahead']);
    expect(buildQueue([ahead, due], NOW, false, { ids: ['ghost'] })).toEqual([]);
  });

  it('buildQueue with options never mutates its input', () => {
    const input = [b2, a1];
    buildQueue(input, NOW, true, { interleave: true, cap: 1 });
    expect(ids(input)).toEqual(['b2', 'a1']);
  });
});

describe('sessionKeyFor / parseCap (spec §2.3)', () => {
  const base = { positionKey: 'half_guard_top', all: false, mix: false, cap: null, ids: [] };

  it('plain ids: exactly position::all::mix::cap::sorted ids', () => {
    expect(sessionKeyFor(base)).toBe('half_guard_top::0::0::::');
    expect(sessionKeyFor({ ...base, all: true, mix: true, cap: 6, ids: ['b', 'a'] })).toBe(
      'half_guard_top::1::1::6::a,b',
    );
  });

  it('every part changes the key', () => {
    const keys = new Set([
      sessionKeyFor(base),
      sessionKeyFor({ ...base, positionKey: '' }),
      sessionKeyFor({ ...base, all: true }),
      sessionKeyFor({ ...base, mix: true }),
      sessionKeyFor({ ...base, cap: 6 }),
      sessionKeyFor({ ...base, ids: ['a'] }),
    ]);
    expect(keys.size).toBe(6);
  });

  it('is order-insensitive on ids and does not mutate them', () => {
    const idList = ['c', 'a', 'b'];
    expect(sessionKeyFor({ ...base, ids: idList })).toBe(
      sessionKeyFor({ ...base, ids: ['b', 'c', 'a'] }),
    );
    expect(idList).toEqual(['c', 'a', 'b']);
  });

  it("distinguishes ['ab','c'] from ['a','bc'] — and ids that contain the separators", () => {
    expect(sessionKeyFor({ ...base, ids: ['ab', 'c'] })).not.toBe(
      sessionKeyFor({ ...base, ids: ['a', 'bc'] }),
    );
    expect(sessionKeyFor({ ...base, ids: ['a,b'] })).not.toBe(
      sessionKeyFor({ ...base, ids: ['a', 'b'] }),
    );
    expect(sessionKeyFor({ ...base, positionKey: 'x::1' })).not.toBe(
      sessionKeyFor({ ...base, positionKey: 'x', all: true }),
    );
  });

  it('parseCap: positive integers only', () => {
    expect(parseCap('6')).toBe(6);
    expect(parseCap('1')).toBe(1);
    for (const raw of [null, '', '0', '-3', '2.5', 'abc', 'NaN', 'Infinity']) {
      expect(parseCap(raw)).toBeNull();
    }
  });
});

describe('planSession — the six guards re-run with options set (spec §2.3)', () => {
  const due = mcard('due_a', 'A', '2026-07-01T00:00:00.000Z', 'sweep');
  const due2 = mcard('due_b', 'A', '2026-07-02T00:00:00.000Z', 'pass');
  const dueOther = mcard('due_c', 'B', '2026-07-03T00:00:00.000Z', 'sweep');
  const future = mcard('future_b', 'B', '2026-08-01T00:00:00.000Z');
  // Options that change order and length but never pool membership.
  const options: QueueOptions = { interleave: true, confusables: true, cap: 10 };
  const base = {
    positionKey: '',
    sessionKey: '::0::1::10::',
    activeSessionKey: null,
    nowIso: NOW,
    all: false,
    options,
  };

  it('waits while the loader has not emitted yet', () => {
    expect(planSession({ ...base, emission: undefined })).toBeNull();
  });

  it('never freezes from an EMPTY emission', () => {
    expect(planSession({ ...base, emission: { positionKey: '', cards: [] } })).toBeNull();
  });

  it('ignores emissions still tagged with the PREVIOUS ?position filter', () => {
    expect(
      planSession({
        ...base,
        positionKey: 'half_guard_top',
        sessionKey: 'half_guard_top::0::1::10::',
        emission: { positionKey: '', cards: [due] },
      }),
    ).toBeNull();
  });

  it('freezes a due queue once a matching non-empty emission arrives — mixed', () => {
    const plan = planSession({
      ...base,
      emission: { positionKey: '', cards: [future, due2, dueOther, due] },
    });
    expect(plan?.key).toBe('::0::1::10::');
    expect(plan?.cards.map((c) => c.technique.id)).toEqual(['due_a', 'due_c', 'due_b']);
  });

  it('does not re-freeze while the active session matches the URL', () => {
    expect(
      planSession({
        ...base,
        activeSessionKey: '::0::1::10::',
        emission: { positionKey: '', cards: [due] },
      }),
    ).toBeNull();
  });

  it('zero-due stays live (no session); review-ahead freezes every card (capped)', () => {
    expect(planSession({ ...base, emission: { positionKey: '', cards: [future] } })).toBeNull();
    const ahead = planSession({
      ...base,
      sessionKey: '::1::1::2::',
      all: true,
      options: { ...options, cap: 2 },
      emission: { positionKey: '', cards: [future, due, due2] },
    });
    expect(ahead?.key).toBe('::1::1::2::');
    expect(ahead?.cards.map((c) => c.technique.id)).toEqual(['due_a', 'future_b']);
  });

  it('?ids: freezes the named cards (non-due included); only unknown ids → no session', () => {
    const named = planSession({
      ...base,
      sessionKey: '::0::0::::future_b',
      options: { ids: ['future_b'] },
      emission: { positionKey: '', cards: [future, due] },
    });
    expect(named?.cards.map((c) => c.technique.id)).toEqual(['future_b']);
    expect(
      planSession({
        ...base,
        options: { ids: ['ghost'] },
        emission: { positionKey: '', cards: [future, due] },
      }),
    ).toBeNull();
  });
});

// ─── Phase 3: the situation front + drill links (spec §2.2) ──────────────────

describe('cardFront / situationFor (situation first; a trigger-less card is asked by name)', () => {
  const name = 'Hip Bump Sweep';

  it('a trigger → "When <trigger>" as one sentence, no hint, never the name', () => {
    const front = cardFront({
      technique: { trigger: '  Opponent posts a hand  ', type: 'sweep', name },
    });
    expect(front).toEqual({
      kind: 'trigger',
      when: 'Opponent posts a hand',
      text: 'When opponent posts a hand',
      hint: null,
    });
    expect(front.text).not.toContain(name);
  });

  it('a whitespace-only trigger is no trigger → asked by name: "Key points of <name>?"', () => {
    expect(cardFront({ technique: { trigger: ' \n ', type: 'sweep', name } })).toEqual({
      kind: 'fallback',
      when: null,
      text: 'Key points of Hip Bump Sweep?',
      hint: 'sweep',
    });
  });

  it('fallback with a null type → no hint; the name is trimmed', () => {
    expect(
      cardFront({ technique: { trigger: null, type: null, name: '  Foot Position ' } }),
    ).toMatchObject({
      kind: 'fallback',
      text: 'Key points of Foot Position?',
      hint: null,
    });
  });

  it('fallback with a type present → the type is the hint (a blank type is none)', () => {
    expect(cardFront({ technique: { trigger: null, type: 'submission', name } }).hint).toBe(
      'submission',
    );
    expect(cardFront({ technique: { trigger: null, type: '  ', name } }).hint).toBeNull();
  });

  it('cardFront is situationFor on the card technique; the text is CARD_COPY', () => {
    const technique = { trigger: 'They sit up', type: 'sweep', name };
    expect(cardFront({ technique })).toEqual(situationFor(technique));
    expect(situationFor(technique).text).toBe('When they sit up');
    const byName = { trigger: null, type: null, name };
    expect(situationFor(byName).text).toBe(CARD_COPY.keyPoints(name));
    expect(CARD_COPY.keyPoints('Knee Cut')).toBe('Key points of Knee Cut?');
  });
});

describe('the name-first fallback (owner decision 2026-09-28: a trigger-less card is asked by name)', () => {
  const row = (id: string, partial: Partial<TechniqueRow> = {}): TechniqueRow => ({
    id,
    position_id: 'guard_passing',
    name: id,
    type: null,
    leads_to: null,
    trigger: null,
    priority: null,
    cue: null,
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '',
    sort_order: 0,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    ...partial,
  });

  it('two trigger-less siblings with the same (null) type ask two different questions, each by its name', () => {
    const a = row('general_principles', { name: 'General Principles', sort_order: 0 });
    const b = row('foot_position', { name: 'Foot Position', sort_order: 4 });
    const c = row('knee_cut', { name: 'Knee Cut', sort_order: 2, trigger: 'They turn in' });
    expect(situationFor(a).text).toBe('Key points of General Principles?');
    expect(situationFor(b).text).toBe('Key points of Foot Position?');
    expect(situationFor(a).text).not.toBe(situationFor(b).text);
    // The sibling with a trigger keeps its situation, and its name stays off it.
    expect(situationFor(c)).toMatchObject({ kind: 'trigger', text: 'When they turn in' });
  });

  it('the question reads the card alone: no Library order, no sibling, no position in it', () => {
    const a = row('zeta', { name: 'Zeta', sort_order: 1 });
    const star = row('starred', { name: 'Starred', sort_order: 9, priority: 1 });
    // Moving a card in the Library (priority, sort_order) or to another
    // position never changes what it asks.
    const moved = row('zeta', { name: 'Zeta', priority: 1, sort_order: 0 });
    const elsewhere = row('zeta', { name: 'Zeta', sort_order: 1, position_id: 'escapes' });
    expect(situationFor(moved)).toEqual(situationFor(a));
    expect(situationFor(elsewhere)).toEqual(situationFor(a));
    expect(situationFor(star).text).toBe('Key points of Starred?');
    expect(situationFor(a).text).not.toMatch(/\d+ of \d+|order/i);
  });

  it('a trigger always wins: a trigger card never shows the name-first copy', () => {
    const withTrigger = row('knee_cut', { name: 'Knee Cut', trigger: 'They turn in' });
    const front = situationFor(withTrigger);
    expect(front.kind).toBe('trigger');
    expect(front.text).not.toContain('Key points of');
    expect(front.text).not.toContain('Knee Cut');
  });

  it('a blank type or trigger counts as none, like hasTrigger', () => {
    const a = row('a', { name: 'Alpha', type: '  ', trigger: ' ' });
    expect(situationFor(a)).toEqual({
      kind: 'fallback',
      when: null,
      text: 'Key points of Alpha?',
      hint: null,
    });
    expect(hasTrigger(a)).toBe(false);
  });

  it.skipIf(!existsSync(SEED_PATH))(
    'the real deck: no two live cards of a position show the same front; a fallback front names its card',
    () => {
      const seed = JSON.parse(readFileSync(SEED_PATH, 'utf8')) as {
        positions: PositionRow[];
        techniques: TechniqueRow[];
      };
      const positions = new Map(seed.positions.map((p) => [p.id, p]));
      const live = seed.techniques.filter(
        (t) => t.deleted_at === null && positions.get(t.position_id)?.deleted_at === null,
      );
      let byName = 0;
      const fronts = new Map<string, string[]>();
      for (const t of live) {
        const position = positions.get(t.position_id);
        if (position === undefined) continue;
        const situation = situationFor(t);
        const front = [position.id, situation.text, situation.hint ?? ''].join(' | ');
        fronts.set(front, [...(fronts.get(front) ?? []), t.id]);
        if (situation.kind === 'fallback') {
          // The one D3 exception: the question names the card it asks.
          byName += 1;
          expect(situation.text, t.id).toBe(CARD_COPY.keyPoints(t.name.trim()));
        } else {
          // A situation front never names its answer.
          expect(situation.text, t.id).not.toContain(t.name);
        }
      }
      expect(byName).toBeGreaterThan(0);
      const duplicates = [...fronts.entries()].filter(([, ids]) => ids.length > 1);
      expect(duplicates).toEqual([]);
    },
  );
});

describe('drillHrefs (plan §11: graphHref for Review, tonightHref for Today)', () => {
  it('graphHref = /graph#<rawId> and tonightHref = /graph?nav=tonight#<rawId>', () => {
    expect(drillHrefs('entry_to_slx')).toEqual({
      rehearseHref: '/rehearse/entry_to_slx',
      graphHref: '/graph#entry_to_slx',
      tonightHref: '/graph?nav=tonight#entry_to_slx',
      techniqueHref: '/technique/entry_to_slx',
      selfTestHref: '/technique/entry_to_slx?test=1',
    });
  });

  it('the RAW id goes in both hashes; path segments are percent-encoded', () => {
    const id = 'arm_drag,_to_back?';
    const hrefs = drillHrefs(id);
    expect(hrefs.graphHref).toBe(`/graph#${id}`);
    expect(hrefs.tonightHref).toBe(`/graph?nav=tonight#${id}`);
    expect(hrefs.rehearseHref).toBe(`/rehearse/${encodeURIComponent(id)}`);
    expect(hrefs.techniqueHref).toBe(techniquePath(id));
    // Follow-up A2: the self-test link is the same route with its flag (app/nav).
    expect(hrefs.selfTestHref).toBe(techniqueSelfTestPath(id));
    expect(isSelfTestSearch(new URL(hrefs.selfTestHref, 'https://matmind.test').search)).toBe(true);
  });

  it('the graph reads the tonight link as Tonight tab + node focus (the two compose)', () => {
    const { tonightHref, graphHref } = drillHrefs('entry_to_slx');
    const split = (href: string): { search: string; hash: string } => {
      const url = new URL(href, 'https://matmind.test');
      return { search: url.search, hash: url.hash };
    };
    expect(parseDeepLink(split(tonightHref))).toMatchObject({
      hashId: 'entry_to_slx',
      nav: 'tonight',
    });
    expect(parseDeepLink(split(graphHref))).toMatchObject({ hashId: 'entry_to_slx', nav: null });
  });
});

// ─── Phase 3: session insights + summary copy (spec §2.4) ────────────────────

describe('sessionInsights', () => {
  function res(id: string, quality: number, over: Partial<SessionResult> = {}): SessionResult {
    return {
      techniqueId: id,
      techniqueName: `Name ${id}`,
      quality,
      advanced: true,
      nextReview: '2026-07-12T10:00:00.000Z',
      reviewedAt: '2026-07-09T10:00:00.000Z',
      ...over,
    };
  }

  it('strengthened = advanced grades ≥ 3 in session order; logged-only excluded', () => {
    const insights = sessionInsights(
      [res('a', 4), res('b', 5, { advanced: false }), res('c', 3), res('d', 1)],
      null,
    );
    expect(insights.strengthened.map((r) => r.techniqueId)).toEqual(['a', 'c']);
    expect(insights.strengthened[0]).toEqual({
      techniqueId: 'a',
      name: 'Name a',
      quality: 4,
      nextReview: '2026-07-12T10:00:00.000Z',
      firstReview: false,
      mastery: null,
    });
  });

  it('faded = every grade ≤ 2, logged-only included', () => {
    const insights = sessionInsights(
      [res('a', 2, { advanced: false }), res('b', 3), res('c', 0), res('d', 2)],
      null,
    );
    expect(insights.faded.map((r) => r.techniqueId)).toEqual(['a', 'c', 'd']);
  });

  it('firstReview comes from the frozen before-state (status new)', () => {
    const insights = sessionInsights(
      [
        res('a', 4, { before: { status: 'new', intervalDays: 0 } }),
        res('b', 4, { before: { status: 'due', intervalDays: 6 } }),
        res('c', 4),
      ],
      null,
    );
    expect(insights.strengthened.map((r) => r.firstReview)).toEqual([true, false, false]);
  });

  it("mastery (P12) comes from the result's repetitions — capped, met at 3 — and is null without them", () => {
    const insights = sessionInsights(
      [
        res('a', 4, { repetitions: 1 }),
        res('b', 5, { repetitions: 3 }),
        res('c', 4, { repetitions: 9 }),
        res('d', 4),
        res('e', 1, { repetitions: 0 }),
      ],
      null,
    );
    expect(insights.strengthened.map((r) => r.mastery)).toEqual([
      { days: 1, target: 3, met: false },
      { days: 3, target: 3, met: true },
      { days: 3, target: 3, met: true },
      null,
    ]);
    // Faded rows carry it too (a lapse resets it to 0); the summary never renders it there.
    expect(insights.faded[0]?.mastery).toEqual(masteryProgress({ repetitions: 0 }));
  });

  it('the summary tags a strengthened row "x/3 days toward mastered" after "first review" — never once met, never on a faded row', () => {
    const results = [
      res('a', 4, { repetitions: 1, before: { status: 'new', intervalDays: 0 } }),
      res('b', 5, { repetitions: 3 }),
      res('c', 4),
      res('d', 1, { repetitions: 0 }),
    ];
    const noop = (): void => {};
    const html = renderToStaticMarkup(
      createElement(
        MotionConfig,
        { reducedMotion: 'always' },
        createElement(
          MemoryRouter,
          null,
          createElement(ReviewSummaryView, {
            results,
            insights: sessionInsights(results, null),
            drillOnMap: true,
            nextDue: null,
            weekLine: null,
            showKeepGoing: false,
            mix: false,
            onMix: noop,
            onKeepGoing: noop,
            onNavigate: noop,
          }),
        ),
      ),
    );
    const rows = [...html.matchAll(/<li class="rv-insights__row">([\s\S]*?)<\/li>/g)].map(
      (m) => m[1] ?? '',
    );
    const badge = (label: string): string =>
      `<span class="k-badge k-badge--neutral k-badge--sm">${label}</span>`;
    expect(rows).toHaveLength(4); // a, b, c strengthened; d faded
    // The two tags are one block of their own: they drop under the name together.
    expect(rows[0]).toContain(
      `>Name a</span><span class="rv-insights__tags">${badge('first review')}${badge('1/3 days toward mastered')}</span>`,
    );
    // Name + tags are one wrapping block (review.css `.rv-insights__main`), so at
    // phone width the tags drop under the name instead of squeezing it.
    for (const row of rows) {
      expect(row).toMatch(
        /^<span class="rv-insights__main"><span class="rv-insights__name">[^<]*<\/span>(?:<span class="rv-insights__tags">(?:<span class="k-badge[^"]*">[^<]*<\/span>)*<\/span>)?<\/span>$/,
      );
    }
    expect(rows.slice(1).join('')).not.toContain('toward mastered');
    expect(html.match(/toward mastered/g)).toHaveLength(1);
  });

  it('lists are cut to max; the rest is counted ("+k more")', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => res(id, 4));
    const insights = sessionInsights([...many, res('x', 1), res('y', 0)], null, 5);
    expect(insights.strengthened).toHaveLength(5);
    expect(insights.strengthenedMore).toBe(2);
    expect(insights.faded).toHaveLength(2);
    expect(insights.fadedMore).toBe(0);
    expect(sessionInsights(many, null).strengthenedMore).toBe(2); // default max = 5
    expect(SUMMARY_COPY.more(insights.strengthenedMore)).toBe('+2 more');
  });

  const fallback = {
    technique: {
      id: 'dogfight',
      name: 'Dogfight',
      type: 'sweep',
      priority: 1,
      trigger: 'The underhook is yours',
      cue: ' Head up ',
    },
    positionName: 'Half Guard Bottom',
    due: true,
  };

  it('drill = the weakest card (first among ties) when it scored < 3', () => {
    const insights = sessionInsights(
      [
        res('a', 4),
        res('b', 1, {
          trigger: 'They post a hand',
          positionName: 'Closed Guard',
          type: 'submission',
          priority: 2,
          cue: 'Elbow tight',
        }),
        res('c', 1),
      ],
      fallback,
    );
    expect(insights.drill).toEqual({
      techniqueId: 'b',
      name: 'Name b',
      type: 'submission',
      priority: 2,
      moment: { tag: 'When', text: 'They post a hand' },
      cue: 'Elbow tight',
      due: false, // just asked
      hrefs: drillHrefs('b'),
    });
    expect(insights.drill?.hrefs.graphHref).toBe('/graph#b');
  });

  it('weakest without trigger: the moment is its position, or "your position"', () => {
    const insights = sessionInsights([res('a', 2)], null);
    expect(insights.drill?.moment).toEqual({ tag: 'From', text: 'your position' });
    const placed = sessionInsights([res('a', 2, { trigger: ' ', positionName: 'Mount' })], null);
    expect(placed.drill?.moment).toEqual({ tag: 'From', text: 'Mount' });
  });

  it('no weak card → the fallback suggestion; no fallback → null', () => {
    const results = [res('a', 3), res('b', 5)];
    expect(sessionInsights(results, fallback).drill).toEqual({
      techniqueId: 'dogfight',
      name: 'Dogfight',
      type: 'sweep',
      priority: 1,
      moment: { tag: 'When', text: 'The underhook is yours' },
      cue: 'Head up',
      due: true,
      hrefs: drillHrefs('dogfight'),
    });
    expect(sessionInsights(results, null).drill).toBeNull();
    expect(sessionInsights([], null)).toEqual({
      strengthened: [],
      strengthenedMore: 0,
      faded: [],
      fadedMore: 0,
      drill: null,
    });
  });
});

describe('agreement (self vs AI)', () => {
  const r = (quality: number, ai?: number): SessionResult => ({
    techniqueId: `t${quality}`,
    techniqueName: 't',
    quality,
    advanced: true,
    nextReview: null,
    reviewedAt: '2026-07-09T10:00:00.000Z',
    ...(ai === undefined ? {} : { aiSuggestedQuality: ai }),
  });

  it('null when no grade was AI-checked', () => {
    expect(agreement([])).toBeNull();
    expect(agreement([r(4), r(2)])).toBeNull();
  });

  it('counts only AI-checked rows; within1 = |self − ai| ≤ 1', () => {
    expect(agreement([r(4, 4), r(3, 5), r(2, 3), r(5), r(0, 2)])).toEqual({ n: 4, within1: 2 });
  });
});

describe('situationGaps (the session\'s trigger-less cards → "Add a trigger")', () => {
  const r = (id: string, over: Partial<SessionResult> = {}): SessionResult => ({
    techniqueId: id,
    techniqueName: `Name ${id}`,
    quality: 3,
    advanced: true,
    nextReview: null,
    reviewedAt: '2026-07-09T10:00:00.000Z',
    ...over,
  });

  it('hasTrigger: the same blank rule as the card front', () => {
    expect(hasTrigger({ trigger: 'They post wide' })).toBe(true);
    expect(hasTrigger({ trigger: null })).toBe(false);
    expect(hasTrigger({ trigger: '' })).toBe(false);
    expect(hasTrigger({ trigger: '  \t' })).toBe(false);
    // Whatever hasTrigger says, the front agrees (trigger ↔ situation first).
    for (const trigger of ['Hip in', null, ' ']) {
      expect(situationFor({ trigger, type: null, name: 'Guard Pull' }).kind === 'trigger').toBe(
        hasTrigger({ trigger }),
      );
    }
  });

  it('lists blank-trigger cards in session order, once each, linking to the editor', () => {
    const gaps = situationGaps([
      r('knee_cut', { trigger: 'They turn in', positionId: 'guard_passing' }),
      r('foot_position', { trigger: null, positionId: 'guard_passing' }),
      r('stance_&_grip_fighting', { trigger: '  ', positionId: 'standing' }),
      r('foot_position', { trigger: null, positionId: 'guard_passing' }),
    ]);
    expect(gaps.more).toBe(0);
    expect(gaps.rows).toEqual([
      {
        techniqueId: 'foot_position',
        name: 'Name foot_position',
        href: techniqueEditPath('guard_passing', 'foot_position'),
      },
      {
        techniqueId: 'stance_&_grip_fighting',
        name: 'Name stance_&_grip_fighting',
        href: '/library/standing?edit=stance_%26_grip_fighting',
      },
    ]);
  });

  it('a result without its trigger is never claimed; no position id → the technique page', () => {
    expect(situationGaps([r('a'), r('b', { positionId: 'x' })]).rows).toEqual([]);
    expect(situationGaps([r('a/b', { trigger: null })]).rows[0]?.href).toBe(techniquePath('a/b'));
  });

  it('cut to max rows, the rest counted in more; nothing when every card had a trigger', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) =>
      r(id, { trigger: null, positionId: 'p' }),
    );
    const gaps = situationGaps(many);
    expect(gaps.rows.map((row) => row.techniqueId)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(gaps.more).toBe(2);
    expect(situationGaps(many, 2)).toMatchObject({ more: 5 });
    expect(situationGaps([r('a', { trigger: 'x', positionId: 'p' })])).toEqual({
      rows: [],
      more: 0,
    });
  });

  it.skipIf(!existsSync(SEED_PATH))(
    'the real deck: every live trigger-less card gets a gap row that opens its editor',
    () => {
      const seed = JSON.parse(readFileSync(SEED_PATH, 'utf8')) as {
        positions: PositionRow[];
        techniques: TechniqueRow[];
      };
      const live = seed.techniques.filter((t) => t.deleted_at === null);
      const results = live.map((t) =>
        r(t.id, { techniqueName: t.name, trigger: t.trigger, positionId: t.position_id }),
      );
      const gaps = situationGaps(results, Number.POSITIVE_INFINITY);
      const triggerless = live.filter((t) => !hasTrigger(t));
      expect(triggerless.length).toBeGreaterThan(0);
      expect(gaps.rows.map((row) => row.techniqueId)).toEqual(triggerless.map((t) => t.id));
      for (const [i, t] of triggerless.entries()) {
        const url = new URL(gaps.rows[i]?.href ?? '', 'https://matmind.example');
        // useParams / useSearchParams decode: the editor opens on exactly this technique.
        expect(decodeURIComponent(url.pathname)).toBe(`/library/${t.position_id}`);
        expect(url.searchParams.get('edit')).toBe(t.id);
      }
    },
  );
});

describe('SUMMARY_COPY', () => {
  it('logged-only note is verbatim (REQ-summary-4) and agreement reads n within ±1', () => {
    expect(SUMMARY_COPY.loggedOnly(2)).toBe(
      '2 logged only: already reviewed today, so the schedule is unchanged.',
    );
    expect(SUMMARY_COPY.agreement({ n: 4, within1: 3 })).toBe(
      'Self vs AI agreement: 3/4 within ±1',
    );
    expect(SUMMARY_COPY.title).toBe('Nice work.');
    expect(SUMMARY_COPY.drill).toBe('Drill tonight');
    expect(SUMMARY_COPY.towardMastered(masteryProgress({ repetitions: 1 }))).toBe(
      '1/3 days toward mastered',
    );
  });

  it('"Give these a situation" says how those cards were asked: by name', () => {
    expect(SUMMARY_COPY.situationTitle).toBe('Give these a situation');
    expect(SUMMARY_COPY.situationHint).toBe(
      'No trigger yet, so these cards were asked by name. Add the moment that calls for each one.',
    );
    expect(SUMMARY_COPY.situationHint).not.toMatch(/by position|which technique|Library order/);
  });
});

describe('Review empty states speak of review cards, not techniques (review round 1)', () => {
  const SCREEN = readFileSync(
    fileURLToPath(new URL('../src/app/screens/review/ReviewScreen.tsx', import.meta.url)),
    'utf8',
  );

  it('the empty deck: reference pages are not cards, and no line claims every technique is one', () => {
    expect(SESSION_COPY.noCardsTitle).toBe('No review cards yet');
    expect(SESSION_COPY.noCardsBody).toContain('reference pages stay in the Library');
    // The claim, in any wording: "every/each technique is/becomes a (review) card".
    const CLAIM =
      /\b(?:every|each|all) techniques? (?:is|are|becomes?) (?:a )?(?:review )?cards?\b/i;
    expect(CLAIM.test('Each technique is a review card')).toBe(true);
    expect(CLAIM.test('every technique becomes a card')).toBe(true);
    for (const [key, line] of Object.entries(SESSION_COPY)) {
      expect(String(line), key).not.toMatch(CLAIM);
    }
    expect(SCREEN).toContain(
      'title={filtered ? SESSION_COPY.noPositionCardsTitle : SESSION_COPY.noCardsTitle}',
    );
    expect(SCREEN).toContain(
      'body={filtered ? SESSION_COPY.noPositionCardsBody : SESSION_COPY.noCardsBody}',
    );
    expect(SCREEN).toContain('const filtered = positionId !== undefined;');
    expect(SCREEN).not.toMatch(CLAIM);
  });

  it('a filtered deck with no review card speaks of its position, not of importing a deck', () => {
    expect(SESSION_COPY.noPositionCardsTitle).toBe('No review cards here');
    expect(SESSION_COPY.noPositionCardsBody).toBe(
      'Nothing in this position is a review card yet. Reference pages stay in the Library.',
    );
    expect(SESSION_COPY.noPositionCardsBody).not.toMatch(/import/i);
  });

  it('`?ids=` naming no review card: "Nothing to review here", never "Nothing due right now"', () => {
    // `ids` pool every listed card whatever its due date, so an empty queue
    // with ids means none of them is a (live) review card.
    const cards = [card('knee_cut', '2999-01-01T00:00:00.000Z')];
    expect(buildQueue(cards, NOW, false, { ids: ['knee_cut'] })).toHaveLength(1);
    expect(buildQueue(cards, NOW, false, { ids: ['a_reference_page'] })).toHaveLength(0);
    expect(SESSION_COPY.noIdsTitle).toBe('Nothing to review here');
    expect(SESSION_COPY.noIdsBody).toBe(
      'None of the linked techniques is a review card. Reference pages stay in the Library.',
    );
    // "here" once, in the title only.
    expect(`${SESSION_COPY.noIdsTitle} ${SESSION_COPY.noIdsBody}`.match(/\bhere\b/g)).toHaveLength(
      1,
    );
    expect(SCREEN).toContain('const noIds = ids.length > 0;');
    // `?ids` naming no review card has its own branch, before any theme
    // state; the empty weekly queue reads "Theme done for today" (§7).
    expect(SCREEN).toMatch(
      /if \(noIds && !cards\.some\(\(card\) => idSet\.has\(card\.technique\.id\)\)\) \{[\s\S]*?title=\{SESSION_COPY\.noIdsTitle\}/,
    );
    expect(SCREEN).toContain('title={SESSION_COPY.themeDoneTitle}');
    expect(SCREEN).not.toContain("'All caught up'");
  });

  it('`?ids=` empty state: the due session first when cards are due, review ahead second', () => {
    const cards = [
      card('due_a', '2020-01-01T00:00:00.000Z'),
      card('due_b', '2020-01-02T00:00:00.000Z'),
      card('later', '2999-01-01T00:00:00.000Z'),
    ];
    // What the screen counts (the plain due pool of the same filter).
    expect(buildQueue(cards, NOW, false)).toHaveLength(2);
    expect(SESSION_COPY.reviewDue(2)).toBe('Review due (2 cards)');
    // Capped like the session it starts (review8 #11: idsEmptyModel), and
    // inside the weekly theme like every pool (§7) — over the screen's one
    // session view (round 5).
    expect(SCREEN).toContain(
      'const idsModel = idsEmptyModel(view.cards, nowIso, cap, positionId !== undefined, view.theme);',
    );
    expect(SCREEN).toMatch(
      /\{idsModel\.dueCount > 0 && \(\s*<Button onClick=\{startDueSession\}>\s*\{SESSION_COPY\.reviewDue\(idsModel\.dueCount\)\}\s*<\/Button>/,
    );
    expect(SCREEN).toMatch(/variant=\{idsModel\.dueCount > 0 \? 'secondary' : 'primary'\}/);
    // The due session drops `ids` and `all`, and keeps the rest (the position
    // filter): `sessionParams`, live in tests/theme-review5-fixes.test.tsx.
  });

  it('the skip toast names what happened, calmly', () => {
    expect(SESSION_COPY.skipped).toBe('No longer a review card: skipped');
    expect(SCREEN).toContain('toast(SESSION_COPY.skipped);');
  });

  it('the skip applies and toasts at once: no re-plan can race it (review8 cleanup)', () => {
    const skipEffect =
      /useEffect\(\(\) => \{\s*if \(skip === null \|\| activeSession === null\) return;[\s\S]*?\}, \[skip, activeSession\]\);/.exec(
        SCREEN,
      )?.[0] ?? '';
    // A skip needs an active session, and planSession never re-plans the URL
    // state an active session was frozen for — the old commit handshake
    // (a `skipped` state, a second effect) guarded a race that cannot happen.
    const cards: QueueCard[] = [card('a', '2020-01-01T00:00:00.000Z')];
    const plan = planSession({
      emission: { positionKey: '', cards },
      positionKey: '',
      sessionKey: 'k',
      activeSessionKey: 'k',
      nowIso: NOW,
      all: false,
    });
    expect(plan).toBeNull();
    expect(skipEffect).toContain('toast(SESSION_COPY.skipped);');
    expect(SCREEN).not.toContain('setSkipped');
    expect(SCREEN.match(/toast\(SESSION_COPY\.skipped\)/g)).toHaveLength(1);
  });
});

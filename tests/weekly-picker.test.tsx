import { readFileSync } from 'node:fs';
/**
 * The weekly theme picker (SPEC §7 "Weekly theme"): its pure logic — the
 * candidates and their score, the sort, "last theme" by spans, the selection
 * rules — and the hook-free body's markup.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WeeklyThemePickerBody } from '../src/app/screens/weekly/WeeklyThemePicker';
import {
  WEEKLY_THEME_COPY,
  candidateDetail,
  candidateGroups,
  draftFor,
  initialSelection,
  selectionCardCount,
  themeCandidates,
  toggleThemePosition,
  weeksSinceThemed,
  type PickerInputs,
  type ThemeCandidate,
} from '../src/app/screens/weekly/weeklyThemeLogic';
import { livePositionIds } from '../src/app/screens/today/dueCount';
import { MAX_THEME_POSITIONS } from '../src/shared/weeklyTheme';
import { POSITIONS, TECHNIQUES, srs, themeRow } from './helpers/weeklyThemeDeck';

/** Thursday 2026-10-08 noon, local: the week of Monday 2026-10-05. */
const THU = new Date(2026, 9, 8, 12, 0);
const PAST = '2026-10-01T10:00:00.000Z';
const FUTURE = '2026-10-30T10:00:00.000Z';
const LIVE = livePositionIds(POSITIONS);

function inputs(over: Partial<PickerInputs> = {}): PickerInputs {
  return { positions: POSITIONS, techniques: TECHNIQUES, srsStates: [], weeklyThemes: [], ...over };
}

const byId = (list: readonly ThemeCandidate[], id: string): ThemeCandidate | undefined =>
  list.find((c) => c.positionId === id);

describe('themeCandidates: who can be picked, and the score', () => {
  it('Single Leg X: 12 own cards + 2 entries; Back Control: 2 + 7', () => {
    const list = themeCandidates(inputs(), THU);
    expect(byId(list, 'single_leg_x')).toMatchObject({ ownCount: 12, entryCount: 2 });
    expect(byId(list, 'back_control')).toMatchObject({ ownCount: 2, entryCount: 7 });
  });

  it('a position with only an entry is pickable; dead positions never are', () => {
    const list = themeCandidates(inputs(), THU);
    // Closed Guard has no card of its own here, but Knee Shield Recovery leads into it.
    expect(byId(list, 'closed_guard')).toMatchObject({ ownCount: 0, entryCount: 1 });
    expect(byId(list, 'old_position')).toBeUndefined();
  });

  it('due = reviewed and overdue; new = never reviewed (new beats due, as srsStatus says)', () => {
    const list = themeCandidates(
      inputs({
        srsStates: [
          srs('rear_naked_choke', { repetitions: 2, interval_days: 3, next_review: PAST }),
          srs('bow_and_arrow', { repetitions: 1, interval_days: 1, next_review: FUTURE }),
          // A new card is "due" by next_review, but it is new first.
          srs('dogfight', { repetitions: 0, next_review: PAST }),
        ],
      }),
      THU,
    );
    // 9 Back Control cards: 1 due, 1 reviewed and not due, 7 new (no row or reps 0).
    expect(byId(list, 'back_control')).toMatchObject({ dueCount: 1, newCount: 7 });
  });

  it('meanR runs over the reviewed cards only; null when nothing is reviewed', () => {
    const lastWeek = new Date(2026, 9, 1, 12).toISOString();
    const list = themeCandidates(
      inputs({
        srsStates: [
          srs('rear_naked_choke', {
            repetitions: 2,
            interval_days: 7,
            last_review: lastWeek,
            next_review: THU.toISOString(),
          }),
        ],
      }),
      THU,
    );
    // 7 days into a 7-day interval: 0.9 ** 1.
    expect(byId(list, 'back_control')?.meanR).toBeCloseTo(0.9, 5);
    expect(byId(list, 'single_leg_x')?.meanR).toBeNull();
  });

  it('sorted by need: due desc, then the most faded, then name; nothing reviewed sorts last', () => {
    const reviewed = (id: string, next: string, lastReview: string, interval = 4) =>
      srs(id, {
        repetitions: 2,
        interval_days: interval,
        last_review: lastReview,
        next_review: next,
      });
    const list = themeCandidates(
      inputs({
        srsStates: [
          // Mount: 1 due.
          reviewed('gift_wrap_to_back', PAST, '2026-09-20T10:00:00.000Z'),
          // Butterfly: 0 due, faded (reviewed 3 weeks ago, 20-day interval).
          reviewed('underhook_sweep', FUTURE, '2026-09-17T10:00:00.000Z', 30),
          // Half Guard Top: 0 due, fresh (reviewed yesterday).
          reviewed('knee_slide', FUTURE, '2026-10-07T10:00:00.000Z', 30),
        ],
      }),
      THU,
    );
    const order = list.map((c) => c.positionId);
    expect(order[0]).toBe('back_control'); // gift_wrap_to_back is a Back Control entry too…
    expect(order.indexOf('mount')).toBeLessThan(order.indexOf('butterfly_guard'));
    expect(order.indexOf('butterfly_guard')).toBeLessThan(order.indexOf('half_guard_top'));
    // Never-reviewed positions come after every reviewed one, by name.
    const unreviewed = list.filter((c) => c.meanR === null).map((c) => c.name);
    expect(unreviewed).toEqual([...unreviewed].sort((a, b) => a.localeCompare(b)));
    expect(order.indexOf('half_guard_top')).toBeLessThan(
      order.indexOf(list.find((c) => c.meanR === null)?.positionId ?? ''),
    );
  });

  it('groups: positions first, then the thematic pages', () => {
    const groups = candidateGroups(themeCandidates(inputs(), THU));
    expect(groups.map((g) => g.key)).toEqual(['position', 'thematic']);
    expect(groups[1]?.items.map((c) => c.positionId)).toEqual(['escapes']);
    expect(groups[0]?.title).toBe('Positions');
    expect(candidateGroups([])).toEqual([]);
  });
});

describe('the theme in force is always listed (review #6)', () => {
  it('a theme position left with no card in scope stays a checked row, so an untouched "Set theme" is a Keep', () => {
    // Turtle Attack's only card became a reference page: no card in scope.
    const techniques = TECHNIQUES.map((t) =>
      t.position_id === 'turtle_attack' || t.id === 'belt_grip_back_take'
        ? { ...t, type: 'reference' }
        : t,
    );
    const theme = [themeRow('2026-10-05', ['single_leg_x', 'turtle_attack'])];
    const list = themeCandidates(inputs({ techniques, weeklyThemes: theme }), THU);
    expect(byId(list, 'turtle_attack')).toMatchObject({
      ownCount: 0,
      entryCount: 0,
      weeksSince: 0,
    });
    expect(initialSelection(inputs({ techniques, weeklyThemes: theme }), list, THU)).toEqual([
      'single_leg_x',
      'turtle_attack',
    ]);
    // Without the theme it is not offered: nothing in it to review.
    expect(byId(themeCandidates(inputs({ techniques }), THU), 'turtle_attack')).toBeUndefined();
  });
});

describe('draftFor: every OPENING starts over (review #3, round-2 F6 / F8)', () => {
  it('an opening drops the last selection and the last save error, and counts itself', () => {
    const closed = {
      open: false,
      ids: ['mount'],
      error: 'Could not save the theme. Try again.',
      opening: 2,
    };
    expect(draftFor(closed, true)).toEqual({ open: true, ids: null, error: null, opening: 3 });
  });
  it('a closing keeps the draft (no flash of the old theme during the exit), the same opening', () => {
    const open = { open: true, ids: ['mount'], error: null, opening: 3 };
    expect(draftFor(open, false)).toEqual({ ...open, open: false });
  });
  it('the same state keeps its draft (the same object: no re-render loop)', () => {
    const draft = { open: true, ids: ['mount'], error: null, opening: 1 };
    expect(draftFor(draft, true)).toBe(draft);
  });
});

describe('the picker source contract (round-2 F2 / F6)', () => {
  const read = (path: string): string =>
    readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const PICKER = read('src/app/screens/weekly/WeeklyThemePicker.tsx');
  const LAZY = read('src/app/screens/weekly/LazyWeeklyThemePicker.tsx');

  it('a save answers only the opening that started it (no error or close leaks into the next one)', () => {
    expect(PICKER).toMatch(/const opening = draft\.opening;/);
    // Both ends of the save: its close (success) and its error.
    expect(PICKER.match(/if \(openingRef\.current !== opening\) return;/g)).toHaveLength(2);
  });

  it('each screen names its own focus target, scoped to the routed page (never the hidden graph)', () => {
    expect(LAZY).toContain('returnFocus={returnFocus}');
    expect(read('src/app/screens/today/TodayScreen.tsx')).toContain(
      "document.querySelector<HTMLElement>('.k-page .td-week > .k-btn')",
    );
    expect(read('src/app/screens/review/ReviewScreen.tsx')).toContain(
      "'.k-page .k-dock .k-btn, .k-page .k-empty .k-btn'",
    );
    expect(PICKER).not.toMatch(/querySelector[^\n]*'main /);
  });
});

describe('weeksSinceThemed: "last theme" by spans (a carried theme stays in force)', () => {
  it('a theme picked 4 weeks ago and carried for 3 weeks was last in force 2 weeks ago', () => {
    const since = weeksSinceThemed(
      [themeRow('2026-09-07', ['single_leg_x']), themeRow('2026-09-28', ['back_control'])],
      LIVE,
      THU,
    );
    // SLX: in force 09-07, 09-14, 09-21 (carried) — 2 weeks before 10-05.
    expect(since.get('single_leg_x')).toBe(2);
    // Back Control: picked 09-28, carried through this week.
    expect(since.get('back_control')).toBe(0);
    expect(since.has('mount')).toBe(false);
  });

  it('a later week, a non-Monday key and a dead-only row never start or end a span', () => {
    const since = weeksSinceThemed(
      [
        themeRow('2026-09-21', ['single_leg_x']),
        themeRow('2026-09-28', ['old_position']), // dead only: SLX carries on through it
        { ...themeRow('2026-09-30', ['mount']), week_start: '2026-09-30' }, // a Wednesday
        themeRow('2026-10-12', ['back_control']), // next week
      ],
      LIVE,
      THU,
    );
    expect(since.get('single_leg_x')).toBe(0);
    expect(since.has('mount')).toBe(false);
    expect(since.has('back_control')).toBe(false);
  });

  it('the latest span wins for a position picked twice', () => {
    const since = weeksSinceThemed(
      [
        themeRow('2026-08-31', ['mount']),
        themeRow('2026-09-07', ['single_leg_x']),
        themeRow('2026-09-21', ['mount']),
        themeRow('2026-09-28', ['back_control']),
      ],
      LIVE,
      THU,
    );
    expect(since.get('mount')).toBe(2);
  });
});

describe('selection', () => {
  it('opens on the theme in force — a carried one too — restricted to pickable rows', () => {
    const rows = [themeRow('2026-09-28', ['single_leg_x', 'old_position'])];
    const candidates = themeCandidates(inputs({ weeklyThemes: rows }), THU);
    expect(initialSelection(inputs({ weeklyThemes: rows }), candidates, THU)).toEqual([
      'single_leg_x',
    ]);
    expect(initialSelection(inputs(), candidates, THU)).toEqual([]);
  });

  it(`toggles one id; never more than ${MAX_THEME_POSITIONS}`, () => {
    expect(toggleThemePosition([], 'mount')).toEqual(['mount']);
    expect(toggleThemePosition(['mount', 'single_leg_x'], 'mount')).toEqual(['single_leg_x']);
    const full = Array.from({ length: MAX_THEME_POSITIONS }, (_, i) => `p${i}`);
    expect(toggleThemePosition(full, 'one_more')).toEqual(full);
    expect(toggleThemePosition(full, 'p0')).toHaveLength(MAX_THEME_POSITIONS - 1);
  });

  it('the card count is the deduped union (Deep X Back Take counts once)', () => {
    expect(selectionCardCount(inputs(), [])).toBe(0);
    expect(selectionCardCount(inputs(), ['single_leg_x'])).toBe(14);
    expect(selectionCardCount(inputs(), ['back_control'])).toBe(9);
    expect(selectionCardCount(inputs(), ['single_leg_x', 'back_control'])).toBe(22);
  });
});

describe('copy', () => {
  const candidate = (over: Partial<ThemeCandidate>): ThemeCandidate => ({
    positionId: 'single_leg_x',
    name: 'Single Leg X',
    kind: 'position',
    ownCount: 12,
    entryCount: 2,
    dueCount: 3,
    newCount: 9,
    meanR: 0.8,
    weeksSince: 3,
    ...over,
  });

  it('the score line', () => {
    expect(candidateDetail(candidate({}))).toBe(
      '14 cards (2 entries) · 3 due · 9 new · last theme 3 wk ago',
    );
    expect(
      candidateDetail(
        candidate({ ownCount: 1, entryCount: 0, dueCount: 0, newCount: 0, weeksSince: null }),
      ),
    ).toBe('1 card · never a theme');
    expect(candidateDetail(candidate({ entryCount: 1, weeksSince: 0 }))).toBe(
      '13 cards (1 entry) · 3 due · 9 new · current theme',
    );
  });

  it('the footer agrees with its count', () => {
    expect(WEEKLY_THEME_COPY.set(1)).toBe('Set theme (1 card)');
    expect(WEEKLY_THEME_COPY.set(14)).toBe('Set theme (14 cards)');
  });
});

describe('WeeklyThemePickerBody markup', () => {
  const groups = candidateGroups(themeCandidates(inputs(), THU));
  const render = (selected: readonly string[], cardCount = 14, error: string | null = null) =>
    renderToStaticMarkup(
      <WeeklyThemePickerBody
        groups={groups}
        selected={selected}
        onToggle={() => undefined}
        cardCount={cardCount}
        onSave={() => undefined}
        saving={false}
        error={error}
      />,
    );

  it('one role="checkbox" row per candidate, checked ones aria-checked', () => {
    const html = render(['single_leg_x']);
    const rows = html.match(/role="checkbox"/g) ?? [];
    expect(rows).toHaveLength(groups.reduce((n, g) => n + g.items.length, 0));
    expect(html).toMatch(/aria-checked="true"[^>]*>.*?Single Leg X/);
    expect((html.match(/aria-checked="true"/g) ?? []).length).toBe(1);
    expect(html).toContain('14 cards (2 entries)');
    expect(html).toContain('Set theme (14 cards)');
    expect(html).toContain('<h2');
  });

  it('a score is read whole, and the hairlines start at the names (2026-12-29)', () => {
    // The kit's flush list for the 16 px inset, its wrapping list for the second line
    // ("184 cards (1 entry) · 69 due · 111 new · never a theme" was cut at 390 px).
    expect(render([])).toMatch(/<div class="k-card k-card--flush k-list--wrap wt-list">/);
    const css = readFileSync(
      new URL('../src/app/screens/weekly/weekly.css', import.meta.url),
      'utf8',
    );
    expect(css).toMatch(
      /\.wt-row \{\s*--row-sep-inset: calc\(var\(--row-pad-x\) \+ 24px \+ var\(--sp-3\)\);\s*\}/,
    );
    expect(css).toMatch(/\.wt-check \{[^}]*width: 24px;/);
  });

  it('nothing selected: the save is disabled and says why', () => {
    const html = render([], 0);
    expect(html).toContain(WEEKLY_THEME_COPY.pickOne);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Set theme/);
  });

  it(`at ${MAX_THEME_POSITIONS} positions the unchecked rows are disabled, the checked ones stay toggleable`, () => {
    // The real deck has 16 pickable rows; this slice has 11, so build 14.
    const many: ThemeCandidate[] = Array.from({ length: 14 }, (_, i) => ({
      positionId: `p${String(i).padStart(2, '0')}`,
      name: `Position ${i}`,
      kind: 'position',
      ownCount: 2,
      entryCount: 0,
      dueCount: 0,
      newCount: 2,
      meanR: null,
      weeksSince: null,
    }));
    const html = renderToStaticMarkup(
      <WeeklyThemePickerBody
        groups={candidateGroups(many)}
        selected={many.slice(0, MAX_THEME_POSITIONS).map((c) => c.positionId)}
        onToggle={() => undefined}
        cardCount={24}
        onSave={() => undefined}
        saving={false}
        error={null}
      />,
    );
    expect(html).toContain(WEEKLY_THEME_COPY.max);
    expect(html.match(/aria-checked="false" disabled=""/g) ?? []).toHaveLength(2);
    expect(html.match(/aria-checked="true" disabled=""/g) ?? []).toHaveLength(0);
  });

  it('a failed save is announced', () => {
    expect(render(['mount'], 7, WEEKLY_THEME_COPY.saveFailed)).toContain('role="alert"');
  });

  it('an empty deck has nothing to pick', () => {
    const html = renderToStaticMarkup(
      <WeeklyThemePickerBody
        groups={[]}
        selected={[]}
        onToggle={() => undefined}
        cardCount={0}
        onSave={() => undefined}
        saving={false}
        error={null}
      />,
    );
    expect(html).toContain(WEEKLY_THEME_COPY.empty);
    expect(html).not.toContain('role="checkbox"');
  });
});

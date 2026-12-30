/**
 * Copy guard (Phase 3 spec D19, REQ-summary-9, plan §2 P11): the Today, week
 * and session-summary copy never uses loss framing and never shows fire —
 * weeks on track are repairable, a quiet week is "new week Monday", not a
 * streak that died.
 *
 * Lints the string TABLES the screens render from: every entry of
 * SUMMARY_COPY (Review summary), SESSION_COPY (Review's empty states and its
 * skip toast), CARD_COPY (the Review card's question side: "When:", the
 * name-first "Key points of <name>?", the type hint and the asks), the
 * reference-page copy (REVIEW_CARD_HINT and the reference labels and hints), WEEK_COPY
 * (+ weekLine's four branches), TODAY_COPY (the week's sign, fading,
 * yesterday), DRILL_COPY (the drill card, Review's too) and
 * WEEKLY_THEME_COPY (the weekly theme picker) and REHEARSE_COPY. Each
 * entry is linted generically (a string as is, a function by its source text,
 * so an entry added later is covered without editing this file) AND the
 * function entries are rendered with sample arguments below.
 *
 * And one typographic rule over everything the app can show: the apostrophe is
 * the curly one.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  REFERENCE_TYPE_HINT,
  REFERENCE_TYPE_OPTION_LABEL,
  REFERENCE_TYPE_PICKED_HINT,
} from '../src/app/screens/inbox/entryFields';
import { INBOX_COPY } from '../src/app/screens/inbox/inboxCopy';
import { CAPTURE_COPY } from '../src/app/screens/capture/captureCopy';
import { DECK_COPY } from '../src/app/screens/dedup/deckCopy';
import { DEDUP_COPY, listWords } from '../src/app/screens/dedup/dedupCopy';
import { REFERENCE_ROW_LABEL } from '../src/app/screens/library/LibraryPositionView';
import {
  EDITOR_COPY,
  POSITION_KIND_HINT,
  REVIEW_CARD_HINT,
} from '../src/app/screens/library/editorCopy';
import {
  OFFMAT_COMPETE_COPY,
  OFFMAT_FIELD_COPY,
  OFFMAT_LOG_COPY,
  OFFMAT_PROGRESS_COPY,
  OFFMAT_SCREEN_COPY,
  OFFMAT_SETTINGS_COPY,
  OFFMAT_TIMER_COPY,
  OFFMAT_WEEK_COPY,
  OFFMAT_WHY_COPY,
} from '../src/app/screens/offmat/offmatCopy';
import { BELT_COPY } from '../src/app/screens/offmat/offmatNames';
import { OFFMAT_TODAY_COPY } from '../src/app/screens/offmat/offmatTodayModel';
import * as OFFMAT_RESEARCH from '../src/app/screens/offmat/researchCopy';
import { RULES_COPY } from '../src/app/screens/rules/rulesCopy';
import { RULES_ENTRY_COPY } from '../src/app/screens/rules/rulesEntryCopy';
import { SEARCH_COPY } from '../src/app/search/searchCopy';
import { REHEARSE_COPY } from '../src/app/screens/rehearse/rehearseCopy';
import { formatNextDue, SESSION_COPY, SUMMARY_COPY } from '../src/app/screens/review/reviewLogic';
import { REFERENCE_SRS_LABEL } from '../src/app/screens/technique/techniqueLogic';
import { NOTES_COPY } from '../src/app/screens/technique/notesCopy';
import { ADVICE_WORDS } from '../src/shared/notesFormat';
import { FORMAT_COPY } from '../src/app/screens/format/formatCopy';
import { DRILL_COPY } from '../src/app/screens/today/drillPlan';
import { TODAY_COPY, WEEK_COPY, weekLine, weeksOnTrack } from '../src/app/screens/today/todayLogic';
import { WEEKLY_THEME_COPY } from '../src/app/screens/weekly/weeklyThemeLogic';
import { gradeHintSlot } from '../src/app/ui/kit/GradeRow';
import { PROBLEM_COPY, VIDEO_COPY } from '../src/app/ui/video/videoCopy';
import { countNoun, pluralNoun } from '../src/shared/plural';
import { NOT_GRADED_NOTICE } from '../src/shared/reviewCard';
import { CARD_COPY } from '../src/shared/situation';
import { code } from './helpers/staticImports';
import { entryKind, listDir } from './helpers/walk';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FORBIDDEN = /lost|broke|broken|missed your streak|streak ended|🔥/i;

/** Every entry of a copy table as lintable text: strings verbatim, functions by source. */
function tableTexts(table: Readonly<Record<string, unknown>>): [string, string][] {
  return Object.entries(table).map(([key, value]) => {
    if (typeof value === 'string') return [key, value];
    if (typeof value === 'function') return [key, String(value)];
    throw new Error(`copy table entry "${key}" is neither a string nor a function`);
  });
}

/** A nested data table (Off the mat's research copy) as flat [path, text] entries. */
function flatTexts(
  prefix: string,
  value: unknown,
  out: [string, string][] = [],
): [string, string][] {
  if (typeof value === 'string') out.push([prefix, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => flatTexts(`${prefix}.${i}`, v, out));
  else if (typeof value === 'object' && value !== null) {
    for (const [k, v] of Object.entries(value)) flatTexts(`${prefix}.${k}`, v, out);
  }
  return out;
}

function expectClean(label: string, text: string): void {
  expect(FORBIDDEN.test(text), `${label}: "${text}"`).toBe(false);
}

describe('the guard itself', () => {
  it('catches every forbidden form, case-insensitively', () => {
    for (const bad of [
      'Streak lost',
      'You broke it',
      'Broken streak',
      'You MISSED YOUR STREAK',
      'Streak ended',
      '🔥 12',
    ]) {
      expect(FORBIDDEN.test(bad)).toBe(true);
    }
    expect(FORBIDDEN.test('3 weeks on track · 2 of 5 days this week')).toBe(false);
  });

  it('a function entry is linted through its source text, which keeps the template copy', () => {
    const texts = new Map(tableTexts(WEEK_COPY));
    expect(texts.get('unreachable')).toContain('new week Monday');
    expect(texts.get('onTrack')).toContain('on track · ');
  });
});

describe('copy tables: no loss framing, no fire', () => {
  it.each([
    ['SUMMARY_COPY', SUMMARY_COPY],
    ['SESSION_COPY', SESSION_COPY],
    ['CARD_COPY', CARD_COPY],
    ['WEEK_COPY', WEEK_COPY],
    ['TODAY_COPY', TODAY_COPY],
    ['DRILL_COPY', DRILL_COPY],
    ['WEEKLY_THEME_COPY', WEEKLY_THEME_COPY],
    ['REHEARSE_COPY', REHEARSE_COPY],
    // Capture (SPEC §7): the note, a file, what was saved, a video to attach.
    ['CAPTURE_COPY', CAPTURE_COPY],
    // The dedup check (SPEC §3, §7 Inbox and Library) and "Find duplicates".
    ['DEDUP_COPY', DEDUP_COPY],
    ['DECK_COPY', DECK_COPY],
    // The notes timeline (SPEC §7 Steps): the step counts.
    ['NOTES_COPY', NOTES_COPY],
    // The notes house format's advice (SPEC §10), read in the app and the CLI.
    ['ADVICE_WORDS', ADVICE_WORDS],
    // Library → Check formatting (SPEC §7).
    ['FORMAT_COPY', FORMAT_COPY],
    // Off the mat (SPEC §7): the screen tables.
    ['OFFMAT_SCREEN_COPY', OFFMAT_SCREEN_COPY],
    ['OFFMAT_WEEK_COPY', OFFMAT_WEEK_COPY],
    ['OFFMAT_FIELD_COPY', OFFMAT_FIELD_COPY],
    ['OFFMAT_LOG_COPY', OFFMAT_LOG_COPY],
    ['OFFMAT_TIMER_COPY', OFFMAT_TIMER_COPY],
    ['OFFMAT_SETTINGS_COPY', OFFMAT_SETTINGS_COPY],
    ['OFFMAT_PROGRESS_COPY', OFFMAT_PROGRESS_COPY],
    ['OFFMAT_COMPETE_COPY', OFFMAT_COMPETE_COPY],
    ['OFFMAT_TODAY_COPY', OFFMAT_TODAY_COPY],
    ['BELT_COPY', BELT_COPY],
    ['OFFMAT_WHY_COPY', OFFMAT_WHY_COPY],
    // Rules (SPEC §7): the screen table (the rules' own wording — rulebook
    // terms such as "broken" grips — lives in content/, not linted here).
    ['RULES_COPY', RULES_COPY],
    // …and its entry points outside the section (the Library, Today).
    ['RULES_ENTRY_COPY', RULES_ENTRY_COPY],
    // Video links and start times (SPEC §7 Video): the cards, the add form.
    ['VIDEO_COPY', VIDEO_COPY],
    ['PROBLEM_COPY', PROBLEM_COPY],
    // The reference-page copy (item 3): the editor switch's line, the Library
    // row, the technique header, the Inbox Type option and its two hints, and
    // the notice of a grade refused outside Review.
    ['REVIEW_CARD_HINT', REVIEW_CARD_HINT],
    // The two editors (SPEC §7 Library).
    ['EDITOR_COPY', EDITOR_COPY],
    ['POSITION_KIND_HINT', POSITION_KIND_HINT],
    [
      'reference labels',
      {
        REFERENCE_ROW_LABEL,
        REFERENCE_SRS_LABEL,
        REFERENCE_TYPE_OPTION_LABEL,
        REFERENCE_TYPE_HINT,
        REFERENCE_TYPE_PICKED_HINT,
        NOT_GRADED_NOTICE,
      },
    ],
  ] as const)('%s — every entry (strings and function sources)', (name, table) => {
    const texts = tableTexts(table);
    expect(texts.length).toBeGreaterThan(0);
    for (const [key, text] of texts) expectClean(`${name}.${key}`, text);
  });

  it('Off the mat research copy — every text of its data tables', () => {
    const texts = flatTexts('OFFMAT_RESEARCH', OFFMAT_RESEARCH);
    expect(texts.length).toBeGreaterThan(40);
    for (const [key, text] of texts) expectClean(key, text);
  });

  it('SEARCH_COPY — every text, its functions rendered, singular and plural', () => {
    const { groups, ...flat } = SEARCH_COPY;
    for (const [key, text] of [...tableTexts(flat), ...tableTexts(groups)]) {
      expectClean(`SEARCH_COPY.${key}`, text);
    }
    expect(SEARCH_COPY.results(0)).toBe('No results');
    expect(SEARCH_COPY.results(1)).toBe('1 result');
    expect(SEARCH_COPY.results(12)).toBe('12 results');
    expect(SEARCH_COPY.more(3)).toBe('Show 3 more');
    expect(SEARCH_COPY.onMap(1)).toBe('See its technique on the map');
    expect(SEARCH_COPY.onMap(4)).toBe('See its 4 techniques on the map');
    expect(SEARCH_COPY.noneTitle('slxx')).toBe('Nothing for “slxx”');
    expect(SEARCH_COPY.near('slxx')).toBe('Nothing says “slxx”. Close to it:');
  });

  it('INBOX_COPY — every text, its functions rendered, singular and plural', () => {
    const { aiRefusal, aiCutOff, aiFailed, ...flat } = INBOX_COPY;
    for (const table of [flat, aiRefusal, aiCutOff, aiFailed]) {
      for (const [key, text] of tableTexts(table)) expectClean(`INBOX_COPY.${key}`, text);
    }
    expect(INBOX_COPY.toFile(0)).toBe('Nothing to file');
    expect(INBOX_COPY.toFile(1)).toBe('1 note to file');
    expect(INBOX_COPY.toFile(2)).toBe('2 notes to file');
    expect(INBOX_COPY.include('Knee Slide')).toBe('Include Knee Slide');
    expect(INBOX_COPY.restoreNote('Armbar')).toBe('Restore “Armbar”');
    expect(INBOX_COPY.changes(listWords(['Type', 'Cue']))).toBe('Changes Type and Cue');
    expect(CAPTURE_COPY.inbox(0)).toBe('Inbox');
    expect(CAPTURE_COPY.inbox(3)).toBe('Inbox (3)');
  });

  it('RULES_ENTRY_COPY functions rendered, singular and plural', () => {
    expect(RULES_ENTRY_COPY.todayDue(1)).toBe('1 question due');
    expect(RULES_ENTRY_COPY.todayDue(3)).toBe('3 questions due');
    expect(RULES_ENTRY_COPY.todayUpdated(1)).toBe('a rule changed, 1 asks again');
    expect(RULES_ENTRY_COPY.todayUpdated(2)).toBe('rules changed, 2 ask again');
    expect(RULES_ENTRY_COPY.todayComp('City Open', 'ibjjf')).toBe('City Open');
    expect(RULES_ENTRY_COPY.todayComp(null, 'grappling')).toBe('Grappling Industries competition');
    expect(RULES_ENTRY_COPY.todayCompHint(12, 'gi', 'ibjjf')).toBe(
      'In 12 days · gi · the IBJJF rules',
    );
    expect(RULES_ENTRY_COPY.todayCompHint(1, 'nogi', 'grappling')).toBe(
      'Tomorrow · no-gi · the Grappling Industries rules',
    );
    // ADCC Opens are taught as the European Opens hold them, and the way there says so.
    expect(RULES_ENTRY_COPY.todayCompHint(0, 'nogi', 'adcc')).toBe(
      'Today · no-gi · the ADCC Open rules (Europe)',
    );
    for (const n of [1, 2, 21]) {
      expectClean('RULES_ENTRY_COPY', RULES_ENTRY_COPY.todayDue(n));
      expectClean('RULES_ENTRY_COPY', RULES_ENTRY_COPY.todayUpdated(n));
      expectClean('RULES_ENTRY_COPY', RULES_ENTRY_COPY.todayCompHint(n, 'gi', 'ibjjf'));
    }
  });

  it('SESSION_COPY functions rendered, singular and plural', () => {
    expect(SESSION_COPY.reviewDue(1)).toBe('Review due (1 card)');
    expect(SESSION_COPY.reviewDue(61)).toBe('Review due (61 cards)');
    for (const n of [1, 2, 61]) expectClean('SESSION_COPY', SESSION_COPY.reviewDue(n));
  });

  it('SUMMARY_COPY functions rendered', () => {
    const rendered = [
      SUMMARY_COPY.more(1),
      SUMMARY_COPY.more(12),
      SUMMARY_COPY.loggedOnly(1),
      SUMMARY_COPY.loggedOnly(3),
      SUMMARY_COPY.agreement({ n: 5, within1: 4 }),
      SUMMARY_COPY.reviewToday(1),
      SUMMARY_COPY.reviewToday(12),
    ];
    for (const text of rendered) expectClean('SUMMARY_COPY', text);
  });

  it('CARD_COPY functions rendered (the name-first question)', () => {
    const rendered = [
      CARD_COPY.keyPoints('Knee Cut'),
      CARD_COPY.keyPoints('Stance & Grip Fighting'),
    ];
    expect(rendered[0]).toBe('Key points of Knee Cut?');
    for (const text of rendered) expectClean('CARD_COPY', text);
  });

  it('TODAY_COPY functions rendered', () => {
    const rendered = [
      TODAY_COPY.reviewQueue(12),
      TODAY_COPY.dueCount(3),
      TODAY_COPY.allDone(1),
      TODAY_COPY.allDone(14),
      TODAY_COPY.doneToday(3),
      TODAY_COPY.fadingScore(0.61),
      TODAY_COPY.fadingCounts({ dueCount: 2, totalCount: 9 }),
      TODAY_COPY.yesterdayTitle(4),
    ];
    for (const text of rendered) expectClean('TODAY_COPY', text);
  });

  it('WEEKLY_THEME_COPY functions rendered, singular and plural', () => {
    const rendered = [
      WEEKLY_THEME_COPY.cards(1, 0),
      WEEKLY_THEME_COPY.cards(12, 2),
      WEEKLY_THEME_COPY.cards(0, 1),
      WEEKLY_THEME_COPY.due(3),
      WEEKLY_THEME_COPY.fresh(9),
      WEEKLY_THEME_COPY.lastTheme(null),
      WEEKLY_THEME_COPY.lastTheme(0),
      WEEKLY_THEME_COPY.lastTheme(3),
      WEEKLY_THEME_COPY.set(1),
      WEEKLY_THEME_COPY.set(14),
    ];
    expect(WEEKLY_THEME_COPY.cards(0, 1)).toBe('1 card (1 entry)');
    expect(WEEKLY_THEME_COPY.cards(12, 2)).toBe('14 cards (2 entries)');
    for (const text of rendered) {
      expectClean('WEEKLY_THEME_COPY', text);
      expect(ONE_WITH_PLURAL.test(text), text).toBe(false);
    }
  });

  it('WEEK_COPY functions rendered, singular and plural', () => {
    const rendered = [
      WEEK_COPY.unreachable(2, 5),
      WEEK_COPY.firstWeek(0, 5),
      WEEK_COPY.onTrack(1, 3, 5),
      WEEK_COPY.onTrack(7, 5, 5),
      WEEK_COPY.repairable(1, 1, 5),
      WEEK_COPY.repairable(3, 4, 5),
    ];
    for (const text of rendered) expectClean('WEEK_COPY', text);
  });
});

describe('weekLine — all four branches lint clean', () => {
  // Thursday 2026-07-09 / Friday 2026-07-10 / Sunday 2026-07-12; their week starts Monday 2026-07-06.
  const thu = new Date(2026, 6, 9, 12, 0);
  const fri = new Date(2026, 6, 10, 12, 0);
  const sun = new Date(2026, 6, 12, 20, 0);
  const days = (...keys: string[]) => new Set(keys);
  const lastWeek = ['2026-06-29', '2026-06-30', '2026-07-01', '2026-07-02', '2026-07-03'];

  it.each([
    [
      'unreachable',
      weekLine(weeksOnTrack(days('2026-07-06', '2026-07-12'), sun, 5)),
      /^2 of 5 days this week · new week Monday$/,
    ],
    [
      'first week',
      weekLine(weeksOnTrack(days('2026-07-06'), thu, 5)),
      /^First week · 1 of 5 days so far$/,
    ],
    [
      'on track',
      weekLine(weeksOnTrack(days(...lastWeek, '2026-07-06'), thu, 5)),
      /^1 week on track · 1 of 5 days this week$/,
    ],
    [
      'repair in reach',
      weekLine(weeksOnTrack(days(...lastWeek, '2026-07-06'), fri, 5)),
      /^1 week on track · 1 of 5 days this week · 4 of 5 keeps the run$/,
    ],
  ])('%s', (label, line, shape) => {
    expect(line).toMatch(shape);
    expectClean(`weekLine (${label})`, line);
  });
});

// ─── Follow-up B4: a count always agrees with its noun ────────────────────────

const PLURAL_NOUNS = 'cards|days|steps|weeks|phases|seconds|techniques|fundamentals|reviews';
/** "1 cards", "1 days" … — a singular count with a plural noun. */
const ONE_WITH_PLURAL = new RegExp(`(?:^|[^\\d.,])1 (?:${PLURAL_NOUNS})\\b`);

describe('counts agree with their nouns (follow-up B4)', () => {
  it('countNoun / pluralNoun: singular for exactly 1, plural otherwise (0 included)', () => {
    expect(countNoun(1, 'card')).toBe('1 card');
    expect(countNoun(0, 'card')).toBe('0 cards');
    expect(countNoun(64, 'card')).toBe('64 cards');
    expect(countNoun(1, 'day')).toBe('1 day');
    expect(pluralNoun(2, 'person', 'people')).toBe('people');
    expect(pluralNoun(1, 'person', 'people')).toBe('person');
  });

  it('the guard itself catches "1 cards" and lets "1 card" / "11 cards" / "2.1 days" through', () => {
    expect(ONE_WITH_PLURAL.test('1 cards due · 0 reviewed today')).toBe(true);
    expect(ONE_WITH_PLURAL.test('in 1 days')).toBe(true);
    expect(ONE_WITH_PLURAL.test('1 card due')).toBe(false);
    expect(ONE_WITH_PLURAL.test('11 cards due')).toBe(false);
    expect(ONE_WITH_PLURAL.test('21 days')).toBe(false);
  });

  it('every Today / Review / Rehearse count renders agreed at 1 and at 2', () => {
    const now = '2026-07-09T10:00:00.000Z';
    const at = (days: number): string =>
      new Date(Date.parse(now) + days * 86_400_000).toISOString();
    const ones = [
      TODAY_COPY.reviewQueue(1),
      TODAY_COPY.allDone(1),
      TODAY_COPY.doneToday(1),
      TODAY_COPY.yesterdayTitle(1),
      TODAY_COPY.fadingCounts({ dueCount: 1, totalCount: 1 }),
      // A target of one day a week is allowed: every line of it reads "1 day".
      ...[1, 5].flatMap((target) => [
        WEEK_COPY.onTrack(1, 1, target),
        WEEK_COPY.repairable(1, 1, target),
        WEEK_COPY.unreachable(1, target),
        WEEK_COPY.firstWeek(1, target),
      ]),
      SUMMARY_COPY.more(1),
      SUMMARY_COPY.loggedOnly(1),
      SUMMARY_COPY.reviewToday(1),
      SESSION_COPY.reviewDue(1),
      formatNextDue(at(1), now),
      gradeHintSlot({ short: '→ 1 d', label: '→ 1 d', intervalDays: 1 })?.description ?? '',
    ];
    for (const text of ones) expect(ONE_WITH_PLURAL.test(text), text).toBe(false);
    expect(TODAY_COPY.reviewQueue(1)).toBe('Review 1 card');
    expect(TODAY_COPY.reviewQueue(14)).toBe('Review 14 cards');
    expect(WEEK_COPY.onTrack(1, 1, 5)).toMatch(/^1 week on track/);
    expect(WEEK_COPY.onTrack(2, 1, 5)).toMatch(/^2 weeks on track/);
    expect(WEEK_COPY.onTrack(2, 0, 1)).toBe('2 weeks on track · 0 of 1 day this week');
    expect(formatNextDue(at(2), now)).toBe('in 2 days');
    expect(gradeHintSlot({ short: '→ 2 d', label: '→ 2 d', intervalDays: 2 })?.description).toBe(
      'Preview: next review in 2 days',
    );
  });

  it('no hand-rolled plural and no bare "<n> <plural noun>" template in the learning screens', () => {
    const offenders: string[] = [];
    for (const dir of [
      'today',
      'review',
      'rehearse',
      'technique',
      'weekly',
      'dedup',
      'inbox',
      'capture',
      'library',
      'offmat',
      'rules',
      'format',
    ]) {
      const base = join(ROOT, 'src/app/screens', dir);
      for (const entry of listDir(base)) {
        if (!/\.tsx?$/.test(entry)) continue;
        const source = code(readFileSync(join(base, entry), 'utf8'), entry);
        const bad = [
          /=== 1 \? '' : 's'/,
          new RegExp(`\\$\\{[^}]+\\} (?:${PLURAL_NOUNS})\\b`),
          // (`cards={…}` after another prop is a prop, not a count.)
          new RegExp(`\\{[^{}]+\\}\\s+(?:${PLURAL_NOUNS})\\b(?!=)`),
        ].filter((re) => re.test(source));
        if (bad.length > 0) offenders.push(`${dir}/${entry}: ${bad.map(String).join(' ')}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('the dedup check copy: counts agree, at 1 and at 2', () => {
  const nouns = 'cards|questions|lines|changes|entries|more lines|names';
  const oneWithPlural = new RegExp(`(?:^|[^\\d.,])1 (?:${nouns})\\b`);

  it('renders every count agreed', () => {
    for (const n of [1, 2]) {
      const rendered = [
        DEDUP_COPY.structuring(n),
        DEDUP_COPY.checkedAgainst(n),
        DEDUP_COPY.intoExisting(n),
        DEDUP_COPY.alreadyThere(n),
        DEDUP_COPY.questionsForYou(n),
        DEDUP_COPY.namesToChange(n),
        DEDUP_COPY.alsoElsewhere(n, 'Knee Slide'),
        DEDUP_COPY.leftOut(n),
        DEDUP_COPY.folded(n),
        DEDUP_COPY.moreLines(n),
        DEDUP_COPY.answerToApply(n),
        DEDUP_COPY.renameToApply(n),
        DEDUP_COPY.liveQuestionsLeft(n),
        DEDUP_COPY.applied(n, n),
        DEDUP_COPY.guardedMany(n),
        DEDUP_COPY.addedOverlay(n, 'Trigger'),
        DEDUP_COPY.addedOverlay(n, '', n),
        DEDUP_COPY.comeAlong(n),
      ];
      for (const text of rendered) {
        expect(oneWithPlural.test(text), text).toBe(false);
        expectClean('DEDUP_COPY', text);
      }
    }
    expect(DEDUP_COPY.intoExisting(1)).toBe('1 goes into an existing card');
    expect(DEDUP_COPY.intoExisting(2)).toBe('2 go into existing cards');
    expect(DEDUP_COPY.leftOut(1)).toBe('1 line already there is left out.');
    expect(DEDUP_COPY.leftOut(3)).toBe('3 lines already there are left out.');
    expect(DEDUP_COPY.folded(1)).toBe('Your note mentions this move twice: every part is here.');
    expect(DEDUP_COPY.applied(1, 0)).toBe('Applied 1 change.');
    expect(DEDUP_COPY.applied(3, 1)).toBe('Applied 3 changes. 1 went into an existing card.');
    expect(DEDUP_COPY.liveQuestionsLeft(0)).toBe('No questions left: ready to apply.');
    expect(DEDUP_COPY.namesToChange(1)).toBe('1 name to change');
    expect(DEDUP_COPY.namesToChange(2)).toBe('2 names to change');
    expect(DEDUP_COPY.addedOverlay(0, '')).toBe('It already has every line you wrote.');
    expect(DEDUP_COPY.addedOverlay(2, listWords(['Trigger', 'Cue']))).toBe(
      'Added 2 new lines and filled Trigger and Cue. Save to keep the changes.',
    );
    expect(listWords(['Type', 'Trigger', 'Cue'])).toBe('Type, Trigger and Cue');
  });
});

describe('the deck check copy: counts agree, at 1 and at 2', () => {
  const oneWithPlural = /(?:^|[^\d.,])1 (?:cards|close pairs|times|days|later merges)\b/;

  it('renders every count agreed', () => {
    for (const n of [1, 2]) {
      const rendered = [
        DECK_COPY.judging(n),
        DECK_COPY.checked(n),
        DECK_COPY.mergedForYou(n),
        DECK_COPY.mergedByYou(n),
        DECK_COPY.keptApart(n),
        DECK_COPY.toDecide(n),
        DECK_COPY.reviewed(n),
        DECK_COPY.when(n + 1),
        DECK_COPY.announceDone(n),
        DECK_COPY.alsoUndone(n),
        DECK_COPY.undoneFirst(n),
      ];
      for (const line of rendered) {
        expect(oneWithPlural.test(line), line).toBe(false);
        expectClean('DECK_COPY', line);
      }
    }
    expect(DECK_COPY.checked(1)).toBe('Checked your 1 card');
    expect(DECK_COPY.reviewed(0)).toBe('Not reviewed yet');
    expect(DECK_COPY.reviewed(1)).toBe('Reviewed 1 time');
    expect(DECK_COPY.when(0)).toBe('today');
    expect(DECK_COPY.when(1)).toBe('yesterday');
    expect(DECK_COPY.when(2)).toBe('2 days ago');
    expect(DECK_COPY.alsoUndone(1)).toBe('1 later merge of the same card was undone too.');
    expect(DECK_COPY.alsoUndone(2)).toBe('2 later merges of the same card were undone too.');
    expect(DECK_COPY.undoneFirst(1)).toBe('1 later merge of the same card was undone first.');
    expect(DECK_COPY.undoneFirst(2)).toBe('2 later merges of the same card were undone first.');
  });
});

describe('the format check copy: counts agree, at 1 and at 2', () => {
  it('renders every count agreed', () => {
    const oneWithPlural = /(?:^|[^\d.,])1 (?:cards|tidies|steps|changes)\b/;
    for (const n of [1, 2]) {
      for (const line of [
        FORMAT_COPY.summary(n, n, n),
        FORMAT_COPY.tidyAll(n),
        FORMAT_COPY.announceTidied(n),
        FORMAT_COPY.announceUndone(n),
        FORMAT_COPY.fixAll(n),
        FORMAT_COPY.announceFixed(n),
        FORMAT_COPY.announceChangesUndone(n),
        FORMAT_COPY.fixingProgress(n, n),
        FORMAT_COPY.fixAllDone(n, n, n),
        FORMAT_COPY.fixAllStopped(n, n),
      ]) {
        expect(oneWithPlural.test(line), line).toBe(false);
      }
    }
    expect(FORMAT_COPY.fixAllDone(1, 2, 1)).toBe(
      '1 card tidied · 2 cards fixed with AI · 1 card not fixed',
    );
    expect(FORMAT_COPY.fixAllDone(0, 1, 0)).toBe('1 card fixed with AI');
    expect(FORMAT_COPY.fixAllStopped(1, 2)).toBe(
      'Stopped: 1 card fixed with AI · 2 cards not sent',
    );
    expect(FORMAT_COPY.fixingProgress(2, 5)).toBe('Fixing with AI: 2 of 5 cards');
    expect(FORMAT_COPY.announceChangesUndone(1)).toBe('1 change undone');
    expect(FORMAT_COPY.summary(1, 1, 1)).toBe(
      'Checked 1 card · 1 card to tidy · 1 card with advice',
    );
    expect(FORMAT_COPY.announceUndone(2)).toBe('2 tidies undone');
  });
});

describe('typography: one apostrophe on screen', () => {
  /**
   * The rules' own words, under revisions a test pins (rules-content.test.ts):
   * a sign changed there would ask the owner's old answers again.
   */
  const PINNED = ["src/app/screens/rules/content/labels.ts: Referee's decision"];

  /** A straight apostrophe in a word, or a hyphen the typeface does not draw. */
  const STRAIGHT = /[\p{L}\d]'|'\p{L}|&apos;|&#39;|\u2011/u;

  /** Every piece of text a source file can show: its strings, templates and JSX. */
  function shown(file: string, source: string): string[] {
    const texts: string[] = [];
    const visit = (node: ts.Node): void => {
      // `throw new Error('…')` speaks to us, not to the screen.
      if (ts.isNewExpression(node) && /Error$/.test(node.expression.getText(tree))) return;
      if (
        ts.isStringLiteralLike(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddleOrTemplateTail(node) ||
        ts.isJsxText(node)
      )
        texts.push(node.text);
      ts.forEachChild(node, visit);
    };
    const tree = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    visit(tree);
    return texts;
  }

  it('reads strings, templates and JSX, and leaves comments and errors out', () => {
    const source = [
      "// what's here",
      "const a = \"Today's\"; const b = `${x}'s card`; const c = <p>It's on</p>;",
      'throw new Error("doesn\'t load");',
      "const d = 'the card’s own';",
    ].join('\n');
    expect(shown('a.tsx', source).filter((text) => STRAIGHT.test(text))).toEqual([
      "Today's",
      "'s card",
      "It's on",
    ]);
  });

  it('every one is curly, as in the rest of the app’s text', () => {
    const found: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of listDir(join(ROOT, dir))) {
        const path = `${dir}/${entry}`;
        const kind = entryKind(join(ROOT, path));
        if (kind === 'dir') walk(path);
        else if (kind !== null && /\.tsx?$/.test(entry)) {
          for (const text of shown(entry, readFileSync(join(ROOT, path), 'utf8')))
            if (STRAIGHT.test(text)) found.push(`${path}: ${text.trim()}`);
        }
      }
    };
    walk('src/app');
    walk('src/shared');
    expect(found).toEqual(PINNED);
  });
});

describe('no fire anywhere in the app source', () => {
  it('no 🔥 in any src file', () => {
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of listDir(dir)) {
        const path = join(dir, entry);
        const kind = entryKind(path);
        if (kind === null) continue;
        if (kind === 'dir') walk(path);
        else if (/\.(ts|tsx|css|html)$/.test(entry) && readFileSync(path, 'utf8').includes('🔥'))
          offenders.push(path);
      }
    };
    walk(join(ROOT, 'src'));
    expect(offenders).toEqual([]);
  });
});

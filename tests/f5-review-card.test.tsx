/**
 * F5 review card + summary markup (Phase 3 spec §3.1 R-1..R-12, §6
 * `tests/f5-review-card.test.tsx`). Plain node: `renderToStaticMarkup`
 * inside `<MemoryRouter>` and `<MotionConfig reducedMotion="always">` (the
 * kit's reduced-motion branches render their final state), no Dexie, no DOM.
 *
 * The load-bearing invariant: the technique NAME (and cue, notes, grade row,
 * interval previews) is never in the front's markup — the front and the back
 * are conditional subtrees, the back alone wrapped in the shared Reveal. The
 * one documented exception (owner decision 2026-09-28): a trigger-less card
 * is asked by name, "Key points of <name>?" in `.rv-situation--name`, while
 * its cue, notes and grade row stay off the front like every card's.
 * Source scans pin the acceptance items that markup cannot show (no grade
 * haptic in the card, `Session = { key; cards }`, no compat token alias in
 * review.css). That no streak API survives anywhere is the Phase 4 final gate
 * in tests/docs-contract.test.tsx.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, useEffect, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CardEntry } from '../src/app/db/repo';
import { techniquePath } from '../src/app/nav';
import {
  AI_ERROR_COPY,
  ReviewCard,
  ReviewCardBack,
  ReviewCardFront,
  type AiState,
  type ReviewCardFrontProps,
} from '../src/app/screens/review/ReviewCard';
import {
  forgetOpenCard,
  keepOpenCard,
  leaveOpenCard,
  OPEN_CARD_MS,
  openCard,
} from '../src/app/screens/review/reviewDraft';
import {
  CARD_ENTER,
  CardStage,
  ReviewSummaryView,
  stageCountFor,
  useMixChoice,
  type StageCount,
} from '../src/app/screens/review/ReviewScreen';
import {
  sessionInsights,
  SUMMARY_COPY,
  type SessionResult,
} from '../src/app/screens/review/reviewLogic';
import { COUNT_UP_MAX_S, countUpDuration } from '../src/app/ui/kit/CountUp';
import { Screen } from '../src/app/ui/kit/Screen';
import { SessionBar } from '../src/app/ui/kit/SessionBar';
import { GRADE_PREVIEW_NOTE } from '../src/app/ui/kit/GradeRow';
import { reviewMix } from '../src/app/screens/settings/settingsStore';
import { CARD_COPY } from '../src/shared/situation';
import type { PositionRow, RecallGrade, SrsStateRow, TechniqueRow } from '../src/shared/types';
import { cascadedValue, type ElementModel } from './helpers/cssCascade';
import { displayMoments, displaySelectors } from './helpers/displayTier';
import { installFakeDom, reactProps, type FakeElement } from './helpers/fakeDom';
import { LEGACY_ALIASES } from './helpers/legacyAliases';
import { code } from './helpers/staticImports';

/** The AI's check: its answer, or none yet. */
const asked = vi.hoisted(() => ({ answer: null as unknown }));

vi.mock('../src/app/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/app/api/client')>()),
  apiAiRecallGrade: (_body: unknown, signal?: AbortSignal) =>
    asked.answer !== null
      ? Promise.resolve(asked.answer)
      : new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new DOMException('gone', 'AbortError')));
        }),
}));

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

const NOW = '2026-09-25T10:00:00.000Z';
const noop = (): void => undefined;

// ─── Fixtures ─────────────────────────────────────────────────────────────────

function technique(partial: Partial<TechniqueRow> = {}): TechniqueRow {
  return {
    id: 'ankle_pick',
    position_id: 'standing',
    name: 'Ankle Pick',
    type: 'takedown',
    leads_to: null,
    trigger: 'Opponent leans in or reaches',
    priority: null,
    cue: 'Chop the ankle SECRETCUE',
    gi_only: 0,
    in_gameplan: 1,
    notes_md: '- Level change, grab the heel SECRETNOTE\n',
    sort_order: 0,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    ...partial,
  };
}

const POSITION: PositionRow = {
  id: 'standing',
  name: 'Standing',
  kind: 'position',
  type: null,
  notes_md: '',
  sort_order: 0,
  created_at: NOW,
  updated_at: NOW,
  deleted_at: null,
};

function card(t: Partial<TechniqueRow> = {}, srs?: SrsStateRow): CardEntry {
  return {
    technique: technique(t),
    position: POSITION,
    srs,
    status: srs === undefined ? 'new' : 'reviewing',
    sortKey: srs?.next_review ?? '',
  };
}

/** Graded earlier today, due again in 10 days: a grade now is logged only. */
const REVIEWED_TODAY: SrsStateRow = {
  technique_id: 'ankle_pick',
  ease_factor: 2.5,
  interval_days: 10,
  repetitions: 2,
  next_review: '2026-10-05T10:00:00.000Z',
  last_review: '2026-09-25T08:00:00.000Z',
  seed_ease_factor: 2.5,
  seed_interval_days: 0,
  seed_repetitions: 0,
  seed_next_review: null,
  seed_last_review: null,
  updated_at: '2026-09-25T08:00:00.000Z',
};

function render(node: ReactNode): string {
  return renderToStaticMarkup(
    <MotionConfig reducedMotion="always">
      <MemoryRouter>{node}</MemoryRouter>
    </MotionConfig>,
  );
}

/** Visible text of an HTML fragment (tags stripped, entities the tests need decoded). */
function text(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");
}

/** The visible text of every <button> in the markup. */
function buttonTexts(html: string): string[] {
  return [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].map((m) =>
    text(m[1] ?? '').trim(),
  );
}

/** The inner HTML of the first element carrying `cls` (no nesting of the same tag inside). */
function inner(html: string, tag: string, cls: string): string {
  const re = new RegExp(`<${tag}\\b[^>]*class="[^"]*\\b${cls}\\b[^"]*"[^>]*>([\\s\\S]*?)</${tag}>`);
  return re.exec(html)?.[1] ?? '';
}

function front(props: Partial<ReviewCardFrontProps> = {}): string {
  return render(
    <ReviewCardFront
      card={card()}
      text=""
      onText={noop}
      aiAvailable={false}
      aiLoading={false}
      onCheck={noop}
      onReveal={noop}
      autoFocus={false}
      {...props}
    />,
  );
}

function back(
  options: {
    entry?: CardEntry;
    recalled?: string;
    ai?: AiState;
    grading?: boolean;
  } = {},
): string {
  return render(
    <ReviewCardBack
      card={options.entry ?? card()}
      recalled={options.recalled ?? ''}
      ai={options.ai ?? { status: 'idle' }}
      nowIso={NOW}
      onGrade={noop}
      grading={options.grading ?? false}
      autoFocus={false}
    />,
  );
}

// ─── Front ────────────────────────────────────────────────────────────────────

describe('ReviewCardFront — the situation, never the answer (R-1..R-5)', () => {
  it('asks the situation: position, the kit Situation at sign size, the ask, the recall line', () => {
    const html = front();
    expect(inner(html, 'div', 'rv-card__position')).toBe('Standing');
    expect(html).toContain('<p class="k-when k-when--sign rv-situation">');
    expect(html).toContain('<span class="k-when__tag">When</span>');
    expect(text(inner(html, 'p', 'rv-situation'))).toBe('When Opponent leans in or reaches');
    expect(text(inner(html, 'p', 'rv-ask'))).toBe('What do you do?');
    expect(html).toMatch(/<textarea class="k-input rv-recall-line" rows="2"/);
    expect(html).toContain('placeholder="One line: what do you do?"');
  });

  it('the name, cue, notes, grade row and interval previews are NOT in the markup', () => {
    for (const html of [front(), front({ text: 'sprawl', aiAvailable: true })]) {
      expect(html).not.toContain('Ankle Pick');
      expect(html).not.toContain('SECRETCUE');
      expect(html).not.toContain('SECRETNOTE');
      expect(html).not.toContain('k-graderow');
      expect(html).not.toContain('k-cue');
      expect(html).not.toContain('rv-card__name');
      expect(html).not.toContain('→ ');
      expect(html).not.toContain('k-reveal');
    }
  });

  it('DOM order: position → situation → ask → recall line → the dock', () => {
    const html = front();
    const order = [
      'rv-card__position',
      'rv-situation',
      'rv-ask',
      'rv-recall-line',
      'k-dock--plain',
    ].map((cls) => html.indexOf(cls));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('AI unavailable (offline or off), even with text: exactly one button, named exactly "Reveal"', () => {
    const html = front({ text: 'sprawl and grab the ankle', aiAvailable: false });
    expect(buttonTexts(html)).toEqual(['Reveal']);
    expect(html).not.toContain('Check my recall');
    // The line keeps what was typed (it lives in ReviewCard, not in this view).
    expect(html).toContain('sprawl and grab the ankle</textarea>');
  });

  it('AI available + text: "Check my recall" + "Reveal without checking", no bare "Reveal"', () => {
    const html = front({ text: 'sprawl', aiAvailable: true });
    expect(buttonTexts(html)).toEqual(['Check my recall', 'Reveal without checking']);
    expect(html).toMatch(/class="k-btn k-btn--primary k-btn--full k-btn--lg"[^>]*>Check my recall/);
    expect(html).toMatch(/class="k-btn k-btn--ghost k-btn--full"[^>]*>Reveal without checking/);
  });

  it('AI available + an empty (or blank) line: plain "Reveal" — the label switches live', () => {
    expect(buttonTexts(front({ text: '', aiAvailable: true }))).toEqual(['Reveal']);
    expect(buttonTexts(front({ text: '   \n', aiAvailable: true }))).toEqual(['Reveal']);
  });

  it('while the AI check runs, the line is disabled and the check shows busy', () => {
    const html = front({ text: 'sprawl', aiAvailable: true, aiLoading: true });
    expect(html).toMatch(/<textarea[^>]*disabled=""/);
    expect(html).toMatch(/aria-busy="true"[^>]*>.*Check my recall/);
  });

  it('the recall line is labelled by the ask', () => {
    const html = front();
    const id = /<p class="rv-ask" id="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeDefined();
    expect(html).toContain(`aria-labelledby="${id}"`);
  });

  it('no trigger (null or blank): asked by name — "Key points of <name>?", the type as a hint, its own ask', () => {
    for (const trigger of [null, '   ']) {
      const html = front({ card: card({ trigger, type: 'sweep' }) });
      expect(html).toContain('class="rv-situation rv-situation--name"');
      expect(text(inner(html, 'p', 'rv-situation'))).toBe('Key points of Ankle Pick?');
      expect(text(inner(html, 'p', 'rv-hint'))).toBe('Type: sweep');
      expect(text(inner(html, 'p', 'rv-ask'))).toBe('What makes it work?');
      expect(html).toContain('placeholder="One line: the key points"');
      expect(html).not.toContain('What do you do?');
    }
    expect(front({ card: card({ trigger: null, type: null }) })).not.toContain('rv-hint');
    // A card WITH a trigger gets no hint line and keeps the situation ask.
    expect(front()).not.toContain('rv-hint');
    expect(front()).not.toContain('rv-situation--name');
    expect(front()).not.toContain('What makes it work?');
  });

  it('the name-first front is the ONE exception: the name once, in the question — never the cue, notes or grade row', () => {
    for (const html of [
      front({ card: card({ trigger: null }) }),
      front({ card: card({ trigger: null }), text: 'level change', aiAvailable: true }),
    ]) {
      expect(html.match(/Ankle Pick/g)).toHaveLength(1);
      expect(inner(html, 'p', 'rv-situation--name')).toContain('Ankle Pick');
      expect(html).not.toContain('SECRETCUE');
      expect(html).not.toContain('SECRETNOTE');
      expect(html).not.toContain('k-graderow');
      expect(html).not.toContain('k-cue');
      expect(html).not.toContain('rv-card__name');
      expect(html).not.toContain('→ ');
      expect(html).not.toContain('k-reveal');
    }
  });

  it('trigger-less siblings are told apart by name, with no Library-order line', () => {
    const a = front({ card: card({ trigger: null, type: null, name: 'Foot Position' }) });
    const b = front({ card: card({ trigger: null, type: null, name: 'General Principles' }) });
    expect(text(inner(a, 'p', 'rv-situation'))).toBe('Key points of Foot Position?');
    expect(text(inner(b, 'p', 'rv-situation'))).toBe('Key points of General Principles?');
    for (const html of [a, b, front()]) {
      expect(html).not.toContain('rv-hint--place');
      expect(html).not.toMatch(/Library order|\d+ of \d+/);
    }
    // DOM order: position → question → type hint → ask → recall line.
    const typed = front({ card: card({ trigger: null, type: 'sweep' }) });
    const order = [
      'rv-card__position',
      'rv-situation--name',
      'rv-hint',
      'rv-ask',
      'rv-recall-line',
    ].map((cls) => typed.indexOf(cls));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
  });

  it('every line of the question side is CARD_COPY (under the copy lint)', () => {
    const html = front();
    expect(text(inner(html, 'p', 'rv-ask'))).toBe(CARD_COPY.ask);
    expect(html).toContain(`placeholder="${CARD_COPY.askPlaceholder}"`);
    const byName = front({ card: card({ trigger: null }) });
    expect(text(inner(byName, 'p', 'rv-situation'))).toBe(CARD_COPY.keyPoints('Ankle Pick'));
    expect(text(inner(byName, 'p', 'rv-ask'))).toBe(CARD_COPY.askKeyPoints);
    expect(byName).toContain(`placeholder="${CARD_COPY.keyPointsPlaceholder}"`);
    // A situation wears the amber "When" tag, a question asked by name has
    // none: the two kinds read apart at a glance (review round 1).
    expect(html).toContain('k-when__tag');
    expect(byName).not.toContain('k-when__tag');
    // The type hint's label is CARD_COPY too, beside the category's own bullet.
    const typed = front({ card: card({ trigger: null, type: 'sweep' }) });
    expect(text(inner(typed, 'p', 'rv-hint'))).toBe(`${CARD_COPY.typeHint} sweep`);
    expect(inner(typed, 'p', 'rv-hint')).toContain('data-tone="sweep"');
    // No literal ask copy left in the card's code.
    const CARD = code(
      read('src/app/screens/review/ReviewCard.tsx'),
      'src/app/screens/review/ReviewCard.tsx',
    );
    for (const line of [CARD_COPY.ask, CARD_COPY.askPlaceholder, CARD_COPY.askKeyPoints]) {
      expect(CARD).not.toContain(line);
    }
  });
});

// ─── Back ─────────────────────────────────────────────────────────────────────

describe('ReviewCardBack — the answer after the reveal (R-7)', () => {
  it('a name-first card keeps its question in the shared header, above the answer — back and grading unchanged', () => {
    const entry = card({ trigger: null, type: null });
    const html = back({ entry });
    expect(text(inner(html, 'p', 'rv-situation--name'))).toBe('Key points of Ankle Pick?');
    expect(html.indexOf('rv-situation--name')).toBeLessThan(html.indexOf('rv-card__name'));
    expect(inner(html, 'h2', 'rv-card__name')).toBe('Ankle Pick');
    expect(html).toContain('SECRETNOTE');
    expect(html).toContain('role="group" aria-label="Grade 0 to 5"');
    expect(html).not.toContain('rv-hint--place');
  });

  it('the answer sits in the shared Reveal, already shown — no second "Reveal" control', () => {
    const html = back();
    expect(html).toContain('class="k-reveal k-reveal--shown rv-answer"');
    expect(html).not.toContain('k-reveal__veil');
    expect(buttonTexts(html)).not.toContain('Reveal');
    expect(inner(html, 'h2', 'rv-card__name')).toBe('Ankle Pick');
  });

  it('the question stays on the back: position + situation above the answer', () => {
    const html = back();
    expect(html).toContain('<div class="rv-card__position">Standing</div>');
    expect(html.indexOf('rv-situation')).toBeLessThan(html.indexOf('rv-answer'));
  });

  it('"You said: …" (trimmed) sits under the name, over the notes; a blank line echoes nothing', () => {
    const html = back({ recalled: '  sprawl and grab the ankle \n' });
    expect(text(inner(html, 'blockquote', 'rv-said'))).toBe('You said: sprawl and grab the ankle');
    // The answer leads: the eye lands on the name, then compares (SPEC §7).
    expect(html.indexOf('rv-card__name')).toBeLessThan(html.indexOf('rv-said'));
    expect(html.indexOf('rv-said')).toBeLessThan(html.indexOf('SECRETNOTE'));
    expect(back({ recalled: '   ' })).not.toContain('rv-said');
  });

  it('answer order: name → notes → cue → "See on the map" (raw id in the hash)', () => {
    const html = back({ entry: card({ id: 'x_guard/ankle.pick' }) });
    const order = ['rv-card__name', 'SECRETNOTE', 'k-cue', 'k-link'].map((s) => html.indexOf(s));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain('href="/graph#x_guard/ankle.pick"');
    expect(text(inner(html, 'a', 'k-link'))).toBe('See on the map');
    // '%' alone is escaped: the graph decodes its hash, and '%30' came out
    // as '0' — another id (B6 review round 1, ReviewCard.tsx:351).
    const pct = back({ entry: card({ id: 'kesa_70%30_pressure' }) });
    expect(pct).toContain('href="/graph#kesa_70%2530_pressure"');
    // An id that starts with '#' keeps it (React Router keeps a '#'-led hash as is).
    expect(back({ entry: card({ id: '#1_armbar' }) })).toContain('href="/graph##1_armbar"');
  });

  it("the notes on the back are the timeline in the card's category (the header chip's tone)", () => {
    expect(back({ entry: card({ type: 'sweep' }) })).toContain(
      '<div class="t-notes" data-tone="sweep">',
    );
    // No type: the default transition, as the chip on the technique page says.
    expect(back({ entry: card({ type: null }) })).toContain(
      '<div class="t-notes" data-tone="transition">',
    );
  });

  it('a card the map does not show links its own page, never /graph#<id> (the bare map) — review round 2', () => {
    // Off the game plan (every card 0006 fills), and a card of a thematic position.
    for (const entry of [
      card({ id: 'sweep_when_opponent_pressures_back', in_gameplan: 0 }),
      { ...card(), position: { ...POSITION, kind: 'thematic' as const } },
    ]) {
      const html = back({ entry });
      expect(html).not.toContain('href="/graph#');
      expect(html).toContain(`href="${techniquePath(entry.technique.id)}"`);
      expect(text(inner(html, 'a', 'k-link'))).toBe('Open the technique');
    }
  });

  it('gi-only techniques carry the " · gi" suffix', () => {
    expect(back({ entry: card({ gi_only: 1 }) })).toContain('<span class="rv-gi"> · gi</span>');
  });

  it('the GradeRow: group "Grade 0 to 5", six buttons, docked below the answer (always in view)', () => {
    const html = back();
    expect(html).toContain('<div class="k-dock"><div class="k-graderow"');
    expect(html).toContain('role="group" aria-label="Grade 0 to 5"');
    expect(html.match(/class="k-graderow__btn /g)).toHaveLength(6);
    expect(html.indexOf('rv-answer')).toBeLessThan(html.indexOf('k-graderow'));
  });

  it('a new card previews "→ 1 d" per grade, titled as a preview; button 4 reads "4Good→ 1 d"', () => {
    const html = back();
    expect(html).toContain(
      '<span class="k-graderow__hint" title="Preview: → 1 d" aria-hidden="true">→ 1 d</span>',
    );
    expect(buttonTexts(html)).toContain('4Good→ 1 d');
    expect(buttonTexts(html).find((b) => /^4\s*Good/.test(b))).toBeDefined();
  });

  it('follow-up B6: the preview is captioned once and SAID per button (aria-describedby), never only a title', () => {
    const html = back();
    expect(html.split('class="k-graderow__note"')).toHaveLength(2);
    expect(text(inner(html, 'p', 'k-graderow__note'))).toBe(GRADE_PREVIEW_NOTE);
    for (let q = 0; q <= 5; q += 1) {
      const id = new RegExp(`data-q="${q}" aria-describedby="([^"]+)"`).exec(html)?.[1] ?? '';
      expect(id, `button ${q}`).not.toBe('');
      expect(html).toContain(
        `<span id="${id}" class="k-graderow__desc" hidden="">Preview: next review in 1 day</span>`,
      );
    }
    // Nothing on the card claims what a grade WILL do.
    expect(text(html)).not.toMatch(/advance|will be|scheduled/i);
  });

  it('a card already graded today says "logged only" once, and on each button\'s description', () => {
    const html = back({ entry: card({}, REVIEWED_TODAY) });
    expect(html).not.toContain('k-graderow__hint');
    expect(text(html).split('logged only, next review unchanged')).toHaveLength(2);
    expect(html.split('hidden="">Preview: logged only, reviewed today</span>')).toHaveLength(7);
  });

  it('follow-up B3: the back carries the kit PriorityBadge beside the name; the front never does', () => {
    const aGame = back({ entry: card({ priority: 1 }) });
    const title = inner(aGame, 'div', 'rv-card__title');
    expect(title).toContain('<h2 class="rv-card__name">Ankle Pick</h2>');
    expect(title).toMatch(
      /<span class="k-badge k-badge--star k-badge--md"><svg[\s\S]*?<\/svg>A-game<\/span>/,
    );
    const bGame = inner(back({ entry: card({ priority: 2 }) }), 'div', 'rv-card__title');
    expect(bGame).toContain('<span class="k-badge k-badge--neutral k-badge--md">B-game</span>');
    expect(inner(back({ entry: card({ priority: null }) }), 'div', 'rv-card__title')).not.toContain(
      'k-badge',
    );
    const question = front({ card: card({ priority: 1 }) });
    expect(question).not.toContain('k-badge');
    expect(question).not.toContain('A-game');
  });

  it('AI done: its result above the notes and a ring on the suggested grade only', () => {
    const html = back({
      ai: {
        status: 'done',
        grade: { suggestedQuality: 4, gotPoints: ['level change'], missedPoints: [], comment: '' },
      },
    });
    expect(html).toContain('AI suggests <strong>4</strong>');
    expect(html.match(/k-graderow__btn--suggested/g)).toHaveLength(1);
    expect(html).toMatch(/k-graderow__btn--suggested" data-q="4"/);
    expect(back()).not.toContain('k-graderow__btn--suggested');
  });

  it('AI error: the message in a kit Callout, and the card is revealed anyway (R-6)', () => {
    expect(AI_ERROR_COPY.failed).toBe('The AI check failed. Grade yourself below.');
    expect(AI_ERROR_COPY.offline).toBe(
      'You are offline, so there is no AI check. Grade yourself below.',
    );
    const html = back({ ai: { status: 'error', message: AI_ERROR_COPY.offline } });
    expect(html).toMatch(
      /<div class="k-callout k-callout--warning"><svg[\s\S]*?<\/svg><div class="k-callout__body">You are offline/,
    );
    expect(html).toContain('k-reveal--shown');
  });

  it('grading: all six grade buttons are disabled', () => {
    const html = back({ grading: true });
    expect(html.match(/<button[^>]*class="k-graderow__btn [^"]*"[^>]*disabled=""/g)).toHaveLength(
      6,
    );
  });
});

describe('ReviewCard — starts on the front', () => {
  it('mounts unrevealed: the situation and one "Reveal", never the name', () => {
    const html = render(
      <ReviewCard card={card()} aiAvailable={false} nowIso={NOW} onGrade={noop} grading={false} />,
    );
    expect(html).toMatch(/^<div class="rv-card"><div class="rv-card__front">/);
    expect(buttonTexts(html)).toEqual(['Reveal']);
    expect(html).not.toContain('Ankle Pick');
    // No fine pointer in node: the phone path, so the line does not autofocus.
    expect(html).not.toMatch(/autofocus/i);
  });
});

// ─── Summary ──────────────────────────────────────────────────────────────────

function result(
  partial: Partial<SessionResult> & Pick<SessionResult, 'techniqueId'>,
): SessionResult {
  return {
    techniqueName: partial.techniqueId.replace(/_/g, ' '),
    quality: 4,
    advanced: true,
    nextReview: '2026-09-28T10:00:00.000Z',
    reviewedAt: '2026-09-25T10:00:00.000Z',
    ...partial,
  };
}

const RESULTS: SessionResult[] = [
  result({
    techniqueId: 'knee_cut',
    techniqueName: 'Knee Cut',
    quality: 5,
    before: { status: 'new', intervalDays: 0 },
  }),
  result({
    techniqueId: 'toreando',
    techniqueName: 'Toreando',
    quality: 4,
    advanced: false,
    aiSuggestedQuality: 3,
  }),
  result({
    techniqueId: 'x_guard/ankle.pick',
    techniqueName: 'Ankle Pick',
    quality: 1,
    trigger: 'Opponent leans in',
    positionName: 'Standing',
    before: { status: 'reviewing', intervalDays: 6 },
  }),
];

function summary(
  props: Partial<{
    weekLine: string | null;
    showKeepGoing: boolean;
    mix: boolean;
    results: SessionResult[];
    drillOnMap: boolean;
    todayCount: number;
  }> = {},
): string {
  const results = props.results ?? RESULTS;
  return render(
    <ReviewSummaryView
      results={results}
      insights={sessionInsights(results, null)}
      drillOnMap={props.drillOnMap ?? true}
      nextDue="tomorrow"
      weekLine={props.weekLine === undefined ? '3 weeks on track · this week 2/5' : props.weekLine}
      showKeepGoing={props.showKeepGoing ?? true}
      mix={props.mix ?? false}
      onMix={noop}
      onKeepGoing={noop}
      todayCount={props.todayCount}
      onReviewToday={props.todayCount === undefined ? undefined : noop}
      onNavigate={noop}
    />,
  );
}

describe('ReviewSummaryView (R-10, R-11)', () => {
  it('the ring counts the session (instant under reduced motion); its name carries the count', () => {
    const html = summary();
    expect(html).toContain('role="img" aria-label="3 reviewed"');
    expect(html).toContain(
      '<span class="k-ring__label rv-summary__num k-numeral"><span>3</span></span>',
    );
    expect(html).toContain('<span class="k-ring__sublabel">reviewed</span>');
    // The count-up never runs longer than 600 ms, whatever the session size.
    expect(COUNT_UP_MAX_S).toBe(0.6);
    expect(countUpDuration(3)).toBeLessThanOrEqual(0.6);
    expect(countUpDuration(500)).toBe(0.6);
  });

  it('section order: title → strengthened → faded → drill → stats → note → agreement → week → ways on → Done', () => {
    const html = summary();
    const order = [
      'rv-summary__title',
      'rv-insights--strengthened',
      'rv-insights--faded',
      'td-drill',
      'rv-summary__stats',
      'rv-summary__note',
      'rv-summary__agreement',
      'rv-week',
      'k-card k-titled rv-summary__next',
      'k-dock',
    ].map((cls) =>
      html.indexOf(`class="${cls}`) >= 0 ? html.indexOf(`class="${cls}`) : html.indexOf(cls),
    );
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text(inner(html, 'h2', 'rv-summary__title'))).toBe(SUMMARY_COPY.title);
  });

  it('strengthened = advanced grades ≥ 3 (+ "first review"); faded = grades ≤ 2 — never "failed"', () => {
    const html = summary();
    const strengthened = inner(html, 'section', 'rv-insights--strengthened');
    expect(strengthened).toContain('Knee Cut');
    expect(strengthened).toContain('first review');
    expect(strengthened).not.toContain('Toreando'); // logged only: nothing changed
    expect(text(inner(html, 'section', 'rv-insights--faded'))).toContain('Ankle Pick');
    expect(text(html)).not.toMatch(/\b(failed|lost|broke|broken|streak)\b/i);
  });

  /** The drill: the first titled card of the summary. */
  const drillOf = (html: string): string => inner(html, 'section', 'k-card k-titled');

  it('the drill is the shared card: the moment, the name, "Rehearse" and the map → /graph#<rawId>', () => {
    const drill = drillOf(summary());
    expect(text(inner(drill, 'h3', 'k-section-label'))).toBe(SUMMARY_COPY.drill);
    expect(drill).toContain('k-when');
    expect(text(drill)).toContain('When Opponent leans in');
    expect(drill).toContain('href="/technique/x_guard%2Fankle.pick"');
    expect(text(inner(drill, 'span', 'td-drill__name'))).toBe('Ankle Pick');
    expect(drill).toMatch(/class="k-btn k-btn--secondary"[^>]*>Rehearse<\/button>/);
    expect(drill).toMatch(
      /<a class="k-link" href="\/graph#x_guard\/ankle\.pick"[^>]*><span class="k-link__text">See on the map<\/span>/,
    );
  });

  it('a drill the map does not show offers no "See on the map" (it would open the bare map) — review round 2', () => {
    const drill = drillOf(summary({ drillOnMap: false }));
    expect(drill).toMatch(/>Rehearse<\/button>/);
    expect(drill).not.toContain('See on the map');
    expect(drill).not.toContain('href="/graph#');
  });

  it('no drill when every grade is ≥ 3 and there is no fallback suggestion', () => {
    const html = summary({ results: [RESULTS[0] as SessionResult] });
    expect(html).not.toContain('td-drill');
    expect(html).not.toContain('rv-insights--faded');
  });

  it('logged-only note verbatim, the self-vs-AI line, the week line and "Next due"', () => {
    const html = summary();
    expect(text(html)).toContain(
      '1 logged only: already reviewed today, so the schedule is unchanged.',
    );
    expect(text(inner(html, 'p', 'rv-summary__agreement'))).toBe(
      'Self vs AI agreement: 1/1 within ±1',
    );
    expect(text(inner(html, 'p', 'rv-week'))).toBe('3 weeks on track · this week 2/5');
    expect(text(html)).toContain('Next due');
    expect(text(html)).toContain('tomorrow');
    expect(text(html)).toContain('Ankle Pick (1)'); // the weakest stat link
    // The ring says how many: no second count among the stats.
    expect(text(html)).not.toContain('Cards reviewed');
  });

  it('the week line is omitted while it loads; no AI line without an AI-checked grade', () => {
    const html = summary({ weekLine: null, results: [RESULTS[0] as SessionResult] });
    expect(html).not.toContain('rv-week');
    expect(html).not.toContain('rv-summary__agreement');
  });

  it('actions: Done, Keep going (not in an all=1 session) and the Mix switch, in one card', () => {
    expect(SUMMARY_COPY.keepGoing).toBe('Keep going: review ahead');
    expect(buttonTexts(summary())).toEqual(
      expect.arrayContaining(['Done', SUMMARY_COPY.keepGoing]),
    );
    expect(buttonTexts(summary({ showKeepGoing: false }))).not.toContain(SUMMARY_COPY.keepGoing);
    expect(summary({ mix: false })).toMatch(/aria-checked="false" aria-label="Mix positions"/);
    expect(summary({ mix: true })).toMatch(/aria-checked="true" aria-label="Mix positions"/);
    const next = summary().slice(summary().indexOf('rv-summary__next'));
    expect(next.indexOf(SUMMARY_COPY.whatNext)).toBeLessThan(next.indexOf(SUMMARY_COPY.keepGoing));
    expect(next).toContain(SUMMARY_COPY.mixHint);
  });

  it("today's queue: the first way on while it holds cards, never at 0 (review #4)", () => {
    const offered = buttonTexts(summary({ todayCount: 12 }));
    expect(offered).toContain(SUMMARY_COPY.reviewToday(12));
    expect(offered.indexOf(SUMMARY_COPY.reviewToday(12))).toBe(
      offered.indexOf(SUMMARY_COPY.keepGoing) - 1,
    );
    expect(buttonTexts(summary({ todayCount: 0 }))).not.toContain(SUMMARY_COPY.reviewToday(0));
    expect(buttonTexts(summary())).not.toContain(SUMMARY_COPY.reviewToday(0));
    expect(SUMMARY_COPY.reviewToday(1)).toBe('Review today’s queue (1 card)');
    expect(SUMMARY_COPY.reviewToday(12)).toBe('Review today’s queue (12 cards)');
    // Still one filled action: the queue is a quiet way on.
    const html = summary({ todayCount: 12 });
    expect(html.match(/k-btn--primary|k-fab|data-primary/g) ?? []).toHaveLength(1);
  });

  it('one main action in the summary body: "Done", docked', () => {
    const html = summary();
    const fills = html.match(/k-btn--primary|k-fab|data-primary/g) ?? [];
    expect(fills).toHaveLength(1);
    expect(html).toMatch(/k-btn--primary[^"]*"[^>]*>Done<\/button>/);
    // The situation-gap links are quiet text links: still one fill.
    const withGaps = summary({ results: GAP_RESULTS });
    expect(withGaps).toContain('rv-insights--situation');
    expect(withGaps.match(/k-btn--primary|k-fab|data-primary/g) ?? []).toHaveLength(1);
  });

  it('"Give these a situation": trigger-less cards, each linking to its editor, after the drill', () => {
    const html = summary({ results: GAP_RESULTS });
    const gaps = inner(html, 'section', 'rv-insights--situation');
    expect(text(inner(gaps, 'h3', 'rv-insights__title'))).toBe(SUMMARY_COPY.situationTitle);
    expect(text(inner(gaps, 'p', 'rv-insights__hint'))).toBe(SUMMARY_COPY.situationHint);
    expect(gaps).toMatch(
      /<a class="k-link rv-gap-link" aria-label="Add a trigger: General Principles" href="\/library\/competition_%26_progression\?edit=general_principles"[^>]*><span class="k-link__text">Add a trigger</,
    );
    expect(gaps).toMatch(
      /<a class="k-link rv-gap-link" aria-label="Add a trigger: Stance &amp; Grip Fighting" href="\/library\/standing\?edit=stance_%26_grip_fighting"[^>]*><span class="k-link__text">Add a trigger</,
    );
    // The card WITH a trigger is not listed.
    expect(text(gaps)).not.toContain('Ankle Pick');
    const at = (cls: string): number => html.indexOf(`class="${cls}`);
    expect(at('td-drill')).toBeLessThan(at('rv-insights rv-insights--situation'));
    expect(at('rv-insights rv-insights--situation')).toBeLessThan(at('rv-summary__stats'));
  });

  it('no gap section when every card carried a trigger (or did not report one)', () => {
    expect(summary()).not.toContain('rv-insights--situation');
    expect(summary()).not.toContain('Add a trigger');
  });
});

const GAP_RESULTS: SessionResult[] = [
  ...RESULTS,
  result({
    techniqueId: 'general_principles',
    techniqueName: 'General Principles',
    quality: 3,
    trigger: null,
    positionId: 'competition_&_progression',
  }),
  result({
    techniqueId: 'stance_&_grip_fighting',
    techniqueName: 'Stance & Grip Fighting',
    quality: 4,
    trigger: '   ',
    positionId: 'standing',
  }),
];

// ─── The effective mix: the stored preference, re-read per URL query ─────────

describe('useMixChoice — re-read on a URL query change, never on its own (OQ-11)', () => {
  function MixProbe({ search }: { search: string }) {
    const mix = useMixChoice(search).preference;
    return <span className="mix-probe" data-mix={mix ? '1' : '0'} />;
  }

  it('LIVE: the summary chip leaves the session alone; the next URL-driven plan reads the new choice', async () => {
    const dom = installFakeDom();
    const before = reviewMix.get();
    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element);
      const at = async (search: string): Promise<string | null> => {
        await act(async () => {
          root.render(<MixProbe search={search} />);
        });
        return container.byClass('mix-probe')?.getAttribute('data-mix') ?? null;
      };

      reviewMix.set(false);
      // A session at /review?position=hg, planned with the preference off.
      expect(await at('?position=hg')).toBe('0');
      // The summary's "Mix positions" chip turns the preference on: the SAME
      // URL keeps the old value, so the finished session is not re-keyed.
      reviewMix.set(true);
      expect(await at('?position=hg')).toBe('0');
      // The Review tab (/review, same route, no remount): re-read → mixed.
      expect(await at('')).toBe('1');
      // Off again from elsewhere: still the value this query was planned with…
      reviewMix.set(false);
      expect(await at('')).toBe('1');
      // …until the next URL change (e.g. "Review ahead").
      expect(await at('?all=1')).toBe('0');
      await act(async () => {
        root.unmount();
      });
    } finally {
      reviewMix.set(before);
      dom.uninstall();
    }
  });

  it("LIVE: a re-plan's pick holds for its query only, and never comes back to it (round 5)", async () => {
    const dom = installFakeDom();
    const before = reviewMix.get();
    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.document.createElement('div');
      const root = createRoot(container as unknown as Element);
      let setPick: (pick: boolean | null) => void = () => undefined;
      const onPick = (next: (pick: boolean | null) => void): void => {
        setPick = next;
      };
      function PickProbe({ search, onSetPick }: { search: string; onSetPick: typeof onPick }) {
        const choice = useMixChoice(search);
        useEffect(() => {
          onSetPick(choice.setPick);
        });
        return <span className="pick-probe" data-pick={String(choice.pick)} />;
      }
      const at = async (search: string): Promise<string | null> => {
        await act(async () => {
          root.render(<PickProbe search={search} onSetPick={onPick} />);
        });
        return container.byClass('pick-probe')?.getAttribute('data-pick') ?? null;
      };

      expect(await at('')).toBe('null');
      await act(async () => {
        setPick(true); // a stale summary re-planned in place
      });
      expect(await at('')).toBe('true');
      expect(await at('?mix=0')).toBe('null'); // any other query drops it…
      expect(await at('')).toBe('null'); // …for good: not back on its own query
      await act(async () => {
        setPick(false);
      });
      expect(await at('')).toBe('false');
      await act(async () => {
        setPick(null); // the zero-due chip's own choice replaces it
      });
      expect(await at('')).toBe('null');
      await act(async () => {
        root.unmount();
      });
    } finally {
      reviewMix.set(before);
      dom.uninstall();
    }
  });
});

// ─── Follow-up A5: the first card's back enters like every other ─────────────

describe('CardStage: the reveal and grade-row enters play on the FIRST card too (follow-up A5)', () => {
  /** The back as it mounts after the reveal, inside a stage-like parent, motion on or reduced. */
  const backInside = (wrap: (node: ReactNode) => ReactNode, reduced: boolean): string =>
    renderToStaticMarkup(
      <MotionConfig reducedMotion={reduced ? 'always' : 'never'}>
        <MemoryRouter>
          {wrap(
            <ReviewCardBack
              card={card()}
              recalled=""
              ai={{ status: 'idle' }}
              nowIso={NOW}
              onGrade={noop}
              grading={false}
              autoFocus={false}
            />,
          )}
        </MemoryRouter>
      </MotionConfig>,
    );
  /** The opening tag of the first element carrying `cls` exactly. */
  const tagOf = (html: string, cls: string): string =>
    new RegExp(`<div class="${cls}"[^>]*>`).exec(html)?.[0] ?? '';

  it('control — the old <AnimatePresence initial={false}> blocks every enter inside the first card', () => {
    const html = backInside(
      (node) => (
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key="a" initial={CARD_ENTER} animate={{ x: 0, opacity: 1, scale: 1 }}>
            {node}
          </motion.div>
        </AnimatePresence>
      ),
      false,
    );
    // Rendered straight at the end state: nothing left to animate.
    expect(tagOf(html, 'k-reveal__content')).toContain('opacity:1');
    expect(tagOf(html, 'k-graderow')).toContain('opacity:1');
  });

  it('first card: the stage itself does not slide, but the Reveal (opacity + blur) and the GradeRow (rise) enter', () => {
    const html = backInside((node) => <CardStage cardKey="ankle_pick">{node}</CardStage>, false);
    const stage = /^<div[^>]*>/.exec(html)?.[0] ?? '';
    expect(stage).not.toContain('translateX');
    const reveal = tagOf(html, 'k-reveal__content');
    expect(reveal).toContain('opacity:0');
    expect(reveal).toContain('blur(8px)');
    const row = tagOf(html, 'k-graderow');
    expect(row).toContain('opacity:0');
    expect(row).toContain('translateY(8px)');
  });

  it('first card, reduced motion: the enters keep their fades and drop blur / rise', () => {
    const html = backInside((node) => <CardStage cardKey="ankle_pick">{node}</CardStage>, true);
    const reveal = tagOf(html, 'k-reveal__content');
    expect(reveal).toContain('opacity:0');
    expect(reveal).not.toContain('blur');
    const row = tagOf(html, 'k-graderow');
    expect(row).toContain('opacity:0');
    expect(row).not.toContain('translate');
  });

  it('stageCountFor: the first card is index 0, every NEW card after it counts up; a same-card render changes nothing', () => {
    const start: StageCount = { key: 'a', index: 0 };
    expect(stageCountFor(start, 'a')).toBe(start);
    const b = stageCountFor(start, 'b');
    expect(b).toEqual({ key: 'b', index: 1 });
    expect(stageCountFor(b, 'c')).toEqual({ key: 'c', index: 2 });
    // An empty stage is no card: the first real card is still the first.
    const empty: StageCount = { key: null, index: 0 };
    expect(stageCountFor(empty, 'a')).toEqual({ key: 'a', index: 0 });
    expect(stageCountFor({ key: null, index: 2 }, 'd')).toEqual({ key: 'd', index: 2 });
    expect(stageCountFor(b, null)).toEqual({ key: null, index: 2 });
  });

  it('source: the stage slides every card after the first in, and never passes initial={false} to AnimatePresence', () => {
    const SCREEN = read('src/app/screens/review/ReviewScreen.tsx');
    // (JSX only: the stage's doc comment names the old flag to explain why it is gone.)
    expect(SCREEN).not.toMatch(/^\s*<AnimatePresence[^>]*initial=\{false\}/m);
    expect(SCREEN).toContain('<AnimatePresence mode="wait">');
    expect(SCREEN).toContain('initial={first ? false : CARD_ENTER}');
    expect(SCREEN).toContain('const first = next.index === 0;');
    expect(SCREEN).toContain('<CardStage cardKey={currentCard?.technique.id ?? null}>');
    expect(CARD_ENTER).toEqual({ x: 72, opacity: 0, scale: 0.98 });
  });
});

// ─── Left and found again ─────────────────────────────────────────────────────

describe('a card you leave through its own links is found as you left it (2026-12-29)', () => {
  const GRADE: RecallGrade = {
    suggestedQuality: 4,
    gotPoints: ['the level change'],
    missedPoints: ['the far heel'],
    comment: 'Nearly there.',
  };

  async function mountCard(entry: CardEntry, aiAvailable = false) {
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(
        <MotionConfig reducedMotion="always">
          <MemoryRouter>
            <ReviewCard
              card={entry}
              aiAvailable={aiAvailable}
              nowIso={NOW}
              onGrade={noop}
              grading={false}
            />
          </MemoryRouter>
        </MotionConfig>,
      );
    });
    const find = (pred: (el: FakeElement) => boolean, what: string): FakeElement => {
      const el = [...container.walk()].find(pred);
      if (el === undefined) throw new Error(`no ${what} in: ${container.textContent}`);
      return el;
    };
    return {
      text: (): string => container.textContent,
      field: (): FakeElement => find((el) => el.localName === 'textarea', 'recall line'),
      /** A key pressed in the recall line; what it held back. */
      key: async (key: string, held: { ctrlKey?: boolean; metaKey?: boolean } = {}) => {
        const line = find((el) => el.localName === 'textarea', 'recall line');
        const preventDefault = vi.fn();
        await act(async () => {
          (reactProps(line).onKeyDown as (e: unknown) => void)({
            key,
            ctrlKey: held.ctrlKey === true,
            metaKey: held.metaKey === true,
            nativeEvent: { isComposing: false },
            preventDefault,
          });
        });
        return preventDefault.mock.calls.length;
      },
      type: async (value: string): Promise<void> => {
        const line = find((el) => el.localName === 'textarea', 'recall line');
        await act(async () => {
          (reactProps(line).onChange as (e: unknown) => void)({ target: { value } });
        });
      },
      press: async (name: string): Promise<void> => {
        const el = find((e) => e.localName === 'button' && e.textContent === name, name);
        await act(async () => {
          (reactProps(el).onClick as (e: unknown) => void)({});
        });
      },
      leave: async (): Promise<void> => {
        await act(async () => root.unmount());
        dom.uninstall();
      },
    };
  }

  afterEach(() => {
    forgetOpenCard();
    asked.answer = null;
    vi.useRealTimers();
  });

  it('LIVE: turned over, with what you said; another card starts on its question, and lets go of it', async () => {
    const first = await mountCard(card());
    await first.type('grab the heel');
    await first.press('Reveal');
    expect(first.text()).toContain('SECRETNOTE');
    await first.leave();

    const again = await mountCard(card());
    expect(again.text()).toContain('SECRETNOTE');
    expect(again.text()).toContain('grab the heel');
    await again.leave();

    const other = await mountCard(card({ id: 'single_leg', name: 'Single Leg' }));
    expect(other.text()).not.toContain('SECRETNOTE');
    await other.leave();
    const late = await mountCard(card());
    expect(late.text()).not.toContain('SECRETNOTE');
    await late.leave();
  });

  it('LIVE: not turned over yet, its line keeps what you typed', async () => {
    const first = await mountCard(card());
    await first.type('grab the');
    await first.leave();
    const again = await mountCard(card());
    expect(reactProps(again.field()).value).toBe('grab the');
    expect(again.text()).not.toContain('SECRETNOTE');
    await again.leave();
  });

  it('LIVE: the AI’s check comes back with it; one still running stops, and can be asked again', async () => {
    const running = await mountCard(card(), true);
    await running.type('grab the heel');
    await running.press('Check my recall');
    await running.leave();
    const asks = await mountCard(card(), true);
    expect(asks.text()).not.toContain('SECRETNOTE');
    expect(reactProps(asks.field()).value).toBe('grab the heel');
    asked.answer = GRADE;
    await asks.press('Check my recall');
    expect(asks.text()).toContain('the far heel');
    await asks.leave();
    const again = await mountCard(card(), true);
    expect(again.text()).toContain('SECRETNOTE');
    expect(again.text()).toContain('Nearly there.');
    await again.leave();
  });

  it('LIVE: Ctrl or ⌘ + Enter in its line is the button under it: Reveal, or Check my recall', async () => {
    const plain = await mountCard(card());
    await plain.type('grab the heel');
    expect(await plain.key('Enter')).toBe(0); // a new line
    expect(plain.text()).not.toContain('SECRETNOTE');
    expect(await plain.key('Enter', { ctrlKey: true })).toBe(1);
    expect(plain.text()).toContain('SECRETNOTE');
    await plain.leave();
    forgetOpenCard();

    // With the AI: it checks what you typed, and nothing typed is a Reveal.
    asked.answer = GRADE;
    const checked = await mountCard(card(), true);
    await checked.type('grab the heel');
    await checked.key('Enter', { metaKey: true });
    expect(checked.text()).toContain('Nearly there.');
    await checked.leave();
    forgetOpenCard();
    const blank = await mountCard(card(), true);
    await blank.key('Enter', { metaKey: true });
    expect(blank.text()).toContain('SECRETNOTE');
    expect(blank.text()).not.toContain('Nearly there.');
    await blank.leave();
  });

  it('half an hour from when it was left, not graded since: past either, it is asked again', () => {
    const open = { revealed: true, text: 'grab the heel', ai: { status: 'idle' } } as const;
    keepOpenCard(card(), open, 0);
    // An hour on the card, then away: the half hour starts at the door.
    leaveOpenCard(card(), 2 * OPEN_CARD_MS);
    expect(openCard(card(), 3 * OPEN_CARD_MS)).toEqual(open);
    expect(openCard(card(), 3 * OPEN_CARD_MS + 1).revealed).toBe(false);
    // Graded on the other device: due at another time, and asked again.
    expect(openCard(card({}, REVIEWED_TODAY), 3 * OPEN_CARD_MS).revealed).toBe(false);
    // Leaving another card (its exit slide) never touches this one's time.
    leaveOpenCard(card({ id: 'single_leg' }), 9 * OPEN_CARD_MS);
    expect(openCard(card(), 9 * OPEN_CARD_MS).revealed).toBe(false);
  });

  it('its grade lets go of it, once written', () => {
    expect(code(read('src/app/screens/review/ReviewScreen.tsx'), 'ReviewScreen.tsx')).toMatch(
      /const outcome = await recordReview\([\s\S]*?\}\);\s*forgetOpenCard\(\);/,
    );
  });
});

// ─── Source contracts ─────────────────────────────────────────────────────────

describe('review screen source contracts (P3-T4 acceptance)', () => {
  const CARD = read('src/app/screens/review/ReviewCard.tsx');
  const SCREEN = read('src/app/screens/review/ReviewScreen.tsx');
  const CSS = read('src/app/screens/review/review.css');

  it('the card never vibrates on a grade (GradeRow owns it, D5) and wraps the back in Reveal', () => {
    expect(CARD).not.toContain("haptic('tick')");
    expect(CARD).toContain('<Reveal revealed className="rv-answer">');
    expect(CARD).toContain('<GradeRow');
    expect(CARD).not.toMatch(/recallMode|rv-grades|rv-recall-toggle/);
  });

  it('Session = { key; freezeId; cards }; the key comes from sessionKeyFor; no streak / toggle / recallMode', () => {
    // freezeId (review8 #3): the same URL state frozen again is another session.
    expect(SCREEN).toMatch(
      /interface Session \{[^}]*\bkey: string;[^}]*\bfreezeId: string;[^}]*\bcards: CardEntry\[\];\s*\}/,
    );
    // The weekly theme's position ids are part of it (not its week, §7).
    expect(SCREEN).toContain('sessionKeyFor({ positionKey, all, mix, cap, ids, theme: themeIds })');
    expect(SCREEN).not.toMatch(/streakBefore|Toggle|recallMode|headerRight/);
    expect(SCREEN).toContain("haptic('complete')");
    expect(SCREEN).not.toContain("haptic('success')");
  });

  it('the screen loads the review cards alone — no Library rows, no place: a trigger-less card is asked by name', () => {
    // The tagged emission is exactly the review cards of the scope
    // (`loadReviewCards` never returns a reference page, §3).
    // The weekly theme's raw inputs ride in the same tagged emission (§7).
    expect(SCREEN).toMatch(
      /const loaded = await loadReviewCards\(positionId\);\s*const theme = await loadThemeInputs\(\);\s*return \{ positionKey: positionId \?\? '', cards: loaded, theme \};/,
    );
    const screenCode = code(SCREEN, 'ReviewScreen.tsx');
    for (const retired of ['includeReference', 'fallbackPlace', 'library:', 'place=']) {
      expect(screenCode, retired).not.toContain(retired);
    }
    const cardCode = code(CARD, 'ReviewCard.tsx');
    expect(cardCode).not.toMatch(/\bplace\b|PLACE_LABEL|rv-hint--place/);
    // The card asks what `cardFront` (shared `situationFor`) says, on both sides.
    expect(cardCode).toContain('const question = cardFront(card);');
    expect(cardCode).toContain('<QuestionHeader card={card} question={question} asked />');
    expect(cardCode).toContain(
      '<QuestionHeader card={card} question={cardFront(card)} asked={false} />',
    );
  });

  it("each result carries the FROZEN card's trigger and position id (the summary's gap links)", () => {
    expect(SCREEN).toContain('trigger: card.technique.trigger,');
    expect(SCREEN).toContain('positionId: card.position.id,');
    expect(SCREEN).toContain('const gaps = situationGaps(results);');
  });

  it('card and summary both move on springs.ui; no new inline styles', () => {
    expect(SCREEN.match(/transition=\{springs\.ui\}/g)).toHaveLength(2);
    // The progress line is the kit's (SessionBar): no style of this screen's own.
    expect(SCREEN).not.toContain('style={{');
    expect(CARD).not.toContain('style={{');
  });

  it('on the back, "When" sits on its text’s line: that line is shorter than the front’s', () => {
    const back: ElementModel = { tag: 'div', classes: ['rv-card__back'] };
    const line: ElementModel = { tag: 'p', classes: ['k-when', 'rv-situation'], parent: back };
    const tag: ElementModel = { tag: 'span', classes: ['k-when__tag'], parent: line };
    const both = `${read('src/app/ui/tokens.css')}\n${CSS}`;
    // The tag is 22 px, the line --lh-ui (20 px at the default size): half the
    // difference over it, half under it. The kit's 1 px is for a 24 px line.
    expect(cascadedValue(both, 'height', tag)).toBe('1.375rem');
    expect(cascadedValue(both, 'line-height', line)).toBe('var(--lh-ui)');
    expect(cascadedValue(both, 'margin-top', tag)).toBe('calc((var(--lh-ui) - 1.375rem) / 2)');
  });

  it('review.css: its own rules exist, the retired ones are gone (the kit draws those)', () => {
    for (const selector of [
      '.rv-situation--name {',
      '.rv-ask {',
      '.rv-recall-line {',
      '.rv-said {',
      '.rv-week {',
      '.rv-ai__head strong {',
    ]) {
      expect(CSS, selector).toContain(selector);
    }
    for (const retired of [
      // kit Situation, Cue, SessionBar, Dock, TextLink, Callout
      /\.rv-situation__label\b/,
      /\.rv-cue\b/,
      /\.rv-drill\b/, // today/DrillCard
      /\.rv-progress/,
      /\.rv-thumb-zone\b/,
      /\.rv-graph-link\b/,
      /\.rv-ai-error\b/,
      /\.rv-grades\b/,
      /\.rv-grade(?:[\s{:.]|--|__)/,
      /\.rv-think\b/,
      /\.rv-recall\s*\{/,
      /\.rv-recall-toggle\b/,
    ]) {
      expect(CSS).not.toMatch(retired);
    }
  });

  it('review.css references no compat alias (plan §12 item 1)', () => {
    // The names P4-T8 retired with the tokens.css compat block.
    const aliases = new Set<string | undefined>(LEGACY_ALIASES);
    expect(aliases.size).toBeGreaterThan(20);
    const used = [...CSS.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]);
    expect(used.filter((name) => aliases.has(name))).toEqual([]);
  });

  it('insight rows wrap the tags under the name at phone width, never squeeze it (R-11 / P12)', () => {
    const rule = (selector: string): string => {
      const at = CSS.indexOf(`${selector} {`);
      expect(at, selector).toBeGreaterThanOrEqual(0);
      return CSS.slice(at, CSS.indexOf('}', at));
    };
    const main = rule('.rv-insights__main');
    expect(main).toContain('flex-wrap: wrap;');
    expect(main).toContain('flex: 1;');
    expect(main).toContain('min-width: 0;');
    // The dot rides the name's first line, not the middle of a two-line block.
    expect(rule('.rv-insights--faded .rv-insights__row')).toContain('align-items: flex-start;');
    expect(rule('.rv-insights--faded .rv-insights__row::before')).toContain(
      'margin-top: calc((var(--lh-body) - 8px) / 2);',
    );
    // The situation list keeps its centred row (the link is a 44 px target).
    expect(CSS).not.toMatch(/\.rv-insights--situation \.rv-insights__row\s*[,{]/);
    expect(SCREEN).toContain('<span className="rv-insights__main">');
  });
});

// ─── One moment per screen (SPEC §8 Type) ─────────────────────────────────────

describe('the review screens hold ONE moment above their title (SPEC §8, R-1)', () => {
  const DISPLAY = displaySelectors(join(ROOT, 'src'));
  const SCREEN = read('src/app/screens/review/ReviewScreen.tsx');
  /** The session's composition: the SessionBar (close, the line, the count) over the card. */
  const session = (node: ReactNode, done = 1): string =>
    render(
      <Screen variant="session">
        <SessionBar
          title="Review"
          closeLabel="Close the review"
          onClose={noop}
          done={done}
          total={5}
          label="Cards of this review"
        />
        {node}
      </Screen>,
    );

  it('the session front: no page header, the situation is THE moment', () => {
    const html = session(
      <ReviewCard card={card()} aiAvailable={false} nowIso={NOW} onGrade={noop} grading={false} />,
    );
    // The bar replaces the header: the screen's h1 stays for assistive tech.
    expect(html).not.toContain('k-pagehead');
    expect(html).toMatch(/<h1 class="k-visually-hidden">Review<\/h1>/);
    expect(displayMoments(html, DISPLAY)).toEqual(['k-when k-when--sign rv-situation']);
    // The screen feeds its frozen session to that bar.
    expect(SCREEN).toContain('<Screen variant="session" pageTitle="Review">');
    expect(SCREEN).toContain('done={results.length}');
    expect(SCREEN).toContain('total={total}');
  });

  it('the count sits in the bar, tabular (it changes on every card)', () => {
    const html = session(<p>card</p>, 2);
    expect(text(inner(html, 'header', 'k-session'))).toContain('3/5');
    // `.k-num` sets the tabular figures (tests/f4-design.test.ts).
    expect(html).toContain('<span class="k-session__count k-num">3<');
  });

  it('the name-first front keeps it one; on the back the answer is the title, the question context', () => {
    const fallback = session(
      <ReviewCardFront
        card={card({ trigger: null, type: 'sweep' })}
        text=""
        onText={noop}
        aiAvailable={false}
        aiLoading={false}
        onCheck={noop}
        onReveal={noop}
        autoFocus={false}
      />,
    );
    expect(displayMoments(fallback, DISPLAY)).toEqual(['rv-situation rv-situation--name']);
    const revealed = session(
      <ReviewCardBack
        card={card()}
        recalled="sprawl"
        ai={{ status: 'idle' }}
        nowIso={NOW}
        onGrade={noop}
        grading={false}
        autoFocus={false}
      />,
    );
    expect(displayMoments(revealed, DISPLAY)).toEqual([]);
    const css = read('src/app/screens/review/review.css');
    expect(/\n\.rv-card__name \{([^}]*)\}/.exec(css)?.[1]).toContain(
      'font-size: var(--fs-display);',
    );
    expect(/\n\.rv-card__back \.rv-situation \{([^}]*)\}/.exec(css)?.[1]).toContain(
      'font-size: var(--fs-ui);',
    );
  });

  it('the summary: its ring is the one moment under the "Review" header', () => {
    const html = session(
      <ReviewSummaryView
        results={RESULTS}
        insights={sessionInsights(RESULTS, null)}
        drillOnMap
        nextDue="tomorrow"
        weekLine={null}
        showKeepGoing
        mix={false}
        onMix={noop}
        onKeepGoing={noop}
        onNavigate={noop}
      />,
    );
    const moments = displayMoments(html, DISPLAY);
    expect(moments).toHaveLength(1);
    expect(moments[0]).toContain('k-ring__label');
  });
});

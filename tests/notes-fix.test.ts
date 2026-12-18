/**
 * The AI fix of the notes format (SPEC §7 Library "Check formatting" → Fix
 * with AI, §10; shared/notesFix.ts): the word rule that proves a rewrite kept
 * the owner's words — each way a good fix may change a note, each way a bad
 * one could slip past a plain word count — and the advice it applies, the
 * gain it must make, the words it reports and its request / answer shapes.
 * Two fixtures are shaped like the deck's hardest lines (Back Escape System's
 * numbered lines, Single Leg's 300-character step: the advice the 2026-10-29
 * audit left), in generic words.
 */
import { describe, expect, it } from 'vitest';
import {
  AI_FIXABLE_RULES,
  aiAdvice,
  appliedSummary,
  canFixWithAi,
  fixesAdvice,
  FORMAT_NOTES_MAX,
  formatRequestSchema,
  formatResponseSchema,
  keepsWords,
  NEW_TITLE_MAX,
  ruleBreak,
  tidyForFix,
  type WordCheck,
} from '../src/shared/notesFix';
import { tidyNotes, type Finding } from '../src/shared/notesFormat';

const ok = (before: string, after: string, name = 'Single Leg'): WordCheck =>
  keepsWords(before, after, name);

const ESCAPES = [
  '### Three Ways Out',
  '',
  '1. **Choking side** — two-on-one on the choking arm (peel it down to the chest)',
  '2. **Underhook side** — slide the shoulders to the mat first',
  '3. **Hooks first** — kick one hook off, then turn in (one hook off = room to turn)',
].join('\n');

const LONG =
  '- Pull his sleeve, pin it, switch to the single (opponent on one knee) OR step around for the back OR drop to a front headlock (wrap the neck, chest on his shoulder with steady pressure, stay on the headlock until you reach the hips and the back) OR if he follows, "windshield wiper" to the other side';

const LONG_SPLIT = [
  '- Pull his sleeve, pin it, switch to the single (opponent on one knee)',
  '- **OR:** step around for the back',
  '- **OR:** drop to a front headlock',
  '  - wrap the neck, chest on his shoulder with steady pressure, stay on the headlock until you reach the hips and the back',
  '- **If he follows:** "windshield wiper" to the other side',
].join('\n');

describe('the word rule: a good fix passes', () => {
  it.each([
    ['numbered lines become steps', ESCAPES, ESCAPES.replace(/^\d+\. /gmu, '- ')],
    ['a long step of options becomes a step and its OR branches', LONG, LONG_SPLIT],
    [
      'three sentences become three steps',
      '- Grip the collar. Step up on the hip. Pull him forward.',
      '- Grip the collar.\n- Step up on the hip.\n- Pull him forward.',
    ],
    [
      '"and then" goes where the line splits',
      '- Grip the sleeve and then pull',
      '- Grip the sleeve\n- Pull',
    ],
    [
      'an arrow goes where the line splits',
      '- Lift crook → inside trip',
      '- Lift crook\n- Inside trip',
    ],
    [
      'a spaced slash before a branch goes like "or"',
      '- Thumbs on his chin / if he turns, push the head',
      '- Thumbs on his chin\n- **If he turns:** push the head',
    ],
    [
      'a new ### title opens a run of steps',
      '- Grip\n- Pull\n- Step\n- Drive',
      '### Entries\n\n- Grip\n- Pull\n\n### Finishes\n\n- Step\n- Drive',
    ],
    [
      'a third-level detail moves up',
      '- Base\n  - Post\n    - Far hand',
      '- Base\n  - Post\n  - Far hand',
    ],
    ['a condition is bolded at its line start', '- If he posts: frame', '- **If he posts:** frame'],
    [
      'an indented title becomes a ###',
      '- Grip\n  ## Grips\n- Pull',
      '- Grip\n\n### Grips\n\n- Pull',
    ],
    [
      'spelling only: case, dashes, apostrophes',
      "- PUSH the No-Gi grip, don't",
      '- Push the No Gi grip, don’t',
    ],
    ['NFD and NFC are one letter', '- Mata leão', '- Mata leão'],
    [
      'a --- rule and an *Added from…* line stay where they are',
      '- Grip\n\n---\n*Added from a capture*\n- Pull and step',
      '- Grip\n\n---\n*Added from a capture*\n- Pull\n- Step',
    ],
  ])('%s', (_label, before, after) => {
    expect(ok(before, after)).toEqual({ ok: true });
  });

  it('an empty card stays empty (nothing to keep, nothing lost)', () => {
    expect(ok('', '')).toEqual({ ok: true });
  });
});

describe('the word rule: a bad fix is refused, and says where', () => {
  it('a reworded word names what the notes say there', () => {
    expect(ok('- Pull his sleeve', '- Grab his sleeve')).toEqual({
      ok: false,
      after: [],
      expected: ['pull', 'his', 'sleeve'],
      found: ['grab', 'his', 'sleeve'],
      shape: [],
    });
  });

  it.each([
    ['a typo fixed', '- Teh grip', '- The grip'],
    ['two words swapped', '- Grip step', '- Step grip'],
    ['two lines swapped', '- Grip\n- Pull', '- Pull\n- Grip'],
    ['a word added', '- Frame', '- Frame first'],
    ['a new line of words', '- Grip', '- Grip\n- Keep elbows in'],
    ['an abbreviation spelt out', '- SLX entry', '- Single leg X entry'],
    ['"and" dropped inside a phrase', '- Rock back and forth', '- Rock back forth'],
    ['"and" added', '- Frame, shrimp', '- Frame and shrimp'],
    ['"or" turned into "and"', '- Grip or post', '- Grip and post'],
    [
      'options turned into a sequence ("or" dropped before a plain step)',
      '- Switch to the single OR step around',
      '- Switch to the single\n- Step around',
    ],
    ['"then" dropped at the start of a line', '- Then shoot', '- Shoot'],
    ['a symbol changed', '- Hips > shoulders', '- Hips < shoulders'],
    ['a symbol dropped', '- Pull guard?', '- Pull guard'],
    ['a time run together', '- 2:30 left', '- 230 left'],
    ['a number kept on a step', ESCAPES, ESCAPES.replace(/^(\d+)\. /gmu, '- $1. ')],
    ['everything gone', '- Grip', ''],
  ])('%s', (_label, before, after) => {
    expect(ok(before, after).ok).toBe(false);
  });

  it('a --- rule or an *Added from…* line dropped or moved is refused', () => {
    const before = '- Grip\n---\n*Added from a capture*\n- Pull';
    expect(ok(before, '- Grip\n*Added from a capture*\n- Pull').ok).toBe(false);
    expect(ok(before, '- Grip\n- Pull\n---\n*Added from a capture*').ok).toBe(false);
    expect(ok(before, '- Grip\n---\n- *Added from a capture*\n- Pull').ok).toBe(false);
  });

  it("a condition label made a title is refused: a new title's words are not the label's", () => {
    const check = ok('**If I sprawl:**\n- Shin whizzer', '### If I sprawl\n- Shin whizzer');
    expect(check.ok).toBe(false);
    expect(check.ok === false && check.expected).toEqual(['if', 'i', 'sprawl', 'shin', 'whizzer']);
  });

  it('a branch unbolded turns into a step: refused by its shape', () => {
    expect(ok('- **If he posts:** frame', '- If he posts, frame')).toEqual({
      ok: false,
      after: [],
      expected: [],
      found: [],
      shape: ['bold-lost'],
    });
  });

  it('a new bold that is not a condition at its line start is refused', () => {
    // "**Run the** pipe" would read as a branch (BRANCH_RE).
    expect(ok('- Run the pipe', '- **Run the** pipe')).toMatchObject({ shape: ['bold-new'] });
    expect(ok('- Frame if he posts', '- Frame **if he posts**')).toMatchObject({
      shape: ['bold-new'],
    });
  });

  it('a title of the notes must stay a title, saying what it said', () => {
    expect(ok('### Grips\n- Pull', '- Grips\n- Pull')).toMatchObject({ shape: ['title-lost'] });
    expect(ok('### Grips\n- Pull', '### Grip fighting\n- Pull')).toMatchObject({
      ok: false,
      shape: ['title-lost'],
    });
  });

  it('a new title: never the card name (nor a synonym), short, unique, opening steps', () => {
    const notes = '- Cut through\n- Pass';
    expect(ok(notes, `### Knee Slide\n${notes}`, 'Knee Slide')).toMatchObject({
      shape: ['title-new'],
    });
    expect(ok(notes, `### Knee Cut\n${notes}`, 'Knee Slide')).toMatchObject({
      shape: ['title-new'],
    });
    expect(ok(notes, `### ${'Entry '.repeat(NEW_TITLE_MAX / 5)}\n${notes}`)).toMatchObject({
      shape: ['title-new'],
    });
    expect(ok(notes, `### Entries\n### Entries\n${notes}`)).toMatchObject({
      shape: ['title-new'],
    });
    expect(ok(notes, `${notes}\n### Finishes`)).toMatchObject({ shape: ['title-new'] });
    expect(ok('### Grips\n- Pull', '### Grips\n- Pull\n### Grips\n- Step')).toMatchObject({
      ok: false,
    });
  });

  it('a control character the notes did not have is refused (a lone CR, U+2028)', () => {
    expect(ok('- Grip\n- Pull', '- Grip\r- Pull')).toMatchObject({ shape: ['control'] });
    expect(ok('- Grip\n- Pull', '- Grip\u2028\n- Pull')).toMatchObject({ shape: ['control'] });
    // One the owner typed is theirs to keep.
    expect(ok('- Grip\u2028 now\n- Pull', '- Grip\u2028 now\n- Pull')).toEqual({ ok: true });
  });
});

describe('the word rule, review round 1 (2026-11-03)', () => {
  const LONG_BOLD =
    '- **Underhook first, hip out to the side, knee shield across his belt line, frame on the neck with the far hand, recover half guard and come up on the elbow before he flattens you**';
  const FIRST = 'Underhook first, hip out to the side, knee shield across his belt line';
  const REST =
    'Frame on the neck with the far hand, recover half guard and come up on the elbow before he flattens you';

  it('L4: a long step written all in bold splits into bold steps (bold is kept word by word)', () => {
    expect(ok(LONG_BOLD, `- **${FIRST}**\n- **${REST}**`)).toEqual({ ok: true });
    expect(ok(LONG_BOLD, `- **${FIRST}**\n  - **${REST.toLowerCase()}**`)).toEqual({ ok: true });
    // A word that was bold stays bold.
    expect(ok(LONG_BOLD, `- **${FIRST}**\n- ${REST}`)).toMatchObject({ shape: ['bold-lost'] });
    expect(ok(LONG_BOLD, `- ${FIRST}\n- ${REST}`)).toMatchObject({ shape: ['bold-lost'] });
  });

  it("S3: a new title inside a section a label opens is refused (it takes the label's steps)", () => {
    const label = '**If I sprawl:**\n- Shin whizzer\n- Hip out\n- Knee in\n- Come up';
    expect(
      ok(
        label,
        '**If I sprawl:**\n- Shin whizzer\n- Hip out\n\n### Recover\n\n- Knee in\n- Come up',
      ),
    ).toMatchObject({ ok: false, shape: ['title-in-label'] });
    // Before the label: the label's section stays whole.
    expect(ok(`- Base\n${label}`, `### Entry\n\n- Base\n\n${label}`)).toEqual({ ok: true });
    // After a title closes the label's section, a new title is fine again.
    const after = `${label}\n\n### Finish\n\n- Pin\n- Choke`;
    expect(ok(after, `${label}\n\n### Finish\n\n- Pin\n\n### Last\n\n- Choke`)).toEqual({
      ok: true,
    });
    expect(ok('### Finish\n- Pin\n- Choke', '### Finish\n- Pin\n\n### Last\n\n- Choke')).toEqual({
      ok: true,
    });
  });

  it('S3: a step turned into a paragraph (no longer numbered) is refused', () => {
    expect(ok('- Grip\n- Pull', '- Grip\nPull')).toMatchObject({ ok: false, shape: ['step-lost'] });
    expect(ok('1. Grip\n2. Pull', '- Grip\n- Pull')).toEqual({ ok: true });
    // A paragraph may become steps.
    expect(ok('Grip the collar. Step up.', '- Grip the collar.\n- Step up.')).toEqual({ ok: true });
  });

  it('L2: the rule reads a line padded with thousands of spaces in linear time', () => {
    // The spaces end on a plain word: a pattern that must fail there backtracks per space.
    const padded = (n: number): string => `- Grip the sleeve${' '.repeat(n)}pull -> push / pin`;
    const time = (n: number): number => {
      const note = padded(n);
      let best = Infinity;
      for (let run = 0; run < 3; run += 1) {
        const started = performance.now();
        keepsWords(note, note, 'Card');
        best = Math.min(best, performance.now() - started);
      }
      return best;
    };
    time(1_000);
    const small = time(2_000);
    const large = time(8_000);
    // Linear: four times the spaces, about four times the time (quadratic was ≈ 16×).
    expect(large / Math.max(small, 0.05)).toBeLessThan(8);
    expect(keepsWords(padded(7_900), padded(7_900).replace(' ', '\n- '), 'Card').ok).toBe(true);
  });

  it('L3: ruleBreak tells a change of words from a change of shape', () => {
    expect(ruleBreak({ ok: true })).toBeNull();
    expect(ruleBreak(ok('- Grip', '- Pull'))).toBe('words');
    expect(ruleBreak(ok('- **If he posts:** frame', '- If he posts, frame'))).toBe('shape');
    expect(ruleBreak(ok('- Grip\n- Pull', '- Grip\nPull'))).toBe('shape');
  });
});

describe('the advice the AI applies, and the gain it must make', () => {
  const finding = (rule: Finding['rule']): Finding => ({ rule, line: null });

  it('every advice but empty notes and kept-as-is', () => {
    expect(AI_FIXABLE_RULES).not.toContain('no-steps');
    expect(AI_FIXABLE_RULES).not.toContain('kept-as-is');
    const all: Finding[] = [
      finding('no-steps'),
      finding('kept-as-is'),
      finding('long-step'),
      finding('blank-lines'),
      finding('numbered-line'),
    ];
    expect(aiAdvice(all).map((f) => f.rule)).toEqual(['long-step', 'numbered-line']);
  });

  it('canFixWithAi: AI-fixable advice and notes it takes', () => {
    expect(canFixWithAi('- Grip', [finding('long-step')])).toBe(true);
    expect(canFixWithAi('', [finding('no-steps')])).toBe(false);
    expect(canFixWithAi('- Grip', [finding('kept-as-is')])).toBe(false);
    expect(canFixWithAi('x'.repeat(FORMAT_NOTES_MAX + 1), [finding('long-step')])).toBe(false);
  });

  it('fixesAdvice: fewer findings, none of a kind it did not have as often', () => {
    const long = finding('long-step');
    const section = finding('long-section');
    expect(fixesAdvice([long, long], [long])).toBe(true);
    expect(fixesAdvice([long], [])).toBe(true);
    expect(fixesAdvice([long], [long])).toBe(false);
    // A long step traded for a long section is no fix.
    expect(fixesAdvice([long, long], [section])).toBe(false);
    // The tidy's fixes and the owner's own advice do not count.
    expect(fixesAdvice([long, finding('no-steps')], [finding('no-steps')])).toBe(true);
  });

  it('appliedSummary says what went, by kind, counted', () => {
    const before = tidyNotes(ESCAPES).advice;
    const after = tidyNotes(ESCAPES.replace(/^\d+\. /gmu, '- ')).advice;
    expect(appliedSummary(before, after)).toBe('3 numbered lines as steps');
    expect(appliedSummary([finding('long-step')], [])).toBe('1 long step split');
    expect(
      appliedSummary([finding('long-step'), finding('long-step'), finding('crowded-step')], []),
    ).toBe('2 long steps split · 1 crowded step split');
    expect(appliedSummary([finding('long-step')], [finding('long-step')])).toBe('');
  });

  it('tidyForFix: the house format with every rule group, the net left out', () => {
    const fixed = tidyForFix('- If he posts: frame\n1. Grip', 'Card');
    expect(fixed.text).toBe('- **If he posts:** frame\n1. Grip');
    expect(fixed.advice.map((f) => f.rule)).toEqual(['numbered-line']);
    expect(fixed.advice.some((f) => f.rule === 'kept-as-is')).toBe(false);
  });

  it('the kind of advice the 2026-10-29 audit left is cleared by the fixes above', () => {
    const escapes = tidyForFix(ESCAPES, 'Back Escape System');
    const escapesFixed = tidyForFix(ESCAPES.replace(/^\d+\. /gmu, '- '), 'Back Escape System');
    expect(aiAdvice(escapes.advice)).toHaveLength(3);
    expect(aiAdvice(escapesFixed.advice)).toEqual([]);
    expect(fixesAdvice(escapes.advice, escapesFixed.advice)).toBe(true);
    const step = tidyForFix(`**If he lifts:**\n${LONG}`, 'Single Leg');
    const split = tidyForFix(`**If he lifts:**\n${LONG_SPLIT}`, 'Single Leg');
    expect(aiAdvice(step.advice).map((f) => f.rule)).toEqual(['long-step']);
    expect(aiAdvice(split.advice)).toEqual([]);
    expect(keepsWords(step.text, split.text, 'Single Leg')).toEqual({ ok: true });
  });
});

describe('the request and the answer', () => {
  it('the request: a name and notes up to 8,000 characters', () => {
    expect(formatRequestSchema.safeParse({ name: 'Grip', notesMd: '- Pull' }).success).toBe(true);
    expect(formatRequestSchema.safeParse({ name: '', notesMd: '- Pull' }).success).toBe(false);
    // A long name is a card's own (names have no cap): up to 500 characters.
    expect(
      formatRequestSchema.safeParse({ name: 'N'.repeat(500), notesMd: '- Pull' }).success,
    ).toBe(true);
    expect(
      formatRequestSchema.safeParse({ name: 'N'.repeat(501), notesMd: '- Pull' }).success,
    ).toBe(false);
    expect(formatRequestSchema.safeParse({ name: 'Grip', notesMd: '' }).success).toBe(false);
    expect(
      formatRequestSchema.safeParse({ name: 'Grip', notesMd: 'x'.repeat(FORMAT_NOTES_MAX + 1) })
        .success,
    ).toBe(false);
  });

  it('the answer: the notes, any other key dropped', () => {
    expect(formatResponseSchema.parse({ notesMd: '- Pull', extra: 1 })).toEqual({
      notesMd: '- Pull',
    });
    expect(formatResponseSchema.safeParse({}).success).toBe(false);
  });
});

/**
 * Notes layout (SPEC §10, shared/notesLayout.ts): how a parsed note reads as
 * sections, numbered steps, forks and notes, and the self-test's veil units.
 * Fixtures are written like the legacy notes as migrated into the deck (the
 * same dialect and shapes, in generic words), plus the edge cases they do not
 * cover.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseDecisionTree, parseMarkdown, type PlainBlock } from '../src/shared/markdown';
import {
  allRevealed,
  arrowParts,
  conditionText,
  hasAnswer,
  headingText,
  isConditionLabel,
  isNeutralCondition,
  layoutNotes,
  type NotesItem,
  type NotesLayout,
} from '../src/shared/notesLayout';
import { CATEGORY_TONES, categoryTone } from '../src/app/ui/category';
import { notesTone } from '../src/app/screens/technique/techniqueLogic';
import { NOTES_COPY } from '../src/app/screens/technique/notesCopy';
import type { TechniqueRow } from '../src/shared/types';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SEED_PATH = join(ROOT, 'scripts/migrate/seed.json');

const layout = (md: string): NotesLayout => layoutNotes(parseDecisionTree(md).blocks);

const text = (block: PlainBlock): string => block.inlines.map((inline) => inline.text).join('');

/** Each item as a short string: "steps 1,2,3", "fork If x | Otherwise", "note …". */
function shape(item: NotesItem): string {
  switch (item.kind) {
    case 'steps':
      return `steps ${item.steps.map((step) => `${step.n}`).join(',')}`;
    case 'fork':
      return `fork ${item.branches.map((branch) => branch.condition).join(' | ')}`;
    default:
      return `note ${text(item.block)}`;
  }
}

// A half-guard section (## Underhook Reversal)
const UNDERHOOK_REVERSAL = [
  '- Climb to your side with the underhook and a far-side grip (pants)',
  '- Take underhook',
  '- Drive into them',
  '- **If no grip on the far leg:** drop the knee and run to the back',
  '- **Otherwise:** lift the near leg and come up on the open side',
].join('\n');

// A passing section (## Knee Slide: two approaches, each its own sequence)
const KNEE_SLIDE = [
  '### Standing Entry (Collar and Knee)',
  '',
  '- Pin the near knee with a hand (grip low, elbow in) and slide your knee (shin over the thigh to the mat)',
  '- Cut through, keep the underhook and step back to clear the knee shield',
  '- Drop your hip to the mat on the far side and pin the shoulder',
  '- Win the crossface, then walk the hips around to side control',
  '',
  '### Kneeling Entry (Knee on the Thigh)',
  '',
  '- Grip the far collar and the near knee (keep the elbow inside — never let the sleeve go long)',
  '- Post on the toes and drive the shoulder into the chest',
  '- Pull the collar, when they frame catch the arm and pin it to the mat',
  '- Sprawl back to free the knee',
  "- Settle the chest on the opponent's ribs",
].join('\n');

// A standing section (## Single Leg, "Stopping the Leg Grab": a lead
// paragraph, a condition label heading bullets that are NOT its children).
const SINGLE_LEG_DEFENDING = [
  '### Stopping the Leg Grab',
  '',
  '**First:** control the wrist so he cannot lift the leg',
  '',
  '- Hand on his head / push it to the mat',
  '- Hips back and away',
  '- Turn the knee in and step the foot down',
  '- Whizzer with the near arm',
  '',
  '**If he lifts:**',
  '- Hop on the free leg (short steps) OR post a hand on the mat, turn the hips, point the trapped knee down',
  '- Circle away to square up',
  '- Kick the leg back while pushing the head (step back fast)',
  '- **If the hop fails:** sit to guard, keep the head off the mat and come back up',
].join('\n');

// A butterfly section (## Back Take From Butterfly: a goal line, nested details)
const BACK_TAKE_FROM_BUTTERFLY = [
  'Goal: keep wrist control and swing your hips out to put a hook in',
  '',
  '- Pull on the arm to come up',
  '- Hug his far hip to climb up',
  '- Seatbelt grip and pull the opponent onto you',
  '  - Leaning in: grip the far hip',
  '  - Sitting back: grip the collar/shoulder',
  '- If the hooks do not go in: cross your feet over the hips, stretch out flat, then insert the second hook',
].join('\n');

// A closed-guard section (## Triangle From Guard: a branch first)
const TRIANGLE_FROM_GUARD = [
  '- **Removes the arm:** angle out, cut, cross the shin',
  '- If he postures early, clamp the leg over the head again',
  '- Pull the head down by the collar; a tight angle makes the finish or an armbar attack',
].join('\n');

describe('layoutNotes: notes in the deck’s dialect', () => {
  it('Underhook Reversal: three steps, then a fork of two branches; five veil units', () => {
    const result = layout(UNDERHOOK_REVERSAL);
    expect(result.sections).toHaveLength(1);
    const [section] = result.sections;
    expect(section?.heading).toBeNull();
    expect(section?.steps).toBe(3);
    expect(section?.items.map(shape)).toEqual([
      'steps 1,2,3',
      'fork If no grip on the far leg | Otherwise',
    ]);
    expect(result.units).toBe(5);
    const fork = section?.items[1];
    expect(fork?.kind === 'fork' && fork.branches.map((b) => [b.neutral, b.unit])).toEqual([
      [false, 3],
      [true, 4],
    ]);
  });

  it('Knee Slide: each approach is a section of its own, numbered from 1', () => {
    const result = layout(KNEE_SLIDE);
    expect(result.sections.map((s) => [s.heading && headingText(s.heading), s.steps])).toEqual([
      ['Standing Entry (Collar and Knee)', 4],
      ['Kneeling Entry (Knee on the Thigh)', 5],
    ]);
    expect(result.sections.map((s) => s.items.map(shape))).toEqual([
      ['steps 1,2,3,4'],
      ['steps 1,2,3,4,5'],
    ]);
    expect(result.units).toBe(9);
  });

  it('Single Leg defending: a lead note, a label section with its own numbers, a fork at the end', () => {
    const result = layout(SINGLE_LEG_DEFENDING);
    expect(result.sections.map((s) => s.heading && headingText(s.heading))).toEqual([
      'Stopping the Leg Grab',
      'If he lifts',
    ]);
    const [first, second] = result.sections;
    expect(first?.items.map(shape)).toEqual([
      'note First: control the wrist so he cannot lift the leg',
      'steps 1,2,3,4',
    ]);
    expect(second?.items.map(shape)).toEqual(['steps 1,2,3', 'fork If the hop fails']);
    expect(second?.heading && isConditionLabel(second.heading)).toBe(true);
    // note + 4 steps + 3 steps + 1 branch.
    expect(result.units).toBe(9);
  });

  it("Back Take From Butterfly: the goal is a note, the nested bullets are the third step's details", () => {
    const result = layout(BACK_TAKE_FROM_BUTTERFLY);
    const items = result.sections[0]?.items ?? [];
    expect(items.map(shape)).toEqual([
      'note Goal: keep wrist control and swing your hips out to put a hook in',
      'steps 1,2,3,4',
    ]);
    const run = items[1];
    const third = run?.kind === 'steps' ? run.steps[2] : undefined;
    expect(third?.details.map(text)).toEqual([
      'Leaning in: grip the far hip',
      'Sitting back: grip the collar/shoulder',
    ]);
    // Details are part of their step: no unit of their own.
    expect(result.units).toBe(5);
  });

  it('Triangle From Guard: a fork first, then the steps from 1', () => {
    const result = layout(TRIANGLE_FROM_GUARD);
    expect(result.sections[0]?.items.map(shape)).toEqual(['fork Removes the arm', 'steps 1,2']);
  });
});

describe('layoutNotes: edge cases', () => {
  it('a run after a fork goes on with its numbers; a paragraph between steps does too', () => {
    const result = layout(['- one', '- **If x:** y', '- two', 'A word', '- three'].join('\n'));
    expect(result.sections[0]?.items.map(shape)).toEqual([
      'steps 1',
      'fork If x',
      'steps 2',
      'note A word',
      'steps 3',
    ]);
    expect(result.sections[0]?.steps).toBe(3);
  });

  it('a deeper bullet with no step above it is a note, never a numbered step', () => {
    const atStart = layout(['  - orphan', '- step'].join('\n'));
    expect(atStart.sections[0]?.items.map(shape)).toEqual(['note orphan', 'steps 1']);
    // After a blank line under a fork, an indented bullet is no longer the branch's child.
    const afterFork = layout(['- **If x:** y', '', '  - after'].join('\n'));
    expect(afterFork.sections[0]?.items.map(shape)).toEqual(['fork If x', 'note after']);
    // After a subhead: the section starts with nothing to hang it on.
    const afterHeading = layout(['- a', '### B', '  - loose'].join('\n'));
    expect(afterHeading.sections[1]?.items.map(shape)).toEqual(['note loose']);
  });

  it('depth jumps stay as written in the details', () => {
    const result = layout(['- step', '    - deep', '  - back'].join('\n'));
    const run = result.sections[0]?.items[0];
    expect(run?.kind === 'steps' && run.steps[0]?.details.map((d) => d.depth)).toEqual([2, 1]);
  });

  it("a branch's children are its answer: one unit; a branch with no answer has none", () => {
    // "- **If x**:" is a branch with an empty response (BRANCH_RE wants a
    // character after the bold; a bare "- **If x:**" stays a bold bullet).
    const answered = layout(['- **If x**:', '  - first', '  - second'].join('\n'));
    const fork = answered.sections[0]?.items[0];
    expect(fork?.kind === 'fork' && fork.branches[0]?.unit).toBe(0);
    expect(answered.units).toBe(1);
    const bare = layout(['- **If x**:', '- **Otherwise**:   '].join('\n'));
    const bareFork = bare.sections[0]?.items[0];
    expect(bareFork?.kind === 'fork' && bareFork.branches.map((b) => b.unit)).toEqual([null, null]);
    expect(bare.units).toBe(0);
  });

  it('headers alone: sections with no items and no units (the grade row shows at once)', () => {
    const result = layout('### Setup\n\n### Finish');
    expect(result.sections.map((s) => s.items.length)).toEqual([0, 0]);
    expect(result.units).toBe(0);
    expect(allRevealed(result, new Set())).toBe(true);
  });

  it('nothing to lay out: no sections', () => {
    expect(layout('')).toEqual({ sections: [], units: 0 });
    expect(layout('---\n*Added from inbox*')).toEqual({ sections: [], units: 0 });
  });

  it('a bare "- **If x:**" is a bold bullet to the parser: a step, its deeper lines its details', () => {
    const result = layout(['- **If x:**', '  - first'].join('\n'));
    expect(result.sections[0]?.items.map(shape)).toEqual(['steps 1']);
  });

  it('plain mode (position notes): every top-level bullet is a step, labels stay paragraphs', () => {
    const result = layoutNotes(parseMarkdown('**Grips:**\n- a\n  - a1\n- b').blocks);
    expect(result.sections[0]?.items.map(shape)).toEqual(['note Grips:', 'steps 1,2']);
  });

  it('allRevealed: every unit, in any order', () => {
    const result = layout(UNDERHOOK_REVERSAL);
    expect(allRevealed(result, new Set([0, 1, 2, 3]))).toBe(false);
    expect(allRevealed(result, new Set([4, 3, 2, 1, 0]))).toBe(true);
  });
});

describe('notes layout helpers', () => {
  it('conditionText drops the trailing colon and spaces', () => {
    expect(conditionText('If no grip on the far leg:')).toBe('If no grip on the far leg');
    expect(conditionText(' Otherwise : ')).toBe('Otherwise');
    expect(conditionText('Run the corner (first):')).toBe('Run the corner (first)');
  });

  it('isNeutralCondition: Otherwise… and a bare OR; an "Or if…" condition keeps the amber', () => {
    expect(isNeutralCondition('Otherwise:')).toBe(true);
    expect(isNeutralCondition('Otherwise (no grip):')).toBe(true);
    expect(isNeutralCondition('OR:')).toBe(true);
    expect(isNeutralCondition('Or if he sprawls:')).toBe(false);
    expect(isNeutralCondition('If no space:')).toBe(false);
  });

  it('hasAnswer: words in the response or children', () => {
    const [withWords, blank, withChild] = parseDecisionTree(
      ['- **If a:** go', '- **If b**:   ', '', '- **If c**:', '  - child'].join('\n'),
    ).blocks;
    expect(withWords?.kind === 'decision' && hasAnswer(withWords)).toBe(true);
    expect(blank?.kind === 'decision' && hasAnswer(blank)).toBe(false);
    expect(withChild?.kind === 'decision' && hasAnswer(withChild)).toBe(true);
  });

  it('isConditionLabel reads a label with the legacy branch prefixes; subheads never are', () => {
    const [lifts, grips, from] = parseDecisionTree(
      '**If he lifts:**\n**Grip first:**\n**From closed guard:**',
    ).blocks;
    expect(lifts?.kind === 'label' && isConditionLabel(lifts)).toBe(true);
    expect(grips?.kind === 'label' && isConditionLabel(grips)).toBe(false);
    expect(from?.kind === 'label' && isConditionLabel(from)).toBe(true);
    const [subhead] = parseDecisionTree('### If he turtles').blocks;
    expect(subhead?.kind === 'subhead' && isConditionLabel(subhead)).toBe(false);
  });

  it('arrowParts: odd parts are the arrows ("→", "->", "=>", "-->")', () => {
    expect(arrowParts('a -> b')).toEqual(['a ', '->', ' b']);
    expect(arrowParts('pull → push => trip --> finish')).toEqual([
      'pull ',
      '→',
      ' push ',
      '=>',
      ' trip ',
      '-->',
      ' finish',
    ]);
    expect(arrowParts('no arrow here')).toEqual(['no arrow here']);
  });

  it('NOTES_COPY counts agree at 1 and 2', () => {
    expect(NOTES_COPY.steps(1)).toBe('1 step');
    expect(NOTES_COPY.steps(2)).toBe('2 steps');
  });
});

describe("the discs wear the header chip's category (categoryTone / notesTone)", () => {
  it('every category hue has a tone; position kinds, pages and unknowns fall back', () => {
    expect(CATEGORY_TONES).toEqual([
      'sweep',
      'pass',
      'submission',
      'transition',
      'escape',
      'takedown',
      'other',
      'position',
    ]);
    expect(categoryTone('sweep')).toBe('sweep');
    expect(categoryTone('guard')).toBe('position');
    expect(categoryTone('reference')).toBe('position');
    expect(categoryTone('weird-new-type')).toBe('other');
    expect(categoryTone('toString')).toBe('other');
  });

  it('a technique with no type is the default transition, as its chip says', () => {
    const row = (type: string | null): Pick<TechniqueRow, 'type'> => ({ type });
    expect(notesTone(row(null))).toBe('transition');
    expect(notesTone(row('submission'))).toBe('submission');
    expect(notesTone(row('reference'))).toBe('position');
  });
});

describe('the real deck (local seed, when present)', () => {
  it.skipIf(!existsSync(SEED_PATH))(
    'every block lands exactly once; units = steps + answered branches + notes',
    () => {
      const seed = JSON.parse(readFileSync(SEED_PATH, 'utf8')) as { techniques: TechniqueRow[] };
      for (const t of seed.techniques.filter((row) => row.deleted_at === null)) {
        const blocks = parseDecisionTree(t.notes_md).blocks;
        const result = layoutNotes(blocks);
        let placed = 0;
        let units = 0;
        for (const section of result.sections) {
          if (section.heading !== null) placed += 1;
          for (const item of section.items) {
            if (item.kind === 'steps') {
              for (const step of item.steps) placed += 1 + step.details.length;
              units += item.steps.length;
            } else if (item.kind === 'fork') {
              placed += item.branches.length;
              units += item.branches.filter((b) => b.unit !== null).length;
            } else {
              placed += 1;
              units += 1;
            }
          }
        }
        expect(placed, t.id).toBe(blocks.length);
        expect(result.units, t.id).toBe(units);
      }
    },
  );
});

/**
 * The notes house format (SPEC §10, shared/notesFormat.ts): layout only — the
 * fix rules, their guards, the advice, the deck audit, the capture formatting
 * — and the promise behind all of it: a tidied card reads exactly as before to
 * the duplicate checker (`noteReadings`, `novelNotes`). Some lines are shaped
 * like the migrated deck's (the legacy notes' dialect, generic words); the
 * rest are the edge cases the rules guard against.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { deckCandidatePairs } from '../src/shared/deckCheck';
import { noteReadings, novelNotes } from '../src/shared/dedup';
import { bulletDepth, parseDecisionTree } from '../src/shared/markdown';
import { layoutNotes } from '../src/shared/notesLayout';
import {
  adviceGroups,
  adviceLine,
  auditDeck,
  auditNotes,
  formatNotes,
  formatProposalNotes,
  LONG_STEP,
  MAX_SECTION_STEPS,
  tidyNotes,
  type AuditRow,
  type Finding,
} from '../src/shared/notesFormat';
import type { StructureProposal } from '../src/shared/types';
import { card, position } from './helpers/dedupDeck';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const lines = (...rows: string[]): string => rows.join('\n');
const rules = (found: readonly Finding[]): string[] => [...new Set(found.map((f) => f.rule))];

/** A layout change that keeps the matcher's reading and is a fixpoint. */
function expectSafe(input: string, output: string, titles: readonly string[] = []): void {
  expect(JSON.stringify(noteReadings(output, titles))).toBe(
    JSON.stringify(noteReadings(input, titles)),
  );
  expect(novelNotes(output, input, [...titles]).novel).toBe('');
  expect(novelNotes(input, output, [...titles]).novel).toBe('');
  expect(formatNotes(output, { titles })).toBe(output);
}

describe('fix rules: what the formatter writes', () => {
  it('CRLF notes read as the same note: the safety net normalises them first', () => {
    const input = '## Setup\r\n* Knee in\r\n';
    expect(formatNotes(input)).toBe('### Setup\n- Knee in');
    expect(rules(tidyNotes(input).advice)).not.toContain('kept-as-is');
  });

  it('line endings, trailing spaces and blank lines', () => {
    const input = '\n\n- a  \r\n\r\n\r\n- b\t\r\n\n';
    const result = tidyNotes(input);
    expect(result.text).toBe('- a\n\n- b');
    expect(rules(result.fixes)).toEqual(['line-endings', 'trailing-space', 'blank-lines']);
    expectSafe(input, result.text);
  });

  it('a blank line before a ### subhead that follows a line', () => {
    const input = lines('- a', '### Finish', '- b');
    const result = tidyNotes(input);
    expect(result.text).toBe(lines('- a', '', '### Finish', '- b'));
    // Reported at the subhead, in the tidied text.
    expect(result.fixes).toEqual([{ rule: 'subhead-spacing', line: 3 }]);
    expectSafe(input, result.text);
  });

  it('bullet markers: "* item" and "-   item" become "- item"; markers without words, "+", "•" and "1." stay', () => {
    const input = lines(
      '* Grip the sleeve',
      '-   Hip escape',
      '-\tFrame',
      '* * *',
      '+ 2 points',
      '• dot',
    );
    const result = tidyNotes(input);
    expect(result.text).toBe(
      lines('- Grip the sleeve', '- Hip escape', '- Frame', '* * *', '+ 2 points', '• dot'),
    );
    expectSafe(input, result.text);
    expect(formatNotes('1. Choking arm side')).toBe('1. Choking arm side');
    expect(formatNotes('**bold** start')).toBe('**bold** start');
  });

  it('indents: a bullet takes two spaces a level, the depth the renderer reads', () => {
    const odd = lines('- Seatbelt', '   - Heavy hips: grip shoulders');
    expect(formatNotes(odd)).toBe(lines('- Seatbelt', '  - Heavy hips: grip shoulders'));
    expectSafe(odd, formatNotes(odd));
    const tabbed = lines('- Seatbelt', '\t- Heavy hips', '\t\t- deeper');
    expect(formatNotes(tabbed)).toBe(lines('- Seatbelt', '  - Heavy hips', '    - deeper'));
    expectSafe(tabbed, formatNotes(tabbed));
    // A note indented as a whole keeps its reading (and its indent).
    const whole = lines('  - a', '  - b');
    expect(formatNotes(whole)).toBe(whole);
  });

  it('indents the two readers order differently are left alone, as advice', () => {
    // The renderer counts a tab as two columns, the matcher as four.
    const input = lines('  - a', '    - b', '\t- c');
    const result = tidyNotes(input);
    expect(result.text).toBe(input);
    expect(rules(result.advice)).toContain('indent-ambiguous');
  });

  it('an advice excerpt never ends in half an emoji (B3 round 1)', () => {
    const long = `- ${'a'.repeat(46)}🥋${' word'.repeat(40)}`;
    const advice = tidyNotes(long).advice.find((f) => f.rule === 'long-step');
    expect(advice?.excerpt).toBe(`${'a'.repeat(46)}…`);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u.test(advice?.excerpt ?? '')).toBe(false);
  });

  it('the indent advice names the first uneven line and blames no tab that is not there (run 3)', () => {
    // It always said "Tabs and spaces mixed", with no line, while an odd
    // width or a no-break space (no tab at all) is refused too.
    const cases: [string, string][] = [
      [lines('- Step', '  - detail a', '   - detail b'), 'detail b'],
      [lines('- a', ' - b'), 'b'],
      [lines('- Underhook', '\u00a0\u00a0- get the whizzer'), 'get the whizzer'],
      [lines('  - a', '    - b', '\t- c'), 'c'],
      // The tab line comes first and the clean line clashes with it: the tab
      // line is named, not the clean one (round 1 of the mediums).
      [lines('- Get the underhook', '\t- Hip in', '    - Drive the knee'), 'Hip in'],
      [lines('- x', '\u00a0\u00a0- y', '  - z'), 'y'],
      // A tab label (never moved) before its tab bullet: the bullet is named,
      // the line the owner has to re-indent (round 2 of the mediums).
      [
        lines('- Get the underhook', '\tIf he whizzers:', '\t- Switch to dogfight'),
        'Switch to dogfight',
      ],
      // Two moved bullets whose indents swap order (3 → 2 and a tab, 4 → 2):
      // the earlier is named, as the rule says — the deeper one was (B3
      // review round 3, notesFormat.ts:308).
      [lines('- Get the underhook', '   - Hip in', '\t- Drive the knee'), 'Hip in'],
    ];
    for (const [note, words] of cases) {
      const advice = tidyNotes(note).advice.filter((f) => f.rule === 'indent-ambiguous');
      expect(advice, JSON.stringify(note)).toHaveLength(1);
      expect(advice[0]?.excerpt).toBe(words);
      const shown = adviceLine(advice[0] as Finding);
      expect(shown).not.toMatch(/mixed/u);
      expect(shown).toContain('a tab, an odd width or a no-break space');
      expect(shown.endsWith(`"${words}"`)).toBe(true);
    }
  });

  it('conditions get their bold: inline (a branch), a label item, a label line — deck-style lines', () => {
    const input = lines(
      'If he steps the leg to the outside:',
      '- Shoot the double (head on the inside) / push forward while lifting the far knee',
      '- If he grabs the wrist: circle the hand free → hook his heel and drive the forearm across his chest',
      '- Otherwise: lift the near leg and come up on the open side',
      '- When holding the belt:',
    );
    const result = tidyNotes(input);
    expect(result.text).toBe(
      lines(
        '**If he steps the leg to the outside:**',
        '- Shoot the double (head on the inside) / push forward while lifting the far knee',
        '- **If he grabs the wrist:** circle the hand free → hook his heel and drive the forearm across his chest',
        '- **Otherwise:** lift the near leg and come up on the open side',
        '- **When holding the belt:**',
      ),
    );
    expect(result.fixes.map((f) => f.line)).toEqual([1, 3, 4, 5]);
    expectSafe(input, result.text);
  });

  it("conditions stay as written past the matcher's reach, inside a step, or without a space after the colon", () => {
    const sixtyOne = `- If ${'x'.repeat(56)}: hip out`;
    expect(`If ${'x'.repeat(56)}`).toHaveLength(59);
    const label61 = `- If ${'x'.repeat(58)}: hip out`;
    expect(formatNotes(sixtyOne)).toBe(`- **If ${'x'.repeat(56)}:** hip out`);
    expect(formatNotes(label61)).toBe(label61);
    const line81 = `If ${'y'.repeat(78)}:`;
    expect(formatNotes(line81)).toBe(line81);
    for (const kept of [
      '- If it is 2:30 left go for the takedown',
      '- If stuck see https://example.com',
      '- If **he** posts: frame',
      lines('- Step', '  - If he posts: frame'),
      '- If he posts:frame',
    ]) {
      expect(formatNotes(kept), kept).toBe(kept);
    }
  });

  it("the guard exists for a reason: bolding past 60 characters would change the matcher's reading", () => {
    const plain =
      '- If the opponent manages to establish a deep underhook on the far side: hip out';
    const bolded =
      '- **If the opponent manages to establish a deep underhook on the far side:** hip out';
    expect(JSON.stringify(noteReadings(bolded))).not.toBe(JSON.stringify(noteReadings(plain)));
    expect(formatNotes(plain)).toBe(plain);
  });

  it('heading levels: # and ## inside notes become ###+, in order, with their blank line', () => {
    const input = lines('## Standing Approach', '- a', '## Kneeling Approach', '- b');
    const result = tidyNotes(input);
    expect(result.text).toBe(
      lines('### Standing Approach', '- a', '', '### Kneeling Approach', '- b'),
    );
    expectSafe(input, result.text);
    const nested = lines('# Passing', '- a', '### Knee cut', '- b');
    expect(formatNotes(nested)).toBe(lines('### Passing', '- a', '', '#### Knee cut', '- b'));
    expectSafe(nested, formatNotes(nested));
  });

  it('headings the matcher could read differently are left alone, as advice', () => {
    const indented = lines('- a', '  ## Detail', '- b');
    expect(formatNotes(indented)).toBe(indented);
    expect(rules(tidyNotes(indented).advice)).toContain('heading-ambiguous');
    const five = lines('# a', '## b', '### c', '#### d', '##### e');
    expect(rules(tidyNotes(five).advice)).toContain('heading-ambiguous');
  });

  it('never touches a --- rule or an *Added from…* line', () => {
    const input = lines('- a', '---  ', '*Added from inbox 2026-01-01*  ', '* b');
    expect(formatNotes(input)).toBe(
      lines('- a', '---  ', '*Added from inbox 2026-01-01*  ', '- b'),
    );
  });

  it('notes in the house format come back byte-identical, with no fix', () => {
    const tidy = lines(
      '### Setup',
      '- Knee in',
      '  - Elbow tight',
      '- **If he posts:** frame',
      '- **Otherwise:** come up',
    );
    const result = tidyNotes(tidy);
    expect(result.text).toBe(tidy);
    expect(result.fixes).toEqual([]);
  });
});

/** What the timeline draws: each section as "heading: n=step | note:… | fork:…". */
const drawn = (md: string): string[] =>
  layoutNotes(parseDecisionTree(md).blocks).sections.map((section) => {
    const heading =
      section.heading === null ? '(lead)' : section.heading.inlines.map((i) => i.text).join('');
    const items = section.items.map((item) =>
      item.kind === 'steps'
        ? item.steps.map((s) => `${s.n}=${s.block.inlines.map((i) => i.text).join('')}`).join(' | ')
        : item.kind === 'fork'
          ? `fork:${item.branches.map((b) => b.condition).join('/')}`
          : `note:${item.block.inlines.map((i) => i.text).join('')}`,
    );
    return `${heading}: ${items.join(' | ')}`;
  });

describe('review 1 (2026-10-29): the guards hold for every reader, not only the matcher', () => {
  it('M1: an INDENTED condition line stays as written — bolded, it would title the steps after it', () => {
    const note = lines(
      '- Get the underhook',
      '  If he whizzers:',
      '  - Switch to dogfight',
      '- Come up on a single',
    );
    expect(formatNotes(note)).toBe(note);
    expect(drawn(formatNotes(note))).toEqual(drawn(note));
    const tabbed = lines('- Get the underhook', '\tIf he whizzers:', '- Come up');
    expect(formatNotes(tabbed)).toBe(tabbed);
    // At the left edge it is a label, as before.
    expect(formatNotes('If he whizzers:\n- Switch')).toBe('**If he whizzers:**\n- Switch');
  });

  it('L4: a lone CR is left alone (the renderer and the deck check do not split on it); CRLF still goes', () => {
    const cr = '- grip the far sleeve\r- pull the collar tight\r- hip escape to the side';
    expect(formatNotes(cr)).toBe(cr);
    expect(drawn(formatNotes(cr))).toEqual(drawn(cr));
    const half = position('half_guard_bottom', 'Half Guard Bottom');
    const lf = '- grip the far sleeve\n- pull the collar tight\n- hip escape to the side';
    const a = card('aa', half.id, 'Shrimp Out', 'escape', null, null, cr);
    const b = card('bb', half.id, 'Knee Shield Recovery', 'escape', null, null, lf);
    expect(deckCandidatePairs([{ ...a, notes_md: formatNotes(cr) }, b], [half])).toEqual(
      deckCandidatePairs([a, b], [half]),
    );
    expect(formatNotes('- a\r\n- b')).toBe('- a\n- b');
  });

  it('L5: an indented "###" title that needs nothing is no advice', () => {
    const result = tidyNotes(lines('- a', '  ### Finish', '- b'));
    expect(result.advice.map((f) => f.rule)).not.toContain('heading-ambiguous');
    // An indented "##" that would need a promotion still is.
    expect(rules(tidyNotes(lines('- a', '  ## Finish', '- b')).advice)).toContain(
      'heading-ambiguous',
    );
  });

  it('L1: a condition padded with spaces is read in linear time', () => {
    for (let i = 0; i < 3; i += 1) formatNotes('- If he posts: frame');
    const started = performance.now();
    formatNotes(`- If he posts:${' '.repeat(16_000)}!`);
    expect(performance.now() - started).toBeLessThan(100);
  });

  it('a fix keeps its line once a blank line goes in before a section', () => {
    const result = tidyNotes(lines('- a', '## B', '- If x: y'));
    expect(result.text).toBe(lines('- a', '', '### B', '- **If x:** y'));
    expect(result.fixes).toEqual([
      { rule: 'bold-condition', line: 4 },
      { rule: 'heading-level', line: 3 },
      { rule: 'subhead-spacing', line: 3 },
    ]);
  });

  it('M4: the matcher is read only when a rule changes something, the input once', () => {
    let reads = 0;
    const reader = (notes: string, titles?: readonly string[]) => {
      reads += 1;
      return noteReadings(notes, titles);
    };
    const count = (md: string, titles: readonly string[] = []): number => {
      reads = 0;
      tidyNotes(md, { titles }, reader);
      return reads;
    };
    // Already in the house format: nothing to check.
    expect(count(lines('- Knee in', '- **If he posts:** frame'))).toBe(0);
    // One fix, no heading: the input and the output, once each.
    expect(count('- If he posts: frame')).toBe(2);
    // With a heading: the "every heading is a title" reading too.
    expect(count(lines('### Setup', '- If he posts: frame'))).toBe(4);
    // A heading that names the card: its own titled reading as well.
    expect(count(lines('### Setup', '- If he posts: frame'), ['Setup'])).toBe(6);
  });
});

describe('review 2 (2026-10-29): the last lows', () => {
  for (const sep of ['\u2028', '\u2029']) {
    it(`F1: a title line the matcher reads (here ending in U+${sep.charCodeAt(0).toString(16)}) is checked with its titled reading`, () => {
      const titles = ['Armbar'];
      const note = lines('# Guard', '- Break the grip', `  ## Armbar${sep}`, '- Pinch the knees');
      const result = tidyNotes(note, { titles });
      expect(JSON.stringify(noteReadings(result.text, titles))).toBe(
        JSON.stringify(noteReadings(note, titles)),
      );
      const capture = lines('# Guard', '- Break the grip', '- Pinch the knees');
      expect(novelNotes(capture, result.text, titles).novel).toBe(
        novelNotes(capture, note, titles).novel,
      );
    });
  }

  for (const md of ['- a\r\r\n- b', '- a\r \n- b', '- a\r\t\n- b', 'If he posts:\r\r\n- frame']) {
    it(`F2: ${JSON.stringify(md)} is tidied in one pass, no CRLF left`, () => {
      const once = tidyNotes(md);
      expect(once.text).not.toMatch(/\r\n/u);
      const twice = tidyNotes(once.text);
      expect(twice.text).toBe(once.text);
      expect(twice.fixes).toEqual([]);
    });
  }

  for (const md of [
    'If he posts\r- kimura:\n- frame',
    '- If he posts\r- x: y',
    '- If he posts\r- kimura:',
  ]) {
    it(`F3: a condition never takes its bold across a lone CR (${JSON.stringify(md)})`, () => {
      expect(formatNotes(md)).toBe(md);
    });
  }

  // Max review run 3 (notesFormat.ts:114): the condition's class stopped at
  // CR and LF only, so a U+2028 / U+2029 inside a condition got bolded, and
  // the renderer, whose bold and label patterns stop there, showed literal
  // asterisks.
  for (const sep of ['\u2028', '\u2029']) {
    for (const md of [
      `- If he posts${sep}far side: kimura`,
      `- If he posts${sep}far side:`,
      `If he posts${sep}far side:\n- frame`,
    ]) {
      it(`a condition never takes its bold across U+${sep.charCodeAt(0).toString(16)} (${JSON.stringify(md)})`, () => {
        // formatNotes is also what formats every structured capture (formatProposalNotes).
        expect(formatNotes(md)).toBe(md);
      });
    }
  }
});

describe('advice: what the tidy never fixes (the owner, or Fix with AI, does)', () => {
  it('a long step and a crowded one', () => {
    const long = `- ${'grip '.repeat(Math.ceil(LONG_STEP / 5) + 1).trim()}`;
    expect(rules(auditNotes(long))).toEqual(['long-step']);
    const crowded = '- Pull the sleeve. Step to the side. Kick the leg out.';
    expect(rules(auditNotes(crowded))).toEqual(['crowded-step']);
    expect(auditNotes('- Pull the sleeve. Then step out')).toEqual([]);
  });

  it('a long section, counted as the screens count it', () => {
    const steps = Array.from({ length: MAX_SECTION_STEPS + 1 }, (_, i) => `- step ${i + 1}`);
    const found = auditNotes(lines('### Drill', ...steps));
    expect(found).toEqual([{ rule: 'long-section', line: null, excerpt: 'Drill' }]);
    expect(auditNotes(lines('### Drill', ...steps.slice(1)))).toEqual([]);
  });

  it('nesting three deep, numbered lines (review cards only), a card with no steps', () => {
    expect(rules(auditNotes(lines('- a', '  - b', '    - c', '      - d')))).toEqual([
      'deep-nesting',
    ]);
    expect(rules(auditNotes('1. Choking side first'))).toEqual(['numbered-line']);
    expect(auditNotes('1. Choking side first', { reviewCard: false })).toEqual([]);
    const blank = tidyNotes('   ');
    expect(blank.text).toBe('');
    expect(rules(blank.advice)).toEqual(['no-steps']);
    expect(auditNotes('', { reviewCard: false })).toEqual([]);
  });

  it('advice carries the line and the start of its words', () => {
    const [finding] = auditNotes(lines('- short', '1. **Choking side first** — two-on-one'));
    expect(finding).toEqual({
      rule: 'numbered-line',
      line: 2,
      excerpt: 'Choking side first — two-on-one',
    });
  });
});

describe('auditDeck: every live review card', () => {
  const row = (id: string, notes: string, extra: Partial<AuditRow> = {}): AuditRow => ({
    id,
    name: id,
    position_id: 'half_guard',
    type: 'sweep',
    notes_md: notes,
    updated_at: '2026-10-28T10:00:00.000Z',
    deleted_at: null,
    ...extra,
  });

  it('lists the cards to tidy and the ones with advice; leaves out the rest', () => {
    const audit = auditDeck(
      [
        row('dogfight', '- If no grip on the far leg: drop the knee'),
        row('tidy', '- **If he posts:** frame'),
        row('empty', ''),
        row('page', '1. numbered', { type: 'reference' }),
        row('gone', '* x', { deleted_at: '2026-10-01T00:00:00.000Z' }),
        row('orphan', '* x', { position_id: 'deleted_position' }),
      ],
      new Set(['half_guard']),
    );
    expect(audit.checked).toBe(3);
    expect(audit.references).toBe(1);
    expect(audit.cards.map((card) => [card.id, card.tidy, rules(card.advice)])).toEqual([
      ['dogfight', '- **If no grip on the far leg:** drop the knee', []],
      ['empty', null, ['no-steps']],
    ]);
    expect(audit.cards[0]?.updated_at).toBe('2026-10-28T10:00:00.000Z');
  });
});

describe('formatProposalNotes: a structured capture in the house format (SPEC §6)', () => {
  it("tidies each entry's notes and nothing else", () => {
    const proposal: StructureProposal = {
      summary: 'One sweep',
      targets: [
        {
          positionId: 'half_guard_bottom',
          entries: [
            {
              action: 'new',
              name: 'Dogfight',
              notesMd: '* Drive into them\n- If no grip: drop the knee  ',
              metadata: { type: 'sweep', trigger: 'He drives in' },
              maybeSameAs: 'Underhook Reversal',
              reason: 'Same position',
            },
          ],
        },
      ],
    };
    const formatted = formatProposalNotes(proposal);
    expect(formatted.targets[0]?.entries[0]?.notesMd).toBe(
      '- Drive into them\n- **If no grip:** drop the knee',
    );
    // Everything but the notes is the model's own.
    expect({ ...formatted.targets[0]?.entries[0], notesMd: '' }).toEqual({
      ...proposal.targets[0]?.entries[0],
      notesMd: '',
    });
    expect(formatted.summary).toBe(proposal.summary);
    expect(formatted.targets[0]?.positionId).toBe('half_guard_bottom');
  });
});

describe('golden: a later formatter never reverses an earlier rule', () => {
  const golden = JSON.parse(
    readFileSync(join(ROOT, 'tests/fixtures/notes-format-golden.json'), 'utf8'),
  ) as { name: string; input: string; output: string }[];

  it.each(golden.map((g) => [g.name, g] as const))('%s', (_name, g) => {
    expect(formatNotes(g.input)).toBe(g.output);
    expect(formatNotes(g.output)).toBe(g.output);
    expectSafe(g.input, g.output);
  });
});

describe('bulletDepth (markdown.ts, exported for the formatter)', () => {
  it('two columns a level, a tab two columns', () => {
    expect(bulletDepth('- a')).toBe(0);
    expect(bulletDepth('  - a')).toBe(1);
    expect(bulletDepth('   - a')).toBe(1);
    expect(bulletDepth('\t- a')).toBe(1);
    expect(bulletDepth('\t  - a')).toBe(2);
  });
});

describe('adviceGroups: a card’s advice, each piece said once', () => {
  it('the steps it is about stand under it, in the notes’ order; the order of the advice is kept', () => {
    const found: Finding[] = [
      { rule: 'long-step', line: 1, excerpt: 'Frame' },
      { rule: 'heading-ambiguous', line: 2 },
      { rule: 'long-step', line: 3, excerpt: 'Hip out' },
      { rule: 'long-step', line: 4, excerpt: '' },
    ];
    const groups = adviceGroups(found);
    expect(groups.map((group) => group.excerpts)).toEqual([['Frame', 'Hip out'], []]);
    // The words are the command line's own, which quotes each step instead.
    expect(adviceLine(found[0] as Finding)).toBe(`${groups[0]?.words ?? ''} "Frame"`);
    expect(adviceLine(found[1] as Finding)).toBe(groups[1]?.words);
    expect(adviceGroups([])).toEqual([]);
  });
});

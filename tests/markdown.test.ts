/**
 * F1 tests — notes markdown + decision-tree parsing (SPEC §10).
 * Fixtures are written in the legacy notes files' dialect (the same
 * prefixes, labels and sections), with generic wording.
 */
import { describe, expect, it } from 'vitest';
import {
  BRANCH_RE,
  notesLines,
  parseDecisionTree,
  parseMarkdown,
  renderNotesText,
} from '../src/shared/markdown';
import type { DecisionBlock, NotesBlock, PlainBlock } from '../src/shared/markdown';

function text(block: NotesBlock): string {
  if (block.kind === 'decision') return block.condition;
  return block.inlines.map((inline) => inline.text).join('');
}

function isDecision(block: NotesBlock | undefined): block is DecisionBlock {
  return block?.kind === 'decision';
}

// A half-guard section in the legacy shape (## Underhook Reversal).
const HALF_GUARD_UNDERHOOK = [
  '- Climb to your side with the underhook and a far-side grip (pants)',
  '- Take underhook',
  '- Drive into them',
  '- **If no grip on the far leg:** drop the knee and run to the back',
  '- **Otherwise:** lift the near leg and come up on the open side',
].join('\n');

// Branch lines with the legacy prefixes (Goes / No / Run the).
const STANDING_BRANCHES = [
  '- **No pressure:** step to the outside (lead foot first) and change levels. Shoot, then finish to the side',
  '- **Goes to sprawl:** switch to a front headlock. HIPS LOW, ELBOWS TIGHT',
  '- **Run the corner:** turn → drop your hip, pull the leg across your knee, finish (hand on the heel then turn)',
].join('\n');

// A line with the OR prefix.
const SLX_OR_BRANCH =
  '- **OR** pull the sleeve across so he posts a hand on the mat (or sit up into him with an underhook and lift the hip) → switch to the far leg and off-balance';

describe('BRANCH_RE (verbatim legacy copy)', () => {
  it('matches a line for every legacy prefix', () => {
    for (const line of [
      '**If no grip on the far leg:** drop the knee and run to the back',
      '**Otherwise:** lift the near leg and come up on the open side',
      '**No pressure:** step to the outside',
      '**Goes to sprawl:** switch to a front headlock',
      '**Run the corner:** drop your hip',
      '**OR** pull the sleeve across so he posts',
      '**Feint:** step in and fake the shot',
      '**Straightens up:** lock hands behind the back', // Straighten prefix
      '**From guard:** armbar',
      '**Escape the collar tie:** head inside position',
      '**Pulls the arm out** (to stop the choke): kimura', // `(` tail
      '**Removes the grip:** omoplata',
    ]) {
      expect(line).toMatch(BRANCH_RE);
    }
  });

  it('is case-insensitive (legacy /i flag)', () => {
    expect('**if he posts:** attack').toMatch(BRANCH_RE);
  });

  it('does NOT match bold bullets outside the legacy prefix list', () => {
    expect('**Best:** sit to the hip and come up on a single').not.toMatch(BRANCH_RE);
    expect('**Sweep** directly to mount').not.toMatch(BRANCH_RE);
    // Unbolded conditionals are NOT branches (a dogfight section relies on this).
    expect('If no grip on the far leg: drop the knee and run to the back').not.toMatch(BRANCH_RE);
  });
});

describe('parseDecisionTree', () => {
  it('parses a half-guard Underhook Reversal section', () => {
    const ast = parseDecisionTree(HALF_GUARD_UNDERHOOK);
    expect(ast.blocks.map((block) => block.kind)).toEqual([
      'bullet',
      'bullet',
      'bullet',
      'decision',
      'decision',
    ]);
    const first = ast.blocks[3];
    const second = ast.blocks[4];
    if (!isDecision(first) || !isDecision(second)) throw new Error('expected decisions');
    // Legacy renderBranch keeps the colon inside the bold condition.
    expect(first.condition).toBe('If no grip on the far leg:');
    expect(first.response.map((inline) => inline.text).join('')).toBe(
      'drop the knee and run to the back',
    );
    expect(second.condition).toBe('Otherwise:');
  });

  it('parses the Goes/No/Run-the branches', () => {
    const ast = parseDecisionTree(STANDING_BRANCHES);
    expect(ast.blocks.every((block) => block.kind === 'decision')).toBe(true);
    expect(ast.blocks.map((block) => text(block))).toEqual([
      'No pressure:',
      'Goes to sprawl:',
      'Run the corner:',
    ]);
  });

  it('parses an **OR** branch', () => {
    const ast = parseDecisionTree(SLX_OR_BRANCH);
    const block = ast.blocks[0];
    if (!isDecision(block)) throw new Error('expected a decision');
    expect(block.condition).toBe('OR');
    expect(block.response[0]?.text.startsWith('pull the sleeve')).toBe(true);
  });

  it('renders standalone **Label:** lines as tree-labels', () => {
    const ast = parseDecisionTree('**Wrap to take the back off the americana:**');
    expect(ast.blocks).toEqual([
      {
        kind: 'label',
        depth: 0,
        inlines: [{ kind: 'text', text: 'Wrap to take the back off the americana' }],
      },
    ]);
  });

  it('skips --- rules and *Added from …* provenance lines', () => {
    const ast = parseDecisionTree(
      ['- Take underhook', '---', '*Added from notes/inbox/2026-01-03.md*', 'Stay heavy'].join(
        '\n',
      ),
    );
    expect(ast.blocks.map((block) => [block.kind, text(block)])).toEqual([
      ['bullet', 'Take underhook'],
      ['paragraph', 'Stay heavy'],
    ]);
  });

  it('a line that only starts with --- is words, shown like any line (max review run 3)', () => {
    // The duplicate check reads "--->" as content (dedup RULE_RE); the
    // renderer used to skip every line starting with "---", so these words
    // counted in merges and Inbox checks but showed on no screen.
    const ast = parseDecisionTree(
      [
        '- Shoot the double',
        '---> run the pipe to side control',
        '- Cut the angle',
        '--- Option B ---',
        '----',
        '  ---  ',
      ].join('\n'),
    );
    expect(ast.blocks.map((block) => [block.kind, text(block)])).toEqual([
      ['bullet', 'Shoot the double'],
      ['paragraph', '---> run the pipe to side control'],
      ['bullet', 'Cut the angle'],
      ['paragraph', '--- Option B ---'],
    ]);
  });

  it("a branch's answer runs past a lone CR or a U+2028 / U+2029 in its line (run 3)", () => {
    for (const sep of ['\u2028', '\u2029', '\r']) {
      const ast = parseDecisionTree(
        `- **If he posts:** frame${sep}then hip escape to the far side`,
      );
      const branch = ast.blocks[0] as DecisionBlock;
      expect(branch.kind).toBe('decision');
      expect(branch.condition).toBe('If he posts:');
      const answer = branch.response.map((inline) => inline.text).join('');
      expect(answer, JSON.stringify(sep)).toBe(`frame${sep}then hip escape to the far side`);
    }
  });

  it('nests indented bullets under a branch as children', () => {
    const ast = parseDecisionTree(
      [
        '- **If he posts:** attack the arm',
        '  - **When collar is deep:** loop choke',
        '  - keep your grips',
        '- Reset to closed guard',
      ].join('\n'),
    );
    expect(ast.blocks).toHaveLength(2);
    const decision = ast.blocks[0];
    if (!isDecision(decision)) throw new Error('expected a decision');
    expect(decision.children).toHaveLength(2);
    expect(decision.children[0]?.kind).toBe('decision');
    expect(decision.children[1]?.kind).toBe('bullet');
    expect(ast.blocks[1]?.kind).toBe('bullet');
  });

  it('parses H3+ subheads', () => {
    const ast = parseDecisionTree('### Basic Version\n- Push far leg');
    expect(ast.blocks[0]).toEqual({
      kind: 'subhead',
      depth: 0,
      inlines: [{ kind: 'text', text: 'Basic Version' }],
    });
  });
});

describe('parseMarkdown (plain mode)', () => {
  it('keeps branch-looking bullets as plain bullets', () => {
    const ast = parseMarkdown(HALF_GUARD_UNDERHOOK);
    expect(ast.blocks.every((block) => block.kind === 'bullet')).toBe(true);
  });

  it('parses bold / italic / code inlines', () => {
    const ast = parseMarkdown('Keep **heavy** hips with *steady* pressure on `underhook`');
    const paragraph = ast.blocks[0] as PlainBlock;
    expect(paragraph.inlines).toEqual([
      { kind: 'text', text: 'Keep ' },
      { kind: 'bold', text: 'heavy' },
      { kind: 'text', text: ' hips with ' },
      { kind: 'italic', text: 'steady' },
      { kind: 'text', text: ' pressure on ' },
      { kind: 'code', text: 'underhook' },
    ]);
  });

  it('tracks nested bullet depth', () => {
    const ast = parseMarkdown('- Top level\n  - Nested child');
    expect(ast.blocks.map((block) => (block as PlainBlock).depth)).toEqual([0, 1]);
  });
});

describe('notesLines: what notes say, line by line (the search reads them)', () => {
  it('no bullets, stars, hashes or empty lines; an indented line as its own', () => {
    expect(
      notesLines(
        [
          '### Underhook Pass',
          '',
          '**Initial grip:**',
          '- **If he posts:** attack the arm',
          '  - keep your grips',
          '',
          'Then settle.',
        ].join('\n'),
      ),
    ).toEqual([
      'Underhook Pass',
      'Initial grip:',
      'If he posts: attack the arm',
      'keep your grips',
      'Then settle.',
    ]);
  });

  it('no notes, no lines', () => {
    expect(notesLines('')).toEqual([]);
    expect(notesLines('\n  \n')).toEqual([]);
  });

  it('a dash inside a line is the line’s own', () => {
    expect(notesLines('- Knee - then hip')).toEqual(['Knee - then hip']);
  });
});

describe('renderNotesText', () => {
  it('renders a readable plain-text preview with stripped markers', () => {
    const rendered = renderNotesText(parseDecisionTree(HALF_GUARD_UNDERHOOK));
    expect(rendered).toBe(
      [
        '- Climb to your side with the underhook and a far-side grip (pants)',
        '- Take underhook',
        '- Drive into them',
        '- If no grip on the far leg: drop the knee and run to the back',
        '- Otherwise: lift the near leg and come up on the open side',
      ].join('\n'),
    );
  });

  it('indents decision children and renders labels with a colon', () => {
    const rendered = renderNotesText(
      parseDecisionTree(
        ['**Initial grip:**', '- **If he posts:** attack the arm', '  - keep your grips'].join(
          '\n',
        ),
      ),
    );
    expect(rendered).toBe(
      ['Initial grip:', '- If he posts: attack the arm', '  - keep your grips'].join('\n'),
    );
  });
});

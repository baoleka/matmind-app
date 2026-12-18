/**
 * Tiny markdown parser + decision-tree parser for the notes dialect
 * (SPEC §10). No external markdown dependency.
 *
 * Dialect (see legacy ~/bjj-study-tools/tools/build.py
 * `_js_utils()` → notesToHtml): paragraphs, bullets (nested by indentation),
 * bold / italic / inline code, `###`+ subheads. `---` rules (a line of
 * dashes only) and `*Added from …*` provenance lines are skipped — the one
 * reading the duplicate check and the formatter share (`isSkippedLine`).
 * Legacy skipped every line STARTING with `---`, so "---> run the pipe"
 * was hidden on every screen while the duplicate check counted its words.
 *
 * Decision-tree mode additionally:
 * - detects branch bullets via BRANCH_RE (copied VERBATIM from legacy
 *   `_js_utils()` — do not edit the prefix list);
 * - renders standalone `**Label:**` lines as tree-labels (legacy behavior);
 * - nests bullets indented under a branch as its `children`.
 */

export interface MarkdownInline {
  kind: 'text' | 'bold' | 'italic' | 'code';
  text: string;
}

export interface PlainBlock {
  kind: 'paragraph' | 'bullet' | 'subhead' | 'label';
  depth: number;
  inlines: MarkdownInline[];
}

export interface DecisionBlock {
  kind: 'decision';
  condition: string;
  response: MarkdownInline[];
  children: NotesBlock[];
}

export type NotesBlock = PlainBlock | DecisionBlock;

export interface NotesAst {
  blocks: NotesBlock[];
}

/**
 * VERBATIM copy of the legacy branch regex from build.py `_js_utils()`:
 *
 *     const BRANCH_RE = /^\*\*(?:If|When|Against|Otherwise|OR|No |From |Escape |Straighten|Goes |Pulls |Removes |Fails|Peak|Run the|Feint)[^*]*\*\*[:(\s]/i;
 */
export const BRANCH_RE =
  /^\*\*(?:If|When|Against|Otherwise|OR|No |From |Escape |Straighten|Goes |Pulls |Removes |Fails|Peak|Run the|Feint)[^*]*\*\*[:(\s]/i;

/**
 * Legacy renderBranch split: condition = bold text (colon kept), rest =
 * response — all of it: `s`, so a lone CR or a U+2028 / U+2029 inside the
 * line (a paste; only LF splits lines) no longer ends the answer, whose rest
 * was shown nowhere.
 */
const BRANCH_SPLIT_RE = /^\*\*(.+?)\*\*[:\s]*(.*)/s;

/** A horizontal rule: dashes only. "--->" and "--- Option B ---" are words. */
export const RULE_RE = /^-{3,}$/u;

/**
 * A line every reader skips (`trimmed`: the line without its outer
 * whitespace): a rule or an `*Added from …*` provenance line. The renderer,
 * the duplicate check (dedup.ts) and the formatter (notesFormat.ts) all read
 * it here, so a line is content to all three or to none — one exception: the
 * duplicate check also splits lines at a lone CR, the renderer and the
 * formatter at LF only (a lone CR stays, §10), so "---\rrun the pipe" is one
 * paragraph on screen and a rule plus a line to the check.
 */
export function isSkippedLine(trimmed: string): boolean {
  return RULE_RE.test(trimmed) || trimmed.startsWith('*Added from');
}

/** Legacy standalone tree-label: a line that is exactly `**Label:**`. */
const LABEL_RE = /^\*\*(.+?):\*\*\s*$/;

const SUBHEAD_RE = /^#{3,6}\s+(.*)$/;

const INLINE_RE = /\*\*(.+?)\*\*|`(.+?)`|\*(.+?)\*/g;

function parseInlines(text: string): MarkdownInline[] {
  const inlines: MarkdownInline[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE_RE)) {
    const index = match.index ?? 0;
    if (index > last) inlines.push({ kind: 'text', text: text.slice(last, index) });
    if (match[1] !== undefined) inlines.push({ kind: 'bold', text: match[1] });
    else if (match[2] !== undefined) inlines.push({ kind: 'code', text: match[2] });
    else if (match[3] !== undefined) inlines.push({ kind: 'italic', text: match[3] });
    last = index + match[0].length;
  }
  if (last < text.length) inlines.push({ kind: 'text', text: text.slice(last) });
  return inlines;
}

/**
 * A bullet's nesting depth as the renderer reads it: its indent in columns
 * (a tab counts two), two columns a level. Exported for the notes formatter
 * (notesFormat.ts), which rewrites indents to exactly this reading.
 */
export function bulletDepth(rawLine: string): number {
  const indent = /^[\t ]*/.exec(rawLine)?.[0] ?? '';
  return Math.floor(indent.replaceAll('\t', '  ').length / 2);
}

interface OpenBranch {
  depth: number;
  children: NotesBlock[];
}

function parse(notesMd: string, detectDecisions: boolean): NotesAst {
  const blocks: NotesBlock[] = [];
  // Stack of open decision branches; bullets indented deeper than a branch
  // become its children.
  const stack: OpenBranch[] = [];

  const containerFor = (depth: number): NotesBlock[] => {
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top !== undefined && top.depth < depth) return top.children;
      stack.pop();
    }
    return blocks;
  };

  for (const rawLine of notesMd.split('\n')) {
    const trimmed = rawLine.trim();

    if (trimmed === '') {
      stack.length = 0;
      continue;
    }
    // Skip horizontal rules and provenance lines (legacy notesToHtml).
    if (isSkippedLine(trimmed)) continue;

    const subhead = SUBHEAD_RE.exec(trimmed);
    if (subhead !== null) {
      stack.length = 0;
      blocks.push({ kind: 'subhead', depth: 0, inlines: parseInlines(subhead[1] ?? '') });
      continue;
    }

    if (trimmed.startsWith('- ')) {
      const depth = bulletDepth(rawLine);
      const itemText = trimmed.slice(2);
      const container = containerFor(depth);

      if (detectDecisions && BRANCH_RE.test(itemText)) {
        const split = BRANCH_SPLIT_RE.exec(itemText);
        if (split !== null) {
          const decision: DecisionBlock = {
            kind: 'decision',
            condition: split[1] ?? '',
            response: parseInlines(split[2] ?? ''),
            children: [],
          };
          container.push(decision);
          stack.push({ depth, children: decision.children });
          continue;
        }
      }

      container.push({ kind: 'bullet', depth, inlines: parseInlines(itemText) });
      continue;
    }

    stack.length = 0;

    if (detectDecisions) {
      const label = LABEL_RE.exec(trimmed);
      if (label !== null) {
        blocks.push({ kind: 'label', depth: 0, inlines: [{ kind: 'text', text: label[1] ?? '' }] });
        continue;
      }
    }

    blocks.push({ kind: 'paragraph', depth: 0, inlines: parseInlines(trimmed) });
  }

  return { blocks };
}

/** Plain parse — bullets stay bullets, no decision detection. */
export function parseMarkdown(notesMd: string): NotesAst {
  return parse(notesMd, false);
}

/** Parse with legacy decision-tree detection (BRANCH_RE + `**Label:**`). */
export function parseDecisionTree(notesMd: string): NotesAst {
  return parse(notesMd, true);
}

function inlineText(inlines: readonly MarkdownInline[]): string {
  return inlines.map((inline) => inline.text).join('');
}

/**
 * What notes say, line by line, without the dialect's markers: no bullets, no
 * stars, no hashes. The search reads notes (and a concept's definition) so.
 */
export function notesLines(notesMd: string): string[] {
  return renderNotesText(parseMarkdown(notesMd))
    .split('\n')
    .map((line) => line.replace(/^\s*- /u, '').trim())
    .filter((line) => line !== '');
}

/**
 * String renderer for previews (the React renderer lives with F6b).
 * Inline markers are stripped; structure is conveyed with indentation.
 */
export function renderNotesText(ast: NotesAst): string {
  const lines: string[] = [];

  const walk = (block: NotesBlock, level: number): void => {
    if (block.kind === 'decision') {
      const response = inlineText(block.response);
      const head = `${'  '.repeat(level)}- ${block.condition}`;
      lines.push(response === '' ? head : `${head} ${response}`);
      for (const child of block.children) walk(child, level + 1);
      return;
    }
    const text = inlineText(block.inlines);
    switch (block.kind) {
      case 'subhead':
        lines.push(text);
        break;
      case 'label':
        lines.push(`${text}:`);
        break;
      case 'bullet':
        lines.push(`${'  '.repeat(Math.max(level, block.depth))}- ${text}`);
        break;
      default:
        lines.push(text);
    }
  };

  for (const block of ast.blocks) walk(block, 0);
  return lines.join('\n');
}

/**
 * The notes house format (SPEC §10): how a card's steps are written so every
 * screen draws them as the timeline (DecisionTree over notesLayout.ts) — and
 * the audit that says which cards are not written that way yet.
 *
 * LAYOUT ONLY (owner decision 2026-10-28; SPEC §6 "structure, don't
 * rewrite"): the formatter changes line endings, trailing spaces, blank
 * lines, bullet markers, bullet indents, the bold on a condition and heading
 * levels. It never changes a word, a letter's case, the order of lines, a
 * line's nesting, a `---` rule or an `*Added from…*` line.
 *
 * And it never changes how the duplicate checker reads a card: each group of
 * rules is kept only when `noteReadings` (dedup.ts) reads the result exactly
 * as it read the input — so a tidied card is still "the same card" to the
 * matcher (`novelNotes`: Inbox captures, merges). A group that would change
 * the reading is left out, and the audit says so (`kept-as-is`), never
 * guesses. The Inbox's `keepsEveryLine` and the deck check's notes coverage
 * read lines their own way (as written, LF only), and the net does not cover
 * them: the rules keep them by what those readers fold — the coverage's
 * `normalizeNoteLine` folds markers, bold and `#`; `keepsEveryLine` compares
 * trimmed lines, or both notes tidied. Tested for a lone CR (the coverage,
 * tests/notes-format.test.ts) and a bolded condition (`keepsEveryLine`,
 * tests/f8-inbox-dedup.test.ts) only.
 *
 * Fix rules, in order:
 * - line-endings: CRLF (and any CRs before an LF) → LF; a lone CR stays — the
 *   renderer and the deck check do not read it as a line break;
 * - trailing-space: spaces and tabs at a line's end;
 * - blank-lines: none at the start or the end, never two in a row;
 * - list-marker: `* item` and `-  item` → `- item` (a line with words: never
 *   `* * *`; `+`, `•` and `1.` are left alone — `1.` is advice);
 * - indent: a bullet's indent → two spaces a level, exactly the depth the
 *   renderer reads, only when the matcher's indent order stays the same
 *   (else advice `indent-ambiguous`);
 * - bold-condition: a top-level `- If|When|Against|Otherwise …: answer`
 *   → `- **If …:** answer` (it then renders as a branch), a label item
 *   `- If …:` and a label line `If …:` likewise; within the matcher's own
 *   reach (60 characters before the colon on an item, 80 on a label line);
 * - heading-level: `#` / `##` inside notes (shown as text) → `###`+, the
 *   levels kept in order, when every heading starts the line and there are
 *   at most four levels (else advice `heading-ambiguous`);
 * - subhead-spacing: a blank line before a `### subhead` (the parser opens a
 *   section there anyway) — last, so a promoted heading gets one too.
 *
 * Advice (never fixed by the tidy: the owner edits by hand, or Library →
 * Check formatting → Fix with AI applies it under the word rule, notesFix.ts):
 * a long step (over 160 characters), a crowded step (three sentences or
 * more), a long section (more than 7 steps — `layoutNotes`, the screens' own
 * reading), nesting three levels deep, numbered `1.` lines (shown as text:
 * write `- ` and the app numbers them), a review card with empty notes
 * (`no-steps`: notes that lay out with no step — prose only, a lone fork —
 * get no advice).
 *
 * Pure: no IO. The Worker formats every structured capture with it
 * (`formatProposalNotes`), the Library's "Check formatting" and
 * `npm run notes:audit` audit the deck with it (`auditDeck`).
 */
import { headUnits } from './clip';
import { nameKey, noteReadings, titleHeadingNames } from './dedup';
import { BRANCH_RE, bulletDepth, isSkippedLine, parseDecisionTree } from './markdown';
import { headingText, layoutNotes } from './notesLayout';
import { countNoun } from './plural';
import { isReference } from './reviewCard';
import type { StructureProposal, TechniqueRow } from './types';

export type FixRule =
  | 'line-endings'
  | 'trailing-space'
  | 'blank-lines'
  | 'subhead-spacing'
  | 'list-marker'
  | 'indent'
  | 'bold-condition'
  | 'heading-level';

export type AdviceRule =
  | 'long-step'
  | 'crowded-step'
  | 'long-section'
  | 'deep-nesting'
  | 'numbered-line'
  | 'no-steps'
  | 'indent-ambiguous'
  | 'heading-ambiguous'
  | 'kept-as-is';

export interface Finding {
  rule: FixRule | AdviceRule;
  /** 1-based line in the tidied text; null when the finding is about the whole note. */
  line: number | null;
  /** The start of the line or section it is about (plain words), for a list. */
  excerpt?: string;
  /** `kept-as-is`: the fix that was left out to keep the matcher's reading. */
  detail?: FixRule;
}

export interface TidyResult {
  /** The notes in the house format (the input when nothing changes). */
  text: string;
  fixes: Finding[];
  advice: Finding[];
}

export interface TidyOptions {
  /** A review card (not a reference page): numbered lines and empty notes are advice. */
  reviewCard?: boolean;
  /** Names the matcher may read as the note's title (the card's own name). */
  titles?: readonly string[];
}

/** A step longer than this (plain characters) is advice. */
export const LONG_STEP = 160;
/** A section with more numbered steps than this is advice. */
export const MAX_SECTION_STEPS = 7;
/** Bullets this deep or deeper are advice. */
export const DEEP_NESTING = 3;

/** The matcher reads "If X: y" as a label and its answer up to here (dedup `inlineLabel`). */
const INLINE_LABEL_MAX = 60;
/** …and a whole line "If X:" as a label up to here (dedup LABEL_LINE_RE). */
const LABEL_LINE_MAX = 80;

// Never across a CR, U+2028 or U+2029: the renderer's bold and label
// patterns stop there, so a bold that spanned one would show its asterisks.
const CONDITION = '(?:if|when|against|otherwise)\\b[^:*`\\r\\n\\u2028\\u2029]*';
/**
 * "- If X: y" — a top-level bullet whose words start with a condition and a
 * colon (the answer is checked for words apart: one pass, no backtracking).
 */
const INLINE_CONDITION_RE = new RegExp(`^- (${CONDITION}):(\\s+\\S.*)$`, 'iu');
/** "- If X:" — a label item. */
const ITEM_CONDITION_RE = new RegExp(`^- (${CONDITION}):\\s*$`, 'iu');
/**
 * "If X:" — a label line, at the left edge only: indented, the renderer reads
 * a bold line as a section title, which would take the steps after it.
 */
const LINE_CONDITION_RE = new RegExp(`^(${CONDITION}):\\s*$`, 'iu');
/** "* item" / "-   item": a bullet marker to write as "- " (the rest checked for words). */
const MARKER_RE = /^(\s*)(?:\*[ \t]+|-[ \t]{2,}|-\t[ \t]*)(\S.*)$/u;
const HEADING_RE = /^(\s*)(#{1,6})(\s+\S[^\n]*)$/u;
const SUBHEAD_RE = /^#{3,6}\s+\S/u;
const NUMBERED_RE = /^\s*\d+[.)]\s+\S/u;
const WORDS_RE = /[\p{L}\p{N}]/u;
/** A sentence break: an end mark, then a capital. */
const SENTENCE_BREAK_RE = /[.!?](?=\s+\p{Lu})/gu;

/** A `---` rule or an `*Added from…*` line: never touched (both readers skip it). */
function isSkipLine(line: string): boolean {
  return isSkippedLine(line.trim());
}

const isBlank = (line: string): boolean => line.trim() === '';

/** A line's words without markup: markers, bold, code and emphasis marks gone. */
function plainWords(line: string): string {
  return line
    .trim()
    .replace(/^(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+)/u, '')
    .replace(/\*\*|`|(?<!\w)\*|\*(?!\w)/gu, '')
    .trim();
}

function excerptOf(text: string): string {
  // Never half a surrogate pair: a cut one shows as "�" (clip.ts; a
  // skin-tone or ZWJ emoji can still lose its tail).
  return text.length <= 48 ? text : `${headUnits(text, 47).trimEnd()}…`;
}

/**
 * The headings' words as the matcher's title test reads them (dedup
 * `titleHeadingNames`): every heading as a possible title, the safety net's
 * second reading — the matcher's own test, so the lazy check below can never
 * skip a titled reading the matcher would make.
 */
function headingNames(text: string): string[] {
  return titleHeadingNames(text);
}

/** How the matcher reads a note (`noteReadings`); tests pass a counting one. */
export type NoteReader = (notes: string, titles?: readonly string[]) => unknown;

/** A heading of the note names one of `titles` (only then does a titled reading differ). */
function namesATitle(text: string, titleKeys: ReadonlySet<string>): boolean {
  return titleKeys.size > 0 && headingNames(text).some((name) => titleKeys.has(nameKey(name)));
}

/**
 * The safety net: whether `output` reads as `input` to the matcher — without
 * titles, with the card's name and with every heading as a title. Read
 * lazily (a titled reading only when a heading names a title, the headings'
 * only when there is a heading) and memoised by text: the input is read
 * once however many rule groups are checked against it.
 */
function readingCheck(titles: readonly string[], read: NoteReader) {
  const titleKeys = new Set(titles.map(nameKey).filter((key) => key !== ''));
  const memo = new Map<string, string>();
  const reading = (text: string, variant: 'plain' | 'titles' | 'headings'): string => {
    const key = `${variant}\u0000${text}`;
    let value = memo.get(key);
    if (value === undefined) {
      const names = variant === 'plain' ? [] : variant === 'titles' ? titles : headingNames(text);
      value = JSON.stringify(read(text, names));
      memo.set(key, value);
    }
    return value;
  };
  return (input: string, output: string): boolean => {
    if (reading(output, 'plain') !== reading(input, 'plain')) return false;
    if (namesATitle(input, titleKeys) || namesATitle(output, titleKeys)) {
      if (reading(output, 'titles') !== reading(input, 'titles')) return false;
    }
    if (headingNames(input).length > 0 || headingNames(output).length > 0) {
      if (reading(output, 'headings') !== reading(input, 'headings')) return false;
    }
    return true;
  };
}

interface Pass {
  lines: string[];
  /** 0-based indexes of the lines it changed (in its own output). */
  changed: number[];
  /** Where each input line went, when the pass inserts lines (the earlier fixes follow). */
  moved?: readonly number[];
}

/** A pass that could not be sure, and the line (0-based, in its input) it stopped at. */
interface Unsure {
  unsureAt: number;
}

/**
 * A line without its trailing spaces and tabs — a scan from the end, not
 * `/[ \t]+$/`, which restarts at every space of a long run that is not the
 * line's end (quadratic on a padded line).
 */
function trimEndSpaces(line: string): string {
  let end = line.length;
  // A CR at a line's end goes too: both readers ignore it there, and left
  // before the LF it would make a CRLF the next tidy changes again.
  while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t' || line[end - 1] === '\r')) {
    end -= 1;
  }
  return line.slice(0, end);
}

/** B: trailing spaces and tabs. */
function trailingSpaces(lines: readonly string[]): Pass {
  const changed: number[] = [];
  const out = lines.map((line, i) => {
    if (isSkipLine(line)) return line;
    const next = trimEndSpaces(line);
    if (next !== line) changed.push(i);
    return next;
  });
  return { lines: out, changed };
}

/** C: no blank line at the start or the end, never two in a row. */
function blankLines(lines: readonly string[]): Pass {
  const out: string[] = [];
  for (const line of lines) {
    if (isBlank(line) && (out.length === 0 || isBlank(out[out.length - 1] ?? ''))) continue;
    out.push(isBlank(line) ? '' : line);
  }
  while (out.length > 0 && isBlank(out[out.length - 1] ?? '')) out.pop();
  const same = out.length === lines.length && out.every((line, i) => line === lines[i]);
  return { lines: out, changed: same ? [] : [0] };
}

/** D: a blank line before a `### subhead` that follows a line. */
function subheadSpacing(lines: readonly string[]): Pass {
  const out: string[] = [];
  const changed: number[] = [];
  const moved: number[] = [];
  lines.forEach((line, i) => {
    if (i > 0 && SUBHEAD_RE.test(line) && !isBlank(lines[i - 1] ?? '')) {
      out.push('');
      changed.push(out.length);
    }
    moved.push(out.length);
    out.push(line);
  });
  return { lines: out, changed, moved };
}

/** E: "* item" / "-   item" → "- item" (a line with words). */
function listMarkers(lines: readonly string[]): Pass {
  const changed: number[] = [];
  const out = lines.map((line, i) => {
    if (isSkipLine(line)) return line;
    const m = MARKER_RE.exec(line);
    if (m === null || !WORDS_RE.test(m[2] ?? '')) return line;
    changed.push(i);
    return `${m[1] ?? ''}- ${m[2] ?? ''}`;
  });
  return { lines: out, changed };
}

/** The matcher's indent of a line: its leading columns, a tab four (dedup `indentOf`). */
function matcherIndent(line: string): number {
  return (/^\s*/u.exec(line.replace(/\t/gu, '    '))?.[0] ?? '').length;
}

/**
 * F: a bullet's indent → two spaces a level (the renderer's depth). Unsure
 * when the matcher would order the note's indents differently afterwards:
 * the two read an indent differently — a tab (2 columns to the renderer, 4
 * to the matcher), an odd width (one column is no level to the renderer, a
 * child to the matcher), a no-break space (no indent to the renderer). The
 * line returned is the culprit of the two whose indents clash: the bullet
 * this pass would MOVE (the earlier of the two when both would). A clean
 * line used to be named for the tab line before it (round 1 of the mediums,
 * notesFormat.ts:323), and then a label or a paragraph, which no rule ever
 * moves, for the tab bullet under it (round 2): fixing the named line never
 * cleared the advice.
 */
function bulletIndents(lines: readonly string[]): Pass | Unsure {
  const changed: number[] = [];
  const out = lines.map((line, i) => {
    if (isSkipLine(line) || !line.trimStart().startsWith('- ')) return line;
    const next = `${'  '.repeat(bulletDepth(line))}${line.trimStart()}`;
    if (next !== line) changed.push(i);
    return next;
  });
  if (changed.length === 0) return { lines: out, changed };
  // The old → new indent map over every line the matcher reads must keep
  // the order: one new indent per old one, strictly increasing.
  const map = new Map<number, number>();
  const firstAt = new Map<number, number>();
  // Of two clashing lines, `a` unless only `b` is one this pass moves.
  const moved = (i: number): boolean => out[i] !== lines[i];
  const culprit = (a: number, b: number): number => (!moved(a) && moved(b) ? b : a);
  for (let i = 0; i < lines.length; i += 1) {
    const before = lines[i] ?? '';
    if (isBlank(before) || isSkipLine(before)) continue;
    const from = matcherIndent(before);
    const to = matcherIndent(out[i] ?? '');
    if ((map.get(from) ?? to) !== to) return { unsureAt: culprit(firstAt.get(from) ?? i, i) };
    if (!firstAt.has(from)) firstAt.set(from, i);
    map.set(from, to);
  }
  const pairs = [...map.entries()].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < pairs.length; i += 1) {
    const pair = pairs[i];
    const previous = pairs[i - 1];
    if (pair !== undefined && pair[1] <= (previous?.[1] ?? 0)) {
      // In note order: the earlier of two moved lines, as for a shared indent
      // above (it named the deeper one: B3 review round 3, notesFormat.ts:308).
      const deeper = firstAt.get(pair[0]) ?? 0;
      const shallower = firstAt.get(previous?.[0] ?? -1) ?? deeper;
      return { unsureAt: culprit(Math.min(deeper, shallower), Math.max(deeper, shallower)) };
    }
  }
  return { lines: out, changed };
}

/** G / G′ / H: the bold on a condition, within the matcher's reach. */
function boldConditions(lines: readonly string[]): Pass {
  const changed: number[] = [];
  const out = lines.map((line, i) => {
    if (isSkipLine(line)) return line;
    if (line.trimStart().startsWith('- ')) {
      if (bulletDepth(line) !== 0) return line;
      const lead = /^\s*/u.exec(line)?.[0] ?? '';
      const item = line.slice(lead.length);
      const inline = INLINE_CONDITION_RE.exec(item);
      if (
        inline !== null &&
        (inline[1] ?? '').length <= INLINE_LABEL_MAX &&
        WORDS_RE.test(inline[2] ?? '')
      ) {
        changed.push(i);
        return `${lead}- **${(inline[1] ?? '').trimEnd()}:**${inline[2] ?? ''}`;
      }
      const label = ITEM_CONDITION_RE.exec(item);
      if (label !== null && (label[1] ?? '').length <= INLINE_LABEL_MAX) {
        changed.push(i);
        return `${lead}- **${(label[1] ?? '').trimEnd()}:**`;
      }
      return line;
    }
    const whole = LINE_CONDITION_RE.exec(line);
    if (whole !== null && (whole[1] ?? '').length <= LABEL_LINE_MAX) {
      changed.push(i);
      return `**${(whole[1] ?? '').trimEnd()}:**`;
    }
    return line;
  });
  return { lines: out, changed };
}

/**
 * I: `#` / `##` → `###`+, the note's heading levels mapped in order onto
 * 3–6. Nothing to do when every heading is a subhead already; null when a
 * promotion is needed but a heading is indented or there are more than four
 * levels.
 */
function headingLevels(lines: readonly string[]): Pass | null {
  const levels = new Set<number>();
  let indented = false;
  for (const line of lines) {
    const m = HEADING_RE.exec(line);
    if (m === null) continue;
    if ((m[1] ?? '') !== '') indented = true;
    levels.add((m[2] ?? '').length);
  }
  const sorted = [...levels].sort((a, b) => a - b);
  if (sorted.length === 0 || (sorted[0] ?? 3) >= 3) return { lines: [...lines], changed: [] };
  if (indented || sorted.length > 4) return null;
  const changed: number[] = [];
  const out = lines.map((line, i) => {
    const m = HEADING_RE.exec(line);
    if (m === null) return line;
    const level = 3 + sorted.indexOf((m[2] ?? '').length);
    const next = `${'#'.repeat(level)}${m[3] ?? ''}`;
    if (next !== line) changed.push(i);
    return next;
  });
  return { lines: out, changed };
}

/** The advice on a tidied text (its own line numbers). */
function adviceFor(text: string, reviewCard: boolean): Finding[] {
  const advice: Finding[] = [];
  if (text.trim() === '') {
    if (reviewCard) advice.push({ rule: 'no-steps', line: null });
    return advice;
  }
  text.split('\n').forEach((line, i) => {
    if (isSkipLine(line)) return;
    const at = i + 1;
    const trimmed = line.trim();
    if (trimmed.startsWith('- ')) {
      const depth = bulletDepth(line);
      if (depth >= DEEP_NESTING) {
        advice.push({ rule: 'deep-nesting', line: at, excerpt: excerptOf(plainWords(line)) });
      }
      // A step: a top-level bullet that is not a branch (a branch's answer is its own).
      if (depth === 0 && !BRANCH_RE.test(trimmed.slice(2))) {
        const words = plainWords(line);
        if (words.length > LONG_STEP) {
          advice.push({ rule: 'long-step', line: at, excerpt: excerptOf(words) });
        } else if ((words.match(SENTENCE_BREAK_RE)?.length ?? 0) >= 2) {
          advice.push({ rule: 'crowded-step', line: at, excerpt: excerptOf(words) });
        }
      }
      return;
    }
    if (reviewCard && NUMBERED_RE.test(line)) {
      advice.push({ rule: 'numbered-line', line: at, excerpt: excerptOf(plainWords(line)) });
    }
  });
  for (const section of layoutNotes(parseDecisionTree(text).blocks).sections) {
    if (section.steps > MAX_SECTION_STEPS) {
      advice.push({
        rule: 'long-section',
        line: null,
        excerpt: section.heading === null ? '' : excerptOf(headingText(section.heading)),
      });
    }
  }
  return advice;
}

const findings = (rule: FixRule, changed: readonly number[]): Finding[] =>
  changed.map((index) => ({ rule, line: index + 1 }));

/**
 * The notes in the house format, what changed and what is advice. Each rule
 * group is kept only when the matcher reads the result as it read `md`.
 */
export function tidyNotes(
  md: string,
  options: TidyOptions = {},
  read: NoteReader = noteReadings,
): TidyResult {
  const titles = options.titles ?? [];
  const reviewCard = options.reviewCard ?? true;
  const readsAlike = readingCheck(titles, read);
  const advice: Finding[] = [];

  // A–C: the whitespace of the note. Never a change of reading by itself; if
  // it is one (an input the matcher reads in a way not foreseen), nothing
  // changes and the audit says so. Only CRLF goes: a lone CR is a line break
  // to the matcher but not to the renderer or the deck check, so it stays.
  const unified = md.replace(/\r+\n/gu, '\n');
  const fixes: Finding[] = unified === md ? [] : [{ rule: 'line-endings', line: null }];
  const spaces = trailingSpaces(unified.split('\n'));
  const blanks = blankLines(spaces.lines);
  let lines = blanks.lines;
  const whitespace = unified !== md || spaces.changed.length > 0 || blanks.changed.length > 0;
  if (whitespace && !readsAlike(md, lines.join('\n'))) {
    return {
      text: md,
      fixes: [],
      advice: [
        { rule: 'kept-as-is', line: null, detail: 'blank-lines' },
        ...adviceFor(md, reviewCard),
      ],
    };
  }
  if (spaces.changed.length > 0) fixes.push({ rule: 'trailing-space', line: null });
  if (blanks.changed.length > 0) fixes.push({ rule: 'blank-lines', line: null });

  // E, F, G, I, then D (after the heading levels, so a `##` made a `###`
  // gets its blank line too): one group at a time, each kept only if the
  // reading holds.
  const groups: [FixRule, (input: readonly string[]) => Pass | Unsure | null, AdviceRule | null][] =
    [
      ['list-marker', listMarkers, null],
      ['indent', bulletIndents, 'indent-ambiguous'],
      ['bold-condition', boldConditions, null],
      ['heading-level', headingLevels, 'heading-ambiguous'],
      ['subhead-spacing', subheadSpacing, null],
    ];
  for (const [rule, pass, unsure] of groups) {
    const result = pass(lines);
    if (result === null || 'unsureAt' in result) {
      // The words of the line it stopped at name the place (a line number
      // would move with the passes after it).
      const at = result === null ? undefined : lines[result.unsureAt];
      if (unsure !== null) {
        advice.push(
          at === undefined
            ? { rule: unsure, line: null }
            : { rule: unsure, line: null, excerpt: excerptOf(plainWords(at)) },
        );
      }
      continue;
    }
    if (result.changed.length === 0) continue;
    if (!readsAlike(md, result.lines.join('\n'))) {
      advice.push({ rule: 'kept-as-is', line: null, detail: rule });
      continue;
    }
    lines = result.lines;
    const moved = result.moved;
    if (moved !== undefined) {
      // Lines went in: the earlier fixes follow their lines.
      for (const fix of fixes) {
        if (fix.line !== null) fix.line = (moved[fix.line - 1] ?? fix.line - 1) + 1;
      }
    }
    fixes.push(...findings(rule, result.changed));
  }

  const text = lines.join('\n');
  return {
    text: text === md ? md : text,
    fixes: text === md ? [] : fixes,
    advice: [...advice, ...adviceFor(text, reviewCard)],
  };
}

/** The notes in the house format (layout only; `tidyNotes`). */
export function formatNotes(md: string, options: TidyOptions = {}): string {
  return tidyNotes(md, options).text;
}

/** What is not in the house format yet (fixes) and what only the owner can improve (advice). */
export function auditNotes(md: string, options: TidyOptions = {}): Finding[] {
  const result = tidyNotes(md, options);
  return [...result.fixes, ...result.advice];
}

/**
 * A structured capture in the house format (SPEC §6): each entry's notes
 * tidied, read with the entry's name as a possible title; nothing else of the
 * proposal changes.
 */
export function formatProposalNotes(proposal: StructureProposal): StructureProposal {
  return {
    ...proposal,
    targets: proposal.targets.map((target) => ({
      ...target,
      entries: target.entries.map((entry) => ({
        ...entry,
        notesMd: formatNotes(entry.notesMd, { titles: [entry.name] }),
      })),
    })),
  };
}

export type AuditRow = Pick<
  TechniqueRow,
  'id' | 'name' | 'position_id' | 'type' | 'notes_md' | 'updated_at' | 'deleted_at'
>;

export interface CardAudit {
  id: string;
  name: string;
  position_id: string;
  /** The version the audit read (a tidy refuses a card changed since). */
  updated_at: string;
  before: string;
  /** The tidied notes, or null when they are in the house format already. */
  tidy: string | null;
  fixes: Finding[];
  advice: Finding[];
}

export interface DeckAudit {
  /** Review cards read. */
  checked: number;
  /** Reference pages left out (notes to read, not steps to learn). */
  references: number;
  /** The cards with something to tidy or some advice, in the rows' order. */
  cards: CardAudit[];
}

/**
 * The deck against the house format: every live review card (a deleted row,
 * a card under a deleted position and a reference page are left out).
 */
export function auditDeck(
  rows: readonly AuditRow[],
  livePositions?: ReadonlySet<string>,
): DeckAudit {
  let checked = 0;
  let references = 0;
  const cards: CardAudit[] = [];
  for (const row of rows) {
    if (row.deleted_at !== null) continue;
    if (livePositions !== undefined && !livePositions.has(row.position_id)) continue;
    if (isReference(row)) {
      references += 1;
      continue;
    }
    checked += 1;
    const result = tidyNotes(row.notes_md, { reviewCard: true, titles: [row.name] });
    if (result.fixes.length === 0 && result.advice.length === 0) continue;
    cards.push({
      id: row.id,
      name: row.name,
      position_id: row.position_id,
      updated_at: row.updated_at,
      before: row.notes_md,
      tidy: result.text === row.notes_md ? null : result.text,
      fixes: result.fixes,
      advice: result.advice,
    });
  }
  return { checked, references, cards };
}

// ─── Words (the Library's Check formatting and `npm run notes:audit`) ───────

/** What a tidy changes, in the owner's words, by rule and count ("2 conditions in bold"). */
const FIX_WORDS: Readonly<Record<FixRule, (n: number) => string>> = {
  'line-endings': () => 'line endings',
  'trailing-space': () => 'trailing spaces',
  'blank-lines': () => 'blank lines',
  'subhead-spacing': (n) => `space before ${countNoun(n, 'section')}`,
  'list-marker': (n) => `${countNoun(n, 'bullet')} as "- "`,
  indent: (n) => `${countNoun(n, 'indent')} on the 2-space grid`,
  'bold-condition': (n) => `${countNoun(n, 'condition')} in bold`,
  'heading-level': (n) => `${countNoun(n, 'section title')} as "###"`,
};

/** What only the owner can improve, one line each. */
export const ADVICE_WORDS: Readonly<Record<AdviceRule, string>> = {
  'long-step': `A step over ${LONG_STEP} characters: split it into shorter steps.`,
  'crowded-step': 'Several moves in one step: one move per step.',
  'long-section': `More than ${MAX_SECTION_STEPS} steps in a row: group them under ### sections.`,
  'deep-nesting': 'Details nested three deep: keep to two levels.',
  'numbered-line': 'A numbered line shows as text: write it as a "- " step, the app numbers it.',
  'no-steps': 'No steps yet.',
  'indent-ambiguous':
    'Indents the steps and the duplicate check read differently (a tab, an odd width or a no-break space): indent by hand, two spaces a level.',
  'heading-ambiguous': 'Indented or deeply nested titles: write them as "###" by hand.',
  'kept-as-is': 'Left as written: tidying it would change how the duplicate check reads the card.',
};

/** A tidy's changes as one short line: "2 conditions in bold · trailing spaces". */
export function fixSummary(fixes: readonly Finding[]): string {
  const counts = new Map<FixRule, number>();
  for (const fix of fixes) {
    if (fix.rule in FIX_WORDS)
      counts.set(fix.rule as FixRule, (counts.get(fix.rule as FixRule) ?? 0) + 1);
  }
  return [...counts.entries()].map(([rule, n]) => FIX_WORDS[rule](n)).join(' · ');
}

const adviceWords = (finding: Finding): string =>
  ADVICE_WORDS[finding.rule as AdviceRule] ?? finding.rule;

/** One advice finding as the owner reads it, with the words it is about (the CLI's line). */
export function adviceLine(finding: Finding): string {
  const where =
    finding.excerpt !== undefined && finding.excerpt !== '' ? ` "${finding.excerpt}"` : '';
  return `${adviceWords(finding)}${where}`;
}

export interface AdviceGroup {
  words: string;
  /** The steps it is about, in the notes' order. */
  excerpts: string[];
}

/** A card's advice, each piece said once with every step it is about under it. */
export function adviceGroups(findings: readonly Finding[]): AdviceGroup[] {
  const groups = new Map<string, AdviceGroup>();
  for (const finding of findings) {
    const words = adviceWords(finding);
    const group = groups.get(words) ?? { words, excerpts: [] };
    groups.set(words, group);
    if (finding.excerpt !== undefined && finding.excerpt !== '') {
      group.excerpts.push(finding.excerpt);
    }
  }
  return [...groups.values()];
}

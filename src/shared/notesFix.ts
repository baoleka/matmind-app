/**
 * The AI fix of the notes format (SPEC §7 Library "Check formatting" → Fix
 * with AI, §10; owner decision 2026-11-03): which advice the AI may apply,
 * the request and the answer of `POST /api/ai/format`, and the WORD RULE —
 * the proof that a rewrite kept the owner's words.
 *
 * The tidy (notesFormat.ts) changes the layout only and proves it by the
 * duplicate checker's reading. The AI fix goes further — it splits a long
 * step, groups a long run of steps under titles, turns `1.` lines into steps
 * — so it carries a proof of its own, checked on the Worker and again before
 * the card is written (`keepsWords`):
 * - every word and symbol of the notes is still there, in its order (letter
 *   case, accents, apostrophes, markers and other punctuation are spelling);
 * - "and", "or" and "then" (an arrow reads "then", a spaced "/" reads "or")
 *   may go only where the fix splits their line — "or" only where a branch
 *   (`**If …:**`, `**OR:**`) starts the next line, so options never become a
 *   sequence;
 * - every section title stays a title; a NEW `###` title may be added (its
 *   words are the one thing a fix writes) — short, opening steps, never the
 *   card's own name, never inside a section a bold label line opens (it would
 *   take that label's steps away from it);
 * - a word in bold stays in bold; a word turns bold only inside a condition at
 *   a line's start (`- **If he posts:** frame`) — the shape a branch is drawn
 *   from — so a long bold step splits into bold steps, a branch never loses
 *   its bold;
 * - a "- " line stays a "- " line (a step, a detail), never a paragraph;
 * - no control character (a lone CR or a U+2028 breaks a line for one reader
 *   and not for another).
 *
 * Learning note — proof over trust: the model's text is accepted only through
 * a deterministic checker, the way a compiler accepts code only through its
 * type checker. A good fix the rule refuses costs one retry; a word changed in
 * a card would cost a wrong recall grade later.
 *
 * Pure: no IO. Imported by the Worker and the format check's lazy sheet only —
 * never by shared/schemas.ts or app/api/client.ts, on the graph's budgeted
 * load path (§13).
 */
import { z } from 'zod';
import { nameKey, spelledTokens } from './dedup';
import { BRANCH_RE, isSkippedLine } from './markdown';
import {
  tidyNotes,
  type AdviceRule,
  type Finding,
  type NoteReader,
  type TidyResult,
} from './notesFormat';
import { countNoun } from './plural';

// ─── What the AI may fix ─────────────────────────────────────────────────────

/**
 * Advice the AI applies: all of it but empty notes (an empty card is the
 * owner's to write) and `kept-as-is` (the tidy left a fix out to keep the
 * duplicate checker's reading; a card with other advice gets the whole house
 * format with its fix).
 */
export type AiFixableRule = Exclude<AdviceRule, 'no-steps' | 'kept-as-is'>;

export const AI_FIXABLE_RULES: readonly AiFixableRule[] = [
  'long-step',
  'crowded-step',
  'long-section',
  'deep-nesting',
  'numbered-line',
  'indent-ambiguous',
  'heading-ambiguous',
];

const AI_FIXABLE = new Set<string>(AI_FIXABLE_RULES);

/** The findings an AI fix applies (the tidy's fixes, `no-steps` and `kept-as-is` left out). */
export function aiAdvice(findings: readonly Finding[]): Finding[] {
  return findings.filter((finding) => AI_FIXABLE.has(finding.rule));
}

/** The longest notes the AI fix takes, in characters (3.5× the deck's longest card, 2026-11). */
export const FORMAT_NOTES_MAX = 8_000;

/**
 * The longest card name the AI fix takes (a card's name has no cap of its own;
 * a longer one is not offered the fix rather than refused by the route).
 */
export const FORMAT_NAME_MAX = 500;

/** Whether a card's notes are offered the AI fix: advice it applies, notes it takes. */
export function canFixWithAi(notes: string, advice: readonly Finding[]): boolean {
  return notes.length <= FORMAT_NOTES_MAX && aiAdvice(advice).length > 0;
}

function countByRule(findings: readonly Finding[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const finding of aiAdvice(findings)) {
    counts.set(finding.rule, (counts.get(finding.rule) ?? 0) + 1);
  }
  return counts;
}

/**
 * Whether a fix made the notes better: fewer AI-fixable findings, and none of
 * a kind it did not have as often before — a long step traded for a long
 * section is no fix.
 */
export function fixesAdvice(before: readonly Finding[], after: readonly Finding[]): boolean {
  const was = countByRule(before);
  const now = countByRule(after);
  const total = (counts: ReadonlyMap<string, number>): number =>
    [...counts.values()].reduce((sum, n) => sum + n, 0);
  for (const [rule, n] of now) if (n > (was.get(rule) ?? 0)) return false;
  return total(now) < total(was);
}

/**
 * The tidy WITHOUT the duplicate checker's net: every rule group applied.
 * The AI fix rewrites a card anyway, so the net's promise (the same reading)
 * is not one it keeps — and on the Worker (≈ 10 ms of CPU on the free plan)
 * the net's readings would cost the most.
 */
const NO_NET: NoteReader = () => null;

/** A card's notes in the house format for the AI fix (the net left out, `NO_NET`). */
export function tidyForFix(notes: string, name: string): TidyResult {
  return tidyNotes(notes, { reviewCard: true, titles: [name] }, NO_NET);
}

// ─── The request and the answer (POST /api/ai/format) ────────────────────────

export const formatRequestSchema = z.object({
  name: z.string().min(1).max(FORMAT_NAME_MAX),
  notesMd: z.string().min(1).max(FORMAT_NOTES_MAX),
});
export type FormatRequest = z.infer<typeof formatRequestSchema>;

/** The fixed notes: in the house format, the word rule checked (the Worker's 200). */
export const formatResponseSchema = z.object({ notesMd: z.string() });
export type FormatResponse = z.infer<typeof formatResponseSchema>;

/** Why a fix was not made (the Worker's 422 `code`, besides a refusal). */
export type FormatFailureCode = 'changed-words' | 'changed-shape' | 'no-gain' | 'nothing-to-fix';

// ─── The word rule ───────────────────────────────────────────────────────────

/** The words a fix may drop, and only where it splits their line. */
export const JOINING_WORDS: readonly string[] = ['and', 'or', 'then'];

/** One leading marker: a bullet or a number. */
const MARKER_RE = /^(?:[-*+]\s+|\d+[.)]\s+)/u;
const BULLET_RE = /^-\s+\S/u;
const TITLE_RE = /^#{1,6}\s+(\S.*)$/u;
/**
 * An arrow reads "then" (dropped at a split like the word). Linear: it starts
 * only at a run's first dash or equals sign, and no whitespace is matched — a
 * pattern that must fail after a long run of spaces would retry at every one
 * of them (quadratic; review round 1, the Worker's CPU).
 */
const ARROW_RE = /→|⟶|⇒|(?<!-)-+>|(?<!=)=+>/gu;
/** A slash with a space on each side reads "or" ("thumbs on his chin / push the head"). */
const SLASH_RE = /(?<=\s)\/(?=\s)/gu;
/** A standalone bold label line ("**If I sprawl:**"): it opens a section (notesLayout). */
const LABEL_LINE_RE = /^\*\*[^*]+:\*\*$/u;
const BOLD_RE = /\*\*(.+?)\*\*/gu;
/** What a new bold span may hold: a condition, the shape a branch is drawn from. */
const CONDITION_RE = /^(?:if|when|against|otherwise|or|no)\b/iu;
/** Characters that break a line for one reader and not another, or no reader shows. */
const CONTROL_RE = /(?![\t\n])[\p{Cc}\p{Zl}\p{Zp}]/gu;
/** The longest new title, in characters. */
export const NEW_TITLE_MAX = 60;
/** Marks a `---` rule or an `*Added from…*` line: one token, kept whole, as a place. */
const KEPT_LINE = '\u0000';
/** How many words a failed check names. */
const NAMED_MAX = 5;

/** A change of shape the words alone do not show. */
export type ShapeProblem =
  /** A section title is no longer a title (or no longer says what it said). */
  | 'title-lost'
  /** A new title that is too long, repeats the card's name or another title, or opens no step. */
  | 'title-new'
  /** A new title inside a section a bold label line opens (it would take the label's steps). */
  | 'title-in-label'
  /** A word in bold is no longer bold (a branch would turn into a step). */
  | 'bold-lost'
  /** A word turned bold outside a condition starting its line. */
  | 'bold-new'
  /** A "- " line turned into a paragraph (no longer numbered). */
  | 'step-lost'
  /** A control character: a lone CR, a U+2028 / U+2029 line break… */
  | 'control'
  /** Nothing left. */
  | 'empty';

export type WordCheck =
  | { ok: true }
  | {
      ok: false;
      /** The last words both versions share, where the difference starts (up to five). */
      after: string[];
      /** What the notes say from there (up to five words). */
      expected: string[];
      /** What the fix says from there (up to five words). */
      found: string[];
      shape: ShapeProblem[];
    };

/** A line's words as the rule compares them (an arrow is "then", a spaced slash "or"). */
function wordsOf(text: string): string[] {
  return spelledTokens(text.replace(ARROW_RE, ' then ').replace(SLASH_RE, ' or '));
}

interface NoteLine {
  kind: 'kept' | 'title' | 'text';
  /** The trimmed line. */
  raw: string;
  /** A title's text, or a text line's words after its marker. */
  text: string;
  words: string[];
  /** Per word: inside a bold span. */
  bold: boolean[];
  /** Per word: inside a bold condition starting the line (`**If he posts:**`). */
  condition: boolean[];
  /** A "- " line (or a "*", "+", "1." one): a step or a detail. */
  bullet: boolean;
  /** A standalone bold label line: it opens a section. */
  label: boolean;
}

type LineWords = Pick<NoteLine, 'words' | 'bold' | 'condition'>;

const plainWords = (words: string[]): LineWords => ({
  words,
  bold: words.map(() => false),
  condition: words.map(() => false),
});

/** A text line's words, each with its bold and whether its bold span is a condition at the start. */
function boldWords(text: string): LineWords {
  const words: string[] = [];
  const bold: boolean[] = [];
  const condition: boolean[] = [];
  const add = (segment: string, isBold: boolean, isCondition: boolean): void => {
    for (const word of wordsOf(segment)) {
      words.push(word);
      bold.push(isBold);
      condition.push(isCondition);
    }
  };
  let at = 0;
  for (const match of text.matchAll(BOLD_RE)) {
    const start = match.index;
    const inner = match[1] ?? '';
    add(text.slice(at, start), false, false);
    add(inner, true, start === 0 && CONDITION_RE.test(inner.trim()));
    at = start + match[0].length;
  }
  add(text.slice(at), false, false);
  return { words, bold, condition };
}

function readLines(md: string): NoteLine[] {
  const lines: NoteLine[] = [];
  for (const line of md.normalize('NFC').replace(/\r\n?/gu, '\n').split('\n')) {
    const raw = line.trim();
    if (raw === '') continue;
    if (isSkippedLine(raw)) {
      const kept = plainWords([`${KEPT_LINE}${raw}`]);
      lines.push({ kind: 'kept', raw, text: raw, ...kept, bullet: false, label: false });
      continue;
    }
    const title = TITLE_RE.exec(raw);
    if (title !== null) {
      const text = title[1] ?? '';
      const words = plainWords(wordsOf(text));
      lines.push({ kind: 'title', raw, text, ...words, bullet: false, label: false });
      continue;
    }
    const text = raw.replace(MARKER_RE, '');
    lines.push({
      kind: 'text',
      raw,
      text,
      ...boldWords(text),
      bullet: text !== raw,
      label: LABEL_LINE_RE.test(raw),
    });
  }
  return lines;
}

interface Token {
  word: string;
  /** The first token of its line. */
  first: boolean;
  /** The last token of its line. */
  last: boolean;
  /** Its line starts a branch (`**If …:**`, `**OR:**` …). */
  branch: boolean;
  bold: boolean;
  /** In a bold condition starting its line. */
  condition: boolean;
  /** On a "- " line. */
  bullet: boolean;
}

function tokensOf(lines: readonly NoteLine[]): Token[] {
  return lines.flatMap((line) =>
    line.words.map((word, i) => ({
      word,
      first: i === 0,
      last: i === line.words.length - 1,
      branch: line.kind === 'text' && BRANCH_RE.test(line.text),
      bold: line.bold[i] ?? false,
      condition: line.condition[i] ?? false,
      bullet: line.bullet,
    })),
  );
}

const shown = (word: string): string =>
  word.startsWith(KEPT_LINE) ? word.slice(KEPT_LINE.length) : word;

const titleKey = (line: NoteLine): string => line.words.join(' ');

function counted(keys: Iterable<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts;
}

/** Take one `key` from `counts`; false when none is left. */
function take(counts: Map<string, number>, key: string): boolean {
  const n = counts.get(key) ?? 0;
  if (n === 0) return false;
  counts.set(key, n - 1);
  return true;
}

/**
 * The titles of the fix: the notes' own (each kept, still a title, still
 * saying what it said) and the new ones (their words left out of the count —
 * the one thing a fix writes). A problem when a title of the notes is gone, or
 * a new one is too long, opens no step, repeats another or names the card.
 */
function splitTitles(
  before: readonly NoteLine[],
  after: readonly NoteLine[],
  cardName: string,
): { kept: NoteLine[]; problems: ShapeProblem[] } {
  const titles = counted(before.filter((line) => line.kind === 'title').map(titleKey));
  const problems = new Set<ShapeProblem>();
  const kept: NoteLine[] = [];
  const name = nameKey(cardName);
  const seen = new Set<string>();
  // Inside a section a bold label line opened (until the next title).
  let inLabel = false;
  after.forEach((line, i) => {
    if (line.kind === 'text' && line.label) inLabel = true;
    if (line.kind !== 'title' || take(titles, titleKey(line))) {
      if (line.kind === 'title') inLabel = false;
      kept.push(line);
      return;
    }
    if (inLabel) problems.add('title-in-label');
    inLabel = false;
    const next = after[i + 1];
    const key = nameKey(line.text);
    if (
      line.words.length === 0 ||
      line.text.length > NEW_TITLE_MAX ||
      next === undefined ||
      next.kind !== 'text' ||
      !BULLET_RE.test(next.raw) ||
      (name !== '' && key === name) ||
      seen.has(key)
    ) {
      problems.add('title-new');
    }
    seen.add(key);
  });
  for (const left of titles.values()) if (left > 0) problems.add('title-lost');
  // A new title may not repeat a title the notes keep either.
  for (const line of kept)
    if (line.kind === 'title' && seen.has(nameKey(line.text))) {
      problems.add('title-new');
    }
  return { kept, problems: [...problems] };
}

/**
 * Whether `after` keeps every word of `before`, in its order, and its shape
 * (the AI fix's proof; the rules in this module's header). `cardName` is the
 * card's own name, which a new title may not repeat.
 */
export function keepsWords(before: string, after: string, cardName: string): WordCheck {
  const was = readLines(before);
  const now = readLines(after);
  const shape = new Set<ShapeProblem>();
  // Only a control the notes did not have: one the owner typed is theirs.
  const controls = (text: string): number => (text.match(CONTROL_RE) ?? []).length;
  if (controls(after) > controls(before)) shape.add('control');
  if (now.length === 0 && was.length > 0) shape.add('empty');
  const titles = splitTitles(was, now, cardName);
  for (const problem of titles.problems) shape.add(problem);

  // The words, aligned: equal ones pair up; a joining word of the notes may
  // be passed over only inside its line, where the fix starts a new line —
  // "or" only where that line is a branch.
  const from = tokensOf(was);
  const to = tokensOf(titles.kept);
  let i = 0;
  let j = 0;
  while (i < from.length || j < to.length) {
    const a = from[i];
    const b = to[j];
    if (a !== undefined && b !== undefined && a.word === b.word) {
      // The same word: its bold kept (gained only inside a condition at a
      // line's start), its "- " line still one.
      if (a.bold && !b.bold) shape.add('bold-lost');
      if (!a.bold && b.bold && !b.condition) shape.add('bold-new');
      if (a.bullet && !b.bullet) shape.add('step-lost');
      i += 1;
      j += 1;
      continue;
    }
    const inside = a !== undefined && !a.first && !a.last;
    const split = b !== undefined && b.first;
    if (
      a !== undefined &&
      inside &&
      split &&
      (a.word === 'and' || a.word === 'then' || (a.word === 'or' && b.branch))
    ) {
      i += 1;
      continue;
    }
    break;
  }
  const wordsKept = i === from.length && j === to.length;
  if (wordsKept && shape.size === 0) return { ok: true };
  return {
    ok: false,
    after: wordsKept ? [] : to.slice(Math.max(0, j - NAMED_MAX), j).map((t) => shown(t.word)),
    expected: wordsKept ? [] : from.slice(i, i + NAMED_MAX).map((t) => shown(t.word)),
    found: wordsKept ? [] : to.slice(j, j + NAMED_MAX).map((t) => shown(t.word)),
    shape: [...shape],
  };
}

/**
 * How a check failed: its words (missing, added, moved) or only its shape (a
 * title, a bold, a step, a control) — the two read differently to the owner.
 */
export function ruleBreak(check: WordCheck): 'words' | 'shape' | null {
  if (check.ok) return null;
  return check.expected.length > 0 || check.found.length > 0 ? 'words' : 'shape';
}

// ─── What a fix applied, in the owner's words ────────────────────────────────

const APPLIED_WORDS: Readonly<Record<AiFixableRule, (n: number) => string>> = {
  'long-step': (n) => `${countNoun(n, 'long step')} split`,
  'crowded-step': (n) => `${countNoun(n, 'crowded step')} split`,
  'long-section': (n) => `${countNoun(n, 'long section')} grouped under titles`,
  'deep-nesting': (n) => `${countNoun(n, 'deep detail')} moved up`,
  'numbered-line': (n) => `${countNoun(n, 'numbered line')} as steps`,
  'indent-ambiguous': () => 'indents on the 2-space grid',
  'heading-ambiguous': () => 'section titles as "###"',
};

/** What an AI fix applied: "5 numbered lines as steps · 1 long step split" ('' for nothing). */
export function appliedSummary(before: readonly Finding[], after: readonly Finding[]): string {
  const was = countByRule(before);
  const now = countByRule(after);
  return AI_FIXABLE_RULES.flatMap((rule) => {
    const n = (was.get(rule) ?? 0) - (now.get(rule) ?? 0);
    return n > 0 ? [APPLIED_WORDS[rule](n)] : [];
  }).join(' · ');
}

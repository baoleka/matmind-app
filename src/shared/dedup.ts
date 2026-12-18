/**
 * Card dedup (SPEC §3 "One card per move per position").
 *
 * The one matcher every writer shares: the Inbox plan and its apply guard,
 * the technique editor, and the deck check. The rule: a position never holds
 * two live cards for the same move. The same move is
 * - the same NAME KEY in the same position: case, accents, punctuation, the
 *   deck's abbreviations (SLX, DLR, HQ, NS …), a few well-known synonyms and
 *   the position's own name folded away ("Kimura" in North-South is
 *   "Kimura from NS");
 * - or one transition filed from BOTH ENDS: once where it starts (its
 *   `leads_to` is the other card's position) and once where it ends (named
 *   after where it comes from).
 * The same technique from a different starting position is a different card
 * (owner decision 2026-10-20), so nothing here matches across positions
 * except a both-ends partner.
 *
 * Only an EXACT name match is acted on without asking; a PROBABLE one (the
 * same core words, or a name that is only a category word) is a question.
 * Pure and dependency-free (ids only): the app and the worker both use it.
 */
import { sanitizeId } from './ids';
import { isSkippedLine, RULE_RE } from './markdown';
import { ABBREVIATIONS, COMPOUNDS, nameKey, nameTokens, startsWithAt } from './names';
import type { PositionRow, TechniqueRow } from './types';

/** The row fields the matcher reads from a card. */
export type CardLike = Pick<
  TechniqueRow,
  'id' | 'position_id' | 'name' | 'type' | 'trigger' | 'leads_to' | 'notes_md' | 'deleted_at'
>;

/** The row fields the matcher reads from a position. */
export type PositionLike = Pick<PositionRow, 'id' | 'name' | 'deleted_at'>;

// ─── What a line says ────────────────────────────────────────────────────────

// The name key lives in names.ts (the search reads names the same way).
export { nameKey, nameTokens };

/** The combining marks that draw a stroke, a slash or a sign (a "no" circle) over a letter. */
const OVERLAY_MARK = /[\u0334-\u0338\u20D2\u20D3\u20D8-\u20DA\u20E5\u20E6\u20EA\u20EB\p{Me}]/gu;

/**
 * What a notes line says, as tokens: its words in any script, their marks
 * too (case and Latin accents folded, apostrophes gone), and every symbol,
 * emoji or "?" / "!" / "%" / "/" in it ("Hips > shoulders" is not "Hips <
 * shoulders", "Pull guard?" is not "Pull guard"); other punctuation only
 * separates. Only spellings fold — the deck's abbreviations and one-word
 * compounds ("SLX", "standup") — never plurals ("the hand" is not "the
 * hands") nor the deck's synonyms, which name moves, not what a line says
 * about them.
 */
function lineTokens(text: string): string[] {
  return spelledTokens(text).flatMap(
    (word) => ABBREVIATIONS.get(word) ?? COMPOUNDS.get(word) ?? [word],
  );
}

/**
 * `lineTokens` before the deck's abbreviations and compounds are expanded:
 * the words as the owner spelt them ("SLX" stays "slx"). The AI fix's word
 * rule reads a note with it (notesFix.ts), so that a rewrite which spells an
 * abbreviation out — a different word — is told apart.
 */
export function spelledTokens(text: string): string[] {
  // Accents fold off Latin letters only ("≠" decomposes into "=" and a mark),
  // and a stroke drawn through a letter stays: "P̶u̶l̶l̶ g̶u̶a̶r̶d̶" is struck out.
  const folded = text
    .normalize('NFD')
    .replace(/(\p{Script=Latin})(\p{M}+)/gu, (_match, letter: string, marks: string) =>
      letter.concat(...(marks.match(OVERLAY_MARK) ?? [])),
    )
    .normalize('NFC')
    // The invisible variation selectors a keyboard or font may add (emoji or
    // text presentation, a CJK glyph variant) and an emoji's skin tone: they
    // never change a word.
    .replace(/[\u180B-\u180D\u180F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]|\p{Emoji_Modifier}/gu, '')
    // Every dash (en, em, a hyphen, a minus sign) is the one "-" — but the
    // wavy dash, an emoji too, stays itself.
    .replace(/(?!\u3030)[\p{Pd}\u2212]/gu, '-')
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/['’]/gu, '');
  // A minus is a sign before a number and a marker before a word or alone
  // ("-10%", "(-) Pull guard", "[-] Pull guard", "-Pull guard"); between
  // words it only joins or separates them ("knee-cut", "pull guard - then
  // sweep").
  return (
    folded.match(
      /[\p{L}\p{M}\p{N}]+|[\p{Sm}\p{Sc}\p{Sk}\p{So}\p{Extended_Pictographic}?!%/]|-(?=\p{N})|(?<![\p{L}\p{M}\p{N}])-(?=[\p{L})\]])/gu,
    ) ?? []
  );
}

// ─── Position folding ────────────────────────────────────────────────────────

const SIDE_WORDS = new Set(['top', 'bottom', 'attack']);
/** "Closed Guard" can't be shortened to "closed": these heads need their "guard". */
const GENERIC_GUARD_HEADS = new Set(['half', 'open', 'closed', 'full']);

/**
 * The phrases a name may use for a position, longest first: its full name,
 * the name without a trailing top / bottom / attack ("Half Guard Bottom" →
 * "half guard"), and a guard without its "guard" when the head is specific
 * ("Butterfly Guard" → "butterfly").
 */
export function positionPhrases(position: Pick<PositionRow, 'name'>): string[][] {
  const full = nameTokens(position.name);
  const phrases: string[][] = [full];
  const last = full.at(-1);
  const base =
    full.length > 1 && last !== undefined && SIDE_WORDS.has(last) ? full.slice(0, -1) : full;
  if (base !== full) phrases.push(base);
  const head = base.at(-2);
  if (
    base.length > 1 &&
    base.at(-1) === 'guard' &&
    head !== undefined &&
    !GENERIC_GUARD_HEADS.has(head)
  ) {
    phrases.push(base.slice(0, -1));
  }
  return phrases.filter((phrase) => phrase.length > 0).sort((a, b) => b.length - a.length);
}

const PLACE_PREPOSITIONS = new Set(['from', 'in', 'at']);

function endsWith(tokens: readonly string[], tail: readonly string[]): boolean {
  return tail.length > 0 && startsWithAt(tokens, tail, tokens.length - tail.length);
}

/**
 * A name inside its position: a leading position phrase (unless "from | in |
 * at" follows it) and a trailing "from | in | at <position phrase>" are
 * dropped, as long as something is left ("Kimura from NS" in North-South →
 * kimura; "HQ Knee Slide" in Headquarters → knee slide; "Armbar from Guard"
 * in Closed Guard → armbar; "Escape from Mount" in Escapes stays whole).
 */
export function placeTokens(name: string, position: Pick<PositionRow, 'name'> | null): string[] {
  const tokens = nameTokens(name);
  if (position === null) return tokens;
  const phrases = positionPhrases(position);
  let out = tokens;
  // A leading phrase is the place unless a place word follows it: in
  // Escapes, "Escape from Mount" is the move, not a place ("HQ Knee Slide" is).
  const lead = phrases.find(
    (phrase) =>
      startsWithAt(out, phrase, 0) &&
      out.length > phrase.length &&
      !PLACE_PREPOSITIONS.has(out[phrase.length] ?? ''),
  );
  if (lead !== undefined) out = out.slice(lead.length);
  for (let index = out.length - 2; index >= 1; index -= 1) {
    if (!PLACE_PREPOSITIONS.has(out[index] ?? '')) continue;
    const tail = out.slice(index + 1);
    if (phrases.some((phrase) => endsWith(phrase, tail))) {
      out = out.slice(0, index);
      break;
    }
  }
  return out;
}

// ─── Comparing two names in one position ─────────────────────────────────────

type CategoryClass = 'sweep' | 'pass' | 'submission' | 'takedown' | 'transition' | 'defense';

const CATEGORY_TOKENS: ReadonlyMap<string, CategoryClass> = new Map([
  ['sweep', 'sweep'],
  ['pass', 'pass'],
  ['choke', 'submission'],
  ['submission', 'submission'],
  ['sub', 'submission'],
  ['takedown', 'takedown'],
  ['throw', 'takedown'],
  ['transition', 'transition'],
  ['escape', 'defense'],
  ['defense', 'defense'],
  ['defence', 'defense'],
  ['counter', 'defense'],
  ['recovery', 'defense'],
]);

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'to',
  'of',
  'with',
  'and',
  'from',
  'into',
  'on',
  'in',
  'at',
  'vs',
  'for',
]);

interface NameSignature {
  /** The words that name the move: no stop words, no category words. */
  core: string[];
  classes: ReadonlySet<CategoryClass>;
  /** Only a category word is left ("Sweep from Octopus" in Octopus Guard). */
  categoryOnly: boolean;
}

function signature(tokens: readonly string[]): NameSignature {
  const classes = new Set<CategoryClass>();
  const core: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? '';
    if (token === 'back' && tokens[index + 1] === 'take') {
      classes.add('transition');
      index += 1;
      continue;
    }
    const category = CATEGORY_TOKENS.get(token);
    if (category !== undefined) classes.add(category);
    else if (!STOP_WORDS.has(token)) core.push(token);
  }
  return { core, classes, categoryOnly: core.length === 0 && classes.size > 0 };
}

/** Two families never match (Deep X Sweep vs Deep X Back Take); nor attack vs defense. */
function compatible(a: NameSignature, b: NameSignature): boolean {
  if (a.classes.has('defense') !== b.classes.has('defense')) return false;
  if (a.classes.size === 0 || b.classes.size === 0) return true;
  return [...a.classes].some((category) => b.classes.has(category));
}

function sameSequence(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((word, index) => b[index] === word);
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((word) => right.has(word));
}

export type NameMatch = 'exact' | 'probable';

/**
 * How two card names in ONE position compare:
 * - 'exact': the same name key, or the same name once the position is folded
 *   away (unless only a category word is left) — the same move, acted on;
 * - 'probable': compatible families and the same core words in any order,
 *   or a match on a category word alone — asked, never acted on;
 * - null: different moves.
 */
export function compareNames(
  a: string,
  b: string,
  position: Pick<PositionRow, 'name'> | null,
): NameMatch | null {
  const fullA = nameTokens(a);
  const fullB = nameTokens(b);
  if (fullA.length === 0 || fullB.length === 0) return null;
  if (sameSequence(fullA, fullB)) return 'exact';
  const placeA = placeTokens(a, position);
  const placeB = placeTokens(b, position);
  const sigA = signature(placeA);
  const sigB = signature(placeB);
  if (!compatible(sigA, sigB)) return null;
  if (sameSequence(placeA, placeB)) return sigA.categoryOnly ? 'probable' : 'exact';
  if (sigA.core.length > 0 && sameSet(sigA.core, sigB.core)) return 'probable';
  return null;
}

/**
 * Whether a name names another move than a card of its position: neither the
 * same nor a close name, and either their families clash (a sweep and a back
 * take; attack and defense) or neither name's core words hold the other's
 * ("Cross Choke" is in "Cross Collar Choke", "Collar Drag to the Back" holds
 * "Collar Drag"; "Kimura" and "Armbar from Mount" share none).
 */
export function namesAnotherMove(
  a: string,
  b: string,
  position: Pick<PositionRow, 'name'> | null,
): boolean {
  if (compareNames(a, b, position) !== null) return false;
  const x = signature(placeTokens(a, position));
  const y = signature(placeTokens(b, position));
  if (!compatible(x, y)) return true;
  const holds = (outer: readonly string[], inner: readonly string[]): boolean =>
    inner.every((word) => outer.includes(word));
  return !(
    x.core.length > 0 &&
    y.core.length > 0 &&
    (holds(x.core, y.core) || holds(y.core, x.core))
  );
}

// ─── Positions, leads-to and both ends ───────────────────────────────────────

function isLive(row: { deleted_at: string | null }): boolean {
  return row.deleted_at === null;
}

/**
 * The live position a `leads_to` value names, or null: its id (the editor
 * writes ids; migrated rows hold names, matched by sanitizeId like the
 * graph), else a unique position with that name key ("SLX"), else a unique
 * position whose short phrase it is ("Side Control" → Side Control Top).
 */
export function resolveLeadsTo(
  raw: string | null | undefined,
  positions: readonly PositionLike[],
): string | null {
  const value = raw?.trim() ?? '';
  if (value === '') return null;
  const live = positions.filter(isLive);
  const id = sanitizeId(value);
  if (live.some((position) => position.id === id)) return id;
  const key = nameKey(value);
  const byName = live.filter((position) => nameKey(position.name) === key);
  if (byName.length === 1) return byName[0]?.id ?? null;
  const byPhrase = live.filter((position) =>
    positionPhrases(position).some((phrase) => phrase.join(' ') === key),
  );
  return byPhrase.length === 1 ? (byPhrase[0]?.id ?? null) : null;
}

function containsSequence(tokens: readonly string[], phrase: readonly string[]): boolean {
  for (let index = 0; index + phrase.length <= tokens.length; index += 1) {
    if (startsWithAt(tokens, phrase, index)) return true;
  }
  return false;
}

/** Whether a text names a position ("Single Leg" does not name "Single Leg X"). */
export function mentionsPosition(text: string, position: Pick<PositionRow, 'name'>): boolean {
  const tokens = nameTokens(text);
  return positionPhrases(position).some((phrase) => containsSequence(tokens, phrase));
}

/** A card, or an entry not saved yet, as the both-ends check reads it. */
export interface MoveRef {
  /** The card's id; absent for an entry not saved yet. */
  id?: string;
  name: string;
  position_id: string;
  leads_to: string | null;
  trigger: string | null;
  notes_md: string;
}

/**
 * How wide the both-ends check reads a move:
 * - 'name': its name says where it comes from ("Entry from Half Guard",
 *   "Half Guard to SLX") — the precise scope of the questions and the deck
 *   check;
 * - 'with-notes': its name, trigger or notes name the position anywhere —
 *   the wide scope of the "Goes to" choices.
 */
export type BothEndsScope = 'name' | 'with-notes';

/**
 * Whether a name says it is the move from `from` to `to`: "… from <from>"
 * ("Entry from Half Guard") or "<from> to | into <to>" ("Half Guard to SLX").
 * Not "<from> Entry": filed where it starts, that is the move the other way.
 */
function namesArrival(
  name: string,
  from: Pick<PositionRow, 'name'>,
  to: Pick<PositionRow, 'name'>,
): boolean {
  const tokens = nameTokens(name);
  const fromPhrases = positionPhrases(from);
  const toPhrases = positionPhrases(to);
  return tokens.some((token, index) => {
    if (token === 'from') {
      return fromPhrases.some((phrase) => startsWithAt(tokens, phrase, index + 1));
    }
    return fromPhrases.some((phrase) => {
      if (!startsWithAt(tokens, phrase, index)) return false;
      const link = tokens[index + phrase.length];
      return (
        (link === 'to' || link === 'into') &&
        toPhrases.some((target) => startsWithAt(tokens, target, index + phrase.length + 1))
      );
    });
  });
}

/** Whether `move` is the move from `from` to `to`, as wide as `scope` reads. */
function movesBetween(
  move: MoveRef,
  from: Pick<PositionRow, 'name'>,
  to: Pick<PositionRow, 'name'>,
  scope: BothEndsScope,
): boolean {
  if (scope === 'name') return namesArrival(move.name, from, to);
  return mentionsPosition([move.name, move.trigger ?? '', move.notes_md].join(' \n '), from);
}

/**
 * The cards that file the same transition at its other end, never the move
 * the other way:
 * - the move starts here and leads to Q → cards in Q named after here
 *   ("Entry to SLX" in Half Guard Bottom ↔ "Entry from Half Guard / Failed
 *   Butterfly" in Single Leg X), unless they lead back here;
 * - the move is named after a position R → cards in R that lead here,
 *   unless the move itself leads to R ("Back to Mount" is not the arrival
 *   of "Gift Wrap to Back").
 */
export function bothEndsPartners<T extends CardLike>(
  move: MoveRef,
  cards: readonly T[],
  positions: readonly PositionLike[],
  scope: BothEndsScope,
): T[] {
  const livePositions = new Map(positions.filter(isLive).map((row) => [row.id, row] as const));
  const here = livePositions.get(move.position_id);
  if (here === undefined) return [];
  const liveCards = cards.filter(
    (card) => isLive(card) && livePositions.has(card.position_id) && card.id !== move.id,
  );
  const partners = new Map<string, T>();
  const leadsTo = resolveLeadsTo(move.leads_to, positions);
  const destination = leadsTo === null ? undefined : livePositions.get(leadsTo);
  if (destination !== undefined && leadsTo !== move.position_id) {
    for (const card of liveCards) {
      if (card.position_id !== leadsTo) continue;
      if (resolveLeadsTo(card.leads_to, positions) === move.position_id) continue;
      if (movesBetween(card, here, destination, scope)) partners.set(card.id, card);
    }
  }
  for (const card of liveCards) {
    if (card.position_id === move.position_id || card.position_id === leadsTo) continue;
    const start = livePositions.get(card.position_id);
    if (start === undefined) continue;
    if (resolveLeadsTo(card.leads_to, positions) !== move.position_id) continue;
    if (movesBetween(move, start, here, scope)) partners.set(card.id, card);
  }
  return [...partners.values()];
}

// ─── Candidates and the same-name check ──────────────────────────────────────

export type CandidateSignal = 'exact' | 'probable' | 'both-ends' | 'same-position';

export interface Candidate<T extends CardLike = CardLike> {
  card: T;
  signal: CandidateSignal;
  /** Ranking only: name and trigger similarity, 0–1. */
  score: number;
}

/** The most cards one entry offers in its "Goes to" choices. */
export const DEDUP_CANDIDATES_MAX = 15;

function dice(a: readonly string[], b: readonly string[]): number {
  const left = new Set(a);
  const right = new Set(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return (2 * shared) / (left.size + right.size);
}

const SIGNAL_RANK: Readonly<Record<CandidateSignal, number>> = {
  exact: 3,
  probable: 2,
  'both-ends': 1,
  'same-position': 0,
};

/**
 * The cards an entry could repeat: every live card of its position
 * (reference pages included) and its both-ends partners — never another
 * position's card. Ranked exact, probable, both ends, then by name and
 * trigger similarity; at most `cap`.
 */
export function candidateCards<T extends CardLike>(
  move: MoveRef,
  cards: readonly T[],
  positions: readonly PositionLike[],
  cap = DEDUP_CANDIDATES_MAX,
): Candidate<T>[] {
  const livePositions = new Map(positions.filter(isLive).map((row) => [row.id, row] as const));
  const here = livePositions.get(move.position_id) ?? null;
  const triggerWords = nameTokens(move.trigger ?? '');
  const nameWords = placeTokens(move.name, here);
  const out: Candidate<T>[] = [];
  const seen = new Set<string>();
  for (const card of cards) {
    if (!isLive(card) || card.position_id !== move.position_id || card.id === move.id) continue;
    if (!livePositions.has(card.position_id)) continue;
    const match = compareNames(move.name, card.name, here);
    const score = Math.max(
      dice(nameWords, placeTokens(card.name, here)),
      dice(triggerWords, nameTokens(card.trigger ?? '')),
    );
    out.push({ card, signal: match ?? 'same-position', score });
    seen.add(card.id);
  }
  for (const card of bothEndsPartners(move, cards, positions, 'with-notes')) {
    if (seen.has(card.id)) continue;
    out.push({ card, signal: 'both-ends', score: 1 });
    seen.add(card.id);
  }
  return out
    .sort(
      (a, b) =>
        SIGNAL_RANK[b.signal] - SIGNAL_RANK[a.signal] ||
        b.score - a.score ||
        a.card.name.localeCompare(b.card.name) ||
        a.card.id.localeCompare(b.card.id),
    )
    .slice(0, cap);
}

/**
 * The live card in `positionId` with the same name (an 'exact' match), or
 * null — the one check every writer runs before a card is created or renamed
 * (`excludeId`: the card being edited). Reference pages count: a page and a
 * card with one name in one position could not be told apart either.
 */
export function sameNameCard<T extends CardLike>(
  name: string,
  positionId: string,
  cards: readonly T[],
  positions: readonly PositionLike[],
  options: { excludeId?: string } = {},
): T | null {
  return firstNameMatch(name, positionId, cards, positions, options, 'exact');
}

/** The first live card of the position whose name is a 'probable' match, or null. */
export function probableNameCard<T extends CardLike>(
  name: string,
  positionId: string,
  cards: readonly T[],
  positions: readonly PositionLike[],
  options: { excludeId?: string } = {},
): T | null {
  return firstNameMatch(name, positionId, cards, positions, options, 'probable');
}

/**
 * The first live card of `positionId` whose name compares as `wanted`. A
 * tombstoned position holds no live card; a position not in `positions` yet
 * (one this apply creates) compares by the full name key alone.
 */
function firstNameMatch<T extends CardLike>(
  name: string,
  positionId: string,
  cards: readonly T[],
  positions: readonly PositionLike[],
  options: { excludeId?: string },
  wanted: NameMatch,
): T | null {
  if (name.trim() === '') return null;
  const row = positions.find((position) => position.id === positionId);
  if (row !== undefined && !isLive(row)) return null;
  for (const card of cards) {
    if (!isLive(card) || card.position_id !== positionId || card.id === options.excludeId) {
      continue;
    }
    if (compareNames(name, card.name, row ?? null) === wanted) return card;
  }
  return null;
}

// ─── Notes: only what is new ─────────────────────────────────────────────────

/**
 * A heading holds what follows: `#` to `######` (the notes render `###`+ as
 * subheads; "#" and "##" are read as places too, the safe side). One that
 * names the card itself — a re-capture pasted under its own "## Knee Slide",
 * the "### <name>" a merge writes over what it brings (`novelNotes`'
 * titles) — is its title: left out, and never a place.
 */
const HEADING_RE = /^#{1,6}\s+\S/u;
/**
 * A whole line that names what follows: "**Setup:**", "**Finish**:", "**If he
 * turtles**", "If he sprawls:", "Turtle:" — at the note's left edge outside a
 * list it heads what follows; indented or bulleted, it heads the items after
 * it at its indent.
 */
// (Written so no two runs of spaces can share one: a line padded with
// thousands of spaces is matched in linear time.)
const LABEL_LINE_RE = /^(?:\*\*[^*]+\*\*(?:\s*:)?|[^:]{1,80}:(?:\s*\*+)?)\s*$/u;
const LIST_MARKER_RE = /^(?:[-*+]|\d+[.)])\s/u;
/** A list item that is only a label ("- **If X:**", "- Grips:"). */
const LABEL_ITEM_RE = /^(?:[-*+]|\d+[.)])\s+\**[^*\s].*:(?:\s*\*+)?\s*$/u;
/** A bold label at the head of a line ("- **If not:** kimura grip"). */
const LEADING_LABEL_RE = /^(?:[-*+]\s+|\d+[.)]\s+)?\*\*(.+?):\*\*/u;
const ARROW_RE = /→|->|=>/gu;

/** A notes line as comparable words: markers, bold and arrows folded away (`lineTokens`). */
export function normalizeNoteLine(line: string): string {
  const text = line
    .trim()
    .replace(/^(?:[-*+]\s+|\d+[.)]\s+)/u, '')
    .replace(ARROW_RE, ' to ')
    .replace(/[*_`#]/gu, ' ');
  const folded = lineTokens(text).join(' ');
  // Punctuation alone ("(-)", "…") is a line too: its own text.
  return folded !== '' ? folded : text.replace(/\s+/gu, ' ').trim().toLowerCase();
}

/** `title`: a heading naming the card — it closes sections, holds none, is not content. */
type LineKind = 'blank' | 'skip' | 'title' | 'header' | 'item';

/**
 * What a label line is: a condition ("If he posts:", "When he turtles:",
 * "Against the whizzer:", an Otherwise) follows the condition before it; a
 * continuation ("Then:", "Finish:", "Once the underhook is in:", "When you
 * land:") goes on inside the section it is in; any other label is a title
 * ("Setup:", "Stance:", "Two options:") that follows the title before it.
 */
type LabelKind = 'condition' | 'continuation' | 'title';

/** A notes line with its place in the note. */
interface NoteLine {
  raw: string;
  kind: LineKind;
  norm: string;
  /** A header's rank: 1–6 for `#`–`######`, 7 for a label or condition line. */
  level: number;
  /** An item's indent from the note's left edge (a tab counts four). */
  indent: number;
  /** An item that only labels the items after it at its own indent (the flat form). */
  labelItem: boolean;
  /** A header, or an item that is only a label: compared whole, never as a run of a longer line. */
  label: boolean;
  /**
   * Where the line sits: the headings, labels and parent items above it, in
   * the note's order, by their context keys (an Otherwise also "after" what
   * it follows). Two lines are in one place when these read as one, step for
   * step (`samePlace`).
   */
  path: string[];
  /** The line's own context key, for the lines under it. */
  key: string;
  /** An Otherwise: the index of the condition it follows; else -1. */
  follows: number;
  /** An item: the index of the item it sits under (across a label too); else -1. */
  parent: number;
  /** A header: the index of the line that closes it (the note's length when none). */
  end: number;
  /** A label item holding the flat items after it: the first of them; else -1. */
  holds: number;
  /** The lines its place names: the headers and items above it, what an Otherwise follows. */
  refs: number[];
}

// A rule (`RULE_RE`, markdown.ts) is never content ("--->" is); it ends every
// section above it. A rule or a provenance line is skipped (`isSkippedLine`,
// the renderer's own reading).

/** A label or condition line's rank: under every heading. */
const LABEL_LEVEL = 7;

function headerLevel(trimmed: string): number {
  const hashes = /^#+/u.exec(trimmed)?.[0].length ?? 0;
  return HEADING_RE.test(trimmed) ? hashes : LABEL_LEVEL;
}

/** A numbering before a label's words: "1.", "a)", "•", "Option 2 –". */
const ENUMERATOR_RE =
  /^(?:\d+[.)]|[a-z][.)]|[•·▪◦‣]|(?:option|case|step|variant)\s*\d+\s*(?:[:.)–—-]|$))\s*/iu;

/**
 * What a line's label says (after any numbering): the words before its first colon (markers,
 * heading hashes and bold gone; commas kept), or the whole line.
 */
function labelWords(raw: string): string {
  const text = raw
    .trim()
    .replace(/^(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+)/u, '')
    .replace(/[*_`]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(ENUMERATOR_RE, '');
  const colon = text.indexOf(':');
  const head = colon > 0 && colon <= 80 ? text.slice(0, colon) : text;
  return head.trim().toLowerCase();
}

/**
 * An Otherwise: it reads only after what it follows — "Otherwise", "Else (if
 * …)", "Or else", "Failing that", "Plan B", "No?", "Sinon", "If not" (",",
 * "then", "→", "(…)" or nothing after it, never "If not deep"), "If / When
 * that fails", "If it doesn't work", "If unsuccessful", "If he defends /
 * blocks it / counters".
 */
const OTHERWISE_RE =
  /^(?:otherwise|else|or else|failing (?:that|which)|plan [b-z]|(?:as a )?last resort|worst case|fallback|in (?:that|which) case|sinon|autrement)\b|^no\?|^(?:if|when) (?:not|that fails|it fails|(?:that|it) doesn['’]?t work|unsuccessful|(?:he|she|they) (?:defends?|blocks?(?: it| that)?|counters?|stops? it))\s*(?:[,(→]|->|=>|then\b|$)/u;

/**
 * The words an answer to the condition before it is made of: who, do /
 * does / can and their negations, yes / no, it works / fails, he defends /
 * blocks / counters it. A condition with nothing else ("If he doesn't",
 * "If yes", "If it does not work") is an Otherwise.
 */
const ELLIPSIS_WORDS = new Set([
  'the',
  'a',
  'an',
  'all',
  'else',
  'nothing',
  'none',
  'of',
  'both',
  'still',
  'possible',
  'impossible',
  'able',
  'unable',
  'opposite',
  'above',
  'first',
  'second',
  'last',
  'previous',
  'same',
  'other',
  'again',
  'luck',
  'any',
  'anything',
  'everything',
  'wrong',
  'go',
  'goes',
  'went',
  'gone',
  'get',
  'gets',
  'got',
  'out',
  'try',
  'tries',
  'tried',
  'attempt',
  'option',
  'one',
  'ones',
  'escape',
  'escapes',
  'escaped',
  'survive',
  'survives',
  'miss',
  'misses',
  'missed',
  'finish',
  'well',
  'anticipate',
  'anticipates',
  'there',
  'those',
  'these',
  'he',
  'she',
  'they',
  'it',
  'you',
  'i',
  'we',
  'him',
  'her',
  'them',
  'opponent',
  'partner',
  'hes',
  'shes',
  'theyre',
  'its',
  'thats',
  'that',
  'this',
  'so',
  'then',
  'either',
  'neither',
  'not',
  'no',
  'nope',
  'yes',
  'yeah',
  'do',
  'does',
  'did',
  'dont',
  'doesnt',
  'didnt',
  'can',
  'cant',
  'cannot',
  'could',
  'couldnt',
  'will',
  'wont',
  'would',
  'wouldnt',
  'should',
  'shouldnt',
  'is',
  'isnt',
  'are',
  'arent',
  'was',
  'wasnt',
  'has',
  'hasnt',
  'have',
  'havent',
  'work',
  'works',
  'worked',
  'working',
  'fail',
  'fails',
  'failed',
  'failing',
  'succeed',
  'succeeds',
  'succeeded',
  'success',
  'successful',
  'unsuccessful',
  'defend',
  'defends',
  'defended',
  'block',
  'blocks',
  'blocked',
  'counter',
  'counters',
  'countered',
  'stop',
  'stops',
  'stopped',
  'resist',
  'resists',
  'react',
  'reacts',
]);
const ELLIPSIS_HEAD_RE = /^(?:if|when|whenever|in case|unless|once|should)\b/u;

/** The words that point back at what came before ("If he blocks it", "When that happens"). */
const BACK_WORDS = new Set([
  'it',
  'its',
  'that',
  'thats',
  'this',
  'those',
  'these',
  'above',
  'previous',
  'same',
  'such',
]);

/**
 * "If he doesn't", "If yes", "If he blocks it with his elbow": a condition
 * with nothing of its own, or one that points back at what came before,
 * answers the condition before it.
 */
function isElliptical(words: string): boolean {
  const head = ELLIPSIS_HEAD_RE.exec(words);
  if (head === null) return false;
  const rest = words
    .slice(head[0].length)
    .replace(/['’]/gu, '')
    .split(/[^a-z0-9]+/u)
    .filter((word) => word !== '');
  return (
    rest.every((word) => ELLIPSIS_WORDS.has(word)) || rest.some((word) => BACK_WORDS.has(word))
  );
}

/**
 * Whether a label's words state a condition, an Otherwise or a continuation
 * ("If they flatten out", "Otherwise", "Then") — a part of a card, not a name.
 */
export function readsAsCondition(text: string): boolean {
  return labelKind(text) !== 'title';
}

/** An Otherwise line: what it says is the alternative of what comes before it. */
function isOtherwise(raw: string): boolean {
  const words = labelWords(raw);
  return OTHERWISE_RE.test(words) || isElliptical(words);
}

/** A label stating a condition: "If …", "When …", "Whenever …", "Unless …", "Against …", "Vs …". */
const CONDITION_RE = /^(?:if|when|whenever|unless|against|vs|versus|in case)\b/u;
/** A label going on with its section: "Then", "Next", "Finish", "After that", "Once …", "When you …". */
const CONTINUATION_RE =
  /^(?:then|next|finally|finish|finishes|finishing|to finish|after|afterwards|follow[- ]?ups?|from there|once|when (?:you|i|we))\b/u;

function labelKind(raw: string): LabelKind {
  const words = labelWords(raw);
  if (OTHERWISE_RE.test(words)) return 'condition';
  if (CONTINUATION_RE.test(words)) return 'continuation';
  return CONDITION_RE.test(words) ? 'condition' : 'title';
}

/**
 * An item that is a label and its answer on one line ("- **If X:** y", "- If
 * X: y"): the two parts, as "- If X:" with "y" under it says them.
 */
function inlineLabel(line: NoteLine): { label: string; answer: string } | null {
  if (line.kind !== 'item' || line.follows >= 0) return null;
  const text = line.raw.trim().replace(/^(?:[-*+]|\d+[.)])\s+/u, '');
  const bold = LEADING_LABEL_RE.exec(text);
  const colon = text.indexOf(':');
  const split =
    bold !== null
      ? { label: bold[1] ?? '', rest: text.slice(bold[0].length) }
      : colon > 0 && colon <= 60
        ? { label: text.slice(0, colon), rest: text.slice(colon + 1) }
        : null;
  if (split === null) return null;
  const label = normalizeNoteLine(split.label);
  const answer = normalizeNoteLine(split.rest);
  return label === '' || answer === '' ? null : { label, answer };
}

function indentOf(raw: string): number {
  return (/^\s*/u.exec(raw.replace(/\t/gu, '    '))?.[0] ?? '').length;
}

/**
 * The note's left edge: its least indented content line (blank, skipped and
 * title lines aside — `title(index)`).
 */
function noteEdge(
  raws: readonly string[],
  title: (index: number) => boolean = () => false,
): number {
  let edge = Number.POSITIVE_INFINITY;
  raws.forEach((raw, index) => {
    const trimmed = raw.trim();
    if (trimmed !== '' && !isSkippedLine(trimmed) && !title(index)) {
      edge = Math.min(edge, indentOf(raw));
    }
  });
  return Number.isFinite(edge) ? edge : 0;
}

/** A heading naming the card itself (or the card a merge brought): the note's title. */
function isTitleLine(trimmed: string, titles: ReadonlySet<string>): boolean {
  return (
    titles.size > 0 &&
    HEADING_RE.test(trimmed) &&
    titles.has(nameKey(trimmed.replace(/^#+\s+/u, '')))
  );
}

/** A line written from the note's left edge (`edge` columns of its indent gone). */
function fromEdge(raw: string, edge: number): string {
  if (edge === 0) return raw;
  const lead = /^\s*/u.exec(raw)?.[0] ?? '';
  const columns = lead.replace(/\t/gu, '    ');
  return `${columns.slice(Math.min(edge, columns.length))}${raw.slice(lead.length)}`;
}

/**
 * The place an Otherwise adds after what it follows, every step of it in
 * order: "@" never survives a note's folding, and the steps are written as
 * a list, so no line's own words (a ">" in it) can join two of them.
 */
function afterKey(parts: readonly string[]): string {
  return `@after ${JSON.stringify(parts)}`;
}

/**
 * The place of an Otherwise no card line is ever in, so what it holds is
 * always kept: one written as a label or heading (what it is the
 * alternative of is a whole tree — every condition before it, how deep it
 * sits), and one that follows nothing the reader can see (a note that
 * starts with one).
 */
const AFTER_UNKNOWN = '@after ?';

/** Rounds of keeping a little more before a misread kept text keeps the whole note. */
const WIDEN_PASSES = 24;

interface Placed {
  key: string;
  index: number;
}

/** A kept line the kept text reads in another place: the lines its place names there, and whether its own key moved. */
interface Misread {
  index: number;
  refs: number[];
  keyMoved: boolean;
}

interface OpenHeader extends Placed {
  level: number;
  /** A label's kind (null for a heading). */
  kind: LabelKind | null;
  /** Something sits under it already (a label with nothing under it titles the next). */
  filled: boolean;
  /**
   * An Otherwise: what it follows — every header it closed, then the last
   * item under them — as places above its own: an Otherwise is the same
   * only after the same tree.
   */
  chain: string[];
}

/** A header as the places it gives the lines under it: its chain, then itself. */
function headerContexts(header: OpenHeader): string[] {
  return [...header.chain, header.key];
}

/** An item of a list, as a list Otherwise reads what it follows. */
interface ListedItem extends Placed {
  /** A condition ("- If he posts: …", "- **When X:** …"). */
  condition: boolean;
  otherwise: boolean;
}

interface OpenItem extends Placed {
  indent: number;
  labelItem: boolean;
  /** A label item's kind (null for any other item). */
  kind: LabelKind | null;
  filled: boolean;
  /** The header line it was written under (a sibling is only one under the same). */
  scope: number;
  /** An Otherwise after what the reader cannot see: nothing under it is ever already there. */
  unknown: boolean;
}

const NO_TITLES: ReadonlySet<string> = new Set();

/**
 * Notes as lines in their place, read from the note's own left edge (a note
 * indented as a whole reads as if it were not):
 * - a heading holds everything until a heading of its rank or higher, but
 *   a heading with nothing under it yet titles the next, and "Then",
 *   "Finish"… go on inside the section above them;
 * - a label holds the lines until it is closed: a condition ("**If he
 *   posts:**", "When he turtles:") right under a condition closes it, a title
 *   ("Setup:", "Two options:") right under a title closes it; a label of
 *   another kind sits inside (so "Two options:" under a condition stays
 *   under it, "**If he posts:**" under "Setup:" too, and the next condition
 *   or title then sits inside as well — the safe side); a continuation
 *   ("Then:", "Finish:") closes nothing; a label with nothing under it yet
 *   titles the labels after it; a heading closes them all;
 * - an item holds the more indented items under it, across blank lines (a
 *   loose list) and across labels (it may be their parent, the safe side;
 *   in the note's order the label after it stays in the place of what
 *   follows); a label item ("- **If X:**", or an indented label or heading)
 *   holds the flat items after it at its indent, and closes the label item
 *   before it by the labels' rule;
 * - an Otherwise is placed after what it follows, all of it: a header after
 *   the condition it closes and the last item under it; an item after the
 *   item or label before it;
 * - a rule ("---", the line a merge writes before what it adds to a card
 *   that ends inside a section) ends every section: what follows it is at
 *   the note's top level.
 * A line's place lists what is above it in the note's order.
 */
function parseNotes(notes: string, titles: ReadonlySet<string> = NO_TITLES): NoteLine[] {
  const raws = notes.replace(/\r\n?/gu, '\n').split('\n');
  const trims = raws.map((raw) => raw.trim());
  const titled = trims.map((trimmed) => isTitleLine(trimmed, titles));
  const edge = noteEdge(raws, (index) => titled[index] === true);
  const indentAt = (index: number): number => indentOf(raws[index] ?? '') - edge;
  const kinds = trims.map((trimmed, index): LineKind => {
    if (trimmed === '') return 'blank';
    if (isSkippedLine(trimmed)) return 'skip';
    if (titled[index] === true) return 'title';
    const atEdge = indentAt(index) === 0 && !LIST_MARKER_RE.test(trimmed);
    if (atEdge && HEADING_RE.test(trimmed)) return 'header';
    return atEdge && LABEL_LINE_RE.test(trimmed) ? 'header' : 'item';
  });
  // The next item before a header, a title or a rule (a rule ends every section).
  const nextItem = (from: number): number => {
    for (let at = from + 1; at < raws.length; at += 1) {
      if (kinds[at] === 'item') return at;
      if (kinds[at] !== 'blank' && (kinds[at] !== 'skip' || RULE_RE.test(trims[at] ?? ''))) {
        return -1;
      }
    }
    return -1;
  };
  const lines: NoteLine[] = [];
  const headers: OpenHeader[] = [];
  let items: OpenItem[] = [];
  let scope = -1;
  let lastLabel: Placed | null = null;
  let lastRoot: Placed | null = null;
  // The items of each list so far (by scope, parent and indent): what a list
  // Otherwise is the alternative of.
  const listItems = new Map<string, ListedItem[]>();
  /** A step an Otherwise follows, by its own words and its part; null for another Otherwise. */
  const stepWords = (at: Placed, tag: string): string | null => {
    const line = lines[at.index];
    return line === undefined || isOtherwise(line.raw) ? null : `${tag}:${line.norm}`;
  };
  // The open headers and items in the note's order (each stack is in it already).
  const contexts = (): string[] => {
    const out: string[] = [];
    let h = 0;
    let i = 0;
    for (;;) {
      const header = headers[h];
      const item = items[i];
      if (header === undefined && item === undefined) return out;
      if (item === undefined || (header !== undefined && header.index < item.index)) {
        if (header !== undefined) out.push(...headerContexts(header));
        h += 1;
      } else {
        out.push(item.key);
        if (item.unknown) out.push(AFTER_UNKNOWN);
        i += 1;
      }
    }
  };
  raws.forEach((raw, index) => {
    const kind = kinds[index] ?? 'blank';
    const norm = kind === 'blank' || kind === 'skip' ? '' : normalizeNoteLine(raw);
    const line: NoteLine = {
      raw,
      kind,
      norm,
      level: 0,
      indent: 0,
      labelItem: false,
      label: false,
      path: [],
      key: '',
      follows: -1,
      parent: -1,
      end: raws.length,
      holds: -1,
      refs: [],
    };
    lines.push(line);
    if (kind === 'skip' && RULE_RE.test(trims[index] ?? '')) {
      for (const open of headers.splice(0)) {
        const header = lines[open.index];
        if (header !== undefined) header.end = index;
      }
      items = [];
      scope = index;
      lastLabel = null;
      lastRoot = null;
      return;
    }
    if (kind === 'title') {
      // The card's own title closes what a heading of its rank closes; it
      // holds nothing and is not content.
      const rank = headerLevel(trims[index] ?? '');
      let to = headers.length;
      while (to > 0 && (headers[to - 1]?.level ?? 0) >= rank) to -= 1;
      for (const open of headers.splice(to)) {
        const header = lines[open.index];
        if (header !== undefined) header.end = index;
      }
      items = [];
      scope = index;
      lastLabel = null;
      lastRoot = null;
      return;
    }
    if (kind === 'header') {
      const level = headerLevel(trims[index] ?? '');
      const labelKind_ = level === LABEL_LEVEL ? labelKind(raw) : null;
      // What it closes: a heading, every header of its rank or deeper; a
      // label, the last open label of its kind and what sits under it.
      let to = headers.length;
      if (level < LABEL_LEVEL) {
        // Every header of its rank or deeper — unless the one right above it
        // holds nothing yet (it titles this one) or this one goes on with it
        // ("### Finish" under "### If he posts").
        const top = headers[headers.length - 1];
        const goesOn = CONTINUATION_RE.test(labelWords(raw)) && !isOtherwise(raw);
        if (!goesOn && (top === undefined || top.filled)) {
          while (to > 0 && (headers[to - 1]?.level ?? 0) >= level) to -= 1;
        }
      } else if (labelKind_ !== 'continuation') {
        // Only the label right above it, never one past a label of another
        // kind (that one may sit inside it: "Two options:" > "If he posts:").
        const open = headers[headers.length - 1];
        if (
          open !== undefined &&
          open.level === LABEL_LEVEL &&
          open.filled &&
          open.kind === labelKind_
        ) {
          to = headers.length - 1;
        }
        // An open label item holding flat answers is closed the same way.
        const at = items.findLastIndex((item) => item.labelItem);
        const holder = items[at];
        if (holder !== undefined && holder.filled && holder.kind === labelKind_) {
          items = items.slice(0, at);
        }
      }
      const closed = headers.slice(to);
      for (const open of headers.splice(to)) {
        const header = lines[open.index];
        if (header !== undefined) header.end = index;
      }
      // A heading ends every list. Items stay across a label: in the note's
      // order, the label after an item is in the place of what follows it.
      if (level < LABEL_LEVEL) items = [];
      // A header's own place: the headers above it (the items it may sit
      // under are in the place of the lines under it).
      const path: string[] = headers.flatMap(headerContexts);
      let follows = -1;
      // An Otherwise follows everything it closes (the condition, a
      // sub-condition it titled, a "Then" inside it) and the last item.
      let chain: string[] = [];
      if (isOtherwise(raw)) {
        // Never already there (`AFTER_UNKNOWN`); kept, it keeps what it follows.
        chain = [AFTER_UNKNOWN];
        follows = (closed[0] ?? lastRoot)?.index ?? -1;
        path.push(AFTER_UNKNOWN);
      }
      const key = norm;
      const refs = headers.map((open) => open.index);
      if (follows >= 0) refs.push(follows);
      headers.push({
        level,
        key,
        index,
        kind: labelKind_,
        filled: false,
        chain,
      });
      scope = index;
      lastLabel = level === LABEL_LEVEL ? { key, index } : null;
      lastRoot = null;
      Object.assign(line, { level, path, key, follows, label: true, refs });
      return;
    }
    if (kind !== 'item') return;
    for (const header of headers) header.filled = true;
    const trimmed = trims[index] ?? '';
    const indent = indentAt(index);
    const next = nextItem(index);
    const label =
      LABEL_ITEM_RE.test(trimmed) ||
      (!LIST_MARKER_RE.test(trimmed) && (LABEL_LINE_RE.test(trimmed) || HEADING_RE.test(trimmed)));
    // The next line that is not blank: a label line right after a label item
    // with nothing under it is titled by it, like a label after a label.
    let after = index + 1;
    while (
      after < raws.length &&
      (kinds[after] === 'blank' || (kinds[after] === 'skip' && !RULE_RE.test(trims[after] ?? '')))
    ) {
      after += 1;
    }
    const titles = label && kinds[after] === 'header' && !HEADING_RE.test(trims[after] ?? '');
    const labelItem = label && ((next >= 0 && indentAt(next) === indent) || titles);
    const itemKind = label ? labelKind(raw) : null;
    let sibling: Placed | null = null;
    // The last item before this one at or under its indent (a condition's answer).
    let lastUnder: Placed | null = null;
    while (items.length > 0) {
      const top = items[items.length - 1];
      if (top === undefined || top.indent < indent) break;
      // At its indent, a label item holds the flat answers after it; a label
      // item after it closes it by the labels' rule, else sits under it.
      if (
        top.indent === indent &&
        top.labelItem &&
        (!labelItem || !top.filled || itemKind === 'continuation' || top.kind !== itemKind)
      ) {
        break;
      }
      items.pop();
      lastUnder ??= { key: top.key, index: top.index };
      if (top.indent === indent && top.scope === scope)
        sibling = { key: top.key, index: top.index };
    }
    for (const item of items) item.filled = true;
    const parent = items[items.length - 1]?.index ?? -1;
    const path = contexts();
    const refs = [...headers.map((open) => open.index), ...items.map((open) => open.index)];
    let key = norm;
    let follows = -1;
    let unknown = false;
    const root = items.length === 0;
    const list = `${scope}|${parent}|${indent}`;
    // Its list goes on after a sibling; else this item starts it.
    const listed = sibling === null ? [] : (listItems.get(list) ?? []);
    const otherwise = isOtherwise(raw);
    if (otherwise) {
      // After the conditions right before it in its list ("If A / If B /
      // Otherwise"), else the item before it ("if that fails"), with the
      // last line under it; else the item it answers as its first child,
      // else the label above it; after nothing seen, never already there.
      const group: Placed[] = [];
      for (let at = listed.length - 1; at >= 0; at -= 1) {
        const item = listed[at];
        if (item === undefined || !item.condition || item.otherwise) break;
        group.unshift(item);
      }
      const last = listed.at(-1);
      const answer = sibling !== null && lastUnder !== null && lastUnder.index !== sibling.index;
      // Each step tagged by its part (a sibling condition, the item before,
      // the line under it, the parent, the label above) and written by its
      // own words: no step can read as another part, and no place nests.
      const steps: [Placed, string][] =
        group.length > 0 ? group.map((at) => [at, 'c']) : last !== undefined ? [[last, 's']] : [];
      if (steps.length > 0 && answer && lastUnder !== null) steps.push([lastUnder, 'u']);
      if (steps.length === 0) {
        const anchor = root ? (lastRoot ?? lastLabel) : (items[items.length - 1] ?? null);
        if (anchor !== null) steps.push([anchor, !root ? 'p' : anchor === lastLabel ? 'l' : 's']);
      }
      const parts = steps.map(([at, tag]) => stepWords(at, tag));
      refs.push(...steps.map(([at]) => at.index));
      // Kept, it keeps what it follows (a chain back to its head).
      follows = steps[0]?.[0].index ?? -1;
      if (parts.length > 0 && parts.every((part): part is string => part !== null)) {
        const after = afterKey(parts);
        key = `${norm} ${after}`;
        path.push(after);
      } else {
        // After nothing seen, or after another Otherwise: never already there,
        // and nor is anything under it (across a label too), like a header's.
        key = `${norm} ${AFTER_UNKNOWN}`;
        path.push(AFTER_UNKNOWN);
        unknown = true;
      }
    }
    listed.push({
      key,
      index,
      condition: CONDITION_RE.test(labelWords(raw)),
      otherwise,
    });
    listItems.set(list, listed);
    if (root) lastRoot = { key, index };
    items.push({
      indent,
      key,
      index,
      labelItem,
      kind: itemKind,
      filled: false,
      scope,
      unknown,
    });
    Object.assign(line, {
      indent,
      labelItem,
      label,
      path,
      key,
      follows,
      parent,
      holds: labelItem ? (titles ? after : next) : -1,
      refs,
    });
  });
  return lines;
}

/**
 * The headings a note's title test reads (`isTitleLine`): each line as
 * parseNotes splits it, trimmed, that is a `#`–`######` heading, by its
 * words. A heading is the note's title when one of these names the card —
 * the notes formatter decides whether a titled reading can differ with this,
 * the matcher's own test, never an imitation of it.
 */
export function titleHeadingNames(notes: string): string[] {
  return notes
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((raw) => raw.trim())
    .filter((trimmed) => HEADING_RE.test(trimmed))
    .map((trimmed) => trimmed.replace(/^#+\s+/u, ''));
}

/**
 * How the matcher reads one non-blank line of a note: its kind and words, its
 * place (`path`, `key`), the lines it points at (as positions among the
 * note's non-blank lines), the order of its indent and rank among the note's
 * (not their widths), and the label + answer it says on one line. Two notes
 * whose readings are equal line for line read as the same note to the
 * matcher (`novelNotes`), whatever their blank lines, bullet markers, bold or
 * indent widths. Not every check reads through it: the Inbox's
 * `keepsEveryLine` compares lines as written (or both in the house format),
 * and the deck check's notes coverage splits on LF only and counts
 * `*Added from…*` text — equal readings can still differ there.
 */
export interface NoteReading {
  kind: string;
  norm: string;
  label: boolean;
  labelItem: boolean;
  path: readonly string[];
  key: string;
  /** A header's rank among the note's header levels (0 = the highest); -1 for other lines. */
  levelRank: number;
  /** An item's indent among the note's item indents (0 = the shallowest); -1 for other lines. */
  indentRank: number;
  parent: number;
  follows: number;
  holds: number;
  end: number;
  refs: readonly number[];
  inline: { label: string; answer: string } | null;
}

/**
 * The matcher's reading of a note, line by line (blank lines left out) —
 * read-only, for the notes formatter's safety net (`notesFormat.ts`): a
 * layout change is safe only when it leaves this reading as it was.
 */
export function noteReadings(notes: string, titles: readonly string[] = []): NoteReading[] {
  const titleKeys = new Set(titles.map(nameKey).filter((key) => key !== ''));
  const lines = parseNotes(notes, titleKeys);
  const position = new Map<number, number>();
  lines.forEach((line, index) => {
    if (line.kind !== 'blank') position.set(index, position.size);
  });
  const past = position.size;
  const at = (index: number): number => (index < 0 ? -1 : (position.get(index) ?? past));
  const levels = [
    ...new Set(lines.filter((line) => line.kind === 'header').map((line) => line.level)),
  ].sort((a, b) => a - b);
  const indents = [
    ...new Set(lines.filter((line) => line.kind === 'item').map((line) => line.indent)),
  ].sort((a, b) => a - b);
  return lines
    .filter((line) => line.kind !== 'blank')
    .map((line) => ({
      kind: line.kind,
      norm: line.norm,
      label: line.label,
      labelItem: line.labelItem,
      path: line.path,
      key: line.key,
      levelRank: line.kind === 'header' ? levels.indexOf(line.level) : -1,
      indentRank: line.kind === 'item' ? indents.indexOf(line.indent) : -1,
      parent: at(line.parent),
      follows: at(line.follows),
      holds: at(line.holds),
      end: at(line.end),
      refs: line.refs.map(at),
      inline: inlineLabel(line),
    }));
}

/** Words that carry nothing a condition turns on: articles, "if", "when", "then". */
const CONTEXT_FILLER = new Set(['the', 'a', 'an', 'if', 'when', 'whenever', 'then']);

function contextWords(context: string): string[] {
  return context.split(' ').filter((word) => word !== '' && !CONTEXT_FILLER.has(word));
}

/**
 * Two contexts (a heading, a label, a parent item) that read as one: the same
 * words once articles and "if / when / then" are gone ("Then if they frame on
 * the neck" / "If they frame on the neck"); two made only of those words
 * ("Then:", "When:") only when they are the same. Nothing looser: in this
 * sport one more word is often another place ("Reverse DLR", "Deep Half
 * Guard") or the opposite condition ("no knee shield", "foot off the hip").
 */
function sameContext(a: string, b: string): boolean {
  if (a === b) return true;
  const x = contextWords(a);
  const y = contextWords(b);
  return x.length > 0 && x.length === y.length && x.every((word, index) => word === y[index]);
}

/** Two places that read as one: step for step, each the same context (never after the unknown). */
function samePlace(card: readonly string[], note: readonly string[]): boolean {
  return (
    card.length === note.length &&
    !note.includes(AFTER_UNKNOWN) &&
    note.every((key, index) => sameContext(card[index] ?? '', key))
  );
}

export interface NovelNotes {
  /** The new notes minus every block the card already says, from the note's own left edge. */
  novel: string;
  /** The lines left out because the card already says them. */
  coveredLines: string[];
  /** Kept lines the card also says, but in another place (kept: it may be a new condition). */
  elsewhereLines: string[];
  /**
   * Kept lines the card already says in the same place: kept so what is new
   * reads in its place (the heading or label over new lines, a parent, what
   * an Otherwise follows, a label's first answer).
   */
  repeatedLines: string[];
  /** The kept lines that are new (those "in another place" too). */
  newLines: string[];
  /** The kept lines' indices in the new notes (split on line breaks). */
  keptIndices: number[];
}

/**
 * What a note adds to a card. A line is already there only when the card says
 * it IN THE SAME PLACE — the same line (case, accents, punctuation, markers,
 * the deck's abbreviations and synonyms aside) under the same headings,
 * labels and parent items, step for step and in that order (an Otherwise
 * after all it follows), each compared by `sameContext`. Nothing looser: not
 * a shorter line inside a longer one, not a line the card says under other
 * or more headings — what a note says in a place the card does not is kept
 * (repeating a line is the safe side; `elsewhereLines` says so). "- **If
 * X:** y" says what "If X:" with "y" under it says.
 *
 * Kept and left out block by block — an item with the items under it — and a
 * block with one new line is kept whole, so a kept line never loses its
 * parent; an Otherwise kept keeps the condition it follows, so a tree reads
 * whole; a heading or label stays when anything under it does, or, alone,
 * when the card lacks it; a rule stays between kept lines. Kept text is
 * verbatim from the note's own left edge, and reads as the note does: where
 * a kept line would read in another place, more is kept. Nothing new →
 * `novel` is ''.
 * `titles`: the card's own name (and the merged card's): a heading naming
 * one is a title, left out.
 */
export function novelNotes(
  newNotes: string,
  existingNotes: string,
  titles: readonly string[] = [],
): NovelNotes {
  const titleKeys = new Set(titles.map(nameKey).filter((key) => key !== ''));
  const known = new Map<string, string[][]>();
  // The card's labels and headings ("**X:**", "### X", "- **X:**", and the
  // "X" of "- **X:** y"): they say "X:" as a label, never "X" as a step
  // ("**Pull guard:**" over "- No!").
  const knownLabels = new Map<string, string[][]>();
  const learn = (into: Map<string, string[][]>, norm: string, path: string[]): void => {
    into.set(norm, [...(into.get(norm) ?? []), path]);
  };
  for (const line of parseNotes(existingNotes, titleKeys)) {
    if (line.norm === '' || line.kind === 'title') continue;
    learn(line.label ? knownLabels : known, line.norm, line.path);
    const inline = inlineLabel(line);
    if (inline !== null) {
      learn(knownLabels, inline.label, line.path);
      learn(known, inline.answer, [...line.path, inline.label]);
    }
  }
  const covered = (norm: string, path: readonly string[], asLabel = false): boolean =>
    (known.get(norm) ?? []).some((at) => samePlace(at, path)) ||
    (asLabel && (knownLabels.get(norm) ?? []).some((at) => samePlace(at, path)));
  const isNew = (line: NoteLine): boolean => {
    if (line.norm === '' || covered(line.norm, line.path, line.label)) return false;
    const inline = inlineLabel(line);
    return !(
      inline !== null &&
      covered(inline.label, line.path, true) &&
      covered(inline.answer, [...line.path, inline.label])
    );
  };

  const lines = parseNotes(newNotes, titleKeys);
  const keep = lines.map(() => false);
  // Blocks: an item at the top of its place with the items under it.
  const blockOf = new Map<number, readonly [number, number]>();
  for (let index = 0; index < lines.length; index += 1) {
    const root = lines[index];
    if (root === undefined || root.kind !== 'item') continue;
    let end = index + 1;
    for (let next = end; next < lines.length; next += 1) {
      const line = lines[next];
      if (line === undefined || line.kind === 'header') break;
      if (line.kind !== 'item') continue;
      const under =
        line.indent > root.indent ||
        (root.labelItem && line.indent === root.indent && !line.labelItem);
      if (!under) break;
      end = next + 1;
    }
    const block = [index, end] as const;
    let kept = false;
    for (let line = index; line < end; line += 1) {
      const at = lines[line];
      if (at?.kind !== 'item') continue;
      blockOf.set(line, block);
      if (isNew(at)) kept = true;
    }
    for (let line = index; line < end; line += 1) {
      if (lines[line]?.kind === 'item') keep[line] = kept;
    }
    index = end - 1;
  }
  const scopeEnd = (header: number): number => lines[header]?.end ?? lines.length;
  // A kept line keeps every item it sits under; an Otherwise kept keeps its
  // condition; a header stays with what it holds.
  const close = (): void => {
    for (let round = 0, changed = true; changed && round <= lines.length; round += 1) {
      changed = false;
      const mark = (line: number): void => {
        if (keep[line] !== true) {
          keep[line] = true;
          changed = true;
        }
      };
      lines.forEach((line, index) => {
        if (keep[index] !== true) return;
        for (let at = line.parent; at >= 0 && keep[at] !== true; at = lines[at]?.parent ?? -1) {
          mark(at);
        }
        // A label item holds the flat items after it only while its first one
        // follows it: kept, it keeps that one, so it reads as written.
        if (line.holds >= 0) mark(line.holds);
        if (line.follows < 0) return;
        const condition = lines[line.follows];
        if (condition?.kind === 'item') {
          // Every item of its list before it (and what sits under them).
          for (let at = line.follows; at < index; at += 1) {
            if (lines[at]?.kind === 'item') mark(at);
          }
        } else if (condition?.kind === 'header') {
          mark(line.follows);
          for (let at = line.follows + 1; at < scopeEnd(line.follows); at += 1) {
            if (lines[at]?.kind === 'item') mark(at);
          }
        }
      });
      for (let index = lines.length - 1; index >= 0; index -= 1) {
        const header = lines[index];
        if (header === undefined || header.kind !== 'header' || keep[index] === true) continue;
        let holdsItems = false;
        let holdsKept = false;
        for (let next = index + 1; next < scopeEnd(index); next += 1) {
          if (lines[next]?.kind === 'item') holdsItems = true;
          if (keep[next] === true) holdsKept = true;
        }
        if (holdsKept || (!holdsItems && isNew(header))) mark(index);
      }
    }
  };
  close();

  /** The kept text as written, and the note line each written line is (-1: a blank line). */
  const render = (): { out: string[]; from: number[] } => {
    const out: string[] = [];
    const from: number[] = [];
    const write = (text: string, index: number): void => {
      out.push(text);
      from.push(index);
    };
    // A rule or a title between kept lines stays: it ends the sections before it.
    const keptAfter = lines.map(() => false);
    for (let index = lines.length - 2; index >= 0; index -= 1) {
      keptAfter[index] = keptAfter[index + 1] === true || keep[index + 1] === true;
    }
    const firstKept = keep.indexOf(true);
    const separates = (line: NoteLine, index: number): boolean =>
      (line.kind === 'title' || (line.kind === 'skip' && RULE_RE.test(line.raw.trim()))) &&
      firstKept >= 0 &&
      index > firstKept &&
      keptAfter[index] === true;
    // Written from the kept text's own left edge: its content's (a title or
    // a rule between kept lines is no part of it, as when the note is read).
    const edge = lines.reduce(
      (least, line, index) => (keep[index] === true ? Math.min(least, indentOf(line.raw)) : least),
      Number.POSITIVE_INFINITY,
    );
    lines.forEach((line, index) => {
      if (line.kind === 'blank') {
        if (out.length > 0 && out.at(-1) !== '') write('', -1);
      } else if (line.kind === 'skip') {
        if (separates(line, index)) {
          if (out.at(-1) !== '') write('', -1);
          write(line.raw.trim(), index);
          write('', -1);
        }
      } else if (keep[index] === true || (line.kind === 'title' && separates(line, index))) {
        write(fromEdge(line.raw, edge).trimEnd(), index);
      }
    });
    while (out.at(-1) === '') {
      out.pop();
      from.pop();
    }
    return { out, from };
  };

  // The kept text reads as the note does: every kept line in its own place.
  // A line left out can move one that stays (a label item whose answers are
  // gone titles the next label; a list's conditions run on past a step that
  // is gone), so while one reads elsewhere, more is kept — the line left out
  // nearest above its place, then all from what its place names, then its
  // part of the note between rules, then the whole note.
  const content = (index: number): boolean =>
    lines[index]?.kind === 'item' || lines[index]?.kind === 'header';
  /** The kept lines the kept text reads in another place, with the lines it names there. */
  const misreads = (): Misread[] => {
    const { out, from } = render();
    const read = parseNotes(out.join('\n'), titleKeys);
    const wrong: Misread[] = [];
    read.forEach((there, row) => {
      const index = from[row] ?? -1;
      const line = lines[index];
      if (line === undefined || keep[index] !== true || readsAlike(line, there)) return;
      wrong.push({
        index,
        refs: there.refs.map((ref) => from[ref] ?? -1).filter((ref) => ref >= 0),
        keyMoved: there.key !== line.key,
      });
    });
    return wrong;
  };
  const keepRange = (first: number, last: number): boolean => {
    let grew = false;
    for (let at = Math.max(0, first); at <= last && at < lines.length; at += 1) {
      if (content(at) && keep[at] !== true) {
        keep[at] = true;
        grew = true;
      }
    }
    return grew;
  };
  // Each line's part of the note: from the rule before it to the rule after it.
  const isRule = (index: number): boolean =>
    lines[index]?.kind === 'skip' && RULE_RE.test(lines[index]?.raw.trim() ?? '');
  const partStart = lines.map(() => 0);
  const partEnd = lines.map(() => lines.length - 1);
  for (let index = 1; index < lines.length; index += 1) {
    partStart[index] = isRule(index - 1) ? index : (partStart[index - 1] ?? 0);
  }
  for (let index = lines.length - 2; index >= 0; index -= 1) {
    partEnd[index] = isRule(index + 1) ? index : (partEnd[index + 1] ?? lines.length - 1);
  }
  /** The content line left out nearest above a line, in its part of the note; else -1. */
  const leftOutAbove = (index: number): number => {
    for (let at = index - 1; at >= (partStart[index] ?? 0); at -= 1) {
      if (content(at) && keep[at] !== true) return at;
    }
    return -1;
  };
  /**
   * The lines left out that most likely move a kept line: for each line its
   * place names in the note but not in the kept text, or the other way round
   * (a label item that now titles the label after it, a label left empty, a
   * condition a list Otherwise now reads after), the first line left out
   * under it — its own first answer, the step that bounded a list; else the
   * line left out nearest above.
   */
  const likelyCauses = ({ index, refs, keyMoved }: Misread): number[] => {
    const causes = new Set<number>();
    // An Otherwise that reads after other steps: the step left out that
    // bounded them is the line left out nearest above it (below).
    if (!keyMoved) {
      const inNote = new Set(lines[index]?.refs ?? []);
      const inKept = new Set(refs);
      for (const ref of [...inNote, ...inKept]) {
        if (inNote.has(ref) && inKept.has(ref)) continue;
        // The first line left out after it: its own first answer, when that
        // sits under it (a label item that now titles the label after it).
        let first = -1;
        for (let at = ref + 1; at < index; at += 1) {
          if (content(at) && keep[at] !== true) {
            first = at;
            break;
          }
        }
        const ownAnswer = first >= 0 && lines[first]?.parent === ref;
        if (!inNote.has(ref) && lines[ref]?.kind === 'item' && !ownAnswer) {
          // A parent only the kept text gives the line: what ended its scope
          // in the note is the item left out nearest above the line at its
          // indent or less (a bulleted label's flat answer, which brings its
          // label, swept by the edge label after it).
          const limit = lines[ref]?.indent ?? 0;
          for (let at = index - 1; at > ref; at -= 1) {
            if (
              lines[at]?.kind === 'item' &&
              keep[at] !== true &&
              (lines[at]?.indent ?? 0) <= limit
            ) {
              causes.add(at);
              break;
            }
          }
          continue;
        }
        if (first >= 0) causes.add(first);
      }
    }
    if (causes.size === 0) {
      const above = leftOutAbove(index);
      if (above >= 0) causes.add(above);
    }
    return [...causes];
  };
  /** Keeps a little more for a kept line that reads elsewhere, the `tried`th way on; whether it did. */
  const widen = (misread: Misread, tried: number): boolean => {
    const { index, refs } = misread;
    const readFrom = Math.min(index, ...(lines[index]?.refs ?? []), ...refs);
    const causes = (): boolean =>
      likelyCauses(misread).reduce((grew, at) => keepRange(at, at) || grew, false);
    const steps = [
      causes,
      causes,
      (): boolean => keepRange(readFrom, index),
      (): boolean => keepRange(partStart[index] ?? 0, partEnd[index] ?? lines.length - 1),
      (): boolean => keepRange(0, lines.length - 1),
    ];
    for (let step = Math.min(tried, steps.length - 1); step < steps.length; step += 1) {
      if (steps[step]?.() === true) return true;
    }
    return false;
  };
  const tries = new Map<number, number>();
  for (let pass = 0; pass <= lines.length; pass += 1) {
    const some = keep.some((kept, index) => kept && content(index));
    const all = lines.every((_line, index) => keep[index] === true || !content(index));
    if (!some || all) break;
    const wrong = misreads();
    if (wrong.length === 0) break;
    // The first misread line each way in turn, as often as it takes; each
    // later one only its likely causes, when they are below the last line
    // widened for (else it waits: what was just kept may set it right).
    let fence = -1;
    let grew = false;
    wrong.forEach((misread, order) => {
      const { index } = misread;
      const tried = pass >= WIDEN_PASSES ? Number.POSITIVE_INFINITY : (tries.get(index) ?? 0);
      if (order === 0) {
        tries.set(index, tried + 1);
        if (widen(misread, tried)) grew = true;
        fence = index;
        return;
      }
      const causes = likelyCauses(misread);
      if (tried > 0 || causes.length === 0 || causes.some((at) => at < fence)) return;
      for (const at of causes) keep[at] = true;
      tries.set(index, 1);
      grew = true;
      fence = index;
    });
    if (!grew) break;
    close();
  }

  // The card says a line in the same place as far as anyone can tell — what
  // follows an Otherwise the reader cannot match aside: kept, never "in
  // another place".
  const sameSpot = (norm: string, path: readonly string[]): boolean =>
    (known.get(norm) ?? []).some(
      (at) =>
        at.length === path.length && path.every((key, step) => sameContext(at[step] ?? '', key)),
    );
  const coveredLines: string[] = [];
  const elsewhereLines: string[] = [];
  const repeatedLines: string[] = [];
  const newLines: string[] = [];
  const keptIndices: number[] = [];
  lines.forEach((line, index) => {
    if (line.kind === 'blank' || line.kind === 'skip' || line.kind === 'title') return;
    if (keep[index] === true) keptIndices.push(index);
    // A line whose words fold to nothing ("***", "- * * *") is in no list, like a rule.
    if (line.norm === '') return;
    if (keep[index] !== true) {
      coveredLines.push(line.raw.trim());
    } else if (!isNew(line)) {
      repeatedLines.push(line.raw.trim());
    } else {
      newLines.push(line.raw.trim());
      if (
        line.kind === 'item' &&
        known.has(line.norm) &&
        !covered(line.norm, line.path) &&
        !sameSpot(line.norm, line.path)
      ) {
        elsewhereLines.push(line.raw.trim());
      }
    }
  });
  return {
    novel: render().out.join('\n'),
    coveredLines,
    elsewhereLines,
    repeatedLines,
    newLines,
    keptIndices,
  };
}

/**
 * Two readings of one line: the same key and place, step for step. Its kind
 * aside: a label line kept alone at the kept text's edge is an edge label in
 * the same place, and were it to hold other lines, theirs would show it.
 */
function readsAlike(line: NoteLine, there: NoteLine | undefined): boolean {
  return (
    there !== undefined &&
    there.key === line.key &&
    there.path.length === line.path.length &&
    there.path.every((key, at) => key === line.path[at])
  );
}

/**
 * Whether `added`, written after `notes`, reads as it does alone — and the
 * notes as they did before: every line of both in its own place.
 */
function readsAsWritten(notes: string, added: string, titles: ReadonlySet<string>): boolean {
  const before = parseNotes(notes, titles);
  const alone = parseNotes(added, titles);
  const both = parseNotes(`${notes}\n\n${added}`, titles);
  const after = both.slice(-alone.length);
  return (
    before.every((line, index) => readsAlike(line, both[index])) &&
    alone.every((line, index) => readsAlike(line, after[index]))
  );
}

/**
 * Text from its own left edge (its indents kept relative), blank lines at
 * either end gone; `titles` as `novelNotes` reads them (a heading naming the
 * card is no part of the edge).
 */
export function atOwnEdge(text: string, titles: readonly string[] = []): string {
  const raws = text.replace(/\r\n?/gu, '\n').split('\n');
  const titleKeys = new Set(titles.map(nameKey).filter((key) => key !== ''));
  const edge = noteEdge(raws, (index) => isTitleLine(raws[index]?.trim() ?? '', titleKeys));
  const joined = raws
    .map((raw) => (raw.trim() === '' ? '' : fromEdge(raw, edge).trimEnd()))
    .join('\n');
  // The blank lines at either end, counted off (no backtracking over a long run of them).
  let start = 0;
  let end = joined.length;
  while (start < end && joined[start] === '\n') start += 1;
  while (end > start && joined[end - 1] === '\n') end -= 1;
  return joined.slice(start, end);
}

/**
 * Append new content under existing notes with a blank-line separator — and
 * a rule ("---") first when, written after them, it would read in another
 * place (inside the card's last section, an Otherwise after the card's last
 * step) or move one of the card's lines: what is added keeps its own place
 * (the notes render the rule as nothing; `novelNotes` reads what follows it
 * at the top level). It is written from its own left edge, at the card's (a
 * card indented as a whole keeps its own reading). `titles`: the card's own
 * name (and a merged card's), read as `novelNotes` reads them — a heading
 * naming one is no line and no part of the card's edge.
 */
export function appendNotes(
  existingNotes: string,
  added: string,
  titles: readonly string[] = [],
): string {
  const add = atOwnEdge(added, titles);
  if (add === '') return existingNotes;
  const base = existingNotes.trimEnd();
  if (base === '') return add;
  const titleKeys = new Set(titles.map(nameKey).filter((key) => key !== ''));
  const rows = base.replace(/\r\n?/gu, '\n').split('\n');
  const edge = noteEdge(rows, (index) => isTitleLine(rows[index]?.trim() ?? '', titleKeys));
  const indent = ' '.repeat(edge);
  const placed = add
    .split('\n')
    .map((line) => (line === '' ? line : `${indent}${line}`))
    .join('\n');
  return readsAsWritten(base, placed, titleKeys)
    ? `${base}\n\n${placed}`
    : `${base}\n\n${indent}---\n\n${placed}`;
}

// ─── Merging fields: only the card's blanks ──────────────────────────────────

/** The card fields a merge may fill. */
export interface CardFields {
  type: string | null;
  leads_to: string | null;
  trigger: string | null;
  priority: number | null;
  cue: string | null;
}

export const CARD_FIELD_KEYS = ['type', 'leads_to', 'trigger', 'priority', 'cue'] as const;

function isBlank(value: string | number | null | undefined): boolean {
  return (
    value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
  );
}

/**
 * A card's fields after a merge: the card keeps every value it has (its
 * trigger is its Review question), and only its blank fields take the
 * incoming value. `filled` names the fields that changed.
 */
export function fillBlankFields(
  card: CardFields,
  incoming: Partial<CardFields>,
): { fields: CardFields; filled: (keyof CardFields)[] } {
  const fields: CardFields = { ...card };
  const filled: (keyof CardFields)[] = [];
  for (const key of CARD_FIELD_KEYS) {
    const value = incoming[key];
    if (!isBlank(card[key]) || isBlank(value) || value === undefined) continue;
    if (key === 'priority') fields.priority = typeof value === 'number' ? value : null;
    else fields[key] = typeof value === 'string' ? value : null;
    filled.push(key);
  }
  return { fields, filled };
}

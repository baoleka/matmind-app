/**
 * "Find duplicates", the deck check (SPEC §3 "One card per move per
 * position", §7 Library): which pairs of existing review cards could be one
 * move, what the AI judge is asked and answers (`POST /api/ai/dedup`), what
 * each verdict leads to, and the pairs the owner chose to keep apart. Pure,
 * shared by the worker (the judge, the keep-pairs route) and the app (the
 * sheet). The matcher itself is shared/dedup.ts.
 */
import { z } from 'zod';
import {
  bothEndsPartners,
  compareNames,
  resolveLeadsTo,
  nameTokens,
  normalizeNoteLine,
  placeTokens,
  type PositionLike,
} from './dedup';
import { clipText } from './clip';
import { isReviewCard } from './reviewCard';
import type { TechniqueRow } from './types';

// ─── Candidate pairs ─────────────────────────────────────────────────────────

/** Why two cards were put side by side. */
export type DeckSignal =
  'exact' | 'probable' | 'both-ends' | 'similar-name' | 'shared-notes' | 'similar-trigger';

export interface DeckPair {
  /** `pairKey(aId, bId)`. */
  key: string;
  aId: string;
  bId: string;
  signal: DeckSignal;
}

/** One key per unordered pair of card ids (a space: no id holds one, §3 sanitizeId). */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a} ${b}` : `${b} ${a}`;
}

/** Thresholds for the weaker signals (a pair the AI is then asked about). */
export const DECK_NAME_DICE = 0.75;
export const DECK_NOTES_COVERAGE = 0.6;
export const DECK_TRIGGER_DICE = 0.6;

function dice(a: readonly string[], b: readonly string[]): number {
  const left = new Set(a);
  const right = new Set(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return (2 * shared) / (left.size + right.size);
}

/** The share of `a`'s substantial notes lines (3+ words) that `b` also says. */
function notesCoverage(a: string, b: string): number {
  const lines = (notes: string): string[] =>
    notes
      .split('\n')
      .map(normalizeNoteLine)
      .filter((line) => line.split(' ').length >= 3);
  const mine = lines(a);
  if (mine.length === 0) return 0;
  const theirs = new Set(lines(b));
  return mine.filter((line) => theirs.has(line)).length / mine.length;
}

/**
 * Whether two cards pass the check's two refusals: two card types (never
 * paired), or one position with two different destinations ("Knee Cut" to
 * Side Control and to Mount: asked, never merged — and the judge's "sure" is
 * capped there too). A pair the check refuses alone must not be merged
 * through a third card either: a merge group is made only of cards that pass
 * these two refusals two by two (max review run 3, deckRun.ts:303) — and,
 * in the run, none the judge called two moves (deckRun.ts `mergeable`).
 * Across positions nothing more is asked: a repeat of a transition's start
 * card and the card at its other end are one move, though only the start
 * card names the edge. Known limit: a chain of transitions (A from P1 to P2,
 * B from P2 to P3, C at P3), each pair judged sure, joins two starting
 * positions — the Undo puts them back.
 */
export function mergeableCards(
  a: TechniqueRow,
  b: TechniqueRow,
  positions: readonly PositionLike[],
): boolean {
  if (!typesCompatible(a.type, b.type)) return false;
  if (a.position_id !== b.position_id) return true;
  const toA = resolveLeadsTo(a.leads_to, positions);
  const toB = resolveLeadsTo(b.leads_to, positions);
  return toA === null || toB === null || toA === toB;
}

/** Two card types that could be one move: the same, or one of them unset. */
function typesCompatible(a: string | null, b: string | null): boolean {
  const left = (a ?? '').trim();
  const right = (b ?? '').trim();
  return left === '' || right === '' || left === right;
}

/**
 * The pairs of live review cards the deck check looks at: in one position,
 * with compatible types, and a signal — the same name (exact or probable),
 * close names, shared notes or near-identical triggers; and the transitions
 * filed from both ends (by name only — `bothEndsPartners` reads no trigger
 * since 8bc0820, which matched too widely). Pairs in `keep` (the owner's
 * "Keep both") are left out. Reference pages are never paired.
 */
export function deckCandidatePairs(
  cards: readonly TechniqueRow[],
  positions: readonly PositionLike[],
  keep: ReadonlySet<string> = new Set(),
): DeckPair[] {
  const livePositions = new Map(
    positions.filter((row) => row.deleted_at === null).map((row) => [row.id, row] as const),
  );
  const live = cards.filter(
    (card) => card.deleted_at === null && livePositions.has(card.position_id) && isReviewCard(card),
  );
  const pairs = new Map<string, DeckPair>();
  const add = (a: TechniqueRow, b: TechniqueRow, signal: DeckSignal): void => {
    const key = pairKey(a.id, b.id);
    if (keep.has(key) || pairs.has(key)) return;
    const [aId, bId] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
    pairs.set(key, { key, aId, bId, signal });
  };
  live.forEach((a, index) => {
    const position = livePositions.get(a.position_id) ?? null;
    for (const b of live.slice(index + 1)) {
      if (b.position_id !== a.position_id || !typesCompatible(a.type, b.type)) continue;
      const names = compareNames(a.name, b.name, position);
      if (names !== null) {
        // One name, two destinations ("Knee Cut" to Side Control, to Mount):
        // not certain — the judge (or the user) says, never a merge alone.
        const toA = resolveLeadsTo(a.leads_to, positions);
        const toB = resolveLeadsTo(b.leads_to, positions);
        add(
          a,
          b,
          names === 'exact' && toA !== null && toB !== null && toA !== toB ? 'probable' : names,
        );
        continue;
      }
      if (dice(placeTokens(a.name, position), placeTokens(b.name, position)) >= DECK_NAME_DICE) {
        add(a, b, 'similar-name');
      } else if (
        Math.max(notesCoverage(a.notes_md, b.notes_md), notesCoverage(b.notes_md, a.notes_md)) >=
        DECK_NOTES_COVERAGE
      ) {
        add(a, b, 'shared-notes');
      } else if (
        dice(nameTokens(a.trigger ?? ''), nameTokens(b.trigger ?? '')) >= DECK_TRIGGER_DICE
      ) {
        add(a, b, 'similar-trigger');
      }
    }
    for (const partner of bothEndsPartners(a, live, positions, 'name')) {
      if (typesCompatible(a.type, partner.type)) add(a, partner, 'both-ends');
    }
  });
  return [...pairs.values()].sort((x, y) => x.key.localeCompare(y.key));
}

// ─── The judge's contract (POST /api/ai/dedup) ───────────────────────────────

/** Most pairs one request judges; a bigger deck check sends several requests. */
export const DECK_PAIRS_MAX = 25;
/** Longest notes a card shows the judge, in characters. */
export const DECK_NOTES_MAX = 1200;

/**
 * A card or position id: no length cap, like the push schema's — ids are
 * `sanitizeId(name)` and names have none. A cap here (200) refused every
 * batch and every "Keep both" holding a longer id, on every run (max review
 * run 3, deckCheck.ts:197). The requests stay bounded by their counts.
 */
const idSchema = z.string().min(1);

export const deckCardBriefSchema = z.object({
  id: idSchema,
  positionId: idSchema,
  name: z.string().min(1).max(200),
  type: z.string().max(60).nullable(),
  trigger: z.string().max(400).nullable(),
  // A position id, as stored (uncapped, like every id): cut, it resolved to no position.
  leadsTo: idSchema.nullable(),
  notesMd: z.string().max(DECK_NOTES_MAX + 1),
});

export const deckRequestSchema = z.object({
  positions: z.array(z.object({ id: idSchema, name: z.string().min(1).max(200) })).max(100),
  cards: z
    .array(deckCardBriefSchema)
    .min(2)
    .max(2 * DECK_PAIRS_MAX),
  pairs: z
    .array(z.object({ key: z.string().min(1), aId: idSchema, bId: idSchema }))
    .min(1)
    .max(DECK_PAIRS_MAX),
});

export const deckRelationSchema = z.enum(['same', 'variant', 'distinct']);
export const deckConfidenceSchema = z.enum(['high', 'medium', 'low']);

export const deckVerdictSchema = z.object({
  key: z.string(),
  reason: z.string(),
  relation: deckRelationSchema,
  confidence: deckConfidenceSchema,
});

export const deckResponseSchema = z.object({ verdicts: z.array(deckVerdictSchema) });

export type DeckCardBrief = z.infer<typeof deckCardBriefSchema>;
export type DeckRequest = z.infer<typeof deckRequestSchema>;
export type DeckVerdict = z.infer<typeof deckVerdictSchema>;
export type DeckResponse = z.infer<typeof deckResponseSchema>;

/**
 * A card as the judge reads it, every field within the request schema's
 * limits (a long trigger never fails the whole check): the text clipped, the
 * ids as stored (uncapped). `leadsTo`: the destination as the app resolved it
 * (a position id), else none.
 */
export function deckCardBrief(card: TechniqueRow, leadsTo: string | null = null): DeckCardBrief {
  return {
    id: card.id,
    positionId: card.position_id,
    name: clipText(card.name, 200),
    type: card.type === null ? null : clipText(card.type, 60),
    trigger: card.trigger === null ? null : clipText(card.trigger, 400),
    leadsTo,
    notesMd: clipText(card.notes_md, DECK_NOTES_MAX + 1),
  };
}

// ─── What a verdict leads to ─────────────────────────────────────────────────

export type DeckOutcome = 'auto-merge' | 'ask' | 'hide';

/**
 * - the same name in the position, or the AI sure it is the same move →
 *   merged for the user (with an Undo);
 * - the same move without certainty, or a variant → the user's call;
 * - the AI sure they are distinct → not shown;
 * - no verdict (no AI this run, or none for this pair) → only the strong
 *   signals (a probable name, both ends) are asked; the weak ones are not.
 */
export function resolveDeckPair(pair: DeckPair, verdict: DeckVerdict | undefined): DeckOutcome {
  if (pair.signal === 'exact') return 'auto-merge';
  if (verdict !== undefined) {
    if (verdict.relation === 'distinct') return 'hide';
    if (verdict.relation === 'same' && verdict.confidence === 'high') return 'auto-merge';
    return 'ask';
  }
  return pair.signal === 'probable' || pair.signal === 'both-ends' ? 'ask' : 'hide';
}

// ─── The owner's "Keep both" (GET / PUT /api/dedup/keep) ──────────────────────

/** The most pairs kept apart (the server refuses more). */
export const KEEP_PAIRS_MAX = 2000;

export const keepPairSchema = z.tuple([idSchema, idSchema]);
export const keepPairsResponseSchema = z.object({ pairs: z.array(keepPairSchema) });
export const keepPairsPatchSchema = z.object({
  add: z.array(keepPairSchema).max(200).optional(),
  remove: z.array(keepPairSchema).max(200).optional(),
});

export type KeepPair = z.infer<typeof keepPairSchema>;
export type KeepPairsPatch = z.infer<typeof keepPairsPatchSchema>;

/** A pair in its one stored order, or null for one card twice. */
export function normalizeKeepPair(a: string, b: string): KeepPair | null {
  if (a === b) return null;
  return a < b ? [a, b] : [b, a];
}

/** Stored text → pairs, leniently (anything malformed is dropped), sorted, unique. */
export function parseKeepPairs(raw: string | null): KeepPair[] {
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out = new Map<string, KeepPair>();
  for (const item of parsed) {
    const pair = keepPairSchema.safeParse(item);
    if (!pair.success) continue;
    const normal = normalizeKeepPair(pair.data[0], pair.data[1]);
    if (normal !== null) out.set(pairKey(normal[0], normal[1]), normal);
  }
  return [...out.values()].sort((x, y) => pairKey(x[0], x[1]).localeCompare(pairKey(y[0], y[1])));
}

/** The kept pairs after a patch (removals first, then additions), sorted, unique. */
export function applyKeepPatch(current: readonly KeepPair[], patch: KeepPairsPatch): KeepPair[] {
  const out = new Map(current.map((pair) => [pairKey(pair[0], pair[1]), pair] as const));
  for (const [a, b] of patch.remove ?? []) out.delete(pairKey(a, b));
  for (const [a, b] of patch.add ?? []) {
    const normal = normalizeKeepPair(a, b);
    if (normal !== null) out.set(pairKey(normal[0], normal[1]), normal);
  }
  return [...out.values()].sort((x, y) => pairKey(x[0], x[1]).localeCompare(pairKey(y[0], y[1])));
}

/** The kept pairs as the keys `deckCandidatePairs` leaves out. */
export function keepPairKeys(pairs: readonly KeepPair[]): Set<string> {
  return new Set(pairs.map(([a, b]) => pairKey(a, b)));
}

/**
 * Running "Find duplicates" (SPEC §7 Library): read the deck, find the pairs
 * of review cards that could be one move (shared/deckCheck.ts), ask the AI
 * judge about every pair that is not already certain, in batches, and sort
 * each pair: merged for the user (an exact repeat, or the judge sure),
 * the user's call (the judge unsure, a variant; without the judge, a probable
 * name or both ends), or not shown. The survivor of each pair is chosen
 * (shared/cardMerge.ts). Nothing is written here: the sheet merges.
 */
import { chooseSurvivor, type MergeSnapshot } from '../../../shared/cardMerge';
import { clipText } from '../../../shared/clip';
import {
  DECK_PAIRS_MAX,
  deckCandidatePairs,
  deckCardBrief,
  keepPairKeys,
  mergeableCards,
  pairKey,
  resolveDeckPair,
  type DeckPair,
  type DeckRequest,
  type DeckResponse,
  type DeckVerdict,
  type KeepPair,
} from '../../../shared/deckCheck';
import { resolveLeadsTo } from '../../../shared/dedup';
import { isReviewCard } from '../../../shared/reviewCard';
import type { PositionRow, SrsStateRow, TechniqueRow } from '../../../shared/types';

export interface DeckData {
  positions: PositionRow[];
  techniques: TechniqueRow[];
  srs: SrsStateRow[];
}

/** One pair the check shows: what it is, which card stays, and why. */
export interface DeckFinding {
  pair: DeckPair;
  outcome: 'auto-merge' | 'ask';
  survivor: TechniqueRow;
  absorbed: TechniqueRow;
  /** The judge's reason, when it judged this pair. */
  reason: string | null;
}

/**
 * How the judge took part: it judged every pair asked; it could not be
 * reached; it failed before judging any; it judged some, then failed.
 */
export type JudgeOutcome = 'done' | 'unavailable' | 'failed' | 'partial';

export interface DeckRunResult {
  /** Live review cards checked. */
  cards: number;
  findings: DeckFinding[];
  judge: JudgeOutcome;
  /**
   * Which card of a group (two or more) the merges keep: the card where the
   * move starts when one leads into another's position (it carries the
   * edge), else `chooseSurvivor`'s stronger history — over the whole group.
   */
  choose: (ids: readonly string[]) => string;
  /** Each card's `updated_at` as the check read it: a card changed since is not merged for the user. */
  versions: ReadonlyMap<string, string>;
  /** The owner's kept pairs (`pairKey`): never merged or asked, however a chain re-points them. */
  kept: ReadonlySet<string>;
  /** The pairs whose merge the owner undid (`DeckRunDeps.undone`): never merged for them again. */
  undone: ReadonlySet<string>;
  /**
   * Whether two cards could be one by the check's own rules (`mergeableCards`)
   * and the judge did not call them two moves.
   */
  mergeable: (aId: string, bId: string) => boolean;
}

/** Where a running check is: the judge's wait is the long one, so it is said. */
export interface DeckProgress {
  phase: 'judging';
  /** Pairs the judge is asked about. */
  pairs: number;
}

export interface DeckRunDeps {
  load: () => Promise<DeckData>;
  /** The owner's "Keep both" pairs; a failure (offline) reads as none. */
  keepPairs: () => Promise<KeepPair[]>;
  /** The AI judge, or null when it cannot be asked (offline, AI off). */
  judge: ((request: DeckRequest, signal?: AbortSignal) => Promise<DeckResponse>) | null;
  /** Pairs (`pairKey`) whose merge the owner undid: asked, never merged for them again. */
  undone?: ReadonlySet<string>;
  signal?: AbortSignal;
  onProgress?: (progress: DeckProgress) => void;
}

function liveReviewCards(data: DeckData): TechniqueRow[] {
  const livePositions = new Set(
    data.positions.filter((row) => row.deleted_at === null).map((row) => row.id),
  );
  return data.techniques.filter(
    (row) => row.deleted_at === null && livePositions.has(row.position_id) && isReviewCard(row),
  );
}

/**
 * The judge's request for a batch of pairs: their cards, each destination
 * resolved here against every live position (the judge sees its id), and
 * only the positions those cards sit in or lead to.
 */
export function deckRequestFor(
  pairs: readonly DeckPair[],
  cards: ReadonlyMap<string, TechniqueRow>,
  positions: readonly PositionRow[],
): DeckRequest {
  const ids = new Set(pairs.flatMap((pair) => [pair.aId, pair.bId]));
  const briefs = [...ids].flatMap((id) => {
    const card = cards.get(id);
    return card === undefined
      ? []
      : [deckCardBrief(card, resolveLeadsTo(card.leads_to, positions))];
  });
  const used = new Set(briefs.flatMap((brief) => [brief.positionId, brief.leadsTo ?? '']));
  return {
    positions: positions
      .filter((row) => row.deleted_at === null && used.has(row.id))
      .map((row) => ({ id: row.id, name: clipText(row.name, 200) })),
    cards: briefs,
    pairs: pairs.map((pair) => ({ key: pair.key, aId: pair.aId, bId: pair.bId })),
  };
}

export async function runDeckCheck(deps: DeckRunDeps): Promise<DeckRunResult> {
  const data = await deps.load();
  const keep = await deps.keepPairs().catch((): KeepPair[] => []);
  const kept = keepPairKeys(keep);
  const cards = liveReviewCards(data);
  const byId = new Map(cards.map((card) => [card.id, card] as const));
  const srsById = new Map(data.srs.map((row) => [row.technique_id, row] as const));
  const pairs = deckCandidatePairs(cards, data.positions, kept);
  const choose = (ids: readonly string[]): string => {
    const cards = ids.flatMap((id) => {
      const card = byId.get(id);
      return card === undefined ? [] : [card];
    });
    // Pairwise "the start card wins" is not transitive across positions:
    // first the cards that lead into another member's position.
    const places = new Set(cards.map((card) => card.position_id));
    const starts = cards.filter((card) => {
      const to = resolveLeadsTo(card.leads_to, data.positions);
      return to !== null && to !== card.position_id && places.has(to);
    });
    const pool = starts.length > 0 ? starts : cards;
    const best = pool.reduce<TechniqueRow | undefined>(
      (kept, card) =>
        kept === undefined
          ? card
          : chooseSurvivor(
              { technique: kept, srs: srsById.get(kept.id) ?? null },
              { technique: card, srs: srsById.get(card.id) ?? null },
              data.positions,
            ).survivor,
      undefined,
    );
    return best?.id ?? ids[0] ?? '';
  };

  const verdicts = new Map<string, DeckVerdict>();
  const toJudge = pairs.filter((pair) => pair.signal !== 'exact');
  let judge: JudgeOutcome = deps.judge === null ? 'unavailable' : 'done';
  if (deps.judge !== null) {
    if (toJudge.length > 0) deps.onProgress?.({ phase: 'judging', pairs: toJudge.length });
    for (let start = 0; start < toJudge.length; start += DECK_PAIRS_MAX) {
      const batch = toJudge.slice(start, start + DECK_PAIRS_MAX);
      try {
        const response = await deps.judge(deckRequestFor(batch, byId, data.positions), deps.signal);
        for (const verdict of response.verdicts) verdicts.set(verdict.key, verdict);
      } catch (error) {
        if (deps.signal?.aborted === true) throw error;
        judge = start === 0 ? 'failed' : 'partial';
        break;
      }
    }
    // A pair left out of the answers was not judged: said like a failed batch.
    if (judge === 'done' && toJudge.some((pair) => !verdicts.has(pair.key))) judge = 'partial';
  }

  const findings: DeckFinding[] = [];
  // Pairs the judge called two moves: hidden here, and never merged through a
  // third card either (`mergeable`; round 1 of the mediums).
  const distinct = new Set<string>();
  for (const pair of pairs) {
    const a = byId.get(pair.aId);
    const b = byId.get(pair.bId);
    if (a === undefined || b === undefined) continue;
    const verdict = verdicts.get(pair.key);
    if (verdict?.relation === 'distinct') distinct.add(pair.key);
    const resolved = resolveDeckPair(pair, verdict);
    const outcome =
      resolved === 'auto-merge' && deps.undone?.has(pair.key) === true ? 'ask' : resolved;
    if (outcome === 'hide') continue;
    const { survivor, absorbed } = chooseSurvivor(
      { technique: a, srs: srsById.get(a.id) ?? null },
      { technique: b, srs: srsById.get(b.id) ?? null },
      data.positions,
    );
    findings.push({ pair, outcome, survivor, absorbed, reason: verdict?.reason ?? null });
  }
  // Merged-for-you first, then the questions, each in pair order.
  findings.sort((x, y) => (x.outcome === y.outcome ? 0 : x.outcome === 'auto-merge' ? -1 : 1));
  return {
    cards: cards.length,
    findings,
    judge,
    choose,
    versions: new Map(cards.map((card) => [card.id, card.updated_at] as const)),
    kept,
    undone: deps.undone ?? new Set(),
    mergeable: (aId, bId) => {
      const a = byId.get(aId);
      const b = byId.get(bId);
      return (
        a !== undefined &&
        b !== undefined &&
        !distinct.has(pairKey(aId, bId)) &&
        mergeableCards(a, b, data.positions)
      );
    },
  };
}

/**
 * The findings with every merge for the user turned into a question: the
 * check over a deck no finished sync brought (SPEC §7 Library "Find
 * duplicates": a merge rewrites whole rows, so it waits for a full sync).
 */
export function askInstead(findings: readonly DeckFinding[]): DeckFinding[] {
  return findings.map((finding) =>
    finding.outcome === 'auto-merge' ? { ...finding, outcome: 'ask' } : finding,
  );
}

// ─── Applying the certain merges ─────────────────────────────────────────────

/** A merge the check made for the user: the pair, why, and what Undo needs. */
export interface AppliedMerge {
  /** Its item's key: the two cards merged (one merge per absorbed card). */
  key: string;
  pair: DeckPair;
  reason: string | null;
  snapshot: MergeSnapshot;
}

/** A pair left to the user: the suggested card to keep, the other, and why it is asked. */
export interface DeckQuestion {
  /** Its item's key: the two cards asked about (re-pointed, never asked twice). */
  key: string;
  pair: DeckPair;
  survivorId: string;
  absorbedId: string;
  reason: string | null;
}

export interface AutoMergeDeps {
  /** One merge (src/app/db/merge.ts `mergeTechniques`), refused when a card changed since `expect`. */
  merge: (
    survivorId: string,
    absorbedId: string,
    expect: { survivor?: string; absorbed?: string },
  ) => Promise<MergeSnapshot>;
  /** Which card of a group stays (`DeckRunResult.choose`). */
  choose: (ids: readonly string[]) => string;
  /** Each card's version as the check read it (`DeckRunResult.versions`). */
  versions: ReadonlyMap<string, string>;
  /** Kept pairs (`DeckRunResult.kept`). */
  kept: ReadonlySet<string>;
  /** Pairs whose merge the owner undid (`DeckRunResult.undone`). */
  undone?: ReadonlySet<string>;
  /** Whether two cards could be one (`DeckRunResult.mergeable`). */
  mergeable: (aId: string, bId: string) => boolean;
  signal?: AbortSignal;
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new Error('aborted');
}

/** Groups of ids linked by pairs (union-find), each in first-seen order. */
function groups(pairs: readonly (readonly [string, string])[]): string[][] {
  const parent = new Map<string, string>();
  const root = (id: string): string => {
    let at = id;
    while (parent.get(at) !== at) at = parent.get(at) ?? at;
    return at;
  };
  const order: string[] = [];
  for (const [a, b] of pairs) {
    for (const id of [a, b]) {
      if (!parent.has(id)) {
        parent.set(id, id);
        order.push(id);
      }
    }
    const ra = root(a);
    const rb = root(b);
    if (ra !== rb) parent.set(rb, ra);
  }
  const byRoot = new Map<string, string[]>();
  for (const id of order) byRoot.set(root(id), [...(byRoot.get(root(id)) ?? []), id]);
  return [...byRoot.values()];
}

/**
 * Make the check's certain merges and hand back the questions. The certain
 * pairs link cards into groups (the same move filed 2, 3… times); each group
 * goes into ONE card, its best (`choose` across the group: no chain ever
 * takes a better card away), each other card merged into it once, against
 * the version the check read (a card changed since becomes the user's call).
 * A group holding a pair the owner kept apart, one whose merge they undid,
 * or two cards the check refuses as a pair (`mergeable`: two types, two
 * destinations in one position, or a pair the judge called two moves —
 * linked only through a third card) is not merged: its pairs are asked. A question whose card was merged away is asked of the card it went
 * into (its suggestion chosen again), dropped when that is one card, or a
 * pair the owner kept apart, or a pair asked already. Nothing is merged once
 * `signal` aborts (the sheet closed).
 */
export async function applyAutoMerges(
  findings: readonly DeckFinding[],
  deps: AutoMergeDeps,
): Promise<{ merged: AppliedMerge[]; questions: DeckQuestion[] }> {
  const into = new Map<string, string>();
  const versions = new Map(deps.versions);
  const merged: AppliedMerge[] = [];
  const asked: DeckFinding[] = findings.filter((finding) => finding.outcome !== 'auto-merge');
  const certain = findings.filter((finding) => finding.outcome === 'auto-merge');
  for (const members of groups(certain.map((finding) => [finding.pair.aId, finding.pair.bId]))) {
    const inGroup = new Set(members);
    const links = certain.filter((finding) => inGroup.has(finding.pair.aId));
    // Two members the owner kept apart, or merged and then undid, or that the
    // check would never merge as a pair: the group is theirs to call (merging
    // it would put the two in one card).
    const heldApart = members.some((a, index) =>
      members.slice(index + 1).some((b) => {
        const key = pairKey(a, b);
        return deps.kept.has(key) || deps.undone?.has(key) === true || !deps.mergeable(a, b);
      }),
    );
    if (heldApart) {
      asked.push(...links);
      continue;
    }
    const survivor = deps.choose(members);
    for (const id of members) {
      if (id === survivor) continue;
      if (deps.signal?.aborted === true) throw abortReason(deps.signal);
      const link =
        links.find(
          (finding) =>
            (finding.pair.aId === id || finding.pair.bId === id) &&
            (finding.pair.aId === survivor || finding.pair.bId === survivor),
        ) ?? links.find((finding) => finding.pair.aId === id || finding.pair.bId === id);
      try {
        const snapshot = await deps.merge(survivor, id, {
          survivor: versions.get(survivor),
          absorbed: versions.get(id),
        });
        into.set(id, survivor);
        versions.set(survivor, snapshot.mergedAt);
        if (link !== undefined) {
          merged.push({
            key: pairKey(survivor, id),
            pair: link.pair,
            reason: link.reason,
            snapshot,
          });
        }
      } catch {
        asked.push(
          ...links.filter((finding) => finding.pair.aId === id || finding.pair.bId === id),
        );
      }
    }
  }
  const current = (id: string): string => into.get(id) ?? id;
  const questions: DeckQuestion[] = [];
  const seen = new Set<string>();
  for (const finding of asked) {
    const a = current(finding.pair.aId);
    const b = current(finding.pair.bId);
    const key = pairKey(a, b);
    if (a === b || seen.has(key) || deps.kept.has(key)) continue;
    seen.add(key);
    const repointed = a !== finding.pair.aId || b !== finding.pair.bId;
    const survivorId = repointed ? deps.choose([a, b]) : finding.survivor.id;
    questions.push({
      key,
      pair: finding.pair,
      survivorId,
      absorbedId: survivorId === a ? b : a,
      reason: finding.reason,
    });
  }
  return { merged, questions };
}

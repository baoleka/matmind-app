/**
 * [F6b] Pure logic for the technique detail (SPEC §7) — link building,
 * sibling swipe stepping, concept grouping, flow-tab model, SRS labels,
 * self-test grade feedback. No React, no Dexie: everything here is
 * unit-testable in plain node.
 */
import { GRADE_LABELS, LAYER_NAMES } from '../../../shared/constants';
import { isOnMap } from '../../../shared/graph';
import { sanitizeId } from '../../../shared/ids';
import { compareTechniqueOrder } from '../../../shared/order';
import { isReference } from '../../../shared/reviewCard';
import { formatNextDue, formatSince } from '../../../shared/when';
import { graphHashId, techniquePath } from '../../nav';
import { categoryLabel, categoryTone, type CategoryTone } from '../../ui/category';

// GRADE_LABELS is re-exported here for its existing consumer (the tests).
export { GRADE_LABELS };
import type {
  ConceptRow,
  PositionRow,
  SrsStateRow,
  SrsStatus,
  TechniqueRow,
} from '../../../shared/types';

// ─── Tabs ────────────────────────────────────────────────────────────────────

export const TECHNIQUE_TABS = [
  { value: 'steps', label: 'Steps' },
  { value: 'why', label: 'Why' },
  { value: 'flow', label: 'Flow' },
  { value: 'video', label: 'Video' },
] as const;

export type TechniqueTab = (typeof TECHNIQUE_TABS)[number]['value'];

// ─── Navigation targets (host-interpreted) ──────────────────────────────────

/**
 * What the detail asks its host to do. Hosted in the graph sheet, F6a maps
 * these to node selection / concept highlighting; the standalone route maps
 * them to router navigations.
 */
export type TechniqueNavTarget =
  | { kind: 'technique'; id: string }
  | { kind: 'position'; id: string }
  | { kind: 'concept'; id: string };

// ─── Links (§7 URL safety) ───────────────────────────────────────────────────

/** Graph deep link: the raw id in the fragment (legacy-compatible), '%' alone escaped (`graphHashId`). */
export function graphLink(nodeId: string, origin = ''): string {
  return `${origin}/graph#${graphHashId(nodeId)}`;
}

/**
 * The detail header's "Copy link": the graph focused on the technique when
 * the map shows it (`isOnMap`, shared/graph.ts), else the technique's own
 * page — a reference page, an off-game-plan row or one under a thematic
 * position is no node, and `/graph#<id>` would open the bare map.
 */
export function shareLink(
  technique: Pick<TechniqueRow, 'id' | 'deleted_at' | 'in_gameplan' | 'type'>,
  position: Pick<PositionRow, 'deleted_at' | 'kind'>,
  origin = '',
): string {
  return isOnMap(technique, position)
    ? graphLink(technique.id, origin)
    : `${origin}${techniquePath(technique.id)}`;
}

// The /technique/*, editor and concept deep-link builders live in src/app/nav.ts
// (techniquePath / techniqueEditPath / conceptGraphHref) — the URL scheme is
// stated once there.

// ─── Share (navigator.share → clipboard fallback → toast) ───────────────────

export type ShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed';

export async function shareTechniqueLink(title: string, url: string): Promise<ShareOutcome> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, url });
      return 'shared';
    } catch (err: unknown) {
      // User dismissed the OS share sheet — do nothing further.
      if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
      // Any other failure falls through to the clipboard.
    }
  }
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(url);
      return 'copied';
    }
  } catch {
    /* fall through */
  }
  return 'failed';
}

// ─── Type ────────────────────────────────────────────────────────────────────

/** Legacy default option type when a technique has none. */
export const DEFAULT_TECHNIQUE_TYPE = 'transition';

/**
 * The tone of a technique's notes timeline (SPEC §7 Steps, §8): the header
 * chip's own category, so the step discs wear the hue of the chip above them
 * (a technique with no type is the default transition, as the chip says).
 */
export function notesTone(technique: Pick<TechniqueRow, 'type'>): CategoryTone {
  return categoryTone(technique.type ?? DEFAULT_TECHNIQUE_TYPE);
}

/** "Sweep", "Submission · gi": the type as a word, with the legacy gi-only suffix. */
export function typeLabel(technique: Pick<TechniqueRow, 'type' | 'gi_only'>): string {
  const word = categoryLabel(technique.type ?? DEFAULT_TECHNIQUE_TYPE);
  return technique.gi_only === 1 ? `${word} · gi` : word;
}

// ─── Sibling swipe (§7: prev/next sibling by priority) ──────────────────────

/**
 * Step through the priority-ordered sibling ring (wraps around). Returns null
 * when there is nowhere to go (single card, or current id missing).
 */
export function siblingStep(
  orderedIds: readonly string[],
  currentId: string,
  delta: 1 | -1,
): string | null {
  if (orderedIds.length < 2) return null;
  const idx = orderedIds.indexOf(currentId);
  if (idx === -1) return null;
  return orderedIds[(idx + delta + orderedIds.length) % orderedIds.length] ?? null;
}

/**
 * Horizontal-swipe decision: fires only when the gesture is decisively
 * horizontal (legacy 80px threshold) so vertical scrolling never triggers it.
 * 'left' = finger moved left = NEXT sibling; 'right' = PREV.
 */
export function decideSwipe(dx: number, dy: number, threshold = 80): 'left' | 'right' | null {
  if (Math.abs(dx) < threshold) return null;
  if (Math.abs(dx) < Math.abs(dy) * 1.5) return null;
  return dx < 0 ? 'left' : 'right';
}

/**
 * Restrict a sibling list to ids the host can actually show. In the graph
 * sheet the ring must skip techniques hidden on the graph (e.g. filtered out
 * of the gameplan): swiping onto an invisible node would no-op forever. The
 * current technique always stays so the ring can locate it; no set (the
 * standalone route) keeps everything.
 */
export function filterVisibleSiblings<T extends { id: string }>(
  siblings: readonly T[],
  currentId: string,
  visibleIds?: ReadonlySet<string>,
): T[] {
  if (visibleIds === undefined) return [...siblings];
  return siblings.filter((s) => s.id === currentId || visibleIds.has(s.id));
}

// ─── SRS label (legacy renderSrsStatus parity) ───────────────────────────────

/**
 * The header's words for a reference page (shared/reviewCard.ts), where a
 * review card shows its MasteryGlyph and `srsLabel`: it has no SRS state to
 * report, because it is never asked.
 */
export const REFERENCE_SRS_LABEL = 'Not a review card';

/** The words for a level or a need, as the header and the map's cards print them. */
const STATUS_WORDS: Readonly<Record<SrsStatus, string>> = {
  new: 'New',
  due: 'Due',
  learning: 'Learning',
  reviewing: 'Reviewing',
  mastered: 'Mastered',
};

/**
 * The header's status in words: what the card is (`word`), then what that
 * means for the calendar (`detail`) — "Learning" · "next review in 3 days",
 * "Due" · "since 1 Jul" or "today". The dates are the device's local days.
 */
export function srsLabel(
  status: SrsStatus,
  srs: Pick<SrsStateRow, 'next_review'> | undefined,
  nowIso: string,
): { word: string; detail: string } {
  const word = STATUS_WORDS[status];
  if (status === 'new') return { word, detail: 'not studied yet' };
  if (srs === undefined) return { word, detail: '' };
  if (status === 'due') {
    const since = formatSince(srs.next_review, nowIso);
    return { word, detail: since === 'today' ? since : `since ${since}` };
  }
  return { word, detail: `next review ${formatNextDue(srs.next_review, nowIso)}` };
}

// ─── Concepts (Why tab) ──────────────────────────────────────────────────────

export function layerName(layer: number): string {
  return LAYER_NAMES[layer] ?? `Layer ${layer}`;
}

export interface GroupedConcepts {
  /** Specific (non-universal) concepts, sorted by (layer, name). */
  specific: ConceptRow[];
  /** Universal fundamentals — collapsed accordion (§7). */
  universal: ConceptRow[];
}

export function groupConcepts(concepts: readonly ConceptRow[]): GroupedConcepts {
  const byLayer = (a: ConceptRow, b: ConceptRow): number =>
    a.layer - b.layer || a.name.localeCompare(b.name);
  return {
    specific: concepts.filter((c) => c.universal !== 1).sort(byLayer),
    universal: concepts.filter((c) => c.universal === 1).sort(byLayer),
  };
}

/** First non-empty line of a concept description (legacy card behavior). */
export function conceptSummary(description: string): string {
  for (const line of description.split('\n')) {
    const trimmed = line.trim();
    if (trimmed !== '') return trimmed;
  }
  return '';
}

// ─── Flow tab model ──────────────────────────────────────────────────────────

export interface FlowPill {
  id: string;
  name: string;
  type: string | null;
}

export interface FlowSibling {
  id: string;
  name: string;
  type: string | null;
  /** Null for a reference page: it has no game-plan priority (like its header and Library row). */
  priority: number | null;
  /** Trimmed; null when blank, and for a reference page (it is never asked). */
  trigger: string | null;
}

export interface FlowModel {
  parent: FlowPill;
  self: FlowPill;
  /** Resolved leads_to target (implicit positions keep the raw name). */
  leadsTo: FlowPill | null;
  /** Siblings excluding self, in canonical order (priority → sort_order → name). */
  siblings: FlowSibling[];
}

export function buildFlowModel(
  technique: TechniqueRow,
  position: PositionRow,
  siblings: readonly TechniqueRow[],
  positionsById: ReadonlyMap<string, PositionRow>,
): FlowModel {
  let leadsTo: FlowPill | null = null;
  if (technique.leads_to !== null && technique.leads_to !== '') {
    // leads_to may hold an id or a raw name; sanitizeId is idempotent on ids.
    const targetId = sanitizeId(technique.leads_to);
    const known = positionsById.get(targetId);
    leadsTo = {
      id: targetId,
      name: known?.name ?? technique.leads_to,
      type: known?.type ?? null,
    };
  }

  const others = siblings
    .filter((s) => s.id !== technique.id)
    // Canonical order (shared/order.ts): priority → sort_order → name. The
    // Flow tab must agree with the swipe ring and the Library rows.
    .sort(compareTechniqueOrder)
    .map((s) => {
      // A reference page reads as one here too: no priority badge, no trigger.
      const reference = isReference(s);
      const trigger = s.trigger?.trim() ?? '';
      return {
        id: s.id,
        name: s.name,
        type: s.type,
        priority: reference ? null : s.priority,
        trigger: reference || trigger === '' ? null : trigger,
      };
    });

  return {
    parent: { id: position.id, name: position.name, type: position.type },
    self: { id: technique.id, name: technique.name, type: technique.type },
    leadsTo,
    siblings: others,
  };
}

// ─── Self-test grading (§7) ──────────────────────────────────────────────────

/** A grade that only logs (advances=0): Review, the self-test and the map's recall say it so. */
export const LOGGED_ONLY = 'Logged. Next review unchanged: already reviewed today';

/**
 * Feedback line after repo.recordReview — the advances=0 case says what §7
 * quotes, in Review's words too (one wording: review 2026-12-17).
 */
export function reviewFeedback(
  quality: number,
  advanced: boolean,
  nextReview: string | null,
  nowIso: string,
): string {
  if (!advanced) return LOGGED_ONLY;
  return nextReview !== null
    ? `Graded ${quality}/5 — next review ${formatNextDue(nextReview, nowIso)}`
    : `Graded ${quality}/5`;
}

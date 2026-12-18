/**
 * Desktop keyboard traversal (Phase 1 spec §7, design plan §4.5 / §9 #9) —
 * pure. `↑` parent, `↓` first technique, `←` / `→` siblings, `⇧→` first
 * leads-to. The screen feeds the result to `navigate`.
 *
 * Positions are siblings of one another in `positionIds` order (implicit
 * leads_to targets included — they are on the map); a position's leads-to
 * is its first meta-edge target. Nothing wraps: past an edge → null. With
 * nothing focused every arrow lands on the first position.
 *
 * Phase 2 (spec §5.6): `keyAction` maps a key to the one reducer action it
 * means in the current state. Precedence: (1) a tour, a quiz or the recall
 * card claims its keys first (the graph — not the kit GradeRow, mounted with
 * `keyboard={false}` — reads the digits 0–5 on the recall card); (2) the
 * mode keys; (3) arrows fall through to `keyboardTarget` → `navigate`. The
 * tour's `→` / `←` therefore shadow sibling traversal only while a tour is
 * on. The screen ignores keys while the search input is focused.
 *
 * In recall mode an arrow that lands on a hidden technique ASKS it
 * (`recall/prompt`) instead of looking it up: a lookup (`navigate`) reveals
 * the name without a grade and uses the card up. During a quiz, Enter picks
 * the position whose button has DOM focus (`KeyInput.node`) — never the
 * selection, which can be left over from before the question.
 */
import type { GraphView } from './graphData';
import type { GraphAction, GraphUi } from './graphStore';
import { isHidden } from './store/recall';

/** The subset of a KeyboardEvent the traversal reads (no DOM type needed). */
export interface KeyInput {
  key: string;
  shiftKey?: boolean;
  /** The map node whose button has DOM focus (its `data-id`); absent / null = focus is elsewhere. */
  node?: string | null;
}

const ARROWS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

function neighbour(list: readonly string[], id: string, delta: 1 | -1): string | null {
  const i = list.indexOf(id);
  if (i === -1) return null;
  return list[i + delta] ?? null;
}

export function keyboardTarget(
  view: GraphView,
  focusedId: string | null,
  key: KeyInput,
): string | null {
  if (!ARROWS.has(key.key)) return null;
  const first = view.positionIds[0] ?? null;
  if (focusedId === null) return first;
  const focused = view.nodes.get(focusedId);
  // Unknown id → start over; an implicit position is a known position without a node.
  if (focused === undefined && !view.positionIds.includes(focusedId)) return first;

  if (focused !== undefined && focused.kind === 'option') {
    const parent = focused.parent;
    switch (key.key) {
      case 'ArrowUp':
        return parent;
      case 'ArrowDown':
        return null;
      case 'ArrowLeft':
      case 'ArrowRight': {
        if (key.shiftKey === true) {
          if (key.key === 'ArrowLeft') return null;
          const target = focused.children[0];
          return target !== undefined && view.positionIds.includes(target) ? target : null;
        }
        const ring = parent === null ? [] : (view.nodes.get(parent)?.children ?? []);
        return neighbour(ring, focusedId, key.key === 'ArrowRight' ? 1 : -1);
      }
      default:
        return null;
    }
  }

  // Position (real or implicit).
  switch (key.key) {
    case 'ArrowUp':
      return null;
    case 'ArrowDown':
      return focused?.children[0] ?? null;
    case 'ArrowLeft':
      return key.shiftKey === true ? null : neighbour(view.positionIds, focusedId, -1);
    case 'ArrowRight': {
      if (key.shiftKey === true) {
        const edge = view.metaEdges.find((e) => e.data.source === focusedId);
        return edge !== undefined && view.positionIds.includes(edge.data.target)
          ? edge.data.target
          : null;
      }
      return neighbour(view.positionIds, focusedId, 1);
    }
    default:
      return null;
  }
}

const isSpace = (key: KeyInput): boolean => key.key === ' ' || key.key === 'Spacebar';

/** Tour keys (REQ-tour-20): → / Space reveal-or-next, ← prev, p pacing, l loop, h / n mark. */
function tourKey(key: KeyInput, s: GraphUi): GraphAction | null | undefined {
  const tour = s.tour;
  if (tour === null) return undefined;
  if (key.key === 'ArrowRight' || isSpace(key)) {
    if (tour.summary) return null;
    return { type: tour.phase === 'ask' ? 'tour/reveal' : 'tour/next' };
  }
  switch (key.key) {
    case 'ArrowLeft':
      return tour.summary ? null : { type: 'tour/prev' };
    case 'p':
      return { type: 'tour/pacing', auto: !tour.pacing.auto };
    case 'l':
      return { type: 'tour/loop', on: !tour.loop };
    case 'h':
      return { type: 'tour/mark', hit: true };
    case 'n':
      return { type: 'tour/mark', hit: false };
    default:
      return undefined;
  }
}

/**
 * Quiz keys: Enter on the FOCUSED station picks it (focus elsewhere — a HUD
 * button, nothing — leaves Enter to the browser), n = next, q = end.
 */
function quizKey(key: KeyInput, s: GraphUi, view: GraphView): GraphAction | null | undefined {
  const quiz = s.quiz;
  if (quiz === null) return undefined;
  if (key.key === 'Enter') {
    const id = key.node ?? null;
    if (id === null || !view.positionIds.includes(id)) return undefined;
    return { type: 'quiz/pick', positionId: id };
  }
  if (key.key === 'n') return { type: 'quiz/next' };
  // `q` toggles like the toolbar entry: it ends the quiz (summarised), never restarts it.
  if (key.key === 'q') return { type: 'quiz/exit' };
  return undefined;
}

/** Recall-card keys: Space / Enter reveal, g got it, x missed, s / u confidence, 0–5 grade. */
function recallKey(key: KeyInput, s: GraphUi): GraphAction | null | undefined {
  const pending = s.recall.pending;
  if (pending === null) return undefined;
  const ask = pending.phase === 'ask';
  const shown = pending.phase === 'shown';
  if (isSpace(key) || key.key === 'Enter') return ask ? { type: 'recall/reveal' } : null;
  if (/^[0-5]$/.test(key.key)) {
    const quality = Number(key.key);
    return shown ? { type: 'recall/grade', hit: quality >= 3, quality } : null;
  }
  switch (key.key) {
    case 'g':
      return shown ? { type: 'recall/grade', hit: true } : null;
    case 'x':
      return shown ? { type: 'recall/grade', hit: false } : null;
    case 's':
      return ask ? { type: 'recall/confidence', value: 'sure' } : null;
    case 'u':
      return ask ? { type: 'recall/confidence', value: 'unsure' } : null;
    default:
      return undefined;
  }
}

/** `f` toggles focus on the selection; with nothing selected it only clears. */
function focusToggle(s: GraphUi): GraphAction | null {
  if (s.selected === null) return s.focus === null ? null : { type: 'focus/clear' };
  return s.focus?.id === s.selected
    ? { type: 'focus/clear' }
    : { type: 'focus/set', id: s.selected };
}

/**
 * The action a key means in state `s` (spec §5.6), or null. A key a mode
 * claims but cannot use right now (Reveal while already shown) is null, not
 * passed on.
 */
export function keyAction(key: KeyInput, s: GraphUi, view: GraphView): GraphAction | null {
  if (key.key === 'Escape') return { type: 'peel' };
  // (1) Mode-owned keys.
  for (const claimed of [tourKey(key, s), quizKey(key, s, view), recallKey(key, s)]) {
    if (claimed !== undefined) return claimed;
  }
  // (2) Mode keys.
  switch (key.key) {
    case 'f':
      return focusToggle(s);
    case '1':
    case '2':
      return s.focus === null ? null : { type: 'focus/degree', degree: key.key === '1' ? 1 : 2 };
    case 'r':
      return { type: 'recall/toggle' };
    case 'm':
      return { type: 'lens/toggle' };
    case 'q':
      return { type: 'quiz/start' };
    default:
      break;
  }
  // (3) Arrows: Phase 1 traversal — except onto a technique recall is
  // hiding, which the arrow asks about (as a tap would) rather than reveals.
  const target = keyboardTarget(view, s.selected, key);
  if (target === null) return null;
  if (asksOnArrival(s) && isHidden(s, target, { view }))
    return { type: 'recall/prompt', id: target };
  return { type: 'navigate', id: target };
}

/** Recall prompts from the map (the recall slice's `node/tap` guard): no tour, quiz, arrange or chain pick. */
function asksOnArrival(s: GraphUi): boolean {
  return s.recall.on && s.tour === null && s.quiz === null && !s.arrange && s.chain.mode === null;
}

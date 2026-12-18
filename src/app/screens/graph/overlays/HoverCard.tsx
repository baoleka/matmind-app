/**
 * Desktop hover card (Phase 2 spec §3.12, REQ-hover-1): rest the mouse on a
 * technique for 150 ms and its situation shows above it — name, the kit
 * Situation and Cue, the mastery stop + "Due" / "Next review …".
 *
 * The hover lives in `hoverStore` (TechniqueNode writes it on MOUSE pointers
 * only, after the 150 ms rest), never in the reducer. The card is a
 * `<NodeToolbar>` (screen-sized, follows the camera without a render) and it
 * never animates. It is hidden:
 * - in recall mode, during a tour and during a quiz — it would show the very
 *   names those modes hide;
 * - on touch devices (`(hover: none)` in graph-nav.css — belt and braces,
 *   the store is mouse-only already);
 * - after ANY state change: the card subscribes to the graph store and drops
 *   the hover on every notify (a tap, a key, a camera tier flip…), so a card
 *   never outlives the context it described. A fresh rest brings it back.
 *
 * `aria-hidden`: a mouse-only preview of what the node's sheet says in full;
 * the disc keeps its own accessible name.
 */
import { useEffect } from 'react';
import { NodeToolbar, Position } from '@xyflow/react';
import type { SrsStatus } from '../../../../shared/types';
import { formatNextDue } from '../../../../shared/when';
import { Cue } from '../../../ui/kit/Cue';
import { MasteryGlyph } from '../../../ui/kit/MasteryGlyph';
import { Situation } from '../../../ui/kit/Situation';
import type { GraphView } from '../graphData';
import type { GraphUi } from '../graphStore';
import { useGraphStoreApi, useGraphUi } from '../useGraphStore';
import { setHover, useHover } from './hoverStore';
import '../graph-nav.css';

export interface HoverCardModel {
  id: string;
  name: string;
  trigger: string | null;
  cue: string | null;
  status: SrsStatus;
  /** "Due" or "Next review in 3 days". */
  when: string;
}

/** The card for the hovered technique, or null (no hover, a hiding mode, not a technique). */
export function hoverCardModel(
  hover: string | null,
  s: Pick<GraphUi, 'recall' | 'tour' | 'quiz'>,
  view: GraphView,
  nowIso: string,
): HoverCardModel | null {
  if (hover === null || s.recall.on || s.tour !== null || s.quiz !== null) return null;
  const info = view.nodes.get(hover);
  if (info === undefined || info.kind !== 'option') return null;
  const srs = info.srs;
  const status: SrsStatus = srs?.status ?? 'new';
  let when = 'Due';
  if (srs !== null && !srs.dueToday && srs.nextReview !== null) {
    when = `Next review ${formatNextDue(srs.nextReview, nowIso)}`;
  }
  return {
    id: info.id,
    name: info.name,
    trigger: info.trigger,
    cue: info.cue,
    status,
    when,
  };
}

/** The card — server-renderable (the toolbar itself is a portal). */
export function HoverCardBody({ card }: { card: HoverCardModel }) {
  return (
    <div className="g-hover" aria-hidden="true">
      <p className="g-hover-name">{card.name}</p>
      {card.trigger !== null && card.trigger !== '' && <Situation>{card.trigger}</Situation>}
      {card.cue !== null && card.cue !== '' && <Cue>{card.cue}</Cue>}
      <p className="g-hover-srs">
        <MasteryGlyph status={card.status} />
        <span>{card.when}</span>
      </p>
    </div>
  );
}

const selectRecall = (s: GraphUi): GraphUi['recall'] => s.recall;
const selectTour = (s: GraphUi): GraphUi['tour'] => s.tour;
const selectQuiz = (s: GraphUi): GraphUi['quiz'] => s.quiz;

export interface HoverCardProps {
  view: GraphView;
  /** The view's instant, the shared wall clock (the "next review" wording reads it). */
  nowIso: string;
}

export function HoverCard({ view, nowIso }: HoverCardProps) {
  const store = useGraphStoreApi();
  const { hover } = useHover();
  const recall = useGraphUi(selectRecall);
  const tour = useGraphUi(selectTour);
  const quiz = useGraphUi(selectQuiz);

  // "Leaves on pointerout / any dispatch" (REQ-hover-1).
  useEffect(() => store.subscribe(() => setHover(null)), [store]);

  const card = hoverCardModel(hover, { recall, tour, quiz }, view, nowIso);
  if (card === null) return null;
  return (
    <NodeToolbar nodeId={card.id} isVisible position={Position.Top} offset={8}>
      <HoverCardBody card={card} />
    </NodeToolbar>
  );
}

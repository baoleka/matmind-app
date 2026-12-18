/**
 * Mastered bloom (Phase 2 spec §3.10, REQ-bloom-*, plan P12) — the once-ever
 * ring a technique gets the first time the graph sees it at mastery level 3.
 *
 * The reducer owns WHICH techniques bloom (`bloom/detected` adds them to
 * `ui.blooms` after `persistMarks` has written their marks, so a crash never
 * replays one); this component only draws them and reports the end of each
 * ring with `bloom/settled`. One `<svg class="g-bloom">` per technique at its
 * stop's centre in flow space (`OverlayLayer`'s slot, through FlowModes), a
 * `motion.circle` whose `r` grows 14 → 42 flow px while it fades 0.8 → 0 over
 * 700 ms ease-out, 200 ms apart, glowing through the shared `#g-glow` defs.
 * `r` is an SVG attribute, not a transform — the accepted exception on ≤ 3
 * elements (spec §9 OQ-12). Never more than `BLOOM.cap` rings at once; a
 * fourth waits until one settles.
 *
 * Anchor: the technique's own stop when its strip is open, else its station
 * (a closed one shows the fill morph itself), and the station too at Map tier,
 * where techniques are invisible.
 *
 * Reduced motion: no ring at all — the component renders nothing and settles
 * every bloom from an effect (the mark is already written and the haptic
 * already fired). A bloom whose node vanished settles the same way, so a
 * dead id can never keep "3 blooms in flight" and silence every ripple.
 */
import { useCallback, useEffect, useMemo } from 'react';
import { motion } from 'motion/react';
import { easings } from '../../../ui/motion';
import { useReducedMotionActive } from '../../settings/motionStore';
import type { XY } from '../geometry';
import type { GraphView } from '../graphData';
import type { GraphUi } from '../graphStore';
import { drawnOf } from '../layout/drawn';
import { stripOf } from '../layout/strip';
import { BLOOM } from '../learn/bloom';
import { useDispatch, useGraphUi } from '../useGraphStore';
import '../graph-nav.css';

export interface BloomSpot extends XY {
  id: string;
}

/** What places a ring (`GraphUi` satisfies it). */
type BloomUi = Pick<GraphUi, 'layout' | 'stretch' | 'expanded' | 'mounted' | 'tier'>;

/** The centre of a technique's stop, or of its station while that is all there is to see. */
function stopOf(id: string, ui: BloomUi, view: GraphView): XY | null {
  const { at } = drawnOf(view, ui);
  const info = view.nodes.get(id);
  if (info === undefined) return null;
  const position = info.kind === 'option' ? info.parent : id;
  const station = position === null ? undefined : at.get(position);
  if (position === null || station === undefined) return null;
  const onStrip = info.kind === 'option' && ui.tier !== 'map' && ui.mounted.has(position);
  const stop = onStrip ? stripOf(view, position).stops.get(id) : undefined;
  return stop === undefined ? station : { x: station.x + stop.x, y: station.y + stop.y };
}

/**
 * Where each bloom rings (flow coords), first `BLOOM.cap` ids in bloom order;
 * ids whose node is unknown are left out (see `bloomsToSettle`).
 */
export function bloomSpots(blooms: ReadonlySet<string>, ui: BloomUi, view: GraphView): BloomSpot[] {
  const spots: BloomSpot[] = [];
  for (const id of blooms) {
    if (spots.length >= BLOOM.cap) break;
    const at = stopOf(id, ui, view);
    if (at !== null) spots.push({ id, x: at.x, y: at.y });
  }
  return spots;
}

/**
 * The blooms to settle without a ring: every one under reduced motion, else
 * those that can never be drawn (no node to anchor to).
 */
export function bloomsToSettle(
  blooms: ReadonlySet<string>,
  ui: BloomUi,
  view: GraphView,
  reduced: boolean,
): string[] {
  if (reduced) return [...blooms];
  return [...blooms].filter((id) => stopOf(id, ui, view) === null);
}

export interface BloomRingsProps {
  spots: readonly BloomSpot[];
  reduced: boolean;
  onSettled(id: string): void;
}

/** The rings — plain flow-space markup (server-renderable); nothing under reduced motion. */
export function BloomRings({ spots, reduced, onSettled }: BloomRingsProps) {
  if (reduced) return null;
  return (
    <>
      {spots.map((spot, i) => (
        <svg
          key={spot.id}
          className="g-bloom"
          data-id={spot.id}
          aria-hidden="true"
          focusable="false"
          style={{ transform: `translate(${spot.x}px, ${spot.y}px)` }}
        >
          <motion.circle
            cx={0}
            cy={0}
            filter="url(#g-glow)"
            initial={{ r: BLOOM.r0, opacity: 0.8 }}
            animate={{ r: BLOOM.r1, opacity: 0 }}
            transition={{
              duration: BLOOM.ms / 1000,
              ease: easings.easeOut,
              delay: (i * BLOOM.staggerMs) / 1000,
            }}
            onAnimationComplete={() => onSettled(spot.id)}
          />
        </svg>
      ))}
    </>
  );
}

const selectBlooms = (s: GraphUi): ReadonlySet<string> => s.blooms;
const selectLayout = (s: GraphUi): GraphUi['layout'] => s.layout;
const selectStretch = (s: GraphUi): number => s.stretch;
const selectExpanded = (s: GraphUi): ReadonlySet<string> => s.expanded;
const selectMounted = (s: GraphUi): ReadonlySet<string> => s.mounted;
const selectTier = (s: GraphUi): GraphUi['tier'] => s.tier;

export interface BloomsProps {
  view: GraphView;
}

export function Blooms({ view }: BloomsProps) {
  const dispatch = useDispatch();
  const blooms = useGraphUi(selectBlooms);
  const layout = useGraphUi(selectLayout);
  const stretch = useGraphUi(selectStretch);
  const expanded = useGraphUi(selectExpanded);
  const mounted = useGraphUi(selectMounted);
  const tier = useGraphUi(selectTier);
  const reduced = useReducedMotionActive();

  const settle = useCallback((id: string) => dispatch({ type: 'bloom/settled', id }), [dispatch]);

  const ui = useMemo(
    () => ({ layout, stretch, expanded, mounted, tier }),
    [layout, stretch, expanded, mounted, tier],
  );
  useEffect(() => {
    for (const id of bloomsToSettle(blooms, ui, view, reduced)) settle(id);
  }, [blooms, ui, view, reduced, settle]);

  const spots = useMemo(() => bloomSpots(blooms, ui, view), [blooms, ui, view]);
  return <BloomRings spots={spots} reduced={reduced} onSettled={settle} />;
}

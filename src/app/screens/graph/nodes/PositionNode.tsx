/**
 * Position node (SPEC §7) — a station: a 120×56 pill, its name inside. On the
 * overview it is a shorter capsule, filled from below by how well its
 * techniques are known, with the name beside it at a constant size on screen.
 *
 * Structure matters:
 * - the inner `<motion.div>` is the only thing that travels when the map makes
 *   room or is arranged (correction C2): React Flow's wrapper is already at
 *   its destination and this div walks back the delta, driven by the shared
 *   move progress, on the same frames as the lines (lines/LinesLayer.tsx);
 * - the inner `<button>` is the only tab stop (`nodesFocusable={false}`), so
 *   Enter/Space produce a native click that bubbles to React Flow's
 *   `onNodeClick` → the tap classifier, exactly like a finger tap;
 * - two names: in the pill (Region / Detail) and beside it (Map), on the side
 *   the plan of the map chose (`data-side`, lines/names.ts), so that all of
 *   them are shown, whole, at once. Both are the button's: each is a target.
 *
 * Modes (spec §3.0 / §3.3 / §3.7 / §3.8): `here` (a rehearsal's
 * you-are-here), `focus`, `answer` (the quiz's right station after a miss) and
 * `is-hint` (the selected technique leads here, or the "Leads to" chip under
 * the mouse does — that one from overlays/hoverStore, never the reducer) are
 * static rings graph.css draws around the pill; `pick` is `data-pick="ok|bad"` (the quiz pick, a ring that fades
 * in). `dim` is the one dim ladder's level as `--dim`, applied to the painted
 * parts only, and `.n-pos-inner` hosts the grade ripple (motion/ripple.ts).
 */
import { memo, useCallback } from 'react';
import type { CSSProperties } from 'react';
import type { NodeProps } from '@xyflow/react';
import { motion, useTransform } from 'motion/react';
import { emitNodeAction, type PositionFlowNode } from '../flowTypes';
import { wrapped } from '../layout/text';
import { DIM } from '../learn/dim';
import { easeMove, moveDelta, moveProgress } from '../motion/moves';
import { useIsHint } from '../overlays/hoverStore';
import { useLongPress } from './useLongPress';

/** `meanLevel` is fractional; the fill has four steps. */
function fillClass(meanLevel: number): string {
  const level = Math.round(meanLevel);
  return `m-${level < 0 ? 0 : level > 3 ? 3 : level}`;
}

/** The pill's text: 14 px over at most two lines of 100, or a step smaller over three. */
const SIGN = { px: 14, w: 100, lines: 2 } as const;

function PositionNodeImpl({ id, data, dragging }: NodeProps<PositionFlowNode>) {
  const progress = moveProgress();
  const x = useTransform(progress, (p) => (moveDelta(id)?.x ?? 0) * (1 - easeMove(p)));
  const y = useTransform(progress, (p) => (moveDelta(id)?.y ?? 0) * (1 - easeMove(p)));

  const onLongPress = useCallback(() => {
    emitNodeAction({ type: 'node/longPress', id });
  }, [id]);
  const press = useLongPress({ onLongPress, dragging, disabled: data.implicit });
  const pointedAt = useIsHint(id);

  // Phase 1's filter flag dims at the ladder's node level until the model
  // bakes `dim` for every source (spec §3.0 / §4.9).
  const dim = data.dim ?? (data.dimmed ? DIM.node : null);

  const classes = ['n-pos-inner'];
  if (data.selected) classes.push('is-selected');
  if (data.expanded) classes.push('is-expanded');
  if (dim !== null) classes.push('is-dim');
  if (data.implicit) classes.push('is-implicit');
  if (data.here) classes.push('is-here');
  if (data.focus) classes.push('is-focus');
  if (data.answer) classes.push('is-answer');
  if (pointedAt || data.goal) classes.push('is-hint');
  if (wrapped(data.label, SIGN.px, SIGN.w).lines > SIGN.lines) classes.push('is-long');

  const style = dim === null ? undefined : ({ '--dim': dim } as CSSProperties);

  return (
    <div
      className={classes.join(' ')}
      style={style}
      data-pick={data.pick ?? undefined}
      data-side={data.side}
    >
      <motion.div className="n-pos-move" style={{ x, y }}>
        <button
          type="button"
          className={`n-station ${fillClass(data.meanLevel)}`}
          aria-pressed={data.implicit ? data.selected : data.expanded}
          aria-label={data.label}
          {...press}
        >
          <span className="n-station-shape" aria-hidden="true" />
          <span className="n-station-label">{data.label}</span>
          <span className="n-name" aria-hidden="true">
            {data.label}
          </span>
          {data.dueCount > 0 && (
            <span className="n-due" aria-label={`${data.dueCount} due`}>
              {data.dueCount}
            </span>
          )}
        </button>
      </motion.div>
    </div>
  );
}

export const PositionNode = memo(PositionNodeImpl);

/**
 * Technique node (SPEC §7) — a stop of an open station's strip: a 28 px disc
 * on its category's line, its whole name beside it, and where it leads. The
 * node is the ROW (layout/strip.ts `StripStop.row`), so the name is as good a
 * target as the disc. A React Flow CHILD of its position: the strip follows
 * when a station is dragged.
 *
 * Channels, one variable each, all baked by `useGraphModel`:
 *   hue = type (rim + glyph) · fill = stability (`m-*`)
 *   opacity = retrievability (`--alpha`) · ring = ease · motion = due.
 * Emergence multiplies the opacity rather than replacing it: the inner
 * `<motion.div>` carries the cluster's local progress and the inside of the
 * disc carries `--alpha`, so nested opacity gives exactly `local · alpha`
 * while each channel keeps a single owner. It slides down its line as the
 * strip opens, scale 0.9 → 1, never from 0.
 *
 * `--alpha` sits on `.n-disc`, the INSIDE, not on the `.n-mark` around it: the
 * mark is the rim, the due dot, the badges, the selection ring and the modes'
 * rings, and a memory that fades must not take them along (a due card is the
 * most faded of all, and its dot is what calls). The focus ring is the row's.
 *
 * Modes (spec §3.0 / §3.6 / §3.8 / §5.2):
 * - long press → `node/longPress` (focus, or a path preview while focused —
 *   the reducer decides), through the same sink as the position's;
 * - `masked` (recall, the tour's ask step): the name stays in the DOM for the
 *   unmask transition but is blurred past reading and `aria-hidden`, the
 *   button is announced as "Hidden technique in <position>", and where it
 *   leads is not written at all;
 * - `ghost` / `alt` / `question` / `focus` / `concept` are classes graph.css
 *   paints (ghost 0.6, a branch choice at the ladder's 0.5 with its label
 *   kept, static rings — the concept overlay's is dashed); `dim` is `--dim`,
 *   the cap the disc's opacity takes;
 * - `.n-tech-inner` hosts the grade ripple (motion/ripple.ts);
 * - a mouse resting on the row feeds the hover card through
 *   `overlays/hoverStore.ts` — never the reducer, never touch. It has no
 *   native `title` (a second, delayed hover surface that leaked the cue in
 *   recall / tour / quiz): trigger / cue reach assistive tech as its
 *   `aria-description`, dropped while masked or ghosted.
 */
import { memo, useCallback } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import type { NodeProps } from '@xyflow/react';
import { motion, useTransform } from 'motion/react';
import { categoryGlyph, categoryToken } from '../../../ui/category';
import { ArrowRight, Icon, Play, Star } from '../../../ui/icons';
import { emitNodeAction, type TechniqueFlowNode } from '../flowTypes';
import { whenLine } from '../../../../shared/trigger';
import { DIM } from '../learn/dim';
import { childLocal, clusterReduced, emergenceTransform } from '../motion/cluster';
import { setHover } from '../overlays/hoverStore';
import { useLongPress } from './useLongPress';

function TechniqueNodeImpl({ id, data, dragging }: NodeProps<TechniqueFlowNode>) {
  const { clusterId, index, drop } = data;
  const local = childLocal(clusterId, index);
  const emerging = (l: number) =>
    emergenceTransform(l, { x: 0, y: -drop }, clusterReduced(clusterId));
  const y = useTransform(local, (l) => emerging(l).y);
  const scale = useTransform(local, (l) => emerging(l).scale);
  const opacity = useTransform(local, (l) => emerging(l).opacity);

  const onLongPress = useCallback(() => {
    emitNodeAction({ type: 'node/longPress', id });
  }, [id]);
  const press = useLongPress({ onLongPress, dragging });
  const { onPointerLeave: endPress } = press;

  const onPointerEnter = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.pointerType === 'mouse') setHover(id);
    },
    [id],
  );
  const onPointerLeave = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      endPress(event);
      if (event.pointerType === 'mouse') setHover(null);
    },
    [endPress],
  );

  // Phase 1's filter flag dims at the ladder's node level until the model
  // bakes `dim` for every source (spec §3.0 / §4.9).
  const dim = data.dim ?? (data.dimmed ? DIM.node : null);

  const classes = ['n-tech-inner'];
  if (data.selected) classes.push('is-selected');
  if (dim !== null) classes.push('is-dim');
  if (data.aGame) classes.push('is-agame');
  if (data.masked) classes.push('is-masked');
  if (data.ghost) classes.push('is-ghost');
  if (data.alt) classes.push('is-alt');
  if (data.question) classes.push('is-question');
  if (data.focus) classes.push('is-focus');
  if (data.concept) classes.push('is-concept');

  const lastWord = data.label.lastIndexOf(' ') + 1;
  const innerStyle = dim === null ? undefined : ({ '--dim': dim } as CSSProperties);
  const discStyle = {
    '--hue': `var(${categoryToken(data.hue)})`,
    '--alpha': data.alpha,
    '--ring': data.ring,
  } as CSSProperties;

  return (
    <div className={classes.join(' ')} style={innerStyle} data-side={data.side === -1 ? 'l' : 'r'}>
      <motion.div className="n-tech-move" style={{ y, scale, opacity }}>
        <button
          type="button"
          className={`n-stop m-${data.level}`}
          style={discStyle}
          aria-label={data.masked ? `Hidden technique in ${data.positionLabel}` : data.label}
          aria-description={data.masked || data.ghost ? undefined : (data.description ?? undefined)}
          {...press}
          onPointerEnter={onPointerEnter}
          onPointerLeave={onPointerLeave}
        >
          <span className="n-mark" aria-hidden="true">
            <span className="n-disc">
              <Icon icon={categoryGlyph(data.hue)} size={16} />
            </span>
            {(data.gi || data.video) && (
              <span className="n-badges">
                {data.gi && <span className="n-badge-gi">gi</span>}
                {data.video && <Icon icon={Play} size={16} />}
              </span>
            )}
            {data.due && <span className={`n-due-dot${data.pulse ? ' n-due-pulse' : ''}`} />}
          </span>
          {/* The inner span is the mask's target: the label keeps its own opacity. */}
          <span className="n-label" aria-hidden="true">
            <span className="n-label-text">
              {data.label.slice(0, lastWord)}
              <span className="n-label-end">
                {data.label.slice(lastWord)}
                {data.aGame && <Icon icon={Star} size={16} className="n-star" />}
              </span>
            </span>
            {data.when !== null && <span className="n-when">{whenLine(data.when)}</span>}
            {data.to !== null && !data.masked && !data.toHidden && (
              <span className="n-to">
                <Icon icon={ArrowRight} size={16} />
                {data.to}
              </span>
            )}
          </span>
        </button>
      </motion.div>
    </div>
  );
}

export const TechniqueNode = memo(TechniqueNodeImpl);

/**
 * Long-press menu on a position (Phase 1 spec §1 / §2.3, decision G13 /
 * plan §9 #2; Phase 2 spec §3.12, REQ-menu-1 / REQ-focus-1): **Focus**,
 * Rehearse from here, Arrange and Open notes. A shortcut: its card
 * (overlays/PositionCard.tsx) has the same four, in sight. "Rehearse from
 * here" (plan §4.6 Flow rehearsal, follow-up B5) plays the chain from this
 * position to an A-game finish (`tour/fromHere` in store/tour.ts; a technique
 * offers the same from its sheet header). Focus is why the long press opens a
 * MENU instead of entering a mode directly: it joins the Phase 1 pair first
 * (`menu/pick focus` → `focus/set { id, degree: 1 }`). A technique has no
 * menu — its long press focuses directly — and while focused, a long press
 * on another position previews the route instead (the reducer decides; the
 * menu stays reachable on the focus node itself).
 *
 * Anchored with React Flow's `<NodeToolbar nodeId isVisible>`: it portals
 * into `.react-flow__renderer` and positions itself from the node's absolute
 * position and the live viewport, so it tracks the station through a camera
 * spring without re-rendering the node — and, unlike a flow-space overlay, it
 * does NOT scale with zoom, so the items stay tappable at Map tier
 * (facts-reactflow §4 `<NodeToolbar>`).
 *
 * `nodrag nopan` on the surface: without them a drag that starts on the menu
 * pans the canvas under it. Dismissal is the reducer's job — a pane tap peels
 * the menu first (`PEEL_ORDER`), and so does Escape.
 *
 * A labelled `group` of buttons rather than an ARIA menu: nothing here
 * implements the menu keyboard contract (focus in, ↑/↓ roving), which is
 * what that role promises a screen-reader user.
 */
import { NodeToolbar, Position } from '@xyflow/react';
import { ArrowLeftRight, BookOpen, CircleDot, Icon, Play } from '../../ui/icons';
import type { GraphAction } from './graphStore';
// Registers the lazy mode slices before this chunk can dispatch (store/registry.ts).
import './store/modeSlices';

/** The items, as `menu/pick` names them. */
export type LongPressMenuItem = Extract<GraphAction, { type: 'menu/pick' }>['item'];

export interface LongPressMenuBodyProps {
  /** The position's name, for the menu's accessible name. */
  label?: string;
  onPick: (item: LongPressMenuItem) => void;
}

/** The four items — server-renderable (the toolbar itself is a portal). */
export function LongPressMenuBody({ label, onPick }: LongPressMenuBodyProps) {
  return (
    <div
      className="g-menu g-menu--node nodrag nopan"
      role="group"
      aria-label={label !== undefined ? `${label} actions` : 'Position actions'}
    >
      <button type="button" className="g-menu-item" onClick={() => onPick('focus')}>
        <Icon icon={CircleDot} size={16} />
        <span>Focus</span>
      </button>
      <button type="button" className="g-menu-item" onClick={() => onPick('rehearse')}>
        <Icon icon={Play} size={16} />
        <span>Rehearse from here</span>
      </button>
      <button type="button" className="g-menu-item" onClick={() => onPick('arrange')}>
        <Icon icon={ArrowLeftRight} size={16} />
        <span>Arrange</span>
      </button>
      <button type="button" className="g-menu-item" onClick={() => onPick('notes')}>
        <Icon icon={BookOpen} size={16} />
        <span>Open notes</span>
      </button>
    </div>
  );
}

export interface LongPressMenuProps extends LongPressMenuBodyProps {
  /** `ui.menu?.id` — null renders nothing. */
  id: string | null;
}

export function LongPressMenu({ id, label, onPick }: LongPressMenuProps) {
  if (id === null) return null;
  return (
    <NodeToolbar nodeId={id} isVisible position={Position.Bottom} offset={14}>
      <LongPressMenuBody label={label} onPick={onPick} />
    </NodeToolbar>
  );
}

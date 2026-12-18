/**
 * Everything else the map can do (SPEC §7), behind "Tools": each with its name
 * and a line that says what it does, in four groups. A phone has them as a
 * sheet, a desktop under their button. Loaded the first time they open.
 *
 * A mode that is on says so, and the same row ends it. "Auto-arrange" asks
 * twice when stations were placed by hand: it puts every one of them somewhere
 * else, and there is no way back.
 *
 * ARIA: labelled groups of buttons, the modes with `aria-pressed`; not a menu,
 * whose keyboard contract (focus moves in, ↑ ↓ roving) nothing here keeps.
 */
import { Fragment, useEffect, useEffectEvent, useId, useRef, type RefObject } from 'react';
import { countNoun } from '../../../shared/plural';
import { haptic } from '../../pwa/haptics';
import {
  ArrowLeftRight,
  CircleDashed,
  ClipboardCheck,
  EyeOff,
  Icon,
  Layers,
  Maximize,
  Plus,
  RotateCcw,
  Search,
  Waypoints,
  type LucideIcon,
} from '../../ui/icons';
import { ArmedFuse, useArmed } from '../../ui/kit/ConfirmButton';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { Sheet } from '../../ui/kit/Sheet';
import type { GraphAction, GraphUi } from './graphStore';
import { useZoomButtons, zoomButtons } from './mapSettings';
import { useDispatch, useGraphUi } from './useGraphStore';
// Registers the lazy mode slices before this chunk can dispatch (store/registry.ts).
import './store/modeSlices';

export interface MapTool {
  label: string;
  /** What it does, in one line. */
  hint: string;
  icon: LucideIcon;
  /** A mode: whether it is on. */
  on?: boolean;
  disabled?: boolean;
  /** Asked before it runs: what the first tap turns the line into. */
  confirm?: string;
  run(): void;
}

export interface ToolGroup {
  name: string;
  tools: MapTool[];
}

type ToolsUi = Pick<
  GraphUi,
  'arrange' | 'arranging' | 'chain' | 'layout' | 'lens' | 'quiz' | 'recall' | 'tour'
>;

/** The zoom buttons' setting, as the tools see it. */
export interface ZoomSetting {
  on: boolean;
  set(on: boolean): void;
}

export function toolGroups(
  ui: ToolsUi,
  dispatch: (action: GraphAction) => void,
  zoom: ZoomSetting,
): ToolGroup[] {
  const placed = [...ui.layout.values()].filter((point) => point.source === 'user').length;
  const learning = ui.tour !== null || ui.quiz !== null;
  const send = (action: GraphAction) => (): void => dispatch(action);
  return [
    {
      name: 'Learn',
      tools: [
        {
          label: 'Recall mode',
          hint: 'Hide the names and test yourself',
          icon: EyeOff,
          on: ui.recall.on,
          run: send({ type: 'recall/toggle' }),
        },
        {
          label: 'Fill in the map',
          hint: 'Say where each technique leads',
          icon: ClipboardCheck,
          on: ui.quiz !== null,
          run: send({ type: ui.quiz === null ? 'quiz/start' : 'quiz/exit' }),
        },
        {
          label: 'Mastery lens',
          hint: 'See what you know and what is fading',
          icon: CircleDashed,
          on: ui.lens,
          run: send({ type: 'lens/toggle' }),
        },
      ],
    },
    {
      name: 'Flow',
      tools: [
        {
          label: 'Chain player',
          hint: 'Rehearse the way between two positions',
          icon: Waypoints,
          on: ui.chain.mode !== null,
          run: send({ type: 'chain/toggle' }),
        },
      ],
    },
    {
      name: 'Arrange',
      tools: [
        {
          label: 'Arrange positions',
          // A rehearsal's or a quiz's card holds the bottom of the map, where
          // Arrange shows its Done: it waits for them (review 2026-12-17).
          hint: learning ? 'Not during a rehearsal or a quiz' : 'Drag each one where you want it',
          icon: ArrowLeftRight,
          on: ui.arrange,
          disabled: learning && !ui.arrange,
          run: send({ type: 'arrange/set', on: !ui.arrange }),
        },
        {
          label: 'Auto-arrange',
          hint: 'Let the app place every position',
          icon: RotateCcw,
          disabled: ui.arranging !== null,
          confirm:
            placed === 0
              ? undefined
              : `Tap again: ${countNoun(placed, 'position')} you placed will move`,
          run: send({ type: 'arrange/auto' }),
        },
      ],
    },
    {
      name: 'View',
      tools: [
        {
          label: 'Fit to screen',
          hint: 'Show all of it, as open as it is',
          icon: Maximize,
          run: send({ type: 'camera/request', goal: { kind: 'overview' } }),
        },
        {
          label: 'Expand all',
          hint: 'Open every position',
          icon: Plus,
          run: send({ type: 'expandAll' }),
        },
        {
          label: 'Collapse all',
          hint: 'Close every position',
          icon: Layers,
          run: send({ type: 'collapseAll' }),
        },
        {
          label: 'Zoom buttons',
          hint: 'Keep − and + on the map',
          icon: Search,
          on: zoom.on,
          run: () => zoom.set(!zoom.on),
        },
      ],
    },
  ];
}

function ToolRow({ tool, onDone }: { tool: MapTool; onDone(): void }) {
  const hintId = useId();
  const [armed, setArmed] = useArmed<true>();
  const asks = tool.confirm !== undefined;
  const row = (
    <button
      type="button"
      className={armed === null ? 'g-toolrow' : 'g-toolrow is-armed'}
      aria-pressed={tool.on}
      aria-describedby={hintId}
      disabled={tool.disabled}
      onClick={() => {
        if (asks && armed === null) {
          haptic('warn');
          setArmed(true);
          return;
        }
        setArmed(null);
        haptic('tick');
        tool.run();
        onDone();
      }}
    >
      <Icon icon={tool.icon} size={24} />
      <span className="g-toolrow__text">
        <span className="g-toolrow__name">{tool.label}</span>
        <span className="g-toolrow__hint" id={hintId} role={asks ? 'status' : undefined}>
          {armed === null ? tool.hint : tool.confirm}
        </span>
      </span>
      {tool.on === true && (
        <span className="g-toolrow__on" aria-hidden="true">
          On
        </span>
      )}
    </button>
  );
  return asks ? (
    <ArmedFuse armed={armed !== null} block>
      {row}
    </ArmedFuse>
  ) : (
    row
  );
}

/** The four groups — server-renderable. */
export function ToolList({ groups, onDone }: { groups: readonly ToolGroup[]; onDone(): void }) {
  return (
    <div className="g-tools">
      {groups.map((group) => (
        <Fragment key={group.name}>
          <SectionLabel as="h3">{group.name}</SectionLabel>
          {group.tools.map((tool) => (
            <ToolRow key={tool.label} tool={tool} onDone={onDone} />
          ))}
        </Fragment>
      ))}
    </div>
  );
}

const selectSelf = (s: GraphUi): GraphUi => s;

export interface MapToolsProps {
  open: boolean;
  /** Under the button (a desktop); a phone's sheet otherwise. */
  popover: boolean;
  /** Their button: pressing it again is its own business. */
  anchor: RefObject<HTMLElement | null>;
  onClose(): void;
}

export function MapTools({ open, popover, anchor, onClose }: MapToolsProps) {
  const dispatch = useDispatch();
  const ui = useGraphUi(selectSelf);
  const zoomOn = useZoomButtons();
  const groups = toolGroups(ui, dispatch, { on: zoomOn, set: (on) => zoomButtons.set(on) });
  const box = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const hanging = open && popover;
  const onPress = useEffectEvent((event: PointerEvent) => {
    const at = event.target;
    if (at instanceof Node && [box, anchor].some((ref) => ref.current?.contains(at))) return;
    onClose();
  });
  // Before the map's own Escape, which would close one of ITS layers instead.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    onClose();
    anchor.current?.focus();
  });
  useEffect(() => {
    if (!hanging) return undefined;
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [hanging]);

  if (!popover) {
    return (
      <Sheet open={open} onClose={onClose} title="Tools" initialSnap="full">
        <ToolList groups={groups} onDone={onClose} />
      </Sheet>
    );
  }
  if (!open) return null;
  return (
    <div ref={box} className="g-toolpop" role="group" aria-labelledby={titleId}>
      {/* The sheet's title, which the panel has no room to show: the groups are under it. */}
      <h2 id={titleId} className="k-visually-hidden">
        Tools
      </h2>
      <ToolList groups={groups} onDone={onClose} />
    </div>
  );
}

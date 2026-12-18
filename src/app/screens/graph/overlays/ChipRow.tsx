/**
 * The chips under the toolbar (overlays/chips.ts): the filters that are on,
 * each taken off by its cross, then the last things opened, each a tap away.
 * One row that scrolls sideways under the screen's edges; names are whole.
 *
 * No transitions at all: the trail changes on every selection, and nothing
 * animates on actions repeated dozens of times a session (plan §4.7).
 */
import { useMemo, type Ref } from 'react';
import { haptic } from '../../../pwa/haptics';
import { Icon, X } from '../../../ui/icons';
import { CategoryAvatar } from '../../../ui/kit/CategoryAvatar';
import type { GraphView } from '../graphData';
import type { GraphUi } from '../graphStore';
import { useDispatch, useGraphUi } from '../useGraphStore';
import { filterChips, trailChips, type FilterChip, type TrailChip } from './chips';
import { useRowHeight } from './rowHeight';
import '../graph-nav.css';

export interface ChipRowBodyProps {
  filters: readonly FilterChip[];
  trail: readonly TrailChip[];
  onClear(chip: FilterChip): void;
  onPick(id: string): void;
  ref?: Ref<HTMLDivElement>;
}

/** The row — server-renderable; nothing when there is neither. */
export function ChipRowBody({ filters, trail, onClear, onPick, ref }: ChipRowBodyProps) {
  if (filters.length + trail.length === 0) return null;
  return (
    <div ref={ref} className="g-chips">
      {filters.length > 0 && (
        <div className="g-chips__set" role="group" aria-label="Filters on">
          {filters.map((chip) => (
            <button
              key={chip.key}
              type="button"
              className="g-chip is-on"
              aria-label={`Remove the filter ${chip.name}`}
              onClick={() => {
                haptic('tick');
                onClear(chip);
              }}
            >
              {chip.type !== null && <CategoryAvatar type={chip.type} size={20} />}
              {chip.name}
              <Icon icon={X} size={16} />
            </button>
          ))}
        </div>
      )}
      {trail.length > 0 && (
        <div className="g-chips__set" role="group" aria-label="Recent">
          {trail.map((chip) => (
            <button
              key={chip.id}
              type="button"
              className="g-chip"
              data-kind={chip.kind}
              data-id={chip.id}
              aria-label={`Recent: ${chip.name}`}
              onClick={() => onPick(chip.id)}
            >
              <CategoryAvatar type={chip.type} size={20} />
              {chip.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const selectSelf = (s: GraphUi): GraphUi => s;

export interface ChipRowProps {
  view: GraphView;
  onHeight(px: number): void;
}

export function ChipRow({ view, onHeight }: ChipRowProps) {
  const row = useRowHeight(onHeight);
  const dispatch = useDispatch();
  const ui = useGraphUi(selectSelf);
  const filters = useMemo(() => filterChips(ui, view.concepts), [ui, view.concepts]);
  const trail = useMemo(() => trailChips(ui, view), [ui, view]);
  return (
    <ChipRowBody
      ref={row}
      filters={filters}
      trail={trail}
      onClear={(chip) => dispatch(chip.clear)}
      onPick={(id) => dispatch({ type: 'trail/pick', id })}
    />
  );
}

/**
 * With nothing in hand (dock.ts): the way back to the whole map on the left,
 * the lists on the right, and − / + beside the first where they are wanted
 * (mapSettings.ts).
 */
import { haptic } from '../../../pwa/haptics';
import { Icon, ListOrdered, Maximize, Minus, Plus } from '../../../ui/icons';
import type { Pills } from '../dock';

/** One press of − or +. */
const ZOOM_STEP = 1.3;

export interface MapPillsProps {
  pills: Pills;
  zoom: boolean;
  onOverview(): void;
  onLists(): void;
  onZoom(factor: number): void;
}

export function MapPills({ pills, zoom, onOverview, onLists, onZoom }: MapPillsProps) {
  return (
    <div className="g-pills">
      {pills.overview && (
        <button type="button" className="g-pill" onClick={onOverview}>
          <Icon icon={Maximize} size={20} />
          Overview
        </button>
      )}
      {pills.overview && zoom && (
        <div className="g-pill-pair">
          <button type="button" aria-label="Zoom out" onClick={() => onZoom(1 / ZOOM_STEP)}>
            <Icon icon={Minus} size={20} />
          </button>
          <button type="button" aria-label="Zoom in" onClick={() => onZoom(ZOOM_STEP)}>
            <Icon icon={Plus} size={20} />
          </button>
        </div>
      )}
      {pills.lists && (
        <button
          type="button"
          className="g-pill g-pill--end"
          onClick={() => {
            haptic('tick');
            onLists();
          }}
        >
          <Icon icon={ListOrdered} size={20} />
          Lists
        </button>
      )}
    </div>
  );
}

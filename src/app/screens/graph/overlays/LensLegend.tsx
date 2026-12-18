/**
 * Mastery lens legend (Phase 2 spec §3.9, REQ-lens-3): while `.is-lens`
 * re-encodes the map by mastery alone, a strip names the code — the
 * four fill levels (the same stop the rows show, filled like the map's
 * discs: ○ New · ◔ Learning · ◑ Reviewing · ● Mastered), "faded = rusty" (a
 * stop at the 0.45 retrievability floor) and "pulsing = due" (a static due
 * dot) — and × turns the lens off.
 *
 * `<Panel position="top-center">`, under the toolbar band (`--g-top`). The row
 * is shared, recall HUD > legend > chips (spec §3.9), so the legend yields while
 * recall runs, and the chips yield to it (DEC-13, overlays/chips.ts). No
 * animation.
 */
import { Panel } from '@xyflow/react';
import type { SrsStatus } from '../../../../shared/types';
import { X } from '../../../ui/icons';
import { IconButton } from '../../../ui/kit/IconButton';
import { MasteryGlyph } from '../../../ui/kit/MasteryGlyph';
import type { GraphUi } from '../graphStore';
import { useDispatch, useGraphUi } from '../useGraphStore';
import { useRowHeight } from './rowHeight';
import '../graph-nav.css';

/** The four fill levels, in ramp order. */
export const LEGEND_SWATCHES: readonly { level: 0 | 1 | 2 | 3; status: SrsStatus; word: string }[] =
  [
    { level: 0, status: 'new', word: 'New' },
    { level: 1, status: 'learning', word: 'Learning' },
    { level: 2, status: 'reviewing', word: 'Reviewing' },
    { level: 3, status: 'mastered', word: 'Mastered' },
  ];

/** The legend shows while the lens is on, unless recall owns the top-centre slot. */
export function selectLegendVisible(s: Pick<GraphUi, 'lens' | 'recall'>): boolean {
  return s.lens && !s.recall.on;
}

/** The strip — server-renderable. */
export function LensLegendBody({ onClose }: { onClose(): void }) {
  return (
    <div className="g-legend" role="group" aria-label="Mastery legend">
      <div className="g-legend-items">
        {LEGEND_SWATCHES.map((s) => (
          <span key={s.level} className="g-legend-swatch" data-level={s.level}>
            <MasteryGlyph status={s.status} />
            <span aria-hidden="true">{s.word}</span>
          </span>
        ))}
        <span className="g-legend-note">
          <span className="g-legend-rusty" aria-hidden="true">
            <MasteryGlyph status="mastered" />
          </span>
          faded = rusty
        </span>
        <span className="g-legend-note">
          <span className="g-legend-dot" aria-hidden="true" />
          pulsing = due
        </span>
      </div>
      <IconButton icon={X} label="Close the mastery lens" onClick={onClose} />
    </div>
  );
}

const selectLens = (s: GraphUi): boolean => s.lens;
const selectRecall = (s: GraphUi): GraphUi['recall'] => s.recall;

export function LensLegend({ onHeight }: { onHeight(px: number): void }) {
  const row = useRowHeight(onHeight);
  const dispatch = useDispatch();
  const lens = useGraphUi(selectLens);
  const recall = useGraphUi(selectRecall);
  if (!selectLegendVisible({ lens, recall })) return null;
  return (
    <Panel ref={row} position="top-center" className="g-legend-panel">
      <LensLegendBody onClose={() => dispatch({ type: 'lens/toggle' })} />
    </Panel>
  );
}

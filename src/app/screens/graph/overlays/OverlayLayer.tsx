/**
 * Shared SVG defs + slots inside the flow (Phase 1 spec §5.6 / §1, Phase 2
 * spec §1.2 / §5.1).
 *
 * React Flow renders EVERY edge in its own `<svg>` (facts-reactflow §9.15),
 * so `<defs>` are not shared automatically: a gradient or filter referenced
 * by id has to exist in the same document, once. This component renders that
 * one `<svg class="g-defs">` inside a `<ViewportPortal>` (the last child of
 * `.react-flow__viewport`, so it pans and zooms with the flow) and keeps the
 * ids prefixed `g-` so they cannot collide with React Flow's own markers.
 *
 * Two slots ride along:
 * - `children` go into the same viewport portal in FLOW coordinates: the
 *   mastered-bloom rings (GraphModes' `FlowModes`);
 * - `hud` goes into a screen-fixed `<Panel>`, for chrome that must not zoom.
 *
 * The defs: `#g-glow` (a 2 px Gaussian blur merged under the source), the
 * halo the bloom ring (`Blooms.tsx`) draws with `filter="url(#g-glow)"`.
 */
import type { ReactNode } from 'react';
import { Panel, ViewportPortal } from '@xyflow/react';

export interface OverlayLayerProps {
  /** Flow-space overlays. Position them yourself, absolutely. */
  children?: ReactNode;
  /** Screen-fixed HUD, top-right of the stage. */
  hud?: ReactNode;
}

/**
 * The one shared `<defs>` carrier (exported so a server render can pin the
 * ids — the viewport portal itself cannot render outside a browser).
 */
export function GraphDefs() {
  return (
    <svg className="g-defs" aria-hidden="true" focusable="false">
      <defs>
        {/* Glow under a bloom ring (≤ 3 elements at a time, spec §3.10 /
            plan §5.3): the blurred copy merged UNDER the crisp stroke. */}
        <filter id="g-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
    </svg>
  );
}

export function OverlayLayer({ children, hud }: OverlayLayerProps) {
  return (
    <>
      <ViewportPortal>
        <GraphDefs />
        {children}
      </ViewportPortal>
      {hud !== undefined && (
        <Panel position="top-right" className="g-hud">
          {hud}
        </Panel>
      )}
    </>
  );
}

/**
 * Semantic-zoom controller (Phase 1 spec §4.1) — renders nothing and is the
 * ONLY thing on the graph that watches the viewport.
 *
 * Per frame it writes three things:
 *   --zoom        the raw zoom, so CSS can keep the overview's names and due
 *                 counts at one size on screen, on the layers that read it
 *                 (`zoomHosts`)
 *   data-tier     map | region | detail (hysteresis, so a pinch cannot flap),
 *                 on the `.react-flow` root
 *   data-far      0 | 1 | 2 (`farness`), on the root: the lines' width
 * and it dispatches `tier/set` ONLY when the discrete tier changes.
 *
 * Why the DOM and not state: every node and edge would otherwise re-render on
 * every pan frame. `useOnViewportChange({ onChange })` fires for programmatic
 * frames too (facts-reactflow §2) — which is exactly right here, since the
 * camera driver's own spring must move the tier with it.
 */
import { useCallback, useEffect, useRef } from 'react';
import { useOnViewportChange, useReactFlow, useStoreApi } from '@xyflow/react';
import type { Viewport } from '@xyflow/react';
import { farness, tierFor } from './tiers';
import { useDispatch, useGraphStoreApi } from './useGraphStore';

/** An element `--zoom` is written on (a test fake fits). */
export interface ZoomHost {
  readonly isConnected: boolean;
  readonly classList: Pick<DOMTokenList, 'contains'>;
  readonly style: Pick<CSSStyleDeclaration, 'setProperty'>;
}

/** The `.react-flow` root as `zoomHosts` reads it (a test fake fits). */
export interface ZoomRoot extends ZoomHost {
  querySelector(
    selectors: '.react-flow__viewport',
  ): { readonly children: ArrayLike<object> } | null;
}

/** React Flow's edge layer, and the one the lines are in: no rule under them reads `--zoom`. */
export const EDGE_LAYER_CLASSES = ['react-flow__edges', 'react-flow__edgelabel-renderer'] as const;

/** An HTML or SVG element: both carry an inline style and a class list. */
const isZoomHost = (node: object): node is ZoomHost => 'style' in node && 'classList' in node;

/**
 * Where `--zoom` goes: the nodes and the viewport portal, which hold every
 * rule that reads it (the overview's names, the due counts, the "When …" line
 * of a selected technique), never the edge layers. An inherited custom
 * property restyles the whole subtree it is set on, every frame of a pinch or
 * wheel: on the root it restyled every line of the map for nothing. The root,
 * when the viewport is not there to split.
 */
export function zoomHosts(root: ZoomRoot): ZoomHost[] {
  const viewport = root.querySelector('.react-flow__viewport');
  if (viewport === null) return [root];
  const hosts = Array.from(viewport.children)
    .filter(isZoomHost)
    .filter((host) => !EDGE_LAYER_CLASSES.some((name) => host.classList.contains(name)));
  return hosts.length === 0 ? [root] : hosts;
}

export function TierController() {
  const rf = useReactFlow();
  const flowStore = useStoreApi();
  const store = useGraphStoreApi();
  const dispatch = useDispatch();
  // React Flow renders its viewport layers once; re-read them only if one left.
  const hosts = useRef<ZoomHost[]>([]);

  const onChange = useCallback(
    (viewport: Viewport) => {
      const previous = store.getState().tier;
      const tier = tierFor(viewport.zoom, previous);
      const dom = flowStore.getState().domNode;
      if (dom !== null) {
        if (hosts.current.length === 0 || hosts.current.some((host) => !host.isConnected)) {
          hosts.current = zoomHosts(dom);
        }
        const zoom = String(viewport.zoom);
        for (const host of hosts.current) host.style.setProperty('--zoom', zoom);
        if (dom.dataset.tier !== tier) dom.dataset.tier = tier;
        const far = String(farness(viewport.zoom));
        if (dom.dataset.far !== far) dom.dataset.far = far;
      }
      if (tier !== previous) dispatch({ type: 'tier/set', tier });
    },
    [dispatch, flowStore, store],
  );

  useOnViewportChange({ onChange });

  // First paint: the flow starts at `defaultViewport`, which never fires a
  // change event, so the attributes would stay unset until the first gesture.
  useEffect(() => {
    onChange(rf.getViewport());
  }, [onChange, rf]);

  return null;
}

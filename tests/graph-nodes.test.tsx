/**
 * The map's two kinds of node (SPEC §7), rendered with react-dom/server inside
 * a bare `<ReactFlowProvider>`: a station and a stop.
 *
 * It pins the contract `useGraphModel` writes into `node.data`: every visual
 * channel is a class, a custom property or a word here, never a computation
 * inside the component. The lines between them are one drawing, not edges of
 * React Flow: tests/map-scene.test.tsx.
 *
 * The rest reads graph.css / tokens.css as text. What it guards is invisible to
 * a server render (React Flow's own inline style, a token that collapses to
 * 0 ms, a class that loses the cascade), so the stylesheet itself is the only
 * place it can be asserted without a browser (tests/helpers/cssCascade.ts).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import { sheetLiftPx } from '../src/app/screens/graph/GraphCanvas';
import {
  EDGE_LAYER_CLASSES,
  zoomHosts,
  type ZoomHost,
  type ZoomRoot,
} from '../src/app/screens/graph/TierController';
import { SHEET_INSET } from '../src/app/screens/graph/motion/camera';
import { SHEET_DETENTS } from '../src/app/ui/kit/Sheet';
import {
  POSITION_FLAGS_IDLE,
  TECHNIQUE_FLAGS_IDLE,
  type PositionFlowNode,
  type PositionNodeData,
  type TechniqueFlowNode,
  type TechniqueNodeData,
} from '../src/app/screens/graph/flowTypes';
import { PositionNode } from '../src/app/screens/graph/nodes/PositionNode';
import { TechniqueNode } from '../src/app/screens/graph/nodes/TechniqueNode';
import { clearClusters } from '../src/app/screens/graph/motion/cluster';
import {
  HOVER,
  getHover,
  resetHover,
  setHint,
  setHover,
  subscribeHover,
} from '../src/app/screens/graph/overlays/hoverStore';
import {
  cascadedValue,
  declarations,
  keyframes,
  reducedMotionBlock,
  ruleBody,
  splitTop,
  topLevelRules,
  transitionOf,
  type ElementModel,
} from './helpers/cssCascade';

function positionProps(data: Partial<PositionNodeData> = {}): NodeProps<PositionFlowNode> {
  return {
    id: 'half_guard_top',
    type: 'position',
    width: 120,
    height: 56,
    dragging: false,
    zIndex: 3,
    selectable: false,
    deletable: false,
    selected: false,
    draggable: false,
    isConnectable: false,
    positionAbsoluteX: 100,
    positionAbsoluteY: 200,
    data: {
      label: 'Half Guard Top',
      childCount: 4,
      meanLevel: 1.6,
      dueCount: 2,
      expanded: false,
      selected: false,
      goal: false,
      dimmed: false,
      implicit: false,
      side: 'b',
      ...POSITION_FLAGS_IDLE,
      ...data,
    },
  };
}

function techniqueProps(data: Partial<TechniqueNodeData> = {}): NodeProps<TechniqueFlowNode> {
  return {
    id: 'knee_slice_counter',
    type: 'technique',
    parentId: 'half_guard_top',
    width: 180,
    height: 48,
    dragging: false,
    zIndex: 4,
    selectable: false,
    deletable: false,
    selected: false,
    draggable: false,
    isConnectable: false,
    positionAbsoluteX: 100,
    positionAbsoluteY: 300,
    data: {
      label: 'Knee Slice Counter Roll',
      type: 'sweep',
      hue: 'sweep',
      glyph: 'rotate-ccw',
      level: 2,
      alpha: 0.8,
      ring: 2,
      due: false,
      pulse: false,
      aGame: false,
      gi: false,
      video: false,
      selected: false,
      dimmed: false,
      clusterId: 'half_guard_top',
      index: 0,
      side: 1,
      drop: 96,
      to: 'Mount',
      toHidden: false,
      when: null,
      positionLabel: 'Half Guard Top',
      ...TECHNIQUE_FLAGS_IDLE,
      ...data,
    },
  };
}

function render(node: ReactElement): string {
  return renderToStaticMarkup(<ReactFlowProvider>{node}</ReactFlowProvider>);
}
const station = (data?: Partial<PositionNodeData>): string =>
  render(<PositionNode {...positionProps(data)} />);
const stop = (data?: Partial<TechniqueNodeData>): string =>
  render(<TechniqueNode {...techniqueProps(data)} />);

/** The first element whose class list contains `cls`, its tag alone. */
function tagWith(html: string, cls: string): string {
  const m = new RegExp(`<[a-z]+[^>]*class="(?:[^"]* )?${cls}(?: [^"]*)?"[^>]*>`).exec(html);
  return m?.[0] ?? '';
}
/** What a piece of markup says, tags out. */
const words = (html: string): string => html.replace(/<[^>]*>/g, '');

describe('a node is its button', () => {
  it('no handle to connect: the lines are not React Flow’s', () => {
    for (const html of [station(), stop()]) {
      expect(html).not.toContain('handle');
      expect(html.match(/<button/g)).toHaveLength(1);
    }
  });

  it('everything that is drawn of it is inside the button: every part is the same target', () => {
    const inButton = (html: string): string => /<button[\s\S]*<\/button>/.exec(html)?.[0] ?? '';
    const s = inButton(station());
    for (const cls of ['n-station-shape', 'n-station-label', 'n-name', 'n-due']) {
      expect(tagWith(s, cls), cls).not.toBe('');
    }
    const t = inButton(stop({ due: true, when: 'They post a hand' }));
    for (const cls of ['n-mark', 'n-disc', 'n-due-dot', 'n-label-text', 'n-when', 'n-to']) {
      expect(tagWith(t, cls), cls).not.toBe('');
    }
  });
});

describe('PositionNode', () => {
  it('is a labelled toggle: pressed while its techniques are open', () => {
    expect(station()).toContain('aria-pressed="false"');
    expect(station({ selected: true })).toContain('aria-pressed="false"');
    expect(station({ expanded: true })).toContain('aria-pressed="true"');
    expect(station()).toContain('aria-label="Half Guard Top"');
  });

  it('one no card stands for has nothing to open: pressed while it is in hand', () => {
    const html = station({ implicit: true });
    expect(tagWith(html, 'n-pos-inner')).toContain('is-implicit');
    expect(html).toContain('aria-pressed="false"');
    expect(station({ implicit: true, selected: true })).toContain('aria-pressed="true"');
  });

  it('rounds the fractional mean mastery onto the four-step fill', () => {
    const level = (meanLevel: number): string | undefined =>
      /class="n-station (m-\d)"/.exec(station({ meanLevel }))?.[1];
    expect(level(1.6)).toBe('m-2');
    expect(level(1.4)).toBe('m-1');
    expect(level(0)).toBe('m-0');
    // Clamped, so a bad aggregate can never produce a class with no rule.
    expect(level(9)).toBe('m-3');
    expect(level(-3)).toBe('m-0');
  });

  it('shows the due count only when something is due', () => {
    expect(station({ dueCount: 2 })).toContain('class="n-due" aria-label="2 due">2</span>');
    expect(station({ dueCount: 0 })).not.toContain('n-due');
  });

  it('its name twice, whole: in the pill, and beside it on the overview, on the side the plan chose', () => {
    const label = 'Entry From Half Guard / Failed Butterfly';
    const html = station({ label, side: 'r' });
    expect(words(/<span class="n-station-label">[\s\S]*?<\/span>/.exec(html)?.[0] ?? '')).toBe(
      label,
    );
    expect(html).toContain(`<span class="n-name" aria-hidden="true">${label}</span>`);
    expect(tagWith(html, 'n-pos-inner')).toContain('data-side="r"');
    // Three lines in the pill: a step smaller.
    expect(tagWith(html, 'n-pos-inner')).toContain('is-long');
    expect(tagWith(station(), 'n-pos-inner')).not.toContain('is-long');
  });

  it('carries the state classes the CSS channels key on', () => {
    expect(station({ selected: true, expanded: true, dimmed: true })).toContain(
      'n-pos-inner is-selected is-expanded is-dim',
    );
  });
});

describe('TechniqueNode', () => {
  it('paints hue, retrievability and ring as custom properties, fill as a class', () => {
    const html = stop();
    expect(html).toContain('n-stop m-2');
    expect(html).toContain('--hue:var(--cat-sweep)');
    expect(html).toContain('--alpha:0.8');
    expect(html).toContain('--ring:2');
  });

  it('pairs the hue with its glyph and falls back to `other` for unknown types', () => {
    expect(stop()).toContain('lucide-rotate-ccw');
    const unknown = stop({ type: 'wristlock', hue: 'other' });
    expect(unknown).toContain('--hue:var(--cat-other)');
    expect(unknown).toContain('lucide-circle');
    // Position kinds share the neutral token (ui/category.ts).
    expect(stop({ hue: 'guard' })).toContain('--hue:var(--cat-position)');
  });

  it('its name is written whole, however long, and said once', () => {
    const label = 'Knee Slice Counter Roll To The Far Side Back Take';
    const html = stop({ label });
    expect(html).toContain(`aria-label="${label}"`);
    expect(words(/<span class="n-label-text">[\s\S]*?<\/span><\/span>/.exec(html)?.[0] ?? '')).toBe(
      label,
    );
    expect(html).toContain('<span class="n-label" aria-hidden="true">');
  });

  it('where it leads is under its name; a line that ends here says nothing', () => {
    const to = /<span class="n-to"><svg[\s\S]*?<\/svg>([^<]*)<\/span>/;
    expect(to.exec(stop())?.[1]).toBe('Mount');
    expect(stop({ to: null })).not.toContain('n-to');
  });

  it('never says where it leads while that is the question', () => {
    expect(stop({ masked: true })).not.toContain('Mount');
    expect(stop({ toHidden: true })).not.toContain('Mount');
  });

  it('a star holds on to the last word of an A-game’s name', () => {
    expect(stop()).not.toContain('n-star');
    const html = stop({ aGame: true });
    expect(tagWith(html, 'n-tech-inner')).toContain('is-agame');
    expect(html).toMatch(/<span class="n-label-end">Roll<svg[^>]*class="[^"]*n-star/);
    expect(ruleBody(GRAPH_CSS, '\n.n-label-end {')).toContain('white-space: nowrap');
  });

  it('renders the badges only when there is one', () => {
    expect(stop()).not.toContain('n-badges');
    const badged = stop({ gi: true, video: true });
    expect(badged).toContain('n-badges');
    expect(badged).toContain('lucide-play');
    expect(badged).toContain('n-badge-gi');
  });

  it('adds the due dot, and the capped pulse only for the top overdue cards', () => {
    expect(stop()).not.toContain('n-due-dot');
    expect(stop({ due: true })).toContain('class="n-due-dot"');
    expect(stop({ due: true, pulse: true })).toContain('n-due-dot n-due-pulse');
  });

  it('the trigger of the one in hand is under its name, as a sentence', () => {
    expect(stop()).not.toContain('n-when');
    expect(stop({ when: 'They post a hand' })).toContain(
      '<span class="n-when">When they post a hand</span>',
    );
  });

  it('trigger / cue reach assistive tech as aria-description — never a native title tooltip', () => {
    // The HoverCard (overlays/HoverCard) is the pointer's surface; a native
    // `title` was a second, OS-animated one that showed the cue in recall,
    // tour and quiz (plan §4.5 / §4.6 "asked before revealed").
    const html = stop({ description: 'When they knee slice — hips square' });
    expect(html).toContain('aria-description="When they knee slice — hips square"');
    expect(html).not.toMatch(/\stitle="/);
    expect(stop()).not.toContain('aria-description');
    // Masked (recall / the tour's ask step) or ghosted: the cue is the question.
    for (const flags of [{ masked: true }, { ghost: true }, { masked: true, ghost: true }]) {
      const hidden = stop({ description: 'When they knee slice', ...flags });
      expect(hidden, JSON.stringify(flags)).not.toContain('aria-description');
      expect(hidden).not.toMatch(/\stitle="/);
    }
  });

  it('its name is on the outer side of its line', () => {
    expect(tagWith(stop({ side: -1 }), 'n-tech-inner')).toContain('data-side="l"');
    expect(tagWith(stop({ side: 1 }), 'n-tech-inner')).toContain('data-side="r"');
  });

  it('first paint of an opening strip is invisible and up its line, never at its place', () => {
    // The effect runner calls runCluster BEFORE notify(), so the commit that
    // mounts the techniques must already read local ≈ 0 (spec §5.4), or every
    // opening flashes the strip at its final place for one frame.
    clearClusters();
    const style = /class="n-tech-move"[^>]*style="([^"]*)"/.exec(stop())?.[1] ?? '';
    expect(style).toContain('opacity:0');
    expect(style).toContain('translateY(-96px)');
    expect(style).toContain('scale(0.9)');
    clearClusters();
  });
});

// ─── Stylesheet guards (graph.css / tokens.css as text) ──────────────────────

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GRAPH_CSS = readFileSync(join(ROOT, 'src/app/screens/graph/graph.css'), 'utf8');
const NAV_CSS = readFileSync(join(ROOT, 'src/app/screens/graph/graph-nav.css'), 'utf8');
const TOKENS_CSS = readFileSync(join(ROOT, 'src/app/ui/tokens.css'), 'utf8');

type Tier = 'map' | 'region' | 'detail';

/** The `.react-flow` root with mode classes on (no fade in flight). */
const flowRoot = (tier: Tier, ...modes: string[]): ElementModel => ({
  tag: 'div',
  classes: ['react-flow', ...modes],
  attrs: { 'data-tier': tier },
});

/** The same root while motion/fade.ts holds `data-fade` on it. */
const fadingRoot = (fade: 'nodes' | 'group', ...modes: string[]): ElementModel => ({
  ...flowRoot('region', ...modes),
  attrs: { 'data-tier': 'region', 'data-fade': fade },
});

/** A station's painted parts under `root`. */
function stationParts(
  root: ElementModel,
  inner: readonly string[] = [],
  attrs: Record<string, string> = {},
) {
  const node: ElementModel = {
    tag: 'div',
    classes: ['n-pos-inner', ...inner],
    attrs,
    parent: root,
  };
  const move: ElementModel = { tag: 'div', classes: ['n-pos-move'], parent: node };
  const button: ElementModel = { tag: 'button', classes: ['n-station', 'm-1'], parent: move };
  const part = (cls: string): ElementModel => ({ tag: 'span', classes: [cls], parent: button });
  return {
    node,
    button,
    ring: { ...button, pseudo: 'before' } satisfies ElementModel,
    ripple: { ...button, pseudo: 'after' } satisfies ElementModel,
    shape: part('n-station-shape'),
    label: part('n-station-label'),
    name: part('n-name'),
    due: part('n-due'),
  };
}

/** A stop's painted parts under `root`. */
function stopParts(root: ElementModel, inner: readonly string[] = []) {
  const wrapper: ElementModel = {
    tag: 'div',
    classes: ['react-flow__node-technique'],
    parent: root,
  };
  const node: ElementModel = { tag: 'div', classes: ['n-tech-inner', ...inner], parent: wrapper };
  const move: ElementModel = { tag: 'div', classes: ['n-tech-move'], parent: node };
  const button: ElementModel = { tag: 'button', classes: ['n-stop', 'm-1'], parent: move };
  const mark: ElementModel = { tag: 'span', classes: ['n-mark'], parent: button };
  const disc: ElementModel = { tag: 'span', classes: ['n-disc'], parent: mark };
  const label: ElementModel = { tag: 'span', classes: ['n-label'], parent: button };
  return {
    wrapper,
    node,
    button,
    mark,
    ring: { ...mark, pseudo: 'after' } satisfies ElementModel,
    ripple: { ...mark, pseudo: 'before' } satisfies ElementModel,
    disc,
    glyph: { tag: 'svg', classes: ['lucide'], parent: disc } satisfies ElementModel,
    badges: { tag: 'span', classes: ['n-badges'], parent: mark } satisfies ElementModel,
    due: { tag: 'span', classes: ['n-due-dot'], parent: mark } satisfies ElementModel,
    label,
    text: { tag: 'span', classes: ['n-label-text'], parent: label } satisfies ElementModel,
  };
}
const on = (prop: string, el: ElementModel): string | null => cascadedValue(GRAPH_CSS, prop, el);

describe('the overview keeps techniques mounted but truly inert (C8, spec §4.1)', () => {
  it("silences React Flow's node WRAPPER, not just our inner div", () => {
    // NodeWrapper writes `pointer-events: all` INLINE whenever onClick is set,
    // and spec §5.1 always sets onNodeClick. pointer-events:none on
    // `.n-tech-inner` alone leaves the wrapper hit-testable, so a tap on an
    // invisible row still selects the technique and forces the camera to
    // REGION_ENTRY_ZOOM (G10). Only an author !important beats an inline style.
    const wrapper = ruleBody(GRAPH_CSS, "[data-tier='map'] .react-flow__node-technique");
    expect(wrapper).toMatch(/pointer-events:\s*none\s*!important/);
    // The inner div owns the opacity channel, plus `visibility` so the
    // hidden rows leave the Tab order — flipped only after the fade.
    const { node } = stopParts(flowRoot('map'));
    expect(on('opacity', node)).toBe('0');
    expect(on('visibility', node)).toBe('hidden');
    expect(transitionOf(on('transition', node), 'visibility')).toBe(
      'visibility 0s linear var(--g-fade)',
    );
    expect(on('pointer-events', node)).toBeNull();
    for (const tier of ['region', 'detail'] as const) {
      expect(on('opacity', stopParts(flowRoot(tier)).node), tier).toBeNull();
    }
  });
});

describe('rings never inherit the retrievability opacity (WCAG 1.4.11 / 2.4.7)', () => {
  it('--alpha fades the inside of a disc: never its rim, its dot, its rings or its name', () => {
    expect(stop()).toMatch(
      /<button[^>]*class="n-stop m-2"[^>]*>\s*<span class="n-mark" aria-hidden="true">\s*<span class="n-disc"/,
    );
    for (const tier of ['region', 'detail'] as const) {
      const parts = stopParts(flowRoot(tier));
      expect(on('opacity', parts.disc)).toBe('var(--alpha)');
      for (const el of [parts.button, parts.mark, parts.due, parts.label, parts.text]) {
        expect(on('opacity', el), el.classes.join()).toBeNull();
      }
    }
  });

  it('a dimmed station fades its words and mixes its rim and fill with the map: it stays opaque', () => {
    // It covers its lines: one that let them through would show them cross it.
    const parts = stationParts(flowRoot('region'), ['is-dim']);
    for (const el of [parts.node, parts.button, parts.shape]) {
      expect(on('opacity', el), el.classes.join()).toBeNull();
    }
    for (const el of [parts.label, parts.name, parts.due]) {
      expect(on('opacity', el), el.classes.join()).toBe('var(--dim)');
    }
    expect(on('border', parts.shape)).toContain('calc(var(--dim) * 100%), var(--map)');
    expect(on('background-color', parts.shape)).toContain('calc(var(--dim) * 22%), var(--station)');
    // So does a stop's rim, over the line it is on.
    const { mark } = stopParts(flowRoot('region'), ['is-dim']);
    expect(on('opacity', mark)).toBeNull();
    expect(on('border', mark)).toBe('3px solid var(--n-rim)');
    expect(on('--n-rim', mark)).toContain('calc(var(--dim) * 100%), var(--map)');
    expect(on('background', mark)).toMatch(/^radial-gradient\(closest-side, var\(--station\) /);
  });

  it('no hairline circle between a rim and its inside: the ground ends in the rim’s own colour', () => {
    // The two are separate boxes that meet: the last half px of the ground
    // showed through the smoothed edges of both.
    for (const inner of [[], ['is-dim'], ['is-ghost'], ['is-selected']]) {
      const { mark } = stopParts(flowRoot('region', 'is-tour'), inner);
      expect(on('background', mark), inner.join()).toBe(
        'radial-gradient(closest-side, var(--station) calc(100% - 0.5px), var(--n-rim))',
      );
      // Whatever recolours the rim recolours that edge: nothing sets it apart.
      expect(on('border-color', mark), inner.join()).toBeNull();
    }
    const ghost = stopParts(flowRoot('region', 'is-tour'), ['is-ghost']).mark;
    expect(on('--n-rim', ghost)).toBe('color-mix(in oklab, var(--hue) 60%, var(--map))');
  });

  it('a selected technique’s name stands off its ring, at every ring width', () => {
    // The button's own padding leaves 6 px between the disc and the name.
    const room = (tier: Tier, inner: readonly string[]) =>
      on('margin-inline', stopParts(flowRoot(tier), inner).label);
    expect(room('region', [])).toBeNull();
    expect(room('detail', [])).toBeNull();
    // 4.5 px of ring at Region; at Detail the ease ring (1 to 4 px) is under it.
    expect(room('region', ['is-selected'])).toBe('3px');
    expect(on('box-shadow', stopParts(flowRoot('region'), ['is-selected']).mark)).toContain(
      '0 0 0 4.5px var(--text-1)',
    );
    expect(room('detail', ['is-selected'])).toBe('calc(var(--ring) * 1px + 2px)');
    expect(on('box-shadow', stopParts(flowRoot('detail'), ['is-selected']).mark)).toContain(
      '0 0 0 calc(var(--ring) * 1px + 4px) var(--text-1)',
    );
  });

  it('the tour ghost fades the disc and the name, never the button that draws the focus ring', () => {
    const ghost = stopParts(flowRoot('region', 'is-tour'), ['is-ghost', 'is-masked']);
    expect(on('opacity', ghost.node)).toBeNull();
    expect(on('opacity', ghost.button)).toBeNull();
    expect(on('opacity', ghost.disc)).toBe('min(var(--alpha), 0.6)');
    expect(on('opacity', ghost.text), 'the ghost refines the mask').toBe('0.36');
    const dimmed = stopParts(flowRoot('region', 'is-tour'), ['is-ghost', 'is-dim']);
    expect(on('opacity', dimmed.disc)).toBe('min(var(--alpha), var(--dim), 0.6)');
    for (const rule of topLevelRules(GRAPH_CSS)) {
      for (const selector of rule.selectors.filter((s) => s.includes('is-ghost'))) {
        expect(selector, 'a ghost rule targets a painted part').toMatch(
          /\.n-(mark|disc|label-text)$/,
        );
      }
    }
  });
});

describe('the overview’s words hold their size on screen (plan §4.3 / §4.4, checklist F2)', () => {
  it('the name beside a station and its due count are counter-scaled by --zoom', () => {
    const { name, label, due } = stationParts(flowRoot('map'));
    expect(on('font-size', name)).toBe('calc(12px / var(--zoom))');
    expect(on('display', name)).toBe('block');
    expect(on('visibility', label)).toBe('hidden');
    expect(on('scale', due)).toBe('calc(1 / var(--zoom))');
    // Closer, the name is in the pill, at the map's scale.
    const near = stationParts(flowRoot('region'));
    expect(on('display', near.name)).toBe('none');
    expect(on('visibility', near.label)).toBeNull();
    expect(on('scale', near.due)).toBeNull();
  });

  it('no name is ever cut: they wrap, in the pill, beside it and on a strip', () => {
    for (const el of [
      stationParts(flowRoot('region')).label,
      stationParts(flowRoot('map')).name,
      stopParts(flowRoot('region')).text,
    ]) {
      expect(on('text-overflow', el), el.classes.join()).toBeNull();
      expect(on('-webkit-line-clamp', el)).toBeNull();
      expect(on('overflow', el)).toBeNull();
    }
  });

  it('--zoom is written on the viewport layers that read it, never on the lines’', () => {
    const layer = (name: string): ZoomHost & { name: string } => ({
      name,
      isConnected: true,
      classList: { contains: (token: string) => token === name },
      style: { setProperty: () => undefined },
    });
    const root = (children: object[] | null): ZoomRoot & { name: string } => ({
      ...layer('react-flow'),
      querySelector: () => (children === null ? null : { children }),
    });
    const [edges, lines] = EDGE_LAYER_CLASSES.map(layer);
    const nodes = layer('react-flow__nodes');
    const portal = layer('react-flow__viewport-portal');
    // React Flow's viewport order: edges, the lines' layer, nodes, portal.
    expect(zoomHosts(root([edges, lines, nodes, portal] as object[]))).toEqual([nodes, portal]);
    // No viewport (or nothing but edges) to split: the root, as before.
    const bare = root(null);
    expect(zoomHosts(bare)).toEqual([bare]);
    const edgesOnly = root([edges as object]);
    expect(zoomHosts(edgesOnly)).toEqual([edgesOnly]);

    // Every var(--zoom) reader is a part of a node. A rule on the lines would
    // read the :root default (1), so the counter-scale would silently stop.
    const LAYER_PARTS = ['.n-name', '.n-due', '.n-when', '.n-station-shape', '.n-station::before'];
    const readers = [GRAPH_CSS, NAV_CSS].flatMap((css) =>
      topLevelRules(css)
        .filter((rule) => rule.body.includes('var(--zoom)'))
        .flatMap((rule) => rule.selectors),
    );
    for (const selector of readers) {
      expect(
        LAYER_PARTS.some((part) => selector.endsWith(part)),
        `${selector} reads --zoom`,
      ).toBe(true);
    }
    for (const part of LAYER_PARTS) {
      expect(
        readers.some((selector) => selector.endsWith(part)),
        part,
      ).toBe(true);
    }
  });
});

describe('graph crossfades survive reduced motion (spec §4.1 / §5.7 / §6)', () => {
  it('--g-fade is declared once and never collapsed to 0ms', () => {
    expect(TOKENS_CSS).toMatch(/--g-fade:\s*150ms/);
    // Both reduced-motion switches zero the shared duration tokens; --g-fade
    // must appear in neither, or the reduced-motion camera is a bare cut.
    const media = TOKENS_CSS.slice(TOKENS_CSS.indexOf('@media (prefers-reduced-motion'));
    expect(media).not.toContain('--g-fade');
    expect(/--g-fade:\s*0/.test(TOKENS_CSS)).toBe(false);
  });

  it('every tier / camera fade reads --g-fade instead of --dur-fast', () => {
    expect(ruleBody(GRAPH_CSS, '.g-crossfade .react-flow__nodes')).toContain('var(--g-fade)');
    for (const tier of ['map', 'region'] as const) {
      const fade = transitionOf(on('transition', stopParts(flowRoot(tier)).node), 'opacity');
      expect(fade, tier).toBe('opacity var(--g-fade) var(--ease-out)');
    }
  });

  it('the crossfade keyframes still ramp opacity, so the class does something', () => {
    expect(keyframes(GRAPH_CSS).get('g-crossfade')).toContain('opacity');
  });
});

// ─── The modes' flags on the nodes ──────────────────────────────────────────

describe('TechniqueNode — the modes’ flags (spec §3.0 / §3.6)', () => {
  it('a masked stop is announced as "Hidden technique in <position>" and hides its name', () => {
    const html = stop({ masked: true });
    expect(html).toContain('aria-label="Hidden technique in Half Guard Top"');
    expect(html).not.toContain('aria-label="Knee Slice Counter Roll"');
    expect(tagWith(html, 'n-tech-inner')).toContain('is-masked');
    // The name stays in the DOM (the unmask transition needs it) but only
    // inside the aria-hidden label, never in an accessible name.
    const label = html.slice(html.indexOf('<span class="n-label" aria-hidden="true">'));
    expect(words(label)).toBe('Knee Slice Counter Roll');
    expect(words(html.replace(label, ''))).toBe('');
  });

  it('carries the ghost / alt / question / focus / concept classes the CSS keys on', () => {
    const flags = { ghost: true, alt: true, question: true, focus: true, concept: true };
    const inner = tagWith(stop(flags), 'n-tech-inner');
    const idle = tagWith(stop(), 'n-tech-inner');
    for (const name of [...Object.keys(flags), 'masked']) {
      if (name !== 'masked') expect(inner, name).toContain(`is-${name}`);
      expect(idle, name).not.toContain(`is-${name}`);
    }
  });

  it('a concept’s ring is dashed, the focus and the question’s solid: told apart without colour', () => {
    const ring = (inner: string) => stopParts(flowRoot('region'), [inner]).ring;
    const border = (inner: string) => ({
      line: on('border', ring(inner)),
      style: on('border-style', ring(inner)),
      colour: on('border-color', ring(inner)),
    });
    expect(border('is-concept')).toEqual({
      line: '2px dashed var(--text-1)',
      style: null,
      colour: null,
    });
    expect(border('is-focus')).toEqual({
      line: '2px dashed var(--text-1)',
      style: 'solid',
      colour: null,
    });
    // What the quiz asks about: the accent, "needs you now".
    expect(border('is-question')).toEqual({
      line: '2px dashed var(--text-1)',
      style: 'solid',
      colour: 'var(--accent)',
    });
    // It stands clear of the selection's and the ease ring, inside the 48 px row.
    expect(on('inset', ring('is-concept'))).toBe('-7px');
    expect(28 + 2 * 7).toBeLessThanOrEqual(48);
    for (const name of ['animation', 'transition']) {
      expect(on(name, ring('is-concept')), name).toBeNull();
    }
    // A mode's dim fades it with the disc.
    const dimmed = stopParts(flowRoot('region'), ['is-concept', 'is-dim']).ring;
    expect(on('opacity', dimmed)).toBe('var(--dim)');
    expect(on('opacity', ring('is-concept'))).toBeNull();
  });

  it('writes the dim level as --dim; the filter flag falls back to the node ladder', () => {
    const alt = tagWith(stop({ dim: 0.5 }), 'n-tech-inner');
    expect(alt).toContain('is-dim');
    expect(alt).toContain('--dim:0.5');
    expect(tagWith(stop({ dimmed: true }), 'n-tech-inner')).toContain('--dim:0.15');
    const full = tagWith(stop(), 'n-tech-inner');
    expect(full).not.toContain('is-dim');
    expect(full).not.toContain('--dim');
    // Retrievability stays on the disc, untouched by the dim level.
    expect(stop({ dim: 0.5 })).toContain('--alpha:0.8');
  });
});

describe('PositionNode — the modes’ flags (spec §3.0 / §3.3 / §3.7 / §3.8)', () => {
  afterEach(() => resetHover());

  it('carries here / focus / answer, and the quiz pick as data-pick', () => {
    expect(tagWith(station({ here: true, focus: true, answer: true }), 'n-pos-inner')).toContain(
      'class="n-pos-inner is-here is-focus is-answer"',
    );
    expect(tagWith(station({ pick: 'ok' }), 'n-pos-inner')).toContain('data-pick="ok"');
    expect(tagWith(station({ pick: 'bad' }), 'n-pos-inner')).toContain('data-pick="bad"');
    expect(station()).not.toContain('data-pick');
  });

  it('rings where the selected technique leads, and what the chip under the mouse points at', () => {
    const inner = (data?: Partial<PositionNodeData>): string =>
      tagWith(station(data), 'n-pos-inner');
    expect(inner()).not.toContain('is-hint');
    expect(inner({ goal: true })).toContain('is-hint');
    // The hover store's, never the reducer's.
    setHint('half_guard_top');
    expect(inner()).toContain('is-hint');
    setHint('side_control_top');
    expect(inner()).not.toContain('is-hint');
  });

  it('each ring has its own colour: ink for the focus, accent for here, green and red for a pick', () => {
    const colour = (inner: readonly string[], attrs: Record<string, string> = {}) =>
      on('border-color', stationParts(flowRoot('region'), inner, attrs).ring);
    expect(colour([])).toBeNull();
    expect(on('border', stationParts(flowRoot('region')).ring)).toBe('3px solid transparent');
    expect(colour(['is-hint'])).toBe('color-mix(in oklab, var(--text-1) 45%, transparent)');
    expect(colour(['is-focus'])).toBe('var(--text-1)');
    expect(colour(['is-here'])).toBe('var(--accent)');
    expect(colour(['is-answer'])).toBe('var(--positive)');
    expect(colour([], { 'data-pick': 'ok' })).toBe('var(--positive)');
    expect(colour([], { 'data-pick': 'bad' })).toBe('var(--danger)');
    // More than one at a time: what the mode asks for wins over the hint.
    expect(colour(['is-focus', 'is-hint'])).toBe('var(--text-1)');
    expect(colour(['is-here', 'is-hint'])).toBe('var(--accent)');
  });

  it('writes the dim level as --dim (the filter flag falls back to 0.15)', () => {
    const inner = (data?: Partial<PositionNodeData>): string =>
      tagWith(station(data), 'n-pos-inner');
    expect(inner({ dim: 0.15 })).toContain('is-dim');
    expect(inner({ dim: 0.15 })).toContain('--dim:0.15');
    expect(inner({ dimmed: true })).toContain('--dim:0.15');
    expect(inner()).not.toContain('style=');
  });
});

describe('hover store (overlays/hoverStore.ts, REQ-hover-1)', () => {
  afterEach(() => {
    resetHover();
    vi.useRealTimers();
  });

  it('a hover lands only after the pointer rests HOVER.delayMs; leaving clears at once', () => {
    vi.useFakeTimers();
    expect(HOVER.delayMs).toBe(150);
    setHover('knee_slice_counter');
    vi.advanceTimersByTime(HOVER.delayMs - 1);
    expect(getHover().hover).toBeNull();
    vi.advanceTimersByTime(1);
    expect(getHover().hover).toBe('knee_slice_counter');
    setHover(null);
    expect(getHover().hover).toBeNull();
  });

  it('sweeping across nodes restarts the delay, and a leave cancels a pending hover', () => {
    vi.useFakeTimers();
    setHover('a');
    vi.advanceTimersByTime(100);
    setHover('b');
    vi.advanceTimersByTime(100);
    expect(getHover().hover).toBeNull();
    vi.advanceTimersByTime(50);
    expect(getHover().hover).toBe('b');
    setHover(null);
    setHover('c');
    setHover(null);
    vi.advanceTimersByTime(HOVER.delayMs * 2);
    expect(getHover().hover).toBeNull();
  });

  it('the hint is immediate, and subscribers hear only real changes', () => {
    const heard = vi.fn();
    const off = subscribeHover(heard);
    setHint('half_guard_top');
    setHint('half_guard_top');
    expect(getHover().hint).toBe('half_guard_top');
    expect(heard).toHaveBeenCalledTimes(1);
    setHint(null);
    expect(heard).toHaveBeenCalledTimes(2);
    off();
    setHint('x');
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

// ─── The modes' stylesheet guards ────────────────────────────────────────────

/** Everything outside the media query: the in-app switch and the resting rules. */
const REDUCED_MEDIA = reducedMotionBlock(GRAPH_CSS);

describe('reduced motion holds under BOTH switches (media query and in-app toggle)', () => {
  /** A rule of a block as "selector { declarations }", spaces evened out. */
  const rulesOf = (css: string): string[] =>
    topLevelRules(css).flatMap((rule) =>
      rule.selectors.map(
        (selector) =>
          `${selector.replace(/\s+/g, ' ')} { ${rule.body.replace(/\s+/g, ' ').trim()} }`,
      ),
    );

  it('the two say the same, rule for rule', () => {
    const media = rulesOf(REDUCED_MEDIA);
    const toggle = rulesOf(GRAPH_CSS)
      .filter((rule) => rule.startsWith(':root[data-reduced-motion]'))
      .map((rule) => rule.replace(/^:root\[data-reduced-motion\] (?=\S+[^{]*\{)/, ''))
      .map((rule) =>
        rule.replace(/^:root\[data-reduced-motion\] \{/, ':root {').replace(/^\{/, ':root {'),
      );
    expect(media.length).toBeGreaterThan(6);
    expect([...toggle].sort()).toEqual([...media].sort());
  });

  it('loops stop, a ripple is off, a line fades in instead of running out, an unmask only fades', () => {
    const rules = rulesOf(REDUCED_MEDIA);
    const body = (selector: string): string[] =>
      rules.filter((rule) => rule.startsWith(`${selector} {`));
    for (const selector of [
      '.n-due-pulse',
      '.g-route-flow',
      '.n-pos-inner.k-ripple .n-station::after',
      '.n-tech-inner.k-ripple .n-mark::before',
    ]) {
      expect(body(selector), selector).toContain(`${selector} { animation: none; }`);
    }
    expect(body('.g-route-flow')).toContain('.g-route-flow { visibility: hidden; }');
    expect(body('.g-line--open')[0]).toContain('g-line-in');
    for (const mode of ['is-recall', 'is-tour']) {
      const selector = `.react-flow.${mode} .n-tech-inner:not(.is-masked) .n-label-text`;
      expect(body(selector)).toEqual([
        `${selector} { transition: opacity var(--g-fade) var(--ease-out); }`,
      ]);
    }
  });

  it('nothing else of the map loops', () => {
    const loops = topLevelRules(GRAPH_CSS).filter((rule) => /\binfinite\b/.test(rule.body));
    expect(loops.flatMap((rule) => rule.selectors).sort()).toEqual([
      '.g-route-flow',
      '.n-due-pulse',
    ]);
  });
});

describe('what the modes draw on a node', () => {
  it('the grade ripple is one ring behind it, transform + opacity, a wave per hop', () => {
    const frames = keyframes(GRAPH_CSS);
    const ripple = frames.get('g-ripple') ?? '';
    expect(ripple).toContain('transform: scale(1)');
    expect(ripple).toContain('transform: scale(1.45)');
    expect(ripple).toContain('opacity: 0.5');
    for (const el of [
      stationParts(flowRoot('region'), ['k-ripple']).ripple,
      stopParts(flowRoot('region'), ['k-ripple']).ripple,
    ]) {
      expect(on('animation', el)).toBe(
        'g-ripple 260ms var(--ease-out) calc(var(--hop) * 60ms) forwards',
      );
      expect(on('z-index', el)).toBe('-1');
      expect(on('background', el)).toBe('var(--ripple)');
    }
    // Only a rippling node has the pseudo-element.
    expect(on('content', stationParts(flowRoot('region')).ripple)).toBeNull();
    // No box-shadow is ever animated: it repaints every frame.
    for (const [name, body] of frames) expect(body, name).not.toContain('box-shadow');
    for (const m of GRAPH_CSS.matchAll(/transition:([^;]*);/g)) {
      expect(m[1], m[0]).not.toContain('box-shadow');
    }
    // A hit is green, a miss neutral (DEC-16): never the "needs you now" accent.
    expect(ruleBody(GRAPH_CSS, '.k-ripple.tone-hit')).toContain('--ripple: var(--positive)');
    expect(ruleBody(GRAPH_CSS, '.k-ripple.tone-miss')).toContain('--ripple: var(--text-3)');
  });

  it('masks with the kit recipe: the fallback blur equals .k-reveal’s --reveal-blur', () => {
    const kit = /\.k-reveal\s*\{[^}]*--reveal-blur:\s*([\d.]+px)/.exec(TOKENS_CSS)?.[1];
    expect(kit).toBeDefined();
    const masked = stopParts(flowRoot('region', 'is-recall'), ['is-masked']).text;
    expect(on('filter', masked)).toBe(`blur(var(--reveal-blur, ${kit ?? ''})) contrast(0.6)`);
    expect(on('user-select', masked)).toBe('none');
    // Unmasking transitions under recall and a tour; masking again is instant.
    for (const mode of ['is-recall', 'is-tour']) {
      const shown = stopParts(flowRoot('region', mode)).text;
      expect(transitionOf(on('transition', shown), 'filter'), mode).toBe(
        'filter var(--dur-base) var(--ease-decel)',
      );
      const again = stopParts(flowRoot('region', mode), ['is-masked']).text;
      expect(on('transition', again), mode).toBeNull();
    }
    expect(on('transition', stopParts(flowRoot('region')).text)).toBeNull();
  });

  it('one dim ladder: the painted parts read --dim, a disc caps its retrievability with it', () => {
    const dim = stopParts(flowRoot('region'), ['is-dim']);
    expect(on('opacity', dim.disc)).toBe('min(var(--alpha), var(--dim))');
    for (const el of [dim.label, dim.badges, dim.due]) {
      expect(on('opacity', el), el.classes.join()).toBe('var(--dim)');
    }
    // A branch choice of a tour is dimmed and still a choice: its name is kept.
    expect(
      on('opacity', stopParts(flowRoot('region', 'is-tour'), ['is-dim', 'is-alt']).label),
    ).toBe('1');
    // A dimmed card does not call: no pulse.
    expect(on('animation', dim.due)).toBe('none');
  });

  it('what is due waits while a rehearsal or a quiz asks (owner decision O5)', () => {
    for (const mode of ['is-tour', 'is-quiz']) {
      expect(on('visibility', stationParts(flowRoot('region', mode)).due), mode).toBe('hidden');
      expect(on('visibility', stopParts(flowRoot('region', mode)).due), mode).toBe('hidden');
    }
    for (const mode of ['is-recall', 'is-lens', 'is-focus-mode', 'is-preview']) {
      expect(on('visibility', stationParts(flowRoot('region', mode)).due), mode).toBeNull();
    }
  });

  it('a mode change fades every painted part over 200 ms, or both layers once', () => {
    const faded = stationParts(fadingRoot('nodes'));
    expect(transitionOf(on('transition', faded.shape), 'border-color')).toBe(
      'border-color 200ms var(--ease-out)',
    );
    for (const el of [faded.label, faded.name, faded.due]) {
      expect(on('transition', el), el.classes.join()).toBe('opacity 200ms var(--ease-out)');
    }
    const stops = stopParts(fadingRoot('nodes'));
    expect(transitionOf(on('transition', stops.disc), 'opacity')).toBe(
      'opacity 200ms var(--ease-out)',
    );
    for (const el of [stops.label, stops.due]) {
      expect(on('transition', el), el.classes.join()).toBe('opacity 200ms var(--ease-out)');
    }
    const group = ruleBody(GRAPH_CSS, ".react-flow[data-fade='group'] .react-flow__nodes");
    expect(group).toContain('animation: g-crossfade var(--g-fade)');
    expect(GRAPH_CSS).toContain(".react-flow[data-fade='group'] .g-lines {");
    // A filter animates nothing: it is typed, letter by letter.
    expect(on('transition', stationParts(flowRoot('region'), ['is-dim']).shape)).toBe('none');
    expect(on('transition', stopParts(flowRoot('region'), ['is-dim']).label)).toBe('none');
  });

  it('a lens toggle is a 150 ms change in the per-node path, instant under reduced motion (REQ-lens-5)', () => {
    const lens = stopParts(flowRoot('region', 'is-lens'));
    const plain = stopParts(flowRoot('region'));
    for (const el of [lens.mark, lens.disc]) expect(on('--hue', el)).toBe('var(--text-3)');
    for (const el of [plain.mark, plain.disc]) expect(on('--hue', el)).toBeNull();
    for (const part of ['glyph', 'badges'] as const) {
      expect(on('opacity', lens[part]), part).toBe('0');
      expect(on('opacity', plain[part]), part).toBeNull();
    }
    for (const modes of [['is-lens'], [], ['is-lens', 'is-tour']]) {
      const fading = stopParts(fadingRoot('nodes', ...modes));
      for (const part of ['glyph', 'badges'] as const) {
        expect(on('transition', fading[part]), `${part} [${modes.join(' ')}]`).toBe(
          'opacity var(--dur-fast) var(--ease-out)',
        );
      }
    }
    // Outside a fade nothing of it animates.
    for (const part of ['glyph', 'badges'] as const)
      expect(on('transition', lens[part])).toBeNull();
    // --dur-fast is 0 under BOTH reduced-motion switches: the change is instant there.
    expect(TOKENS_CSS).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*:root \{[^}]*--dur-fast: 0ms;/,
    );
    expect(TOKENS_CSS).toMatch(/:root\[data-reduced-motion\] \{[^}]*--dur-fast: 0ms;/);
  });
});

describe('Graph v2 runtime channels block (tokens.css)', () => {
  const at = TOKENS_CSS.indexOf('Graph v2 runtime channels');
  const open = TOKENS_CSS.indexOf(':root {', at);
  const block = TOKENS_CSS.slice(open, TOKENS_CSS.indexOf('\n}', open));
  const declared = [...block.matchAll(/^\s*(--[a-z0-9-]+):\s*([^;]+);/gm)].map(
    (m) => [m[1] ?? '', m[2] ?? ''] as const,
  );

  it('declares what the map writes at run time, and only that', () => {
    expect(at).toBeGreaterThan(0);
    expect(declared).toEqual([
      ['--zoom', '1'],
      ['--alpha', '1'],
      ['--hue', 'var(--cat-other)'],
      ['--ring', '1'],
      ['--dur-chain', '1200ms'],
      ['--g-fade', '150ms'],
      ['--dim', '1'],
      ['--g-top', '0px'],
      ['--g-free-bottom', '0px'],
      ['--angle', '0deg'],
      ['--hop', '0'],
      ['--ripple', 'var(--text-3)'],
      ['--fill-h', '0%'],
      ['--fill-base', 'var(--surface)'],
      ['--n-rim', 'var(--hue)'],
      ['--lv', '1'],
      ['--g-line', '6px'],
      ['--g-rim', '10px'],
      ['--g-sheet-lift', '0px'],
    ]);
  });

  it('declares each once, and the map reads every one of them', () => {
    expect(TOKENS_CSS.match(/Graph v2 runtime channels/g)).toHaveLength(1);
    const css = ['graph.css', 'graph-nav.css', 'graph-learn.css']
      .map((file) => readFileSync(join(ROOT, 'src/app/screens/graph', file), 'utf8'))
      .join('\n');
    for (const [name] of declared) {
      const all = TOKENS_CSS.match(new RegExp(`^\\s*${name}:`, 'gm')) ?? [];
      expect(all, name).toHaveLength(1);
      expect(css.includes(`var(${name})`), `${name} is read`).toBe(true);
    }
  });
});

describe('mastery fill morphs (plan §4.7 "fill morph | 300ms", §4.6)', () => {
  it('registers --fill-h as a <percentage>: the fill height interpolates', () => {
    expect(GRAPH_CSS).toMatch(
      /@property --fill-h \{\s*syntax: '<percentage>';\s*inherits: false;\s*initial-value: 0%;\s*\}/,
    );
  });

  it('the four levels differ only in interpolable values — never a gradient swap', () => {
    // A gradient is a background-IMAGE: browsers swap it discretely. The level
    // is the fill's HEIGHT, the same --level-1…3 as every stop of the app (kit
    // MasteryMarks); a mastered technique is also its solid line colour.
    const root = flowRoot('region');
    const level = (el: ElementModel, n: number): ElementModel => {
      const parent = el.parent as ElementModel;
      const swap = (p: ElementModel): ElementModel =>
        p.classes.includes('m-1')
          ? { ...p, classes: p.classes.map((c) => (c === 'm-1' ? `m-${n}` : c)) }
          : { ...p, parent: p.parent === undefined ? undefined : swap(p.parent) };
      return { ...el, parent: swap(parent) };
    };
    const { shape } = stationParts(root);
    const { disc } = stopParts(root);
    for (let n = 0; n <= 3; n++) {
      const fill = n === 0 ? '0%' : `var(--level-${n})`;
      expect(on('--fill-h', level(shape, n)), `station m-${n}`).toBe(fill);
      expect(on('--fill-h', level(disc, n)), `stop m-${n}`).toBe(fill);
      for (const el of [shape, disc]) {
        expect(on('background-image', level(el, n))).toBe(on('background-image', el));
        expect(on('background', level(el, n)), 'no shorthand resets the image').toBeNull();
      }
    }
    // The fill is the technique's own colour (the position's, ink): never the
    // accent, which only says "needs you now".
    expect(on('background-color', level(disc, 2))).toBe(
      'color-mix(in oklab, var(--hue) 45%, var(--station))',
    );
    expect(on('background-color', level(disc, 3))).toBe('var(--hue)');
    expect(on('color', level(disc, 3))).toBe('var(--on-cat)');
    expect(on('background-color', shape)).toBe(
      'color-mix(in oklab, var(--text-1) calc(var(--dim) * 22%), var(--station))',
    );
    expect(on('background-image', shape)?.replace(/\s+/g, ' ')).toBe(
      'linear-gradient( to bottom, var(--fill-base) 0 calc((100% - var(--fill-h)) * 1.02 - 2%), transparent 0 )',
    );
    expect(on('background-image', disc)).toBe(on('background-image', shape));
  });

  it('an open or a selected station is all ink, and its name is written in its opposite', () => {
    for (const state of ['is-expanded', 'is-selected']) {
      const parts = stationParts(flowRoot('region'), [state]);
      expect(on('--fill-h', parts.shape), state).toBe('100%');
      expect(on('background-color', parts.shape), state).toBe(
        'color-mix(in oklab, var(--text-1) calc(var(--dim) * 100%), var(--map))',
      );
      expect(on('color', parts.label), state).toBe('var(--on-ink)');
    }
  });

  it('the fill layers transition --fill-h and background-color over 300 ms in every mode path', () => {
    const want = ['background-color 300ms var(--ease-out)', '--fill-h 300ms var(--ease-out)'];
    for (const root of [
      flowRoot('region'),
      flowRoot('region', 'is-lens'),
      flowRoot('region', 'is-tour'),
      fadingRoot('nodes'),
      fadingRoot('nodes', 'is-tour'),
      fadingRoot('nodes', 'is-lens'),
    ]) {
      for (const el of [stopParts(root).disc, stationParts(root).shape]) {
        const name = `${el.classes.join()} ${root.classes.join(' ')} ${JSON.stringify(root.attrs)}`;
        const parts = splitTop(on('transition', el) ?? '', (c) => c === ',');
        for (const w of want) expect(parts, name).toContain(w);
      }
    }
  });
});

describe('the accent only says "needs you now" (plan §3.1, O4)', () => {
  const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

  it('on the map it fills what is due, and nothing else', () => {
    // graph-learn.css / graph-nav.css have their own guards (graph-surfaces /
    // graph-overlays tests).
    const filled = [
      'src/app/screens/graph/graph.css',
      'src/app/screens/graph/graph-quicknav.css',
      'src/app/screens/technique/technique.css',
    ].flatMap((file) =>
      topLevelRules(read(file))
        .filter((rule) => /background(?:-color)?:\s*var\(--accent\)\s*(?:;|$)/.test(rule.body))
        .flatMap((rule) => rule.selectors),
    );
    expect(filled).toEqual(['.n-due', '.n-due-dot']);
  });

  it('a count of what is due is on the accent; how many filters are on is a state, in ink', () => {
    const due = declarations(ruleBody(GRAPH_CSS, '\n.n-due {'));
    const filters = declarations(ruleBody(GRAPH_CSS, '\n.g-tool__count {'));
    expect(due.get('color')).toBe('var(--on-accent)');
    expect(filters.get('color')).toBe('var(--text-1)');
    expect([...filters.values()].join()).not.toContain('--accent');
    for (const badge of [due, filters]) {
      expect(badge.get('font-variant-numeric')).toBe('tabular-nums');
      // It stands out of whatever is behind it.
      expect(badge.get('box-shadow')).toMatch(/^0 0 0 /);
    }
  });

  it('a selected / on state is ink: a tool, a filter’s chip, a mode that is on', () => {
    for (const selector of ['.g-tool.is-on', '.g-filter-chip.is-active', '.g-toolrow__on']) {
      const body = declarations(ruleBody(GRAPH_CSS, `\n${selector} {`));
      expect(body.get('background'), selector).toBe('var(--text-1)');
      expect(body.get('color'), selector).toBe('var(--on-ink)');
    }
  });
});

describe('pressing the map', () => {
  it('changes the cursor of the empty map, and restyles nothing that stands on it', () => {
    // React Flow's pane goes from `grab` to `grabbing` at each press and back
    // at each release. `cursor` is inherited: the viewport has its own, or all
    // the stations and lines in it are restyled twice a tap (graph:perf S4).
    expect(ruleBody(GRAPH_CSS, '\n.react-flow__viewport {')).toContain('cursor: default;');
  });
});

describe('the pills ride over the phone’s sheet at peek (plan §4.5)', () => {
  it('they add --g-sheet-lift to their resting place', () => {
    expect(ruleBody(GRAPH_CSS, '\n.g-pills {')).toContain(
      'bottom: calc(14px + var(--g-sheet-lift));',
    );
  });

  it('sheetLiftPx: the peek sheet only, on the phone only', () => {
    expect(sheetLiftPx('peek', false)).toBe(SHEET_INSET.peek);
    expect(SHEET_INSET.peek).toBe(SHEET_DETENTS.peek);
    for (const cover of ['half', 'full', null, 214] as const) {
      expect(sheetLiftPx(cover, false), String(cover)).toBe(0);
    }
    for (const cover of ['peek', 'half', 'full', null, 214] as const) {
      expect(sheetLiftPx(cover, true), String(cover)).toBe(0);
    }
  });
});

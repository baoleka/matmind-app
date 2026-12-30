/**
 * What the map's lines look like for a state (SPEC §7): the scene
 * (lines/scene.ts) that puts the model and the plan together, the layer that
 * draws it (lines/LinesLayer.tsx), and the asking for plans
 * (lines/useMapPlan.ts, lines/plans.ts). Every state is made by the real
 * reducer, every plan by the functions the worker runs.
 *
 * React Flow's `EdgeLabelRenderer` is a portal into a layer of its own: here
 * it is its children, so the markup can be read.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { XY } from '../src/app/screens/graph/geometry';
import { GRID, MIN_ZOOM } from '../src/app/screens/graph/layout/grid';
import { drawnOf, foldLine, foldPoint, mixFolds } from '../src/app/screens/graph/layout/drawn';
import { stripOf } from '../src/app/screens/graph/layout/strip';
import type { GraphUi } from '../src/app/screens/graph/graphStore';
import { LinesLayer } from '../src/app/screens/graph/lines/LinesLayer';
import { linksOf } from '../src/app/screens/graph/lines/links';
import { roundedPath } from '../src/app/screens/graph/lines/path';
import type { Plan } from '../src/app/screens/graph/lines/plan';
import {
  askPlan,
  disposePlans,
  planFor,
  plansVersion,
  subscribePlans,
} from '../src/app/screens/graph/lines/plans';
import {
  downFrom,
  pointsNow,
  sceneOf,
  upTo,
  type Bundle,
  type Scene,
  type SceneLine,
} from '../src/app/screens/graph/lines/scene';
import {
  closedAsk,
  inSteps,
  openAsk,
  plateOf,
  stillRight,
  type MapPlan,
} from '../src/app/screens/graph/lines/useMapPlan';
import { clearClusters, getCluster } from '../src/app/screens/graph/motion/cluster';
import {
  clearMoves,
  easeMove,
  moveProgress,
  runMoves,
} from '../src/app/screens/graph/motion/moves';
import { clearDraws, drawProgress } from '../src/app/screens/graph/motion/pathDraw';
import { farness, TIER, tierAt } from '../src/app/screens/graph/tiers';
import { FAINT, buildModel, type GraphModel } from '../src/app/screens/graph/useGraphModel';
import { cascadedValue, type ElementModel } from './helpers/cssCascade';
import { FakeElement, FakeStyle, installFakeDom } from './helpers/fakeDom';
import { T0, createHarness, seedView, type Harness } from './helpers/graphHarness';
import {
  SCREENS,
  deckOf,
  distanceTo,
  firstLayout,
  landedOn,
  plansOf,
  segmentsOf,
  type Screen,
} from './helpers/mapFixture';

vi.mock('@xyflow/react', async (original) => ({
  ...(await original<typeof import('@xyflow/react')>()),
  EdgeLabelRenderer: ({ children }: { children: ReactNode }) => children,
}));

const view = seedView();
const LAYOUT = firstLayout(view);
const start = (screen: Screen = SCREENS.phone): Harness =>
  createHarness(view, landedOn(screen, LAYOUT));

afterEach(() => {
  clearClusters();
  clearMoves();
  clearDraws();
});

const byId = (plan: Plan | null): Map<string, readonly XY[]> =>
  new Map((plan?.lines ?? []).map((line) => [line.id, line.points]));

interface Drawn {
  s: GraphUi;
  model: GraphModel;
  plan: MapPlan;
  scene: Scene;
}

/**
 * A position whose strip needs room on a desktop: opening it moves the rest of
 * the map. (A phone's map is drawn tall enough for one of them already.)
 */
const DEEP = (() => {
  const s = start(SCREENS.desktop).state();
  const id = view.positionIds.find(
    (p) => drawnOf(view, { ...s, expanded: new Set([p]) }).folds.length > 0,
  );
  if (id === undefined) throw new Error('no position of the seed needs room');
  return id;
})();

/** What is drawn for a state, its plans made. */
function drawnFor(s: GraphUi, plan?: MapPlan): Drawn {
  const made = plansOf(view, s, s.isDesktop ? SCREENS.desktop : SCREENS.phone);
  const full: MapPlan = plan ?? {
    closed: byId(made.closed),
    open: byId(made.open),
    sides: new Map((made.open ?? made.closed).sides),
  };
  const model = buildModel(view, s, T0);
  const scene = sceneOf({
    view,
    drawn: drawnOf(view, s),
    plan: full,
    model,
    mounted: s.mounted,
    drag: s.drag,
  });
  return { s, model, plan: full, scene };
}

const linesIn = (bundles: readonly Bundle[]): SceneLine[] => bundles.flatMap((b) => b.lines);
const station = (s: GraphUi, id: string): XY => {
  const p = drawnOf(view, s).at.get(id);
  if (p === undefined) throw new Error(`no station ${id}`);
  return p;
};

describe('the closed map', () => {
  it('has every line once, at its full colour, none given way', () => {
    const { scene } = drawnFor(start().state());
    const lines = linesIn(scene.closed);
    expect(lines.map((l) => l.id).sort()).toEqual(
      linksOf(view)
        .map((l) => l.id)
        .sort(),
    );
    for (const line of lines) expect(line).toMatchObject({ level: 1, away: false, with: null });
    expect(scene.open).toEqual([]);
    expect(scene.lit).toEqual([]);
    expect(scene.routes).toEqual([]);
  });

  it('draws the commonest moves over the others, whatever the deck’s order', () => {
    const tones = drawnFor(start().state()).scene.closed.map((b) => b.tone);
    const seen = [...new Set(tones)];
    // One run of each tone: sorted.
    expect(tones).toEqual(seen.flatMap((tone) => tones.filter((t) => t === tone)));
    expect(seen.at(-1)).toBe('sweep');
  });
});

describe('an open position', () => {
  it('its lines give way to its strip’s; every other one is the same line, not a new one', () => {
    const h = start();
    const before = linesIn(drawnFor(h.state()).scene.closed);
    h.dispatch({ type: 'node/tap', id: 'half_guard_top' });
    const { scene, s } = drawnFor(h.state());
    const after = linesIn(scene.closed);
    expect(after.map((l) => l.key).sort()).toEqual(before.map((l) => l.key).sort());
    for (const line of after) {
      expect(line.away, line.id).toBe(line.a === 'half_guard_top');
      expect(line.points).toEqual(before.find((l) => l.key === line.key)?.points);
    }
    // The strip's own: from under its plate, down through its foot, with the station.
    const at = station(s, 'half_guard_top');
    const strip = stripOf(view, 'half_guard_top');
    const open = linesIn(scene.open);
    expect(open.length).toBeGreaterThan(0);
    for (const line of open) {
      expect(line.with).toBe('half_guard_top');
      const [first, foot] = line.points;
      expect(foot?.y, line.id).toBe(at.y + strip.bottom);
      expect(first).toEqual({ x: foot?.x, y: (foot?.y ?? 0) - 2 * GRID });
    }
  });

  it('in hand, its lines are drawn once more above the faint ones', () => {
    const h = start();
    h.dispatch({ type: 'node/tap', id: 'half_guard_top' });
    const { scene, model } = drawnFor(h.state());
    const lit = linesIn(scene.lit);
    const strong = model.lines.filter((l) => l.level === 1 && !l.hidden).map((l) => l.id);
    expect(strong.length).toBeGreaterThan(0);
    expect(lit.map((l) => l.id).sort()).toEqual([...strong].sort());
    const faint = linesIn(scene.closed).filter((l) => !l.away && l.level < 1);
    expect(faint.length).toBeGreaterThan(0);
    for (const line of faint) expect(line.level).toBe(FAINT);
  });

  it('where a line of its strip runs on one of the map’s, that one closes the gap of its rim', () => {
    // Two sweeps that end in one place: the open one joins the closed one's track.
    const h = start();
    let joined = 0;
    for (const id of view.positionIds) {
      h.dispatch({ type: 'overview' });
      h.dispatch({ type: 'node/tap', id });
      const { scene } = drawnFor(h.state());
      for (const bundle of scene.open) {
        for (const over of bundle.over) {
          joined += 1;
          expect(over.tone).toBe(bundle.tone);
          expect(over.away).toBe(false);
        }
      }
    }
    expect(joined).toBeGreaterThan(0);
  });
});

describe('a plan that is not there yet', () => {
  const NONE: MapPlan = { closed: new Map(), open: new Map(), sides: new Map() };

  it('its lines are missing, never wrong', () => {
    const h = start();
    h.dispatch({ type: 'node/tap', id: 'half_guard_top' });
    const { scene } = drawnFor(h.state(), NONE);
    expect(linesIn([...scene.closed, ...scene.open, ...scene.lit])).toEqual([]);
    const { plan } = drawnFor(h.state());
    const [gone = ''] = plan.closed.keys();
    const some = new Map(plan.closed);
    some.delete(gone);
    const ids = linesIn(drawnFor(h.state(), { ...plan, closed: some }).scene.closed).map(
      (l) => l.id,
    );
    expect(ids).not.toContain(gone);
    expect(ids).toHaveLength(plan.closed.size - 1);
  });

  it('a route still goes down to its technique: that part needs no plan', () => {
    const h = start();
    h.dispatch({ type: 'quiz/start' });
    const asked = h.state().quiz?.questions[0];
    if (asked === undefined) throw new Error('no question');
    h.dispatch({ type: 'quiz/pick', positionId: asked.answer });
    expect(drawnFor(h.state()).scene.routes).toHaveLength(1);
    expect(drawnFor(h.state(), NONE).scene.routes).toHaveLength(0);
    const tour = start();
    tour.dispatch({
      type: 'tour/start',
      startId: 'half_guard_bottom',
      targetId: 'back_control',
      origin: 'pick',
    });
    expect(drawnFor(tour.state(), NONE).scene.routes.map((r) => r.state.part)).toEqual(['in']);
  });
});

describe('a rehearsal’s route', () => {
  const tour = (): Harness => {
    const h = start();
    h.dispatch({
      type: 'tour/start',
      startId: 'half_guard_bottom',
      targetId: 'back_control',
      origin: 'pick',
    });
    return h;
  };

  it('goes down the strip to the technique, and from there to where it leads, in one line', () => {
    const { scene, s } = drawnFor(tour().state());
    const [into, out] = scene.routes;
    expect([into?.state.part, out?.state.part]).toEqual(['in', 'out']);
    const at = station(s, 'half_guard_bottom');
    const stop = stripOf(view, 'half_guard_bottom').stops.get(into?.state.technique ?? '');
    const disc = { x: at.x + (stop?.x ?? NaN), y: at.y + (stop?.y ?? NaN) };
    expect(into?.points[0]?.y).toBe(at.y);
    expect(into?.points.at(-1)).toEqual(disc);
    expect(out?.points[0]).toEqual(disc);
    const end = station(s, 'back_control');
    expect(out?.points.at(-1)?.y).toBe(end.y);
    expect(Math.abs((out?.points.at(-1)?.x ?? Infinity) - end.x)).toBeLessThanOrEqual(GRID);
    for (const route of scene.routes) expect(route.with).toBe('half_guard_bottom');
  });

  it('a step whose position is closed is the map’s own line, the way it is drawn there', () => {
    const h = start();
    h.dispatch({
      type: 'tour/start',
      startId: 'half_guard_bottom',
      targetId: 'mount',
      origin: 'pick',
    });
    const only: ReadonlySet<string> = new Set(['half_guard_bottom']);
    const { scene, plan } = drawnFor({ ...h.state(), expanded: only, mounted: only });
    const later = scene.routes.filter((r) => r.state.position === 'side_control_top');
    expect(later.map((r) => r.state.part)).toEqual(['out']);
    expect(later[0]?.with).toBeNull();
    expect([...plan.closed.values()]).toContain(later[0]?.points);
  });
});

describe('a station under the finger', () => {
  it('its lines are straight threads to it; nothing else is touched', () => {
    const h = start();
    h.dispatch({ type: 'arrange/set', on: true });
    const before = new Map(linesIn(drawnFor(h.state()).scene.closed).map((l) => [l.id, l]));
    const to = { x: 777, y: 333 };
    h.dispatch({ type: 'layout/drag', id: 'mount', ...to });
    const { scene, s } = drawnFor(h.state());
    let threads = 0;
    for (const line of linesIn(scene.closed)) {
      if (line.a !== 'mount' && line.b !== 'mount') {
        expect(line.key, line.id).toBe(before.get(line.id)?.key);
        continue;
      }
      threads += 1;
      const other = station(s, line.a === 'mount' ? line.b : line.a);
      const ends = line.points.map(({ x, y }) => ({ x, y }));
      expect(ends).toEqual(line.a === 'mount' ? [to, other] : [other, to]);
    }
    expect(threads).toBeGreaterThan(0);
  });
});

describe('where a line is on a frame', () => {
  const line = {
    points: [
      { x: 0, y: 0 },
      { x: 0, y: 48 },
    ],
    with: null,
  };
  const folds = [{ key: 'y:12', axis: 'y', at: 12, by: 96 } as const];

  it('on the closed map: through the folds as they are open on that frame', () => {
    expect(pointsNow(line, folds, () => ({ x: 9, y: 9 }))).toEqual(foldLine(line.points, folds));
  });

  it('out of a strip: with its station, as far as that one still has to go', () => {
    const open = { ...line, with: 'mount' };
    const lag = (id: string): XY | null => (id === 'mount' ? { x: -10, y: 5 } : null);
    expect(pointsNow(open, folds, lag)).toEqual([
      { x: -10, y: 5 },
      { x: -10, y: 53 },
    ]);
    expect(pointsNow(open, folds, () => null)).toBe(open.points);
  });

  it('cut at a height, the two parts are the whole line', () => {
    const track = [
      { x: 48, y: 0 },
      { x: 48, y: 70 },
      { x: 24, y: 94 },
      { x: 24, y: 312 },
    ];
    for (const y of [10, 70, 82, 94, 200]) {
      const up = upTo(track, y);
      const down = downFrom(track, y);
      expect(up.at(-1), String(y)).toEqual(down[0]);
      expect(up.at(-1)?.y).toBe(y);
      expect(up[0]).toEqual(track[0]);
      expect(down.at(-1)).toEqual(track.at(-1));
      for (const p of [...up, ...down]) expect(distanceTo(p, track)).toBeLessThan(1e-9);
    }
  });
});

// ─── The layer ──────────────────────────────────────────────────────────────

const layer = ({ s, model, plan }: Drawn): ReactNode => (
  <LinesLayer view={view} ui={s} model={model} plan={plan} />
);
const markup = (drawn: Drawn): string => renderToStaticMarkup(layer(drawn));
/** Every tag with this class. */
const tags = (html: string, cls: string): string[] =>
  html.match(new RegExp(`<[a-z]+[^>]*class="(?:[^"]* )?${cls}(?: [^"]*)?"[^>]*>`, 'g')) ?? [];
const attr = (tag: string, name: string): string | null =>
  new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1] ?? null;

describe('the drawing', () => {
  it('is a picture: hidden from assistive tech, without a word in it', () => {
    const h = start();
    h.dispatch({ type: 'node/tap', id: 'half_guard_top' });
    const html = markup(drawnFor(h.state()));
    expect(html.startsWith('<div class="g-lines" aria-hidden="true">')).toBe(true);
    expect(html.replace(/<[^>]*>/g, '')).toBe('');
    expect(html).not.toMatch(/<(title|desc|button|a)\b/);
  });

  it('a line is its rim and its colour; the rims of a bundle come first', () => {
    const html = markup(drawnFor(start().state()));
    const n = linksOf(view).length;
    expect(tags(html, 'g-rim')).toHaveLength(n);
    expect(tags(html, 'g-line')).toHaveLength(n);
    for (const group of html.match(/<g data-tone="[^"]*">.*?<\/g>/g) ?? []) {
      expect(group.lastIndexOf('g-rim')).toBeLessThan(group.indexOf('g-line'));
    }
    // Full colour says nothing: no style to write.
    expect(html).not.toContain('--lv');
  });

  it('one that gives way stays in the page, out of sight, and the faint ones say how faint', () => {
    const h = start();
    h.dispatch({ type: 'node/tap', id: 'half_guard_top' });
    const html = markup(drawnFor(h.state()));
    const away = linksOf(view).filter((l) => l.a === 'half_guard_top');
    expect(tags(html, 'is-away')).toHaveLength(2 * away.length);
    expect(html).toContain(`style="--lv:${FAINT}"`);
    for (const tag of tags(html, 'g-line--open').filter((t) => t.includes('g-line '))) {
      expect(attr(tag, 'pathLength'), 'it runs out of its strip').toBe('1');
    }
  });

  it('a strip has its plate, its tracks, a bar where one ends, and a bead for each stop', () => {
    const h = start();
    h.dispatch({ type: 'node/tap', id: 'half_guard_top' });
    h.dispatch({ type: 'node/tap', id: 'single_leg_x' });
    const html = markup(drawnFor(h.state()));
    const open = ['half_guard_top', 'single_leg_x'].map((id) => stripOf(view, id));
    expect(tags(html, 'g-plate')).toHaveLength(2);
    expect(tags(html, 'g-strip')).toHaveLength(2);
    const ends = open.flatMap((s) => s.tracks).filter((t) => t.exit === null).length;
    expect(tags(html, 'g-end')).toHaveLength(ends);
    const beads = /<g class="g-stops"[^>]*>(.*?)<\/g>/g;
    const circles = [...html.matchAll(beads)].map((m) => (m[1]?.match(/<circle/g) ?? []).length);
    expect(circles.sort()).toEqual(open.map((s) => s.order.length).sort());
  });

  it('the technique in hand is the marked bead of its strip', () => {
    const h = start();
    h.dispatch({ type: 'node/tap', id: 'half_guard_top' });
    expect(tags(markup(drawnFor(h.state())), 'is-mark')).toHaveLength(0);
    const [technique = ''] = stripOf(view, 'half_guard_top').order;
    h.dispatch({ type: 'node/tap', id: technique });
    const [mark, ...more] = tags(markup(drawnFor(h.state())), 'is-mark');
    const stop = stripOf(view, 'half_guard_top').stops.get(technique);
    expect(more).toEqual([]);
    expect([attr(mark ?? '', 'cx'), attr(mark ?? '', 'cy')]).toEqual([
      String(stop?.x),
      String(stop?.y),
    ]);
  });
});

describe('a route on the map is drawn as it is learned (REQ-tour-4, owner decision O5)', () => {
  const dashes = (html: string, cls: string): (string | null)[] =>
    tags(html, cls).map((tag) => attr(tag, 'stroke-dasharray'));

  it('asked: nothing of it yet; shown: step by step, then light runs along it', () => {
    const h = start();
    h.dispatch({
      type: 'tour/start',
      startId: 'half_guard_bottom',
      targetId: 'back_control',
      origin: 'pick',
    });
    const drawn = drawnFor(h.state());
    const ids = drawn.scene.routes.map((r) => r.state.id);
    const routeLines = (html: string): string[] =>
      tags(html, 'g-line').filter((tag) => tag.includes('data-route'));
    const asked = markup(drawn);
    expect(routeLines(asked)).toHaveLength(2);
    for (const tag of routeLines(asked)) expect(attr(tag, 'stroke-dasharray')).toBe('0 1');
    for (const tag of tags(asked, 'g-route-flow')) expect(tag).toContain('opacity:0');
    // Half of the way into the technique, nothing of the way out.
    drawProgress(ids[0] ?? '').jump(0.5);
    const half = markup(drawn);
    expect(routeLines(half).map((tag) => attr(tag, 'stroke-dasharray'))).toEqual(['0.5 1', '0 1']);
    for (const id of ids) drawProgress(id).jump(1);
    const shown = markup(drawn);
    for (const tag of routeLines(shown)) expect(attr(tag, 'stroke-dasharray')).toBe('1 1');
    for (const tag of tags(shown, 'g-route-flow')) expect(tag).toContain('opacity:1');
  });

  it('a path that is only previewed is whole and still', () => {
    const h = start();
    h.dispatch({ type: 'focus/set', id: 'half_guard_bottom' });
    h.dispatch({ type: 'node/longPress', id: 'mount' });
    const drawn = drawnFor(h.state());
    const html = markup(drawn);
    expect(drawn.scene.routes.length).toBeGreaterThan(1);
    const route = html.slice(html.indexOf('class="g-route"'));
    expect(dashes(route, 'g-line')).toEqual(drawn.scene.routes.map(() => '1 1'));
    expect(html).not.toContain('g-route-flow');
  });

  it('the quiz never shows its answer before the pick; then it is a line, not a route', () => {
    const h = start();
    h.dispatch({ type: 'quiz/start' });
    const asked = h.state().quiz?.questions[0];
    if (asked === undefined) throw new Error('no question');
    const before = drawnFor(h.state());
    const html = markup(before);
    expect(html).not.toContain('data-route');
    for (const line of linesIn([...before.scene.closed, ...before.scene.open])) {
      if (line.a === asked.pos) expect(line.away, line.id).toBe(true);
    }
    // Not under another name either: no line that shows comes out of it.
    const shown = tags(html, 'g-line').filter((tag) => !tag.includes('is-away'));
    expect(shown.length).toBeGreaterThan(0);
    for (const tag of shown) {
      expect((attr(tag, 'data-line') ?? '').startsWith(`${asked.pos}|`)).toBe(false);
    }

    h.dispatch({ type: 'quiz/pick', positionId: asked.answer });
    const after = markup(drawnFor(h.state()));
    expect(tags(after, 'g-route--answer').length).toBeGreaterThan(0);
    expect(after).not.toContain('g-route-flow');
    // On the overview the technique's bead is on the answer's own line.
    expect(tags(after, 'g-route-stop')).toHaveLength(1);
  });
});

describe('the look of a line (graph.css)', () => {
  const CSS = readFileSync(
    join(fileURLToPath(new URL('..', import.meta.url)), 'src/app/screens/graph/graph.css'),
    'utf8',
  );
  const root = (classes: readonly string[], attrs: Record<string, string> = {}): ElementModel => ({
    tag: 'div',
    classes: ['react-flow', ...classes],
    attrs,
  });

  it('the route of a rehearsal alone wears the accent (owner decision O5), with the lens on too', () => {
    const stroke = (flow: ElementModel, group: readonly string[]): string | null =>
      cascadedValue(CSS, 'stroke', {
        tag: 'path',
        classes: ['g-line'],
        parent: { tag: 'g', classes: group, parent: flow },
      });
    const own = 'color-mix(in oklab, var(--tone) calc(var(--lv) * 100%), var(--map))';
    const grey = 'color-mix(in oklab, var(--text-3) 25%, var(--map))';
    for (const lens of [false, true]) {
      const flow = root(lens ? ['is-lens'] : []);
      const where = lens ? 'lens' : 'map';
      expect(stroke(flow, []), where).toBe(lens ? grey : own);
      expect(stroke(flow, ['g-route']), where).toBe('var(--accent)');
      // The answer of a quiz is the line itself, in its own colour.
      expect(stroke(flow, ['g-route', 'g-route--answer']), where).toBe('var(--tone)');
    }
  });

  it('a strip’s track runs into the line that goes on from it: no hairline between the two', () => {
    const cap = (group: readonly string[]): string | null =>
      cascadedValue(CSS, 'stroke-linecap', {
        tag: 'path',
        classes: ['g-line'],
        parent: { tag: 'g', classes: group, parent: root([]) },
      });
    expect(cap(['g-strip'])).toBe('square');
    // The map's own lines end under a station: nothing to close.
    expect(cap([])).toBeNull();
  });

  it('a line keeps about one width on screen, however small the map is', () => {
    const px = (flow: ElementModel, name: string, near: number): number => {
      const value = cascadedValue(CSS, name, flow);
      return value === null ? near : Number.parseFloat(value);
    };
    for (let zoom = MIN_ZOOM; tierAt(zoom) === 'map'; zoom += 0.02) {
      const flow = root([], { 'data-tier': 'map', 'data-far': String(farness(zoom)) });
      const line = px(flow, '--g-line', Number.NaN) * zoom;
      expect(line, `${zoom}`).toBeGreaterThan(2.2);
      expect(line, `${zoom}`).toBeLessThan(6.8);
      // Its rim shows on both sides of it: the bridge where two cross.
      expect(px(flow, '--g-rim', Number.NaN) * zoom - line, `${zoom}`).toBeGreaterThan(1);
    }
    // Close up it is the map's own width, the tokens' default.
    expect(TIER.mapMaxPx).toBe(44);
    for (const tier of ['region', 'detail']) {
      expect(cascadedValue(CSS, '--g-line', root([], { 'data-tier': tier })), tier).toBeNull();
    }
  });
});

describe('the lines never leave their stations', () => {
  /** The layer mounted for real: what `draw` wrote into the page. */
  async function live(drawn: Drawn): Promise<{
    d: (name: 'line' | 'route', key: string) => string | null;
    strip: (id: string) => unknown;
    render: (drawn: Drawn) => void;
    unmount: () => void;
  }> {
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    await act(async () => root.render(layer(drawn)));
    const find = (name: string, key: string): FakeElement | undefined =>
      container
        .querySelectorAll(`[data-${name}]`)
        .find((el) => el.getAttribute(`data-${name}`) === key);
    return {
      d: (name, key) => find(name, key)?.getAttribute('d') ?? null,
      strip: (id) => find('strip', id)?.style.transform,
      render: (next) => act(() => root.render(layer(next))),
      unmount() {
        act(() => root.unmount());
        dom.uninstall();
      },
    };
  }

  it('at rest each is drawn where the plan has it, through the folds that are open', async () => {
    const h = start(SCREENS.desktop);
    h.dispatch({ type: 'node/tap', id: DEEP });
    getCluster(DEEP).progress.jump(1);
    const drawn = drawnFor(h.state());
    const { folds } = drawnOf(view, drawn.s);
    expect(folds.length).toBeGreaterThan(0);
    const page = await live(drawn);
    try {
      for (const line of linesIn(drawn.scene.closed)) {
        expect(page.d('line', line.key), line.id).toBe(
          roundedPath(foldLine(line.points, folds), 26),
        );
      }
      for (const line of linesIn(drawn.scene.open)) {
        expect(page.d('line', line.key), line.id).toBe(roundedPath(line.points, 26));
      }
      const at = station(drawn.s, DEEP);
      expect(page.strip(DEEP)).toBe(`translate(${at.x}px, ${at.y}px)`);
    } finally {
      page.unmount();
    }
  });

  it('on their way, they are drawn through folds as far open as the stations have moved', async () => {
    const h = start(SCREENS.desktop);
    const closed = drawnOf(view, h.state());
    h.dispatch({ type: 'node/tap', id: DEEP });
    const [move] = h.of('moveNodes');
    expect(move?.moves.length).toBeGreaterThan(0);
    const drawn = drawnFor(h.state());
    const { folds } = drawnOf(view, drawn.s);
    const page = await live(drawn);
    try {
      act(() =>
        runMoves(move?.moves ?? [], {
          ms: 320,
          reduced: false,
          folds: { from: [], to: folds },
          onSettled: () => undefined,
        }),
      );
      for (const p of [0.1, 0.5, 0.9]) {
        act(() => moveProgress().jump(p));
        const now = mixFolds([], folds, easeMove(p));
        for (const line of linesIn(drawn.scene.closed)) {
          const points = foldLine(line.points, now);
          expect(page.d('line', line.key), `${line.id} at ${p}`).toBe(roundedPath(points, 26));
          // Its end is under its station, where that one is on this frame.
          const b = closed.at.get(line.b);
          if (b === undefined) throw new Error(line.b);
          const there = foldPoint(b, now);
          expect(points.at(-1)?.y).toBeCloseTo(there.y, 6);
          expect(Math.abs((points.at(-1)?.x ?? NaN) - there.x)).toBeLessThanOrEqual(GRID);
        }
      }
    } finally {
      page.unmount();
    }
  });

  it('only what changed is written: a path set to what it was restyles its line all the same', async () => {
    // One tap on a technique wrote every line of the map twice: about 700
    // paths restyled, and the tap past its budget (graph:perf S4).
    const again: string[] = [];
    let paths = 0;
    const put = FakeElement.prototype.setAttribute;
    const attributes = vi.spyOn(FakeElement.prototype, 'setAttribute').mockImplementation(function (
      this: FakeElement,
      name: string,
      value: unknown,
    ) {
      if (name === 'd') {
        paths += 1;
        if (this.getAttribute('d') === String(value)) again.push(this.getAttribute('class') ?? '');
      }
      put.call(this, name, value);
    });
    const places = new WeakMap<object, unknown>();
    Object.defineProperty(FakeStyle.prototype, 'transform', {
      configurable: true,
      get(this: object) {
        return places.get(this);
      },
      set(this: object, value: unknown) {
        if (places.get(this) === value) again.push(`transform ${String(value)}`);
        places.set(this, value);
      },
    });
    const h = start(SCREENS.desktop);
    h.dispatch({ type: 'node/tap', id: DEEP });
    getCluster(DEEP).progress.jump(1);
    const page = await live(drawnFor(h.state()));
    try {
      expect(paths).toBeGreaterThan(0);
      const [technique] = stripOf(view, DEEP).order;
      if (technique === undefined) throw new Error(`no technique in ${DEEP}`);
      h.dispatch({ type: 'node/tap', id: technique });
      expect(h.state().sheet?.id).toBe(technique);
      page.render(drawnFor(h.state()));
      expect(again).toEqual([]);
      // On a frame, the lines no fold goes through stay as they are.
      const { folds } = drawnOf(view, h.state());
      const [move] = h.of('moveNodes');
      act(() =>
        runMoves(move?.moves ?? [], {
          ms: 320,
          reduced: false,
          folds: { from: [], to: folds },
          onSettled: () => undefined,
        }),
      );
      for (const p of [0.2, 0.6]) {
        paths = 0;
        act(() => moveProgress().jump(p));
        expect(paths, String(p)).toBeGreaterThan(0);
      }
      expect(again).toEqual([]);
    } finally {
      page.unmount();
      attributes.mockRestore();
      Reflect.deleteProperty(FakeStyle.prototype, 'transform');
    }
  });
});

// ─── The plans ──────────────────────────────────────────────────────────────

describe('what a plan is asked with', () => {
  const stage = { w: 384, h: 640, px: 12 };
  const closedPlan = (s: GraphUi): Plan => plansOf(view, s, SCREENS.phone).closed;

  it('the closed map’s is the same whatever is open: opening one asks for nothing but its own', () => {
    const h = start();
    const ask = (): string =>
      JSON.stringify(closedAsk(view, drawnOf(view, h.state()).closed, stage));
    const before = ask();
    h.dispatch({ type: 'node/tap', id: 'half_guard_top' });
    h.dispatch({ type: 'node/tap', id: 'mount' });
    expect(ask()).toBe(before);
  });

  it('a few pixels of a resize ask for nothing new', () => {
    expect([inSteps(390), inSteps(391), inSteps(399)]).toEqual([384, 384, 384]);
    expect(inSteps(400)).toBe(400);
    expect([inSteps(0), inSteps(-3)]).toEqual([16, 16]);
  });

  it('nothing open, nothing to ask; a station with no technique opens no strip', () => {
    const s = start().state();
    expect(openAsk(view, drawnOf(view, s), stage, new Set(), closedPlan(s))).toBeNull();
    const tiny = deckOf({ guard: [{ type: 'sweep', to: 'mount' }], mount: [] });
    const ui = { layout: firstLayout(tiny), stretch: 1, expanded: new Set(['mount']) };
    const { closed } = plansOf(tiny, ui, SCREENS.phone);
    expect(openAsk(tiny, drawnOf(tiny, ui), stage, ui.expanded, closed)).toBeNull();
  });

  it('what is open: its lines from its foot, its room, and the rest of the map as drawn', () => {
    const h = start();
    h.dispatch({ type: 'node/tap', id: 'half_guard_top' });
    const s = h.state();
    const drawn = drawnOf(view, s);
    const closed = closedPlan(s);
    const ask = openAsk(view, drawn, stage, s.expanded, closed);
    const at = station(s, 'half_guard_top');
    const strip = stripOf(view, 'half_guard_top');
    for (const link of ask?.links ?? []) {
      expect(link.a).toBe('half_guard_top');
      expect(link.from?.y).toBe(at.y + strip.bottom);
    }
    expect(ask?.strips).toEqual([plateOf(at, strip)]);
    expect(ask?.fixed.map((l) => l.id).sort()).toEqual(
      closed.lines
        .filter((l) => l.a !== 'half_guard_top')
        .map((l) => l.id)
        .sort(),
    );
    for (const line of ask?.fixed ?? []) {
      expect(line.points).toEqual(
        foldLine(closed.lines.find((l) => l.id === line.id)?.points ?? [], drawn.folds),
      );
    }
    // Its beads are narrower than its names: the overview has room for other names there.
    const [bead] = ask?.beads ?? [];
    expect(bead?.w).toBeLessThan(2 * strip.half);
    expect(bead?.h).toBe(strip.bottom - 28);
  });

  it('after a drop, the lines neither end of which moved stay until the new plan is there', () => {
    const s = start().state();
    const { closed } = drawnOf(view, s);
    const plan = closedPlan(s);
    expect(stillRight(null, closed)).toBeUndefined();
    expect(stillRight({ at: closed, plan }, closed)).toEqual(plan);
    const moved = new Map(closed).set('mount', { x: 0, y: 2400 });
    const left = stillRight({ at: closed, plan }, moved);
    expect(left?.lines.length).toBeLessThan(plan.lines.length);
    for (const line of left?.lines ?? []) expect([line.a, line.b]).not.toContain('mount');
    expect(left?.sides.map(([id]) => id)).not.toContain('mount');
    expect(left?.sides).toHaveLength(plan.sides.length - 1);
  });
});

describe('a plan is made once and kept', () => {
  const tiny = deckOf({ guard: [{ type: 'sweep', to: 'mount' }], mount: [] });
  const ask = (x: number) =>
    closedAsk(
      tiny,
      new Map([
        ['guard', { x: 0, y: 0 }],
        ['mount', { x, y: 480 }],
      ]),
      { w: 384, h: 640, px: 12 },
    );

  it('tells who waits when it is there, and is not asked for twice', async () => {
    const heard = vi.fn();
    const off = subscribePlans(heard);
    const before = plansVersion();
    expect(planFor('one')).toBeUndefined();
    askPlan('one', ask(0));
    askPlan('one', ask(0));
    await vi.waitFor(() => expect(planFor('one')).toBeDefined());
    expect(heard).toHaveBeenCalledTimes(1);
    expect(plansVersion()).toBe(before + 1);
    expect(planFor('one')?.lines.map((l) => l.id)).toEqual(['guard|mount|sweep']);
    askPlan('one', ask(0));
    await Promise.resolve();
    expect(heard).toHaveBeenCalledTimes(1);
    off();
    askPlan('two', ask(240));
    await vi.waitFor(() => expect(planFor('two')).toBeDefined());
    expect(heard).toHaveBeenCalledTimes(1);
    disposePlans();
    expect(planFor('one'), 'kept for the next visit').toBeDefined();
  });

  it('the oldest go when there are many', async () => {
    for (let i = 0; i < 49; i += 1) askPlan(`n${i}`, ask(i * GRID));
    await vi.waitFor(() => expect(planFor('n48')).toBeDefined());
    expect(planFor('one')).toBeUndefined();
    expect(planFor('n0')).toBeUndefined();
    expect(planFor('n1')).toBeDefined();
  });
});

describe('segments', () => {
  it('no path is drawn from a point to itself', () => {
    const h = start();
    h.dispatch({ type: 'expandAll' });
    for (const line of linesIn(drawnFor(h.state()).scene.open)) {
      expect(segmentsOf(line.points).length, line.id).toBeGreaterThan(0);
    }
  });
});

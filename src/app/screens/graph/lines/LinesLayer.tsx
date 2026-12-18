/**
 * The map's lines (SPEC §7): one drawing, between the canvas and the stations.
 *
 * Geometry never goes through React. Every path, strip and plate names what it
 * draws (`data-line`, `data-route`, `data-strip`), and `draw` is the only
 * writer of where that is: after each render, and on every frame of a move
 * (motion/moves.ts). So opening a position moves half the map without
 * rendering anything, and the lines never leave their stations: both read the
 * same folds at the same instant. It writes only what changed: an attribute set
 * to the value it has restyles its element all the same, and a tap on one
 * technique used to restyle every line of the map.
 *
 * Bottom to top: the closed map's lines, those that run on from the open
 * strips, the plates (map colour, soft edges: the lines fade out under an open
 * position), the strips' own tracks, the route of a rehearsal. The nodes are
 * over all of it. Decorative for assistive tech: every relation is in the
 * strips' names, the sheets and the keyboard traversal.
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { CSSProperties } from 'react';
import { EdgeLabelRenderer } from '@xyflow/react';
import { motion, useTransform } from 'motion/react';
import type { XY } from '../geometry';
import type { GraphView } from '../graphData';
import type { GraphUi } from '../graphStore';
import { drawnOf } from '../layout/drawn';
import { stripOf, type StripTrack } from '../layout/strip';
import { clusterReduced, getCluster } from '../motion/cluster';
import { easeMove, moveDelta, moveProgress, shownFolds } from '../motion/moves';
import { drawProgress } from '../motion/pathDraw';
import type { GraphModel } from '../useGraphModel';
import { roundedPath } from './path';
import { pointsNow, sceneOf, type Bundle, type Scene, type SceneLine } from './scene';
import type { MapPlan } from './useMapPlan';

/** How wide a line turns, and a strip's narrower track. */
const TURN = { line: 26, track: 14 } as const;

/** How much of its colour a line keeps; nothing to say at full strength. */
const styleOf = (level: number): CSSProperties | undefined =>
  level === 1 ? undefined : ({ '--lv': level } as CSSProperties);

function Line({ line, part }: { line: SceneLine; part: 'rim' | 'line' }) {
  const kind = line.with === null ? '' : ' g-line--open';
  return (
    <path
      className={`g-${part}${kind}${line.away ? ' is-away' : ''}`}
      data-line={line.key}
      pathLength={line.with === null ? undefined : 1}
      style={part === 'line' ? styleOf(line.level) : undefined}
    />
  );
}

/** The rims first, then what they would cut, then the lines: a branch has no rim across it. */
function Bundles({ bundles }: { bundles: readonly Bundle[] }) {
  return bundles.map((bundle) => (
    <g key={bundle.key} data-tone={bundle.tone}>
      {bundle.lines.map((line) => (
        <Line key={`rim ${line.key}`} line={line} part="rim" />
      ))}
      {bundle.over.map((line) => (
        <Line key={`over ${line.key}`} line={line} part="line" />
      ))}
      {bundle.lines.map((line) => (
        <Line key={line.key} line={line} part="line" />
      ))}
    </g>
  ));
}

/**
 * Where a plate starts under its station's centre (graph.css `.g-plate`), and
 * how far above the strip's bottom it ends: its soft edge (28 px) is out
 * before the strip's own lines run on from there.
 */
const PLATE = { top: 46, out: 30 } as const;

/** A strip's plate: the map's own colour over the lines that run under it. */
const Plate = memo(function Plate({ id, view }: { id: string; view: GraphView }) {
  const strip = stripOf(view, id);
  const progress = getCluster(id).progress;
  const opacity = useTransform(progress, (p) => Math.min(1, p * 2.5));
  const width = 2 * (strip.half - 12);
  return (
    <div className="g-strip-at" data-strip={id}>
      <motion.div
        className="g-plate"
        style={{ opacity, width, height: Math.max(0, strip.bottom - PLATE.top - PLATE.out) }}
      />
    </div>
  );
});

function Track({ track, id, level }: { track: StripTrack; id: string; level: number }) {
  const { progress } = getCluster(id);
  const coming = (): boolean => getCluster(id).dir === 'in' && !clusterReduced(id);
  // It comes down from the station as its techniques do, and goes by fading.
  const pathLength = useTransform(progress, (p) => (coming() ? easeMove(p) : 1));
  const opacity = useTransform(progress, (p) => (coming() ? 1 : p));
  const end = useTransform(progress, (p) => (coming() ? Math.max(0, p * 4 - 3) : p));
  const d = roundedPath(track.points, TURN.track);
  const last = track.points.at(-1);
  const soFar = { pathLength, opacity };
  return (
    <g data-tone={track.tone} style={styleOf(level)}>
      <motion.path className="g-rim" d={d} style={soFar} />
      <motion.path className="g-line" d={d} style={soFar} />
      {track.exit === null && last !== undefined && (
        <motion.rect
          className="g-end"
          x={last.x - 11}
          y={last.y + 18}
          width={22}
          height={6}
          rx={1.5}
          style={{ opacity: end }}
        />
      )}
    </g>
  );
}

/** An open strip's tracks; on the overview, where the techniques are not shown, their stops too. */
const StripTracks = memo(function StripTracks({
  id,
  view,
  levels,
  mark,
}: {
  id: string;
  view: GraphView;
  levels: readonly number[];
  mark: string | null;
}) {
  const strip = stripOf(view, id);
  const opacity = useTransform(getCluster(id).progress, (p) => p);
  return (
    <g className="g-strip" data-strip={id}>
      {strip.tracks.map((track, i) => (
        <Track key={i} track={track} id={id} level={levels[i] ?? 1} />
      ))}
      <motion.g className="g-stops" style={{ opacity }}>
        {strip.order.map((technique) => {
          const stop = strip.stops.get(technique);
          return (
            stop !== undefined && (
              <circle
                key={technique}
                className={technique === mark ? 'is-mark' : undefined}
                data-tone={stop.tone}
                cx={stop.x}
                cy={stop.y}
                r={technique === mark ? 12 : 9}
                style={styleOf(levels[stop.track] ?? 1)}
              />
            )
          );
        })}
      </motion.g>
    </g>
  );
});

function Route({ route }: { route: Scene['routes'][number] }) {
  const { state, tone } = route;
  const progress = drawProgress(state.id);
  const pathLength = useTransform(progress, (p) =>
    state.preview ? 1 : Math.min(1, Math.max(0, p)),
  );
  const there = useTransform(progress, (p) => (p >= 1 ? 1 : 0));
  const soFar = { pathLength };
  return (
    <g className={state.answer ? 'g-route g-route--answer' : 'g-route'} data-tone={tone}>
      <motion.path className="g-rim" data-route={state.id} style={soFar} />
      <motion.path className="g-line" data-route={state.id} style={soFar} />
      {!state.preview && !state.answer && (
        <motion.path className="g-route-flow" data-route={state.id} style={{ opacity: there }} />
      )}
    </g>
  );
}

/** On the overview, the route's own stop on it: the strip's is under the line. */
function RouteStop({ route, view }: { route: Scene['routes'][number]; view: GraphView }) {
  const { state, tone } = route;
  const from = state.part === 'in' ? 1 : 0.01;
  const there = useTransform(drawProgress(state.id), (p) => (state.preview || p >= from ? 1 : 0));
  const stop = stripOf(view, state.position).stops.get(state.technique);
  return (
    stop !== undefined && (
      <g className={state.answer ? 'g-route--answer' : undefined} data-strip={state.position}>
        <motion.circle
          className="g-route-stop"
          data-tone={tone}
          cx={stop.x}
          cy={stop.y}
          r={9}
          style={{ opacity: there }}
        />
      </g>
    )
  );
}

export interface LinesLayerProps {
  view: GraphView;
  ui: Pick<GraphUi, 'layout' | 'stretch' | 'expanded' | 'mounted' | 'drag'>;
  model: GraphModel;
  plan: MapPlan;
}

/** Everything `draw` needs, as of the last render. */
interface Drawing {
  scene: Scene;
  lines: ReadonlyMap<string, SceneLine>;
  at: (id: string) => XY | undefined;
  folds: Parameters<typeof shownFolds>[0];
}

export function LinesLayer({ view, ui, model, plan }: LinesLayerProps) {
  const { layout, stretch, expanded, mounted, drag } = ui;
  const { lines, routes, strips } = model;
  const drawn = drawnOf(view, { layout, stretch, expanded });
  const scene = useMemo(
    () => sceneOf({ view, drawn, plan, model: { lines, routes }, mounted, drag }),
    [view, drawn, plan, lines, routes, mounted, drag],
  );

  const host = useRef<HTMLDivElement>(null);
  const drawing = useRef<Drawing | null>(null);
  /** Where each element was last put. */
  const put = useRef(new WeakMap<Element, string>());
  const draw = useRef(() => {
    const root = host.current;
    const now = drawing.current;
    if (root === null || now === null) return;
    const moved = (el: Element, to: string): boolean => {
      if (put.current.get(el) === to) return false;
      put.current.set(el, to);
      return true;
    };
    const left = 1 - easeMove(moveProgress().get());
    const folds = shownFolds(now.folds);
    const lag = (id: string): XY | null => {
      const by = left === 0 ? null : moveDelta(id);
      return by === null ? null : { x: by.x * left, y: by.y * left };
    };
    const paths = new Map<string, string>();
    const write = (name: 'line' | 'route', pathOf: (key: string) => string): void => {
      for (const el of root.querySelectorAll(`[data-${name}]`)) {
        const key = el.getAttribute(`data-${name}`) ?? '';
        let d = paths.get(name + key);
        if (d === undefined) {
          d = pathOf(key);
          paths.set(name + key, d);
        }
        if (moved(el, d)) el.setAttribute('d', d);
      }
    };
    write('line', (key) => {
      const line = now.lines.get(key);
      return line === undefined ? '' : roundedPath(pointsNow(line, folds, lag), TURN.line);
    });
    write('route', (key) => {
      const route = now.scene.routes.find((r) => r.state.id === key);
      return route === undefined ? '' : roundedPath(pointsNow(route, folds, lag), TURN.track);
    });
    for (const el of root.querySelectorAll<HTMLElement | SVGElement>('[data-strip]')) {
      const id = el.getAttribute('data-strip') ?? '';
      const at = now.at(id) ?? { x: 0, y: 0 };
      const by = lag(id) ?? { x: 0, y: 0 };
      const to = `translate(${at.x + by.x}px, ${at.y + by.y}px)`;
      if (moved(el, to)) el.style.transform = to;
    }
  });

  useLayoutEffect(() => {
    drawing.current = {
      scene,
      lines: new Map(
        [...scene.closed, ...scene.open, ...scene.lit].flatMap((bundle) =>
          bundle.lines.map((line) => [line.key, line] as const),
        ),
      ),
      at: (id) => (drag?.id === id ? drag : drawn.at.get(id)),
      folds: drawn.folds,
    };
    draw.current();
  });
  useEffect(() => moveProgress().on('change', () => draw.current()), []);

  return (
    <EdgeLabelRenderer>
      <div ref={host} className="g-lines" aria-hidden="true">
        <svg className="g-lines-svg">
          <g>
            <Bundles bundles={scene.closed} />
          </g>
          <g>
            <Bundles bundles={scene.open} />
          </g>
          <g>
            <Bundles bundles={scene.lit} />
          </g>
        </svg>
        {strips.map(({ id }) => (
          <Plate key={id} id={id} view={view} />
        ))}
        <svg className="g-lines-svg">
          {strips.map(({ id, levels, mark }) => (
            <StripTracks key={id} id={id} view={view} levels={levels} mark={mark} />
          ))}
          {scene.routes.map((route) => (
            <Route key={route.state.id} route={route} />
          ))}
          {scene.routes
            .filter(
              ({ state }) => mounted.has(state.position) && (state.part === 'in' || state.answer),
            )
            .map((route) => (
              <RouteStop key={route.state.id} route={route} view={view} />
            ))}
        </svg>
      </div>
    </EdgeLabelRenderer>
  );
}

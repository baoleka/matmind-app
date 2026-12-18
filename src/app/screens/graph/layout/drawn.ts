/**
 * Where the map is drawn (SPEC §7) — PURE. The SAVED arrangement never changes
 * because something is open or the screen is narrow; what is drawn is worked
 * out from it in two steps:
 *
 * 1. the closed map (`closedMap`): the saved centres, stretched downwards on a
 *    portrait screen so the map fills it, then put on the lattice every line
 *    runs on (`GRID`). It is the same whatever is open;
 * 2. the folds (`foldsFor`): the map opens like an accordion. Opening a
 *    position cuts the closed map just under its row and moves everything
 *    below down, only as far as its strip needs; two strips side by side also
 *    move the map apart between them.
 *
 * A fold is a pure translation of one side of a cut, by a multiple of `GRID`.
 * Stations and lines go through the same folds (`foldLine`): a line across a
 * cut gets longer there and keeps its route, so opening a position never
 * redraws the rest of the map another way, and the whole movement is one number
 * per fold. The cuts run between two lattice rows, so a point is never ON one.
 */
import type { XY } from '../geometry';
import type { GraphView } from '../graphData';
import { snap8 } from './arrange';
import { GRID, onGrid, STATION } from './grid';
import { stripOf } from './strip';

/** Between a strip and a station beside it. */
const AIR = 12;
/** From a strip's bottom to the centre of the next station: two free rows for its lines to turn on. */
const BELOW = 4 * GRID;
/** Between two strips side by side. */
const BESIDE = GRID;

/** One cut of the closed map: what is past `at` moves by `by`. */
export interface Fold {
  /** Its axis and place: the same cut at any opening. */
  key: string;
  axis: 'x' | 'y';
  at: number;
  by: number;
}

const upToGrid = (v: number): number => Math.max(0, Math.ceil(v / GRID)) * GRID;

/** The most a portrait screen stretches the map: more would pull linked positions apart. */
const STRETCH_MAX = 2.2;

/**
 * How much taller than saved the map is drawn so it fills a screen `aspect`
 * times as high as it is wide; 1 = as saved (never flatter).
 */
export function stretchFor(layout: ReadonlyMap<string, XY>, aspect: number): number {
  if (layout.size < 2) return 1;
  const points = [...layout.values()];
  const extent = (values: readonly number[]): number => Math.max(...values) - Math.min(...values);
  const w = extent(points.map((p) => p.x)) + 2 * STATION.halfW;
  const h = extent(points.map((p) => p.y)) + 2 * STATION.halfH;
  return Math.min(STRETCH_MAX, Math.max(1, (aspect * w) / h));
}

/**
 * A state's stretch, worked out again whenever its layout is replaced or
 * grows (the first layout, Auto-arrange, a position a sync placed), when
 * the screen turns and when Arrange ends — never on a drop, which must not
 * move under the finger. The desktop draws the map as saved.
 */
export function stretchOf(s: {
  layout: ReadonlyMap<string, XY>;
  isDesktop: boolean;
  aspect: number;
}): number {
  return s.isDesktop || s.aspect <= 0 ? 1 : stretchFor(s.layout, s.aspect);
}

/** The closed map: every saved centre on the lattice, no two on one point. */
export function closedMap(layout: ReadonlyMap<string, XY>, stretch: number): Map<string, XY> {
  const taken = new Set<string>();
  const at = new Map<string, XY>();
  for (const [id, saved] of layout) {
    const p = { x: onGrid(saved.x), y: onGrid(saved.y * stretch) };
    // Two stations dropped on one spot: the later one stands just under. (At
    // most one step for each station there is, so a bad number never hangs it.)
    for (let n = layout.size; n > 0 && taken.has(`${p.x},${p.y}`); n -= 1) p.y += GRID;
    taken.add(`${p.x},${p.y}`);
    at.set(id, p);
  }
  return at;
}

/** What a fold reads of a strip. */
export interface Room {
  half: number;
  bottom: number;
}

/**
 * The folds that make room for the strips in `open`. Rows are worked from the
 * lowest up: the folds under a row already move its neighbours away, so each
 * one adds only what is still missing.
 */
export function foldsFor(
  closed: ReadonlyMap<string, XY>,
  open: ReadonlyMap<string, Room>,
): readonly Fold[] {
  const strips = [...open].flatMap(([id, room]) => {
    const at = closed.get(id);
    return at === undefined || room.bottom === 0 ? [] : [{ id, at, ...room }];
  });
  if (strips.length === 0) return NO_FOLDS;
  strips.sort((a, b) => b.at.y - a.at.y || a.at.x - b.at.x || (a.id < b.id ? -1 : 1));
  const folds: Fold[] = [];
  for (const strip of strips) {
    const { at, half, bottom } = strip;
    let missing = 0;
    for (const [id, p] of closed) {
      if (p.y <= at.y) continue;
      const reach = half + (open.get(id)?.half || STATION.halfW) + AIR;
      if (Math.abs(p.x - at.x) >= reach) continue;
      const moved = folds.reduce(
        (sum, fold) => sum + (fold.at > at.y && fold.at < p.y ? fold.by : 0),
        0,
      );
      missing = Math.max(missing, bottom + BELOW - (p.y - at.y + moved));
    }
    if (missing <= 0) continue;
    // Strips of one row share its cut.
    const cut = at.y + GRID / 2;
    const row = folds.find((fold) => fold.at === cut);
    if (row !== undefined) row.by += upToGrid(missing);
    else folds.push({ key: `y:${cut}`, axis: 'y', at: cut, by: upToGrid(missing) });
  }
  strips.forEach((strip, i) => {
    const next = strips[i + 1];
    if (next === undefined || next.at.y !== strip.at.y) return;
    const missing = strip.half + next.half + BESIDE - (next.at.x - strip.at.x);
    if (missing <= 0) return;
    const middle = Math.floor((strip.at.x + next.at.x) / 2 / GRID) * GRID + GRID / 2;
    folds.push({ key: `x:${middle}`, axis: 'x', at: middle, by: upToGrid(missing) });
  });
  return folds;
}
const NO_FOLDS: readonly Fold[] = [];

/** Where a point of the closed map is drawn. */
export function foldPoint(p: XY, folds: readonly Fold[]): XY {
  let { x, y } = p;
  for (const fold of folds) {
    if (fold.axis === 'x') {
      if (p.x > fold.at) x += fold.by;
    } else if (p.y > fold.at) y += fold.by;
  }
  return { x, y };
}

/** The point of the closed map drawn at `p`; inside an opened gap, the cut's own edge. */
export function unfoldPoint(p: XY, folds: readonly Fold[]): XY {
  const back = (value: number, axis: Fold['axis']): number => {
    let v = value;
    for (const fold of folds.filter((f) => f.axis === axis).sort((a, b) => a.at - b.at)) {
      // `v` already has the cuts before this one taken out: compare on the closed map.
      if (v > fold.at + fold.by) v -= fold.by;
      else if (v > fold.at) v = fold.at;
    }
    return v;
  };
  return { x: back(p.x, 'x'), y: back(p.y, 'y') };
}

/**
 * One lattice step at 45° across a cut, opened: from the side that stays, the
 * step itself, then straight for the length of the gap. Always worked out from
 * that side, whichever way the line goes: two lines that cross the cut beside
 * each other are never drawn one over the other.
 */
function openedStep(a: XY, b: XY, folds: readonly Fold[]): XY[] | null {
  const cut = (axis: Fold['axis']): boolean =>
    folds.some(
      (fold) =>
        fold.axis === axis &&
        Math.min(a[axis], b[axis]) < fold.at &&
        Math.max(a[axis], b[axis]) > fold.at,
    );
  const down = cut('y');
  if (!down && !cut('x')) return null;
  const axis = down ? 'y' : 'x';
  const [stays, moves] = a[axis] < b[axis] ? [a, b] : [b, a];
  const from = foldPoint(stays, folds);
  const to = foldPoint(moves, folds);
  const turn = { x: from.x + moves.x - stays.x, y: from.y + moves.y - stays.y };
  const parts = [from, turn, { x: turn.x, y: to.y }, to];
  return stays === a ? parts : parts.reverse();
}

/**
 * A line of the closed map through the folds. Straight across a cut, it gets
 * longer; at 45°, see `openedStep`: every part stays straight or at 45°,
 * however far the folds are open. The number of points depends on the cuts
 * alone, never on how far they are open.
 */
export function foldLine(points: readonly XY[], folds: readonly Fold[]): XY[] {
  const out: XY[] = [];
  points.forEach((p, i) => {
    const prev = points[i - 1];
    if (folds.length > 0 && prev !== undefined && p.x !== prev.x && p.y !== prev.y) {
      const dx = Math.sign(p.x - prev.x) * GRID;
      const dy = Math.sign(p.y - prev.y) * GRID;
      for (let a = prev; a.x !== p.x; a = { x: a.x + dx, y: a.y + dy }) {
        const opened = openedStep(a, { x: a.x + dx, y: a.y + dy }, folds);
        if (opened !== null) out.push(...opened);
      }
    }
    out.push(foldPoint(p, folds));
  });
  return out;
}

/** One change of the folds: what was open, and what is. */
export interface FoldRun {
  from: readonly Fold[];
  to: readonly Fold[];
}

/** The folds part-way from one set to another (`t` 0 to 1): what a fold's run shows. */
export function mixFolds(from: readonly Fold[], to: readonly Fold[], t: number): Fold[] {
  const keys = new Set([...from, ...to].map((fold) => fold.key));
  return [...keys].flatMap((key) => {
    const a = from.find((fold) => fold.key === key);
    const b = to.find((fold) => fold.key === key);
    const fold = b ?? a;
    return fold === undefined ? [] : [{ ...fold, by: (a?.by ?? 0) * (1 - t) + (b?.by ?? 0) * t }];
  });
}

/** What the map shows for a state: the one answer to "where is it drawn". */
export interface DrawnMap {
  /** The closed map: what the lines are planned on. */
  closed: ReadonlyMap<string, XY>;
  folds: readonly Fold[];
  /** Every station's centre, as drawn. */
  at: ReadonlyMap<string, XY>;
}

export interface DrawnInput {
  /** The saved centres. */
  layout: ReadonlyMap<string, XY>;
  stretch: number;
  expanded: ReadonlySet<string>;
}

const closedMaps = new WeakMap<
  ReadonlyMap<string, XY>,
  { stretch: number; map: ReadonlyMap<string, XY> }
>();
const drawnMaps = new WeakMap<
  ReadonlyMap<string, XY>,
  WeakMap<ReadonlySet<string>, { view: GraphView; drawn: DrawnMap }>
>();

/**
 * The drawn map of a state. Shared by every reader (the model, the camera, the
 * overlays, the lines), so it is kept: the store replaces `layout` and
 * `expanded` on every change and never edits them.
 */
export function drawnOf(view: GraphView, ui: DrawnInput): DrawnMap {
  let closed = closedMaps.get(ui.layout);
  if (closed === undefined || closed.stretch !== ui.stretch) {
    closed = { stretch: ui.stretch, map: closedMap(ui.layout, ui.stretch) };
    closedMaps.set(ui.layout, closed);
  }
  const { map } = closed;
  let byOpen = drawnMaps.get(map);
  if (byOpen === undefined) {
    byOpen = new WeakMap();
    drawnMaps.set(map, byOpen);
  }
  const kept = byOpen.get(ui.expanded);
  if (kept !== undefined && kept.view === view) return kept.drawn;
  const folds = foldsFor(map, new Map([...ui.expanded].map((id) => [id, stripOf(view, id)])));
  const at =
    folds.length === 0 ? map : new Map([...map].map(([id, p]) => [id, foldPoint(p, folds)]));
  const drawn: DrawnMap = { closed: map, folds, at };
  byOpen.set(ui.expanded, { view, drawn });
  return drawn;
}

/**
 * The saved centre that draws station `id` at `p` (a drop). On the row or the
 * column of another station it takes that one's own number: the two line up on
 * every screen, however tall the map is drawn there.
 */
export function savedAt(ui: DrawnInput, drawn: DrawnMap, id: string, p: XY): XY {
  const { x, y } = unfoldPoint(p, drawn.folds);
  const at = { x: onGrid(x), y: onGrid(y) };
  const saved = snap8({ x: at.x, y: at.y / ui.stretch });
  for (const [otherId, other] of ui.layout) {
    if (otherId === id) continue;
    if (onGrid(other.x) === at.x) saved.x = other.x;
    if (onGrid(other.y * ui.stretch) === at.y) saved.y = other.y;
  }
  return saved;
}

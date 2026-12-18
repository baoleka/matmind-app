/**
 * The strip: what an open position shows under its station (SPEC §7). Its
 * techniques are stops on lines, one line per category, in two columns with
 * the names on the outer sides (one short category alone: one line straight
 * down), and each stop says where it leads. PURE.
 *
 * Every line leaves the station, goes through its stops, then either runs on
 * from the strip's bottom to the stations it leads to, or ends at its last stop
 * (a submission leads nowhere). A column holding several categories stacks
 * them, the ones that end there first. A category that is not the first of its
 * column comes down a LANE beside the names' column and joins it at its first
 * stop; those that run on past it step one lane aside there. So two lines of a
 * column cross at most once and never run over each other, whatever the number
 * of categories.
 *
 * Coordinates are relative to the station's centre. A strip's bottom and the
 * places its lines leave it at are on the map's lattice (`GRID`): the router
 * carries on from there (lines/router.ts).
 */
import { categoryTone, type CategoryTone } from '../../../ui/category';
import type { Rect, XY } from '../geometry';
import { positionLabels, type GraphNodeInfo, type GraphView } from '../graphData';
import { GRID } from './grid';
import { wrapped } from './text';

/**
 * The names' column, in px at zoom 1: its width, the type, its distance from
 * the stop's centre, the star after an A-game name; and the line that says
 * where a stop leads: its type, and the arrow before it.
 */
export const STRIP_TEXT = { w: 132, px: 14, gap: 20, star: 14, toPx: 12, arrow: 14 } as const;

/** How far a stop's row reaches from its centre: past the disc, and past the name. */
const REACH = { inner: 18, outer: STRIP_TEXT.gap + STRIP_TEXT.w + 2 } as const;

/** Centre of a first stop with a one-line name. */
const FIRST = 60;
/**
 * A stop's height: a 48 px tap target, which a name of one line and where it
 * leads fit in, on up to two lines; and what each line more than that takes.
 */
const ROW = { one: 48, line: 16 } as const;
/** Air between two categories of a column: the turn of their lines is drawn there. */
const BETWEEN = 12;
/** How far from a stop's centre its line may start to turn: under the stop's edge. */
const TURN = 10;
/**
 * Where lines leave the station: no farther out than this, or they would start
 * beside its pill, and down to just under it before they spread.
 */
const START = { out: 2 * GRID, y: GRID } as const;

/** Which kind of line keeps which side where two run together, and the order down a column. */
const TONE_ORDER: Readonly<Record<CategoryTone, number>> = {
  submission: 0,
  escape: 1,
  sweep: 2,
  pass: 3,
  takedown: 4,
  transition: 5,
  other: 6,
  position: 7,
};

export interface StripStop {
  /** Reading order: down the left column, then down the right one. */
  index: number;
  /** The side its name is on. */
  side: -1 | 1;
  /** Its disc's centre. */
  x: number;
  y: number;
  /** Its row, name and destination included: one tap target. */
  row: Rect;
  tone: CategoryTone;
  /** Its track (`Strip.tracks`). */
  track: number;
}

export interface StripTrack {
  tone: CategoryTone;
  /** Straight or at 45°, from the station's centre line to its last stop, or to the bottom. */
  points: readonly XY[];
  /** Where the line leaves the strip (x, at its bottom), or null: it ends at its last stop. */
  exit: number | null;
  stops: readonly string[];
}

export interface Strip {
  /** Half its width, the names' columns included: the room it has on the map. */
  half: number;
  /** How far its words really reach, to the left and to the right. */
  reach: { l: number; r: number };
  /** Half the width of its lines: all that the overview shows of it. */
  core: number;
  /** Its height, from the station's centre: a multiple of `GRID`, 0 with no technique. */
  bottom: number;
  stops: ReadonlyMap<string, StripStop>;
  /** The technique ids in reading order (`StripStop.index`). */
  order: readonly string[];
  tracks: readonly StripTrack[];
}

const EMPTY: Strip = {
  half: 0,
  reach: { l: 0, r: 0 },
  core: 0,
  bottom: 0,
  stops: new Map(),
  order: [],
  tracks: [],
};

/** The station a technique leads to when that is another one of the map, else null. */
export function destinationOf(view: GraphView, technique: GraphNodeInfo): string | null {
  const to = technique.children[0];
  if (to === undefined || to === technique.parent) return null;
  return positionsOf(view).has(to) ? to : null;
}

const positionSets = new WeakMap<GraphView, ReadonlySet<string>>();
function positionsOf(view: GraphView): ReadonlySet<string> {
  let set = positionSets.get(view);
  if (set === undefined) {
    set = new Set(view.positionIds);
    positionSets.set(view, set);
  }
  return set;
}

interface Block {
  tone: CategoryTone;
  /** Each stop: the height of its row, and the width of its words. */
  items: readonly { id: string; rows: number; words: number }[];
  runsOn: boolean;
  height: number;
}

const heightOf = (items: Block['items']): number => items.reduce((sum, item) => sum + item.rows, 0);

/** The techniques of a position by category: the A-game first, then the deck's own order. */
function blocksOf(view: GraphView, positionId: string): Block[] {
  const byTone = new Map<CategoryTone, GraphNodeInfo[]>();
  for (const id of view.nodes.get(positionId)?.children ?? []) {
    const info = view.nodes.get(id);
    if (info === undefined) continue;
    const tone = categoryTone(info.type);
    byTone.set(tone, [...(byTone.get(tone) ?? []), info]);
  }
  return [...byTone].map(([tone, infos]): Block => {
    const items = [...infos]
      .sort((a, b) => Number(b.priority === 1) - Number(a.priority === 1))
      .map((info) => {
        const star = info.priority === 1 ? STRIP_TEXT.star : 0;
        const { lines, w } = wrapped(info.name, STRIP_TEXT.px, STRIP_TEXT.w, star);
        const to = destinationOf(view, info);
        const name = to === null ? '' : (positionLabels(view).get(to) ?? to);
        const { arrow, toPx } = STRIP_TEXT;
        const leads = wrapped(name, toPx, STRIP_TEXT.w - arrow);
        return {
          id: info.id,
          rows: ROW.one + (lines - 1 + Math.max(0, leads.lines - 2)) * ROW.line,
          words: Math.max(w, to === null ? 0 : arrow + leads.w),
        };
      });
    return {
      tone,
      items,
      runsOn: infos.some((info) => destinationOf(view, info) !== null),
      height: heightOf(items),
    };
  });
}

type Column = readonly Block[];

const columnHeight = (column: Column): number =>
  column.reduce((sum, block) => sum + block.height, 0) + BETWEEN * Math.max(0, column.length - 1);

/** The lines that end in the column come first: none has to pass them. */
const inColumn = (blocks: Column): Column =>
  [...blocks].sort(
    (a, b) =>
      Number(a.runsOn) - Number(b.runsOn) ||
      TONE_ORDER[a.tone] - TONE_ORDER[b.tone] ||
      b.height - a.height,
  );

/** Steps of `GRID` from the station's centre line to the stops' columns (a lone column: on it). */
const columnSteps = (left: Column, right: Column): number =>
  right.length === 0 && left.length === 1
    ? 0
    : Math.max(2, Math.ceil((left.length + Math.max(1, right.length) - 1) / 2));

/**
 * The two columns: every way to share the categories out, whole or with ONE of
 * them split over both, and the shortest strip wins. A crossing, a split and a
 * wider strip each cost as much as some height: a short strip with one line
 * crossed is no better than a slightly longer clean one.
 */
function twoColumns(blocks: Column): { left: Column; right: Column } {
  let best = { left: blocks, right: [] as Column };
  let bestCost = Infinity;
  const weigh = (left: Column, right: Column, split: boolean): void => {
    const heights = [columnHeight(left), columnHeight(right)] as const;
    // In a column, each line that runs on crosses each of the others that do.
    const crossings = [left, right].reduce((sum, column) => {
      const on = column.filter((block) => block.runsOn).length;
      return sum + (on * (on - 1)) / 2;
    }, 0);
    const cost =
      Math.max(...heights) +
      (heights[0] < heights[1] ? 1 : 0) + // the longer column on the left
      crossings * 40 +
      (split ? 60 : 0) +
      Math.max(0, columnSteps(left, right) - 2) * 70;
    if (cost < bestCost) {
      bestCost = cost;
      best = { left, right };
    }
  };
  const share = (rest: Column, extra: { left: Column; right: Column }, split: boolean): void => {
    for (let mask = 0; mask < 2 ** rest.length; mask += 1) {
      weigh(
        [...extra.left, ...rest.filter((_, i) => (mask & (1 << i)) === 0)],
        [...extra.right, ...rest.filter((_, i) => (mask & (1 << i)) !== 0)],
        split,
      );
    }
  };
  share(blocks, { left: [], right: [] }, false);
  blocks.forEach((block, at) => {
    const rest = blocks.filter((_, i) => i !== at);
    for (let n = 1; n < block.items.length; n += 1) {
      const part = (items: Block['items']): Block => ({ ...block, items, height: heightOf(items) });
      share(
        rest,
        { left: [part(block.items.slice(0, n))], right: [part(block.items.slice(n))] },
        true,
      );
    }
  });
  return { left: inColumn(best.left), right: inColumn(best.right) };
}

function makeStrip(view: GraphView, positionId: string): Strip {
  const blocks = blocksOf(view, positionId);
  if (blocks.length === 0) return EMPTY;
  const { left, right } = twoColumns(blocks);
  const steps = columnSteps(left, right);
  // The lines of a very wide strip need more room to spread under the station.
  const start = FIRST + Math.max(0, steps - 3) * GRID - ROW.one / 2;
  const bottom =
    Math.ceil((start + Math.max(columnHeight(left), columnHeight(right)) + 18) / GRID) * GRID;
  const lanes = [...left.map((_, k) => k - steps), ...right.map((_, k) => steps - k)].sort(
    (a, b) => a - b,
  );
  /** Where the line of a lane leaves the station: straight above it, or closer in. */
  const startOf = (lane: number): number =>
    steps < 3
      ? lane * GRID
      : START.out * ((2 * lanes.indexOf(lane)) / Math.max(1, lanes.length - 1) - 1);

  const stops = new Map<string, StripStop>();
  const tracks: StripTrack[] = [];
  for (const [side, column] of [
    [steps === 0 ? 1 : -1, left],
    [1, right],
  ] as const) {
    const main = side * steps * GRID;
    let top = start;
    const ends: { first: number; last: number }[] = [];
    for (const block of column) {
      const ys = block.items.map(({ id, rows }) => {
        const y = top + rows / 2;
        const row: Rect = {
          x: main - (side === 1 ? REACH.inner : REACH.outer),
          y: top,
          w: REACH.inner + REACH.outer,
          h: rows,
        };
        const track = tracks.length + ends.length;
        stops.set(id, { index: stops.size, side, x: main, y, row, tone: block.tone, track });
        top += rows;
        return y;
      });
      top += BETWEEN;
      ends.push({ first: ys[0] ?? 0, last: ys.at(-1) ?? 0 });
    }
    column.forEach((block, k) => {
      const { first = 0, last = 0 } = ends[k] ?? {};
      const lane = side * (steps - k);
      const from = startOf(lane);
      const points: XY[] = [{ x: from, y: 0 }];
      if (from !== lane * GRID) {
        const spread = Math.abs(lane * GRID - from);
        points.push({ x: from, y: START.y }, { x: lane * GRID, y: START.y + spread });
      }
      if (k > 0) {
        points.push({ x: lane * GRID, y: first - TURN - k * GRID }, { x: main, y: first - TURN });
      }
      let x = main;
      if (block.runsOn) {
        // It makes way for each category that comes into the column after it.
        for (const { last: passed } of ends.slice(k, -1)) {
          const aside = x - side * GRID;
          points.push({ x, y: passed + TURN }, { x: aside, y: passed + TURN + GRID });
          x = aside;
        }
        points.push({ x, y: bottom });
      } else points.push({ x: main, y: last });
      tracks.push({
        tone: block.tone,
        points,
        exit: block.runsOn ? x : null,
        stops: block.items.map((item) => item.id),
      });
    });
  }
  const wordsTo = (side: -1 | 1): number => {
    const column = side === -1 ? (steps === 0 ? [] : left) : steps === 0 ? left : right;
    const words = column.flatMap((block) => block.items.map((item) => STRIP_TEXT.gap + item.words));
    return steps * GRID + Math.max(REACH.inner, ...words);
  };
  return {
    half: steps * GRID + REACH.outer + 4,
    reach: { l: wordsTo(-1), r: wordsTo(1) },
    core: steps * GRID,
    bottom,
    stops,
    order: [...stops.keys()],
    tracks,
  };
}

const strips = new WeakMap<GraphView, Map<string, Strip>>();

/** The strip of a position (computed once per view). */
export function stripOf(view: GraphView, positionId: string): Strip {
  let byId = strips.get(view);
  if (byId === undefined) {
    byId = new Map();
    strips.set(view, byId);
  }
  let strip = byId.get(positionId);
  if (strip === undefined) {
    strip = makeStrip(view, positionId);
    byId.set(positionId, strip);
  }
  return strip;
}

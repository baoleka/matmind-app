/**
 * The map's lines (SPEC §7): from station to station, straight or at 45°,
 * around everything else. PURE, and free of any import of the app: it runs in
 * a worker (lines.worker.ts).
 *
 * Every line follows the lattice (`GRID`), whose step is also the room two
 * parallel lines need. So lines that run together are simply on neighbouring
 * rows, and nothing has to push them apart afterwards.
 *
 * One line at a time, the shortest first, by A* over (lattice point, heading):
 * length, plus a price for every turn, for crossing another line, for brushing
 * past a station and for going through a name. Two lines of one category that
 * leave one station, or arrive at one, share their track as far as they can:
 * that is how a line branches. Any other line's track is out of bounds in
 * practice. Then every line is taken up and laid again with all the others in
 * place, once per extra pass.
 */
import type { Rect, XY } from '../geometry';
import { GRID, STATION } from '../layout/grid';

export interface Station extends XY {
  id: string;
}

/** One line: every technique of one category that leads from `a` to `b`. */
export interface Link {
  id: string;
  a: string;
  b: string;
  tone: string;
  /** Where it leaves an open strip, heading down; from the station itself otherwise. */
  from?: XY;
}

export interface Line extends Link {
  /** The ends and the turns, on the lattice; the ends are under the stations. */
  points: readonly XY[];
}

export interface RouteInput {
  stations: readonly Station[];
  links: readonly Link[];
  /** How many times every line is laid. */
  passes: number;
  /** Open strips: no line goes through one. */
  strips?: readonly Rect[];
  /** Lines already drawn: crossed like any other, never moved. */
  fixed?: readonly Line[];
  /** Names: a line goes around one when that costs little. */
  names?: readonly Rect[];
  /** Where the lines of `links` run now, to start from. */
  now?: readonly Line[];
}

/** Headings, clockwise from east; odd ones are the diagonals. */
const DX = [1, 1, 0, -1, -1, -1, 0, 1] as const;
const DY = [0, 1, 1, 1, 0, -1, -1, -1] as const;
const SOUTH = 2;
/** Half turns apart, in steps of 45°. */
const between = (p: number, q: number): number => {
  const turn = Math.abs(p - q);
  return turn > 4 ? 8 - turn : turn;
};

/** Prices, in lattice steps. */
const COST = {
  /** A turn of 0, 45 or 90 degrees; sharper ones do not exist. */
  turn: [0, 2.2, 7],
  /** Each step on a track shared with a line of the same category and the same end. */
  shared: 0.4,
  /** Each step on any other line's track. */
  over: 14,
  cross: 1.6,
  /** Crossing a line exactly where it turns: which way each one goes is unclear. */
  crossTurn: 1.6,
  /** A step along a station's edge. */
  near: 1.2,
  /** A step through a name. */
  name: 3.5,
  /** A step under another station or an open strip: only where there is no way round. */
  under: 12,
  /** Leaving or reaching a station one step off its centre. */
  offCentre: 0.3,
  /** Leaving a station at 45°. */
  aslant: 0.4,
} as const;

/** Free lattice steps around the stations, for the lines that go round them all. */
const MARGIN = 4;

/** A point that is no station's. */
const FREE = -1;

/** A binary heap of (cost, state). */
class Queue {
  private costs: number[] = [];
  private states: number[] = [];
  /** The cost of the state last popped. */
  lastCost = 0;
  get size(): number {
    return this.costs.length;
  }
  clear(): void {
    this.costs.length = 0;
    this.states.length = 0;
  }
  push(cost: number, state: number): void {
    const { costs, states } = this;
    let i = costs.length;
    costs.push(cost);
    states.push(state);
    while (i > 0) {
      const up = (i - 1) >> 1;
      const other = costs[up] ?? 0;
      if (other <= cost) break;
      costs[i] = other;
      states[i] = states[up] ?? 0;
      i = up;
    }
    costs[i] = cost;
    states[i] = state;
  }
  pop(): number {
    const { costs, states } = this;
    const top = states[0] ?? 0;
    this.lastCost = costs[0] ?? 0;
    const cost = costs.pop() ?? 0;
    const state = states.pop() ?? 0;
    const n = costs.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let down = 2 * i + 1;
        if (down >= n) break;
        if (down + 1 < n && (costs[down + 1] ?? 0) < (costs[down] ?? 0)) down += 1;
        const other = costs[down] ?? 0;
        if (other >= cost) break;
        costs[i] = other;
        states[i] = states[down] ?? 0;
        i = down;
      }
      costs[i] = cost;
      states[i] = state;
    }
    return top;
  }
}

/** A laid line: the lattice points it goes through. */
type Track = readonly number[];

const sameEnds = (a: Link, b: Link): boolean => a.tone === b.tone && (a.a === b.a || a.b === b.b);

export function routeLines(input: RouteInput): Line[] {
  const { stations, links, passes, strips = [], fixed = [], names = [], now = [] } = input;
  if (stations.length === 0 || links.length === 0) return [];

  // ── The lattice ──
  const boxes = [
    ...stations.map((s) => ({ x: s.x, y: s.y, w: 0, h: 0 })),
    ...strips,
    ...fixed.flatMap((line) => line.points.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 }))),
  ];
  const west = Math.floor(Math.min(...boxes.map((b) => b.x)) / GRID) - MARGIN;
  const north = Math.floor(Math.min(...boxes.map((b) => b.y)) / GRID) - MARGIN;
  const W = Math.ceil(Math.max(...boxes.map((b) => b.x + b.w)) / GRID) + MARGIN - west + 1;
  const H = Math.ceil(Math.max(...boxes.map((b) => b.y + b.h)) / GRID) + MARGIN - north + 1;
  const N = W * H;
  const colOf = (p: XY): number => Math.round(p.x / GRID) - west;
  const rowOf = (p: XY): number => Math.round(p.y / GRID) - north;
  const cellAt = (p: XY): number => rowOf(p) * W + colOf(p);
  const pointAt = (cell: number): XY => ({
    x: ((cell % W) + west) * GRID,
    y: (Math.floor(cell / W) + north) * GRID,
  });
  const STEP = DX.map((dx, d) => dx + (DY[d] ?? 0) * W);

  /** Whose station covers a point. */
  const ground = new Int16Array(N).fill(FREE);
  /** The price of being at a point (a line's own stations are free to it). */
  const price = new Float32Array(N);
  const each = (box: Rect, visit: (cell: number) => void): void => {
    const x0 = Math.max(0, Math.ceil(box.x / GRID) - west);
    const x1 = Math.min(W - 1, Math.floor((box.x + box.w) / GRID) - west);
    const y0 = Math.max(0, Math.ceil(box.y / GRID) - north);
    const y1 = Math.min(H - 1, Math.floor((box.y + box.h) / GRID) - north);
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) visit(y * W + x);
  };
  const around = (s: XY, w: number, h: number): Rect => ({
    x: s.x - w,
    y: s.y - h,
    w: 2 * w,
    h: 2 * h,
  });
  const ask = (box: Rect, cost: number): void =>
    each(box, (cell) => (price[cell] = Math.max(price[cell] ?? 0, cost)));
  for (const name of names) ask(name, COST.name);
  for (const strip of strips) ask(strip, COST.under);
  const index = new Map(stations.map((s, k) => [s.id, k] as const));
  stations.forEach((s, k) => {
    ask(around(s, STATION.halfW + GRID, STATION.halfH + GRID), COST.near);
    const box = around(s, STATION.halfW, STATION.halfH);
    ask(box, COST.under);
    each(box, (cell) => (ground[cell] = k));
  });
  // Where two stations overlap, each keeps its own middle.
  stations.forEach((s, k) => each(around(s, GRID, 0), (cell) => (ground[cell] = k)));

  // ── The lines laid so far ──
  /** Every line there is: `links` first, then `fixed`. */
  const known: readonly Link[] = [...links, ...fixed];
  const tracks: (Track | undefined)[] = known.map(() => undefined);
  /** How many lines run on a step of the lattice, go through a point, and turn there. */
  const counts = () => ({
    step: new Uint8Array(N * 4),
    through: new Uint8Array(N),
    turning: new Uint8Array(N),
  });
  const all = counts();
  /** The same for the lines that the one being laid may share its track with. */
  const mates = counts();
  const stepKey = (cell: number, d: number): number =>
    d < 4 ? cell * 4 + d : (cell + (STEP[d] ?? 0)) * 4 + d - 4;
  const headingOf = (from: number, to: number): number => STEP.indexOf(to - from);
  const count = (track: Track, on: ReturnType<typeof counts>, by: 1 | -1): void =>
    track.forEach((cell, k) => {
      on.through[cell] = (on.through[cell] ?? 0) + by;
      const next = track[k + 1];
      if (next === undefined) return;
      const d = headingOf(cell, next);
      const key = stepKey(cell, d);
      on.step[key] = (on.step[key] ?? 0) + by;
      const prev = track[k - 1];
      if (prev !== undefined && headingOf(prev, cell) !== d) {
        on.turning[cell] = (on.turning[cell] ?? 0) + by;
      }
    });
  const lay = (line: number, track: Track | undefined): void => {
    const before = tracks[line];
    if (before !== undefined) count(before, all, -1);
    if (track !== undefined) count(track, all, 1);
    tracks[line] = track;
  };
  const trackOf = (points: readonly XY[]): Track => {
    const cells: number[] = [];
    points.forEach((p, i) => {
      const prev = points[i - 1] ?? p;
      const steps = Math.round(Math.max(Math.abs(p.x - prev.x), Math.abs(p.y - prev.y)) / GRID);
      if (i === 0) cells.push(cellAt(p));
      for (let k = 1; k <= steps; k += 1) {
        cells.push(
          cellAt({
            x: prev.x + ((p.x - prev.x) * k) / steps,
            y: prev.y + ((p.y - prev.y) * k) / steps,
          }),
        );
      }
    });
    return cells;
  };
  fixed.forEach((line, k) => lay(links.length + k, trackOf(line.points)));
  links.forEach((link, i) => {
    const before = now.find((line) => line.id === link.id);
    if (before !== undefined) lay(i, trackOf(before.points));
  });

  // ── One line ──
  const rest = new Float32Array(N);
  const settled = new Uint32Array(N);
  const best = new Float32Array(N * 8);
  const cameFrom = new Int32Array(N * 8);
  const seen = new Uint32Array(N * 8);
  let run = 0;
  const queue = new Queue();

  /**
   * The fewest steps of 45° a line must turn to get from heading `d` to a
   * station `col`, `row` away: the two headings either side of it, at least.
   */
  const turns = new Uint8Array((2 * W + 1) * (2 * H + 1) * 8).fill(255);
  const turnsTo = (col: number, row: number, d: number): number => {
    const key = ((row + H) * (2 * W + 1) + col + W) * 8 + d;
    const known = turns[key] ?? 255;
    if (known !== 255) return known;
    let fewest = 8;
    for (const x of [col - 1, col, col + 1]) {
      if (x === 0 && row === 0) fewest = 0;
      else {
        const eighth = (Math.atan2(row, x) / Math.PI) * 4;
        const low = (Math.floor(eighth + 1e-9) + 8) % 8;
        const high = (Math.ceil(eighth - 1e-9) + 8) % 8;
        const need =
          low === high ? between(d, low) : Math.min(between(d, low), between(d, high)) + 1;
        fewest = Math.min(fewest, need);
      }
    }
    turns[key] = fewest;
    return fewest;
  };

  const find = (link: Link, mayShare: boolean): Track | undefined => {
    const ka = index.get(link.a);
    const kb = index.get(link.b);
    const a = stations[ka ?? -1];
    const b = stations[kb ?? -1];
    if (a === undefined || b === undefined) return undefined;
    run += 1;
    const ay = rowOf(a);
    const bx = colOf(b);
    const by = rowOf(b);
    const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H;
    /** The price of one step, the turn before it aside; Infinity where none may go. */
    const stepCost = (cell: number, d: number): number => {
      const next = cell + (STEP[d] ?? 0);
      const of = ground[next] ?? FREE;
      const own = of === kb || (of === ka && link.from === undefined);
      // Along its own station's top or bottom edge, a line would stick out of it.
      if (own && d % 4 === 0 && ground[cell] === of) {
        if (Math.floor(next / W) !== (of === ka ? ay : by)) return Infinity;
      }
      const key = stepKey(cell, d);
      let cost = d % 2 === 1 ? Math.SQRT2 : 1;
      const shared = mates.step[key] ?? 0;
      if ((all.step[key] ?? 0) > shared) cost += COST.over;
      else if (shared > 0) cost *= COST.shared;
      if (!own) {
        cost += price[next] ?? 0;
        if ((all.through[next] ?? 0) > (mates.through[next] ?? 0)) cost += COST.cross;
        if ((all.turning[next] ?? 0) > (mates.turning[next] ?? 0)) cost += COST.crossTurn;
      }
      if (d % 2 === 1) {
        // The other diagonal of the same square of the lattice.
        const other = stepKey(cell + (DX[d] ?? 0), d ^ 2);
        if ((all.step[other] ?? 0) > (mates.step[other] ?? 0)) cost += COST.cross;
      }
      return cost;
    };

    const start = cellAt(link.from ?? a);
    /** Steps to `b` with nothing in the way, as a line may go. */
    const stepsFrom = (cell: number): number => {
      const dx = Math.max(0, Math.abs(bx - (cell % W)) - 1);
      const dy = Math.abs(by - Math.floor(cell / W));
      return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
    };
    // What is left to pay from a point, turns aside, is at least the steps that
    // are left: unless there is track to share, at less than half the price.
    // Then, for a long line, it is worked out, backwards from `b` as far as
    // `a`: the search below hardly strays with it, and would go everywhere
    // without.
    queue.clear();
    const cheapest = mayShare ? COST.shared : 1;
    const workOut = mayShare && stepsFrom(start) > 10;
    let floor = 0;
    if (workOut) {
      const settle = (cell: number, cost: number): void => {
        if (settled[cell] === run && cost >= (rest[cell] ?? 0) - 1e-5) return;
        settled[cell] = run;
        rest[cell] = cost;
        queue.push(cost, cell);
      };
      for (const off of [0, -1, 1]) settle(by * W + bx + off, Math.abs(off) * COST.offCentre);
      for (let cell = -1; queue.size > 0 && cell !== start;) {
        cell = queue.pop();
        floor = queue.lastCost;
        if (floor > (rest[cell] ?? 0) + 1e-3) continue;
        const x = cell % W;
        const y = Math.floor(cell / W);
        for (let d = 0; d < 8; d += 1) {
          if (!inside(x - (DX[d] ?? 0), y - (DY[d] ?? 0))) continue;
          const before = cell - (STEP[d] ?? 0);
          settle(before, floor + stepCost(before, d));
        }
      }
      queue.clear();
    }
    /** Never more than what is left to pay. */
    const ahead = (cell: number, d: number): number =>
      (!workOut
        ? stepsFrom(cell) * cheapest
        : settled[cell] === run
          ? Math.min(floor, rest[cell] ?? 0)
          : floor) +
      turnsTo(bx - (cell % W), by - Math.floor(cell / W), d) * COST.turn[1];

    const reach = (cell: number, d: number, cost: number, from: number): void => {
      const state = cell * 8 + d;
      if (seen[state] === run && cost >= (best[state] ?? 0) - 1e-5) return;
      seen[state] = run;
      best[state] = cost;
      cameFrom[state] = from;
      queue.push(cost + ahead(cell, d), state);
    };
    if (link.from !== undefined) reach(start, SOUTH, 0, -1);
    else {
      for (const off of [0, -1, 1]) {
        for (let d = 0; d < 8; d += 1) {
          reach(start + off, d, Math.abs(off) * COST.offCentre + (d % 2) * COST.aslant, -1);
        }
      }
    }
    while (queue.size > 0) {
      const state = queue.pop();
      const cell = state >> 3;
      const d = state & 7;
      const cost = best[state] ?? 0;
      // Reached cheaper since it was queued.
      if (queue.lastCost > cost + ahead(cell, d) + 1e-3) continue;
      const x = cell % W;
      const y = Math.floor(cell / W);
      if (y === by && Math.abs(x - bx) <= 1) {
        const track: number[] = [];
        for (let s = state; s !== -1; s = cameFrom[s] ?? -1) track.push(s >> 3);
        return track.reverse();
      }
      // Out of a strip, one step straight down: its turn is below the names.
      const bend = link.from !== undefined && cell === start ? 0 : 2;
      for (let turn = -bend; turn <= bend; turn += 1) {
        const nd = (d + turn + 8) % 8;
        if (!inside(x + (DX[nd] ?? 0), y + (DY[nd] ?? 0))) continue;
        const step = stepCost(cell, nd);
        if (step === Infinity) continue;
        reach(cell + (STEP[nd] ?? 0), nd, cost + step + (COST.turn[Math.abs(turn)] ?? 0), state);
      }
    }
    return undefined;
  };

  // ── All of them ──
  /** The shortest first, each with the lines that may share its track. */
  const order = links
    .map((link, i) => {
      const a = stations[index.get(link.a) ?? -1];
      const b = stations[index.get(link.b) ?? -1];
      return {
        link,
        i,
        far: a === undefined || b === undefined ? 0 : Math.hypot(a.x - b.x, a.y - b.y),
        sharing: known.flatMap((other, k) => (other !== link && sameEnds(other, link) ? [k] : [])),
      };
    })
    .sort((p, q) => p.far - q.far || (p.link.id < q.link.id ? -1 : 1));
  for (let pass = 0; pass < passes; pass += 1) {
    for (const { link, i, sharing } of order) {
      const before = tracks[i];
      lay(i, undefined);
      const shared = sharing.flatMap((k) => (tracks[k] === undefined ? [] : [tracks[k]]));
      for (const track of shared) count(track, mates, 1);
      const track = find(link, shared.length > 0);
      for (const track of shared) count(track, mates, -1);
      lay(i, track ?? before);
    }
  }
  return links.flatMap((link, i): Line[] => {
    const track = tracks[i];
    if (track === undefined) return [];
    const ends = track.filter((cell, k) => {
      const prev = track[k - 1];
      const next = track[k + 1];
      return prev === undefined || next === undefined || cell - prev !== next - cell;
    });
    return [{ ...link, points: ends.map(pointAt) }];
  });
}

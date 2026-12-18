/**
 * Where the map is drawn (SPEC §7, layout/drawn.ts): the closed map on its
 * lattice, and the folds that make room for what is open. The saved
 * arrangement is only ever read. Checked on the seed's own map on every screen,
 * and on arrangements no one would make, because any hand may.
 */
import { describe, expect, it } from 'vitest';
import type { Rect, XY } from '../src/app/screens/graph/geometry';
import {
  closedMap,
  drawnOf,
  foldLine,
  foldPoint,
  foldsFor,
  mixFolds,
  savedAt,
  stretchFor,
  unfoldPoint,
  type DrawnMap,
  type Fold,
} from '../src/app/screens/graph/layout/drawn';
import { GRID, STATION, onGrid } from '../src/app/screens/graph/layout/grid';
import { stripOf } from '../src/app/screens/graph/layout/strip';
import { seedView } from './helpers/graphHarness';
import {
  SCREENS,
  distanceTo,
  firstLayout,
  isMapLine,
  landedOn,
  meetings,
  segmentsOf,
  sharedArea,
  type Screen,
} from './helpers/mapFixture';

const view = seedView();
const LAYOUT = firstLayout(view);
const OPENABLE = view.positionIds.filter((id) => stripOf(view, id).bottom > 0);
const onLattice = (p: XY): boolean => p.x % GRID === 0 && p.y % GRID === 0;

/** The same numbers on every run. */
function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

const stationBox = (p: XY): Rect => ({
  x: p.x - STATION.halfW,
  y: p.y - STATION.halfH,
  w: 2 * STATION.halfW,
  h: 2 * STATION.halfH,
});

/** Nothing stands under an open strip: no station, no other strip. */
function expectRoom(drawn: DrawnMap, open: readonly string[], name: string): void {
  const boxes = open.flatMap((id) => {
    const p = drawn.at.get(id);
    const strip = stripOf(view, id);
    return p === undefined || strip.bottom === 0
      ? []
      : [
          {
            id,
            box: {
              x: p.x - strip.half,
              y: p.y + STATION.halfH,
              w: 2 * strip.half,
              h: strip.bottom - STATION.halfH,
            },
          },
        ];
  });
  boxes.forEach(({ id, box }, i) => {
    for (const [other, p] of drawn.at) {
      if (other === id) continue;
      expect(sharedArea(box, stationBox(p)), `${name}: ${other} under ${id}'s strip`).toBe(0);
    }
    for (const next of boxes.slice(i + 1)) {
      expect(sharedArea(box, next.box), `${name}: ${id} and ${next.id}`).toBe(0);
    }
  });
}

describe('the closed map', () => {
  it('puts every station on the lattice, none on another, and leaves the saved one alone', () => {
    const saved = JSON.stringify([...LAYOUT]);
    for (const [name, screen] of Object.entries(SCREENS)) {
      const { stretch = 1 } = landedOn(screen, LAYOUT);
      const map = closedMap(LAYOUT, stretch);
      expect([...map.keys()], name).toEqual([...LAYOUT.keys()]);
      for (const [id, p] of map) {
        const from = LAYOUT.get(id);
        expect(onLattice(p), `${name} ${id}`).toBe(true);
        expect(Math.abs(p.x - (from?.x ?? NaN)), id).toBeLessThanOrEqual(GRID / 2);
      }
      expect(new Set([...map.values()].map((p) => `${p.x},${p.y}`)).size, name).toBe(map.size);
    }
    expect(JSON.stringify([...LAYOUT])).toBe(saved);
  });

  it('two stations saved on one spot are still two stations', () => {
    const map = closedMap(
      new Map([
        ['a', { x: 3, y: 2 }],
        ['b', { x: 1, y: 4 }],
        ['c', { x: 0, y: 0 }],
      ]),
      1.5,
    );
    expect([...map.values()]).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: GRID },
      { x: 0, y: 2 * GRID },
    ]);
  });

  it('a number that is none never hangs it', () => {
    const bad = new Map([
      ['a', { x: NaN, y: NaN }],
      ['b', { x: NaN, y: NaN }],
      ['c', { x: Infinity, y: 0 }],
      ['d', { x: Infinity, y: 0 }],
    ]);
    expect(closedMap(bad, 1).size).toBe(4);
    expect(closedMap(LAYOUT, NaN).size).toBe(LAYOUT.size);
  });
});

describe('how much a tall screen stretches it', () => {
  const extent = (values: readonly number[]): number => Math.max(...values) - Math.min(...values);

  it('until it fills the screen, never flatter than saved and never more than 2.2 times', () => {
    const points = [...LAYOUT.values()];
    const w = extent(points.map((p) => p.x)) + 2 * STATION.halfW;
    const h = extent(points.map((p) => p.y)) + 2 * STATION.halfH;
    const fills = h / w;
    expect(stretchFor(LAYOUT, fills / 2)).toBe(1);
    expect(stretchFor(LAYOUT, fills * 1.5)).toBeCloseTo(1.5, 6);
    expect(stretchFor(LAYOUT, fills * 10)).toBe(2.2);
    // A phone upright is taller than the saved map, a desktop is not.
    expect(landedOn(SCREENS.phone, LAYOUT).stretch).toBeGreaterThan(1);
    expect(landedOn(SCREENS.desktop, LAYOUT).stretch).toBe(1);
  });

  it('one station or none has nothing to stretch', () => {
    expect(stretchFor(new Map(), 3)).toBe(1);
    expect(stretchFor(new Map([['a', { x: 0, y: 0 }]]), 3)).toBe(1);
  });
});

describe('opening a position makes room for its strip', () => {
  const screens = Object.entries(SCREENS);
  const drawnOn = (screen: Screen, open: readonly string[]): DrawnMap => {
    const { layout, stretch = 1 } = landedOn(screen, LAYOUT);
    return drawnOf(view, { layout, stretch, expanded: new Set(open) });
  };

  it.each(screens)('%s: each position alone, any two, and all of them', (name, screen) => {
    for (const id of OPENABLE) expectRoom(drawnOn(screen, [id]), [id], `${name} ${id}`);
    OPENABLE.forEach((a, i) => {
      for (const b of OPENABLE.slice(i + 1)) {
        expectRoom(drawnOn(screen, [a, b]), [a, b], `${name} ${a} + ${b}`);
      }
    });
    expectRoom(drawnOn(screen, OPENABLE), OPENABLE, `${name} all`);
  });

  it('whatever the hand made of the map', () => {
    const next = random(7);
    for (let run = 0; run < 300; run += 1) {
      // Crowded on purpose: half of them in a box two strips wide.
      const span = run % 2 === 0 ? 900 : 2600;
      const layout = new Map(
        view.positionIds.map((id) => [id, { x: next() * span, y: next() * span }] as const),
      );
      const open = OPENABLE.filter(() => next() < 0.4);
      const drawn = drawnOf(view, { layout, stretch: 1 + next(), expanded: new Set(open) });
      expectRoom(drawn, open, `run ${run}`);
      for (const p of drawn.at.values()) expect(onLattice(p), `run ${run}`).toBe(true);
    }
  });

  it('what is above it, and on its row, stays: only what is under goes down', () => {
    let moved = 0;
    for (const id of OPENABLE) {
      const { closed, at, folds } = drawnOn(SCREENS.desktop, [id]);
      const row = closed.get(id)?.y ?? NaN;
      const by = folds.reduce((sum, fold) => sum + fold.by, 0);
      moved += by;
      for (const [other, p] of closed) {
        const down = p.y > row ? by : 0;
        expect(at.get(other), `${id} open, ${other}`).toEqual({ x: p.x, y: p.y + down });
      }
    }
    expect(moved).toBeGreaterThan(0);
  });

  it('a tall phone has room for any one of them already: opening it moves nothing', () => {
    for (const id of OPENABLE) expect(drawnOn(SCREENS.phone, [id]).folds, id).toEqual([]);
  });

  it('and gives it back: closed again, nothing has moved', () => {
    const { closed, at, folds } = drawnOn(SCREENS.desktop, []);
    expect(folds).toHaveLength(0);
    expect(at).toBe(closed);
  });

  it('no more than it needs: an open strip with nothing under it moves nothing', () => {
    const alone = new Map([
      ['a', { x: 0, y: 0 }],
      ['b', { x: 0, y: -240 }],
      ['c', { x: 900, y: 240 }],
    ]);
    const room = { half: 200, bottom: 312 };
    expect(foldsFor(alone, new Map([['a', room]]))).toEqual([]);
    // Two lattice rows are left between its foot and the station that was there.
    const under = new Map([...alone, ['d', { x: 24, y: 120 }] as const]);
    const folds = foldsFor(under, new Map([['a', room]]));
    expect(folds).toEqual([{ key: 'y:12', axis: 'y', at: 12, by: 288 }]);
    expect(foldPoint({ x: 24, y: 120 }, folds).y - room.bottom).toBe(4 * GRID);
  });

  it('two open side by side move apart, and share one cut under their row', () => {
    const row = new Map([
      ['a', { x: 0, y: 0 }],
      ['b', { x: 240, y: 0 }],
      ['c', { x: 120, y: 96 }],
    ]);
    const folds = foldsFor(
      row,
      new Map([
        ['a', { half: 200, bottom: 312 }],
        ['b', { half: 200, bottom: 480 }],
      ]),
    );
    expect(folds.map((fold) => fold.axis).sort()).toEqual(['x', 'y']);
    const a = foldPoint({ x: 0, y: 0 }, folds);
    const b = foldPoint({ x: 240, y: 0 }, folds);
    expect(b.x - a.x).toBeGreaterThanOrEqual(2 * 200 + GRID);
    expect(foldPoint({ x: 120, y: 96 }, folds).y).toBe(480 + 4 * GRID);
  });
});

/** Cuts both ways, two of them one step apart. */
const FOLDS: readonly Fold[] = [
  { key: 'y:12', axis: 'y', at: 12, by: 240 },
  { key: 'y:36', axis: 'y', at: 36, by: 96 },
  { key: 'x:60', axis: 'x', at: 60, by: 168 },
];

describe('through the folds and back', () => {
  it('a point of the closed map comes back to itself', () => {
    for (let x = -240; x <= 240; x += GRID) {
      for (let y = -240; y <= 240; y += GRID) {
        const p = { x, y };
        expect(unfoldPoint(foldPoint(p, FOLDS), FOLDS)).toEqual(p);
      }
    }
  });

  it('a drop inside an opened gap is at its cut', () => {
    expect(unfoldPoint({ x: 0, y: 100 }, FOLDS)).toEqual({ x: 0, y: 12 });
    expect(unfoldPoint({ x: 150, y: 0 }, FOLDS)).toEqual({ x: 60, y: 0 });
    expect(unfoldPoint({ x: 0, y: 24 + 240 + 50 }, FOLDS)).toEqual({ x: 0, y: 36 });
  });

  it('part of the way: from one set of folds to another, each cut by itself', () => {
    const [first, second, third] = FOLDS;
    if (first === undefined || second === undefined || third === undefined) throw new Error('!');
    const from = [first, second];
    const to = [{ ...first, by: 480 }, third];
    const by = (t: number) => mixFolds(from, to, t).map((fold) => [fold.key, fold.by]);
    expect(by(0)).toEqual([
      ['y:12', 240],
      ['y:36', 96],
      ['x:60', 0],
    ]);
    expect(by(0.5)).toEqual([
      ['y:12', 360],
      ['y:36', 48],
      ['x:60', 84],
    ]);
    expect(by(1)).toEqual([
      ['y:12', 480],
      ['y:36', 0],
      ['x:60', 168],
    ]);
  });
});

describe('a line through the folds', () => {
  /** Every way a line of the lattice may run, across all the cuts. */
  const HEADINGS = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1],
  ] as const;
  const through = (x: number, y: number, dx: number, dy: number): XY[] => [
    { x: x - 6 * GRID * dx, y: y - 6 * GRID * dy },
    { x, y },
    { x: x + 6 * GRID * dx, y: y + 6 * GRID * dy },
  ];
  const opened = (t: number): Fold[] => mixFolds([], FOLDS, t);

  it('stays straight or at 45°, joins its two ends, and keeps its number of points', () => {
    for (const [dx, dy] of HEADINGS) {
      for (const x of [0, 48, 72]) {
        const points = through(x, 24, dx, dy);
        const full = foldLine(points, FOLDS).length;
        for (const t of [0, 0.2, 0.5, 1]) {
          const folds = opened(t);
          const line = foldLine(points, folds);
          expect(isMapLine(line), `${dx},${dy} at ${t}`).toBe(true);
          expect(line[0]).toEqual(foldPoint(points[0] as XY, folds));
          expect(line.at(-1)).toEqual(foldPoint(points[2] as XY, folds));
          expect(line).toHaveLength(full);
        }
        // Closed, it is where it was.
        for (const p of foldLine(points, opened(0)))
          expect(distanceTo(p, points)).toBeLessThan(1e-6);
      }
    }
  });

  it('lines beside each other never come to run one over the other', () => {
    for (const [dx, dy] of HEADINGS) {
      const a = foldLine(through(0, 24, dx, dy), FOLDS);
      for (const [ox, oy] of [
        [GRID, 0],
        [0, GRID],
        [GRID, GRID],
        [GRID, -GRID],
      ] as const) {
        // The same line moved along itself is the same track.
        if (Math.abs(ox * dy - oy * dx) < 1e-6) continue;
        const beside = through(ox, 24 + oy, dx, dy);
        expect(meetings(a, foldLine(beside, FOLDS)).along, `${dx},${dy} / ${ox},${oy}`).toBe(0);
        // Whichever way they run.
        expect(meetings(a, foldLine([...beside].reverse(), FOLDS)).along).toBe(0);
      }
    }
  });

  it('is the same line drawn the other way round', () => {
    for (const [dx, dy] of HEADINGS) {
      const points = through(0, 24, dx, dy);
      const there = foldLine(points, FOLDS);
      const back = foldLine([...points].reverse(), FOLDS);
      const length = (line: readonly XY[]): number =>
        segmentsOf(line).reduce((sum, [a, b]) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0);
      expect(meetings(there, back).along).toBeCloseTo(length(there), 3);
      expect(length(back)).toBeCloseTo(length(there), 6);
    }
  });
});

describe('where a drop is saved', () => {
  it('it is drawn where it was let go, at any stretch, whatever is open', () => {
    const next = random(11);
    const { layout } = landedOn(SCREENS.phone, LAYOUT);
    for (let run = 0; run < 200; run += 1) {
      const stretch = 1 + next() * 1.2;
      const open = new Set(OPENABLE.filter(() => next() < 0.2));
      const id = view.positionIds[run % view.positionIds.length] ?? '';
      const ui = { layout, stretch, expanded: open };
      const drawn = drawnOf(view, ui);
      const p = { x: next() * 1500, y: next() * 1500 };
      const back = unfoldPoint(p, drawn.folds);
      const saved = savedAt(ui, drawn, id, p);
      const after = { x: onGrid(saved.x), y: onGrid(saved.y * stretch) };
      expect(after, `run ${run}`).toEqual({ x: onGrid(back.x), y: onGrid(back.y) });
    }
  });

  it('on another station’s row or column it takes that one’s own number: lined up on every screen', () => {
    const layout = new Map([
      ['a', { x: 100, y: 204 }],
      ['b', { x: 500, y: 500 }],
    ]);
    const ui = { layout, stretch: 1.7, expanded: new Set<string>() };
    const drawn = drawnOf(view, ui);
    const a = drawn.at.get('a') ?? { x: NaN, y: NaN };
    expect(savedAt(ui, drawn, 'b', { x: 480, y: a.y + 5 }).y).toBe(204);
    expect(savedAt(ui, drawn, 'b', { x: a.x - 7, y: 900 }).x).toBe(100);
    // Its own place is nobody else's.
    expect(savedAt(ui, drawn, 'a', { x: 700, y: 700 })).not.toMatchObject({ x: 100 });
  });
});

describe('one answer to "where is it drawn"', () => {
  it('is the same object for every reader until something changes', () => {
    const ui = { layout: LAYOUT, stretch: 1.5, expanded: new Set(['half_guard_top']) };
    const drawn = drawnOf(view, ui);
    expect(drawnOf(view, { ...ui })).toBe(drawn);
    expect(drawnOf(view, { ...ui, expanded: new Set() }).closed).toBe(drawn.closed);
    expect(drawnOf(view, { ...ui, stretch: 1.6 })).not.toBe(drawn);
    expect(drawnOf(view, { ...ui, layout: new Map(LAYOUT) })).not.toBe(drawn);
    // Another deck: other strips.
    expect(drawnOf(seedView(), ui)).not.toBe(drawn);
  });
});

/**
 * The map's lines and its names (SPEC §7): which lines there are
 * (lines/links.ts), where they run (lines/router.ts), which side of its station
 * each name is on (lines/placeNames.ts), both together (lines/plan.ts), the
 * path they are drawn with (lines/path.ts), and the station a tap beside it
 * means (lines/nearest.ts). What a worker makes in the app is made here by the
 * same pure functions, from the same asks (tests/helpers/mapFixture.ts).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Rect, XY } from '../src/app/screens/graph/geometry';
import { drawnOf, foldLine, type DrawnMap } from '../src/app/screens/graph/layout/drawn';
import { GRID, MIN_ZOOM, STATION } from '../src/app/screens/graph/layout/grid';
import { destinationOf, stripOf } from '../src/app/screens/graph/layout/strip';
import { textWidth } from '../src/app/screens/graph/layout/text';
import { linksOf, stripLinksOf } from '../src/app/screens/graph/lines/links';
import { nameBox, nameSize, type Place } from '../src/app/screens/graph/lines/names';
import { REACH_PX, stationNear } from '../src/app/screens/graph/lines/nearest';
import { bundlesOf, lengthOf, roundedPath } from '../src/app/screens/graph/lines/path';
import { badgeBox, placeCounts, placeNames } from '../src/app/screens/graph/lines/placeNames';
import { fitOf, planClosed, type Plan, type Stage } from '../src/app/screens/graph/lines/plan';
import { routeLines, type Line, type Link } from '../src/app/screens/graph/lines/router';
import { plateOf } from '../src/app/screens/graph/lines/useMapPlan';
import { categoryTone } from '../src/app/ui/category';
import { seedView } from './helpers/graphHarness';
import {
  SCREENS,
  deckOf,
  distanceTo,
  firstLayout,
  isMapLine,
  landedOn,
  meetings,
  plansOf,
  segmentsOf,
  sharedArea,
  type Screen,
} from './helpers/mapFixture';

const view = seedView();
const LAYOUT = firstLayout(view);
const OPENABLE = view.positionIds.filter((id) => stripOf(view, id).bottom > 0);

interface Drawn {
  screen: Screen;
  drawn: DrawnMap;
  stage: Stage;
  closed: Plan;
  open: Plan | null;
}

/** The seed's map on a screen with `open` open, and its plans. */
function mapOn(screen: Screen, open: readonly string[] = []): Drawn {
  const { layout, stretch = 1 } = landedOn(screen, LAYOUT);
  const ui = { layout, stretch, expanded: new Set(open) };
  return { screen, drawn: drawnOf(view, ui), ...plansOf(view, ui, screen) };
}

const at = (map: ReadonlyMap<string, XY>, id: string): XY => {
  const p = map.get(id);
  if (p === undefined) throw new Error(`no station ${id}`);
  return p;
};
const box = (p: XY, halfW: number, halfH: number): Rect => ({
  x: p.x - halfW,
  y: p.y - halfH,
  w: 2 * halfW,
  h: 2 * halfH,
});

/** How much of a line runs inside a box. */
function lengthIn(points: readonly XY[], of: Rect): number {
  const STEPS = 48;
  return segmentsOf(points).reduce((sum, [a, b]) => {
    const step = Math.hypot(b.x - a.x, b.y - a.y) / STEPS;
    for (let i = 0; i < STEPS; i += 1) {
      const t = (i + 0.5) / STEPS;
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      if (x > of.x && x < of.x + of.w && y > of.y && y < of.y + of.h) sum += step;
    }
    return sum;
  }, 0);
}

const mates = (p: Link, q: Link): boolean => p.tone === q.tone && (p.a === q.a || p.b === q.b);

describe('which lines there are', () => {
  it('one per position, destination and category, with every technique that takes it', () => {
    const links = linksOf(view);
    expect(new Set(links.map((link) => link.id)).size).toBe(links.length);
    const taken = links.flatMap((link) => link.techniques);
    const leading = [...view.nodes.values()].filter(
      (info) => info.kind === 'option' && destinationOf(view, info) !== null,
    );
    expect([...taken].sort()).toEqual(leading.map((info) => info.id).sort());
    for (const { id, a, b, tone, techniques, track } of links) {
      expect(id).toBe(`${a}|${b}|${tone}`);
      expect(track).toBeNull();
      expect(a).not.toBe(b);
      for (const technique of techniques) {
        const info = view.nodes.get(technique);
        expect(info?.parent).toBe(a);
        expect(info?.children[0]).toBe(b);
        expect(categoryTone(info?.type ?? '')).toBe(tone);
      }
    }
  });

  it('from an open strip: the same techniques, by the track they are on', () => {
    for (const id of view.positionIds) {
      const closed = linksOf(view).filter((link) => link.a === id);
      const open = stripLinksOf(view, id);
      const of = (links: typeof open): string[] => links.flatMap((link) => link.techniques).sort();
      expect(of(open), id).toEqual(of(closed));
      for (const link of open) {
        const track = stripOf(view, id).tracks[link.track ?? -1];
        expect(link.id).toBe(`${link.a}|${link.b}|${link.tone}|${link.track}`);
        expect(track?.exit, 'a line that runs on leaves its strip').not.toBeNull();
        for (const technique of link.techniques) expect(track?.stops).toContain(technique);
      }
    }
  });

  it('asked again, the same list', () => {
    expect(linksOf(view)).toBe(linksOf(view));
    expect(stripLinksOf(view, 'mount')).toBe(stripLinksOf(view, 'mount'));
  });
});

/** What any plan's lines must be. `fixed`: lines of another plan they must not run on. */
function expectGoodLines(lines: readonly Line[], map: DrawnMap, fixed: readonly Line[] = []): void {
  lines.forEach((line, i) => {
    const { id, a, b, from, points } = line;
    const start = points[0];
    const end = points.at(-1);
    expect(points.length, id).toBeGreaterThan(1);
    for (const p of points) {
      expect([p.x % GRID, p.y % GRID].map(Math.abs), `${id} is on the lattice`).toEqual([0, 0]);
    }
    expect(isMapLine(points), id).toBe(true);
    // From the station itself, or out of its strip; to the other's middle, a step aside at most.
    const near = (p: XY | undefined, station: XY): void => {
      expect(Math.abs((p?.x ?? Infinity) - station.x), id).toBeLessThanOrEqual(GRID);
      expect(p?.y, id).toBe(station.y);
    };
    if (from === undefined) near(start, at(map.at, a));
    else expect(start, id).toEqual(from);
    near(end, at(map.at, b));
    // No turn sharper than a right angle.
    const parts = segmentsOf(points);
    parts.forEach(([p, q], k) => {
      const after = parts[k + 1];
      if (after === undefined) return;
      const [, r] = after;
      const dot = (q.x - p.x) * (r.x - q.x) + (q.y - p.y) * (r.y - q.y);
      expect(dot, `${id} turns back`).toBeGreaterThanOrEqual(0);
    });
    // Around every other station, on its own track unless it is a branch.
    for (const [other, p] of map.at) {
      if (other === a || other === b) continue;
      expect(lengthIn(points, box(p, STATION.halfW, STATION.halfH)), `${id} under ${other}`).toBe(
        0,
      );
    }
    for (const other of [...lines.slice(i + 1), ...fixed]) {
      if (mates(line, other)) continue;
      expect(meetings(points, other.points).along, `${id} on ${other.id}`).toBe(0);
    }
  });
}

describe('where they run', () => {
  it.each(Object.entries(SCREENS))(
    '%s: straight or at 45°, around every station, never one on another',
    (_, screen) => {
      const { drawn, closed } = mapOn(screen);
      expect(closed.lines.map((line) => line.id).sort()).toEqual(
        linksOf(view)
          .map((link) => link.id)
          .sort(),
      );
      expectGoodLines(closed.lines, drawn);
    },
  );

  it.each(['phone', 'desktop'] as const)(
    '%s: an open strip is crossed by no line, and its own leave from its foot',
    (name) => {
      for (const id of OPENABLE) {
        const { drawn, closed, open } = mapOn(SCREENS[name], [id]);
        const links = stripLinksOf(view, id);
        if (links.length === 0) continue;
        const lines = open?.lines ?? [];
        expect(lines.map((line) => line.id).sort()).toEqual(links.map((link) => link.id).sort());
        // The other lines, as they are drawn around what is open.
        const rest = closed.lines
          .filter((line) => line.a !== id)
          .map((line) => ({ ...line, points: foldLine(line.points, drawn.folds) }));
        expectGoodLines(lines, drawn, rest);
        const strip = stripOf(view, id);
        const plate = plateOf(at(drawn.at, id), strip);
        for (const line of lines) {
          expect(lengthIn(line.points, plate), `${line.id} over its own strip`).toBe(0);
          const exits = strip.tracks.map((track) => track.exit);
          expect(exits).toContain((line.points[0]?.x ?? NaN) - at(drawn.at, id).x);
        }
        // The rest of the map keeps its own lines.
        expect(closed).toBe(mapOn(SCREENS[name]).closed);
      }
    },
    60_000,
  );

  it('two of one category that share an end share their track: a line that branches', () => {
    const stations = [
      { id: 'a', x: 0, y: 0 },
      { id: 'b', x: 0, y: 720 },
      { id: 'c', x: 240, y: 720 },
    ];
    const to = (b: string, tone: string): Link => ({ id: `a|${b}|${tone}`, a: 'a', b, tone });
    const alike = routeLines({ stations, links: [to('b', 'sweep'), to('c', 'sweep')], passes: 2 });
    const [first, second] = alike;
    expect(meetings(first?.points ?? [], second?.points ?? []).along).toBeGreaterThan(240);
    const apart = routeLines({ stations, links: [to('b', 'sweep'), to('c', 'pass')], passes: 2 });
    expect(meetings(apart[0]?.points ?? [], apart[1]?.points ?? []).along).toBe(0);
  });

  it('the same map has the same lines, whatever order they are asked in', () => {
    const { drawn } = mapOn(SCREENS.phone);
    const stations = [...drawn.at].map(([id, p]) => ({ id, x: p.x, y: p.y }));
    const links = linksOf(view).map(({ id, a, b, tone }) => ({ id, a, b, tone }));
    const points = (lines: readonly Line[]) =>
      Object.fromEntries(lines.map((line) => [line.id, line.points]));
    const once = points(routeLines({ stations, links, passes: 1 }));
    expect(points(routeLines({ stations, links, passes: 1 }))).toEqual(once);
    expect(points(routeLines({ stations, links: [...links].reverse(), passes: 1 }))).toEqual(once);
  });

  it('nothing to link, nothing drawn; a station that is not there is no end', () => {
    expect(routeLines({ stations: [], links: [], passes: 2 })).toEqual([]);
    expect(planClosed({ stations: [], links: [], stage: { w: 390, h: 700, px: 12 } })).toEqual({
      lines: [],
      sides: [],
    });
    const lost = { id: 'a|z|sweep', a: 'a', b: 'z', tone: 'sweep' };
    expect(routeLines({ stations: [{ id: 'a', x: 0, y: 0 }], links: [lost], passes: 1 })).toEqual(
      [],
    );
  });
});

describe('every name of the overview is shown, whole', () => {
  const namesOn = ({ drawn, stage, closed }: Drawn): { id: string; box: Rect }[] => {
    const { zoom } = fitOf([...drawn.at.values()], stage);
    const sides = new Map<string, Place>(closed.sides);
    expect([...sides.keys()].sort()).toEqual([...view.positionIds].sort());
    return view.positionIds.map((id) => ({
      id,
      box: nameBox(
        at(drawn.at, id),
        nameSize(view.nodes.get(id)?.name ?? id, stage.px),
        sides.get(id) ?? 'b',
        zoom,
      ),
    }));
  };

  it.each(Object.entries(SCREENS))('%s: clear of each other and of the stations', (_, screen) => {
    const map = mapOn(screen);
    const names = namesOn(map);
    names.forEach(({ id, box: name }, i) => {
      for (const other of names.slice(i + 1)) {
        expect(sharedArea(name, other.box), `${id} and ${other.id}`).toBe(0);
      }
      for (const [other, p] of map.drawn.at) {
        if (other === id) continue;
        const capsule = box(p, STATION.overviewHalfW, STATION.halfH);
        expect(sharedArea(name, capsule), `${id} over ${other}`).toBe(0);
      }
    });
  });

  it.each(['phone', 'desktop'] as const)('%s: inside the screen', (which) => {
    const map = mapOn(SCREENS[which]);
    const { bounds } = fitOf([...map.drawn.at.values()], map.stage);
    for (const { id, box: name } of namesOn(map)) {
      // To a hair: half a square pixel of the map.
      expect(name.w * name.h - sharedArea(name, bounds), id).toBeLessThan(0.5);
    }
  });

  it('a name takes the fewest lines its room allows, evenly', () => {
    const short = nameSize('Mount', 12);
    expect(short.h).toBeCloseTo(12 * 1.2, 6);
    // Two lines of about the same length, not a full one and a word.
    const long = nameSize('Side Control Bottom', 12);
    expect(long.h).toBeCloseTo(2 * 12 * 1.2, 6);
    expect(long.w).toBeCloseTo(textWidth('Side Control', 12), -1);
    expect(long.w).toBeLessThan(96);
    expect(nameSize('Headquarters Defense from DLR', 12).h).toBeCloseTo(3 * 12 * 1.2, 6);
  });

  it('each side is where it says, and keeps its size on screen', () => {
    const size = { w: 60, h: 14 };
    const s = { x: 100, y: 100 };
    for (const zoom of [0.2, 0.5]) {
      const boxes = Object.fromEntries(
        (['b', 't', 'r', 'l'] as const).map((side) => [side, nameBox(s, size, side, zoom)]),
      );
      for (const of of Object.values(boxes)) {
        expect(of.w * zoom).toBeCloseTo(60, 6);
        expect(of.h * zoom).toBeCloseTo(14, 6);
      }
      expect(boxes.b?.y).toBeGreaterThan(s.y + STATION.halfH);
      expect((boxes.t?.y ?? 0) + (boxes.t?.h ?? 0)).toBeLessThan(s.y - STATION.halfH);
      expect(boxes.r?.x).toBeGreaterThan(s.x + STATION.overviewHalfW);
      expect((boxes.l?.x ?? 0) + (boxes.l?.w ?? 0)).toBeLessThan(s.x - STATION.overviewHalfW);
    }
  });

  it('a name leaves the side its neighbour needs, and one that beads stand on', () => {
    const stations = [
      { id: 'a', name: 'Side Control Top', x: 0, y: 0 },
      { id: 'b', name: 'Mount', x: 0, y: 144 },
    ];
    const place = (blocks: readonly Rect[] = []) =>
      placeNames({
        stations,
        lines: [],
        zoom: 0.3,
        px: 12,
        bounds: { x: -700, y: -900, w: 1400, h: 1800 },
        blocks,
      });
    // Under `a` there is no room for a name at that size.
    expect(place().get('a')).not.toBe('b');
    expect(place().get('b')).toBe('b');
    expect(place([{ x: -40, y: 172, w: 80, h: 300 }]).get('b')).not.toBe('b');
  });
});

describe('every due count of the overview can be read (2026-12-29)', () => {
  const PLACES: readonly Place[] = ['b', 'b-', 't', 't-', 'r', 'r-', 'l', 'l-'];
  /** A count over another's, in shares of a count, at the zoom that shows the whole map. */
  const met = (screen: Screen): Map<string, number> => {
    const { drawn, stage, closed } = mapOn(screen);
    const { zoom } = fitOf([...drawn.at.values()], stage);
    const counts = closed.sides.map(([id, place]) => ({
      id,
      box: badgeBox(at(drawn.at, id), place, zoom),
    }));
    return new Map(
      counts.flatMap(({ id, box: of }, i) =>
        counts
          .slice(i + 1)
          .map((o): [string, number] => [`${id}+${o.id}`, sharedArea(of, o.box) / (of.w * of.h)])
          .filter(([, share]) => share > 0),
      ),
    );
  };

  it('none is under another: a hairline of the 22 px at most (three pairs shared up to half of it)', () => {
    for (const share of met(SCREENS.phone).values()) expect(share).toBeLessThan(0.02);
    for (const share of met(SCREENS.small).values()) expect(share).toBeLessThan(0.1);
    expect([...met(SCREENS.desktop).keys()]).toEqual([]);
  });

  it('two side by side: one of the two counts takes its other corner, and neither name moves', () => {
    // Forty px apart on a phone: the left one's count was at its right, the right one's at its left.
    const stations = [
      { id: 'left', name: 'Headquarters', x: 0, y: 0 },
      { id: 'right', name: 'Standing', x: 150, y: 0 },
      { id: 'far', name: 'Mount', x: 0, y: 1400 },
    ];
    const zoom = 0.267;
    const asked = {
      stations,
      lines: [],
      zoom,
      px: 12,
      bounds: { x: -900, y: -900, w: 1800, h: 3200 },
    };
    const names = new Map([
      ['left', 'b' as const],
      ['right', 'r' as const],
      ['far', 'b' as const],
    ]);
    const places = placeCounts(asked, names);
    expect(Object.fromEntries(places)).toEqual({ left: 'b-', right: 'r', far: 'b' });
    const [a, b] = stations.map((s) => badgeBox(s, places.get(s.id) ?? 'b', zoom));
    if (a === undefined || b === undefined) throw new Error('two counts expected');
    expect(sharedArea(a, b)).toBe(0);
    // Asked again, or in another order, the same map.
    expect(placeCounts({ ...asked, stations: [...stations].reverse() }, names)).toEqual(places);
  });

  it('every corner is away from the name', () => {
    const s = { x: 0, y: 0 };
    for (const zoom of [0.2, 0.5]) {
      for (const place of PLACES) {
        const name = nameBox(s, nameSize('Side Control Top', 12), place, zoom);
        expect(sharedArea(name, badgeBox(s, place, zoom)), `${place} at ${zoom}`).toBe(0);
        expect(name).toEqual(
          nameBox(s, nameSize('Side Control Top', 12), place.replace('-', '') as Place, zoom),
        );
      }
    }
  });

  it('graph.css draws each count where the plan put it', () => {
    const css = readFileSync(
      new URL('../src/app/screens/graph/graph.css', import.meta.url),
      'utf8',
    );
    const MAP = ".react-flow[data-tier='map'] .n-pos-inner";
    const rules = [...css.matchAll(/\n([^\n{}]*\.n-due) \{([^}]*)\}/g)].map((m) => ({
      selector: m[1] ?? '',
      body: m[2] ?? '',
    }));
    const usual = rules.find((r) => r.selector === ".react-flow[data-tier='map'] .n-due");
    expect(usual?.body).toMatch(/right: auto;\s*bottom: 100%;\s*left: calc\(100% - 14px\);/);
    for (const place of PLACES) {
      const own = rules.filter(
        (r) => r.selector.startsWith(MAP) && r.selector.includes(`[data-side='${place}']`),
      );
      expect(own.length, place).toBeLessThanOrEqual(1);
      const body = own[0]?.body ?? '';
      const { x, y } = badgeBox({ x: 0, y: 0 }, place, 1);
      expect(
        /right: calc\(100% - 14px\);[^}]*left: auto;/.test(body),
        `${place} is at the left`,
      ).toBe(x < 0);
      expect(/top: 100%;[^}]*bottom: auto;/.test(body), `${place} is under it`).toBe(y > 0);
    }
  });
});

describe('the zoom that shows the whole map', () => {
  it('has every station in view, and goes no farther out than a name can be read', () => {
    for (const [name, screen] of Object.entries(SCREENS)) {
      const { drawn, stage } = mapOn(screen);
      const { zoom, bounds } = fitOf([...drawn.at.values()], stage);
      expect(zoom, name).toBeGreaterThanOrEqual(MIN_ZOOM);
      expect(zoom, name).toBeLessThanOrEqual(1);
      for (const p of drawn.at.values()) {
        const station = box(p, STATION.halfW, STATION.halfH);
        expect(sharedArea(station, bounds), name).toBeCloseTo(station.w * station.h, 3);
      }
    }
  });

  it('a map too long for the farthest zoom has no edge along that side: it is panned', () => {
    const stage = { w: 390, h: 300, px: 12 };
    const { zoom, bounds } = fitOf(
      [
        { x: 0, y: 0 },
        { x: 0, y: 9000 },
      ],
      stage,
    );
    expect(zoom).toBe(MIN_ZOOM);
    expect(bounds.h).toBeGreaterThan(9000 + 2 * STATION.halfH);
    expect(bounds.w).toBeCloseTo(stage.w / zoom, 6);
  });

  it('with strips open it stays an overview: never closer than where names take over', () => {
    const one = [{ x: 0, y: 0 }];
    const stage = { w: 1200, h: 900, px: 13 };
    expect(fitOf(one, stage).zoom).toBe(1);
    expect(fitOf(one, stage, [{ x: -60, y: 28, w: 120, h: 300 }]).zoom).toBe(0.7);
  });
});

describe('a tap beside a station means it', () => {
  const stations = new Map([
    ['a', { x: 0, y: 0 }],
    ['b', { x: 192, y: 0 }],
  ]);
  const zoom = 0.3;
  const reach = REACH_PX / zoom;

  it('as far as a fingertip, on every side, and no farther', () => {
    expect(stationNear({ x: 0, y: 0 }, stations, zoom)).toBe('a');
    expect(stationNear({ x: 0, y: STATION.halfH + reach - 1 }, stations, zoom)).toBe('a');
    expect(stationNear({ x: 0, y: STATION.halfH + reach + 1 }, stations, zoom)).toBeNull();
    expect(stationNear({ x: -STATION.overviewHalfW - reach + 1, y: 0 }, stations, zoom)).toBe('a');
    expect(stationNear({ x: -STATION.overviewHalfW - reach - 1, y: 0 }, stations, zoom)).toBeNull();
    expect(stationNear({ x: 0, y: 0 }, new Map(), zoom)).toBeNull();
  });

  it('between two, the nearer one', () => {
    expect(stationNear({ x: 95, y: 0 }, stations, zoom)).toBe('a');
    expect(stationNear({ x: 97, y: 0 }, stations, zoom)).toBe('b');
  });
});

describe('the path a line is drawn with', () => {
  it('rounds its corners, by half the shorter side at most', () => {
    const corner = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ];
    expect(roundedPath(corner, 26)).toBe('M0 0L74 0Q100 0 100 26L100 100');
    expect(roundedPath(corner, 400)).toBe('M0 0L50 0Q100 0 100 50L100 100');
    // Straight on is no corner, and neither is a point written twice (a closed fold).
    expect(
      roundedPath(
        [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
          { x: 50, y: 0 },
          { x: 100, y: 0 },
        ],
        26,
      ),
    ).toBe('M0 0L100 0');
    expect(roundedPath([], 26)).toBe('');
  });

  it('never leaves its line by more than a corner is cut', () => {
    const { closed } = mapOn(SCREENS.phone);
    for (const { id, points } of closed.lines) {
      const numbers = [...roundedPath(points, 26).matchAll(/([MLQ])([^MLQ]+)/g)];
      for (const [, kind, values = ''] of numbers) {
        const pair = values.trim().split(/\s+/).map(Number).slice(-2);
        const p = { x: pair[0] ?? NaN, y: pair[1] ?? NaN };
        expect(distanceTo(p, points), `${id} ${kind}`).toBeLessThan(0.1);
      }
    }
  });

  it('its length is that of its pieces', () => {
    expect(
      lengthOf([
        { x: 0, y: 0 },
        { x: 30, y: 40 },
        { x: 30, y: 100 },
      ]),
    ).toBe(110);
  });

  it('lines of one colour that run together are one bundle; ones that only cross are two', () => {
    const line = (tone: string, ...xy: number[]) => ({
      tone,
      points: xy.flatMap((x, i) => (i % 2 === 0 ? [{ x, y: xy[i + 1] ?? 0 }] : [])),
    });
    const roots = bundlesOf([
      line('sweep', 0, 0, 0, 240, 120, 360),
      // Shares the first piece, the other way along it.
      line('sweep', -120, 360, 0, 240, 0, 0),
      // Joined to the first through the second.
      line('sweep', -240, 360, -120, 360, -24, 264),
      // Crosses the first.
      line('sweep', -120, 120, 120, 120),
      // On the very same track, another colour.
      line('pass', 0, 0, 0, 240),
    ]);
    expect(new Set([roots[0], roots[1], roots[2]]).size).toBe(1);
    expect(roots[3]).not.toBe(roots[0]);
    expect(roots[4]).not.toBe(roots[0]);
  });
});

describe('a deck that is not the seed', () => {
  it('no technique leads anywhere: stations, names, and no line', () => {
    const lone = deckOf({ guard: [{ type: 'sweep' }], mount: [{ type: 'submission' }] });
    expect(linksOf(lone)).toEqual([]);
    const layout = firstLayout(lone);
    const ui = { layout, stretch: 1, expanded: new Set(['guard']) };
    const { closed, open } = plansOf(lone, ui, SCREENS.phone);
    expect(closed.lines).toEqual([]);
    expect(closed.sides.map(([id]) => id).sort()).toEqual(['guard', 'mount']);
    expect(open?.lines).toEqual([]);
  });

  it('two positions that lead to each other have a line each way', () => {
    const pair = deckOf({
      guard: [{ type: 'sweep', to: 'mount' }],
      mount: [{ type: 'escape', to: 'guard' }],
    });
    const ui = { layout: firstLayout(pair), stretch: 1, expanded: new Set<string>() };
    const { closed } = plansOf(pair, ui, SCREENS.phone);
    expect(closed.lines.map((line) => line.id).sort()).toEqual([
      'guard|mount|sweep',
      'mount|guard|escape',
    ]);
    expectGoodLines(closed.lines, drawnOf(pair, ui));
  });
});

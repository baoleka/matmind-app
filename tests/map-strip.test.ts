/**
 * The strip of an open position (SPEC §7, layout/strip.ts) and the width of
 * its words (layout/text.ts): every technique is a stop with its whole name,
 * on a row big enough for a finger, and its lines are told apart whatever the
 * number of categories.
 */
import { describe, expect, it } from 'vitest';
import type { GraphView } from '../src/app/screens/graph/graphData';
import { GRID, STATION } from '../src/app/screens/graph/layout/grid';
import {
  STRIP_TEXT,
  destinationOf,
  stripOf,
  type Strip,
} from '../src/app/screens/graph/layout/strip';
import { textWidth, wrapped } from '../src/app/screens/graph/layout/text';
import { categoryTone } from '../src/app/ui/category';
import { seedView } from './helpers/graphHarness';
import {
  deckOf,
  distanceTo,
  isMapLine,
  meetings,
  sharedArea,
  type MadeTechnique,
} from './helpers/mapFixture';

const seed = seedView();

describe('how wide words are, without asking the browser', () => {
  /**
   * Width on one line, lines in a strip's column and the widest of them:
   * Chromium, public/fonts/inter-latin-opsz.woff2 at 14 px / 600, 2026-12-16.
   */
  const MEASURED: readonly [string, number, number, number][] = [
    ['Dogfight', 58.86, 1, 58.9],
    ['North-South', 84.77, 1, 84.8],
    ['Deep X Sweep', 98.48, 1, 98.5],
    ['Turtle Attack', 86.89, 1, 86.9],
    ['Waiter / Back Take', 125.33, 1, 125.3],
    ['Entry from Half Guard', 147.08, 2, 102.1],
    ['Armlock from Butterfly', 154.69, 2, 92.7],
    ['Headquarters Defense from DLR', 219, 2, 121.9],
    ['Entry from Half Guard / Failed Butterfly', 262.31, 3, 102.9],
    ['Reverse De La Riva To Single Leg X Entry With The Collar And Sleeve Grips', 503.5, 5, 113.1],
    ['Supercalifragilisticexpialidocious Armbar', 278.8, 3, 126.7],
  ];

  it('a close upper bound of what the browser draws', () => {
    for (const [name, width] of MEASURED) {
      const ratio = textWidth(name, 14) / width;
      expect(ratio, name).toBeGreaterThan(0.99);
      expect(ratio, name).toBeLessThan(1.03);
    }
    // An accented letter is as wide as its bare one, whatever way it is written.
    expect(textWidth('Décalé', 14)).toBe(textWidth('Decale', 14));
    expect(textWidth('Décalé'.normalize('NFD'), 14)).toBe(textWidth('Decale', 14));
  });

  it('wraps a name as the browser does', () => {
    for (const [name, , lines, widest] of MEASURED) {
      const ours = wrapped(name, 14, STRIP_TEXT.w);
      expect(ours.lines, name).toBe(lines);
      expect(ours.w, name).toBeGreaterThan(widest - 1);
      expect(ours.w, name).toBeLessThanOrEqual(STRIP_TEXT.w);
    }
  });

  it('a star stays by the last word: it takes its place on the last line', () => {
    const room = textWidth('Knee Slide', 14) + 4;
    expect(wrapped('Knee Slide', 14, room).lines).toBe(1);
    expect(wrapped('Knee Slide', 14, room, STRIP_TEXT.star).lines).toBe(2);
  });
});

/** One of every kind of move, on their way somewhere or not. */
const KINDS = [
  'sweep',
  'pass',
  'submission',
  'transition',
  'escape',
  'takedown',
  'other',
  'reference',
] as const;

/** Positions with 1 to 8 categories, 1 to 3 techniques in each, every mix of run on / end there. */
function* madeStrips(): Generator<{ name: string; view: GraphView }> {
  for (let kinds = 1; kinds <= KINDS.length; kinds += 1) {
    for (let mask = 0; mask < 2 ** kinds; mask += 1) {
      const techniques = KINDS.slice(0, kinds).flatMap((type, k): MadeTechnique[] =>
        Array.from({ length: 1 + ((k + mask) % 3) }, () => ({
          type,
          ...((mask & (1 << k)) !== 0 ? { to: 'mount' } : {}),
        })),
      );
      yield { name: `${kinds} kinds, ${mask}`, view: deckOf({ guard: techniques, mount: [] }) };
    }
  }
}

/** What every strip must be. */
function check(view: GraphView, id: string, strip: Strip, name: string): void {
  const children = view.nodes.get(id)?.children ?? [];
  const stops = strip.order.map((technique) => {
    const stop = strip.stops.get(technique);
    if (stop === undefined) throw new Error(`${name}: ${technique} has no stop`);
    return { technique, ...stop };
  });

  // Every technique is a stop, once.
  expect([...strip.order].sort(), name).toEqual([...children].sort());
  expect(
    stops.map((s) => s.index),
    name,
  ).toEqual(stops.map((_, i) => i));
  if (children.length === 0) {
    expect(strip.bottom, name).toBe(0);
    return;
  }

  // A row for a finger, around its disc, under the station, clear of the others.
  stops.forEach((stop, i) => {
    const { row } = stop;
    expect(row.h, name).toBeGreaterThanOrEqual(48);
    expect(row.w, name).toBeGreaterThanOrEqual(48);
    expect(row.y, name).toBeGreaterThanOrEqual(STATION.halfH);
    expect(row.y + row.h, name).toBeLessThanOrEqual(strip.bottom);
    expect(stop.x - 18, name).toBeGreaterThanOrEqual(row.x);
    expect(stop.x + 18, name).toBeLessThanOrEqual(row.x + row.w);
    expect(stop.y, name).toBe(row.y + row.h / 2);
    expect(Math.max(-row.x, row.x + row.w), name).toBeLessThanOrEqual(strip.half);
    for (const other of stops.slice(i + 1)) expect(sharedArea(row, other.row), name).toBe(0);
  });

  // Its bottom, and where its lines leave it, are on the map's lattice.
  expect(strip.bottom % GRID, name).toBe(0);
  strip.tracks.forEach((track, k) => {
    const at = `${name}, track ${k}`;
    const [start] = track.points;
    const end = track.points.at(-1);
    expect(isMapLine(track.points), at).toBe(true);
    // Out of the station itself: nothing starts beside it.
    expect(start?.y, at).toBe(0);
    expect(Math.abs(start?.x ?? Infinity), at).toBeLessThan(STATION.halfW);
    const last = strip.stops.get(track.stops.at(-1) ?? '');
    if (track.exit === null) expect(end, at).toEqual({ x: last?.x, y: last?.y });
    else {
      expect(Math.abs(track.exit % GRID), at).toBe(0);
      expect(end, at).toEqual({ x: track.exit, y: strip.bottom });
    }
    // Through its own stops; past everybody else's.
    for (const stop of stops) {
      const away = distanceTo(stop, track.points);
      if (stop.track === k) {
        expect(away, at).toBeLessThan(1e-6);
        expect(track.stops, at).toContain(stop.technique);
        expect(stop.tone, at).toBe(track.tone);
      } else expect(away, `${at} by ${stop.technique}`).toBeGreaterThanOrEqual(20);
    }
    // Two lines of a strip are never one over the other, and cross once at most.
    strip.tracks.slice(k + 1).forEach((other) => {
      const below = (points: typeof track.points) =>
        // Under the station nobody sees them.
        points.map((p) => ({ x: p.x, y: Math.max(p.y, STATION.halfH) }));
      const { along, at: places } = meetings(below(track.points), below(other.points));
      expect(along, at).toBe(0);
      expect(places.length, at).toBeLessThanOrEqual(1);
    });
  });
}

describe('the strip', () => {
  it('of every position of the seed: each technique a stop on its own row and line', () => {
    let stops = 0;
    for (const id of seed.positionIds) {
      const strip = stripOf(seed, id);
      check(seed, id, strip, id);
      stops += strip.order.length;
    }
    expect(stops).toBe([...seed.nodes.values()].filter((n) => n.kind === 'option').length);
  });

  it('holds with any number of categories, each ending there or running on', () => {
    for (const { name, view } of madeStrips()) check(view, 'guard', stripOf(view, 'guard'), name);
    // 510 strips, every line against every row: past vitest's default under a full run.
  }, 30_000);

  it('a name of any length has its room: rows never run into each other', () => {
    const word = 'Knee Slide Cut ';
    for (let n = 1; n <= 12; n += 1) {
      const name = word.repeat(n).trim();
      const view = deckOf({
        guard: [
          { type: 'pass', name, to: 'mount' },
          { type: 'pass', name: 'Next' },
        ],
        mount: [],
      });
      const strip = stripOf(view, 'guard');
      const { lines } = wrapped(name, STRIP_TEXT.px, STRIP_TEXT.w);
      // graph.css: 1.16 of 14 px a line, then the destination, 1.2 of 12 px and 1 px above it.
      const needs = lines * 14 * 1.16 + 1 + 12 * 1.2;
      expect(strip.stops.get('guard_0')?.row.h ?? 0, `${lines} lines`).toBeGreaterThanOrEqual(
        needs,
      );
      check(view, 'guard', strip, `${lines} lines`);
    }
  });

  it('one short category alone is one line straight down, names on the right', () => {
    const view = deckOf({ guard: [{ type: 'sweep' }, { type: 'sweep', to: 'mount' }], mount: [] });
    const strip = stripOf(view, 'guard');
    expect(strip.tracks).toHaveLength(1);
    expect(strip.tracks[0]?.points.map((p) => p.x)).toEqual([0, 0]);
    expect([...strip.stops.values()].map((s) => s.side)).toEqual([1, 1]);
    expect(strip.reach.l).toBeLessThan(STATION.halfW);
  });

  it('the A-game comes first on its line, then the deck’s own order', () => {
    const view = deckOf({
      guard: [{ type: 'sweep' }, { type: 'sweep', aGame: true }, { type: 'sweep' }],
    });
    expect(stripOf(view, 'guard').order).toEqual(['guard_1', 'guard_0', 'guard_2']);
  });

  it('a line runs on only where one of its techniques leads to another station', () => {
    const view = deckOf({
      guard: [
        { type: 'sweep', to: 'guard' },
        { type: 'submission' },
        { type: 'pass', to: 'mount' },
      ],
      mount: [],
    });
    const exits = new Map(stripOf(view, 'guard').tracks.map((t) => [t.tone, t.exit !== null]));
    expect(Object.fromEntries(exits)).toEqual({ sweep: false, submission: false, pass: true });
    const info = view.nodes.get('guard_0');
    if (info === undefined) throw new Error('no guard_0');
    expect(destinationOf(view, info), 'back where it starts is nowhere').toBeNull();
  });

  it('its words reach as far as it says: what the camera keeps on screen', () => {
    for (const id of seed.positionIds) {
      const strip = stripOf(seed, id);
      for (const [technique, stop] of strip.stops) {
        const info = seed.nodes.get(technique);
        if (info === undefined) throw new Error(`no ${technique}`);
        const star = info.priority === 1 ? STRIP_TEXT.star : 0;
        const name = wrapped(info.name, STRIP_TEXT.px, STRIP_TEXT.w, star).w;
        const reach = stop.side === 1 ? strip.reach.r : strip.reach.l;
        expect(reach, technique).toBeGreaterThanOrEqual(Math.abs(stop.x) + STRIP_TEXT.gap + name);
        expect(reach, technique).toBeLessThanOrEqual(strip.half);
        expect(stop.tone).toBe(categoryTone(info.type));
      }
    }
  });

  it('a destination with no page yet is measured by the name it is shown with', () => {
    const view = deckOf({ guard: [{ type: 'sweep', to: 'Octopus Guard', name: 'Go' }] });
    const leads = STRIP_TEXT.arrow + textWidth('Octopus Guard', STRIP_TEXT.toPx);
    expect(leads).toBeLessThan(STRIP_TEXT.w);
    expect(stripOf(view, 'guard').reach.r).toBe(STRIP_TEXT.gap + leads);
  });

  it('where it leads has its room too, however long that name is', () => {
    for (let n = 1; n <= 8; n += 1) {
      const to = 'Deep Octopus Half '.repeat(n).trim();
      const view = deckOf({
        guard: [
          { type: 'sweep', to, name: 'Go' },
          { type: 'sweep', name: 'Next' },
        ],
      });
      const strip = stripOf(view, 'guard');
      const { lines } = wrapped(to, STRIP_TEXT.toPx, STRIP_TEXT.w - STRIP_TEXT.arrow);
      expect(strip.stops.get('guard_0')?.row.h ?? 0, `${lines} lines`).toBeGreaterThanOrEqual(
        14 * 1.16 + 1 + lines * 12 * 1.2,
      );
      expect(strip.reach.r).toBeLessThanOrEqual(strip.half);
      check(view, 'guard', strip, `to ${lines} lines`);
    }
  });

  it('is worked out once per view', () => {
    expect(stripOf(seed, 'half_guard_top')).toBe(stripOf(seed, 'half_guard_top'));
    expect(stripOf(seedView(), 'half_guard_top')).toEqual(stripOf(seed, 'half_guard_top'));
  });
});

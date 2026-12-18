/**
 * Camera math (Phase 1 spec §6, SPEC §7): the free rect (a sheet's detent, a
 * card's height, the pills, the desktop's panel; parity with the Sheet kit
 * tokens), occlusion at the margins, minimal nudge, the whole width of an open
 * strip, centreOn, fitRect with zoom clamps, spring-vs-fly choice and
 * `resolveGoal` for every goal; then, on the seed's real map, what each mode
 * frames above its own card.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  coverOf,
  dockOf,
  DOCK_PX,
  positionInHand,
  TOUR_CARD_IDLE,
} from '../src/app/screens/graph/dock';
import type { Rect } from '../src/app/screens/graph/geometry';
import type { GraphEffect, GraphUi } from '../src/app/screens/graph/graphStore';
import { FAR_ZOOM, MIN_ZOOM } from '../src/app/screens/graph/layout/grid';
import { stripOf } from '../src/app/screens/graph/layout/strip';
import { ZOOM_RANGE } from '../src/app/screens/graph/motion/CameraDriver';
import {
  CAMERA_SPRING,
  CHROME_BOTTOM_PX,
  cameraMove,
  coverPx,
  FIT_PAD_PX,
  FRAMES,
  aimsAgain,
  hudTopPx,
  GLIDE_MIN_PX,
  OCCLUSION_MARGIN_PX,
  PANEL_PX,
  REGION_ENTRY_ZOOM,
  SHEET_INSET,
  STRIP_LEGIBLE_ZOOM,
  STRIP_MARGIN_PX,
  centreOn,
  fitNamed,
  fitRect,
  flowCentre,
  freeRect,
  isOccluded,
  nudgeToFree,
  pickStrategy,
  resolveGoal,
  centre,
  screenRect,
  sheetInsetPx,
  stripZoom,
  unparkViewport,
  zoomForTier,
  type CameraGoal,
  type GoalGeometry,
  type Viewport,
} from '../src/app/screens/graph/motion/camera';
import { tierAt, tierFor } from '../src/app/screens/graph/tiers';
import { buildGeometry } from '../src/app/screens/graph/useGraphModel';
import { resolveHomeId } from '../src/app/screens/graph/effects';
import { pickSuggestion } from '../src/app/screens/today/suggestion';
import { buildGraphView } from '../src/app/screens/graph/graphData';
import { weekKeyOf } from '../src/shared/day';
import { createHarness, SEED, seedView, T0, type Harness } from './helpers/graphHarness';
import { aroundOf, firstLayout, landedOn, SCREENS, type Screen } from './helpers/mapFixture';
import { SHEET_DETENTS, sheetVisibleHeight } from '../src/app/ui/kit/Sheet';

const PHONE = { w: 390, h: 844 };
const DESKTOP = { w: 1280, h: 844 };
const TOP = 56;
const V1: Viewport = { x: 0, y: 0, zoom: 1 };
/** The row under the toolbar as measured with the legend's two lines (overlays/rowHeight.ts). */
const ROW_PX = 68;

/** Phone free rect with the sheet at half (spec §6 worked check, kit tokens). */
const FREE_HALF = freeRect(PHONE, { cover: 'half', isDesktop: false, topPx: TOP });

describe('sheet inset parity with the kit', () => {
  it('SHEET_INSET mirrors SHEET_DETENTS and sheetInsetPx mirrors sheetVisibleHeight', () => {
    expect(SHEET_INSET).toEqual(SHEET_DETENTS);
    for (const h of [500, 667, 844, 1024]) {
      for (const detent of ['peek', 'half', 'full'] as const) {
        expect(sheetInsetPx(detent, h)).toBe(sheetVisibleHeight(detent, h));
      }
    }
  });
});

describe('freeRect', () => {
  it('phone: toolbar band on top, the sheet detent at the bottom', () => {
    // No sheet, no card: the pills still take the bottom edge (F6).
    expect(freeRect(PHONE, { cover: null, isDesktop: false, topPx: TOP })).toEqual({
      x: 0,
      y: 56,
      w: 390,
      h: 844 - 56 - CHROME_BOTTOM_PX,
    });
    expect(FREE_HALF).toEqual({ x: 0, y: 56, w: 390, h: 844 - 56 - Math.round(844 * 0.55) });
    expect(freeRect(PHONE, { cover: 'peek', isDesktop: false, topPx: TOP })).toEqual({
      x: 0,
      y: 56,
      w: 390,
      h: 844 - 56 - 88,
    });
    expect(freeRect(PHONE, { cover: 'full', isDesktop: false, topPx: TOP }).h).toBe(
      844 - 56 - Math.round(844 * 0.92),
    );
  });

  it('a card takes the height it has, never more than the stage', () => {
    expect(freeRect(PHONE, { cover: 214, isDesktop: false, topPx: TOP }).h).toBe(844 - 56 - 214);
    // A card lower than the pills: they, or the air they leave, still count.
    expect(freeRect(PHONE, { cover: 40, isDesktop: false, topPx: TOP }).h).toBe(
      844 - 56 - CHROME_BOTTOM_PX,
    );
    expect(coverPx(214, PHONE.h)).toBe(214);
    expect(coverPx(900, PHONE.h)).toBe(PHONE.h);
    expect(coverPx(null, PHONE.h)).toBe(0);
    expect(coverPx('half', PHONE.h)).toBe(sheetInsetPx('half', PHONE.h));
    // A desktop's card stands on the map too, beside the panel.
    expect(freeRect(DESKTOP, { cover: 154, isDesktop: true, topPx: TOP })).toEqual({
      x: 0,
      y: 56,
      w: 1280 - PANEL_PX,
      h: 844 - 56 - 154,
    });
  });

  it('desktop: the side panel takes PANEL_PX, whether or not something is open in it', () => {
    expect(freeRect(DESKTOP, { cover: null, isDesktop: true, topPx: TOP })).toEqual({
      x: 0,
      y: 56,
      w: 1280 - PANEL_PX,
      h: 844 - 56 - CHROME_BOTTOM_PX,
    });
  });

  it('keeps the pills clear: 72 px when nothing covers them, any detent covers more', () => {
    expect(CHROME_BOTTOM_PX).toBe(72);
    for (const detent of ['peek', 'half', 'full'] as const) {
      expect(sheetInsetPx(detent, PHONE.h)).toBeGreaterThanOrEqual(CHROME_BOTTOM_PX);
    }
    // A short landscape stage: the peek sheet (88) still wins over the pills.
    expect(freeRect({ w: 844, h: 330 }, { cover: 'peek', isDesktop: false, topPx: TOP }).h).toBe(
      330 - 56 - 88,
    );
  });

  it('never goes negative', () => {
    expect(freeRect({ w: 300, h: 100 }, { cover: 'full', isDesktop: false, topPx: 56 }).h).toBe(0);
    expect(freeRect({ w: 300, h: 100 }, { cover: null, isDesktop: true, topPx: 0 }).w).toBe(0);
  });

  it("a mode's row comes off the top, unless that leaves no height at all", () => {
    const plain = freeRect(PHONE, { cover: null, isDesktop: false, topPx: TOP });
    expect(freeRect(PHONE, { cover: null, isDesktop: false, topPx: TOP, hudTop: 56 })).toEqual({
      ...plain,
      y: plain.y + 56,
      h: plain.h - 56,
    });
    expect(freeRect(PHONE, { cover: null, isDesktop: false, topPx: TOP, hudTop: 0 })).toEqual(
      plain,
    );
    // A phone on its side with a half sheet has no room for the row: aim at the plain rect.
    const land = { w: 844, h: 226 };
    const cramped = freeRect(land, { cover: 'half', isDesktop: false, topPx: TOP });
    expect(cramped.h).toBe(226 - 56 - 124);
    expect(freeRect(land, { cover: 'half', isDesktop: false, topPx: TOP, hudTop: 56 })).toEqual(
      cramped,
    );
  });
});

describe('screenRect / isOccluded / nudgeToFree', () => {
  it('screenRect scales then translates', () => {
    expect(screenRect({ x: 10, y: 20, w: 30, h: 40 }, { x: 5, y: 6, zoom: 2 })).toEqual({
      x: 25,
      y: 46,
      w: 60,
      h: 80,
    });
  });

  it('isOccluded needs 16 px clearance on every side (strict outside)', () => {
    const free: Rect = { x: 0, y: 56, w: 390, h: 324 };
    expect(isOccluded({ x: 16, y: 72, w: 10, h: 10 }, free)).toBe(false);
    expect(isOccluded({ x: 15, y: 72, w: 10, h: 10 }, free)).toBe(true);
    expect(isOccluded({ x: 16, y: 71, w: 10, h: 10 }, free)).toBe(true);
    expect(isOccluded({ x: 364, y: 72, w: 10, h: 10 }, free)).toBe(false);
    expect(isOccluded({ x: 365, y: 72, w: 10, h: 10 }, free)).toBe(true);
    expect(isOccluded({ x: 16, y: 354, w: 10, h: 10 }, free)).toBe(false);
    expect(isOccluded({ x: 16, y: 355, w: 10, h: 10 }, free)).toBe(true);
    expect(isOccluded({ x: 20, y: 80, w: 10, h: 10 }, free, 0)).toBe(false);
    expect(isOccluded({ x: 0, y: 56, w: 10, h: 10 }, free, 0)).toBe(false);
  });

  it('returns the SAME viewport object when the rect is already free', () => {
    const r: Rect = { x: 100, y: 100, w: 28, h: 28 };
    expect(nudgeToFree(r, FREE_HALF, V1)).toBe(V1);
  });

  it('spec worked check: a technique under the sheet moves up by the minimal dy, zoom unchanged', () => {
    const free: Rect = { x: 0, y: 56, w: 390, h: 324 }; // half sheet, kit tokens
    const disc: Rect = { x: 100, y: 686, w: 28, h: 28 }; // screen y 700 ± 14 at zoom 1
    const next = nudgeToFree(disc, free, V1);
    expect(next).toEqual({ x: 0, y: 56 + 324 - 16 - (686 + 28), zoom: 1 });
    const after = screenRect(disc, next);
    expect(after.y + after.h).toBe(free.y + free.h - 16);
    expect(isOccluded(after, free)).toBe(false);
  });

  it('minimal delta on each side', () => {
    const free: Rect = { x: 0, y: 56, w: 390, h: 324 };
    expect(nudgeToFree({ x: 5, y: 100, w: 10, h: 10 }, free, V1)).toEqual({ x: 11, y: 0, zoom: 1 });
    expect(nudgeToFree({ x: 380, y: 100, w: 10, h: 10 }, free, V1)).toEqual({
      x: -16,
      y: 0,
      zoom: 1,
    });
    expect(nudgeToFree({ x: 100, y: 60, w: 10, h: 10 }, free, V1)).toEqual({
      x: 0,
      y: 12,
      zoom: 1,
    });
    // zoomed: the shift is in screen pixels
    const v2: Viewport = { x: 0, y: 0, zoom: 2 };
    expect(nudgeToFree({ x: 2, y: 100, w: 5, h: 5 }, free, v2)).toEqual({ x: 12, y: 0, zoom: 2 });
  });

  it('a rect larger than the free area: its middle across, its top down', () => {
    const free: Rect = { x: 0, y: 56, w: 390, h: 324 };
    expect(nudgeToFree({ x: 0, y: 0, w: 1000, h: 1000 }, free, V1)).toEqual({
      x: 195 - 500,
      y: 56 + 16,
      zoom: 1,
    });
  });
});

describe('centreOn / fitRect / pickStrategy', () => {
  it('centreOn puts the flow point in the middle of the free rect', () => {
    const free: Rect = { x: 0, y: 56, w: 390, h: 324 };
    expect(centreOn({ x: 100, y: 200 }, 2, free)).toEqual({ x: 195 - 200, y: 218 - 400, zoom: 2 });
  });

  it('fitRect picks the limiting axis and clamps the zoom', () => {
    const free: Rect = { x: 0, y: 0, w: 400, h: 200 };
    expect(fitRect({ x: 0, y: 0, w: 1000, h: 500 }, free, 0, 0.3, 3)).toEqual({
      x: 0,
      y: 0,
      zoom: 0.4,
    });
    expect(fitRect({ x: 0, y: 0, w: 1000, h: 500 }, free, 0, 0.5, 3).zoom).toBe(0.5);
    expect(fitRect({ x: 0, y: 0, w: 10, h: 10 }, free, 0, 0.3, 3).zoom).toBe(3);
    expect(fitRect({ x: 0, y: 0, w: 0, h: 0 }, free, 0, 0.3, 3).zoom).toBe(3);
    // padding shrinks the available area
    expect(fitRect({ x: 0, y: 0, w: 1000, h: 500 }, free, 50, 0.1, 3).zoom).toBeCloseTo(0.2, 10);
  });

  it('pickStrategy: spring for nudges, fly for long travel or big zoom ratios', () => {
    expect(pickStrategy(V1, V1, PHONE)).toBe('spring');
    expect(pickStrategy(V1, { x: -300, y: 0, zoom: 1 }, PHONE)).toBe('spring');
    const diag = Math.hypot(PHONE.w, PHONE.h);
    expect(pickStrategy(V1, { x: -2 * diag, y: 0, zoom: 1 }, PHONE)).toBe('fly');
    expect(pickStrategy(V1, { x: 0, y: 0, zoom: 3 }, PHONE)).toBe('fly');
    expect(pickStrategy({ x: 0, y: 0, zoom: 3 }, V1, PHONE)).toBe('fly');
    expect(pickStrategy(V1, { x: 0, y: 0, zoom: 2 }, PHONE)).toBe('spring');
  });

  it('cameraMove: a cut under reduced motion and for a session’s first camera (B11)', () => {
    const near: Viewport = { x: -300, y: 0, zoom: 1 };
    const far: Viewport = { x: -2 * Math.hypot(PHONE.w, PHONE.h), y: 0, zoom: 1 };
    const moving = { reduced: false, cut: false };
    expect(cameraMove(V1, near, PHONE, moving)).toBe('spring');
    expect(cameraMove(V1, far, PHONE, moving)).toBe('fly');
    // React Flow's default {0, 0, 1} is no place to travel from: the landing cuts.
    expect(cameraMove(V1, far, PHONE, { reduced: false, cut: true })).toBe('cut');
    expect(cameraMove(V1, near, PHONE, { reduced: true, cut: false })).toBe('cut');
    // The driver branches on it (its crossfade is reduced motion's alone).
    const driver = readFileSync(
      join(
        dirname(fileURLToPath(import.meta.url)),
        '../src/app/screens/graph/motion/CameraDriver.tsx',
      ),
      'utf8',
    );
    expect(driver).toMatch(/cameraMove\(from, to, size, \{ reduced: reducedRef\.current, cut \}\)/);
    expect(driver).toMatch(/if \(reducedRef\.current\) crossfade\(\);/);
  });
});

describe('resolveGoal', () => {
  const P: Rect = { x: 0, y: 0, w: 120, h: 56 };
  const T: Rect = { x: 130, y: 100, w: 100, h: 48 };
  /** The position `p` with its open strip, `t` in it. */
  const CLUSTER: Rect = { x: -100, y: 0, w: 340, h: 220 };
  /** What the overview shows of it: its lines, without the names. */
  const FAR: Rect = { x: 0, y: 0, w: 120, h: 220 };
  const ALL: Rect = { x: -100, y: -100, w: 2000, h: 1500 };
  /** Two stations as far apart as `map` is big: what the farthest zoom cannot hold. */
  const spread = (map: Rect): Partial<GoalGeometry> => ({
    positionIds: ['p', 'q'],
    nodeRect: (id) =>
      id === 'p'
        ? { x: map.x, y: map.y, w: P.w, h: P.h }
        : id === 'q'
          ? { x: map.x + map.w - P.w, y: map.y + map.h - P.h, w: P.w, h: P.h }
          : null,
    allRect: () => map,
  });

  function geo(overrides: Partial<GoalGeometry> = {}): GoalGeometry {
    return {
      tier: 'region',
      positionIds: ['p'],
      kindOf: (id) => (id === 'p' ? 'position' : id === 't' ? 'technique' : null),
      nodeRect: (id) => (id === 'p' ? P : id === 't' ? T : null),
      clusterRect: (id, far = false) =>
        id === 'p' ? (far ? FAR : CLUSTER) : id === 't' ? T : null,
      stripRect: (id) => (id === 'p' || id === 't' ? CLUSTER : null),
      nameRect: () => null,
      wayOf: () => [],
      allRect: () => ALL,
      homeId: () => null,
      ...overrides,
    };
  }

  const free: Rect = { x: 0, y: 56, w: 390, h: 324 };
  /** `p` and its whole strip are in sight: x 25…365, y 100…320. */
  const visible: Viewport = { x: 125, y: 100, zoom: 1 };
  const go = (goal: CameraGoal, g: GoalGeometry, v: Viewport, at = free): Viewport | null =>
    resolveGoal(goal, g, at, v, PHONE, ZOOM_RANGE);
  const NODE = { kind: 'reveal', id: 't', rect: 'node' } as const;
  const STRIP = { kind: 'reveal', id: 'p', rect: 'cluster' } as const;

  it('reveal: null when visible or unknown, the smallest move when covered', () => {
    expect(go(NODE, geo(), visible)).toBeNull();
    expect(go(STRIP, geo(), visible)).toBeNull();
    expect(go({ kind: 'reveal', id: 'p', rect: 'node' }, geo(), visible)).toBeNull();
    expect(go({ kind: 'reveal', id: 'zzz', rect: 'node' }, geo(), visible)).toBeNull();
    // The technique is under the sheet: it comes up by what is missing, no more.
    const hidden: Viewport = { x: 125, y: 400, zoom: 1 };
    const out = go(NODE, geo(), hidden);
    expect(out).toEqual({ x: 125, y: 56 + 324 - 16 - (100 + 48), zoom: 1 });
    // A station alone is nudged like before.
    expect(go({ kind: 'reveal', id: 'p', rect: 'node' }, geo(), hidden)).toEqual(
      nudgeToFree(P, free, hidden),
    );
  });

  it('a technique comes with the whole width of its strip: its neighbours’ names are read too', () => {
    // `t` itself is in sight, the names on the left are cut off by 15 px.
    const cut: Viewport = { x: 85, y: 100, zoom: 1 };
    expect(isOccluded(screenRect(T, cut), free)).toBe(false);
    const out = go(NODE, geo(), cut);
    expect(out).toEqual({ x: 100 + STRIP_MARGIN_PX, y: 100, zoom: 1 });
    expect(screenRect(CLUSTER, out ?? cut).x).toBe(STRIP_MARGIN_PX);
  });

  it('a strip too wide for the screen: farther out, never past where it can be read', () => {
    const wide: Rect = { ...CLUSTER, w: 420 };
    const g = geo({ stripRect: () => wide });
    const out = go(NODE, g, visible);
    // (390 − 8) / 420: all of it shows, at less than the zoom there was.
    expect(out?.zoom).toBeCloseTo(382 / 420, 10);
    const seen = screenRect(wide, out ?? visible);
    expect(seen.x).toBeCloseTo(STRIP_MARGIN_PX, 6);
    expect(seen.x + seen.w).toBeCloseTo(390 - STRIP_MARGIN_PX, 6);
    // Much wider: it stops at the legible zoom and is centred.
    const huge: Rect = { ...CLUSTER, w: 900 };
    expect(go(NODE, geo({ stripRect: () => huge }), visible)?.zoom).toBe(STRIP_LEGIBLE_ZOOM);
    expect(stripZoom(huge, free, 1)).toBe(STRIP_LEGIBLE_ZOOM);
    expect(stripZoom(CLUSTER, free, 1)).toBe(1);
    // It never comes closer than it was asked to.
    expect(stripZoom(CLUSTER, free, 0.9)).toBe(0.9);
  });

  it('a strip taller than the free room shows its top: that is where the station is', () => {
    const tall: Rect = { ...CLUSTER, h: 600 };
    const g = geo({ clusterRect: () => tall, stripRect: () => tall });
    const out = go(STRIP, g, { x: 125, y: -200, zoom: 1 });
    expect(out).toEqual({ x: 125, y: free.y + OCCLUSION_MARGIN_PX, zoom: 1 });
    // Already there: the camera stays.
    expect(go(STRIP, g, out ?? V1)).toBeNull();
  });

  it('from the overview a technique or an opened position comes close, centred (G10, F1)', () => {
    const far: Viewport = { x: 50, y: 100, zoom: 0.4 };
    const overview = geo({ tier: 'map' });
    const zoom = stripZoom(CLUSTER, free, REGION_ENTRY_ZOOM);
    for (const goal of [NODE, STRIP]) {
      const out = go(goal, overview, far);
      if (out === null) throw new Error('expected a viewport');
      expect(out.zoom).toBe(zoom);
      expect(tierFor(out.zoom, 'map')).toBe('region');
      // Its whole strip is across the screen, and the thing itself in the free room.
      const strip = screenRect(CLUSTER, out);
      expect(strip.x).toBeGreaterThanOrEqual(STRIP_MARGIN_PX - 1e-9);
      expect(strip.x + strip.w).toBeLessThanOrEqual(390 - STRIP_MARGIN_PX + 1e-9);
      const seen = screenRect(goal === NODE ? T : CLUSTER, out);
      expect(isOccluded(seen, free, STRIP_MARGIN_PX - 1e-6)).toBe(false);
    }
    // The NODE reveal of a position (a selection, a resize) is a plain nudge there too.
    expect(go({ kind: 'reveal', id: 'p', rect: 'node' }, overview, visible)).toBeNull();
    // …and a closer zoom is kept as far as the strip allows: never an entry farther OUT.
    const thin: Rect = { ...P };
    const g = geo({ tier: 'map', stripRect: () => thin, nodeRect: () => thin });
    expect(go(NODE, g, { x: 0, y: 0, zoom: 2 })?.zoom).toBe(2);
  });

  it('the zoom a reveal lands at shows the techniques and their names (F3)', () => {
    expect(REGION_ENTRY_ZOOM).toBe(zoomForTier('region'));
    for (const zoom of [REGION_ENTRY_ZOOM, STRIP_LEGIBLE_ZOOM]) {
      expect(tierAt(zoom)).toBe('region');
      expect(tierFor(zoom, 'map')).toBe('region'); // past the hysteresis edge
      // A technique's name is 14 px at zoom 1 (layout/strip.ts): 12 px or more on screen.
      expect(14 * zoom).toBeGreaterThanOrEqual(12);
    }
    expect(STRIP_LEGIBLE_ZOOM).toBeLessThan(REGION_ENTRY_ZOOM);
    // …and an open strip is never framed as an overview so close that its names would show.
    expect(tierFor(FAR_ZOOM, 'detail')).toBe('map');
  });

  it('detail (a double tap): as close as the names of its strip can be read whole', () => {
    const closest = zoomForTier('detail');
    // A phone: the strip from side to side, and its station on top.
    for (const id of ['p', 't']) {
      const v = go({ kind: 'detail', id }, geo(), visible);
      if (v === null) throw new Error('expected a viewport');
      expect(v.zoom, id).toBeCloseTo((free.w - 2 * STRIP_MARGIN_PX) / CLUSTER.w, 9);
      const strip = screenRect(CLUSTER, v);
      expect(strip.x, id).toBeGreaterThanOrEqual(free.x);
      expect(strip.x + strip.w, id).toBeLessThanOrEqual(free.x + free.w);
      expect(isOccluded(screenRect(id === 'p' ? P : T, v), free, 0), id).toBe(false);
    }
    // A desktop has the room for the detail tier, a closed position everywhere.
    const wide: Rect = { x: 0, y: 56, w: 880, h: 640 };
    expect(go({ kind: 'detail', id: 'p' }, geo(), visible, wide)?.zoom).toBe(closest);
    const closed = geo({ clusterRect: () => P, stripRect: () => P });
    expect(go({ kind: 'detail', id: 'p' }, closed, visible)).toEqual(
      centreOn(centre(P), closest, free),
    );
    expect(go({ kind: 'detail', id: 'nope' }, geo(), visible)).toBeNull();
  });

  it('fit: the union of the known node rects with the map’s margin; nothing → null', () => {
    const union: Rect = { x: 0, y: 0, w: 230, h: 148 };
    expect(go({ kind: 'fit', ids: ['p', 't', 'ghost'] }, geo(), visible)).toEqual(
      fitRect(union, free, FIT_PAD_PX, ZOOM_RANGE[0], ZOOM_RANGE[1]),
    );
    expect(go({ kind: 'fit', ids: ['ghost'] }, geo(), visible)).toBeNull();
  });

  it('a path is framed with its line, wherever it runs; a step keeps to its strip', () => {
    // The line leaves the bottom of a long strip, far under the technique and where it leads.
    const way = [
      { x: 180, y: 148 },
      { x: 180, y: 700 },
      { x: 400, y: 700 },
    ];
    const g = geo({ wayOf: (id) => (id === 't' ? way : []) });
    expect(go({ kind: 'fit', ids: ['p', 't'] }, g, visible)).toEqual(
      fitRect({ x: 0, y: 0, w: 400, h: 700 }, free, FIT_PAD_PX, ...ZOOM_RANGE),
    );
    const step: CameraGoal = { kind: 'fit', ids: ['p', 't'], keep: ['p', 't'] };
    expect(go(step, g, visible)).toEqual(go(step, geo(), visible));
  });

  it('a part of the map is framed with its names, as big as they are at that zoom', () => {
    // Two stations far apart; their names hang 90 px out to the left and the right.
    const A: Rect = { x: 0, y: 0, w: 120, h: 56 };
    const B: Rect = { x: 800, y: 300, w: 120, h: 56 };
    const nameRect = (id: string, zoom: number): Rect | null => {
      const w = 90 / zoom;
      const h = 15 / zoom;
      if (id === 'a') return { x: A.x - w, y: 20, w, h };
      return id === 'b' ? { x: B.x + B.w, y: 320, w, h } : null;
    };
    const bounds: Rect = { x: 0, y: 0, w: 920, h: 356 };
    const fit = fitNamed(bounds, ['a', 'b'], nameRect, free, MIN_ZOOM, 3);
    const plain = fitRect(bounds, free, FIT_PAD_PX, MIN_ZOOM, 3);
    expect(fit.zoom).toBeLessThan(plain.zoom);
    for (const id of ['a', 'b']) {
      const name = nameRect(id, fit.zoom);
      if (name === null) throw new Error('no name');
      // 12 px of air, to the pixel; without this the names were cut by about 70 px.
      expect(isOccluded(screenRect(name, fit), free, 11), id).toBe(false);
      const cut = nameRect(id, plain.zoom);
      expect(isOccluded(screenRect(cut ?? name, plain), free, 0), id).toBe(true);
    }
    // Close up a name is inside its station: nothing to make room for.
    const near = fitNamed(P, ['p'], () => ALL, free, MIN_ZOOM, 3);
    expect(near).toEqual(fitRect(P, free, FIT_PAD_PX, MIN_ZOOM, 3));
  });

  it('overview: the whole map, at zoom 1 at most', () => {
    expect(go({ kind: 'overview' }, geo(), visible)).toEqual(
      fitRect(ALL, free, FIT_PAD_PX, MIN_ZOOM, 1),
    );
    const small = geo({ allRect: () => P });
    expect(go({ kind: 'overview' }, small, visible)?.zoom).toBe(1);
    expect(go({ kind: 'overview' }, geo({ allRect: () => null }), visible)).toBeNull();
  });

  it('overview: stations too far apart for one frame: the one that holds the most, never the empty middle', () => {
    // A quiz about a position with 164 cards whose names run over three lines:
    // its strip had pushed half the map 12,000 px down, and the frame stopped
    // half-way, on the line alone, with no position in sight to tap.
    const at = (x: number, y: number): Rect => ({ x, y, w: P.w, h: P.h });
    const above = { a: at(0, 0), b: at(500, 120) };
    const under = { c: at(0, 12_000), d: at(400, 12_200), e: at(700, 12_100) };
    const rects: Record<string, Rect> = { ...above, ...under };
    const ids = Object.keys(rects);
    const g = geo({
      positionIds: ids,
      nodeRect: (id) => rects[id] ?? null,
      clusterRect: (id) => (id === 'a' ? { ...P, h: 11_900 } : (rects[id] ?? null)),
      allRect: () => ({ x: 0, y: 0, w: 820, h: 12_256 }),
    });
    const held: Rect = { x: 0, y: 12_000, w: 820, h: 256 };
    const most = fitRect(held, free, FIT_PAD_PX, MIN_ZOOM, FAR_ZOOM);
    expect(go({ kind: 'overview' }, g, visible)).toEqual(most);
    expect(go({ kind: 'home' }, g, visible)).toEqual(most);
    // A part of it (a focus) keeps what it is about, the first: here with what is beside it.
    expect(go({ kind: 'overview', ids: ['c', 'a', 'e', 'd'] }, g, visible)).toEqual(most);
    expect(go({ kind: 'overview', ids: ['a', 'b', 'c', 'd', 'e'] }, g, visible)).toEqual(
      fitRect({ x: 0, y: 0, w: 620, h: 176 }, free, FIT_PAD_PX, MIN_ZOOM, FAR_ZOOM),
    );
    // A map too big for the farthest zoom on every side: the same.
    const big: Rect = { x: 0, y: 0, w: 9000, h: 9000 };
    expect(go({ kind: 'overview' }, geo(spread(big)), visible)).toEqual(
      fitRect({ x: 0, y: 0, w: P.w, h: P.h }, free, FIT_PAD_PX, MIN_ZOOM, FAR_ZOOM),
    );
  });

  it('overview: a strip too long for the farthest zoom runs out of the frame, the stations never do', () => {
    // The map of a quiz about a position with 164 cards: the frame was centred
    // on its line, and there was no position in sight to tap.
    const stations: Rect = { x: 0, y: 0, w: 900, h: 700 };
    const long: Rect = { x: 0, y: 0, w: 120, h: 9000 };
    const g = geo({
      ...spread(stations),
      allRect: () => ({ ...stations, h: long.h }),
      clusterRect: (id) => (id === 'p' ? long : id === 'q' ? { ...P, x: 780, y: 644 } : null),
    });
    const framed = fitRect(stations, free, FIT_PAD_PX, MIN_ZOOM, FAR_ZOOM);
    expect(go({ kind: 'overview' }, g, visible)).toEqual(framed);
    expect(go({ kind: 'home' }, g, visible)).toEqual(framed);
    expect(go({ kind: 'overview', ids: ['p', 'q'] }, g, visible)).toEqual(framed);
    for (const id of ['p', 'q']) {
      const rect = g.nodeRect(id);
      expect(rect !== null && isOccluded(screenRect(rect, framed), free)).toBe(false);
    }
    // One station alone: never so close that its names come back, half out of the screen.
    expect(go({ kind: 'overview', ids: ['p'] }, g, visible)?.zoom).toBe(FAR_ZOOM);
  });

  it('overview with an open strip: its names close up, only its lines from farther out', () => {
    // Room for the strip and its names at a legible zoom: they are all in the frame.
    const near = go({ kind: 'overview', ids: ['p'] }, geo(), visible);
    expect(near).toEqual(fitRect(CLUSTER, free, FIT_PAD_PX, MIN_ZOOM, 1));
    expect(near?.zoom).toBeGreaterThanOrEqual(STRIP_LEGIBLE_ZOOM);
    // No room: the names are away, and the frame holds the lines, never so close
    // that the names would come back half out of the screen.
    const wide: Rect = { ...CLUSTER, w: 1000 };
    const g = geo({ clusterRect: (_id, far = false) => (far ? FAR : wide) });
    const out = go({ kind: 'overview', ids: ['p'] }, g, visible);
    expect(out).toEqual(fitRect(FAR, free, FIT_PAD_PX, MIN_ZOOM, FAR_ZOOM));
    expect(out?.zoom).toBe(FAR_ZOOM);
  });

  it('home: the whole map while it fits; on a bigger one the remembered position, up close', () => {
    const home = (g: GoalGeometry, zoom: number): Viewport | null =>
      go({ kind: 'home' }, g, { x: 0, y: 0, zoom });
    // It fits at the farthest zoom or closer: the map itself is the best place to start.
    const whole = geo({ homeId: () => 'p' });
    expect(home(whole, 0.5)).toEqual(fitRect(ALL, free, FIT_PAD_PX, MIN_ZOOM, 1));
    const big: Rect = { x: -100, y: -100, w: 4000, h: 3000 };
    const remembered = geo({ allRect: () => big, homeId: () => 'p' });
    expect(home(remembered, 0.5)).toEqual(centreOn({ x: 60, y: 28 }, zoomForTier('region'), free));
    expect(home(remembered, 2)).toEqual(centreOn({ x: 60, y: 28 }, 2, free));
    // Nowhere to go: the overview, which for two stations a map apart is one of them.
    const gone = geo({ ...spread(big), homeId: () => 'gone' });
    expect(home(gone, 1)).toEqual(
      fitRect({ ...P, x: big.x, y: big.y }, free, FIT_PAD_PX, MIN_ZOOM, FAR_ZOOM),
    );
    expect(home(geo({ allRect: () => null }), 1)).toBeNull();
  });

  it("a big map with nothing remembered: Today's suggestion's position (plan §4.3 / §9 #5)", () => {
    // The driver's `homeId` (CameraDriver): resolveHomeId(remembered, suggestion, placed).
    const big: Rect = { x: 0, y: 0, w: 4000, h: 3000 };
    const placed = (id: string): boolean => id === 'p';
    const home = (remembered: string | null, suggested: string | null) =>
      go(
        { kind: 'home' },
        geo({ ...spread(big), homeId: () => resolveHomeId(remembered, suggested, placed) }),
        { x: 0, y: 0, zoom: 0.5 },
      );
    const regionOnP = centreOn({ x: 60, y: 28 }, zoomForTier('region'), free);
    // A fresh profile: the suggestion's position, framed like a remembered one.
    expect(home(null, 'p')).toEqual(regionOnP);
    // A remembered home that left the map falls back to the suggestion, not to the overview.
    expect(home('gone', 'p')).toEqual(regionOnP);
    // The overview only when neither is on the map.
    const overview = go({ kind: 'overview' }, geo(spread(big)), { x: 0, y: 0, zoom: 0.5 });
    expect(overview).not.toEqual(regionOnP);
    expect(home(null, null)).toEqual(overview);
    expect(home('gone', 'also_gone')).toEqual(overview);
    // The remembered position always wins over the suggestion.
    expect(resolveHomeId('p', 'q', () => true)).toBe('p');
    expect(resolveHomeId(null, 'q', () => true)).toBe('q');
    expect(resolveHomeId(null, null, () => true)).toBeNull();
  });

  it("the seed's home suggestion is Today's suggestion's position, on the map", () => {
    const view = seedView();
    const suggestion = pickSuggestion(
      { positions: SEED.positions, techniques: SEED.techniques, srsStates: SEED.srs_state },
      T0,
    );
    expect(suggestion).not.toBeNull();
    expect(view.homeSuggestion).toBe(suggestion?.technique.position_id);
    expect(view.positionIds).toContain(view.homeSuggestion);
    // Nothing to suggest (no technique): no suggestion, so home is fit-all.
    const empty = seedView(T0, (s) => ({ ...s, techniques: [] }));
    expect(empty.homeSuggestion).toBeNull();
  });

  it('with a weekly theme the home is the theme’s suggestion, like Today’s (§7)', () => {
    const weeklyThemes = [
      {
        week_start: weekKeyOf(new Date(T0)),
        position_ids: '["back_control"]',
        updated_at: T0,
      },
    ];
    const suggestion = pickSuggestion(
      {
        positions: SEED.positions,
        techniques: SEED.techniques,
        srsStates: SEED.srs_state,
        weeklyThemes,
      },
      T0,
    );
    const view = buildGraphView({
      positions: SEED.positions,
      techniques: SEED.techniques,
      srsRows: SEED.srs_state,
      concepts: SEED.concepts,
      links: SEED.technique_concepts,
      weeklyThemes,
      nowIso: T0,
    });
    // Back Control's cards and the back takes leading into it: the drill is one of them.
    const back = suggestion?.technique;
    expect(back?.position_id === 'back_control' || back?.leads_to === 'Back Control').toBe(true);
    expect(view.homeSuggestion).toBe(back?.position_id);
  });

  it('zoomBy: about the free-rect centre, clamped; null when already at the limit', () => {
    const out = go({ kind: 'zoomBy', factor: 1.3 }, geo(), visible);
    if (out === null) throw new Error('expected a viewport');
    expect(out.zoom).toBeCloseTo(1.3, 10);
    // the flow point under the free centre stays put
    const cx = free.x + free.w / 2;
    const cy = free.y + free.h / 2;
    expect((cx - out.x) / out.zoom).toBeCloseTo((cx - visible.x) / visible.zoom, 10);
    expect((cy - out.y) / out.zoom).toBeCloseTo((cy - visible.y) / visible.zoom, 10);
    expect(go({ kind: 'zoomBy', factor: 100 }, geo(), visible)?.zoom).toBe(3);
    expect(go({ kind: 'zoomBy', factor: 0.001 }, geo(), visible)?.zoom).toBe(MIN_ZOOM);
    expect(go({ kind: 'zoomBy', factor: 1.3 }, geo(), { ...visible, zoom: 3 })).toBeNull();
  });

  it('falls back to the whole stage when the free rect has no area', () => {
    const none: Rect = { x: 0, y: 56, w: 390, h: 0 };
    expect(go({ kind: 'glide', id: 't', rect: 'node' }, geo(), V1, none)).toEqual(
      centreOn(centre(T), 1, { x: 0, y: 0, w: 390, h: 844 }),
    );
  });

  it('glide: centres the node / cluster rect at the CURRENT zoom (Phase 2 spec §4.1)', () => {
    const zoomed: Viewport = { x: -300, y: 40, zoom: 1.7 };
    const node = go({ kind: 'glide', id: 't', rect: 'node' }, geo(), zoomed);
    expect(node).toEqual(centreOn(centre(T), 1.7, free));
    expect(node?.zoom).toBe(1.7);
    expect(go({ kind: 'glide', id: 'p', rect: 'cluster' }, geo(), zoomed)).toEqual(
      centreOn(centre(CLUSTER), 1.7, free),
    );
    // Glide never re-zooms, not even on the overview (unlike a reveal from there).
    const far: Viewport = { x: 0, y: 0, zoom: 0.3 };
    expect(go({ kind: 'glide', id: 'p', rect: 'cluster' }, geo({ tier: 'map' }), far)?.zoom).toBe(
      0.3,
    );
  });

  it('glide: null for an unknown id and when already within 8 screen px of the centre', () => {
    expect(GLIDE_MIN_PX).toBe(8);
    expect(go({ kind: 'glide', id: 'zzz', rect: 'node' }, geo(), V1)).toBeNull();
    const centred = centreOn(centre(T), 1, free);
    const near: Viewport = { x: centred.x + 3, y: centred.y - 4, zoom: 1 }; // |dx| + |dy| = 7
    expect(go({ kind: 'glide', id: 't', rect: 'node' }, geo(), near)).toBeNull();
    const off: Viewport = { x: centred.x + 5, y: centred.y - 4, zoom: 1 }; // 9 px
    expect(go({ kind: 'glide', id: 't', rect: 'node' }, geo(), off)).toEqual(centred);
  });

  it('exports the spring preset the driver animates with', () => {
    expect(CAMERA_SPRING).toMatchObject({ type: 'spring', visualDuration: 0.45, bounce: 0.1 });
  });
});

describe('fit with keep (a tour step): the strip framed, never below STRIP_LEGIBLE_ZOOM', () => {
  // A step: position p, its technique t, its open strip CLUSTER, and a next
  // position n that is either near (the union fits) or far (it cannot).
  const P: Rect = { x: 0, y: 0, w: 120, h: 56 };
  const T: Rect = { x: 60, y: 80, w: 120, h: 48 };
  const CLUSTER: Rect = { x: -60, y: 0, w: 240, h: 200 };
  const NEAR: Rect = { x: 190, y: 20, w: 120, h: 56 };
  const FAR: Rect = { x: 1800, y: 900, w: 120, h: 56 };

  function stepGeo(next: Rect, strip = CLUSTER, tech = T): GoalGeometry {
    const rects: Record<string, Rect> = { p: P, t: tech, n: next };
    return {
      tier: 'map',
      positionIds: ['p', 'n'],
      kindOf: (id) => (id === 't' ? 'technique' : id in rects ? 'position' : null),
      nodeRect: (id) => rects[id] ?? null,
      // Positions own a cluster; a technique's is its own row (buildGeometry).
      clusterRect: (id) => (id === 'p' ? strip : (rects[id] ?? null)),
      stripRect: () => strip,
      nameRect: () => null,
      wayOf: () => [],
      allRect: () => null,
      homeId: () => null,
    };
  }

  const free = FREE_HALF;
  const mapV: Viewport = { x: 0, y: 0, zoom: 0.3 };
  const step: CameraGoal = { kind: 'fit', ids: ['p', 't', 'n'], keep: ['p', 't'] };
  const go = (goal: CameraGoal, next: Rect, range = ZOOM_RANGE): Viewport | null =>
    resolveGoal(goal, stepGeo(next), free, mapV, PHONE, range);

  function boxOf(...rs: Rect[]): Rect {
    const x0 = Math.min(...rs.map((r) => r.x));
    const y0 = Math.min(...rs.map((r) => r.y));
    const x1 = Math.max(...rs.map((r) => r.x + r.w));
    const y1 = Math.max(...rs.map((r) => r.y + r.h));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  it('near next: a plain fit of the ids AND the whole strip (alternatives included)', () => {
    const out = go(step, NEAR);
    expect(out).toEqual(fitRect(boxOf(P, T, NEAR, CLUSTER), free, FIT_PAD_PX, MIN_ZOOM, 3));
    expect(out?.zoom).toBeGreaterThanOrEqual(STRIP_LEGIBLE_ZOOM);
  });

  it('far next: holds the floor, keeps the strip inside the free rect, leans toward next', () => {
    // Without keep the same union is an overview (the plain fit a path preview still uses).
    const plain = go({ kind: 'fit', ids: ['p', 't', 'n'] }, FAR);
    expect(tierAt(plain?.zoom ?? 0)).toBe('map');

    const out = go(step, FAR);
    if (out === null) throw new Error('expected a viewport');
    expect(out.zoom).toBe(STRIP_LEGIBLE_ZOOM);
    const bounds = boxOf(P, T, FAR, CLUSTER);
    expect(out).toEqual(
      nudgeToFree(CLUSTER, free, centreOn(centre(bounds), STRIP_LEGIBLE_ZOOM, free), FIT_PAD_PX),
    );
    // Every stop of the strip (the ghosted technique and the alternatives) is on screen.
    const strip = screenRect(CLUSTER, out);
    expect(isOccluded(strip, free, FIT_PAD_PX)).toBe(false);
    // It leans: the strip is pushed into the corner AWAY from the next position
    // (down-right here), so the rest of the frame looks along the route.
    expect(strip.x).toBeCloseTo(free.x + FIT_PAD_PX, 6);
    expect(strip.y).toBeCloseTo(free.y + FIT_PAD_PX, 6);
    expect(isOccluded(screenRect(FAR, out), free, 0)).toBe(true); // the wedge points at it
  });

  it('a strip too tall for the room shows its top; a technique farther down comes into sight', () => {
    const TALL: Rect = { ...CLUSTER, h: 700 };
    const at = (tech: Rect): Viewport => {
      const out = resolveGoal(step, stepGeo(FAR, TALL, tech), free, mapV, PHONE, ZOOM_RANGE);
      if (out === null) throw new Error('expected a viewport');
      expect(out.zoom).toBe(STRIP_LEGIBLE_ZOOM);
      return out;
    };
    // In the middle, as a rect too large used to be, the station stood behind the toolbar.
    const near = at(T);
    expect(screenRect(P, near).y).toBeCloseTo(free.y + FIT_PAD_PX, 6);
    expect(isOccluded(screenRect(T, near), free, FIT_PAD_PX)).toBe(false);
    // The technique is what the step is about: the station gives way to it, no more than it must.
    const low: Rect = { ...T, y: 600 };
    const deep = screenRect(low, at(low));
    expect(deep.y + deep.h).toBeCloseTo(free.y + free.h - FIT_PAD_PX, 6);
  });

  it('the floor honours the zoom range; unknown keep ids fall back to the plain fit', () => {
    expect(go(step, FAR, [0.1, 0.6])?.zoom).toBe(0.6);
    expect(go({ kind: 'fit', ids: ['p', 't', 'n'], keep: ['gone'] }, FAR)).toEqual(
      fitRect(boxOf(P, T, FAR), free, FIT_PAD_PX, MIN_ZOOM, 3),
    );
  });
});

describe('unparkViewport (the viewport an Activity show restores)', () => {
  const parked = { viewport: { x: -120.25, y: 33.5, zoom: 1.143 }, size: { w: 390, h: 700 } };

  it('gives the exact viewport back when the stage size is unchanged (no float drift)', () => {
    expect(unparkViewport(parked, { w: 390, h: 700 })).toBe(parked.viewport);
  });

  it('keeps the same flow point under the stage centre at the same zoom after a resize', () => {
    const size = { w: 844, h: 330 }; // rotated while hidden
    const next = unparkViewport(parked, size);
    expect(next.zoom).toBe(parked.viewport.zoom);
    expect(flowCentre(next, size).x).toBeCloseTo(flowCentre(parked.viewport, parked.size).x, 9);
    expect(flowCentre(next, size).y).toBeCloseTo(flowCentre(parked.viewport, parked.size).y, 9);
  });

  it('returns a park measured on a zero-sized stage as it was', () => {
    const zero = { viewport: { x: 5, y: 6, zoom: 0.5 }, size: { w: 0, h: 700 } };
    expect(unparkViewport(zero, { w: 390, h: 700 })).toBe(zero.viewport);
  });
});

// ─── What each mode frames, on the seed's real map ───────────────────────────

describe('the camera frames above what stands on the map (SPEC §7)', () => {
  const GRAPH = join(dirname(fileURLToPath(import.meta.url)), '../src/app/screens/graph');
  const read = (rel: string): string => readFileSync(join(GRAPH, rel), 'utf8');
  const seed = seedView();
  const layout = firstLayout(seed);
  /** The map just opened there: the overview. */
  const on = (at: Screen): Harness => createHarness(seed, { ...landedOn(at, layout), tier: 'map' });

  /** The view of `goal` from state `ui`, as the driver aims it once the plan of the map is there. */
  function aim(
    goal: CameraGoal,
    ui: GraphUi,
    at: Screen,
    from: Viewport = V1,
  ): { v: Viewport; free: Rect; geo: GoalGeometry } {
    const geo = buildGeometry(seed, ui, () => null, aroundOf(seed, ui, at));
    const free = freeRect(at.size, {
      cover: coverOf(ui, seed, TOUR_CARD_IDLE, DOCK_PX),
      isDesktop: at.isDesktop,
      topPx: at.topPx,
      hudTop: hudTopPx(ui, goal.kind, ROW_PX),
    });
    const v = resolveGoal(goal, geo, free, from, at.size, ZOOM_RANGE);
    return { v: v ?? from, free, geo };
  }

  const lastGoal = (h: Harness): CameraGoal => {
    const fx = h.of('camera').at(-1);
    if (fx === undefined) throw new Error('no camera goal');
    return fx.goal;
  };

  /** The stations `ids` whose box or name is not whole in the free room (close up, it is in the box). */
  function cut(ids: readonly string[], seen: ReturnType<typeof aim>, margin = 0): string[] {
    const { v, free, geo } = seen;
    return ids.filter((id) => {
      const station = geo.nodeRect(id);
      const name = geo.nameRect(id, v.zoom);
      if (station === null || name === null) throw new Error(`${id} is nowhere`);
      const boxes = v.zoom < STRIP_LEGIBLE_ZOOM ? [station, name] : [station];
      return boxes.some((r) => isOccluded(screenRect(r, v), free, margin));
    });
  }

  it('mirrors the sizes in the stylesheets', () => {
    const css = read('graph.css');
    // The pills: 48 px (`--touch`), 14 px from the edge, and 10 px of air.
    expect(css).toMatch(/\.g-pills \{[^}]*bottom: calc\(14px \+ var\(--g-sheet-lift\)\);/);
    expect(css).toMatch(/\.g-pill \{[^}]*min-height: var\(--touch\);/);
    expect(CHROME_BOTTOM_PX).toBe(14 + 48 + 10);
    expect(css).toMatch(/\.g-panel \{[^}]*width: 400px;/);
    expect(PANEL_PX).toBe(400);
  });

  it('a mode that speaks under the toolbar takes the row; the chips only from a frame', () => {
    const plain = on(SCREENS.phone);
    for (const kind of [
      'reveal',
      'fit',
      'overview',
      'home',
      'glide',
      'detail',
      'zoomBy',
    ] as const) {
      expect(hudTopPx(plain.state(), kind, ROW_PX), kind).toBe(0);
    }
    for (const action of [{ type: 'recall/toggle' }, { type: 'lens/toggle' }] as const) {
      const h = on(SCREENS.phone);
      h.dispatch(action);
      for (const kind of ['reveal', 'overview'] as const) {
        expect(hudTopPx(h.state(), kind, ROW_PX), `${action.type} ${kind}`).toBe(ROW_PX);
      }
    }
    // The trail's chips are ordinary browsing: a tap does not move the camera for
    // them (G5), but a frame would park its highest name under them.
    const h = on(SCREENS.phone);
    for (const id of ['half_guard_bottom', 'mount', 'back_control']) {
      h.dispatch({ type: 'navigate', id });
    }
    expect(hudTopPx(h.state(), 'reveal', ROW_PX)).toBe(0);
    for (const kind of ['fit', 'overview', 'home'] as const) {
      expect(hudTopPx(h.state(), kind, ROW_PX), kind).toBe(ROW_PX);
    }
    // A quiz speaks in its card: the row is the map's.
    const quiz = on(SCREENS.phone);
    quiz.dispatch({ type: 'quiz/start' });
    expect(hudTopPx(quiz.state(), 'overview', ROW_PX)).toBe(0);
  });

  it('the plan of the lines comes after the goal: what was framed is framed again with it', () => {
    // The names change sides, and a path's line is there at last. A reveal only nudges.
    expect([...FRAMES].sort()).toEqual(['fit', 'home', 'overview']);
    const driver = read('motion/CameraDriver.tsx');
    expect(driver).toMatch(
      /if \(last === null \|\| !FRAMES\.has\(last\.goal\.kind\)\) return;\s*if \(performance\.now\(\) - last\.at < PLAN_LATE_MS\) run\(/,
    );
    // Where it already is, the camera stays: under reduced motion each goal is a cut and a fade.
    expect(driver).toMatch(/if \(to === null \|\| sameViewport\(to, from\)\) \{/);
    expect(read('GraphCanvas.tsx')).toMatch(
      /\(\) => \(\{ sides: plan\.sides, lines: plan\.closed, open: plan\.open, px \}\),/,
    );
  });

  it('a row that comes in or grows: what was framed is framed again, under it', () => {
    // The mastery legend, recall's words: turning them on is no camera goal of its own.
    for (const kind of ['overview', 'home', 'fit'] as const) {
      expect(aimsAgain(kind, true), kind).toBe(true);
      expect(aimsAgain(kind, false), `${kind}, on its way`).toBe(true);
    }
    // A reveal moves as little as can be from where the camera is: on its way, it would stop short.
    expect(aimsAgain('reveal', true)).toBe(true);
    expect(aimsAgain('reveal', false)).toBe(false);
    // The rest would jump, or zoom once more.
    for (const kind of ['zoomBy', 'glide', 'detail'] as const) {
      expect(aimsAgain(kind, true), kind).toBe(false);
    }
    const driver = read('motion/CameraDriver.tsx');
    expect(driver).toMatch(
      /const grew = rowPx > rowRef\.current;[\s\S]{0,160}aimsAgain\(last\.goal\.kind,[\s\S]{0,90}run\(last\.goal, last\.intent\)/,
    );
  });

  it('the mastery legend over the whole map: no station and no name is under it', () => {
    const at = SCREENS.phone;
    const h = on(at);
    h.dispatch({ type: 'overview' });
    const goal = lastGoal(h);
    h.dispatch({ type: 'lens/toggle' });
    const seen = aim(goal, h.state(), at);
    expect(seen.free.y).toBe(at.topPx + ROW_PX);
    expect(cut(seed.positionIds, seen)).toEqual([]);
  });

  it('only the camera passes the row: the stage’s other readers keep the plain room', () => {
    for (const file of ['GraphCanvas.tsx', 'GraphScreen.tsx', 'overlays/Wedges.tsx']) {
      const calls = [...read(file).matchAll(/freeRect\(([\s\S]*?)\);/g)].map((m) => m[1] ?? '');
      expect(calls.length, file).toBeGreaterThan(0);
      for (const call of calls) expect(call, file).not.toContain('hudTop');
    }
    expect(read('motion/CameraDriver.tsx')).toMatch(
      /hudTop: hudTopPx\(ui, goal\.kind, rowRef\.current\),/,
    );
  });

  it('the whole map: every station and every name, off the edges, with nothing in hand', () => {
    for (const at of [SCREENS.phone, SCREENS.small, SCREENS.desktop]) {
      const h = on(at);
      h.dispatch({ type: 'overview' });
      const seen = aim(lastGoal(h), h.state(), at);
      const where = `${at.size.w}x${at.size.h}`;
      // 12 px of air: "Turtle Attack" used to touch the edge of a phone.
      expect(cut(seed.positionIds, seen, 11), where).toEqual([]);
      expect(seen.v.zoom, where).toBeGreaterThan(MIN_ZOOM);
      expect(seen.v.zoom, where).toBeLessThanOrEqual(1);
    }
    // A phone on its side is too low for the map: its middle, as far out as it goes.
    const h = on(SCREENS.landscape);
    h.dispatch({ type: 'overview' });
    const { v, geo, free } = aim(lastGoal(h), h.state(), SCREENS.landscape);
    expect(v.zoom).toBe(MIN_ZOOM);
    const all = screenRect(geo.allRect(true) ?? free, v);
    // (In the middle with its names, which hang out a little more on one side.)
    expect(Math.abs(centre(all).x - centre(free).x)).toBeLessThan(10);
  });

  it('a focus: all its stations and their names, above its card (degree 1 and 2)', () => {
    let frames = 0;
    let coveredWithout = 0;
    for (const at of [SCREENS.phone, SCREENS.small, SCREENS.desktop]) {
      for (const id of seed.positionIds) {
        for (const degree of [1, 2] as const) {
          const h = on(at);
          h.dispatch({ type: 'focus/set', id, degree });
          const goal = lastGoal(h);
          if (goal.kind !== 'overview' || goal.ids === undefined)
            throw new Error(`${id}: no frame`);
          expect(goal.ids).toContain(id);
          const ui = h.state();
          const seen = aim(goal, ui, at);
          const where = `${id} d${degree} ${at.size.w}x${at.size.h}`;
          if (seen.v.zoom > MIN_ZOOM) expect(cut(goal.ids, seen), where).toEqual([]);
          frames += 1;
          // Aimed at the room without the card, some of it would be under the card.
          const bare = freeRect(at.size, { cover: null, isDesktop: at.isDesktop, topPx: at.topPx });
          const v = resolveGoal(goal, seen.geo, bare, V1, at.size, ZOOM_RANGE);
          if (v === null) throw new Error(`${where}: no viewport`);
          if (cut(goal.ids, { ...seen, v }).length > 0) coveredWithout += 1;
        }
      }
    }
    expect(frames).toBe(3 * 2 * seed.positionIds.length);
    expect(coveredWithout).toBeGreaterThan(10);
  });

  it.each([
    ['phone', SCREENS.phone],
    ['desktop', SCREENS.desktop],
  ])('a path preview on a %s: its ends, its stops and its whole line, above its card', (_, at) => {
    let previews = 0;
    let ways = 0;
    for (const from of seed.positionIds) {
      for (const to of seed.positionIds) {
        if (from === to) continue;
        const h = on(at);
        h.dispatch({ type: 'focus/set', id: from });
        h.clear();
        h.dispatch({ type: 'preview/set', id: to });
        const ui = h.state();
        if (ui.pathPreview === null) continue;
        previews += 1;
        const goal = lastGoal(h);
        if (goal.kind !== 'fit') throw new Error(`${from} → ${to}: no frame`);
        const seen = aim(goal, ui, at);
        const stations = goal.ids.filter((id) => seed.positionIds.includes(id));
        const where = `${from} → ${to}`;
        expect(stations, where).toContain(from);
        expect(stations, where).toContain(to);
        if (seen.v.zoom > MIN_ZOOM) expect(cut(stations, seen), where).toEqual([]);
        for (const id of goal.ids) {
          const rect = seen.geo.nodeRect(id);
          if (rect === null) throw new Error(`${where}: ${id} is nowhere`);
          expect(isOccluded(screenRect(rect, seen.v), seen.free, 0), `${where}: ${id}`).toBe(false);
          for (const { x, y } of seen.geo.wayOf(id)) {
            ways += 1;
            const point = screenRect({ x, y, w: 0, h: 0 }, seen.v);
            expect(isOccluded(point, seen.free, 0), `${where}: the line of ${id}`).toBe(false);
          }
        }
      }
    }
    expect(previews).toBeGreaterThan(10);
    expect(ways).toBeGreaterThan(100);
  });

  it('a quiz question: every station that may be the answer is there to tap, above its card', () => {
    for (const at of [SCREENS.phone, SCREENS.small, SCREENS.desktop]) {
      const h = on(at);
      h.dispatch({ type: 'quiz/start' });
      for (let n = 0; n < 3; n += 1) {
        const goal = lastGoal(h);
        expect(goal).toEqual({ kind: 'overview' });
        const ui = h.state();
        const seen = aim(goal, ui, at);
        const where = `question ${n + 1} ${at.size.w}x${at.size.h}`;
        for (const id of seed.positionIds) {
          const rect = seen.geo.nodeRect(id);
          if (rect === null) throw new Error(`${where}: ${id} is nowhere`);
          expect(isOccluded(screenRect(rect, seen.v), seen.free, 0), `${where}: ${id}`).toBe(false);
        }
        const answer = ui.quiz?.questions[ui.quiz.index]?.answer ?? '';
        h.dispatch({ type: 'quiz/pick', positionId: answer });
        h.clear();
        h.dispatch({ type: 'quiz/next' });
      }
    }
  });

  it('a tapped position: the top of its strip above its card, its names across the screen', () => {
    for (const at of [SCREENS.phone, SCREENS.small, SCREENS.landscape]) {
      for (const id of seed.positionIds) {
        const h = on(at);
        h.dispatch({ type: 'node/tap', id });
        const ui = h.state();
        const goal = lastGoal(h);
        expect(goal).toEqual({ kind: 'reveal', id, rect: 'cluster' });
        // From the overview: the farthest way to come.
        const seen = aim(goal, ui, at, { x: 0, y: 0, zoom: 0.4 });
        const where = `${id} ${at.size.w}x${at.size.h}`;
        expect(dockOf(ui, seed), where).toEqual({ kind: 'position', id });
        expect(positionInHand(ui, seed)).toBe(id);
        expect(tierFor(seen.v.zoom, 'map'), where).not.toBe('map');
        const station = seen.geo.nodeRect(id);
        const strip = seen.geo.stripRect(id);
        if (station === null || strip === null) throw new Error(`${where}: nowhere`);
        const s = screenRect(station, seen.v);
        expect(s.y, where).toBeGreaterThanOrEqual(seen.free.y);
        const box = screenRect(strip, seen.v);
        const fits = box.w <= seen.free.w - 2 * STRIP_MARGIN_PX + 1e-6;
        // Only a strip wider than the screen at the legible zoom is cut, and by a
        // few px of its names on both sides alike (320 px: Closed Guard's).
        if (!fits) {
          expect(seen.v.zoom, where).toBe(STRIP_LEGIBLE_ZOOM);
          expect(box.w - seen.free.w, where).toBeLessThan(12);
          expect(box.x + box.w / 2, where).toBeCloseTo(seen.free.w / 2, 6);
        } else {
          expect(box.x, where).toBeGreaterThanOrEqual(STRIP_MARGIN_PX - 1e-6);
          expect(box.x + box.w, where).toBeLessThanOrEqual(seen.free.w - STRIP_MARGIN_PX + 1e-6);
        }
        expect(stripOf(seed, id).bottom > 0, where).toBe(
          (seed.nodes.get(id)?.children.length ?? 0) > 0,
        );
      }
    }
  });

  it('recall’s row: a technique revealed there comes below it', () => {
    const at = SCREENS.phone;
    const h = on(at);
    h.dispatch({ type: 'node/tap', id: 'half_guard_bottom' });
    h.dispatch({ type: 'recall/toggle' });
    const ui = h.state();
    const tech = seed.nodes.get('half_guard_bottom')?.children[0] ?? '';
    const goal: CameraGoal = { kind: 'reveal', id: tech, rect: 'node' };
    const { geo } = aim(goal, ui, at);
    const rect = geo.nodeRect(tech);
    if (rect === null) throw new Error('nowhere');
    const base = { cover: null, isDesktop: false, topPx: at.topPx };
    const plain = freeRect(at.size, base);
    const below = freeRect(at.size, { ...base, hudTop: hudTopPx(ui, 'reveal', ROW_PX) });
    // The camera left it just under the toolbar: behind recall's words.
    const c = centre(rect);
    const now: Viewport = { x: plain.w / 2 - c.x, y: plain.y + 20 - rect.y, zoom: 1 };
    const there = screenRect(rect, now);
    expect(there.y).toBeLessThan(plain.y + ROW_PX);
    expect(isOccluded(there, plain)).toBe(false);
    const v = resolveGoal(goal, geo, below, now, at.size, ZOOM_RANGE);
    if (v === null) throw new Error('it stayed behind the words');
    expect(screenRect(rect, v).y).toBeGreaterThanOrEqual(plain.y + ROW_PX);
  });

  it('every camera effect of the store is a goal the driver knows', () => {
    const kinds = new Set<GraphEffect['kind']>();
    const h = on(SCREENS.phone);
    for (const action of [
      { type: 'node/tap', id: 'mount' },
      { type: 'node/doubleTap', id: 'mount' },
      { type: 'overview' },
      { type: 'quiz/start' },
    ] as const) {
      h.dispatch(action);
      for (const fx of h.effects) kinds.add(fx.kind);
      expect(h.of('camera').at(-1), action.type).toBeDefined();
    }
    expect(kinds).toContain('camera');
  });
});

/**
 * Camera math (Phase 1 spec §6, design plan §4.5 "camera nudges only if the
 * node would sit under the sheet") — pure. The CameraDriver (T5) turns a
 * resolved `Viewport` into one spring or one fly; nothing here touches React
 * Flow, React or the DOM.
 *
 * Coordinate spaces: FLOW rects are node/cluster boxes in graph units;
 * SCREEN rects are pixels inside the `.g-stage` element; a `Viewport` is
 * React Flow's `{ x, y, zoom }` (screen = flow · zoom + translation). The
 * FREE rect is the part of the stage not covered by the toolbar, by what
 * stands at the bottom (a sheet, or the card of what is in hand: dock.ts) or
 * by the side panel (desktop). A sheet is read from its DETENT TOKEN, never
 * measured (G3), so the camera goal and the sheet land in the same commit.
 *
 * `CameraGoal` and `SheetDetent` are declared here (T2) and re-exported by
 * graphStore.ts (T3) — types only, no runtime coupling.
 */
import { cameraSpring } from '../../../ui/motion';
import type { Rect, XY } from '../geometry';
import { chipsShown } from '../dock';
import { FAR_ZOOM, FIT_MARGIN } from '../layout/grid';
import { zoomForTier, type Tier } from '../tiers';

export type { Rect, XY };
export { zoomForTier };

export type SheetDetent = 'peek' | 'half' | 'full';

/** What covers the bottom of the stage: a sheet at its detent, or a card this many px high. */
export type Cover = SheetDetent | number;

export type CameraGoal =
  /** Nudge only if occluded (G5, G10); closer or farther only for an open strip's names. */
  | { kind: 'reveal'; id: string; rect: 'node' | 'cluster' }
  /** A double tap: up to zoomForTier('detail'), as long as its strip's names are whole. */
  | { kind: 'detail'; id: string }
  /**
   * Fit ids inside the free rect. `keep` (a tour step: its position and
   * technique) adds the CLUSTER of each id to the fit (a station and its open
   * strip) and floors the zoom at `STRIP_LEGIBLE_ZOOM`: when the whole union
   * needs less, the camera holds that zoom, keeps the clusters inside the free
   * rect and leans toward the rest of the union.
   */
  | { kind: 'fit'; ids: string[]; keep?: string[] }
  /** The whole map, or only these positions with their strips; no closer than zoom 1. */
  | { kind: 'overview'; ids?: readonly string[] }
  /**
   * Where a session starts: the whole map while its stations are still targets;
   * on a bigger one, `homeId()` at Region zoom (the remembered position, else
   * Today's suggestion's — effects `resolveHomeId`; plan §4.3 / §9 #5).
   */
  | { kind: 'home' }
  /** Toolbar ± about the free-rect centre. */
  | { kind: 'zoomBy'; factor: number }
  /**
   * Centre a node or its cluster in the free rect at the CURRENT zoom
   * (Phase 2 spec §4.1: portal chip, wedge tap, back to focus / step).
   */
  | { kind: 'glide'; id: string; rect: 'node' | 'cluster' };

export interface Size {
  w: number;
  h: number;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

/**
 * Sheet v2 detent sizes — MIRRORS `SHEET_DETENTS` in src/app/ui/kit/Sheet.tsx
 * (peek is px, half/full are fractions of the sheet's frame). Duplicated so
 * this module stays React-free; tests/graph-camera.test.ts asserts parity
 * with the kit. The graph mounts its sheet with `bottomInset` = the tab bar,
 * so the frame IS the stage and `sheetInsetPx(detent, stage height)` is
 * exactly what the sheet covers.
 */
export const SHEET_INSET = { peek: 88, half: 0.55, full: 0.92 } as const;

/** Desktop right panel width (`.g-panel`). */
export const PANEL_PX = 400;
/**
 * The pills along the stage's bottom edge (graph.css `.g-pills`: 48 px and the
 * 14 px under them, plus a little air). With nothing taller there the free rect
 * stops above them, so an open strip never parks a stop under a control
 * (checklist F6).
 */
export const CHROME_BOTTOM_PX = 72;
/**
 * Zoom a reveal from Map tier lands at, at most (G10, checklist F1/F3): the
 * Region target, where positions render at 64 px — less when an open strip is
 * too wide for the screen there (`stripZoom`).
 */
export const REGION_ENTRY_ZOOM = zoomForTier('region');
/**
 * The lowest zoom at which an open strip is legible and live, the floor of a
 * `fit` with `keep` (a tour step, Phase 2 plan item 1) and of a reveal: its
 * names are 12 px on screen, the widest strip (404 flow px with its names)
 * still fits a 360 px screen, and it is past the Map → Region hysteresis edge
 * (`tierFor` leaves Map from 48/56 ≈ 0.857), so a step framed from the
 * overview renders its ghosted technique and its tappable alternatives. Below
 * it, Map tier hides techniques and makes them inert. Lower than
 * REGION_ENTRY_ZOOM on purpose: a step keeps as much of its route in view as
 * legibility allows.
 */
export const STRIP_LEGIBLE_ZOOM = 0.86;
/** Occlusion margin: a node is "free" only with this much clearance inside the free rect. */
export const OCCLUSION_MARGIN_PX = 16;
/** The same at the sides of an open strip: its own box has air around the names already. */
export const STRIP_MARGIN_PX = 4;
/** Padding of every fit: the one the plan of the map placed the names for (lines/plan.ts). */
export const FIT_PAD_PX = FIT_MARGIN;
/** The same around a part of the map with its names: they end where they end. */
const NAME_PAD_PX = 12;
/**
 * A `glide` whose target is already within this many screen px of the
 * centre (|dx| + |dy|) does not move — "nothing animates on actions repeated
 * dozens of times" (G5).
 */
export const GLIDE_MIN_PX = 8;
/** Beyond this screen-space travel (× viewport diagonal) or zoom ratio the camera flies (G4). */
export const FLY_TRAVEL_DIAGONALS = 1.5;
export const FLY_ZOOM_RATIO = 2.5;

/**
 * The one camera spring (plan §4.7: 450 ms, bounce 0.1) — defined in
 * src/app/ui/motion.ts (the single home of spring presets) and re-exported
 * here as the driver's transition for `animate(cx | cy | lz, …)`.
 */
export const CAMERA_SPRING = cameraSpring;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Viewport pixels the sheet covers at a detent (same arithmetic as the kit's `sheetVisibleHeight`). */
export function sheetInsetPx(detent: SheetDetent, viewportH: number): number {
  if (detent === 'peek') return Math.min(SHEET_INSET.peek, viewportH);
  return Math.round(viewportH * SHEET_INSET[detent]);
}

/** The px `cover` takes of a stage this high. */
export function coverPx(cover: Cover | null, viewportH: number): number {
  if (cover === null) return 0;
  return typeof cover === 'number' ? Math.min(cover, viewportH) : sheetInsetPx(cover, viewportH);
}

/**
 * The goals that frame a part of the map, or all of it: they end in the same
 * place wherever the camera comes from, so they may be aimed again.
 */
export const FRAMES: ReadonlySet<CameraGoal['kind']> = new Set(['fit', 'overview', 'home']);

/**
 * The px the row under the toolbar (recall's words, the legend, the chips;
 * `rowPx` as measured, overlays/rowHeight.ts) takes off the top of the free rect
 * while a mode speaks there: a goal that ignored it parked its target under the
 * mode's words. The chips of the filters and the trail count for a goal that
 * frames, whose highest name they would cover, and for no other: they are a
 * short row of ordinary browsing, and a full-width band for them would move the
 * camera on plain taps (G5).
 */
export function hudTopPx(
  ui: Parameters<typeof chipsShown>[0],
  goal: CameraGoal['kind'],
  rowPx: number,
): number {
  return ui.recall.on || ui.lens || (FRAMES.has(goal) && chipsShown(ui)) ? rowPx : 0;
}

/**
 * Whether the last goal is aimed again when that row comes in, or grows (recall
 * and the lens are turned on from a menu, with no goal of their own). A reveal
 * moves as little as can be from where the camera is, so on its way it is left
 * alone; the rest would jump.
 */
export const aimsAgain = (goal: CameraGoal['kind'], atRest: boolean): boolean =>
  FRAMES.has(goal) || (goal === 'reveal' && atRest);

/**
 * Screen rect the graph may use. Desktop: the side panel takes `PANEL_PX` on
 * the right (spec §6 — the panel is part of the desktop layout whether or not
 * something is open in it). `cover` is what stands at the bottom, and `topPx`
 * the toolbar band. The bottom never reaches into the pills
 * (`CHROME_BOTTOM_PX`), whichever of the two covers more. `hudTop` (the
 * camera's only) takes a mode's row off as well — unless that would leave no
 * height at all (a phone in landscape with a half sheet), where the plain rect
 * is the better aim than the whole stage `resolveGoal` falls back to.
 */
export function freeRect(
  size: Size,
  o: { cover: Cover | null; isDesktop: boolean; topPx: number; hudTop?: number },
): Rect {
  const inset = Math.max(coverPx(o.cover, size.h), CHROME_BOTTOM_PX);
  const free: Rect = {
    x: 0,
    y: o.topPx,
    w: o.isDesktop ? Math.max(0, size.w - PANEL_PX) : size.w,
    h: Math.max(0, size.h - o.topPx - inset),
  };
  const hud = o.hudTop ?? 0;
  if (hud === 0 || free.h <= hud) return free;
  return { x: free.x, y: free.y + hud, w: free.w, h: free.h - hud };
}

/** Flow rect → screen rect under a viewport. */
export function screenRect(flow: Rect, v: Viewport): Rect {
  return {
    x: flow.x * v.zoom + v.x,
    y: flow.y * v.zoom + v.y,
    w: flow.w * v.zoom,
    h: flow.h * v.zoom,
  };
}

/** A SCREEN rect is occluded unless it sits inside `free` with `margin` clearance on every side. */
export function isOccluded(r: Rect, free: Rect, margin = OCCLUSION_MARGIN_PX): boolean {
  return (
    r.x < free.x + margin ||
    r.y < free.y + margin ||
    r.x + r.w > free.x + free.w - margin ||
    r.y + r.h > free.y + free.h - margin
  );
}

/**
 * Minimal 1-D shift that brings [lo, lo + len] inside [flo + margin, flo + flen −
 * margin]. Too large for that, it is centred, or `down` the screen shows its
 * top: that is where a strip's station is.
 */
function axisNudge(
  lo: number,
  len: number,
  flo: number,
  flen: number,
  margin: number,
  down = false,
): number {
  const inner = flen - 2 * margin;
  if (len > inner) return down ? flo + margin - lo : flo + flen / 2 - (lo + len / 2);
  if (lo < flo + margin) return flo + margin - lo;
  if (lo + len > flo + flen - margin) return flo + flen - margin - (lo + len);
  return 0;
}

/**
 * The viewport that shows FLOW rect `r` inside `free` with the smallest
 * translation and the zoom unchanged (G5). Returns `v` ITSELF when `r` is
 * already free (callers compare by reference → "camera does not move"). A rect
 * larger than the free area is in its middle across, and shows its top.
 */
export function nudgeToFree(
  r: Rect,
  free: Rect,
  v: Viewport,
  margin = OCCLUSION_MARGIN_PX,
): Viewport {
  const s = screenRect(r, v);
  if (!isOccluded(s, free, margin)) return v;
  const dx = axisNudge(s.x, s.w, free.x, free.w, margin);
  const dy = axisNudge(s.y, s.h, free.y, free.h, margin, true);
  return { x: v.x + dx, y: v.y + dy, zoom: v.zoom };
}

/**
 * The viewport that shows FLOW rect `r` and the whole width of the strip it is
 * in: moved as little as can be, farther out only when the names would be cut
 * off at the sides. `v` ITSELF when there is nothing to do.
 */
export function showStrip(
  r: Rect,
  strip: Rect,
  free: Rect,
  v: Viewport,
  from: { zoom: number; centred: boolean },
): Viewport {
  const zoom = stripZoom(strip, free, from.zoom);
  const box = { x: strip.x, y: r.y, w: strip.w, h: r.h };
  const still = !from.centred && zoom === v.zoom;
  const at = still ? v : centreOn(centre(box), zoom, free);
  const s = screenRect(box, at);
  const dx = axisNudge(s.x, s.w, free.x, free.w, STRIP_MARGIN_PX);
  const dy = axisNudge(s.y, s.h, free.y, free.h, OCCLUSION_MARGIN_PX, true);
  if (still && dx === 0 && dy === 0) return v;
  return { x: at.x + dx, y: at.y + dy, zoom };
}

/** `want`, or as close as the whole strip allows; never so far that its names cannot be read. */
export function stripZoom(strip: Rect, free: Rect, want: number): number {
  const fits = (free.w - 2 * STRIP_MARGIN_PX) / strip.w;
  return Math.min(want, Math.max(fits, STRIP_LEGIBLE_ZOOM));
}

/** Viewport that puts FLOW point `flow` at the centre of `free` at `zoom`. */
export function centreOn(flow: XY, zoom: number, free: Rect): Viewport {
  return { x: free.x + free.w / 2 - flow.x * zoom, y: free.y + free.h / 2 - flow.y * zoom, zoom };
}

/** Viewport that fits FLOW `bounds` inside `free` with `pad` px, zoom clamped to [minZ, maxZ]. */
export function fitRect(
  bounds: Rect,
  free: Rect,
  pad: number,
  minZ: number,
  maxZ: number,
): Viewport {
  const availW = Math.max(1, free.w - 2 * pad);
  const availH = Math.max(1, free.h - 2 * pad);
  const zx = bounds.w > 0 ? availW / bounds.w : Infinity;
  const zy = bounds.h > 0 ? availH / bounds.h : Infinity;
  const zoom = clamp(Math.min(zx, zy), minZ, maxZ);
  return centreOn(centre(bounds), zoom, free);
}

/**
 * `fitRect` with the names of the stations `ids` in sight, off the edges. A
 * name is as big on screen at any zoom, so the farther out, the more of the map
 * it takes: each round makes room for the names as they are at the last one's
 * zoom, and six settle it to the pixel. Close up a name is in its station.
 */
export function fitNamed(
  bounds: Rect,
  ids: readonly string[],
  nameRect: GoalGeometry['nameRect'],
  free: Rect,
  minZ: number,
  maxZ: number,
): Viewport {
  let fit = fitRect(bounds, free, FIT_PAD_PX, minZ, maxZ);
  for (let round = 0; round < 6 && fit.zoom < STRIP_LEGIBLE_ZOOM; round += 1) {
    const { zoom } = fit;
    const names = rectsOf(ids, (id) => nameRect(id, zoom));
    const all = union([bounds, ...names]);
    if (all !== null) fit = fitRect(all, free, NAME_PAD_PX, minZ, zoom);
  }
  return fit;
}

/**
 * The whole map, or the positions `ids` with their names. Close enough to read
 * an open strip, the frame takes its names in; farther out only its lines are
 * drawn, and the frame needs no more than them.
 */
function fitMap(
  geo: GoalGeometry,
  ids: readonly string[] | undefined,
  free: Rect,
  minZ: number,
  maxZ: number,
): Viewport | null {
  const boxes = (far: boolean): Rect | null =>
    ids === undefined ? geo.allRect(far) : union(rectsOf(ids, (id) => geo.clusterRect(id, far)));
  const named = ids ?? geo.positionIds;
  const near = boxes(false);
  const far = boxes(true);
  if (near === null || far === null) return null;
  const close = fitRect(near, free, FIT_PAD_PX, minZ, maxZ);
  if (close.zoom >= STRIP_LEGIBLE_ZOOM) return close;
  const most = far.w < near.w ? Math.min(FAR_ZOOM, maxZ) : maxZ;
  return fitNamed(far, named, geo.nameRect, free, minZ, most);
}

/**
 * The stations and their names, whatever their strips are: what the overview
 * shows when even its farthest zoom cannot hold a strip. The line runs out of
 * the frame then, a position to tap never does: a strip that has pushed part of
 * the map out of any frame's reach would leave the middle of the two, which is
 * empty, so the frame is the one with the most stations in it. Of a part of the
 * map (`ids`), the first is what it is about (a focus), and always in it.
 */
function fitStations(
  geo: GoalGeometry,
  part: readonly string[] | undefined,
  free: Rect,
  minZ: number,
  maxZ: number,
): Viewport | null {
  const ids = part ?? geo.positionIds;
  const frame = (some: readonly string[]): Viewport | null => {
    const box = union(rectsOf(some, (id) => geo.nodeRect(id)));
    return box === null
      ? null
      : fitNamed(box, some, geo.nameRect, free, minZ, Math.min(FAR_ZOOM, maxZ));
  };
  const all = frame(ids);
  if (all === null || all.zoom > minZ) return all;
  const stations = ids.flatMap((id) =>
    rectsOf([id], (i) => geo.nodeRect(i)).map((r) => ({ id, ...centre(r) })),
  );
  /** The stations whose middle a frame that far out has in it, its corner at (x, y). */
  const seenFrom = (x: number, y: number): string[] =>
    stations
      .filter((s) => s.x >= x && s.y >= y && s.x <= x + free.w / minZ && s.y <= y + free.h / minZ)
      .map((s) => s.id);
  const holds = (seen: readonly string[]): boolean => part === undefined || seen[0] === part[0];
  const centred = seenFrom((free.x - all.x) / minZ, (free.y - all.y) / minZ);
  let most = holds(centred) ? centred : [];
  for (const { x } of stations) {
    for (const { y } of stations) {
      const seen = seenFrom(x, y);
      if (seen.length > most.length && holds(seen)) most = seen;
    }
  }
  return most === centred ? all : frame(most);
}

export function centre(r: Rect): XY {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** Flow point under the middle of the stage for a viewport. */
export function flowCentre(v: Viewport, size: Size): XY {
  return { x: (size.w / 2 - v.x) / v.zoom, y: (size.h / 2 - v.y) / v.zoom };
}

/** Where the camera stood when the graph was hidden, and the stage it was measured on. */
export interface ParkedCamera {
  viewport: Viewport;
  size: Size;
}

/**
 * The viewport to show again after an Activity hide (React Flow resets its
 * own on hide). An unchanged stage gets the exact transform back (no float
 * drift); a stage that changed size while hidden (rotation, window resize)
 * keeps the same flow point under the stage centre at the same zoom — the
 * camera's own model of "where the user was" (`flowCentre`, the point the
 * driver's `cx`/`cy` track). A park measured on a zero-sized stage has no
 * centre to keep, so it comes back as it was.
 */
export function unparkViewport(parked: ParkedCamera, size: Size): Viewport {
  const same = parked.size.w === size.w && parked.size.h === size.h;
  if (same || parked.size.w === 0 || parked.size.h === 0) return parked.viewport;
  const c = flowCentre(parked.viewport, parked.size);
  const zoom = parked.viewport.zoom;
  return { x: size.w / 2 - c.x * zoom, y: size.h / 2 - c.y * zoom, zoom };
}

/**
 * Spring for nudges, van Wijk fly (React Flow `setViewport` with a duration)
 * for long jumps: the stage-centre travel measured in screen pixels at the
 * geometric-mean zoom exceeds 1.5 viewport diagonals, or the zoom changes
 * by more than 2.5× either way.
 */
export function pickStrategy(from: Viewport, to: Viewport, size: Size): 'spring' | 'fly' {
  const a = flowCentre(from, size);
  const b = flowCentre(to, size);
  const travel = Math.hypot(b.x - a.x, b.y - a.y) * Math.sqrt(from.zoom * to.zoom);
  const diag = Math.hypot(size.w, size.h);
  const ratio = to.zoom / from.zoom;
  if (travel > FLY_TRAVEL_DIAGONALS * diag) return 'fly';
  if (ratio > FLY_ZOOM_RATIO || ratio < 1 / FLY_ZOOM_RATIO) return 'fly';
  return 'spring';
}

/**
 * How the camera gets to `to`: a CUT under reduced motion (the driver adds
 * its one crossfade there) and for a session's first camera (`cut`, B11:
 * the map was not on screen yet, so there is nothing to travel from);
 * otherwise `pickStrategy`'s spring or fly.
 */
export function cameraMove(
  from: Viewport,
  to: Viewport,
  size: Size,
  o: { reduced: boolean; cut: boolean },
): 'cut' | 'spring' | 'fly' {
  if (o.reduced || o.cut) return 'cut';
  return pickStrategy(from, to, size);
}

/** What `resolveGoal` needs to know about the scene — supplied by the model (T5). */
export interface GoalGeometry {
  tier: Tier;
  /** Every position of the map. */
  positionIds: readonly string[];
  kindOf(id: string): 'position' | 'technique' | null;
  /** FLOW rect of a node (a station or a technique's row), null when unknown/unmounted. */
  nodeRect(id: string): Rect | null;
  /**
   * FLOW rect of a position and its open strip, null when unknown. `far`: what
   * the overview shows of it, its lines without the techniques' names.
   */
  clusterRect(id: string, far?: boolean): Rect | null;
  /** The same for the position a technique belongs to: its strip is read across its whole width. */
  stripRect(id: string): Rect | null;
  /** FLOW rect of a station's name on the overview at `zoom` (it keeps its size on screen). */
  nameRect(id: string, zoom: number): Rect | null;
  /** The line by which a technique leaves its open strip, FLOW points; none until it is planned. */
  wayOf(id: string): readonly XY[];
  /** FLOW bounds of every position with its open strip (`far` as above), null when empty. */
  allRect(far?: boolean): Rect | null;
  /**
   * The home position: remembered (localStorage) while placed, else Today's
   * suggestion's position (effects `resolveHomeId`); null = fit all.
   */
  homeId(): string | null;
}

function union(rects: readonly Rect[]): Rect | null {
  const first = rects[0];
  if (first === undefined) return null;
  let x0 = first.x;
  let y0 = first.y;
  let x1 = first.x + first.w;
  let y1 = first.y + first.h;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The known rects of `ids` (unknown / unmounted ids are skipped). */
function rectsOf(ids: readonly string[], rectOf: (id: string) => Rect | null): Rect[] {
  const rects: Rect[] = [];
  for (const id of ids) {
    const rect = rectOf(id);
    if (rect !== null) rects.push(rect);
  }
  return rects;
}

/**
 * Target viewport for a goal, or `null` when the camera should not move:
 * - `reveal`: node/cluster rect nudged into the free rect, across the whole
 *   width of the open strip it is in (`showStrip`: the zoom changes only when
 *   names would be cut); while the tier is Map, a TECHNIQUE or a CLUSTER (a
 *   position tap that opens its strip) is centred near REGION_ENTRY_ZOOM
 *   instead, because Map renders techniques invisible and inert — plan §4.6 "a
 *   tap on the Map overview dives to Region centred on it" (G10, checklist
 *   F1); null when already visible (tap technique = select + sheet, canvas
 *   still) or the id is unknown.
 * - `detail`: the same, centred near the Detail-tier zoom.
 * - `fit`: union of the ids' node rects and of the lines between them (or of
 *   the `keep` ids' cluster rects) with `FIT_PAD_PX` of padding. With `keep`, a
 *   fit that would land below `STRIP_LEGIBLE_ZOOM` holds that zoom instead, aims
 *   at the union's centre and then makes the smallest shift that brings the
 *   `keep` clusters inside the free rect: the step's strip stays on screen (its
 *   top, when it is too long, and the last of `keep`), and the far end of the
 *   route shows as much as fits (the tour wedge points at the rest).
 * - `overview`: everything (or the `ids` with their strips and their names), at
 *   zoom 1 at most; the stations alone when `minZ` cannot hold a strip.
 * - `home`: the overview while the whole map fits at `minZ` or closer; else
 *   the remembered position centred at ≥ Region zoom.
 * - `zoomBy`: zoom about the free-rect centre; null when clamped in place.
 * - `glide`: node/cluster rect centred in the free rect at the current zoom
 *   (never re-zooms); null when unknown or already within `GLIDE_MIN_PX`.
 * Every zoom is clamped to `zoomRange`.
 */
export function resolveGoal(
  goal: CameraGoal,
  geo: GoalGeometry,
  free: Rect,
  v: Viewport,
  size: Size,
  zoomRange: [number, number],
): Viewport | null {
  const [minZ, maxZ] = zoomRange;
  // A sheet at `full` plus the toolbar can leave no free area at all; aim at
  // the whole stage then rather than at a zero-sized rect.
  const area: Rect = free.w > 0 && free.h > 0 ? free : { x: 0, y: 0, w: size.w, h: size.h };
  switch (goal.kind) {
    case 'reveal': {
      const rect = goal.rect === 'cluster' ? geo.clusterRect(goal.id) : geo.nodeRect(goal.id);
      if (rect === null) return null;
      const opens = goal.rect === 'cluster' || geo.kindOf(goal.id) === 'technique';
      const strip = opens ? geo.stripRect(goal.id) : null;
      const dives = geo.tier === 'map' && opens;
      const zoom = dives ? clamp(Math.max(v.zoom, REGION_ENTRY_ZOOM), minZ, maxZ) : v.zoom;
      const next =
        strip === null
          ? nudgeToFree(rect, area, v)
          : showStrip(rect, strip, area, v, { zoom, centred: dives });
      return next === v ? null : next;
    }
    case 'detail': {
      const rect = geo.clusterRect(goal.id);
      if (rect === null) return null;
      const zoom = clamp(zoomForTier('detail'), minZ, maxZ);
      return showStrip(rect, geo.stripRect(goal.id) ?? rect, area, v, { zoom, centred: true });
    }
    case 'fit': {
      const kept = rectsOf(goal.keep ?? [], (id) => geo.clusterRect(id));
      // A path is shown with all of its line, which may run around what is between its ends.
      const ways = goal.keep === undefined ? goal.ids.flatMap((id) => geo.wayOf(id)) : [];
      const bounds = union([
        ...rectsOf(goal.ids, (id) => geo.nodeRect(id)),
        ...kept,
        ...ways.map((p) => ({ ...p, w: 0, h: 0 })),
      ]);
      if (bounds === null) return null;
      const fit = fitNamed(bounds, goal.ids, geo.nameRect, area, minZ, maxZ);
      const core = union(kept);
      const floor = clamp(STRIP_LEGIBLE_ZOOM, minZ, maxZ);
      if (core === null || fit.zoom >= floor) return fit;
      const strip = nudgeToFree(core, area, centreOn(centre(bounds), floor, area), FIT_PAD_PX);
      // A strip too long for the room: the last of `keep` is what it is all about.
      const asked = geo.nodeRect(goal.keep?.at(-1) ?? '');
      return asked === null ? strip : nudgeToFree(asked, area, strip, FIT_PAD_PX);
    }
    case 'overview':
    case 'home': {
      const ids = goal.kind === 'overview' ? goal.ids : undefined;
      const closest = Math.min(1, maxZ);
      const whole = fitMap(geo, ids, area, 0, closest);
      if (whole === null || whole.zoom >= minZ) return whole;
      const homeId = goal.kind === 'overview' ? null : geo.homeId();
      const homeRect = homeId === null ? null : geo.nodeRect(homeId);
      if (homeRect === null) return fitStations(geo, ids, area, minZ, closest);
      const zoom = clamp(Math.max(v.zoom, zoomForTier('region')), minZ, maxZ);
      return centreOn(centre(homeRect), zoom, area);
    }
    case 'zoomBy': {
      const zoom = clamp(v.zoom * goal.factor, minZ, maxZ);
      if (zoom === v.zoom) return null;
      const cx = area.x + area.w / 2;
      const cy = area.y + area.h / 2;
      const fx = (cx - v.x) / v.zoom;
      const fy = (cy - v.y) / v.zoom;
      return { x: cx - fx * zoom, y: cy - fy * zoom, zoom };
    }
    case 'glide': {
      const rect = goal.rect === 'cluster' ? geo.clusterRect(goal.id) : geo.nodeRect(goal.id);
      if (rect === null) return null;
      const to = centreOn(centre(rect), v.zoom, area);
      return Math.abs(to.x - v.x) + Math.abs(to.y - v.y) < GLIDE_MIN_PX ? null : to;
    }
  }
}

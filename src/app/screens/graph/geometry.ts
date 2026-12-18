/** Plain geometry of the map (SPEC §7): types only. */

export interface XY {
  x: number;
  y: number;
}

/** Axis-aligned box: top-left corner + size. Flow or screen space — the caller knows which. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

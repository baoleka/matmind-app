/**
 * The lattice of the map and the boxes everything on it reserves. Constants
 * only: the line worker reads them too, and must load nothing of the app.
 */

/** Every station and every line is on it, and parallel lines are one step apart. */
export const GRID = 24;

/** `v` on the lattice. */
export const onGrid = (v: number): number => Math.round(v / GRID) * GRID;

/**
 * The farthest the map zooms out: about what shows today's map whole, names
 * included, on a phone 320 px wide. Two neighbouring stations are then still
 * two targets for a finger (lines/nearest.ts).
 */
export const MIN_ZOOM = 0.16;

/**
 * The closest a map with open strips is framed as an overview: farther than
 * this, only their stops are drawn, whatever the map was showing before
 * (tiers.ts); any closer and their names could be half out of the screen.
 */
export const FAR_ZOOM = 0.7;

/** Free screen px around the whole map when it is fitted. */
export const FIT_MARGIN = 22;

/** Half a station's box in flow px, as drawn close up, and half its capsule on the overview. */
export const STATION = { halfW: 60, halfH: 28, overviewHalfW: 46 } as const;

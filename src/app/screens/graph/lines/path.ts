/**
 * A line's corners, rounded, as SVG path data — PURE. Used on every frame of a
 * fold, so it allocates one string and nothing else.
 */
import type { XY } from '../geometry';
import { GRID } from '../layout/grid';

const n = (v: number): string => String(Math.round(v * 10) / 10);

/** `points` as a path whose turns are `radius` wide, or as much as the shorter side allows. */
export function roundedPath(points: readonly XY[], radius: number): string {
  let d = '';
  // Points that repeat the one before (a closed fold) make no corner.
  let prev: XY | undefined;
  let at: XY | undefined;
  for (let i = 0; i <= points.length; i += 1) {
    const next = points[i];
    if (next !== undefined && at !== undefined && near(at, next)) continue;
    if (at !== undefined) {
      if (prev === undefined) d = `M${n(at.x)} ${n(at.y)}`;
      else if (next === undefined) d += `L${n(at.x)} ${n(at.y)}`;
      else {
        const inX = at.x - prev.x;
        const inY = at.y - prev.y;
        const outX = next.x - at.x;
        const outY = next.y - at.y;
        const inL = Math.hypot(inX, inY);
        const outL = Math.hypot(outX, outY);
        // Straight on: no corner to round.
        if (Math.abs(inX * outY - inY * outX) > 0.01 * inL * outL) {
          const r = Math.min(radius, inL / 2, outL / 2);
          d += `L${n(at.x - (inX / inL) * r)} ${n(at.y - (inY / inL) * r)}`;
          d += `Q${n(at.x)} ${n(at.y)} ${n(at.x + (outX / outL) * r)} ${n(at.y + (outY / outL) * r)}`;
        }
      }
    }
    prev = at;
    at = next;
  }
  return d;
}

const near = (a: XY, b: XY): boolean => Math.abs(a.x - b.x) < 0.05 && Math.abs(a.y - b.y) < 0.05;

/** Length of a polyline. */
export function lengthOf(points: readonly XY[]): number {
  return points.reduce((sum, p, i) => {
    const prev = points[i - 1];
    return prev === undefined ? sum : sum + Math.hypot(p.x - prev.x, p.y - prev.y);
  }, 0);
}

/**
 * Lines to draw as one: those that share a piece of track, directly or through
 * another. Between two bundles of one colour a crossing is drawn as a bridge,
 * or it would read as a junction. Returns each line's bundle (the index of one
 * of its lines).
 */
export function bundlesOf(lines: readonly { tone: string; points: readonly XY[] }[]): number[] {
  const bundle = lines.map((_, i) => i);
  const rootOf = (i: number): number => {
    const up = bundle[i] ?? i;
    return up === i ? i : rootOf(up);
  };
  const first = new Map<string, number>();
  lines.forEach(({ tone, points }, i) => {
    points.forEach((p, k) => {
      const next = points[k + 1];
      if (next === undefined) return;
      const steps = Math.round(Math.max(Math.abs(next.x - p.x), Math.abs(next.y - p.y)) / GRID);
      for (let s = 0; s < steps; s += 1) {
        // Twice the middle of the step: one key for both ways along it.
        const x = 2 * p.x + ((next.x - p.x) * (2 * s + 1)) / steps;
        const y = 2 * p.y + ((next.y - p.y) * (2 * s + 1)) / steps;
        const key = `${tone} ${Math.round(x)} ${Math.round(y)} ${next.x === p.x ? '|' : next.y === p.y ? '-' : '/'}`;
        const other = first.get(key);
        if (other === undefined) first.set(key, i);
        else bundle[rootOf(i)] = rootOf(other);
      }
    });
  });
  return lines.map((_, i) => rootOf(i));
}

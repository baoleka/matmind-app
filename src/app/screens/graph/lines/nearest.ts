/**
 * The station a tap beside it means, on the overview (SPEC §7) — PURE. There a
 * station is about 33×20 px on a phone; its reach grows to a fingertip's, and
 * where two reaches meet the nearer one has it.
 */
import type { XY } from '../geometry';
import { STATION } from '../layout/grid';

/** How far outside its capsule a station still answers, screen px. */
export const REACH_PX = 18;

export function stationNear(
  at: XY,
  stations: ReadonlyMap<string, XY>,
  zoom: number,
): string | null {
  let nearest: string | null = null;
  let least = REACH_PX / zoom;
  for (const [id, p] of stations) {
    const dx = Math.max(0, Math.abs(at.x - p.x) - STATION.overviewHalfW);
    const dy = Math.max(0, Math.abs(at.y - p.y) - STATION.halfH);
    const away = Math.hypot(dx, dy);
    if (away <= least) {
      least = away;
      nearest = id;
    }
  }
  return nearest;
}

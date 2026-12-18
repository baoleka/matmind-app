/**
 * Visual encoding (Phase 1 spec §4.2, design plan §4.4) — pure SRS/type →
 * channel mapping. One variable per channel (Healey): shape = class, hue =
 * technique type, how full = stability (SM-2 interval), opacity of what is
 * inside = retrievability, ring = ease, motion = due. `useGraphModel` bakes
 * these into `node.data` once per view; node components render tokens and
 * never compute. No React, no DOM.
 */
import {
  SM2_MIN_EASE,
  TYPE_GLYPHS,
  type TechniqueTypeName,
  type TypeGlyphName,
} from '../../../shared/constants';
import { masteryLevel as levelOfRow, type MasteryLevel } from '../../../shared/srs';
import type { GraphNodeInfo, NodeSrsInfo } from './graphData';

/** 0 new · 1 learning · 2 reviewing · 3 mastered (CSS `m-0..m-3`, the fills `--level-0..3`). */
export type { MasteryLevel } from '../../../shared/srs';

/** Opacity floor of a dimmed (filtered-out) node — design plan §4.4: 0.15, never hidden. */
export const DIM_ALPHA = 0.15;
/** Retrievability maps onto 0.45..1 so a decayed card still reads. */
export const MIN_REVIEWED_ALPHA = 0.45;
/** Ease 1.3 → 1 px ring, ease ≥ 2.5 → 3 px (Detail tier only). */
export const RING_EASE_SPAN = 1.2;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Stability level from the SM-2 row: reps 0 → 0; interval < 7 → 1; < 22 → 2; else 3. */
export function fillFromInterval(intervalDays: number, repetitions: number): MasteryLevel {
  return levelOfRow({ interval_days: intervalDays, repetitions: Math.max(0, repetitions) });
}

/**
 * Level of a node's SRS info: `fillFromInterval` over the row's own interval
 * and repetitions (never a hardcoded reps argument — Phase 1 spec §4.2), so a
 * q < 3 grade (reps → 0) empties the fill. A DUE card keeps its interval's
 * level — due is a motion channel, not a fill.
 */
export function masteryLevel(srs: NodeSrsInfo | null): MasteryLevel {
  if (srs === null) return 0;
  return fillFromInterval(srs.intervalDays, srs.repetitions);
}

/**
 * How fresh the inside of a stop is: dimmed → 0.15; else `clamp(0.45 + 0.55·r,
 * 0.45, 1)`. A new one is empty: there is nothing in it to fade.
 */
export function nodeAlpha(r: number, level: MasteryLevel, dimmed: boolean): number {
  if (dimmed) return DIM_ALPHA;
  if (level === 0) return 1;
  return clamp(MIN_REVIEWED_ALPHA + (1 - MIN_REVIEWED_ALPHA) * r, MIN_REVIEWED_ALPHA, 1);
}

/** Ring width in px from the ease factor: `1 + 2·clamp((ease − 1.3) / 1.2, 0, 1)` → 1..3. */
export function ringWidth(ease: number): number {
  return 1 + 2 * clamp((ease - SM2_MIN_EASE) / RING_EASE_SPAN, 0, 1);
}

function isTypeName(type: string): type is TechniqueTypeName {
  return Object.hasOwn(TYPE_GLYPHS, type);
}

/** Hue token name: a known type, else `other` (CSS `var(--cat-<name>)`). */
export function typeHue(type: string): TechniqueTypeName {
  return isTypeName(type) ? type : 'other';
}

/** Lucide glyph paired with the hue (colour is never the only type channel). */
export function typeGlyph(type: string): TypeGlyphName {
  return TYPE_GLYPHS[typeHue(type)];
}

/** Position channels: mean child level (0 when childless) + number of due children. */
export function positionAggregate(children: readonly NodeSrsInfo[]): {
  meanLevel: number;
  dueCount: number;
} {
  if (children.length === 0) return { meanLevel: 0, dueCount: 0 };
  let sum = 0;
  let dueCount = 0;
  for (const srs of children) {
    sum += masteryLevel(srs);
    if (srs.dueToday) dueCount++;
  }
  return { meanLevel: sum / children.length, dueCount };
}

const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The (at most `max`) due techniques that pulse: most overdue first
 * (`nextReview` ascending, a missing timestamp last), then id. Design plan
 * §4.4 caps idle motion at three pulsing nodes.
 */
export function duePulseIds(nodes: ReadonlyMap<string, GraphNodeInfo>, max = 3): Set<string> {
  const due: { id: string; next: string | null }[] = [];
  for (const node of nodes.values()) {
    if (node.kind !== 'option' || node.srs === null || !node.srs.dueToday) continue;
    due.push({ id: node.id, next: node.srs.nextReview });
  }
  due.sort((a, b) => {
    if (a.next === null || b.next === null) {
      if (a.next === b.next) return byString(a.id, b.id);
      return a.next === null ? 1 : -1;
    }
    return byString(a.next, b.next) || byString(a.id, b.id);
  });
  return new Set(due.slice(0, Math.max(0, max)).map((d) => d.id));
}

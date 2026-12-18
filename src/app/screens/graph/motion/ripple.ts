/**
 * Grade ripple driver (Phase 2 spec §3.10 / §4.6 / §5.3, REQ-ripple-*): after
 * a grade is RECORDED from a graph surface, a ring runs forward along the
 * chain from the graded node — 60 ms per hop, 260 ms per ring, ≤ 4 hops.
 *
 * A DOM class toggler, no React state and no registry: the waves come from
 * `learn/ripple.ts` (`rippleSchedule` already returns `[]` under reduced
 * motion), the node wrappers React Flow renders carry `data-id`, and the ring
 * itself is CSS — an `::after` on `.n-pos-inner` / `.n-tech-inner` scaling
 * 1 → 1.45 while fading .5 → 0 (transform + opacity only, graph.css
 * `phase 2`). Per node the driver writes `--hop` (the CSS delay is
 * `hop · 60 ms`) and `.k-ripple.tone-hit|miss` (the ring colour), and takes
 * them off again after `RIPPLE.cleanupMs`.
 *
 * - A node that is not rendered (culled by `onlyRenderVisibleElements`) is
 *   skipped silently; the wave goes on (REQ-ripple-5).
 * - A node rippled again before its cleanup restarts its ring, and the older
 *   run's cleanup leaves it alone (a per-element run stamp).
 * - Purely visual: never blocks input, never touches the store (REQ-ripple-6).
 *
 * The root and the timers are typed structurally so tests drive a fake DOM.
 */
import { RIPPLE } from '../learn/ripple';

export type RippleTone = 'hit' | 'miss';

export const RIPPLE_CLASS = 'k-ripple';
const TONE_CLASSES = ['tone-hit', 'tone-miss'] as const;

/** The inner node element that hosts the ring (HTMLElement fits). */
export interface RippleHost {
  readonly classList: {
    add(...tokens: string[]): void;
    remove(...tokens: string[]): void;
  };
  readonly style: {
    setProperty(property: string, value: string | null): void;
    removeProperty(property: string): string;
  };
}

/** A React Flow node wrapper (HTMLElement fits). */
export interface RippleNode {
  getAttribute(name: string): string | null;
  querySelector(selectors: string): RippleHost | null;
}

/** The flow root (HTMLElement fits). */
export interface RippleRoot {
  querySelectorAll(selectors: string): Iterable<RippleNode>;
  /** Read to flush style, so a node rippled twice replays its ring. */
  getBoundingClientRect(): unknown;
}

export interface RippleTimers {
  setTimeout(fn: () => void, ms: number): number;
}

const WINDOW_TIMERS: RippleTimers = {
  setTimeout: (fn, ms) => (typeof window === 'undefined' ? 0 : window.setTimeout(fn, ms)),
};

/** The run that last rippled each host — an older run's cleanup must not cut a newer ring. */
const stamps = new WeakMap<RippleHost, number>();
let runs = 0;

/**
 * Ring every rendered node of `schedule` (`{ id, hop }`, hop = wave index) in
 * `tone`. Returns how many nodes it lit (culled ones are not counted).
 */
export function runRipple(
  root: RippleRoot,
  schedule: readonly { id: string; hop: number }[],
  tone: RippleTone,
  timers: RippleTimers = WINDOW_TIMERS,
): number {
  if (schedule.length === 0) return 0;
  const hops = new Map<string, number>();
  for (const { id, hop } of schedule) if (!hops.has(id)) hops.set(id, hop);

  const lit: { host: RippleHost; hop: number }[] = [];
  for (const node of root.querySelectorAll('.react-flow__node')) {
    const id = node.getAttribute('data-id');
    const hop = id === null ? undefined : hops.get(id);
    if (hop === undefined) continue;
    const host = node.querySelector('.n-pos-inner, .n-tech-inner');
    if (host === null) continue;
    host.classList.remove(RIPPLE_CLASS, ...TONE_CLASSES);
    lit.push({ host, hop });
  }
  if (lit.length === 0) return 0;

  // One style flush for the whole wave: a host that was still rippling
  // restarts its keyframes instead of silently keeping the old ones.
  root.getBoundingClientRect();
  const run = ++runs;
  for (const { host, hop } of lit) {
    host.style.setProperty('--hop', String(hop));
    host.classList.add(RIPPLE_CLASS, `tone-${tone}`);
    stamps.set(host, run);
  }
  timers.setTimeout(() => {
    for (const { host } of lit) {
      if (stamps.get(host) !== run) continue;
      stamps.delete(host);
      host.classList.remove(RIPPLE_CLASS, ...TONE_CLASSES);
      host.style.removeProperty('--hop');
    }
  }, RIPPLE.cleanupMs);
  return lit.length;
}

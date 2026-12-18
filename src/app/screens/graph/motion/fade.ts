/**
 * Dim-change fade driver (Phase 2 spec §4.6 / §5.3, plan §4.7 "focus fade:
 * opacity of non-focus, 200 ms" + "cap ~40 concurrently animated elements").
 *
 * Every Phase 2 mode that re-dims the map (focus, path preview, tour, quiz,
 * lens, recall off) emits one `fade` effect. The effect runner calls
 * `runFade(root, fadeMode(root), reduced)` SYNCHRONOUSLY inside `dispatch`,
 * before `notify()`, so the attribute is already on the flow root when React
 * commits the new dim levels:
 *
 * - `'nodes'` (≤ 40 rendered nodes): `data-fade="nodes"` on the root turns on
 *   a 200 ms opacity transition on every painted part (graph.css `phase 2`),
 *   so each node glides to its new level — and the mastery lens's own
 *   channels (stroke colour, glyph / badge opacity, edge colour) over
 *   `--dur-fast`, REQ-lens-5. The attribute is held a little
 *   longer than the transition (a commit can land a frame late) and then
 *   removed, because the Phase 1 rule is that filters and search animate
 *   NOTHING — only a mode change fades.
 * - `'group'` (more nodes, or reduced motion): `data-fade="group"` replays the
 *   `g-crossfade` keyframes on the nodes / edges layers — one 150 ms layer
 *   fade instead of dozens of element transitions, the same treatment the
 *   reduced-motion camera cut gets (`--g-fade` survives reduced motion, so
 *   the fade is opacity only and still there).
 *
 * Interruptible: a second fade before the first is done restarts the hold (and
 * the group keyframes), it never stacks timers. The root is typed
 * structurally so tests drive it with a fake element and fake timers.
 */

export const FADE = { nodesMs: 200, groupMs: 150, cap: 40 } as const;

/** How long the attribute outlives the fade: a commit may land a frame or two late. */
export const FADE_SLACK_MS = 100;

/** The attribute graph.css keys the fade rules on. */
export const FADE_ATTR = 'data-fade';

export type FadeMode = 'nodes' | 'group';

/** The slice of the React Flow root element the driver touches (HTMLElement fits). */
export interface FadeRoot {
  querySelectorAll(selectors: string): { readonly length: number };
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  /** Read to flush style, so a replayed group fade restarts its keyframes. */
  getBoundingClientRect(): unknown;
}

export interface FadeTimers {
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(handle: number): void;
}

const WINDOW_TIMERS: FadeTimers = {
  setTimeout: (fn, ms) => (typeof window === 'undefined' ? 0 : window.setTimeout(fn, ms)),
  clearTimeout: (handle) => {
    if (typeof window !== 'undefined') window.clearTimeout(handle);
  },
};

/** Per-node transitions while few nodes are rendered, one group crossfade beyond the cap. */
export function fadeMode(root: FadeRoot): FadeMode {
  return root.querySelectorAll('.react-flow__node').length <= FADE.cap ? 'nodes' : 'group';
}

/** Milliseconds the attribute stays on the root for a fade of `mode`. */
export function fadeHoldMs(mode: FadeMode): number {
  return (mode === 'nodes' ? FADE.nodesMs : FADE.groupMs) + FADE_SLACK_MS;
}

const holds = new WeakMap<FadeRoot, number>();

/**
 * Fade the next dim change. `reduced` always takes the group crossfade (a
 * single opacity ramp, like the reduced-motion camera).
 */
export function runFade(
  root: FadeRoot,
  mode: FadeMode,
  reduced: boolean,
  timers: FadeTimers = WINDOW_TIMERS,
): void {
  const effective: FadeMode = reduced ? 'group' : mode;
  const previous = holds.get(root);
  if (previous !== undefined) timers.clearTimeout(previous);
  if (effective === 'group') {
    // Replaying keyframes needs the old value flushed first.
    root.removeAttribute(FADE_ATTR);
    root.getBoundingClientRect();
  }
  root.setAttribute(FADE_ATTR, effective);
  holds.set(
    root,
    timers.setTimeout(() => {
      holds.delete(root);
      root.removeAttribute(FADE_ATTR);
    }, fadeHoldMs(effective)),
  );
}

/** Drop a pending fade at once (screen unmount). */
export function cancelFade(root: FadeRoot, timers: FadeTimers = WINDOW_TIMERS): void {
  const previous = holds.get(root);
  if (previous !== undefined) timers.clearTimeout(previous);
  holds.delete(root);
  root.removeAttribute(FADE_ATTR);
}

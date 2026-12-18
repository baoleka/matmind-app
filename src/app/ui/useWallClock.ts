/**
 * The wall clock a screen derives its time-dependent values from (Phase 3
 * spec D15): due-ness, retrievability, "morning", the current week. Nothing
 * in a Dexie liveQuery read-set changes at midnight — and a refocus sync
 * writes only syncMeta, which is outside it — so a live query alone would
 * keep yesterday's answers. Callers derive from `now` + their existing
 * inputs, and pass `now` (or its ISO string) as a query dependency when the
 * query itself depends on it.
 *
 * ONE clock for the whole app (review round 5): every mounted
 * `useWallClock()` — Today, the tab bar's Review badge (`useDueCount`,
 * screens/today/useDueCount.ts), Review, the summary's week line, the theme
 * picker, the graph — is a consumer of the same module state, so a refresh
 * hands all of them the same instant in one render pass, and two of them
 * never show two days. A refresh comes:
 * - on `visibilitychange → visible`;
 * - from ONE timer aimed at the next LOCAL midnight (capped hourly for
 *   long-lived tabs), or at an earlier instant a screen asked for
 *   (`useClockWake`: the moment its next card comes due);
 * - after a sleep with the page visible: a laptop lid fires no
 *   `visibilitychange`, and timers run on AWAKE time (the midnight timer
 *   would fire hours late), so a heartbeat every `HEARTBEAT_MS` notices the
 *   jump (`clockJumped`) on its first beat after the wake, and a `pageshow`
 *   (a page back from the back-forward cache) checks the same at once.
 *
 * NEVER from an input: a refresh between a pointerdown and its click
 * re-renders the screen under the pointer (a stale summary re-plans away, a
 * button moves) and the click is lost, or lands on something else. So a tap,
 * a key and a window `focus` (a click into a background window fires it
 * mid-press) find the clock as it is: what a tap writes carries its own
 * instant (`recordReview`'s, the theme picker's `new Date()`), and the
 * finished day of a Review session is its last grade's. A beat on time sets
 * nothing: no per-minute render (the graph re-derives its whole view from
 * `now`). A hidden page waits for its `visibilitychange`.
 *
 * A consumer mounts on the shared instant while it is under
 * `STALE_ON_SHOW_MS` old and today's — one instant for everyone, nothing
 * more to render, and the tab badge does not re-query on a tab switch —
 * else on `new Date()`, which it hands to everyone at once. A screen that
 * freezes a plan as it mounts (Review, `freshOnMount`) always mounts on the
 * wall clock, and hands it to everyone. The graph, kept alive in App's <Activity>, leaves
 * the clock while hidden (its effects are torn down, its state kept) and on
 * show takes the shared instant, or a fresh one for everyone when that is
 * stale too. An instant ahead of the wall clock (a clock set back) is stale.
 * Under SSR / renderToStaticMarkup no effect runs: the first render's
 * instant is the value.
 */
import { useEffect, useRef, useState } from 'react';

/** How old the shared instant may be when a consumer shows again before it is refreshed. */
export const STALE_ON_SHOW_MS = 60_000;

/** How often the heartbeat checks the wall clock for a jump (a sleep). */
export const HEARTBEAT_MS = 15_000;

/** How late a beat may land before it counts as a jump (a throttled timer is late too). */
export const JUMP_SLACK_MS = 30_000;

/** The refresh timer aims at most this far ahead: an hour, for long-lived tabs. */
const MAX_AIM_MS = 3_600_000;

/** …and at least this far: a midnight or a wake already passed refreshes a second later. */
const MIN_AIM_MS = 1_000;

/**
 * Whether the wall clock jumped since the last beat: `nowMs` is past the
 * NEXT beat by more than the slack (the device slept, or froze the page),
 * or behind the last one (the clock was set back).
 */
export function clockJumped(lastBeatMs: number, nowMs: number): boolean {
  return nowMs < lastBeatMs || nowMs - lastBeatMs > HEARTBEAT_MS + JUMP_SLACK_MS;
}

/**
 * `prev` while it is fresh, else the instant `nowMs`. An instant a minute or
 * more AHEAD of the wall clock is stale too: the clock was set back.
 */
export function refreshIfStale(prev: Date, nowMs: number): Date {
  return Math.abs(nowMs - prev.getTime()) >= STALE_ON_SHOW_MS ? new Date(nowMs) : prev;
}

/** `instant` is fresh at `nowMs` (`refreshIfStale` keeps it) and on the same local day. */
function isFresh(instant: Date, nowMs: number): boolean {
  if (refreshIfStale(instant, nowMs) !== instant) return false;
  const now = new Date(nowMs);
  return (
    instant.getFullYear() === now.getFullYear() &&
    instant.getMonth() === now.getMonth() &&
    instant.getDate() === now.getDate()
  );
}

/** How a consumer is handed an instant: its `setNow`. */
type Show = (instant: Date) => void;

/** The one clock: the instant its consumers show, the consumers, the wakes asked for, its timers. */
const clock = {
  instant: null as Date | null,
  consumers: new Set<Show>(),
  wakes: new Map<symbol, number>(),
  timer: 0,
  beat: 0,
  lastBeat: 0,
};

/** Every consumer shows `instant`: React batches the sets into one render pass. */
function publish(instant: Date): void {
  clock.instant = instant;
  for (const show of clock.consumers) show(instant);
  aim();
}

/** A fresh instant for everyone, the heartbeat restarted from it. */
function refresh(): void {
  heartbeat();
  publish(new Date());
}

/**
 * The one timer: the next local midnight or the earliest wake after the
 * shared instant, whichever comes first (`MIN_AIM_MS`..`MAX_AIM_MS` away).
 */
function aim(): void {
  window.clearTimeout(clock.timer);
  const nowMs = Date.now();
  const today = new Date(nowMs);
  let next = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime();
  const shown = clock.instant?.getTime() ?? nowMs;
  for (const at of clock.wakes.values()) {
    if (at > shown && at < next) next = at;
  }
  const delay = Math.min(Math.max(next - nowMs, MIN_AIM_MS), MAX_AIM_MS);
  clock.timer = window.setTimeout(onAim, delay);
}

/**
 * The timer's refresh — not on a hidden page: it waits for its
 * `visibilitychange`, which refreshes and aims again. It used to publish in
 * the background at midnight, hourly and at every wake, re-running every
 * consumer — the tab badge's live query, the graph's whole view (max review
 * run 5, useWallClock.ts:34).
 */
function onAim(): void {
  if (document.visibilityState !== 'hidden') refresh();
}

function heartbeat(): void {
  window.clearTimeout(clock.beat);
  clock.lastBeat = Date.now();
  clock.beat = window.setTimeout(onBeat, HEARTBEAT_MS);
}

function onBeat(): void {
  if (clockJumped(clock.lastBeat, Date.now()) && document.visibilityState !== 'hidden') refresh();
  else heartbeat();
}

function onVisibility(): void {
  if (document.visibilityState === 'visible') refresh();
}

function onPageShow(): void {
  if (clockJumped(clock.lastBeat, Date.now())) refresh();
}

/** The clock's listeners — never an input event (see the header). */
const LISTENERS: readonly (readonly [() => EventTarget, string, () => void])[] = [
  [() => document, 'visibilitychange', onVisibility],
  [() => window, 'pageshow', onPageShow],
];

function start(): void {
  for (const [target, type, listener] of LISTENERS) target().addEventListener(type, listener);
  aim();
  heartbeat();
}

function stop(): void {
  for (const [target, type, listener] of LISTENERS) target().removeEventListener(type, listener);
  window.clearTimeout(clock.timer);
  window.clearTimeout(clock.beat);
  clock.instant = null;
}

/**
 * A consumer joins — a mount, or the graph shown again — with the instant it
 * rendered (`firstInstant`, or what it kept while hidden). While the shared
 * instant is fresh (`isFresh`) the joiner takes it: a mount rendered it
 * already (nothing more to render), and the graph shown again — on its
 * hide-time instant, perhaps yesterday's, perhaps ahead of a clock set back —
 * moves to it. Else the joiner's own fresh `new Date()` becomes everyone's
 * (Today's ring and the tab badge then count at one instant), or, when
 * nothing is fresh, a new one. A `newest` joiner (`freshOnMount`) mounted on
 * the wall clock itself: its instant, newer than the shared one, becomes
 * everyone's. Returns the leave; the last one out stops the clock.
 */
function join(show: Show, shown: Date, newest: boolean): () => void {
  clock.consumers.add(show);
  clock.instant ??= shown;
  if (clock.consumers.size === 1) start();
  const nowMs = Date.now();
  const shared = clock.instant;
  if (newest && shown.getTime() > shared.getTime() && isFresh(shown, nowMs)) {
    publish(shown);
  } else if (isFresh(shared, nowMs)) {
    if (shown.getTime() !== shared.getTime()) show(shared);
  } else if (shown !== shared && isFresh(shown, nowMs)) {
    publish(shown);
  } else {
    refresh();
  }
  return () => {
    clock.consumers.delete(show);
    if (clock.consumers.size === 0) stop();
  };
}

/**
 * The instant a consumer first renders: the shared one while it is fresh —
 * one instant for every consumer, and no second render — else the wall
 * clock now (`join` then hands it to everyone). Read-only: a render never
 * moves the clock.
 */
function firstInstant(): Date {
  const shared = clock.instant;
  return shared !== null && isFresh(shared, Date.now()) ? shared : new Date();
}

/** How a consumer takes the clock. */
export interface WallClockOptions {
  /**
   * The screen freezes a plan from `now` as it mounts (Review): it mounts on
   * the wall clock itself, never on an older shared instant — a card that
   * came due in the last minute is in its plan — and hands it to everyone.
   */
  freshOnMount?: boolean;
}

/** The app's wall clock (see the header): the instant every consumer shows. */
export function useWallClock(options: WallClockOptions = {}): Date {
  const freshOnMount = options.freshOnMount === true;
  const [now, setNow] = useState(() => (freshOnMount ? new Date() : firstInstant()));
  const shown = useRef(now);
  useEffect(() => {
    shown.current = now;
  }, [now]);
  useEffect(() => join(setNow, shown.current, freshOnMount), [freshOnMount]);
  return now;
}

/**
 * Asks the clock for a refresh at `atIso` — the moment a screen's next card
 * comes due — so what it shows moves on exactly then, with no per-minute
 * render. Null asks for nothing. Only an instant after the shared one
 * counts (an earlier one is shown already), and local midnight still comes
 * first when it is sooner.
 */
export function useClockWake(atIso: string | null): void {
  const at = atIso === null ? null : Date.parse(atIso);
  useEffect(() => {
    if (at === null || Number.isNaN(at)) return undefined;
    const wake = Symbol('wake');
    clock.wakes.set(wake, at);
    if (clock.consumers.size > 0) aim();
    return () => {
      clock.wakes.delete(wake);
      if (clock.consumers.size > 0) aim();
    };
  }, [at]);
}

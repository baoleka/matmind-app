/**
 * The app's wall clock (`useWallClock`, SPEC §8 "Hooks outside the kit"):
 * ONE clock that every consumer shares (review round 5, #14). A device that
 * sleeps with the page still visible (a laptop lid) stalls its timers: they
 * run on awake time, so the midnight timer fires hours late and no
 * `visibilitychange` ever comes (review #3, F5). A heartbeat that lands far
 * later than asked, or a `pageshow` once a beat is overdue, refreshes `now`
 * and re-aims the timer — never an input event (round 5, #2): a refresh
 * between a pointerdown and its click re-renders the screen under the
 * pointer. A beat on time renders nothing (the graph re-derives its whole
 * view from `now`). A screen can ask for a refresh at the instant its next
 * card comes due (`useClockWake`).
 */
import { act, Activity, useEffect } from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clockJumped,
  HEARTBEAT_MS,
  JUMP_SLACK_MS,
  refreshIfStale,
  STALE_ON_SHOW_MS,
  useClockWake,
  useWallClock,
} from '../src/app/ui/useWallClock';
import {
  fireListeners,
  installFakeDom,
  recordListeners,
  type FakeElement,
  type RecordedListener,
} from './helpers/fakeDom';

describe('clockJumped', () => {
  const beat = Date.parse('2026-10-05T21:00:00.000Z');

  it('a beat on time, or late by less than the slack, is no jump', () => {
    expect(clockJumped(beat, beat + HEARTBEAT_MS)).toBe(false);
    expect(clockJumped(beat, beat + HEARTBEAT_MS + JUMP_SLACK_MS)).toBe(false);
    // A check between two beats: nothing is overdue yet.
    expect(clockJumped(beat, beat + 10_000)).toBe(false);
  });

  it('a beat (or a check) far past the next one, or a clock set back, is a jump', () => {
    expect(clockJumped(beat, beat + HEARTBEAT_MS + JUMP_SLACK_MS + 1)).toBe(true);
    expect(clockJumped(beat, beat + 8 * 3_600_000)).toBe(true);
    expect(clockJumped(beat, beat - 1)).toBe(true);
  });
});

/** A probe per consumer: every instant it showed (a parent's re-render logs nothing). */
interface ProbeLog {
  shown: Date[];
}

function Probe({
  log,
  label,
  wakeAt = null,
}: {
  log: ProbeLog;
  label: string;
  wakeAt?: string | null;
}) {
  const now = useWallClock();
  useClockWake(wakeAt);
  // Logged when the instant changes (and on an Activity show, which re-runs effects).
  useEffect(() => {
    log.shown.push(now);
  }, [log, now]);
  return <p className={`probe-${label}`}>{now.toISOString()}</p>;
}

let dom: ReturnType<typeof installFakeDom>;
let windowListeners: RecordedListener[];
let documentListeners: RecordedListener[];
let root: Root;
let host: FakeElement;

const fire = (listeners: RecordedListener[], type: string): void => {
  act(() => {
    fireListeners(listeners, type);
  });
};
const sleep = (ms: number): void => {
  // The wall clock moves, the timers do not: they run on awake time.
  vi.setSystemTime(Date.now() + ms);
};
const advance = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};
const shownBy = (label: string): string => host.byClass(`probe-${label}`)?.textContent ?? '';
const local = (day: number, hour: number, minute = 0, second = 0): string =>
  new Date(2026, 9, day, hour, minute, second).toISOString();

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 9, 5, 22, 0, 0)); // Monday 22:00 local
  dom = installFakeDom();
  Object.assign(globalThis.window, { setTimeout, clearTimeout });
  windowListeners = recordListeners(globalThis.window);
  documentListeners = recordListeners(dom.document);
  Object.assign(dom.document, { visibilityState: 'visible' });
  const { createRoot } = await import('react-dom/client');
  host = dom.document.createElement('div');
  root = createRoot(host as unknown as Element);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  dom.uninstall();
  vi.useRealTimers();
});

describe('useWallClock across a sleep (review #3, F5)', () => {
  const log: ProbeLog = { shown: [] };
  beforeEach(() => {
    log.shown = [];
    act(() => {
      root.render(<Probe log={log} label="a" />);
    });
  });

  it('a beat on time keeps `now` (no render), however many minutes go by', () => {
    const mounted = shownBy('a');
    const renders = log.shown.length;
    advance(10 * HEARTBEAT_MS);
    expect(shownBy('a')).toBe(mounted);
    expect(log.shown.length).toBe(renders);
  });

  it('the first beat after a sleep refreshes `now` to the wall clock', () => {
    sleep(8 * 3_600_000); // Monday 22:00 → Tuesday 06:00
    advance(HEARTBEAT_MS);
    expect(shownBy('a')).toBe(local(6, 6, 0, 15));
  });

  it('…and re-aims the midnight timer from the new instant', () => {
    sleep(8 * 3_600_000);
    advance(HEARTBEAT_MS);
    // Tuesday 06:00:15: the next refresh is the hourly cap, at 07:00:15 — not
    // the stalled timer's 23:00-aimed hour, which would fire on awake time.
    advance(3_600_000 - 1);
    expect(shownBy('a')).toBe(local(6, 6, 0, 15));
    advance(1);
    expect(shownBy('a')).toBe(local(6, 7, 0, 15));
  });

  it('a pageshow once a beat is overdue refreshes at once', () => {
    sleep(8 * 3_600_000);
    fire(windowListeners, 'pageshow');
    expect(shownBy('a')).toBe(local(6, 6));
  });

  it('a tap, a key or a window focus never refreshes — not even after a sleep (round 5, #2)', () => {
    // A refresh between a pointerdown and its click would re-render the
    // screen under the pointer: the clock listens to no input at all.
    const mounted = shownBy('a');
    sleep(8 * 3_600_000);
    for (const type of ['pointerdown', 'keydown', 'focus', 'mousedown', 'touchstart']) {
      expect(windowListeners.filter((l) => l.type === type)).toEqual([]);
      expect(documentListeners.filter((l) => l.type === type)).toEqual([]);
    }
    expect(shownBy('a')).toBe(mounted);
    // The heartbeat still notices the sleep on its own.
    advance(HEARTBEAT_MS);
    expect(shownBy('a')).toBe(local(6, 6, 0, 15));
  });

  it('a hidden page waits for visibilitychange → visible (no render in the background)', () => {
    const mounted = shownBy('a');
    Object.assign(dom.document, { visibilityState: 'hidden' });
    sleep(8 * 3_600_000);
    advance(HEARTBEAT_MS);
    expect(shownBy('a')).toBe(mounted);
    Object.assign(dom.document, { visibilityState: 'visible' });
    fire(documentListeners, 'visibilitychange');
    expect(shownBy('a')).toBe(local(6, 6, 0, 15));
  });

  it('…its midnight timer too: no render in the background past midnight (max review run 5)', () => {
    // The aim timer published while hidden: every consumer — the tab badge's
    // live query, the graph's whole view — re-ran in the background, at
    // midnight, hourly and at every wake (useWallClock.ts:34).
    const renders = log.shown.length;
    Object.assign(dom.document, { visibilityState: 'hidden' });
    advance(3 * 3_600_000); // Monday 22:00 → Tuesday 01:00, awake and hidden
    expect(log.shown.length).toBe(renders);
    Object.assign(dom.document, { visibilityState: 'visible' });
    fire(documentListeners, 'visibilitychange');
    expect(shownBy('a')).toBe(local(6, 1));
    // Shown again, the timer aims again: the next hour refreshes.
    advance(3_600_000);
    expect(shownBy('a')).toBe(local(6, 2));
  });

  it('unmounting removes every listener and timer', () => {
    expect(windowListeners.map((l) => l.type)).toEqual(['pageshow']);
    // (React DOM's own document listeners, e.g. `selectionchange`, are not the clock's.)
    const visibility = (): RecordedListener[] =>
      documentListeners.filter((l) => l.type === 'visibilitychange');
    expect(visibility()).toHaveLength(1);
    act(() => {
      root.unmount();
    });
    expect(windowListeners).toEqual([]);
    expect(visibility()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    // afterEach unmounts again: a second unmount is a no-op.
  });
});

describe('ONE clock for the app (review round 5, #14)', () => {
  it('after a sleep, every consumer takes the same instant in the same beat', () => {
    const a: ProbeLog = { shown: [] };
    const b: ProbeLog = { shown: [] };
    act(() => {
      root.render(<Probe log={a} label="a" />);
    });
    advance(30_000); // the tab bar has been up a while; Review mounts now
    act(() => {
      root.render(
        <>
          <Probe log={a} label="a" />
          <Probe log={b} label="b" />
        </>,
      );
    });
    // Within the minute, the newcomer renders the shared instant: one instant, no render.
    expect(shownBy('a')).toBe(local(5, 22));
    expect(shownBy('b')).toBe(local(5, 22));
    expect(b.shown).toHaveLength(1);
    sleep(8 * 3_600_000);
    advance(HEARTBEAT_MS);
    expect(shownBy('a')).toBe(local(6, 6, 0, 45));
    expect(shownBy('b')).toBe(shownBy('a'));
    // The very same Date: one render pass, never two days on screen.
    expect(a.shown.at(-1)).toBe(b.shown.at(-1));
  });

  it('a newcomer a minute fresher (or a day on) hands its instant to everyone', () => {
    const bar: ProbeLog = { shown: [] };
    const ring: ProbeLog = { shown: [] };
    act(() => {
      root.render(<Probe log={bar} label="bar" />);
    });
    advance(5 * 60_000); // Today mounts five minutes later: the badge counts what the ring counts
    act(() => {
      root.render(
        <>
          <Probe log={bar} label="bar" />
          <Probe log={ring} label="ring" />
        </>,
      );
    });
    expect(shownBy('ring')).toBe(local(5, 22, 5));
    expect(shownBy('bar')).toBe(local(5, 22, 5));
    expect(bar.shown.at(-1)).toBe(ring.shown.at(-1));
  });

  it('a quick tab switch renders nothing more: not the badge, not the graph shown again', () => {
    const graph: ProbeLog = { shown: [] };
    const bar: ProbeLog = { shown: [] };
    const review: ProbeLog = { shown: [] };
    const app = (on: 'graph' | 'review') => (
      <>
        <Probe log={bar} label="bar" />
        <Activity mode={on === 'graph' ? 'visible' : 'hidden'}>
          <Probe log={graph} label="graph" />
        </Activity>
        {on === 'review' && <Probe log={review} label="review" />}
      </>
    );
    act(() => {
      root.render(app('graph'));
    });
    advance(20_000);
    const barRenders = bar.shown.length;
    act(() => {
      root.render(app('review')); // Review mounts 20 s later: the shared instant is fresh
    });
    expect(shownBy('review')).toBe(local(5, 22));
    advance(10_000);
    const graphRenders = graph.shown.length;
    act(() => {
      root.render(app('graph')); // and back to the graph
    });
    // The badge never re-rendered (nor re-queried), the graph only re-ran its show.
    expect(bar.shown.length).toBe(barRenders);
    expect(graph.shown.length).toBe(graphRenders + 1);
    expect(shownBy('graph')).toBe(local(5, 22));
  });

  it('a newcomer within the minute shares the instant: the ring and the badge never differ (R3)', () => {
    const bar: ProbeLog = { shown: [] };
    const ring: ProbeLog = { shown: [] };
    act(() => {
      root.render(<Probe log={bar} label="bar" />);
    });
    advance(45_000);
    act(() => {
      root.render(
        <>
          <Probe log={bar} label="bar" />
          <Probe log={ring} label="ring" />
        </>,
      );
    });
    expect(ring.shown).toEqual([bar.shown.at(-1)]); // the very same Date, rendered once
    advance(59 * 60_000);
    expect(shownBy('ring')).toBe(shownBy('bar'));
  });

  it('a clock set back while the graph is hidden: its re-show never pushes its old instant (R2)', () => {
    const bar: ProbeLog = { shown: [] };
    const graph: ProbeLog = { shown: [] };
    const today: ProbeLog = { shown: [] };
    const app = (mode: 'visible' | 'hidden', withToday = false) => (
      <>
        <Probe log={bar} label="bar" />
        <Activity mode={mode}>
          <Probe log={graph} label="graph" />
        </Activity>
        {withToday && <Probe log={today} label="today" />}
      </>
    );
    act(() => {
      root.render(app('visible'));
    });
    act(() => {
      root.render(app('hidden'));
    });
    vi.setSystemTime(Date.now() - 2 * 3_600_000); // the clock is corrected 2 h back: 20:00
    advance(HEARTBEAT_MS); // the beat notices the set-back
    expect(shownBy('bar')).toBe(local(5, 20, 0, 15));
    advance(30_000);
    act(() => {
      root.render(app('visible')); // the graph shown again, still on 22:00
    });
    expect(shownBy('bar')).toBe(local(5, 20, 0, 15));
    expect(shownBy('graph')).toBe(local(5, 20, 0, 15));
    act(() => {
      root.render(app('visible', true));
    });
    expect(shownBy('today')).toBe(local(5, 20, 0, 15));
  });

  it('a mount right after a clock set back renders the wall clock, and hands it to everyone (R2)', () => {
    const bar: ProbeLog = { shown: [] };
    const ring: ProbeLog = { shown: [] };
    act(() => {
      root.render(<Probe log={bar} label="bar" />);
    });
    vi.setSystemTime(Date.now() - 2 * 3_600_000); // corrected 2 h back; no beat has run yet
    act(() => {
      root.render(
        <>
          <Probe log={bar} label="bar" />
          <Probe log={ring} label="ring" />
        </>,
      );
    });
    // The shared 22:00 is ahead of the wall clock: stale, never shared.
    expect(shownBy('ring')).toBe(local(5, 20));
    expect(shownBy('bar')).toBe(local(5, 20));
  });

  it('refreshIfStale: an instant ahead of the wall clock is stale too (a clock set back)', () => {
    const ahead = new Date(Date.now() + 2 * 3_600_000);
    expect(refreshIfStale(ahead, Date.now()).getTime()).toBe(Date.now());
    const justAhead = new Date(Date.now() + 1_000);
    expect(refreshIfStale(justAhead, Date.now())).toBe(justAhead);
  });

  it('two consumers never split across midnight: one timer moves both', () => {
    vi.setSystemTime(new Date(2026, 9, 5, 23, 59, 0));
    const a: ProbeLog = { shown: [] };
    const b: ProbeLog = { shown: [] };
    act(() => {
      root.render(<Probe log={a} label="a" />);
    });
    advance(20_000);
    act(() => {
      root.render(
        <>
          <Probe log={a} label="a" />
          <Probe log={b} label="b" />
        </>,
      );
    });
    advance(40_000); // 00:00:00 Tuesday
    expect(shownBy('a')).toBe(local(6, 0));
    expect(shownBy('b')).toBe(local(6, 0));
  });

  it('a consumer shown again (the graph in its Activity) takes the shared instant', () => {
    const graph: ProbeLog = { shown: [] };
    const bar: ProbeLog = { shown: [] };
    const app = (mode: 'visible' | 'hidden') => (
      <>
        <Probe log={bar} label="bar" />
        <Activity mode={mode}>
          <Probe log={graph} label="graph" />
        </Activity>
      </>
    );
    vi.setSystemTime(new Date(2026, 9, 5, 23, 59, 50));
    act(() => {
      root.render(app('visible'));
    });
    act(() => {
      root.render(app('hidden')); // hidden at 23:59:50
    });
    advance(10_000); // midnight: the tab bar moves on, the hidden graph does not render
    expect(shownBy('bar')).toBe(local(6, 0));
    advance(20_000);
    const graphRenders = graph.shown.length;
    act(() => {
      root.render(app('visible')); // shown at 00:00:20, 30 s after it hid
    });
    // Not yesterday: the shared instant, whatever the graph's own age.
    expect(shownBy('graph')).toBe(local(6, 0));
    expect(graph.shown.length).toBeGreaterThan(graphRenders);
  });

  it('…and a fresh one for everyone when the shared instant is stale too', () => {
    const graph: ProbeLog = { shown: [] };
    const app = (mode: 'visible' | 'hidden') => (
      <Activity mode={mode}>
        <Probe log={graph} label="graph" />
      </Activity>
    );
    act(() => {
      root.render(app('visible'));
    });
    act(() => {
      root.render(app('hidden'));
    });
    vi.setSystemTime(Date.now() + STALE_ON_SHOW_MS + 5_000);
    act(() => {
      root.render(app('visible'));
    });
    expect(shownBy('graph')).toBe(local(5, 22, 1, 5));
  });

  it('a fresh mount renders no second time (its instant is already the shared one)', () => {
    const a: ProbeLog = { shown: [] };
    act(() => {
      root.render(<Probe log={a} label="a" />);
    });
    expect(a.shown).toHaveLength(1);
  });

  it('the last consumer out stops the clock; the next mount starts afresh', () => {
    const a: ProbeLog = { shown: [] };
    act(() => {
      root.render(<Probe log={a} label="a" />);
    });
    act(() => {
      root.render(<p />);
    });
    expect(vi.getTimerCount()).toBe(0);
    expect(windowListeners).toEqual([]);
    sleep(3 * 3_600_000);
    act(() => {
      root.render(<Probe log={a} label="a" />);
    });
    expect(shownBy('a')).toBe(local(6, 1));
  });
});

describe('useClockWake: a refresh at the instant a screen asks for (review round 5, #5)', () => {
  it('refreshes exactly then — and renders nothing before', () => {
    const a: ProbeLog = { shown: [] };
    act(() => {
      root.render(<Probe log={a} label="a" wakeAt={local(5, 22, 12)} />);
    });
    const renders = a.shown.length;
    advance(12 * 60_000 - 1);
    expect(a.shown.length).toBe(renders);
    advance(1);
    expect(shownBy('a')).toBe(local(5, 22, 12));
  });

  it('a wake already shown, or withdrawn, refreshes nothing; midnight still comes first', () => {
    const a: ProbeLog = { shown: [] };
    act(() => {
      root.render(<Probe log={a} label="a" wakeAt={local(5, 21)} />);
    });
    const mounted = shownBy('a');
    advance(30 * 60_000);
    expect(shownBy('a')).toBe(mounted); // 21:00 was past at mount
    act(() => {
      root.render(<Probe log={a} label="a" wakeAt={local(5, 22, 45)} />);
    });
    act(() => {
      root.render(<Probe log={a} label="a" wakeAt={null} />);
    });
    advance(20 * 60_000); // 22:50: the withdrawn 22:45 never fired
    expect(shownBy('a')).toBe(mounted);
    act(() => {
      root.render(<Probe log={a} label="a" wakeAt={local(6, 9)} />);
    });
    advance(70 * 60_000); // midnight (00:00) comes before Tuesday 09:00
    expect(shownBy('a')).toBe(local(6, 0));
  });
});

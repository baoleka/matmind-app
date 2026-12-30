/**
 * The off-mat timer's store, runner and view (SPEC §7 "Off the mat",
 * Timer): the cues — tones scheduled on the audio clock and never doubled,
 * one landing cue after a catch-up, vibrations by segment kind, nothing
 * while muted —, the per-device programme and settings, the snapshot's
 * stability, the pause when leaving the screen, the board's markup, and
 * "Log to my week".
 */
import { readFileSync } from 'node:fs';
import {
  act,
  Activity,
  cloneElement,
  StrictMode,
  useEffect,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fireListeners,
  installFakeDom,
  reactProps,
  recordDocumentListeners,
  recordListeners,
  type FakeElement,
  type RecordedListener,
} from './helpers/fakeDom';
import { code } from './helpers/staticImports';

const audio = vi.hoisted(() => ({
  primeAudio: vi.fn(),
  resumeAudio: vi.fn(() => Promise.resolve()),
  playTones: vi.fn<(tones: unknown) => void>(),
  scheduleTones:
    vi.fn<
      (
        tones: { at: number; frequency: number }[],
        inSeconds: number,
      ) => { cancel: () => void; reached: (at: number) => boolean }
    >(),
}));
vi.mock('../src/app/pwa/audio', () => audio);
const haptics = vi.hoisted(() => ({ haptic: vi.fn<(kind: string) => void>() }));
vi.mock('../src/app/pwa/haptics', () => ({ ...haptics, HAPTIC_PATTERNS: {} }));
const toasts = vi.hoisted(() => ({
  toast: vi.fn<(message: string, options?: { onAction?: () => void }) => void>(),
}));
vi.mock('../src/app/ui/kit/Toast', () => toasts);
const db = vi.hoisted(() => ({
  // offmatWrite.ts registers the drafts' toast as it loads.
  registerOffmatFlushReporter: vi.fn(() => () => undefined),
  logTimerToWeek: vi.fn<(...args: unknown[]) => Promise<number>>(() => Promise.resolve(2)),
}));
vi.mock('../src/app/db/offmat', () => db);

const {
  timer,
  timerPrefs,
  timerSound,
  reloadTimerForTesting,
  resetTimerForTesting,
  timerInSession,
} = await import('../src/app/screens/offmat/timerStore');
const { RUN_KEPT_MS } = await import('../src/app/screens/offmat/timerRun');
const { sessionRing, TimerView } = await import('../src/app/screens/offmat/TimerView');
const { TimerRunner } = await import('../src/app/screens/offmat/TimerRunner');
const { TimerMiniBar } = await import('../src/app/screens/offmat/TimerMiniBar');
const { OFFMAT_TIMER_COPY } = await import('../src/app/screens/offmat/offmatCopy');
const { foldOffmat } = await import('../src/shared/offmatWeek');
const { DEFAULT_CONFIGS } = await import('../src/app/screens/offmat/timerEngine');

const S = 1000;
let cancels: ReturnType<typeof vi.fn>[] = [];

beforeEach(() => {
  for (const fn of [...Object.values(audio), haptics.haptic, toasts.toast, db.logTimerToWeek]) {
    fn.mockClear();
  }
  cancels = [];
  audio.scheduleTones.mockImplementation(() => {
    const cancel = vi.fn();
    cancels.push(cancel);
    // An audio clock that kept pace with the wall clock (the frozen one:
    // tests/offmat-timer-audio.test.tsx, on the real module).
    return { cancel, reached: () => true };
  });
  // Per-device prefs persist across tests: start each from the defaults.
  timerPrefs.set({ preset: 'run', configs: structuredClone(DEFAULT_CONFIGS) });
  timerSound.set(true);
  resetTimerForTesting();
  timer.selectPreset('run', 0);
  timer.reset(0);
});

afterEach(() => {
  vi.useRealTimers();
  resetTimerForTesting();
});

describe('cues', () => {
  it('start: the first segment’s tone and vibration now, then its 3-2-1 and the next tone scheduled', () => {
    timer.start(0);
    expect(audio.primeAudio).toHaveBeenCalled();
    expect(haptics.haptic).toHaveBeenLastCalledWith('interval'); // the warm-up
    expect(audio.playTones).toHaveBeenCalledTimes(1);
    const [tones, inSeconds] = audio.scheduleTones.mock.calls.at(-1) ?? [[], -1];
    expect(inSeconds).toBe(0);
    expect(tones.map((t) => [t.frequency, Math.round(t.at)])).toEqual([
      [880, 597],
      [880, 598],
      [880, 599],
      [660, 600], // the first interval begins
    ]);
  });

  it('time running out: the vibration, but the tone was scheduled — never played twice', () => {
    timer.start(0);
    audio.playTones.mockClear();
    timer.tick(600.2 * S);
    expect(haptics.haptic).toHaveBeenLastCalledWith('interval');
    expect(audio.playTones).not.toHaveBeenCalled();
    timer.tick((600 + 240.1) * S);
    expect(haptics.haptic).toHaveBeenLastCalledWith('recover'); // the easy jog
    expect(audio.playTones).not.toHaveBeenCalled();
  });

  it('a catch-up after the page slept: one landing cue, played now', () => {
    timer.start(0);
    audio.playTones.mockClear();
    haptics.haptic.mockClear();
    timer.tick((600 + 240 + 180 + 10) * S);
    expect(haptics.haptic).toHaveBeenCalledTimes(1);
    expect(audio.playTones).toHaveBeenCalledTimes(1);
  });

  it('pause cancels the scheduled cues; resume aims them again; a skip plays its tone now', () => {
    timer.start(0);
    const first = cancels.at(-1);
    timer.pause(10 * S);
    expect(first).toHaveBeenCalled();
    const scheduled = audio.scheduleTones.mock.calls.length;
    timer.start(20 * S);
    expect(audio.scheduleTones.mock.calls.length).toBe(scheduled + 1);
    audio.playTones.mockClear();
    timer.skip(30 * S);
    expect(audio.playTones).toHaveBeenCalledTimes(1);
  });

  it('muted: vibrations only, nothing played or scheduled', () => {
    timerSound.set(false);
    timer.start(0);
    expect(haptics.haptic).toHaveBeenCalled();
    expect(audio.playTones).not.toHaveBeenCalled();
    expect(audio.scheduleTones).not.toHaveBeenCalled();
  });

  it('the end: the finish vibration', () => {
    timer.start(0);
    timer.tick(99_999 * S);
    expect(haptics.haptic).toHaveBeenLastCalledWith('finish');
    expect(timer.getSnapshot().status).toBe('done');
  });
});

describe('programmes and settings', () => {
  it('no switching, tweaking or preparing while running; the same programme keeps a started session', () => {
    timer.start(0);
    expect(timer.selectPreset('hiit', 1 * S)).toBe(false);
    expect(timer.tweak('rounds', 1, 1 * S)).toBe(false);
    timer.pause(2 * S);
    expect(timer.selectPreset('run', 3 * S)).toBe(true);
    expect(timer.getSnapshot().status).toBe('paused');
    expect(timer.selectPreset('hiit', 3 * S)).toBe(true);
    expect(timer.getSnapshot()).toMatchObject({ preset: 'hiit', status: 'ready', count: 31 });
  });

  it('a session card prepares its programme at the week’s dose, for its session, and remembers it', () => {
    timer.prepareSession(
      {
        preset: 'run',
        dose: { rounds: 3, blocks: 1, tours: 2 },
        target: { monday: '2026-10-26', session: 'run2' },
        lastForce: {},
      },
      0,
    );
    const snap = timer.getSnapshot();
    expect(snap.configs.run.rounds).toBe(3);
    expect(snap.count).toBe(1 + 3 + 2);
    expect(snap.target).toEqual({ monday: '2026-10-26', session: 'run2' });
    expect(timerPrefs.get().configs.run.rounds).toBe(3);
  });

  it('the snapshot only changes with what the board shows', () => {
    timer.start(0);
    const a = timer.getSnapshot();
    timer.tick(0.4 * S);
    expect(timer.getSnapshot()).toBe(a); // still 10:00
    timer.tick(1.2 * S);
    expect(timer.getSnapshot()).not.toBe(a);
    expect(timer.getSnapshot().view.clockSeconds).toBe(599);
  });
});

describe('leaving the screen', () => {
  it('pauses a running session after a task (StrictMode-safe) and offers to come back', async () => {
    vi.useFakeTimers();
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/offmat/timer']}>
            <TimerRunner />
          </MemoryRouter>,
        );
      });
      await act(async () => {
        timer.start(Date.now());
      });
      act(() => root.unmount());
      expect(timer.isRunning()).toBe(true); // not yet: a remount may follow
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(timer.isRunning()).toBe(false);
      expect(toasts.toast).toHaveBeenCalledWith(
        'Timer paused',
        expect.objectContaining({ actionLabel: 'Back to timer' }),
      );
    } finally {
      dom.uninstall();
    }
  });
});

describe('the Timer view', () => {
  const data = foldOffmat([]);
  const view = () =>
    renderToStaticMarkup(
      <TimerView data={data} todayKey="2026-10-27" onLogged={() => undefined} />,
    );

  it('ready: the ring at 10:00, "Ready · Warm-up", the controls, the programmes and this week’s dose', () => {
    const html = view();
    expect(html).toContain('class="k-countdown om-clock">10:00</span>');
    expect(html).toContain('Ready · Warm-up');
    expect(html).toContain('Next: Interval 1/4 · 4:00');
    for (const name of ['Previous step', 'Start again', 'Start', 'Next step', 'Mute the timer']) {
      expect(html, name).toContain(`aria-label="${name}"`);
    }
    expect(html).toMatch(
      /role="radio" aria-checked="true"[^>]*><span class="om-preset__name">4×4 run/,
    );
    expect(html).toContain('10 min + 4 × 4:00 / 3:00');
    expect(html).toContain('This week’s dose: 4 intervals.');
    expect(html).not.toContain('Apply');
  });

  it('a circuit set: "Set done", the play button outlined, the last count recalled', () => {
    timer.prepareSession(
      {
        preset: 'force',
        dose: { rounds: 4, blocks: 2, tours: 3 },
        target: { monday: '2026-10-26', session: 'force1' },
        lastForce: { neckBridge: 30 },
      },
      0,
    );
    timer.start(0);
    const html = view();
    expect(html).toContain('Set done');
    expect(html).toContain('om-play om-play--outline');
    expect(html).toContain('Last time: 30 s. Keep 2 reps in reserve.');
    expect(html).toContain('Round 1/3 · 1/6');
  });

  it('done: "Log to my week" ticks the session it was started for, then shows the week', async () => {
    timer.prepareSession(
      {
        preset: 'hiit',
        dose: { rounds: 4, blocks: 2, tours: 3 },
        target: { monday: '2026-10-26', session: 'hiit' },
        lastForce: {},
      },
      0,
    );
    // Started on Tuesday 27 October, 18:00 (the week of the card).
    const tuesday = new Date(2026, 9, 27, 18).getTime();
    timer.start(tuesday);
    timer.tick(tuesday + 99_999 * S);
    const onLogged = vi.fn();
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    try {
      await act(async () => {
        root.render(<TimerView data={data} todayKey="2026-10-27" onLogged={onLogged} />);
      });
      const log = [...container.walk()].find(
        (el: FakeElement) => el.localName === 'button' && el.textContent === 'Log to my week',
      );
      if (log === undefined) throw new Error('no Log button');
      await act(async () => {
        (reactProps(log).onClick as () => void)();
      });
      expect(db.logTimerToWeek).toHaveBeenCalledWith('2026-10-26', 'hiit', 1, 9, {
        rounds: 8,
        blocks: 2,
      });
      expect(onLogged).toHaveBeenCalledWith('hiit', '2026-10-26');
      expect(toasts.toast).toHaveBeenCalledWith('HIIT 20/10 ticked. Add your log.');
      expect(timer.getSnapshot().logged).toBe(true);
    } finally {
      act(() => root.unmount());
      dom.uninstall();
    }
  });
});

async function mountView(
  data = foldOffmat([]),
  todayKey = '2026-10-27',
  around: { wrap?: (view: ReactElement) => ReactElement; path?: string } = {},
) {
  const dom = installFakeDom();
  Object.assign(globalThis.window, { setTimeout, clearTimeout, setInterval, clearInterval });
  if (around.path !== undefined) {
    Object.assign(globalThis.window, { location: { pathname: around.path, search: '', hash: '' } });
  }
  const listeners = recordDocumentListeners(dom.document);
  const { createRoot } = await import('react-dom/client');
  const container = dom.document.createElement('div');
  const root = createRoot(container as unknown as Element);
  const onLogged = vi.fn();
  const view = <TimerView data={data} todayKey={todayKey} onLogged={onLogged} />;
  await act(async () => {
    root.render(around.wrap === undefined ? view : around.wrap(view));
  });
  const button = (text: string): FakeElement | undefined =>
    [...container.walk()].find((el) => el.localName === 'button' && el.textContent === text);
  const click = async (el: FakeElement) => {
    await act(async () => {
      (reactProps(el).onClick as () => void)();
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
    });
  };
  return {
    container,
    button,
    click,
    onLogged,
    listeners,
    close: () => {
      act(() => root.unmount());
      dom.uninstall();
    },
  };
}
const hiitDone = () => {
  timer.prepareSession(
    {
      preset: 'hiit',
      dose: { rounds: 4, blocks: 2, tours: 3 },
      target: { monday: '2026-10-26', session: 'hiit' },
      lastForce: {},
    },
    0,
  );
  timer.start(0);
  timer.tick(99_999 * S);
};

describe('a finished run is a session only while it waits to be logged (review 2026-12-17, D3)', () => {
  it('a breathing that ended has nothing to log: no session, so the tab bar and the header come back', () => {
    timer.selectPreset('breath', 0);
    timer.start(0);
    expect(timerInSession()).toBe(true);
    timer.tick(99_999 * S);
    expect(timer.getSnapshot().status).toBe('done');
    expect(timerInSession()).toBe(false);
  });

  it('a run with a session to log stays one on its board; once its board is left, it is one no more', () => {
    hiitDone();
    expect(timer.getSnapshot().status).toBe('done');
    expect(timerInSession()).toBe(true);
    timer.leaveEnd(100_000 * S);
    expect(timerInSession()).toBe(false);
    // Still offered: the board keeps "Log to my week", in the page's own frame.
    expect(timer.getSnapshot().logged).toBe(false);
    // A new run is a new session.
    timer.start(100_001 * S);
    expect(timerInSession()).toBe(true);
  });

  it('a run taken back from its end is a session again at its next end (review 2026-12-17)', () => {
    hiitDone();
    timer.leaveEnd(100_000 * S);
    expect(timerInSession()).toBe(false);
    // Previous step on the board: the last block again, then it ends again.
    timer.back(100_001 * S);
    expect(timer.getSnapshot().status).not.toBe('done');
    expect(timerInSession()).toBe(true);
    timer.start(100_002 * S);
    timer.tick(200_000 * S);
    expect(timer.getSnapshot().status).toBe('done');
    expect(timerInSession()).toBe(true);
  });

  /** The address the view's cleanup reads (`onTimerViewPath`). */
  const at = (pathname: string): void => {
    Object.assign(globalThis.window, { location: { pathname, search: '', hash: '' } });
  };

  it('StrictMode cleans the view up without leaving it (review 2026-12-17)', async () => {
    hiitDone();
    const strict = await mountView(foldOffmat([]), '2026-10-27', {
      path: '/offmat/timer',
      wrap: (view) => <StrictMode>{view}</StrictMode>,
    });
    expect(timerInSession()).toBe(true);
    at('/offmat');
    strict.close();
    expect(timerInSession()).toBe(false);
  });

  it('a sign-in over the board hides it without leaving it: shown again, still a session (review 2026-12-17)', async () => {
    hiitDone();
    const gate: { show: ((shown: boolean) => void) | null } = { show: null };
    function Shell({ children }: { children: ReactNode }) {
      const [shown, setShown] = useState(true);
      useEffect(() => {
        gate.show = setShown;
      }, []);
      return <Activity mode={shown ? 'visible' : 'hidden'}>{children}</Activity>;
    }
    const shell = await mountView(foldOffmat([]), '2026-10-27', {
      path: '/offmat/timer',
      wrap: (view) => <Shell>{view}</Shell>,
    });
    try {
      await act(async () => gate.show?.(false));
      await act(async () => gate.show?.(true));
      expect(timerInSession()).toBe(true);
    } finally {
      at('/offmat');
      shell.close();
    }
    // Left for another address: the end is seen.
    expect(timerInSession()).toBe(false);
  });

  it('a board taken away while hidden was left: the next Timer view finds its end seen (review 2026-12-17)', async () => {
    // Back on the unlock screen moves the hidden routes: the hidden view goes
    // with no cleanup left to run (its effects went with the hide).
    hiitDone();
    const shown: { set: ((on: boolean) => void) | null; board: ((on: boolean) => void) | null } = {
      set: null,
      board: null,
    };
    function Removable({ children }: { children: ReactNode }) {
      const [on, setOn] = useState(true);
      const [board, setBoard] = useState(true);
      useEffect(() => {
        shown.set = setOn;
        shown.board = setBoard;
      }, []);
      return <Activity mode={on ? 'visible' : 'hidden'}>{board ? children : null}</Activity>;
    }
    const away = await mountView(foldOffmat([]), '2026-10-27', {
      path: '/offmat/timer',
      wrap: (view) => <Removable>{view}</Removable>,
    });
    try {
      expect(timerInSession()).toBe(true);
      await act(async () => shown.set?.(false));
      at('/');
      await act(async () => shown.board?.(false));
      await act(async () => shown.set?.(true));
      at('/offmat/timer');
      await act(async () => shown.board?.(true));
      expect(timerInSession()).toBe(false);
      // Still offered on its board, as after any leave.
      expect(timer.getSnapshot().logged).toBe(false);
    } finally {
      at('/offmat');
      away.close();
    }
  });

  it('leaving the Timer view with a finished run marks its ending seen; a run under way is not touched', async () => {
    hiitDone();
    const v = await mountView();
    expect(timerInSession()).toBe(true);
    v.close();
    expect(timerInSession()).toBe(false);
    timer.start(200_000 * S);
    const w = await mountView();
    w.close();
    expect(timer.getSnapshot().status).not.toBe('done');
    expect(timerInSession()).toBe(true);
  });
});

describe('focus keeps its place when the run removes a control (review 2026-12-17, D2)', () => {
  /** The fake DOM's lookups the view's focus hand-over uses: a tag, or a class. */
  const lookups = () => {
    const proto = Object.getPrototypeOf(document.createElement('div')) as Record<string, unknown>;
    proto.querySelector = function (this: FakeElement, selector: string) {
      const cls = selector.startsWith('.') ? selector.slice(1) : null;
      return (
        [...this.walk()].find(
          (el) =>
            el !== this &&
            (cls === null
              ? el.localName === selector
              : (el.getAttribute('class') ?? '').split(' ').includes(cls)),
        ) ?? null
      );
    };
    proto.focus = function (this: FakeElement) {
      (document as unknown as { activeElement: unknown }).activeElement = this;
    };
  };
  const byLabel = (v: { container: FakeElement }, label: string) =>
    [...v.container.walk()].find(
      (el) => el.localName === 'button' && el.getAttribute('aria-label') === label,
    );
  /** Keyboard focus lands on `el`: the DOM's focus, and React's focus event up to the board. */
  const focusOn = (v: { container: FakeElement }, el: FakeElement) => {
    (document as unknown as { activeElement: unknown }).activeElement = el;
    for (let at: FakeElement | null = el; at !== null; at = at.parentNode as FakeElement | null) {
      const onFocus = reactProps(at).onFocus;
      if (typeof onFocus === 'function') {
        act(() => (onFocus as (e: unknown) => void)({ target: el, currentTarget: at }));
        break;
      }
      if (at === v.container) break;
    }
  };

  it('a breathing that ends by itself with focus on Pause: focus moves to "Breathe again", then back to Pause', async () => {
    timer.selectPreset('breath', 0);
    timer.start(0);
    const v = await mountView();
    try {
      lookups();
      const pause = byLabel(v, 'Pause');
      if (pause === undefined) throw new Error('no Pause');
      focusOn(v, pause);
      await act(async () => {
        timer.tick(99_999 * S);
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
      });
      expect(timer.getSnapshot().status).toBe('done');
      expect(v.container.contains(pause)).toBe(false);
      const again = v.button('Breathe again');
      expect(document.activeElement).toBe(again);
      if (again === undefined) throw new Error('no Breathe again');
      focusOn(v, again);
      await v.click(again);
      expect(v.container.contains(again)).toBe(false);
      expect(document.activeElement).toBe(byLabel(v, 'Pause'));
    } finally {
      v.close();
    }
  });

  it('a breathing that ends with focus on a control it removes off the board (the session bar’s cross): focus moves to "Breathe again" (review 2026-12-17)', async () => {
    timer.selectPreset('breath', 0);
    timer.start(0);
    const v = await mountView();
    try {
      lookups();
      // Focus on the session bar's cross, outside the board: as the breathing
      // ends, it is no session, and the bar goes with its cross.
      const cross = { isConnected: true };
      fireListeners(v.listeners, 'focusin', { target: cross });
      await act(async () => {
        cross.isConnected = false;
        (document as unknown as { activeElement: unknown }).activeElement = document.body;
        timer.tick(99_999 * S);
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
      });
      expect(timer.getSnapshot().status).toBe('done');
      expect(document.activeElement).toBe(v.button('Breathe again'));
    } finally {
      v.close();
    }
  });

  it('a run that ends while focus is elsewhere on the board (the sound) leaves it there', async () => {
    timer.selectPreset('breath', 0);
    timer.start(0);
    const v = await mountView();
    try {
      lookups();
      const sound = byLabel(v, 'Mute the timer') ?? byLabel(v, 'Unmute the timer');
      if (sound === undefined) throw new Error('no sound button');
      focusOn(v, sound);
      await act(async () => {
        timer.tick(99_999 * S);
        for (let i = 0; i < 4; i += 1) await Promise.resolve();
      });
      expect(timer.getSnapshot().status).toBe('done');
      expect(document.activeElement).toBe(sound);
    } finally {
      v.close();
    }
  });
});

describe('review of section 4', () => {
  it('"Log to my week" whose write fails: not logged, no "ticked", the button still offers it (M2)', async () => {
    hiitDone();
    db.logTimerToWeek.mockImplementationOnce(() => Promise.reject(new Error('IndexedDB quota')));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const v = await mountView();
    try {
      const log = v.button('Log to my week');
      if (log === undefined) throw new Error('no Log button');
      await v.click(log);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
      const said = toasts.toast.mock.calls.map((c) => c[0]);
      expect(said).toContain('Not saved. Try again.');
      expect(said).not.toContain('HIIT 20/10 ticked. Add your log.');
      expect(timer.getSnapshot().logged).toBe(false);
      expect(v.onLogged).not.toHaveBeenCalled();
      expect(v.button('Log to my week')?.hasAttribute('disabled')).toBe(false);
    } finally {
      v.close();
      warn.mockRestore();
    }
  });

  it('the circuit recalls "Last time" when picked on the Timer view itself (M3)', async () => {
    const data = foldOffmat([
      { scope: '2026-10-19', key: 'done.force1', value: '1' },
      { scope: '2026-10-19', key: 'force.force1.neckBridge', value: '30' },
    ]);
    timer.selectPreset('force', 0);
    const v = await mountView(data);
    try {
      await act(async () => {
        timer.start(0);
      });
      expect(v.container.textContent).toContain('Last time: 30 s.');
    } finally {
      v.close();
    }
  });

  it('once a session is under way, even paused, its settings are locked: no silent reset (M4)', () => {
    timer.start(0);
    timer.tick(12 * 60 * S);
    timer.pause(12 * 60 * S);
    const before = timer.getSnapshot();
    expect(timer.applyDose({ rounds: 3, blocks: 1, tours: 2 }, 12 * 60 * S + 1)).toBe(false);
    expect(timer.tweak('rounds', 1, 12 * 60 * S + 2)).toBe(false);
    const after = timer.getSnapshot();
    expect([after.status, after.index, after.view.totalSeconds]).toEqual([
      'paused',
      before.index,
      before.view.totalSeconds,
    ]);
    // Start again: the settings are free again.
    timer.reset(13 * 60 * S);
    expect(timer.tweak('rounds', 1, 13 * 60 * S)).toBe(true);
  });

  it('"Set done" stays in the page through the transition, so focus stays on it (M5)', async () => {
    timer.prepareSession(
      {
        preset: 'force',
        dose: { rounds: 4, blocks: 2, tours: 3 },
        target: { monday: '2026-10-26', session: 'force1' },
        lastForce: {},
      },
      0,
    );
    timer.start(0);
    const v = await mountView();
    try {
      const done = v.button('Set done');
      if (done === undefined) throw new Error('no Set done');
      await v.click(done);
      expect(timer.getSnapshot().view.segment?.kind).toBe('trans');
      expect(v.container.contains(done)).toBe(true);
      expect(done.getAttribute('aria-disabled')).toBe('true');
    } finally {
      v.close();
    }
  });

  it('a session started from last week’s card, finished after midnight, ticks THAT session (L6)', async () => {
    // Sunday 25 Oct: "Start timer" on circuit #2 of the week of 19 Oct.
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 25, 23, 40));
    timer.prepareSession(
      {
        preset: 'force',
        dose: { rounds: 4, blocks: 2, tours: 3 },
        target: { monday: '2026-10-19', session: 'force2' },
        lastForce: {},
      },
      Date.now(),
    );
    timer.start(Date.now());
    const t0 = Date.now();
    for (let t = 0; t < 3600 && timer.getSnapshot().status !== 'done'; t += 1) {
      if (timer.getSnapshot().view.segment?.manual === true) timer.setDone(t0 + (t + 10) * S);
      timer.tick(t0 + (t + 40) * S);
    }
    expect(timer.getSnapshot().status).toBe('done');
    vi.useRealTimers();
    const v = await mountView(foldOffmat([]), '2026-10-26'); // 00:05 on Monday
    try {
      const log = v.button('Log to my week');
      if (log === undefined) throw new Error('no Log button');
      await v.click(log);
      const [monday, session, weekday] = db.logTimerToWeek.mock.calls[0] ?? [];
      expect([monday, session, weekday]).toEqual(['2026-10-19', 'force2', 6]);
      // …and the Week view is sent to THAT week, not this one (review s5, M2).
      expect(v.onLogged).toHaveBeenCalledWith('force2', '2026-10-19');
    } finally {
      v.close();
    }
  });

  it('re-tapping the programme already picked keeps the session it was started for (L7)', () => {
    timer.prepareSession(
      {
        preset: 'run',
        dose: { rounds: 4, blocks: 2, tours: 3 },
        target: { monday: '2026-10-26', session: 'run2' },
        lastForce: {},
      },
      0,
    );
    expect(timer.selectPreset('run', 1)).toBe(true);
    expect(timer.getSnapshot().target).toEqual({ monday: '2026-10-26', session: 'run2' });
  });

  it('Play on the finished board starts a new run that can be logged too (L8)', () => {
    hiitDone();
    expect(timer.markLogged(99_999 * S, timer.getSnapshot().startedAt)).toBe(true);
    timer.start(100_000 * S);
    expect(timer.getSnapshot().logged).toBe(false);
  });

  it('"Previous step" while running cues the step it lands on; a skip before Start, then Play, cues its start (L9)', () => {
    timer.start(0);
    timer.tick(601 * S);
    audio.playTones.mockClear();
    haptics.haptic.mockClear();
    timer.back(601.5 * S);
    expect(haptics.haptic).toHaveBeenCalledWith('interval');
    expect(audio.playTones).toHaveBeenCalledTimes(1);
    timer.reset(700 * S);
    timer.skip(700 * S); // the warm-up skipped before Start
    expect(timer.getSnapshot().status).toBe('ready');
    haptics.haptic.mockClear();
    timer.start(760 * S);
    expect(haptics.haptic).toHaveBeenCalledWith('interval');
  });

  it('the settings steppers stay focusable at a bound; the programmes are ONE tab stop (L10)', () => {
    timerPrefs.set({ preset: 'run', configs: { ...structuredClone(DEFAULT_CONFIGS) } });
    resetTimerForTesting();
    for (let i = 0; i < 10; i += 1) timer.tweak('rounds', 1, i);
    const html = renderToStaticMarkup(
      <TimerView data={foldOffmat([])} todayKey="2026-10-27" onLogged={() => undefined} />,
    );
    expect(html).toMatch(/aria-label="Intervals: more" aria-disabled="true"/);
    expect(html).not.toMatch(/aria-label="Intervals: more" disabled=""/);
    const radios = [...html.matchAll(/role="radio"[^>]*tabindex="(-?\d)"/g)].map((m) => m[1]);
    expect(radios).toEqual(['0', '-1', '-1', '-1']);
  });
});

describe('review of section 5', () => {
  /** "Log to my week" held in flight until the test lets it land. */
  function heldLog(): () => void {
    let land: (n: number) => void = () => undefined;
    db.logTimerToWeek.mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          land = resolve;
        }),
    );
    return () => land(2);
  }
  async function settle(): Promise<void> {
    await act(async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    });
  }
  async function tapLog(v: Awaited<ReturnType<typeof mountView>>): Promise<void> {
    const log = v.button('Log to my week');
    if (log === undefined) throw new Error('no Log button');
    await v.click(log);
  }

  it('a log landing once the Timer view is gone calls nobody back to the week (L4)', async () => {
    hiitDone();
    const land = heldLog();
    const v = await mountView();
    await tapLog(v);
    v.close(); // left Off the mat while it saved
    land();
    await settle();
    expect(v.onLogged).not.toHaveBeenCalled();
    // It did land: said, and that run is logged.
    expect(toasts.toast.mock.calls.map((c) => c[0])).toContain('HIIT 20/10 ticked. Add your log.');
    expect(timer.getSnapshot().logged).toBe(true);
  });

  it('Play on the finished board while the log saves: the new run stays unlogged, and stays on screen (L4)', async () => {
    hiitDone();
    const land = heldLog();
    const v = await mountView();
    try {
      await tapLog(v);
      await act(async () => {
        timer.start(100_000 * S);
      });
      land();
      await settle();
      expect(timer.getSnapshot()).toMatchObject({ status: 'running', logged: false });
      expect(v.onLogged).not.toHaveBeenCalled();
      expect(toasts.toast.mock.calls.map((c) => c[0])).toContain(
        'HIIT 20/10 ticked. Add your log.',
      );
    } finally {
      v.close();
    }
  });

  it('the programme already running is no switch: accepted, the session goes on (L9)', () => {
    expect(timer.selectPreset('breath', 0)).toBe(true);
    timer.start(0);
    expect(timer.selectPreset('breath', 5 * S)).toBe(true);
    expect(timer.getSnapshot()).toMatchObject({ preset: 'breath', status: 'running' });
    expect(timer.selectPreset('run', 5 * S)).toBe(false);
  });

  it('the programmes leave Alt/Ctrl/Meta + arrows to the browser (L10)', async () => {
    const v = await mountView();
    try {
      const group = [...v.container.walk()].find((el) => el.getAttribute('role') === 'radiogroup');
      if (group === undefined) throw new Error('no radiogroup');
      for (const mod of ['altKey', 'ctrlKey', 'metaKey']) {
        const preventDefault = vi.fn();
        await act(async () => {
          (reactProps(group).onKeyDown as (e: unknown) => void)({
            key: 'ArrowRight',
            [mod]: true,
            preventDefault,
          });
        });
        expect(preventDefault, mod).not.toHaveBeenCalled();
        expect(timer.getSnapshot().preset, mod).toBe('run');
      }
    } finally {
      v.close();
    }
  });
});

describe('review of section 6', () => {
  const card = (session: 'run1' | 'hiit', preset: 'run' | 'hiit') => ({
    preset,
    dose: { rounds: 4, blocks: 2, tours: 3 },
    target: { monday: '2026-10-26', session },
    lastForce: {},
  });

  it('a card never replaces a session under way: that one is kept, another waits for a choice (M2)', () => {
    expect(timer.prepareSession(card('run1', 'run'), 0)).toBe('prepared');
    timer.start(0);
    timer.tick(700 * S);
    // Running: the same session is shown as it is; another one, "pause it first".
    expect(timer.prepareSession(card('run1', 'run'), 701 * S)).toBe('kept');
    expect(timer.prepareSession(card('hiit', 'hiit'), 701 * S)).toBe('running');
    timer.pause(702 * S);
    const paused = timer.getSnapshot();
    // Paused (leaving Off the mat pauses it): kept for the same session, and for
    // another one too unless the user chooses to replace it.
    expect(timer.prepareSession(card('run1', 'run'), 703 * S)).toBe('kept');
    expect(timer.prepareSession(card('hiit', 'hiit'), 703 * S)).toBe('busy');
    expect(timer.getSnapshot()).toMatchObject({
      status: 'paused',
      index: paused.index,
      preset: 'run',
      target: { monday: '2026-10-26', session: 'run1' },
    });
    expect(timer.prepareSession(card('hiit', 'hiit'), 704 * S, true)).toBe('prepared');
    expect(timer.getSnapshot()).toMatchObject({
      status: 'ready',
      preset: 'hiit',
      target: { monday: '2026-10-26', session: 'hiit' },
    });
  });
});

describe('the board says what comes next once', () => {
  it('a HIIT recover: its cue names the next move, so no second "Next:" line repeats it', () => {
    expect(timer.selectPreset('hiit', 0)).toBe(true);
    timer.start(0);
    timer.tick(21 * S); // the first move done: 9 s of recover left
    const html = renderToStaticMarkup(
      <TimerView data={foldOffmat([])} todayKey="2026-10-27" onLogged={() => undefined} />,
    );
    expect(html).toContain('<p class="om-board__label" aria-live="polite">Recover</p>');
    expect(html.match(/Next: /g)).toHaveLength(1);
    expect(html).toContain('<p class="om-board__next k-num"></p>');
  });
});

describe('a run is not lost to a tap or a reload (2026-12-29)', () => {
  const T = Date.parse('2026-12-29T18:00:00.000Z');
  const clock = (): [string, number, number] => {
    const { status, index, view } = timer.getSnapshot();
    return [status, index, view.clockSeconds];
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T);
  });

  it('a reload finds it paused at the second the page went, for its session, on the day it started', () => {
    const target = { monday: '2026-12-28', session: 'hiit' } as const;
    timer.prepareSession(
      { preset: 'hiit', dose: { rounds: 4, blocks: 2, tours: 3 }, target, lastForce: {} },
      T,
    );
    timer.start(T);
    timer.tick(T + 33 * S); // 20 s of sprawls, 10 to recover, 3 into the next move
    timer.keep(T + 33 * S);
    reloadTimerForTesting();
    expect(clock()).toEqual(['paused', 2, 17]);
    expect(timer.getSnapshot()).toMatchObject({ preset: 'hiit', target, startedAt: T });
    expect(timerInSession()).toBe(true);
    // It goes on from there: the time away is not counted.
    timer.start(T + 900 * S);
    timer.tick(T + 905 * S);
    expect(clock()).toEqual(['running', 2, 12]);
    expect(timer.getSnapshot().view.totalSeconds).toBe(38);
  });

  it('a phone that closes the app with no warning: the step it had reached, or the pause', () => {
    timer.start(T);
    timer.tick(T + 601 * S); // the warm-up is over
    timer.tick(T + 700 * S);
    reloadTimerForTesting();
    expect(clock()).toEqual(['paused', 1, 239]);
    timer.start(T);
    timer.pause(T + 40 * S);
    reloadTimerForTesting();
    expect(clock()).toEqual(['paused', 1, 199]);
  });

  it('a circuit comes back on its set, its clock going up, with the last count it recalled', () => {
    timer.selectPreset('force', T);
    timer.setLastForce({ neckBridge: 12 }, T);
    timer.start(T);
    timer.keep(T + 25 * S);
    reloadTimerForTesting();
    expect(clock()).toEqual(['paused', 0, 25]);
    expect(timer.getSnapshot().view.segment?.label).toMatchObject({
      type: 'exercise',
      exercise: 'neckBridge',
      last: 12,
    });
  });

  it('an ended run comes back to be logged; one logged, left at its end or started over does not', () => {
    const finish = (): void => {
      timer.reset(T);
      timer.start(T);
      timer.tick(T + 99_999 * S);
    };
    finish();
    reloadTimerForTesting();
    expect(clock()[0]).toBe('done');
    expect(timerInSession()).toBe(true);
    timer.markLogged(T, T);
    reloadTimerForTesting();
    expect(clock()[0]).toBe('ready');
    // In the week, then a step back: still in the week. It came back as one to log again,
    // and ticked a session never done (review 2026-12-30).
    finish();
    timer.markLogged(T, T);
    timer.back(T);
    expect(timer.getSnapshot()).toMatchObject({ status: 'paused', logged: true });
    reloadTimerForTesting();
    expect(clock()[0]).toBe('ready');
    finish();
    timer.leaveEnd(T);
    reloadTimerForTesting();
    expect(clock()[0]).toBe('ready');
    timer.start(T);
    timer.reset(T + 5 * S);
    reloadTimerForTesting();
    expect(clock()).toEqual(['ready', 0, 600]);
  });

  it('nothing is kept past six hours, nor read from what is no run', () => {
    timer.start(T);
    timer.keep(T + 5 * S);
    vi.setSystemTime(T + 5 * S + RUN_KEPT_MS);
    reloadTimerForTesting();
    expect(clock()).toEqual(['paused', 0, 595]);
    vi.setSystemTime(T + 6 * S + RUN_KEPT_MS);
    reloadTimerForTesting();
    expect(clock()).toEqual(['ready', 0, 600]);

    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
    });
    // What this file keeps in memory is let go of: the storage is read from here on.
    resetTimerForTesting();
    try {
      const run = {
        preset: 'run',
        configs: DEFAULT_CONFIGS,
        lastForce: {},
        target: null,
        startedAt: T,
        index: 1,
        segAcc: 1000,
        totalAcc: 1000,
      };
      const read = (value: unknown): string => {
        storage.set(
          'matmind.offmat-run',
          typeof value === 'string' ? value : JSON.stringify(value),
        );
        reloadTimerForTesting();
        return clock()[0];
      };
      const at = T + 6 * S + RUN_KEPT_MS;
      expect(read({ run, at })).toBe('paused');
      for (const bad of [
        'x{',
        '',
        [],
        { run },
        { run: { ...run, preset: 'yoga' }, at },
        { run: { ...run, index: 99 }, at },
        { run: { ...run, index: 1.5 }, at },
        { run: { ...run, segAcc: null }, at },
        { run: { ...run, startedAt: 'now' }, at },
      ]) {
        expect(read(bad), JSON.stringify(bad)).toBe('ready');
      }
      // A target it cannot read costs the target, never the run.
      expect(read({ run: { ...run, target: { monday: 1, session: 'swim' } }, at })).toBe('paused');
      expect(timer.getSnapshot().target).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a page that only shows a paused run never writes it over what became of it in another tab', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
    });
    resetTimerForTesting();
    try {
      timer.start(T);
      timer.keep(T + 5 * S); // running: this one is the last to know
      expect(storage.get('matmind.offmat-run')).toContain('"segAcc":5000');
      timer.pause(T + 40 * S);
      expect(storage.get('matmind.offmat-run')).toContain('"segAcc":40000');
      storage.set('matmind.offmat-run', ''); // taken to its end over there, and logged
      timer.keep(T + 9000 * S);
      expect(storage.get('matmind.offmat-run')).toBe('');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a run taken up again brings its own settings, never the other programmes’ of then', () => {
    timer.tweak('rounds', 1, T);
    timer.start(T);
    timer.pause(T + 60 * S);
    const run = timer.hold(T + 60 * S);
    if (run === null) throw new Error('nothing held');
    timer.selectPreset('hiit', T);
    timer.tweak('blocks', 1, T);
    timer.selectPreset('run', T);
    timer.tweak('rounds', -1, T);
    const { blocks } = timerPrefs.get().configs.hiit;
    expect(blocks).toBe(DEFAULT_CONFIGS.hiit.blocks + 1);
    timer.takeUp(run, T);
    expect(timerPrefs.get().configs).toMatchObject({ hiit: { blocks }, run: { rounds: 5 } });
    reloadTimerForTesting();
    expect(timer.getSnapshot().configs).toMatchObject({ hiit: { blocks }, run: { rounds: 5 } });
  });

  it('LIVE: the page that goes keeps the run; back, or hidden for good', async () => {
    const dom = installFakeDom();
    const onDocument = recordListeners(dom.document);
    const onWindow = recordListeners(globalThis.window);
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(dom.document.createElement('div') as unknown as Element);
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/offmat/timer']}>
            <TimerRunner />
          </MemoryRouter>,
        );
      });
      await act(async () => timer.start(T));
      for (const [listeners, type, seconds] of [
        [onWindow, 'pagehide', 21],
        [onDocument, 'visibilitychange', 32],
      ] as const) {
        vi.setSystemTime(T + seconds * S);
        Object.assign(dom.document, { visibilityState: 'hidden' });
        await act(async () => fireListeners(listeners, type));
        reloadTimerForTesting();
        expect(clock()).toEqual(['paused', 0, 600 - seconds]);
        await act(async () => timer.start(T + seconds * S));
      }
    } finally {
      await act(async () => timer.pause(T + 40 * S));
      await act(async () => root.unmount());
      dom.uninstall();
    }
  });

  /** The Timer view, live, over a run `at` seconds in. */
  async function board() {
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/offmat/timer']}>
          <TimerView data={foldOffmat([])} todayKey="2026-12-29" onLogged={() => undefined} />
        </MemoryRouter>,
      );
    });
    return {
      press: async (name: string): Promise<void> => {
        const el = [...container.walk()].find(
          (e) =>
            e.localName === 'button' &&
            (e.getAttribute('aria-label') ?? e.textContent).startsWith(name),
        );
        if (el === undefined) throw new Error(`no ${name}`);
        await act(async () => (reactProps(el).onClick as () => void)());
      },
      undo: async (): Promise<void> => {
        await act(async () => toasts.toast.mock.calls.at(-1)?.[1]?.onAction?.());
      },
      done: async (): Promise<void> => {
        await act(async () => root.unmount());
        dom.uninstall();
      },
    };
  }

  it('LIVE: "Start again" over a run under way is done at once, and its Undo brings the run back, paused', async () => {
    timer.start(T);
    timer.tick(T + 700 * S);
    vi.setSystemTime(T + 700 * S);
    const view = await board();
    try {
      await view.press('Start again');
      expect(clock()).toEqual(['ready', 0, 600]);
      expect(toasts.toast).toHaveBeenLastCalledWith(
        '4×4 run cleared.',
        expect.objectContaining({ actionLabel: 'Undo', key: 'offmat-cleared', replace: true }),
      );
      await view.undo();
      expect(clock()).toEqual(['paused', 1, 140]);
      expect(timer.getSnapshot().startedAt).toBe(T);
      // It is the one on the device again.
      reloadTimerForTesting();
      expect(clock()).toEqual(['paused', 1, 140]);
    } finally {
      await view.done();
    }
  });

  // The notice waits while the phone is locked: "Start again", Start, the whole session done, and
  // its Undo put the false start back in place of it, for good (review 2026-12-30).
  it('LIVE: Undo over another run begun since gives that one back in turn', async () => {
    timer.start(T);
    timer.tick(T + 20 * S);
    vi.setSystemTime(T + 20 * S);
    const view = await board();
    try {
      await view.press('Start again');
      await act(async () => timer.start(T + 24 * S));
      vi.setSystemTime(T + 99_999 * S);
      await act(async () => timer.visible(T + 99_999 * S));
      expect(timer.getSnapshot()).toMatchObject({ status: 'done', logged: false });
      await view.undo();
      expect(clock()).toEqual(['paused', 0, 580]);
      expect(toasts.toast).toHaveBeenCalledTimes(2);
      expect(toasts.toast).toHaveBeenLastCalledWith(
        '4×4 run cleared.',
        expect.objectContaining({ actionLabel: 'Undo', key: 'offmat-cleared', replace: true }),
      );
      await view.undo();
      const startedAt = T + 24 * S;
      expect(timer.getSnapshot()).toMatchObject({ status: 'done', logged: false, startedAt });
    } finally {
      await view.done();
    }
  });

  it('LIVE: so does another programme; the same one again, a run not started or one in the week say nothing', async () => {
    const view = await board();
    try {
      await view.press('Start again');
      await view.press('HIIT 20/10');
      await view.press('4×4 run');
      expect(toasts.toast).not.toHaveBeenCalled();

      await act(async () => timer.start(T));
      await act(async () => timer.pause(T + 30 * S));
      await view.press('4×4 run');
      expect(clock()).toEqual(['paused', 0, 570]);
      expect(toasts.toast).not.toHaveBeenCalled();
      await view.press('Breathing 4/6');
      expect(timer.getSnapshot()).toMatchObject({ preset: 'breath', status: 'ready' });
      expect(toasts.toast).toHaveBeenCalledTimes(1);
      await view.undo();
      expect(timer.getSnapshot().preset).toBe('run');
      expect(timerPrefs.get().preset).toBe('run');
      expect(clock()).toEqual(['paused', 0, 570]);

      // Ended and not in the week yet: there is something to miss; once it is there, nothing.
      await act(async () => timer.start(T));
      await act(async () => timer.tick(T + 99_999 * S));
      await view.press('Start again');
      expect(toasts.toast).toHaveBeenCalledTimes(2);
      await view.undo();
      expect(clock()[0]).toBe('done');
      await act(async () => void timer.markLogged(T, timer.getSnapshot().startedAt));
      await view.press('Start again');
      expect(toasts.toast).toHaveBeenCalledTimes(2);
    } finally {
      await view.done();
    }
  });
});

describe('a tap is felt, as on the kit’s own buttons (2026-12-29)', () => {
  const labelled = (container: FakeElement, name: string): FakeElement => {
    const el = [...container.walk()].find((one) => one.getAttribute('aria-label') === name);
    if (el === undefined) throw new Error(`no "${name}"`);
    return el;
  };
  const felt = (): string[] => haptics.haptic.mock.calls.map(([kind]) => kind);

  it('the timer’s buttons tick first; the cue a step brings comes after, so it is the one felt', async () => {
    const live = await mountView();
    try {
      for (const [name, kinds] of [
        ['Mute the timer', ['tick']],
        ['Start', ['tick', 'interval']],
        ['Next step', ['tick', 'interval']],
        ['Previous step', ['tick', 'interval']],
        ['Pause', ['tick']],
      ] as const) {
        haptics.haptic.mockClear();
        await live.click(labelled(live.container, name));
        expect(felt(), name).toEqual(kinds);
      }
      haptics.haptic.mockClear();
      const programme = [...live.container.walk()].find(
        (el) => el.getAttribute('role') === 'radio' && el.getAttribute('aria-checked') === 'false',
      );
      await live.click(programme as FakeElement);
      expect(felt()).toEqual(['tick']);
    } finally {
      live.close();
    }
  });

  it('a setting ticks as it moves, and not at its bound', async () => {
    const live = await mountView();
    try {
      const more = (): FakeElement =>
        labelled(live.container, `${OFFMAT_TIMER_COPY.tweakRounds}: more`);
      haptics.haptic.mockClear();
      let taps = 0;
      while (more().getAttribute('aria-disabled') !== 'true' && taps < 20) {
        await live.click(more());
        taps += 1;
      }
      expect(taps).toBeGreaterThan(0);
      expect(felt()).toEqual(Array.from({ length: taps }, () => 'tick'));
      await live.click(more());
      expect(felt()).toHaveLength(taps);
    } finally {
      live.close();
    }
  });

  it('the bar over the other views: to the timer, and its pause', async () => {
    timer.start(0);
    const dom = installFakeDom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.document.createElement('div');
    const root = createRoot(container as unknown as Element);
    const onOpen = vi.fn();
    try {
      await act(async () =>
        root.render(<TimerMiniBar profile={foldOffmat([]).profile} onOpen={onOpen} />),
      );
      haptics.haptic.mockClear();
      const [open, pause] = [...container.walk()].filter((el) => el.localName === 'button');
      act(() => (reactProps(open as FakeElement).onClick as () => void)());
      expect(onOpen).toHaveBeenCalledTimes(1);
      act(() => (reactProps(pause as FakeElement).onClick as () => void)());
      expect(timer.getSnapshot().status).toBe('paused');
      expect(felt()).toEqual(['tick', 'tick']);
    } finally {
      act(() => root.unmount());
      dom.uninstall();
    }
  });
});

describe('a session is read from a distance (2026-12-29)', () => {
  const CSS = code(
    readFileSync(new URL('../src/app/screens/offmat/offmat.css', import.meta.url), 'utf8'),
    'offmat.css',
  );
  const inSession = {
    wrap: (view: ReactElement) =>
      cloneElement(view as ReactElement<{ inSession: boolean }>, { inSession: true }),
  };
  const ring = (container: FakeElement): FakeElement => {
    const el = container.byClass('om-ring');
    if (el === null) throw new Error('no ring');
    return el;
  };
  const press = (live: Awaited<ReturnType<typeof mountView>>, name: string) =>
    live.click(
      [...live.container.walk()].find(
        (el) => el.getAttribute('aria-label') === name,
      ) as FakeElement,
    );

  it.each([
    ['a phone of today', 390, 844, 16, 340],
    ['a narrower one: what is left beside its margins and its words', 360, 800, 16, 300],
    ['a short one, a small one: never less than it had', 360, 740, 16, 280],
    ['the same phone with extra-large text, whose words need the room', 390, 844, 20, 280],
    ['a desktop', 1440, 1000, 16, 340],
    ['a phone on its side', 844, 390, 16, 280],
  ])('the ring takes the room there is: %s', (_name, width, height, rem, size) => {
    expect(sessionRing({ width, height, rem })).toBe(size);
  });

  it('beside the programmes it is what it was; in a session it takes the page, and follows it', async () => {
    const page = await mountView();
    expect(ring(page.container).style.width).toBe('280px');
    page.close();

    let onWindow: RecordedListener[] = [];
    const live = await mountView(undefined, undefined, {
      wrap: (view) => {
        onWindow = recordListeners(globalThis.window);
        return inSession.wrap(view);
      },
    });
    try {
      expect(ring(live.container).style.width).toBe('340px');
      // The phone is turned on its side.
      Object.assign(document.documentElement, { clientWidth: 844, clientHeight: 390 });
      await act(async () => fireListeners(onWindow, 'resize'));
      expect(ring(live.container).style.width).toBe('280px');
    } finally {
      live.close();
    }
  });

  it.each(['run', 'hiit'] as const)(
    '%s: each step has a ring of its own, which only empties',
    async (preset) => {
      timer.selectPreset(preset, 0);
      const live = await mountView(undefined, undefined, inSession);
      try {
        await act(async () => timer.start(0));
        const first = ring(live.container);
        await act(async () => timer.tick(3 * S));
        expect(ring(live.container)).toBe(first);
        await press(live, OFFMAT_TIMER_COPY.skip);
        expect(ring(live.container)).not.toBe(first);
      } finally {
        live.close();
      }
    },
  );

  it.each(['force', 'breath'] as const)(
    '%s: one ring all along, it counts the sets or follows the breath',
    async (preset) => {
      timer.selectPreset(preset, 0);
      const live = await mountView(undefined, undefined, inSession);
      try {
        await act(async () => timer.start(0));
        const first = ring(live.container);
        expect(first.getAttribute('class')).not.toContain('om-ring--step');
        await press(live, OFFMAT_TIMER_COPY.skip);
        expect(ring(live.container)).toBe(first);
      } finally {
        live.close();
      }
    },
  );

  it('"Paused" stands in the ring, and the step keeps its name', async () => {
    const live = await mountView(undefined, undefined, inSession);
    try {
      await act(async () => timer.start(0));
      expect(ring(live.container).textContent).toBe('10:00');
      await press(live, OFFMAT_TIMER_COPY.pause);
      expect(ring(live.container).byClass('k-ring__sublabel')?.textContent).toBe('Paused');
      expect(live.container.byClass('om-board__label')?.textContent).toBe('Warm-up');
    } finally {
      live.close();
    }
  });

  const block = (selector: string): string => {
    const at = CSS.indexOf(`${selector} {`);
    if (at < 0) throw new Error(`no ${selector}`);
    return CSS.slice(at, CSS.indexOf('}', at));
  };

  it('a notice comes in at the top of the timer, in a session or not: Start stands at the bottom', () => {
    // "4×4 run cleared. Undo" stood on Start for its 8 s, and for good under a mouse (review
    // 2026-12-30).
    const notices = block(':root:has(.om-board) .k-toasts');
    expect(notices).toContain('top: calc(var(--safe-t) + 60px);');
    expect(notices).toContain('bottom: auto;');
  });

  it('the longest name keeps to one line at every text size, down to a 320 px phone', () => {
    // Extra large, "Neck-and-shoulder bridge" took two, and moved the controls 40 px, off the
    // screen (review 2026-12-30).
    expect(block('.k-screen--session .om-board__label')).toContain(
      'font-size: min(7.1vw, var(--fs-display));',
    );
  });

  it('nothing moves from a step to the next: what is empty at some of them keeps its lines', () => {
    // The round, which a recovery has not.
    expect(block('.k-screen--session .om-board__top')).toContain('min-height: var(--lh-small)');
    // The cue and what comes next: a move's words take three lines on a phone.
    expect(block('.k-screen--session .om-board__words')).toContain(
      'min-height: calc(3 * var(--lh-body) + var(--sp-1))',
    );
    expect(block(".k-screen--session [data-preset='hiit'] .om-board__words")).toContain(
      'min-height: calc(4 * var(--lh-body) + var(--sp-1))',
    );
    // "Paused" is out of the digits' flow; the digits follow the ring, not the text size.
    expect(block('.om-ring .k-ring__sublabel')).toContain('position: absolute');
    expect(block('.k-screen--session .k-countdown.om-clock')).toContain('font-size: 31cqi');
    expect(CSS).toMatch(
      /@starting-style \{\s*\.om-ring--step \.k-ring__arc \{\s*stroke-dashoffset: 0;\s*\}\s*\}/,
    );
  });
});

/**
 * The off-mat timer's cues through the REAL pwa/audio.ts (SPEC §7 "Off the
 * mat", Timer; review of section 4, finding 1): on a fake AudioContext whose
 * clock is the (fake) wall clock, the store ticked by the REAL TimerRunner —
 * or by a runner whose interval starts a few ms after the tap, as a passive
 * effect does —, every step's tone and the finish chime play IN FULL: the
 * tick that notices a boundary never cancels the tone that boundary just
 * started. Each oscillator's audible span = [start, first stop]; a cancel's
 * `stop()` with no time stops it at once.
 *
 * Review of section 5, finding 1: the audio clock can FREEZE while the page
 * is hidden (iOS suspends the context) and then lags the wall clock. A
 * boundary the wall clock passed has not sounded yet, so its schedule is not
 * "covered": it is cancelled and the landing cue plays at once — never
 * released to sound later, out of reach of a pause or "Start again".
 */
import { act } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeDom } from './helpers/fakeDom';

vi.mock('../src/app/pwa/haptics', () => ({ haptic: vi.fn(), HAPTIC_PATTERNS: {} }));
vi.mock('../src/app/ui/kit/Toast', () => ({ toast: vi.fn() }));

let T0 = 0;
/** The audio clock: 10 s at T0, then the wall clock, minus the time it spent frozen. */
let frozenAt: number | null = null;
let lost = 0;
/** The context will not resume (an OS audio interruption, no gesture). */
let refuse = false;
/** Its resume() hangs until `wake()` (an OS audio interruption that ends later). */
let hanging: (() => void)[] | null = null;
/** The clock's runs, [audio, wall s since T0] where each began (it froze between two). */
let runs: [number, number][] = [];
const wallNow = (): number => (Date.now() - T0) / 1000;
const flowing = (): number => 10 + wallNow() - lost;
const audioNow = (): number => frozenAt ?? flowing();
/** When an audio time sounds, in wall seconds since T0. */
function wallOf(audio: number): number {
  let run: [number, number] = runs[0] ?? [10, 0];
  for (const r of runs) if (r[0] <= audio) run = r;
  return run[1] + (audio - run[0]);
}

class FakeOsc {
  type = '';
  frequency = { value: 0 };
  /** The audio time it was made at: a start before it is a tone whose envelope is over. */
  created = audioNow();
  startAt = Number.NaN;
  stops: number[] = [];
  connect(): void {}
  start(t: number): void {
    this.startAt = t;
  }
  stop(t?: number): void {
    // stop() / stop(0) / a past time: at once (Web Audio).
    this.stops.push(t === undefined || t < audioNow() ? audioNow() : t);
  }
}
class FakeParam {
  value = 0;
  setValueAtTime(): void {}
  linearRampToValueAtTime(): void {}
  exponentialRampToValueAtTime(): void {}
}
class FakeAudioContext {
  static last: FakeAudioContext | null = null;
  destination = {};
  oscs: FakeOsc[] = [];
  constructor() {
    FakeAudioContext.last = this;
  }
  get state(): string {
    return frozenAt === null ? 'running' : 'suspended';
  }
  get currentTime(): number {
    return audioNow();
  }
  createOscillator(): FakeOsc {
    const o = new FakeOsc();
    this.oscs.push(o);
    return o;
  }
  createGain() {
    return { gain: new FakeParam(), connect(): void {} };
  }
  resume(): Promise<void> {
    if (frozenAt !== null && hanging !== null) {
      const waiting = hanging;
      return new Promise((resolve) => waiting.push(resolve));
    }
    if (frozenAt !== null && !refuse) {
      lost += flowing() - frozenAt;
      runs.push([frozenAt, wallNow()]);
      frozenAt = null;
    }
    return Promise.resolve();
  }
}
(globalThis as Record<string, unknown>).AudioContext = FakeAudioContext;

const { timer, timerPrefs, timerSound, resetTimerForTesting } =
  await import('../src/app/screens/offmat/timerStore');
const { TimerRunner } = await import('../src/app/screens/offmat/TimerRunner');
const { DEFAULT_CONFIGS } = await import('../src/app/screens/offmat/timerEngine');

/** The oscillators made before this test (the context outlives a test). */
let from = 0;

/** Every tone of this test that was meant to play, with what was really heard. */
function heard(sinceAudio: number) {
  const c = FakeAudioContext.last;
  return (c?.oscs ?? [])
    .slice(from)
    .filter((o) => o.startAt >= sinceAudio)
    .map((o) => {
      // The first stop is the tone's own (at + duration + 0.05); a later one, a cancel.
      const meant = (o.stops[0] ?? Number.NaN) - o.startAt - 0.05;
      const end = Math.min(...o.stops);
      return {
        hz: o.frequency.value,
        at: +(o.startAt - 10).toFixed(3),
        meant: +meant.toFixed(3),
        audible: +Math.max(0, Math.min(end - o.startAt, meant)).toFixed(3),
      };
    });
}

beforeEach(() => {
  from = FakeAudioContext.last?.oscs.length ?? 0;
  vi.useFakeTimers();
  vi.setSystemTime(1_800_000_000_000);
  T0 = Date.now();
  frozenAt = null;
  lost = 0;
  refuse = false;
  hanging = null;
  runs = [[10, 0]];
  timerSound.set(true);
  // 4×4 settings shortened: no warm-up, 2 × 60 s effort with a 30 s jog between.
  timerPrefs.set({
    preset: 'run',
    configs: {
      ...structuredClone(DEFAULT_CONFIGS),
      run: { rounds: 2, work: 60, rest: 30, warm: 0 },
    },
  });
  resetTimerForTesting();
});

afterEach(() => {
  resetTimerForTesting();
  vi.useRealTimers();
});

describe('boundary tones under the real runner (review s4, finding 1)', () => {
  it('the real TimerRunner: the jog tone, the next effort tone and the finish chime play in full', async () => {
    const dom = installFakeDom();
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
      await act(async () => {
        timer.start(Date.now());
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(151_000);
      });
      expect(timer.getSnapshot().status).toBe('done');
      const tones = heard(10.5); // after the start's own tone
      for (const t of tones.filter((x) => x.hz !== 880 || x.at >= 150)) {
        expect(t.audible, `${t.hz} Hz at ${t.at}s`).toBeGreaterThanOrEqual(t.meant);
      }
    } finally {
      act(() => root.unmount());
      await vi.advanceTimersByTimeAsync(1);
      dom.uninstall();
    }
  });

  for (const lagMs of [8, 120, 240]) {
    it(`a runner whose interval starts ${lagMs} ms after the tap (a passive effect's delay)`, async () => {
      timer.start(Date.now());
      await vi.advanceTimersByTimeAsync(lagMs);
      const id = setInterval(() => timer.tick(Date.now()), 250);
      await vi.advanceTimersByTimeAsync(151_000);
      clearInterval(id);
      expect(timer.getSnapshot().status).toBe('done');
      const tones = heard(10.5);
      const finishHigh = tones.find((t) => t.hz === 880 && t.at > 150);
      expect(finishHigh?.audible, 'the finish chime’s second note').toBeGreaterThan(0);
      const jog = tones.find((t) => t.hz === 440);
      expect(jog?.audible, 'the jog tone').toBeGreaterThanOrEqual(0.45);
    });
  }
});

describe('a clock that froze while the page was hidden (review s5, finding 1)', () => {
  /** The tones that will really sound, in wall seconds: started, not stopped before. */
  function sounding() {
    const c = FakeAudioContext.last;
    return (c?.oscs ?? [])
      .slice(from)
      .filter((o) => Math.min(...o.stops) > o.startAt)
      .map((o) => ({ hz: o.frequency.value, wall: +wallOf(o.startAt).toFixed(2) }));
  }
  /** The runner's tick every 250 ms for `ms`. */
  async function runFor(ms: number): Promise<void> {
    const id = setInterval(() => timer.tick(Date.now()), 250);
    await vi.advanceTimersByTimeAsync(ms);
    clearInterval(id);
  }
  /** Effort 0–60 s: hidden at 30 s (the clock freezes, no tick), back at 70 s, in the jog. */
  async function backInTheJog(): Promise<void> {
    timer.start(Date.now());
    await runFor(30_000);
    frozenAt = audioNow();
    await vi.advanceTimersByTimeAsync(40_000);
    timer.visible(Date.now());
    await vi.advanceTimersByTimeAsync(0);
  }

  it('the jog tone plays on the return; the stale 3-2-1 and jog tone never sound in the next effort', async () => {
    await backInTheJog();
    await runFor(81_000);
    expect(timer.getSnapshot().status).toBe('done');
    const all = sounding();
    expect(all.find((t) => t.hz === 440)?.wall, 'the jog tone, on the return').toBeCloseTo(70, 1);
    // The second effort runs 90–150 s: no jog tone, no pip before its own last 3 s.
    const stale = all.filter((t) => t.wall > 90.5 && t.wall < 147 && t.hz !== 660);
    expect(stale).toEqual([]);
    // The jog's own 3-2-1 and the next effort's tone, then the end, on time.
    expect(all.filter((t) => t.wall > 80).map((t) => [t.hz, t.wall])).toEqual([
      [880, 87],
      [880, 88],
      [880, 89],
      [660, 90],
      [880, 147],
      [880, 148],
      [880, 149],
      [660, 150],
      [880, 150.3],
    ]);
  });

  it('a pause in the next effort silences every tone still to come', async () => {
    await backInTheJog();
    await runFor(22_000); // 92 s
    timer.pause(Date.now());
    await vi.advanceTimersByTimeAsync(30_000);
    expect(timer.getSnapshot().status).toBe('paused');
    expect(sounding().filter((t) => t.wall > 92)).toEqual([]);
  });

  it('"Start again" in the jog silences them too', async () => {
    await backInTheJog();
    await runFor(10_000); // 80 s
    timer.reset(Date.now());
    await vi.advanceTimersByTimeAsync(40_000);
    expect(sounding().filter((t) => t.wall > 80)).toEqual([]);
  });

  it('a schedule that never reached the clock (it would not resume) covers nothing: the boundary sounds', async () => {
    frozenAt = audioNow();
    refuse = true;
    timer.start(Date.now());
    await vi.advanceTimersByTimeAsync(0);
    refuse = false; // the interruption ended: the next cue resumes the context
    await runFor(61_000);
    expect(sounding().map((t) => [t.hz, t.wall])).toContainEqual([440, 60]);
  });
});

describe('a context stuck waking up (review s6, not counted by round 5)', () => {
  /** The tones that will really sound, in wall seconds: started, not stopped before. */
  function sounding() {
    const c = FakeAudioContext.last;
    return (c?.oscs ?? [])
      .slice(from)
      .filter((o) => Math.min(...o.stops) > o.startAt)
      .map((o) => ({ hz: o.frequency.value, wall: +wallOf(o.startAt).toFixed(2) }));
  }
  async function runFor(ms: number): Promise<void> {
    const id = setInterval(() => timer.tick(Date.now()), 250);
    await vi.advanceTimersByTimeAsync(ms);
    clearInterval(id);
  }
  /** The interruption ends: the clock flows again and every hanging resume() returns. */
  function wake(): void {
    const waiting = hanging ?? [];
    hanging = null;
    if (frozenAt !== null) {
      lost += flowing() - frozenAt;
      runs.push([frozenAt, wallNow()]);
      frozenAt = null;
    }
    for (const resolve of waiting) resolve();
  }

  it('the cues asked meanwhile never sound late in a burst; the schedule keeps its wall-clock aim', async () => {
    timer.start(Date.now());
    await runFor(50_000);
    // 50 s: an interruption — the clock stops and resume() hangs until it ends.
    frozenAt = audioNow();
    hanging = [];
    await runFor(95_000); // the jog (60 s) and the second effort (90 s) start meanwhile
    wake(); // 145 s
    await runFor(10_000);
    expect(timer.getSnapshot().status).toBe('done');
    expect(sounding().filter((t) => t.wall > 50).map((t) => [t.hz, t.wall])).toEqual([
      [880, 147],
      [880, 148],
      [880, 149],
      [660, 150],
      [880, 150.3],
    ]);
  });
});

describe('audio wake-ups (review s7, not counted by round 6)', () => {
  /** Tones that will be heard, in wall seconds: started, not stopped first, and not placed in the past. */
  function audible() {
    const c = FakeAudioContext.last;
    return (c?.oscs ?? [])
      .slice(from)
      .filter((o) => Math.min(...o.stops) > o.startAt && o.startAt >= o.created - 0.02)
      .map((o) => ({ hz: o.frequency.value, wall: +wallOf(o.startAt).toFixed(2) }));
  }
  async function runFor(ms: number): Promise<void> {
    const id = setInterval(() => timer.tick(Date.now()), 250);
    await vi.advanceTimersByTimeAsync(ms);
    clearInterval(id);
  }
  function wake(): void {
    const waiting = hanging ?? [];
    hanging = null;
    if (frozenAt !== null) {
      lost += flowing() - frozenAt;
      runs.push([frozenAt, wallNow()]);
      frozenAt = null;
    }
    for (const resolve of waiting) resolve();
  }

  it('a schedule the context places just after its boundary leaves that tone out: the boundary cues itself', async () => {
    timer.start(Date.now());
    await runFor(30_000);
    frozenAt = audioNow(); // hidden: the clock stops…
    hanging = []; // …and it will take a moment to come back
    await vi.advanceTimersByTimeAsync(29_600);
    timer.visible(Date.now()); // 59.6 s: 0.4 s left in the effort, the cues re-aimed
    await vi.advanceTimersByTimeAsync(450);
    wake(); // 60.05 s: the boundary has passed, no tick has seen it yet
    await vi.advanceTimersByTimeAsync(50);
    timer.tick(Date.now()); // 60.1 s
    await vi.advanceTimersByTimeAsync(0);
    const jog = audible().find((t) => t.hz === 440);
    expect(jog?.wall, 'the jog tone, heard once the tick sees the boundary').toBeCloseTo(60.1, 1);
  });

  it('a context slow to wake (Bluetooth, a cold start) still sounds the start, a moment late', async () => {
    frozenAt = audioNow();
    hanging = [];
    timer.start(Date.now());
    await vi.advanceTimersByTimeAsync(2_000);
    wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(audible().find((t) => t.hz === 660)?.wall).toBeCloseTo(2, 1);
  });
});

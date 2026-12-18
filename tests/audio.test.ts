/**
 * WebAudio cues (SPEC §7 Rehearse, §7 Off the mat): one shared AudioContext
 * module (`pwa/audio.ts`) under Rehearse's chime and the off-mat timer's
 * cues. The Rehearse chime is pinned call by call — the refactor that moved
 * the context and the tone out of `rehearse/beep.ts` must leave it
 * byte-identical — and the tone scheduler is checked for timing and cancel.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Call = [string, number, number];

class FakeParam {
  value = 0;
  calls: Call[] = [];
  setValueAtTime(v: number, t: number): void {
    this.calls.push(['set', v, t]);
  }
  linearRampToValueAtTime(v: number, t: number): void {
    this.calls.push(['linear', v, t]);
  }
  exponentialRampToValueAtTime(v: number, t: number): void {
    this.calls.push(['exp', v, t]);
  }
}

class FakeOsc {
  type = '';
  frequency = { value: 0 };
  starts: number[] = [];
  stops: number[] = [];
  connected = 0;
  connect(): void {
    this.connected += 1;
  }
  start(t: number): void {
    this.starts.push(t);
  }
  stop(t: number): void {
    this.stops.push(t);
  }
}

class FakeGain {
  gain = new FakeParam();
  connected = 0;
  connect(): void {
    this.connected += 1;
  }
}

class FakeAudioContext {
  static last: FakeAudioContext | null = null;
  state: 'running' | 'suspended' = 'running';
  currentTime = 10;
  destination = {};
  oscs: FakeOsc[] = [];
  gains: FakeGain[] = [];
  constructor() {
    FakeAudioContext.last = this;
  }
  createOscillator(): FakeOsc {
    const osc = new FakeOsc();
    this.oscs.push(osc);
    return osc;
  }
  createGain(): FakeGain {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }
  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.resetModules();
  FakeAudioContext.last = null;
  (globalThis as Record<string, unknown>).AudioContext = FakeAudioContext;
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'AudioContext');
});

/** The automation a tone at `at` (s) of `dur` (s), peak 0.18, makes. */
function chime(at: number, dur: number): Call[] {
  return [
    ['set', 0, at],
    ['linear', 0.18, at + 0.02],
    ['exp', 0.0001, at + dur],
  ];
}

describe('the Rehearse chime is unchanged (golden)', () => {
  it('transition: 880 Hz then 1174.66 Hz, 0.18 s and 0.24 s, sine, peak 0.18', async () => {
    const { playBeep } = await import('../src/app/screens/rehearse/beep');
    playBeep('transition');
    await flush();
    const c = FakeAudioContext.last;
    expect(c?.oscs.map((o) => [o.type, o.frequency.value, o.starts, o.stops])).toEqual([
      ['sine', 880, [10], [10 + 0.18 + 0.05]],
      ['sine', 1174.66, [10.18], [10.18 + 0.24 + 0.05]],
    ]);
    const calls = c?.gains.map((g) => g.gain.calls) ?? [];
    expect(calls[0]).toEqual(chime(10, 0.18));
    for (const [i, [kind, v, t]] of (calls[1] ?? []).entries()) {
      const want = chime(10.18, 0.24)[i];
      expect([kind, v]).toEqual([want?.[0], want?.[1]]);
      expect(t).toBeCloseTo(want?.[2] ?? Number.NaN, 10);
    }
    expect(c?.oscs.every((o) => o.connected === 1)).toBe(true);
    expect(c?.gains.every((g) => g.connected === 1)).toBe(true);
  });

  it('complete: the rising triad 659.25 / 830.61 / 987.77 Hz', async () => {
    const { playBeep } = await import('../src/app/screens/rehearse/beep');
    playBeep('complete');
    await flush();
    const c = FakeAudioContext.last;
    expect(c?.oscs.map((o) => o.frequency.value)).toEqual([659.25, 830.61, 987.77]);
    expect(c?.oscs.map((o) => o.starts[0])).toEqual([10, 10.2, 10.4]);
    const stops = c?.oscs.map((o) => o.stops[0] ?? Number.NaN) ?? [];
    for (const [i, want] of [10.25, 10.45, 10.85].entries()) expect(stops[i]).toBeCloseTo(want, 10);
  });

  it('a context that will not resume skips the chime instead of queueing it', async () => {
    FakeAudioContext.prototype.resume = function (this: FakeAudioContext) {
      return Promise.resolve();
    };
    const { playBeep } = await import('../src/app/screens/rehearse/beep');
    playBeep('transition'); // creates the context, running
    await flush();
    const c = FakeAudioContext.last;
    if (c === null) throw new Error('no context');
    c.state = 'suspended';
    c.oscs.length = 0;
    playBeep('transition');
    await flush();
    expect(c.oscs).toHaveLength(0);
    FakeAudioContext.prototype.resume = function (this: FakeAudioContext) {
      this.state = 'running';
      return Promise.resolve();
    };
  });
});

describe('the shared tone scheduler (the off-mat timer)', () => {
  it('schedules tones on the audio clock, their peak as asked', async () => {
    const { scheduleTones } = await import('../src/app/pwa/audio');
    scheduleTones(
      [
        { frequency: 880, at: 0, duration: 0.09, peak: 0.4 },
        { frequency: 660, at: 1, duration: 0.6, peak: 0.4 },
      ],
      2.5,
    );
    await flush();
    const c = FakeAudioContext.last;
    expect(c?.oscs.map((o) => [o.frequency.value, o.starts[0]])).toEqual([
      [880, 12.5],
      [660, 13.5],
    ]);
    expect(c?.gains[0]?.gain.calls[1]).toEqual(['linear', 0.4, 12.52]);
  });

  it('cancel silences what it scheduled, and a cancel before the clock is read schedules nothing', async () => {
    const { scheduleTones } = await import('../src/app/pwa/audio');
    const cue = scheduleTones([{ frequency: 880, at: 0, duration: 0.09 }], 1);
    await flush();
    const c = FakeAudioContext.last;
    expect(c?.oscs).toHaveLength(1);
    cue.cancel();
    expect(c?.oscs[0]?.stops).toHaveLength(2); // its scheduled stop, then the cancel
    const early = scheduleTones([{ frequency: 440, at: 0, duration: 0.45 }], 1);
    early.cancel();
    await flush();
    expect(c?.oscs).toHaveLength(1);
  });

  it('playTones plays now; without WebAudio everything is a safe no-op', async () => {
    const { playTones } = await import('../src/app/pwa/audio');
    playTones([{ frequency: 523, at: 0, duration: 0.18 }]);
    await flush();
    expect(FakeAudioContext.last?.oscs[0]?.starts).toEqual([10]);
    Reflect.deleteProperty(globalThis, 'AudioContext');
    vi.resetModules();
    const audio = await import('../src/app/pwa/audio');
    expect(() => audio.playTones([{ frequency: 523, at: 0, duration: 0.18 }])).not.toThrow();
    expect(() => audio.scheduleTones([], 1).cancel()).not.toThrow();
    await expect(audio.resumeAudio()).resolves.toBeUndefined();
  });
});

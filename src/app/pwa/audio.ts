/**
 * WebAudio cues (SPEC §7 Rehearse, §7 Off the mat, §8): ONE lazily created
 * AudioContext for the app, and sine tones on its clock. Rehearse's soft
 * chime (`screens/rehearse/beep.ts`) and the off-mat timer's louder cues both
 * play through here. No-ops wherever WebAudio is unavailable (SSR, old
 * browsers, vitest/node).
 *
 * The context is primed from a user gesture (Start) so autoplay policies
 * never block a later cue. A suspended context is awaited back to life
 * BEFORE reading its clock — scheduling against a frozen clock would queue
 * every missed cue into one burst on resume — and when it will not resume
 * (an OS interruption, no gesture), the cue is skipped. A cue that waited
 * for it is never played much too late either (review of section 6): a
 * "now" cue more than `LATE_S` late is dropped — the burst of every step an
 * interruption queued —, while a slow wake-up (Bluetooth, a cold start)
 * still sounds; a schedule keeps its wall-clock aim, moved back by the
 * wait, and a tone whose start has passed is left out — and never counts as
 * begun, so the boundary it marked cues itself (review s7).
 */

/** How late a "now" cue may still sound: past this, it belongs to a moment long gone. */
const LATE_S = 3;
/** A scheduled tone further in the past than its attack would be a silent tail. */
const PAST_S = 0.02;
/** A shorter wait is the placement itself (a microtask), not a context waking up. */
const WAKE_S = 0.05;

let ctx: AudioContext | null = null;

function audioContext(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  if (ctx === null) {
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
  }
  return ctx;
}

/**
 * Resume a suspended context — from a real gesture or a visibility restore
 * (a resume attempted from timer context has no gesture and may never take).
 * Safe no-op when WebAudio is unavailable or the context already runs.
 */
export async function resumeAudio(): Promise<void> {
  const c = audioContext();
  if (c === null || c.state !== 'suspended') return;
  try {
    await c.resume();
  } catch {
    // Still suspended or closed: cues are skipped instead of queued.
  }
}

/** Call from a user gesture (a Start button) so later cues are allowed. */
export function primeAudio(): void {
  void resumeAudio();
}

export interface Tone {
  /** Hz. */
  frequency: number;
  /** Seconds after the moment the cue is played or scheduled for. */
  at: number;
  /** Seconds, attack to silence. */
  duration: number;
  /** Peak gain; default 0.18 — a chime, not an alarm. */
  peak?: number;
}

/** One sine tone: a 20 ms linear attack to the peak, an exponential decay. */
function scheduleTone(c: AudioContext, tone: Tone, base: number): OscillatorNode {
  const osc = c.createOscillator();
  const gain = c.createGain();
  const at = base + tone.at;
  osc.type = 'sine';
  osc.frequency.value = tone.frequency;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(tone.peak ?? 0.18, at + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + tone.duration);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start(at);
  osc.stop(at + tone.duration + 0.05);
  return osc;
}

/** A running context, or null (after waiting for a suspended one). */
async function runningContext(): Promise<AudioContext | null> {
  const c = audioContext();
  if (c === null) return null;
  if (c.state === 'suspended') await c.resume();
  return c.state === 'running' ? c : null;
}

/** Seconds since `asked` (a `Date.now()`), on the wall clock. */
function waitedSince(asked: number): number {
  return Math.max(0, (Date.now() - asked) / 1000);
}

/** Play tones now. Fire-and-forget; never throws. */
export function playTones(tones: readonly Tone[]): void {
  const asked = Date.now();
  void (async () => {
    try {
      const c = await runningContext();
      if (c === null || waitedSince(asked) > LATE_S) return;
      const base = c.currentTime;
      for (const tone of tones) scheduleTone(c, tone, base);
    } catch {
      // Never let audio break a session.
    }
  })();
}

export interface ScheduledTones {
  /** Silence the tones not played yet (a pause, a skip, a reset). */
  cancel(): void;
  /**
   * Whether the audio clock has reached `at` seconds into the schedule: the
   * tones aimed there have begun. False while nothing is placed (the context
   * was suspended, or would not resume). A clock that froze while the page
   * was hidden lags the wall clock: a moment the wall clock passed may not
   * have sounded yet (review of section 5).
   */
  reached(at: number): boolean;
}

/**
 * Schedule tones `inSeconds` from now on the audio clock: their spacing stays
 * exact even when the main thread runs late (the timer's 3-2-1 and its
 * segment cue). `cancel` silences the tones NOT STARTED yet; one already
 * sounding rings to its end (a cue cut short by the tick that noticed its
 * step would be a click: review of section 4).
 */
export function scheduleTones(tones: readonly Tone[], inSeconds: number): ScheduledTones {
  const oscillators: { osc: OscillatorNode; at: number }[] = [];
  /** The tones left out (their offsets): their moment had passed when placed. */
  const missed = new Set<number>();
  let context: AudioContext | null = null;
  let base: number | null = null;
  let cancelled = false;
  const asked = Date.now();
  void (async () => {
    try {
      const c = await runningContext();
      if (c === null || cancelled) return;
      context = c;
      // Aimed from when it was asked: a wait for the context moves it back.
      const waited = waitedSince(asked);
      const start = c.currentTime + Math.max(0, inSeconds) - (waited > WAKE_S ? waited : 0);
      base = start;
      for (const tone of tones) {
        if (start + tone.at < c.currentTime - PAST_S) {
          missed.add(tone.at); // its moment has passed: it would be a silent tail
          continue;
        }
        oscillators.push({ osc: scheduleTone(c, tone, start), at: start + tone.at });
      }
    } catch {
      // Never let audio break a session.
    }
  })();
  return {
    reached(at) {
      // The same edge as `cancel`: a tone at or before the clock is sounding —
      // unless it was left out, its moment past when placed.
      return (
        context !== null && base !== null && !missed.has(at) && base + at <= context.currentTime
      );
    },
    cancel() {
      cancelled = true;
      const now = context?.currentTime ?? Number.POSITIVE_INFINITY;
      for (const { osc, at } of oscillators) {
        if (at <= now) continue; // already sounding (or done): let it ring
        try {
          osc.stop();
        } catch {
          // Already stopped.
        }
      }
      oscillators.length = 0;
    },
  };
}

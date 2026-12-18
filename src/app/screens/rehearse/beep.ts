/**
 * [F9] Rehearse audio cues (SPEC §7): optional WebAudio beeps at phase
 * transitions, behind a persisted mute toggle. No-ops wherever WebAudio is
 * unavailable (SSR, old browsers, vitest/node).
 *
 * The AudioContext is created lazily and primed from the Start button's tap
 * (a user gesture) so autoplay policies never block the mid-session beeps.
 */

import { playTones, primeAudio, resumeAudio } from '../../pwa/audio';

export const SOUND_KEY = 'matmind.rehearse-sound';

/** Beeps default ON (they are the eyes-closed transition cue); '0' mutes. */
export function getSoundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, enabled ? '1' : '0');
  } catch {
    // Private mode / quota — keep the in-session value only.
  }
}

// The context, its priming and its resume live in pwa/audio.ts, shared with
// the off-mat timer; Rehearse's chime is unchanged (tests/audio.test.ts).
export { primeAudio, resumeAudio };

export type BeepKind = 'transition' | 'complete';

/**
 * Two-note chime on phase transitions; rising triad on session complete —
 * soft sine tones at the default 0.18 peak. Fire-and-forget; a context that
 * will not resume skips the chime (pwa/audio.ts).
 */
export function playBeep(kind: BeepKind): void {
  playTones(
    kind === 'transition'
      ? [
          { frequency: 880, at: 0, duration: 0.18 },
          { frequency: 1174.66, at: 0.18, duration: 0.24 },
        ]
      : [
          { frequency: 659.25, at: 0, duration: 0.2 },
          { frequency: 830.61, at: 0.2, duration: 0.2 },
          { frequency: 987.77, at: 0.4, duration: 0.4 },
        ],
  );
}

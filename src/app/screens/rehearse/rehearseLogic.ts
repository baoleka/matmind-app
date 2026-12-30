/**
 * [F9] Rehearse — pure session logic (SPEC §7 Rehearse).
 *
 * PHASES is a VERBATIM port of the legacy PHASES list in
 * ~/bjj-study-tools/tools/visualize.py: same names, same durations,
 * same prompt lines character-for-character, but for the curly apostrophe
 * (tests/f9-rehearse.test.ts parses the legacy file and asserts it). The legacy Rich colors
 * (cyan/green/red/yellow) map onto design-token equivalents — no raw hexes.
 *
 * Legacy timing semantics kept exactly:
 * - quick mode: `duration // 2` (integer floor division);
 * - prompt interval: `max(duration // len(prompts), 5)` seconds;
 * - a 5s "get comfortable" lead-in before the first phase;
 * - a 2s phase-intro card before each phase countdown.
 */

export type LegacyPhaseColor = 'cyan' | 'green' | 'red' | 'yellow';

/**
 * Legacy Rich color → tokens.css equivalent (SPEC §8: vars only, no hex).
 * Four rehearse-only tokens (tokens.css `--phase-*`): Okabe-Ito sky blue,
 * bluish green, vermillion and yellow, each ≥ 3:1 on the ring track in
 * both themes and apart from the others under colour-blind simulation — so
 * the legacy "cyan" is a blue, and "yellow" is no longer the twin of the
 * amber it replaced. Colour is never the only channel: every phase is also
 * named on screen. Only the colours changed — the prompt text is verbatim.
 */
export const LEGACY_COLOR_VARS: Record<LegacyPhaseColor, string> = {
  cyan: 'var(--phase-cyan)',
  green: 'var(--phase-green)',
  red: 'var(--phase-red)',
  yellow: 'var(--phase-yellow)',
};

export interface RehearsePhase {
  name: string;
  /** Full-session duration in seconds (quick mode halves it, floor division). */
  durationS: number;
  /** Original Rich color name from visualize.py. */
  legacyColor: LegacyPhaseColor;
  /** CSS custom-property equivalent of legacyColor. */
  color: string;
  prompts: readonly string[];
}

export const PHASES: readonly RehearsePhase[] = [
  {
    name: 'Grip Feel',
    durationS: 60,
    legacyColor: 'cyan',
    color: LEGACY_COLOR_VARS.cyan,
    prompts: [
      'Close your eyes. You’re on the mat.',
      'Feel the texture of the gi under your fingers.',
      'Establish your grips — sleeve, collar, pant.',
      'Feel the weight and tension through the fabric.',
      'Notice the warmth of your partner’s body, the resistance.',
      'Squeeze. Feel the forearm engagement. Solid.',
    ],
  },
  {
    name: 'Step-Through',
    durationS: 90,
    legacyColor: 'green',
    color: LEGACY_COLOR_VARS.green,
    prompts: [
      'Begin the technique. First movement.',
      'Feel your hips shift. Weight transfers.',
      'Your grips adjust — pull, redirect, control.',
      'Step by step. Each detail matters.',
      'The angle changes. You feel the leverage click in.',
      'Move through to the finish. Feel the completion.',
      'Now rewind. Do it again, smoother.',
      'Every rep is cleaner. The path is automatic.',
    ],
  },
  {
    name: 'Adversity Response',
    durationS: 60,
    legacyColor: 'red',
    color: LEGACY_COLOR_VARS.red,
    prompts: [
      'Your opponent resists. They feel it coming.',
      'They post, they frame, they shift weight.',
      'Stay calm. Pressure is information.',
      'Adjust your angle. Find the opening they created.',
      'Their defense opens a new attack.',
      'Adapt. The technique is alive, not memorized.',
    ],
  },
  {
    name: 'Technique Chaining',
    durationS: 90,
    legacyColor: 'yellow',
    color: LEGACY_COLOR_VARS.yellow,
    prompts: [
      'You’re flowing now. One technique into the next.',
      'Attack → they defend → you chain to plan B.',
      'Sweep attempt → they base → you take the back.',
      'Feel the rhythm. Action, reaction, action.',
      'Your game plan is a web, not a line.',
      'Every defense they make is a gift.',
      'Link three techniques together. Feel the flow.',
      'You are always one step ahead.',
    ],
  },
];

export const ALL_PHASE_INDEXES: readonly number[] = PHASES.map((_, i) => i);

/** Legacy: "Starting in 5 seconds... Get comfortable." */
export const PREPARE_S = 5;
/** Legacy: intro panel + `time.sleep(2)` before each phase countdown. */
export const INTRO_S = 2;
/** Legacy: `prompt_interval = max(duration // len(prompts), 5)`. */
export const MIN_PROMPT_INTERVAL_S = 5;

/** Quick mode is legacy `duration // 2` — integer floor division. */
export function phaseDurationS(phase: RehearsePhase, quick: boolean): number {
  return quick ? Math.floor(phase.durationS / 2) : phase.durationS;
}

/** Exact legacy interval math: max(floor(duration / promptCount), 5). */
export function promptIntervalS(durationS: number, promptCount: number): number {
  return Math.max(Math.floor(durationS / promptCount), MIN_PROMPT_INTERVAL_S);
}

/**
 * Which prompt is on screen after `phaseElapsedS` seconds; -1 while none has
 * appeared yet. As in legacy, the screen stays empty for the first interval
 * (max(duration // count, 5)s) and each prompt stays visible until replaced.
 *
 * The legacy CLI prints prompt i once (i + 1) intervals have elapsed — fine
 * in a terminal, where the FINAL print lands exactly as the phase ends and
 * persists in scrollback. On a timer screen that instant belongs to the next
 * segment, so a 60s/6 or 30s/6 phase would never render its last prompt.
 * Instead, after the legacy lead-in the prompts are spread evenly across the
 * REMAINING time, so every prompt is reachable and the final one holds the
 * last stretch of the phase.
 */
export function promptIndexAt(
  phaseElapsedS: number,
  durationS: number,
  promptCount: number,
): number {
  if (promptCount <= 0) return -1;
  const interval = promptIntervalS(durationS, promptCount);
  if (phaseElapsedS < interval) return -1;
  const step = (durationS - interval) / promptCount;
  if (step <= 0) return promptCount - 1;
  return Math.min(promptCount - 1, Math.floor((phaseElapsedS - interval) / step));
}

// ─── PETTLEP imagery lines (Phase 3 spec §2.10, D13) ─────────────────────────

/**
 * PETTLEP imagery cues (Physical stance / Environment / Emotion), three per
 * phase, keyed by PHASES[i].name. A SEPARATE table: PHASES stays a byte-exact
 * port of legacy visualize.py (tests/f9-rehearse.test.ts parity), none of
 * these lines appears in any PHASES[i].prompts, and the screen shows the
 * imagery line as a second caption under the legacy prompt — never inserted
 * into it — so the legacy prompt cadence is untouched.
 */
export const PETTLEP_PROMPTS: Readonly<Record<string, readonly string[]>> = {
  'Grip Feel': [
    'Feel your stance — knees bent, weight forward, breathing steady.',
    'Hear the mats, the room, your coach’s voice.',
    'Notice the calm focus you want when this goes live.',
  ],
  'Step-Through': [
    'Your hips are under you. Real time, no fast-forward.',
    'The mat is cold under your knee, the gi rough in your palm.',
    'Feel the quiet confidence of a rep you own.',
  ],
  'Adversity Response': [
    'Stay in your body — base wide, chin tucked, breathing.',
    'The noise of the room fades; only their weight matters.',
    'Notice the frustration and let it pass into curiosity.',
  ],
  'Technique Chaining': [
    'Move at match speed, first person, eyes on their hips.',
    'Hear the timer, the slap of the mat, your own breath.',
    'Feel the pleasure of the chain clicking — steady, not rushed.',
  ],
};

/**
 * Which imagery line accompanies legacy prompt `promptIdx`: the legacy
 * prompts are split into `pettlepCount` even runs, so each imagery line shows
 * once per phase, in order, and the last one is reachable. -1 before the
 * first legacy prompt (the lead-in) or for an empty table.
 */
export function pettlepIndexAt(
  promptIdx: number,
  legacyCount: number,
  pettlepCount: number,
): number {
  if (promptIdx < 0 || pettlepCount <= 0 || legacyCount <= 0) return -1;
  return Math.min(pettlepCount - 1, Math.floor((promptIdx * pettlepCount) / legacyCount));
}

/** The imagery line under legacy prompt `promptIdx` of `phaseName`, or null. */
export function pettlepLine(phaseName: string, promptIdx: number): string | null {
  const lines = PETTLEP_PROMPTS[phaseName] ?? [];
  const legacyCount = PHASES.find((p) => p.name === phaseName)?.prompts.length ?? 0;
  const i = pettlepIndexAt(promptIdx, legacyCount, lines.length);
  return i < 0 ? null : (lines[i] ?? null);
}

// ─── Countdown & ticking ─────────────────────────────────────────────────────

/** The in-ring clock turns accent for the last five seconds (pass Math.ceil(remaining)). */
export function countdownTone(remainingS: number): 'text' | 'accent' {
  return remainingS <= 5 ? 'accent' : 'text';
}

/**
 * Timestamp-driven elapsed time: add the real delta between two ticks (a
 * negative delta — a clock step back — adds nothing) and expose the WHOLE
 * seconds the screen renders. Never a tick count, so throttled or irregular
 * timers cannot slow the session down.
 */
export function tickElapsed(
  elapsedMs: number,
  deltaMs: number,
): { elapsedMs: number; seconds: number } {
  const next = elapsedMs + Math.max(0, deltaMs);
  return { elapsedMs: next, seconds: Math.floor(next / 1000) };
}

// ─── Session timeline ────────────────────────────────────────────────────────

export type SegmentKind = 'prepare' | 'intro' | 'phase';

export interface TimelineSegment {
  kind: SegmentKind;
  /** Index into PHASES; -1 for the prepare segment. */
  phaseIndex: number;
  /** Cumulative start offset in seconds. */
  startS: number;
  durationS: number;
}

export interface Timeline {
  segments: readonly TimelineSegment[];
  /** Full wall-clock length: prepare + intros + phases. */
  totalS: number;
  /** Seconds of actual phase time — what recordRehearsal logs as duration_s. */
  phaseS: number;
}

/**
 * Build the session timeline for the selected phase indexes (in order).
 * Always starts with the 5s prepare segment; each phase gets a 2s intro card
 * followed by its (possibly halved) countdown.
 */
export function buildTimeline(phaseIndexes: readonly number[], quick: boolean): Timeline {
  const segments: TimelineSegment[] = [
    { kind: 'prepare', phaseIndex: -1, startS: 0, durationS: PREPARE_S },
  ];
  let cursor = PREPARE_S;
  let phaseS = 0;
  for (const index of phaseIndexes) {
    const phase = PHASES[index];
    if (phase === undefined) continue;
    segments.push({ kind: 'intro', phaseIndex: index, startS: cursor, durationS: INTRO_S });
    cursor += INTRO_S;
    const duration = phaseDurationS(phase, quick);
    segments.push({ kind: 'phase', phaseIndex: index, startS: cursor, durationS: duration });
    cursor += duration;
    phaseS += duration;
  }
  return { segments, totalS: cursor, phaseS };
}

export interface LocatedSegment {
  /** True once elapsed has passed the whole timeline. */
  done: boolean;
  /** Segment array index (the last one when done). */
  index: number;
  segment: TimelineSegment;
  segmentElapsedS: number;
  segmentRemainingS: number;
}

/** Map total elapsed seconds onto the current segment (boundary = next segment). */
export function locate(timeline: Timeline, elapsedS: number): LocatedSegment {
  const segments = timeline.segments;
  const last = segments[segments.length - 1];
  if (last === undefined) {
    throw new Error('locate: empty timeline (buildTimeline always emits prepare)');
  }
  if (elapsedS < timeline.totalS) {
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];
      if (segment === undefined) continue;
      if (elapsedS < segment.startS + segment.durationS) {
        const segmentElapsedS = Math.max(0, elapsedS - segment.startS);
        return {
          done: false,
          index: i,
          segment,
          segmentElapsedS,
          segmentRemainingS: segment.durationS - segmentElapsedS,
        };
      }
    }
  }
  return {
    done: true,
    index: segments.length - 1,
    segment: last,
    segmentElapsedS: last.durationS,
    segmentRemainingS: 0,
  };
}

// ─── Formatting & routing helpers ────────────────────────────────────────────

/** m:ss, matching legacy `total // 60`:`total % 60:02d`. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

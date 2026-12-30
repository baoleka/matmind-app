/**
 * F9 tests — Rehearse pure logic (SPEC §7 Rehearse).
 *
 * The centerpiece is VERBATIM parity: we parse the legacy PHASES list out of
 * ~/bjj-study-tools/tools/visualize.py and assert names, durations,
 * colors and every prompt line match character-for-character. Timing math
 * (quick halving, prompt interval max(duration // prompts, 5)) is asserted
 * against the legacy integer semantics.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  getSoundEnabled,
  playBeep,
  primeAudio,
  resumeAudio,
} from '../src/app/screens/rehearse/beep';
import {
  ALL_PHASE_INDEXES,
  INTRO_S,
  LEGACY_COLOR_VARS,
  MIN_PROMPT_INTERVAL_S,
  PETTLEP_PROMPTS,
  PHASES,
  PREPARE_S,
  buildTimeline,
  countdownTone,
  formatClock,
  locate,
  pettlepIndexAt,
  pettlepLine,
  phaseDurationS,
  promptIndexAt,
  promptIntervalS,
  tickElapsed,
} from '../src/app/screens/rehearse/rehearseLogic';

const LEGACY_PATH = join(
  process.env.LEGACY_DIR ?? join(homedir(), 'bjj-study-tools'),
  'tools',
  'visualize.py',
);

interface ParsedPhase {
  name: string;
  duration: number;
  color: string;
  prompts: string[];
}

/** Minimal line parser for the literal PHASES list in visualize.py. */
function parseLegacyPhases(source: string): ParsedPhase[] {
  const start = source.indexOf('PHASES = [');
  const end = source.indexOf('\n]', start);
  if (start === -1 || end === -1) throw new Error('PHASES block not found');
  const block = source.slice(start, end);
  const phases: ParsedPhase[] = [];
  let current: ParsedPhase | null = null;
  let inPrompts = false;
  for (const line of block.split('\n')) {
    const trimmed = line.trim();
    if (inPrompts) {
      if (trimmed.startsWith(']')) {
        inPrompts = false;
        continue;
      }
      const m = /^"(.*)",$/.exec(trimmed);
      if (m !== null && current !== null && m[1] !== undefined) current.prompts.push(m[1]);
      continue;
    }
    const name = /^"name": "(.*)",$/.exec(trimmed);
    if (name !== null && name[1] !== undefined) {
      current = { name: name[1], duration: 0, color: '', prompts: [] };
      phases.push(current);
      continue;
    }
    const duration = /^"duration": (\d+),$/.exec(trimmed);
    if (duration !== null && duration[1] !== undefined && current !== null) {
      current.duration = Number(duration[1]);
      continue;
    }
    const color = /^"color": "(\w+)",$/.exec(trimmed);
    if (color !== null && color[1] !== undefined && current !== null) {
      current.color = color[1];
      continue;
    }
    if (trimmed === '"prompts": [') inPrompts = true;
  }
  return phases;
}

describe.runIf(existsSync(LEGACY_PATH))('verbatim parity with legacy visualize.py', () => {
  // Read in a hook: vitest runs this body while collecting, even when it
  // skips the suite, so a read here failed the whole file without the
  // legacy checkout.
  let legacy: ParsedPhase[] = [];
  beforeAll(() => {
    legacy = parseLegacyPhases(readFileSync(LEGACY_PATH, 'utf8'));
  });

  it('parses the four legacy phases', () => {
    expect(legacy).toHaveLength(4);
    expect(legacy.every((p) => p.prompts.length > 0)).toBe(true);
  });

  it('matches names, durations and colors exactly', () => {
    expect(PHASES.map((p) => p.name)).toEqual(legacy.map((p) => p.name));
    expect(PHASES.map((p) => p.durationS)).toEqual(legacy.map((p) => p.duration));
    expect(PHASES.map((p) => p.legacyColor)).toEqual(legacy.map((p) => p.color));
  });

  it('matches every prompt line character-for-character, but for the curly apostrophe', () => {
    // The terminal's straight one is the app's ’ everywhere on screen (copy-lint).
    expect(PHASES.map((p) => [...p.prompts])).toEqual(
      legacy.map((p) => p.prompts.map((line) => line.replaceAll("'", '’'))),
    );
  });
});

describe('PHASES invariants (always run, independent of the legacy checkout)', () => {
  it('has the 4 phases with legacy names and durations', () => {
    expect(PHASES.map((p) => [p.name, p.durationS])).toEqual([
      ['Grip Feel', 60],
      ['Step-Through', 90],
      ['Adversity Response', 60],
      ['Technique Chaining', 90],
    ]);
  });

  it('has the legacy prompt counts (6/8/6/8)', () => {
    expect(PHASES.map((p) => p.prompts.length)).toEqual([6, 8, 6, 8]);
  });

  it('spot-checks verbatim prompt lines including punctuation', () => {
    expect(PHASES[0]?.prompts[0]).toBe('Close your eyes. You’re on the mat.');
    expect(PHASES[0]?.prompts[2]).toBe('Establish your grips — sleeve, collar, pant.');
    expect(PHASES[3]?.prompts[1]).toBe('Attack → they defend → you chain to plan B.');
    expect(PHASES[3]?.prompts[7]).toBe('You are always one step ahead.');
  });

  it('maps legacy colors onto design-token vars (no raw hex)', () => {
    expect(PHASES.map((p) => p.legacyColor)).toEqual(['cyan', 'green', 'red', 'yellow']);
    for (const phase of PHASES) {
      expect(phase.color).toBe(LEGACY_COLOR_VARS[phase.legacyColor]);
      expect(phase.color.startsWith('var(--')).toBe(true);
    }
  });

  it('follow-up B5: four DISTINCT rehearse-only phase tokens, one per legacy colour', () => {
    expect(LEGACY_COLOR_VARS).toEqual({
      cyan: 'var(--phase-cyan)',
      green: 'var(--phase-green)',
      red: 'var(--phase-red)',
      yellow: 'var(--phase-yellow)',
    });
    expect(new Set(PHASES.map((p) => p.color)).size).toBe(4);
    // Never a category or a status token (the old cyan was --cat-pass, an amber twin of --warning).
    for (const phase of PHASES) {
      expect(phase.color).not.toMatch(/--cat-|--warning|--danger|--positive|--accent/);
    }
  });

  it('exposes all phase indexes for the multi-picker default', () => {
    expect(ALL_PHASE_INDEXES).toEqual([0, 1, 2, 3]);
  });
});

describe('quick mode & prompt interval (legacy integer math)', () => {
  it('halves durations with floor division (duration // 2)', () => {
    expect(PHASES.map((p) => phaseDurationS(p, true))).toEqual([30, 45, 30, 45]);
    expect(PHASES.map((p) => phaseDurationS(p, false))).toEqual([60, 90, 60, 90]);
  });

  it('computes max(duration // len(prompts), 5)', () => {
    expect(promptIntervalS(60, 6)).toBe(10);
    expect(promptIntervalS(90, 8)).toBe(11); // 90 // 8 = 11, not 11.25
    expect(promptIntervalS(30, 6)).toBe(5);
    expect(promptIntervalS(45, 8)).toBe(MIN_PROMPT_INTERVAL_S); // 45 // 8 = 5
    expect(promptIntervalS(20, 6)).toBe(5); // clamped to the 5s minimum
  });

  it('shows no prompt before the first interval elapses (legacy lead-in kept)', () => {
    expect(promptIndexAt(0, 60, 6)).toBe(-1);
    expect(promptIndexAt(9.9, 60, 6)).toBe(-1);
    expect(promptIndexAt(10, 60, 6)).toBe(0);
    expect(promptIndexAt(10.9, 90, 8)).toBe(-1);
    expect(promptIndexAt(11, 90, 8)).toBe(0);
  });

  it('advances prompts on an even cadence and clamps at the last', () => {
    // After the lead-in the 6 prompts share the remaining 50s (~8.33s each):
    // the final prompt is REACHABLE inside the phase, unlike the raw legacy
    // print schedule where it landed exactly on the segment boundary.
    expect(promptIndexAt(10, 60, 6)).toBe(0);
    expect(promptIndexAt(18.3, 60, 6)).toBe(0);
    expect(promptIndexAt(18.4, 60, 6)).toBe(1);
    expect(promptIndexAt(59.9, 60, 6)).toBe(5);
    expect(promptIndexAt(60, 60, 6)).toBe(5);
    expect(promptIndexAt(9999, 60, 6)).toBe(5); // never past the last prompt
  });

  it('90s / 8 prompts: 11s legacy lead-in, ~9.9s cadence, 8th prompt reachable', () => {
    expect(promptIndexAt(80.1, 90, 8)).toBe(6);
    expect(promptIndexAt(80.2, 90, 8)).toBe(7);
    expect(promptIndexAt(89.9, 90, 8)).toBe(7);
  });

  it('handles a zero prompt count defensively', () => {
    expect(promptIndexAt(30, 60, 0)).toBe(-1);
  });
});

describe('final-prompt reachability (fix: 60s/6 and 30s/6 could never show their last prompt)', () => {
  it('reaches the last prompt inside every real phase, full and quick', () => {
    for (const phase of PHASES) {
      for (const quick of [false, true]) {
        const duration = phaseDurationS(phase, quick);
        const count = phase.prompts.length;
        expect(promptIndexAt(duration - 0.1, duration, count)).toBe(count - 1);
      }
    }
  });

  it('shows every prompt index for some in-phase stretch (none skipped)', () => {
    const seen = new Set<number>();
    for (let t = 0; t < 60; t += 0.05) seen.add(promptIndexAt(t, 60, 6));
    expect([...seen].sort((a, b) => a - b)).toEqual([-1, 0, 1, 2, 3, 4, 5]);
  });

  it('is reachable THROUGH locate(): 59.9s into the 60s/6 Grip Feel countdown', () => {
    const tl = buildTimeline([0], false); // 5s prepare + 2s intro + 60s phase
    const loc = locate(tl, PREPARE_S + INTRO_S + 59.9);
    expect(loc.done).toBe(false);
    expect(loc.segment.kind).toBe('phase');
    const promptCount = PHASES[0]?.prompts.length ?? 0;
    const idx = promptIndexAt(loc.segmentElapsedS, loc.segment.durationS, promptCount);
    expect(idx).toBe(promptCount - 1); // the LAST prompt actually renders
  });

  it('is reachable THROUGH locate() in quick mode too (30s/6)', () => {
    const tl = buildTimeline([0], true); // 5s prepare + 2s intro + 30s phase
    const loc = locate(tl, PREPARE_S + INTRO_S + 29.9);
    expect(loc.segment.kind).toBe('phase');
    const promptCount = PHASES[0]?.prompts.length ?? 0;
    expect(promptIndexAt(loc.segmentElapsedS, loc.segment.durationS, promptCount)).toBe(
      promptCount - 1,
    );
  });
});

describe('buildTimeline', () => {
  it('full session: 5s prepare + (2s intro + phase) per phase', () => {
    const tl = buildTimeline(ALL_PHASE_INDEXES, false);
    expect(tl.phaseS).toBe(300); // 60+90+60+90
    expect(tl.totalS).toBe(PREPARE_S + 4 * INTRO_S + 300); // 313
    expect(tl.segments.map((s) => s.kind)).toEqual([
      'prepare',
      'intro',
      'phase',
      'intro',
      'phase',
      'intro',
      'phase',
      'intro',
      'phase',
    ]);
  });

  it('quick session halves only the phase segments', () => {
    const tl = buildTimeline(ALL_PHASE_INDEXES, true);
    expect(tl.phaseS).toBe(150);
    expect(tl.totalS).toBe(PREPARE_S + 4 * INTRO_S + 150);
    const intros = tl.segments.filter((s) => s.kind === 'intro');
    expect(intros.every((s) => s.durationS === INTRO_S)).toBe(true);
  });

  it('respects the phase multi-picker subset and order', () => {
    const tl = buildTimeline([1, 3], true);
    expect(tl.phaseS).toBe(90); // 45 + 45
    expect(tl.totalS).toBe(PREPARE_S + 2 * INTRO_S + 90);
    expect(tl.segments.filter((s) => s.kind === 'phase').map((s) => s.phaseIndex)).toEqual([1, 3]);
  });

  it('ignores out-of-range indexes and tolerates an empty selection', () => {
    expect(buildTimeline([7], false).phaseS).toBe(0);
    const empty = buildTimeline([], false);
    expect(empty.totalS).toBe(PREPARE_S);
    expect(empty.segments).toHaveLength(1);
  });

  it('cumulative starts chain contiguously', () => {
    const tl = buildTimeline(ALL_PHASE_INDEXES, false);
    let cursor = 0;
    for (const seg of tl.segments) {
      expect(seg.startS).toBe(cursor);
      cursor += seg.durationS;
    }
    expect(cursor).toBe(tl.totalS);
  });
});

describe('locate', () => {
  const tl = buildTimeline(ALL_PHASE_INDEXES, false);

  it('starts in the prepare segment', () => {
    const loc = locate(tl, 0);
    expect(loc.done).toBe(false);
    expect(loc.segment.kind).toBe('prepare');
    expect(loc.segmentRemainingS).toBe(PREPARE_S);
  });

  it('boundaries belong to the NEXT segment', () => {
    expect(locate(tl, PREPARE_S).segment.kind).toBe('intro');
    expect(locate(tl, PREPARE_S + INTRO_S).segment.kind).toBe('phase');
    // End of phase 0 (5 + 2 + 60 = 67) → intro of phase 1.
    const next = locate(tl, 67);
    expect(next.segment.kind).toBe('intro');
    expect(next.segment.phaseIndex).toBe(1);
  });

  it('tracks within-segment elapsed/remaining', () => {
    const loc = locate(tl, 17); // 10s into Grip Feel's 60s countdown
    expect(loc.segment.kind).toBe('phase');
    expect(loc.segment.phaseIndex).toBe(0);
    expect(loc.segmentElapsedS).toBe(10);
    expect(loc.segmentRemainingS).toBe(50);
  });

  it('is done at (and past) the total duration', () => {
    for (const t of [tl.totalS, tl.totalS + 0.001, 9999]) {
      const loc = locate(tl, t);
      expect(loc.done).toBe(true);
      expect(loc.segmentRemainingS).toBe(0);
    }
    expect(locate(tl, tl.totalS - 0.01).done).toBe(false);
  });
});

describe('formatClock (legacy m:ss)', () => {
  it('formats like legacy total//60 : total%60', () => {
    expect(formatClock(300)).toBe('5:00');
    expect(formatClock(150)).toBe('2:30');
    expect(formatClock(90)).toBe('1:30');
    expect(formatClock(61)).toBe('1:01');
    expect(formatClock(59)).toBe('0:59');
    expect(formatClock(0)).toBe('0:00');
  });

  it('never renders negative time', () => {
    expect(formatClock(-3)).toBe('0:00');
  });
});

// The route param reader is gone: the router hands /rehearse/:techniqueId
// decoded, read as is (tests/route-param-ids.test.tsx; max review run 5,
// nav.ts:10).

describe('PETTLEP imagery lines (Phase 3 §2.10 — a separate table, PHASES untouched)', () => {
  it('has exactly three lines for every phase name, keyed by PHASES[i].name', () => {
    expect(Object.keys(PETTLEP_PROMPTS).sort()).toEqual(PHASES.map((p) => p.name).sort());
    for (const phase of PHASES) {
      const lines = PETTLEP_PROMPTS[phase.name];
      expect(lines).toHaveLength(3);
      for (const line of lines ?? []) expect(line.trim()).not.toBe('');
    }
  });

  it('no imagery line appears in any legacy prompt list', () => {
    const legacy = new Set(PHASES.flatMap((p) => [...p.prompts]));
    for (const lines of Object.values(PETTLEP_PROMPTS)) {
      for (const line of lines) expect(legacy.has(line)).toBe(false);
    }
  });

  it('pettlepIndexAt is -1 before the first legacy prompt (the lead-in) and for empty tables', () => {
    expect(pettlepIndexAt(-1, 6, 3)).toBe(-1);
    expect(pettlepIndexAt(-1, 8, 3)).toBe(-1);
    expect(pettlepIndexAt(0, 6, 0)).toBe(-1);
    expect(pettlepIndexAt(0, 0, 3)).toBe(-1);
  });

  it('pettlepIndexAt is monotone, starts at 0 and reaches the last line — (6,3) and (8,3)', () => {
    for (const legacyCount of [6, 8]) {
      const seq = Array.from({ length: legacyCount }, (_, i) => pettlepIndexAt(i, legacyCount, 3));
      expect(seq[0]).toBe(0);
      expect(seq[seq.length - 1]).toBe(2);
      for (let i = 1; i < seq.length; i++) expect(seq[i]).toBeGreaterThanOrEqual(seq[i - 1] ?? 0);
      expect(new Set(seq)).toEqual(new Set([0, 1, 2])); // each imagery line once per phase
    }
    expect(Array.from({ length: 6 }, (_, i) => pettlepIndexAt(i, 6, 3))).toEqual([
      0, 0, 1, 1, 2, 2,
    ]);
    expect(Array.from({ length: 8 }, (_, i) => pettlepIndexAt(i, 8, 3))).toEqual([
      0, 0, 0, 1, 1, 1, 2, 2,
    ]);
  });

  it('pettlepIndexAt clamps past the legacy count to the last line', () => {
    expect(pettlepIndexAt(99, 6, 3)).toBe(2);
  });

  it('pettlepLine: null in the lead-in or for an unknown phase, then first … last', () => {
    expect(pettlepLine('Grip Feel', -1)).toBeNull();
    expect(pettlepLine('No Such Phase', 0)).toBeNull();
    expect(pettlepLine('Grip Feel', 0)).toBe(PETTLEP_PROMPTS['Grip Feel']?.[0]);
    expect(pettlepLine('Grip Feel', 5)).toBe(PETTLEP_PROMPTS['Grip Feel']?.[2]);
    expect(pettlepLine('Technique Chaining', 0)).toBe(PETTLEP_PROMPTS['Technique Chaining']?.[0]);
    expect(pettlepLine('Technique Chaining', 7)).toBe(PETTLEP_PROMPTS['Technique Chaining']?.[2]);
  });

  it('every legacy prompt of every phase gets an imagery line (the cadence follows promptIndexAt)', () => {
    for (const phase of PHASES) {
      for (let i = 0; i < phase.prompts.length; i++) {
        expect(pettlepLine(phase.name, i)).not.toBeNull();
      }
    }
  });
});

describe('countdownTone', () => {
  it('turns accent for the last five seconds only', () => {
    expect(countdownTone(6)).toBe('text');
    expect(countdownTone(60)).toBe('text');
    expect(countdownTone(5)).toBe('accent');
    expect(countdownTone(1)).toBe('accent');
    expect(countdownTone(0)).toBe('accent');
  });
});

describe('tickElapsed (timestamp-driven, never a tick count)', () => {
  const run = (deltas: readonly number[]) =>
    deltas.reduce((acc, d) => tickElapsed(acc.elapsedMs, d), { elapsedMs: 0, seconds: 0 });

  it('240 fast ticks accumulate real milliseconds, not ticks', () => {
    // 240 × 8.34 ms = 2001.6 ms → 2 whole seconds. (The spec's "240 × 8.33 ms"
    // literally sums to 1999.2 ms; `seconds` is a floor, so that is 1 — the
    // next second is never shown early.)
    const fast = run(Array.from({ length: 240 }, () => 8.34));
    expect(fast.elapsedMs).toBeCloseTo(2001.6, 6);
    expect(fast.seconds).toBe(2);
    const justShort = run(Array.from({ length: 240 }, () => 8.33));
    expect(justShort.elapsedMs).toBeCloseTo(1999.2, 6);
    expect(justShort.seconds).toBe(1);
  });

  it('irregular deltas sum exactly: seconds = floor(total / 1000)', () => {
    const t = run([200, 33, 1500]);
    expect(t.elapsedMs).toBe(1733);
    expect(t.seconds).toBe(Math.floor(1733 / 1000));
    expect(run([200, 33, 1500, 2600]).seconds).toBe(4); // 4333 ms
  });

  it('ignores a negative delta (clock stepped back)', () => {
    expect(tickElapsed(1500, -400)).toEqual({ elapsedMs: 1500, seconds: 1 });
    expect(tickElapsed(0, -1)).toEqual({ elapsedMs: 0, seconds: 0 });
  });

  it('carries the sub-second remainder across ticks', () => {
    const a = tickElapsed(0, 999);
    expect(a.seconds).toBe(0);
    expect(tickElapsed(a.elapsedMs, 1).seconds).toBe(1);
  });
});

describe('beep module (node = no WebAudio, no localStorage)', () => {
  it('sound defaults to enabled when storage is unavailable', () => {
    expect(getSoundEnabled()).toBe(true);
  });

  it('primeAudio and playBeep are safe no-ops without AudioContext', () => {
    expect(() => primeAudio()).not.toThrow();
    expect(() => playBeep('transition')).not.toThrow();
    expect(() => playBeep('complete')).not.toThrow();
  });

  it('resumeAudio (interruption recovery) resolves as a no-op without AudioContext', async () => {
    await expect(resumeAudio()).resolves.toBeUndefined();
  });
});

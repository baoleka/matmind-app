/**
 * F9 Rehearse screen markup + stylesheet contract (Phase 3 spec §3.4
 * H-2..H-11, §4, §6 `tests/f9-rehearse-screen.test.tsx`; P3-T6). Plain node:
 * `renderToStaticMarkup` inside `<MemoryRouter>`, no Dexie, no DOM.
 *
 * `RehearseSession` is the presentational seam (D21) and takes no test-only
 * props: a session always starts at the 5 s lead-in, so the stage fixtures
 * move the clock instead — rehearseLogic's `locate` is wrapped to add a
 * pinned offset to the elapsed seconds, and every other export is the real
 * one (the real timeline, prompt cadence and PETTLEP table). The setup
 * screen's two live queries are pinned the same way (real hook called, value
 * overridden), mirroring tests/f4-today-screen.test.tsx.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MotionConfig } from 'motion/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RehearseScreen, {
  RehearseSession,
  segmentCue,
  type RehearseSessionProps,
} from '../src/app/screens/rehearse/RehearseScreen';
import { TechniqueList } from '../src/app/screens/rehearse/TechniquePicker';
import {
  INTRO_S,
  LEGACY_COLOR_VARS,
  PETTLEP_PROMPTS,
  PHASES,
  PREPARE_S,
  type LocatedSegment,
  type Timeline,
} from '../src/app/screens/rehearse/rehearseLogic';
import type { CardEntry, ReviewQueueOptions } from '../src/app/db/repo';
import type { RehearseSuggestion } from '../src/app/screens/today/todayLogic';
import { HAPTIC_PATTERNS } from '../src/app/pwa/haptics';
import type { PositionRow, TechniqueRow } from '../src/shared/types';
import { displayMoments, displaySelectors } from './helpers/displayTier';
import { LEGACY_ALIASES } from './helpers/legacyAliases';

const pinned = vi.hoisted(() => ({
  /** Seconds added to the session's elapsed clock before `locate`. */
  offsetS: 0,
  cards: null as { value: CardEntry[] | undefined } | null,
  suggestion: null as { value: RehearseSuggestion | null | undefined } | null,
}));

vi.mock('../src/app/screens/rehearse/rehearseLogic', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/screens/rehearse/rehearseLogic')>();
  return {
    ...actual,
    locate: (timeline: Timeline, elapsedS: number): LocatedSegment =>
      actual.locate(timeline, elapsedS + pinned.offsetS),
  };
});

vi.mock('../src/app/db/repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/db/repo')>();
  return {
    ...actual,
    useDueTechniques: (options: ReviewQueueOptions & { now: string }): CardEntry[] | undefined => {
      const real = actual.useDueTechniques(options);
      return pinned.cards !== null ? pinned.cards.value : real;
    },
  };
});

vi.mock('../src/app/screens/today/todayHooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/app/screens/today/todayHooks')>();
  return {
    ...actual,
    useRehearseSuggestion: (now: string): RehearseSuggestion | null | undefined => {
      const real = actual.useRehearseSuggestion(now);
      return pinned.suggestion !== null ? pinned.suggestion.value : real;
    },
  };
});

afterEach(() => {
  pinned.offsetS = 0;
  pinned.cards = null;
  pinned.suggestion = null;
});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

const SCREEN_TSX = read('src/app/screens/rehearse/RehearseScreen.tsx');
const REHEARSE_CSS = read('src/app/screens/rehearse/rehearse.css');
const TOKENS_CSS = read('src/app/ui/tokens.css');

const NOW_ISO = '2026-09-24T09:00:00.000Z';
const noop = (): void => undefined;

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const POSITION: PositionRow = {
  id: 'standing',
  name: 'Standing',
  kind: 'position',
  type: null,
  notes_md: '',
  sort_order: 0,
  created_at: NOW_ISO,
  updated_at: NOW_ISO,
  deleted_at: null,
};

const TECHNIQUE: TechniqueRow = {
  id: 'ankle_pick',
  position_id: 'standing',
  name: 'Ankle Pick',
  type: 'takedown',
  leads_to: null,
  trigger: 'Opponent leans in or reaches',
  priority: 1,
  cue: 'Chop the heel',
  gi_only: 0,
  in_gameplan: 1,
  notes_md: '',
  sort_order: 0,
  created_at: NOW_ISO,
  updated_at: NOW_ISO,
  deleted_at: null,
};

/** Grip Feel only: prepare 0–5 s, intro 5–7 s, countdown 7–67 s (60 s, 6 prompts). */
const GRIP = 0;
const GRIP_PHASE = PHASES[GRIP];
if (GRIP_PHASE === undefined) throw new Error('PHASES[0] missing');
const COUNTDOWN_START = PREPARE_S + INTRO_S;
const TOTAL_S = COUNTDOWN_START + GRIP_PHASE.durationS;

function session(offsetS: number, props: Partial<RehearseSessionProps> = {}): string {
  pinned.offsetS = offsetS;
  return renderToStaticMarkup(
    <MemoryRouter>
      <RehearseSession
        technique={TECHNIQUE}
        phaseIndexes={[GRIP]}
        quick={false}
        sound
        pettlep
        onToggleSound={noop}
        onFinish={noop}
        {...props}
      />
    </MemoryRouter>,
  );
}

/** A countdown second: `left` seconds before Grip Feel's zero. */
const secondsLeft = (left: number): number => COUNTDOWN_START + GRIP_PHASE.durationS - left;

const count = (html: string, re: RegExp): number => html.match(re)?.length ?? 0;

/** plan §3.1 / owner decision O4: filled-accent elements in a rendered body. */
const ACCENT_FILLS = /\bk-fab\b|\bk-btn--primary\b|data-primary/g;

function text(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Body of the first `selector { … }` rule in a stylesheet ('' when absent). */
function rule(css: string, selector: string): string {
  const at = css.indexOf(`\n${selector} {`);
  if (at < 0) return '';
  const open = css.indexOf('{', at);
  return css.slice(open + 1, css.indexOf('}', open));
}

// ─── H-3: stage layout ───────────────────────────────────────────────────────

describe('RehearseSession stage (H-3): the pause layer sits under the content', () => {
  const html = session(COUNTDOWN_START + 20);

  it('button.rh-pause is the first child of .rh-stage and a PRECEDING SIBLING of .rh-body', () => {
    expect(html).toContain(
      '<div class="rh-stage"><button type="button" class="rh-pause" aria-label="Pause session"></button><div class="rh-body">',
    );
  });

  it('the pause button wraps nothing: every <button> is closed before .rh-body opens', () => {
    const before = html.slice(0, html.indexOf('<div class="rh-body">'));
    expect(count(before, /<button\b/g)).toBe(count(before, /<\/button>/g));
    // …and nothing inside the body is a button (AT reads prompts as text).
    const body = html.slice(
      html.indexOf('<div class="rh-body">'),
      html.indexOf('class="rh-paused"'),
    );
    expect(body).not.toContain('<button');
  });

  it('order: the session bar → .rh-stage → the paused live region; End session only when paused', () => {
    const head = html.indexOf('<header class="k-session">');
    const stage = html.indexOf('<div class="rh-stage">');
    expect(head).toBeGreaterThan(-1);
    expect(stage).toBeGreaterThan(head);
    // The paused region is always mounted (a live region inserted with its
    // text is often not announced) and empty while running.
    expect(html).toContain('<div class="rh-paused" aria-live="polite"></div>');
    expect(html).not.toContain('Tap anywhere to resume');
    expect(html).not.toContain('rh-end');
    expect(html).not.toContain('k-btn--danger');
  });

  it('the session bar keeps the way out ("End session"), the phases and the mute switch', () => {
    const bar = (html: string): string =>
      /<header class="k-session">[\s\S]*?<\/header>/.exec(html)?.[0] ?? '';
    const head = bar(html);
    expect(head).toMatch(
      /<button[^>]*class="k-iconbtn k-session__close"[^>]*aria-label="End session"/,
    );
    // One phase is a count, not a line; a full session draws one stop a phase.
    expect(text(head)).toBe('Rehearsing Ankle Pick 1 /1');
    expect(head).not.toContain('k-track');
    const full = bar(session(PREPARE_S, { phaseIndexes: [0, 1, 2, 3] }));
    expect(full).toContain('aria-label="Phases of this session"');
    expect(full).toContain('aria-valuenow="0"');
    expect(full).toContain('aria-valuemax="4"');
    expect(text(full)).toContain('1 /4');
    expect(head).toContain('aria-label="Mute transition beeps"');
    expect(session(COUNTDOWN_START + 20, { sound: false })).toContain(
      'aria-label="Unmute transition beeps"',
    );
  });

  it('a visually hidden h1 names the page first: the bar shows only the phase count (Phase 5 a11y)', () => {
    expect(html).toMatch(
      /^<main class="rh-session"[^>]*><header class="k-session"><h1 class="k-visually-hidden">Rehearsing Ankle Pick<\/h1>/,
    );
    expect(count(html, /<h1\b/g)).toBe(1);
    expect(session(COUNTDOWN_START + 20, { technique: null })).toContain(
      '<h1 class="k-visually-hidden">Rehearsing your technique</h1>',
    );
  });

  it('the ONLY inline style is the phase colour channel on main.rh-session', () => {
    expect(html).toMatch(/^<main class="rh-session" style="--rh-phase-color:var\(--phase-cyan\)">/);
    expect(GRIP_PHASE.color).toBe('var(--phase-cyan)');
  });

  it('no filled button anywhere on the stage (its one moment is the clock tone)', () => {
    expect(count(html, ACCENT_FILLS)).toBe(0);
  });
});

// ─── H-6: countdown ring ─────────────────────────────────────────────────────

describe('RehearseSession countdown (H-6, D14)', () => {
  const html = session(COUNTDOWN_START + 20); // 40 s left

  it('a 280 px ring with a 6 px stroke in the phase colour, hooked as .rh-ring', () => {
    expect(html).toMatch(
      /<div class="k-ring rh-ring"[^>]*role="img" aria-label="0:40 left in Grip Feel"/,
    );
    expect(html).toContain('width="280" height="280"');
    expect(count(html, /stroke-width="6"/g)).toBe(2); // track + arc
    expect(html).toMatch(/<circle class="k-ring__arc"[^>]*stroke="var\(--rh-phase-color\)"/);
  });

  it('the clock is a .k-countdown.rh-clock inside the class-sized label, tone text above 5 s', () => {
    expect(html).toContain(
      '<span class="k-ring__label rh-ringlabel"><span class="k-countdown rh-clock" data-tone="text">0:40</span></span>',
    );
    expect(html).not.toMatch(/k-ring__label[^>]*style=/);
    expect(html).toContain('<span class="k-ring__sublabel">Grip Feel</span>');
  });

  it('accent tone only for the last five seconds (ceil of the remaining time)', () => {
    const tone = (left: number): string | undefined =>
      /class="k-countdown rh-clock" data-tone="([a-z]+)"/.exec(session(secondsLeft(left)))?.[1];
    expect(tone(40)).toBe('text');
    expect(tone(6)).toBe('text');
    expect(tone(5)).toBe('accent');
    expect(tone(1)).toBe('accent');
    expect(session(secondsLeft(4))).toContain('data-tone="accent">0:04</span>');
  });

  /** The arc's drawn share of the ring (1 = full, 0 = empty), from its dash attributes. */
  const arcShare = (h: string): number => {
    const arc = /<circle class="k-ring__arc"[^>]*>/.exec(h)?.[0] ?? '';
    const array = Number(/stroke-dasharray="([\d.]+)"/.exec(arc)?.[1]);
    const offset = Number(/stroke-dashoffset="([\d.e-]+)"/.exec(arc)?.[1]);
    return 1 - offset / array;
  };

  it('A8: the arc leads the clock by one second, so each sweep follows the time left and it empties at zero', () => {
    // The arc's target is where the time will be when this second ends
    // ((remaining − 1) / duration); the 1 s linear sweep (--dur-tick) takes
    // it there, so the arc shows the time actually left instead of trailing
    // the clock by a second — and reaches empty as the countdown hits zero.
    expect(arcShare(html)).toBeCloseTo(39 / 60, 6); // the clock reads 0:40
    expect(session(secondsLeft(1))).toContain('data-tone="accent">0:01</span>');
    expect(arcShare(session(secondsLeft(1)))).toBeCloseTo(0, 6);
    // The first second heads for 59/60; the ring enters full (@starting-style)
    // and sweeps there, so it is never a second ahead either.
    expect(arcShare(session(COUNTDOWN_START))).toBeCloseTo(59 / 60, 6);
    expect(REHEARSE_CSS).toMatch(
      /@starting-style \{\s*\.rh-ring \.k-ring__arc \{\s*stroke-dashoffset: 0;\s*\}\s*\}/,
    );
  });

  it('A8: under reduced motion the arc steps in step with the clock (remaining / duration)', () => {
    // No sweep there (--dur-tick 0ms): the arc jumps once a second, so it
    // shows what the clock shows — full at the start, 1/60 at 0:01.
    const reduced = (offsetS: number): string => {
      pinned.offsetS = offsetS;
      return renderToStaticMarkup(
        <MotionConfig reducedMotion="always">
          <MemoryRouter>
            <RehearseSession
              technique={TECHNIQUE}
              phaseIndexes={[GRIP]}
              quick={false}
              sound
              pettlep
              onToggleSound={noop}
              onFinish={noop}
            />
          </MemoryRouter>
        </MotionConfig>,
      );
    };
    expect(arcShare(reduced(COUNTDOWN_START))).toBeCloseTo(1, 6);
    expect(arcShare(reduced(secondsLeft(40)))).toBeCloseTo(40 / 60, 6);
    expect(arcShare(reduced(secondsLeft(1)))).toBeCloseTo(1 / 60, 6);
  });
});

// ─── H-7: prompts + PETTLEP ──────────────────────────────────────────────────

describe('RehearseSession prompts (H-7, D13)', () => {
  // 20 s into Grip Feel: the legacy interval is max(60 // 6, 5) = 10 s, then
  // (60 − 10) / 6 s per prompt → prompt 1; imagery floor(1 · 3 / 6) = 0.
  const LEGACY_PROMPT = GRIP_PHASE.prompts[1] ?? '';
  const IMAGERY = PETTLEP_PROMPTS['Grip Feel']?.[0] ?? '';

  it('the legacy prompt (PHASES verbatim) sits in a persistent p.rh-prompt[aria-live=polite]', () => {
    const html = session(COUNTDOWN_START + 20);
    expect(LEGACY_PROMPT).toBe('Feel the texture of the gi under your fingers.');
    expect(html).toMatch(
      new RegExp(
        `<p class="rh-prompt" aria-live="polite"><span class="rh-prompt__line"[^>]*>${LEGACY_PROMPT}</span></p>`,
      ),
    );
    expect(count(html, /aria-live="polite"/g)).toBe(2); // the prompt + the paused region
  });

  it('pettlep on → one .rh-prompt__imagery line under the prompt, from the PETTLEP table', () => {
    const html = session(COUNTDOWN_START + 20, { pettlep: true });
    expect(IMAGERY).toBe('Feel your stance — knees bent, weight forward, breathing steady.');
    expect(html).toMatch(new RegExp(`<p class="rh-prompt__imagery"[^>]*>${IMAGERY}</p>`));
    expect(html).toContain('class="rh-prompts rh-prompts--imagery"');
    expect(html.indexOf('rh-prompt__imagery')).toBeGreaterThan(html.indexOf(LEGACY_PROMPT));
  });

  it('pettlep off → no imagery markup, no PETTLEP string, the legacy prompt unchanged', () => {
    const html = session(COUNTDOWN_START + 20, { pettlep: false });
    expect(html).not.toContain('rh-prompt__imagery');
    expect(html).toContain('class="rh-prompts"');
    for (const lines of Object.values(PETTLEP_PROMPTS)) {
      for (const line of lines) expect(text(html)).not.toContain(line);
    }
    expect(html).toContain(`>${LEGACY_PROMPT}</span>`);
  });

  it('the imagery line follows the prompt cadence: last line on the last prompt', () => {
    const last = PETTLEP_PROMPTS['Grip Feel']?.[2] ?? '';
    const lastPrompt = GRIP_PHASE.prompts[5] ?? '';
    const html = session(secondsLeft(2));
    expect(html).toContain(`>${lastPrompt}</span>`);
    expect(html).toContain(`>${last}</p>`);
  });

  it('during the legacy lead-in (no prompt yet) the live region is mounted but empty, no imagery', () => {
    const html = session(COUNTDOWN_START + 5);
    expect(html).toContain('<p class="rh-prompt" aria-live="polite"></p>');
    expect(html).not.toContain('rh-prompt__imagery');
  });
});

// ─── H-4 / H-5: lead-in and intro ────────────────────────────────────────────

describe('RehearseSession lead-in and intro (H-4, H-5)', () => {
  it('prepare: the full countdown token digit + the legacy lines verbatim', () => {
    const html = session(0);
    expect(html).toContain('<div class="k-countdown rh-prepare">5</div>');
    expect(html).toContain('<p class="rh-title">Get comfortable.</p>');
    expect(html).toContain(
      '<p class="rh-note">Find a quiet spot. Close your eyes between prompts.</p>',
    );
    expect(html).not.toContain('rh-clock');
    // The phase channel falls back to the accent before any phase has begun.
    expect(html).toMatch(/^<main class="rh-session" style="--rh-phase-color:var\(--accent\)">/);
  });

  it('intro: the phase card with its name and "{duration} seconds — {technique}"', () => {
    const html = session(PREPARE_S);
    expect(html).toMatch(
      /<div class="rh-intro"[^>]*><span class="rh-intro__stop" aria-hidden="true"><\/span><h2 class="rh-intro__name">Grip Feel<\/h2>/,
    );
    expect(text(html)).toContain('60 seconds — Ankle Pick');
    expect(text(session(PREPARE_S, { quick: true }))).toContain('30 seconds — Ankle Pick');
    expect(text(session(PREPARE_S, { technique: null }))).toContain('60 seconds — your technique');
  });

  it('the intro colour comes from the stage channel of the phase being introduced', () => {
    const html = session(PREPARE_S, { phaseIndexes: [2] });
    expect(html).toMatch(/^<main class="rh-session" style="--rh-phase-color:var\(--phase-red\)">/);
    expect(html).toContain('Adversity Response');
  });
});

// ─── H-10: done screen ───────────────────────────────────────────────────────

describe('RehearseSession done screen (H-10)', () => {
  const html = session(TOTAL_S);

  it('the legacy completion lines, verbatim', () => {
    expect(html).toContain('<p class="rh-done__title">Take a moment. Open your eyes slowly.</p>');
    expect(html).toContain('<p class="rh-done__sub">Journal any insights before they fade.</p>');
    expect(html).not.toContain('rh-session');
  });

  it('"Journal insights" is the one filled button (lg primary); then Grade · Done', () => {
    expect(count(html, ACCENT_FILLS)).toBe(1);
    expect(html).toMatch(
      /<button[^>]*class="k-btn k-btn--primary k-btn--full k-btn--lg"[^>]*>Journal insights<\/button>/,
    );
    expect(html).toMatch(
      /<button[^>]*class="k-btn k-btn--secondary k-btn--full"[^>]*>Grade what you recalled<\/button>/,
    );
    expect(html).toMatch(/<button[^>]*class="k-btn k-btn--ghost"[^>]*>Done<\/button>/);
    // Docked: in view whatever the cue's length.
    expect(html.indexOf('class="k-dock"')).toBeLessThan(html.indexOf('Journal insights'));
    const order = ['Journal insights', 'Grade what you recalled', '>Done<'].map((s) =>
      html.indexOf(s),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('"Grade what you recalled" only with a technique (free practice has nothing to grade)', () => {
    const free = session(TOTAL_S, { technique: null });
    expect(free).not.toContain('Grade what you recalled');
    expect(free).toContain('Journal insights');
    expect(free).not.toContain('Parting thought');
  });

  it('the parting-thought card shows the cue and the technique', () => {
    expect(html).toMatch(/<h2 id="[^"]+" class="k-section-label">Parting thought<\/h2>/);
    expect(html).toContain('<p class="rh-cue__text">“Chop the heel”</p>');
    expect(html).toContain('<p class="rh-cue__name">Ankle Pick</p>');
  });

  it('routes "Grade what you recalled" to the SELF-TEST (/technique/<enc id>?test=1), never the notes in the clear (follow-up A2)', () => {
    expect(SCREEN_TSX).toContain('navigate(drillHrefs(id).selfTestHref)');
    expect(SCREEN_TSX).not.toContain('drillHrefs(id).techniqueHref');
  });
});

// ─── H-9: cues at each segment change ────────────────────────────────────────

describe('segmentCue (H-9, OQ-9): one 20 ms haptic at every countdown zero', () => {
  it('session start (leaving the lead-in) is success + the transition beep', () => {
    expect(segmentCue('prepare', 'intro')).toEqual({ haptic: 'success', beep: 'transition' });
  });

  it('a phase reaching zero into the next intro is complete + the transition beep', () => {
    expect(segmentCue('phase', 'intro')).toEqual({ haptic: 'complete', beep: 'transition' });
  });

  it('the last zero ends the session: complete + the complete beep', () => {
    expect(segmentCue('phase', 'done')).toEqual({ haptic: 'complete', beep: 'complete' });
  });

  it('an intro handing over to its countdown is silent', () => {
    expect(segmentCue('intro', 'phase')).toEqual({ haptic: null, beep: null });
  });

  it('a stalled tick that skips an intro still cues the zero / start it crossed', () => {
    expect(segmentCue('phase', 'phase')).toEqual({ haptic: 'complete', beep: 'transition' });
    expect(segmentCue('prepare', 'phase')).toEqual({ haptic: 'success', beep: 'transition' });
    expect(segmentCue('intro', 'done')).toEqual({ haptic: 'complete', beep: 'complete' });
  });

  it('`complete` is the 20 ms pattern; success stays reserved for the session start', () => {
    expect(HAPTIC_PATTERNS.complete).toBe(20);
    expect(SCREEN_TSX).not.toContain("haptic('success')");
  });

  it('the session drives cues from segmentCue on each segment-key change', () => {
    expect(SCREEN_TSX).toContain('const cue = segmentCue(prev.stage, stage);');
    expect(SCREEN_TSX).toMatch(/if \(sound && cue\.beep !== null\) playBeep\(cue\.beep\);/);
  });
});

// ─── H-2: setup screen ───────────────────────────────────────────────────────

describe('RehearseScreen setup (H-2)', () => {
  function setup(suggestion: RehearseSuggestion | null = null): string {
    pinned.cards = {
      value: [
        { technique: TECHNIQUE, position: POSITION, srs: undefined, status: 'new', sortKey: '' },
      ],
    };
    pinned.suggestion = { value: suggestion };
    return renderToStaticMarkup(
      <MemoryRouter initialEntries={['/rehearse']}>
        <RehearseScreen />
      </MemoryRouter>,
    );
  }

  it('an "Imagery cues" switch, on by default (rehearsePettlep)', () => {
    const html = setup();
    expect(html).toMatch(
      /<button type="button" role="switch" aria-checked="true" aria-label="Imagery cues"[^>]*class="k-toggle k-toggle--on">/,
    );
    expect(html).toContain('aria-label="Beep"');
    expect(SCREEN_TSX).toContain('const pettlep = rehearsePettlep.use();');
    expect(SCREEN_TSX).toContain('onImagery={(on) => rehearsePettlep.set(on)}');
    expect(SCREEN_TSX).toMatch(/<RehearseSession[\s\S]*?pettlep=\{pettlep\}/);
  });

  it('"Start session" is the one filled button, docked: in view without scrolling', () => {
    const html = setup();
    expect(html).toMatch(
      /<div class="k-dock">(?:(?!<\/div>)[\s\S])*Start session<\/button><\/div>/,
    );
    expect(html).toContain('4 phases · 5:00');
    expect(html).toContain('aria-label="Back"');
    expect(count(html, ACCENT_FILLS)).toBe(1);
    expect(html).toMatch(
      /<button[^>]*class="k-btn k-btn--primary[^"]*"[^>]*>Start session<\/button>/,
    );
  });

  it('phase chips carry a class-coloured dot per legacy colour, no inline style', () => {
    const html = setup();
    for (const phase of PHASES) {
      expect(html).toContain(
        `<span class="rh-dot" data-color="${phase.legacyColor}" aria-hidden="true"></span>`,
      );
    }
    expect(html).not.toMatch(/class="rh-[^"]*"[^>]*style=/);
  });

  it('the technique is a row that opens the sheet: the suggestion, its cue, or free practice', () => {
    const html = setup({
      technique: TECHNIQUE,
      positionName: 'Standing',
      ease: 2.5,
      due: true,
      aGame: true,
    });
    const row = /<button type="button" class="k-row[^"]*">([\s\S]*?)<\/button>/.exec(html)?.[1];
    expect(text(row ?? '')).toBe('Ankle Pick Standing');
    // Its cue, as everywhere a cue is quoted (kit Cue).
    expect(html).toMatch(/<p class="k-cue">[\s\S]*?<span[^>]*>Chop the heel<\/span><\/p>/);
    expect(text(setup())).toContain('Free practice');
    // The list itself is in the sheet, not under the settings.
    expect(html).not.toContain('rh-list');
  });
});

// ─── The sheet: what to rehearse ─────────────────────────────────────────────

describe('TechniqueList (the "Choose a technique" sheet)', () => {
  const card = (over: Partial<TechniqueRow>, status: CardEntry['status'] = 'new'): CardEntry => ({
    technique: { ...TECHNIQUE, ...over },
    position: POSITION,
    srs: undefined,
    status,
    sortKey: '',
  });
  const CARDS = [
    card({ id: 'ankle_pick' }, 'due'),
    card({ id: 'triangle', name: 'Triangle Choke', type: 'submission', trigger: null, cue: null }),
    card({ id: 'entry_slx', name: 'Entry to Single Leg X', trigger: 'They stand tall', cue: null }),
  ];
  const list = (query: string, chosenId: string | null = 'ankle_pick'): string =>
    renderToStaticMarkup(
      <TechniqueList cards={CARDS} query={query} chosenId={chosenId} onChoose={noop} />,
    );
  const names = (html: string): string[] =>
    [...html.matchAll(/class="k-row__primary">([^<]*)</g)].map((m) => text(m[1] ?? ''));

  it('Free practice, then every card as given (the most due first); one is marked chosen', () => {
    const html = list('');
    expect(names(html)).toEqual([
      'Free practice',
      'Ankle Pick',
      'Triangle Choke',
      'Entry to Single Leg X',
    ]);
    expect(html).toContain('Most due first');
    expect(count(html, /aria-label="Chosen"/g)).toBe(1);
    expect(count(list('', null), /aria-label="Chosen"/g)).toBe(1);
    expect(list('', null).indexOf('aria-label="Chosen"')).toBeLessThan(
      list('', null).indexOf('Ankle Pick'),
    );
  });

  it('searches as the rest of the app does: initials, a trigger (and why), one slip', () => {
    expect(names(list('slx'))).toEqual(['Entry to Single Leg X']);
    const byTrigger = list('stand tall');
    expect(names(byTrigger)).toEqual(['Entry to Single Leg X']);
    expect(byTrigger).toContain('<span class="rh-line">They stand tall</span>');
    expect(names(list('trianlge'))).toEqual(['Triangle Choke']);
    expect(text(list('trianlge'))).toContain('Nothing says “trianlge”. Close to it:');
    expect(text(list('zzzz'))).toBe('Nothing for “zzzz”');
  });

  it('a list of names: it wraps them at every text size', () => {
    expect(count(list(''), /class="rh-list k-list--wrap/g)).toBe(2);
  });
});

// ─── H-8 / H-10 / H-11: source contracts ─────────────────────────────────────

describe('RehearseScreen.tsx source contract (H-8, H-10, H-11)', () => {
  it('exactly one `style={{` — the phase colour channel (Phase 4 allowlist)', () => {
    expect(count(SCREEN_TSX, /style=\{\{/g)).toBe(1);
    expect(SCREEN_TSX).toContain(
      "style={{ '--rh-phase-color': phase?.color ?? 'var(--accent)' } as CSSProperties}",
    );
  });

  it('ticks from timestamps through tickElapsed; state holds whole seconds only', () => {
    expect(SCREEN_TSX).toContain('const t = tickElapsed(elapsedMsRef.current, now - last);');
    expect(SCREEN_TSX).toContain('elapsedMsRef.current = t.elapsedMs;');
    expect(SCREEN_TSX).toContain('setElapsedS(t.seconds);');
    expect(SCREEN_TSX).not.toMatch(/elapsedMsRef\.current \+=/);
    expect(SCREEN_TSX).toMatch(/window\.setInterval\([\s\S]*?, 200\)/);
  });

  it('logs the session exactly once, guarded by loggedRef', () => {
    // One call site (the docblock's `repo.recordRehearsal('timer')` is prose).
    expect(count(SCREEN_TSX, /(?<![.\w])recordRehearsal\(/g)).toBe(1);
    expect(SCREEN_TSX).toMatch(
      /if \(!done \|\| loggedRef\.current\) return;\s*loggedRef\.current = true;\s*recordRehearsal\('timer', timeline\.phaseS, techniqueId\)/,
    );
  });

  it('imports rehearse.css and exports RehearseSession + the default screen', () => {
    expect(SCREEN_TSX).toContain("import './rehearse.css';");
    expect(SCREEN_TSX).toMatch(/export function RehearseSession\(/);
    expect(SCREEN_TSX).toMatch(/export default function RehearseScreen\(/);
  });
});

// ─── §4: stylesheet ──────────────────────────────────────────────────────────

describe('rehearse.css (§4, D14, plan §12 item 1)', () => {
  it('references no legacy compat alias (RehearseScreen.tsx either)', () => {
    // The names P4-T8 retired with the tokens.css compat block.
    const aliases = [...LEGACY_ALIASES];
    expect(aliases.length).toBeGreaterThan(40);
    expect(aliases).toContain('--muted');
    for (const [name, src] of [
      ['rehearse.css', REHEARSE_CSS],
      ['RehearseScreen.tsx', SCREEN_TSX],
    ] as const) {
      const used = [...src.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1] ?? '');
      expect(
        used.filter((v) => aliases.includes(v)),
        name,
      ).toEqual([]);
    }
  });

  it('the countdown arc is a linear per-second sweep on --dur-tick (0 ms under reduced motion)', () => {
    expect(rule(REHEARSE_CSS, '.rh-ring .k-ring__arc')).toContain(
      'transition: stroke-dashoffset var(--dur-tick, 1000ms) linear;',
    );
    // The reduced-motion value lives in tokens.css under both switches.
    expect(count(TOKENS_CSS, /--dur-tick: 0ms;/g)).toBe(2);
  });

  it('the in-ring clock is capped at 96 px, --text-1, and --accent-text in the last five seconds', () => {
    const clock = rule(REHEARSE_CSS, '.k-countdown.rh-clock');
    expect(clock).toContain('font-size: min(var(--fs-countdown), 96px);');
    expect(clock).toContain('color: var(--text-1);');
    expect(clock).toContain('transition: color var(--dur-base) var(--ease-out);');
    expect(rule(REHEARSE_CSS, ".k-countdown.rh-clock[data-tone='accent']")).toContain(
      'color: var(--accent-text);',
    );
    // The prepare digit keeps the full token (no font-size override).
    expect(rule(REHEARSE_CSS, '.rh-prepare')).not.toContain('font-size');
  });

  it('pause layer: full-bleed, behind (z 0), no chrome; content above (z 1) lets taps through', () => {
    const pause = rule(REHEARSE_CSS, '.rh-pause');
    for (const decl of [
      'position: absolute;',
      'inset: 0;',
      'z-index: 0;',
      'background: none;',
      'border: 0;',
    ]) {
      expect(pause).toContain(decl);
    }
    const body = rule(REHEARSE_CSS, '.rh-body');
    for (const decl of ['position: relative;', 'z-index: 1;', 'pointer-events: none;']) {
      expect(body).toContain(decl);
    }
    expect(rule(REHEARSE_CSS, '.rh-stage')).toMatch(/position: relative;[\s\S]*flex: 1;/);
    expect(rule(REHEARSE_CSS, '.rh-paused')).toContain('pointer-events: none;');
    expect(rule(REHEARSE_CSS, '.rh-body--paused')).toContain('opacity: 0.3;');
    // The bar with the way out stays above the pause layer (kit, not a local rule).
    expect(rule(TOKENS_CSS, '.k-session')).toContain('z-index: var(--z-sticky);');
    expect(REHEARSE_CSS).not.toContain('.rh-head');
  });

  it('B21: the "Paused" words never cross the ring — in the countdown they sit over the prompt box, under it', () => {
    // Centred on the whole stage, the overlay sat below the ring's centre
    // (the stage centres ring + prompts), so "Tap anywhere to resume" crossed
    // the ring's lower arc. The stage is now ONE grid cell that the body and
    // the paused region share: the region is the body's own box.
    const stage = rule(REHEARSE_CSS, '.rh-stage');
    expect(stage).toContain('display: grid;');
    expect(stage).toContain('align-content: center;');
    for (const selector of ['.rh-body', '.rh-paused']) {
      expect(rule(REHEARSE_CSS, selector), selector).toContain('grid-area: 1 / 1;');
    }
    const paused = rule(REHEARSE_CSS, '.rh-paused');
    expect(paused).not.toContain('inset: 0;');
    expect(paused).not.toContain('position: absolute;');
    // Lead-in and intro: still centred on the body (the digit, the intro card).
    expect(paused).toContain('justify-content: center;');
    // The countdown (a ring in the body): the words go to the body's end,
    // over the prompt box — the ring is the body's first item.
    expect(rule(REHEARSE_CSS, '.rh-stage:has(.rh-ring) > .rh-paused')).toContain(
      'justify-content: flex-end;',
    );
    expect(session(COUNTDOWN_START + 20, { pettlep: false })).toMatch(
      /<div class="rh-body"><div class="k-ring rh-ring"[\s\S]*<div class="rh-prompts">/,
    );

    // …and they fit there at every text size: the paused title and hint at
    // XL (rem line heights × 1.25) stay inside the prompt box's 96 px floor
    // plus the ring's gap above it, so they never reach the ring.
    const token = (name: string): string =>
      new RegExp(`^\\s*${name}:\\s*([^;]+);`, 'm').exec(TOKENS_CSS)?.[1]?.trim() ?? '';
    const px = (value: string, scale: number): number => {
      const v = /^var\((--[a-z0-9-]+)\)$/.exec(value)?.[1];
      const resolved = v === undefined ? value : token(v);
      const rem = /^([\d.]+)rem$/.exec(resolved);
      if (rem !== null) return Number(rem[1]) * 16 * scale;
      const plain = /^([\d.]+)px$/.exec(resolved);
      if (plain !== null) return Number(plain[1]);
      throw new Error(`not a length: ${value} → ${resolved}`);
    };
    const decl = (css: string, prop: string): string =>
      new RegExp(`(?:^|\\s)${prop}: ([^;]+);`).exec(css)?.[1] ?? '';
    const XL = 1.25;
    const words =
      px(decl(rule(REHEARSE_CSS, '.rh-paused__title'), 'line-height'), XL) +
      px(decl(paused, 'gap'), XL) +
      px(decl(rule(REHEARSE_CSS, '.rh-paused__hint'), 'line-height'), XL);
    const room =
      px(decl(rule(REHEARSE_CSS, '.rh-prompts'), 'min-height'), XL) +
      px(decl(rule(REHEARSE_CSS, '.rh-body'), 'gap'), XL);
    expect(words).toBeCloseTo(78, 5);
    expect(words).toBeLessThanOrEqual(room);
  });

  it('the prompt box reserves 96 px; the intro reads the phase channel', () => {
    expect(rule(REHEARSE_CSS, '.rh-prompts')).toContain('min-height: 96px;');
    // A shape wears the phase's colour; its name is ink (SPEC §8).
    expect(rule(REHEARSE_CSS, '.rh-intro__stop')).toContain(
      'border: 12px solid var(--rh-phase-color);',
    );
    expect(rule(REHEARSE_CSS, '.rh-intro__name')).not.toContain('color:');
    expect(rule(REHEARSE_CSS, '.rh-prompt__imagery')).toContain('color: var(--text-2);');
  });

  it('the chip dots mirror LEGACY_COLOR_VARS', () => {
    for (const [legacy, cssVar] of Object.entries(LEGACY_COLOR_VARS)) {
      expect(rule(REHEARSE_CSS, `.rh-dot[data-color='${legacy}']`), legacy).toContain(
        `background: ${cssVar};`,
      );
    }
  });
});

// ─── plan §3.1 Type (plan-audit round 2): one display moment, tabular head ────

describe('RehearseSession type: one display moment per stage, a tabular phase count', () => {
  const DISPLAY = displaySelectors(join(ROOT, 'src'));

  it('each stage has exactly ONE display moment: lead-in digit, phase name, then the clock', () => {
    expect(displayMoments(session(0), DISPLAY)).toEqual(['k-countdown rh-prepare']);
    expect(displayMoments(session(PREPARE_S), DISPLAY)).toEqual(['rh-intro__name']);
    // The ring around the clock adds no second one.
    expect(displayMoments(session(COUNTDOWN_START + 20), DISPLAY)).toEqual([
      'k-countdown rh-clock',
    ]);
    // The completion page's header is a heading, its ring shows the check.
    expect(displayMoments(session(TOTAL_S), DISPLAY).length).toBeLessThanOrEqual(1);
  });

  it('the phase count ticks over mid-session, so the bar sets tabular figures', () => {
    expect(session(PREPARE_S)).toContain('<span class="k-session__count k-num">');
    expect(rule(TOKENS_CSS, '.k-num')).toContain('font-variant-numeric: tabular-nums;');
  });
});

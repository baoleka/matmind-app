/**
 * [F9] Rehearse (SPEC §7; Phase 3 spec §3.4): 4-phase mental rehearsal timer.
 *
 * Setup (`RehearseSetup`): the technique (default = route param, else Today's
 * suggestion; `TechniquePicker`, a sheet, changes it), quick mode (halved
 * durations), phase multi-picker, the beep and the "Imagery cues" switches
 * (PETTLEP lines, persisted by settingsStore.rehearsePettlep, H-2).
 *
 * Session (`RehearseSession`, the exported markup seam — D21): 5s lead-in →
 * per phase a 2s intro card then a thin countdown ring with the legacy prompt
 * lines (PHASES, verbatim) fading in/out on the legacy interval
 * (max(duration // prompts, 5)s). With imagery on, one PETTLEP line rides
 * under the prompt: a separate table, so PHASES and its cadence never change.
 * Wake lock while running; a 20 ms haptic at every countdown zero plus the
 * optional WebAudio beep (`segmentCue`); tap anywhere on the stage =
 * pause/resume (eyes-closed friendly). Completion logs
 * repo.recordRehearsal('timer') once and shows the "journal any insights"
 * nudge, the technique cue and a way into the self-test.
 *
 * Stage layout (H-3): the pause control is a transparent full-bleed button
 * BEHIND the content — a preceding sibling of `.rh-body`, never its wrapper —
 * so a tap anywhere still pauses while assistive tech reads the prompts as
 * text instead of one giant button. Every rule lives in rehearse.css; the one
 * inline style is the phase colour channel `--rh-phase-color` on the stage.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import { AnimatePresence, motion, useReducedMotionConfig } from 'motion/react';
import { drillHrefs } from '../../../shared/situation';
import { countNoun } from '../../../shared/plural';
import type { TechniqueRow } from '../../../shared/types';
import { recordRehearsal, useDueTechniques } from '../../db/repo';
import { haptic, type HapticKind } from '../../pwa/haptics';
import { useWakeLock } from '../../pwa/wakeLock';
import { Volume2, VolumeX } from '../../ui/icons';
import { useSmartBack } from '../../ui/hooks/useSmartBack';
import { tween } from '../../ui/motion';
import { useWallClock } from '../../ui/useWallClock';
import { Button } from '../../ui/kit/Button';
import { Dock } from '../../ui/kit/Dock';
import { IconButton } from '../../ui/kit/IconButton';
import { Screen } from '../../ui/kit/Screen';
import { SessionBar } from '../../ui/kit/SessionBar';
import { Spinner } from '../../ui/kit/Spinner';
import { StatRing } from '../../ui/kit/StatRing';
import { TitledCard } from '../../ui/kit/TitledCard';
import { toast } from '../../ui/kit/Toast';
import { rehearsePettlep } from '../settings/settingsStore';
import { useRehearseSuggestion } from '../today/todayHooks';
import {
  getSoundEnabled,
  playBeep,
  primeAudio,
  resumeAudio,
  setSoundEnabled,
  type BeepKind,
} from './beep';
import {
  PETTLEP_PROMPTS,
  PHASES,
  buildTimeline,
  countdownTone,
  formatClock,
  locate,
  pettlepIndexAt,
  pettlepLine,
  phaseDurationS,
  promptIndexAt,
  tickElapsed,
  type SegmentKind,
} from './rehearseLogic';
import { REHEARSE_COPY } from './rehearseCopy';
import { lastSetup, type SessionSetup } from './lastSetup';
import { RehearseSetup } from './RehearseSetup';
import { TechniquePicker } from './TechniquePicker';
import './rehearse.css';

// ─── Small presentation helpers ──────────────────────────────────────────────

/** Where a session is: one of the timeline's segments, or finished. */
export type SessionStage = SegmentKind | 'done';

/** The physical/audible cue for one segment change. */
export interface SegmentCue {
  haptic: Extract<HapticKind, 'success' | 'complete'> | null;
  beep: BeepKind | null;
}

/**
 * The cue when the session moves from stage `from` to stage `to` (H-9, OQ-9):
 * - leaving the lead-in is the session start → `success`;
 * - every countdown that reaches zero — a phase handing over to the next
 *   intro, or the last phase ending the session — is ONE 20 ms `complete`;
 * - an intro handing over to its countdown is silent.
 * Beeps are unchanged: 'transition' into each phase, 'complete' at the end.
 * A stalled tick that jumps straight over an intro card still gets the cue
 * of the zero (or the start) it crossed.
 */
export function segmentCue(from: SessionStage, to: SessionStage): SegmentCue {
  if (to === 'done') return { haptic: 'complete', beep: 'complete' };
  if (from === 'phase') return { haptic: 'complete', beep: 'transition' };
  if (from === 'prepare') return { haptic: 'success', beep: 'transition' };
  return { haptic: null, beep: null };
}

// ─── Session (mounted only while running — unmount = clean interruption) ────

export interface RehearseSessionProps {
  technique: TechniqueRow | null;
  phaseIndexes: readonly number[];
  quick: boolean;
  sound: boolean;
  /** Show the PETTLEP imagery line under each legacy prompt (H-2 / H-7). */
  pettlep: boolean;
  onToggleSound: () => void;
  /** Leave the session (abandon or after the complete screen). */
  onFinish: () => void;
}

export function RehearseSession({
  technique,
  phaseIndexes,
  quick,
  sound,
  pettlep,
  onToggleSound,
  onFinish,
}: RehearseSessionProps) {
  const navigate = useNavigate();
  const reduced = useReducedMotionConfig() === true;
  const timeline = useMemo(() => buildTimeline(phaseIndexes, quick), [phaseIndexes, quick]);
  // Raw milliseconds accumulate in a ref; state only carries whole SECONDS.
  // Everything rendered (countdown, ring target, prompts, segments) changes
  // at 1 s granularity at most, so committing the 200 ms ticks would
  // re-render the whole session tree 5× per second for nothing. The arc's
  // in-between motion is a 1 s linear CSS sweep (rehearse.css), not state.
  const elapsedMsRef = useRef(0);
  const [elapsedS, setElapsedS] = useState(0);
  const [paused, setPaused] = useState(false);

  const loc = locate(timeline, elapsedS);
  const done = loc.done;

  // Keep the screen on for the whole session; the hook releases on unmount
  // (back navigation / interruption) and on completion (SPEC §7).
  useWakeLock(!done);

  // Wall-clock ticking, pause-aware (H-8). Timestamp deltas, never a tick
  // count: a throttled interval or a 120 Hz display cannot change the pace.
  // Same-second ticks bail out of the render (setState with an equal value).
  useEffect(() => {
    if (paused || done) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const t = tickElapsed(elapsedMsRef.current, now - last);
      last = now;
      elapsedMsRef.current = t.elapsedMs;
      setElapsedS(t.seconds);
    }, 200);
    return () => window.clearInterval(id);
  }, [paused, done]);

  // Interruption handling: leaving the app pauses the session cleanly (the
  // wake lock is auto-released by the UA on hide; we stop counting too).
  // Coming BACK, the OS may have suspended the AudioContext (call, another
  // app) — resume it here so the next transition beep still sounds.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') setPaused(true);
      else void resumeAudio();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Haptic + optional beep at each segment change (segmentCue).
  const segKey = done ? 'done' : String(loc.index);
  const stage: SessionStage = done ? 'done' : loc.segment.kind;
  const prevSegRef = useRef({ key: segKey, stage });
  useEffect(() => {
    const prev = prevSegRef.current;
    if (prev.key === segKey) return;
    prevSegRef.current = { key: segKey, stage };
    const cue = segmentCue(prev.stage, stage);
    if (cue.haptic !== null) haptic(cue.haptic);
    if (sound && cue.beep !== null) playBeep(cue.beep);
  }, [segKey, stage, sound]);

  // Log exactly once on completion (mode 'timer', §7). Mirrors the chain
  // player's failure toast — a silently unlogged session would quietly drop
  // the week's activity day on Today.
  const loggedRef = useRef(false);
  const techniqueId = technique?.id ?? null;
  useEffect(() => {
    if (!done || loggedRef.current) return;
    loggedRef.current = true;
    recordRehearsal('timer', timeline.phaseS, techniqueId).catch(() =>
      toast('Could not log the rehearsal', { kind: 'error' }),
    );
  }, [done, timeline.phaseS, techniqueId]);

  if (done) {
    return (
      <SessionComplete
        technique={technique}
        onJournal={() => navigate('/capture')}
        onGrade={(id) => navigate(drillHrefs(id).selfTestHref)}
        onFinish={onFinish}
      />
    );
  }

  const phase = loc.segment.phaseIndex >= 0 ? PHASES[loc.segment.phaseIndex] : undefined;
  const phaseOrdinal =
    loc.segment.phaseIndex >= 0 ? phaseIndexes.indexOf(loc.segment.phaseIndex) + 1 : 0;
  const techniqueName = technique?.name ?? 'your technique';

  let body: ReactNode;
  if (loc.segment.kind === 'prepare') {
    body = (
      <>
        <div className="k-countdown rh-prepare">{Math.ceil(loc.segmentRemainingS)}</div>
        <p className="rh-title">Get comfortable.</p>
        {/* Legacy session-intro line, verbatim. */}
        <p className="rh-note">Find a quiet spot. Close your eyes between prompts.</p>
      </>
    );
  } else if (loc.segment.kind === 'intro' && phase !== undefined) {
    // Phase intro card — legacy panel: NAME + "{duration} seconds — {technique}".
    body = (
      <motion.div
        key={`intro-${loc.segment.phaseIndex}`}
        className="rh-intro"
        initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
        animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
        transition={tween('base', 'decel')}
      >
        <span className="rh-intro__stop" aria-hidden="true" />
        <h2 className="rh-intro__name">{phase.name}</h2>
        <p className="rh-intro__meta">
          {countNoun(phaseDurationS(phase, quick), 'second')} — {techniqueName}
        </p>
      </motion.div>
    );
  } else if (phase !== undefined) {
    const promptIdx = promptIndexAt(
      loc.segmentElapsedS,
      loc.segment.durationS,
      phase.prompts.length,
    );
    const prompt = promptIdx >= 0 ? (phase.prompts[promptIdx] ?? null) : null;
    const imageryIdx = pettlepIndexAt(
      promptIdx,
      phase.prompts.length,
      PETTLEP_PROMPTS[phase.name]?.length ?? 0,
    );
    const imagery = pettlep ? pettlepLine(phase.name, promptIdx) : null;
    const remaining = Math.ceil(loc.segmentRemainingS);
    const clock = formatClock(remaining);
    // The arc's target leads the clock by one second (A8): each second's 1 s
    // linear sweep (rehearse.css, --dur-tick) then follows the time actually
    // left instead of trailing it by a second, and the arc empties exactly as
    // the countdown reaches zero; it enters full (@starting-style) for the
    // first second. Paused, the clock stops, so the arc targets the time left
    // and the paused ring matches its clock (adversarial review round 2).
    // Under reduced motion there is no sweep: the arc steps once a second, in
    // step with the clock. The timer itself is untouched.
    const arcLeftS =
      reduced || paused ? loc.segmentRemainingS : Math.max(0, loc.segmentRemainingS - 1);
    body = (
      <>
        <StatRing
          size={280}
          stroke={6}
          color="var(--rh-phase-color)"
          className="rh-ring"
          progress={loc.segment.durationS > 0 ? arcLeftS / loc.segment.durationS : 0}
          label={
            <span className="k-countdown rh-clock" data-tone={countdownTone(remaining)}>
              {clock}
            </span>
          }
          labelClassName="rh-ringlabel"
          sublabel={phase.name}
          ariaLabel={`${clock} left in ${phase.name}`}
        />
        <div className={pettlep ? 'rh-prompts rh-prompts--imagery' : 'rh-prompts'}>
          {/* The live region stays mounted for the whole phase (a region
              inserted together with its text is often not announced); only
              the line inside it is keyed and animated. */}
          <p className="rh-prompt" aria-live="polite">
            <AnimatePresence mode="wait">
              {prompt !== null && (
                <motion.span
                  key={promptIdx}
                  className="rh-prompt__line"
                  initial={reduced ? { opacity: 0 } : { opacity: 0, y: 10 }}
                  animate={
                    reduced
                      ? { opacity: 1, transition: tween('slow', 'decel') }
                      : { opacity: 1, y: 0, transition: tween('slow', 'decel') }
                  }
                  exit={
                    reduced
                      ? { opacity: 0, transition: tween('fast', 'accel') }
                      : { opacity: 0, y: -10, transition: tween('fast', 'accel') }
                  }
                >
                  {prompt}
                </motion.span>
              )}
            </AnimatePresence>
          </p>
          {pettlep && (
            <AnimatePresence mode="wait">
              {imagery !== null && (
                <motion.p
                  key={imageryIdx}
                  className="rh-prompt__imagery"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: tween('base') }}
                  exit={{ opacity: 0, transition: tween('fast', 'accel') }}
                >
                  {imagery}
                </motion.p>
              )}
            </AnimatePresence>
          )}
        </div>
      </>
    );
  } else {
    body = <Spinner />;
  }

  return (
    <main
      className="rh-session"
      style={{ '--rh-phase-color': phase?.color ?? 'var(--accent)' } as CSSProperties}
    >
      {/* The way out, the phases as stops, the sound — above the pause layer. */}
      <SessionBar
        title={`Rehearsing ${techniqueName}`}
        onClose={onFinish}
        closeLabel="End session"
        done={Math.max(0, phaseOrdinal - 1)}
        total={phaseIndexes.length}
        label="Phases of this session"
        trailing={
          <IconButton
            icon={sound ? Volume2 : VolumeX}
            label={sound ? 'Mute transition beeps' : 'Unmute transition beeps'}
            pressed={!sound}
            onClick={onToggleSound}
          />
        }
      />

      <div className="rh-stage">
        {/* Tap anywhere = pause / resume (eyes-closed friendly): an empty
            button under the content, never wrapping it. */}
        <button
          type="button"
          className="rh-pause"
          aria-label={paused ? 'Resume session' : 'Pause session'}
          onClick={() => {
            haptic('tick');
            // A real user gesture — the one context an OS-suspended
            // AudioContext is guaranteed to resume from.
            void resumeAudio();
            setPaused((p) => !p);
          }}
        />
        <div className={paused ? 'rh-body rh-body--paused' : 'rh-body'}>{body}</div>
        <div className="rh-paused" aria-live="polite">
          {paused && (
            <>
              <p className="rh-paused__title">Paused</p>
              <p className="rh-paused__hint">Tap anywhere to resume</p>
            </>
          )}
        </div>
      </div>

      {paused && (
        <div className="rh-end">
          <Button variant="danger" full onClick={onFinish}>
            End session
          </Button>
        </div>
      )}
    </main>
  );
}

// ─── Completion screen ───────────────────────────────────────────────────────

interface SessionCompleteProps {
  technique: TechniqueRow | null;
  onJournal: () => void;
  /**
   * Open the technique IN its self-test, every step veiled (`selfTestHref`,
   * plan §2 P1 — never the notes in the clear); no new write path (H-10).
   */
  onGrade: (techniqueId: string) => void;
  onFinish: () => void;
}

function SessionComplete({ technique, onJournal, onGrade, onFinish }: SessionCompleteProps) {
  const cue = technique?.cue?.trim() ?? '';
  return (
    <Screen title={REHEARSE_COPY.doneTitle} pageTitle={REHEARSE_COPY.title}>
      <div className="rh-done">
        <StatRing
          progress={1}
          label=""
          complete
          size={132}
          color="var(--positive)"
          ariaLabel={REHEARSE_COPY.doneTitle}
        />
        {/* Legacy SESSION COMPLETE panel text, verbatim. */}
        <div>
          <p className="rh-done__title">Take a moment. Open your eyes slowly.</p>
          <p className="rh-done__sub">Journal any insights before they fade.</p>
        </div>
        {technique !== null && cue !== '' && (
          <TitledCard title={REHEARSE_COPY.parting} className="rh-cue">
            <p className="rh-cue__text">“{cue}”</p>
            <p className="rh-cue__name">{technique.name}</p>
          </TitledCard>
        )}
      </div>
      <Dock>
        <Button size="lg" full onClick={onJournal}>
          {REHEARSE_COPY.journal}
        </Button>
        <div className="rh-done__more">
          {technique !== null && (
            <Button variant="secondary" full onClick={() => onGrade(technique.id)}>
              {REHEARSE_COPY.grade}
            </Button>
          )}
          <Button variant="ghost" full={technique === null} onClick={onFinish}>
            {REHEARSE_COPY.done}
          </Button>
        </div>
      </Dock>
    </Screen>
  );
}

// ─── Setup / picker screen ───────────────────────────────────────────────────

export default function RehearseScreen() {
  const params = useParams();
  // The router hands the param decoded: it is the id as is (nav.ts).
  const routeId = params.techniqueId;
  const nowIso = useWallClock().toISOString();
  const cards = useDueTechniques({ all: true, now: nowIso }); // every card, most-due first (§7)
  const suggestion = useRehearseSuggestion(nowIso);
  const pettlep = rehearsePettlep.use();

  /** undefined = follow the default; {id: null} = explicit free practice. */
  const [choice, setChoice] = useState<{ id: string | null } | undefined>(undefined);
  /** As last set up on this device. Its own copy: emptied by hand, the list stays empty. */
  const [setup, setSetup] = useState(lastSetup.get);
  const [sound, setSound] = useState(getSoundEnabled);
  const [picking, setPicking] = useState(false);
  const back = useSmartBack('/');
  // The running session, with its technique FROZEN at Start: the live card
  // list drops a technique made a reference page mid-session, and re-deriving
  // it each render would detach the session (its copy, cue and log) from it.
  const [running, setRunning] = useState<{ technique: TechniqueRow | null } | null>(null);

  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    setSoundEnabled(next); // persisted mute preference
  };

  if (cards === undefined || suggestion === undefined) {
    return (
      <Screen title={REHEARSE_COPY.title} back={{ onBack: back }}>
        <Spinner />
      </Screen>
    );
  }

  const defaultId = routeId ?? suggestion?.technique.id ?? null;
  const wantedId = choice === undefined ? defaultId : choice.id;
  const selectedEntry =
    wantedId !== null ? cards.find((entry) => entry.technique.id === wantedId) : undefined;
  const selectedTechnique = selectedEntry?.technique ?? null;

  if (running !== null) {
    return (
      <RehearseSession
        technique={running.technique}
        phaseIndexes={setup.phases}
        quick={setup.quick}
        sound={sound}
        pettlep={pettlep}
        onToggleSound={toggleSound}
        onFinish={() => setRunning(null)}
      />
    );
  }

  const setUp = (change: Partial<SessionSetup>) => {
    const next = { ...setup, ...change };
    setSetup(next);
    lastSetup.set(next);
  };
  const togglePhase = (index: number) =>
    setUp({
      phases: setup.phases.includes(index)
        ? setup.phases.filter((i) => i !== index)
        : [...setup.phases, index].sort((a, b) => a - b),
    });

  return (
    <>
      <RehearseSetup
        chosen={selectedEntry ?? null}
        onPick={() => setPicking(true)}
        quick={setup.quick}
        onQuick={(quick) => setUp({ quick })}
        phases={setup.phases}
        onTogglePhase={togglePhase}
        sound={sound}
        onSound={toggleSound}
        imagery={pettlep}
        onImagery={(on) => rehearsePettlep.set(on)}
        onStart={() => {
          primeAudio(); // user gesture — unlocks WebAudio for the beeps
          setRunning({ technique: selectedTechnique });
        }}
        onBack={back}
      />
      <TechniquePicker
        open={picking}
        onClose={() => setPicking(false)}
        cards={cards}
        chosenId={selectedTechnique?.id ?? null}
        onChoose={(id) => setChoice({ id })}
      />
    </>
  );
}

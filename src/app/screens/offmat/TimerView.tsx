/**
 * Off the mat — the Timer view (SPEC §7 "Off the mat", Timer): the guided
 * timers of the planner on MatMind's own countdown ring (Rehearse's anatomy:
 * a StatRing, `.k-countdown` digits), coloured by segment; the segment, its
 * cue and what comes next; the controls; "Set done" during a circuit set. At
 * the end "Log to my week" stands where Play was. The four programmes, their
 * settings and this week's dose are under it, and step aside while it runs:
 * nothing there can change then.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { localDayKey, weekKey } from '../../../shared/day';
import {
  hrZone,
  lastForce,
  logTarget,
  weekContext,
  weekdayOf,
  weekDoseFor,
  type OffmatData,
  type OffmatProfile,
  type PlannedSession,
} from '../../../shared/offmatWeek';
import { logTimerToWeek } from '../../db/offmat';
import { haptic } from '../../pwa/haptics';
import {
  Icon,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from '../../ui/icons';
import { Button } from '../../ui/kit/Button';
import { SectionLabel } from '../../ui/kit/SectionLabel';
import { StatRing } from '../../ui/kit/StatRing';
import { toast } from '../../ui/kit/Toast';
import { radioKeyTarget } from './OffmatFields';
import { OFFMAT_TIMER_COPY as COPY } from './offmatCopy';
import { cardKey, setCardOpen } from './offmatPrefs';
import { runOffmatWrite } from './offmatWrite';
import {
  FORCE_EXERCISE,
  FORCE_UNIT,
  HIIT_MOVES,
  SESSION_NAME,
  STATUS_REASON,
} from './researchCopy';
import {
  clockText,
  doseChange,
  PRESET_IDS,
  PRESET_KIND,
  TWEAKS,
  type PresetId,
  type Segment,
  type TimerConfigs,
  type TimerDose,
} from './timerEngine';
import type { HeldRun } from './timerRun';
import { onTimerViewPath, timer, timerSound, useTimer, type TimerSnapshot } from './timerStore';

export const PRESET_NAME: Readonly<Record<PresetId, string>> = {
  run: COPY.presetRun,
  hiit: COPY.presetHiit,
  force: COPY.presetForce,
  breath: COPY.presetBreath,
};

/** A tap, felt first: a cue of the timer's own that it sets off takes its place. */
const felt = (act: () => void) => (): void => {
  haptic('tick');
  act();
};

function presetSummary(preset: PresetId, c: TimerConfigs): string {
  if (preset === 'run') {
    return COPY.subRun(
      Math.round(c.run.warm / 60),
      c.run.rounds,
      clockText(c.run.work),
      clockText(c.run.rest),
    );
  }
  if (preset === 'hiit') return COPY.subHiit(c.hiit.blocks, c.hiit.rounds);
  if (preset === 'force') return COPY.subForce(c.force.tours);
  return COPY.subBreath(c.breath.rounds, c.breath.work, c.breath.rest);
}

/** A segment's name, its step and its cue, worded. */
export function segmentWords(
  seg: Segment,
  profile: OffmatProfile,
): { label: string; step: string; cue: string } {
  const l = seg.label;
  switch (l.type) {
    case 'warmup':
      return { label: COPY.warmup, step: '', cue: COPY.warmupCue };
    case 'interval': {
      const zone = hrZone(profile);
      return {
        label: COPY.interval(l.round, l.of),
        step: COPY.intervalStep(l.round, l.of),
        cue: zone === null ? COPY.zoneNoMax : COPY.zone(zone.low, zone.high),
      };
    }
    case 'jog':
      return { label: COPY.jog, step: '', cue: COPY.jogCue };
    case 'move':
      return {
        label: HIIT_MOVES[l.move].name,
        step: COPY.moveStep(l.block, l.round, l.of),
        cue: COPY.allOut(HIIT_MOVES[l.move].how),
      };
    case 'recover':
      return { label: COPY.recover, step: '', cue: COPY.nextUp(HIIT_MOVES[l.next].name) };
    case 'between':
      return { label: COPY.between, step: '', cue: COPY.betweenCue };
    case 'exercise':
      return {
        label: FORCE_EXERCISE[l.exercise].name,
        step: COPY.setStep(l.tour, l.tours, l.index),
        cue: `${l.last === null ? '' : COPY.lastTime(l.last, FORCE_UNIT[l.unit])}${COPY.reserve}`,
      };
    case 'transition':
      return {
        label: COPY.transition,
        step: COPY.setStep(l.tour, l.tours, l.index),
        cue: COPY.nextUp(FORCE_EXERCISE[l.next].name),
      };
    case 'inhale':
    case 'exhale':
      return {
        label: COPY.cycle(l.type === 'inhale' ? COPY.inhale : COPY.exhale, l.cycle, l.of),
        step: '',
        cue: '',
      };
  }
}

/** The notice of a run taken off the board: its Undo gives it back, paused where it was. */
function offerBack(run: HeldRun): void {
  toast(COPY.cleared(PRESET_NAME[run.preset]), {
    key: 'offmat-cleared',
    replace: true,
    actionLabel: COPY.undo,
    onAction: () => {
      // The notice waits while the phone is locked: a whole session may have
      // been done since. That one is offered back in turn.
      const instead = timer.takeUp(run, Date.now());
      if (instead !== null) offerBack(instead);
    },
  });
}

/**
 * What takes the run off the board — "Start again", another programme — is
 * done at once, and can be undone. False when the change was refused.
 */
function clearing(change: () => boolean): boolean {
  const run = timer.hold(Date.now());
  if (!change()) return false;
  // Nothing to miss, or the programme already picked, which changes nothing.
  if (run !== null && timer.getSnapshot().startedAt === null) offerBack(run);
  return true;
}

/** The ring beside the programmes, in px, and the most a session gives it. */
const RING = 280;
const SESSION_RING = 340;

/**
 * The ring of a session: the phone stands on the floor or across the room, so
 * it takes what the page leaves once its words and its controls have their
 * place (31.25 rem: they grow with the text size), never less than it had.
 */
export function sessionRing(page: { width: number; height: number; rem: number }): number {
  const room = Math.min(SESSION_RING, page.width - 32, page.height - 31.25 * page.rem);
  return Math.max(RING, Math.floor(room));
}

function subscribeToPage(run: () => void): () => void {
  window.addEventListener('resize', run);
  return () => window.removeEventListener('resize', run);
}

/** The root's own box: a phone's address bar coming or going leaves it as it is. */
function ringNow(): number {
  const root = document.documentElement;
  const rem = Number.parseFloat(getComputedStyle(root).fontSize);
  return sessionRing({ width: root.clientWidth, height: root.clientHeight, rem });
}

function useRingSize(inSession: boolean): number {
  return useSyncExternalStore(
    subscribeToPage,
    () => (inSession ? ringNow() : RING),
    () => RING,
  );
}

function Board({
  snap,
  profile,
  inSession,
  end,
}: {
  snap: TimerSnapshot;
  profile: OffmatProfile;
  /** The screen's bar names the programme: not twice. */
  inSession: boolean;
  /** What the end offers where Play was ("Log to my week"); null before it. */
  end: ReactNode;
}) {
  const sound = timerSound.use();
  const size = useRingSize(inSession);
  const { view, status } = snap;
  const seg = view.segment;
  const done = status === 'done';
  const words = seg === null ? null : segmentWords(seg, profile);
  const clock = clockText(view.clockSeconds);
  const label = done
    ? COPY.done
    : status === 'ready' && words !== null
      ? COPY.ready(words.label)
      : (words?.label ?? '');
  let next = '';
  if (!done && seg !== null) {
    if (snap.preset === 'force') next = COPY.forceTotal(clockText(view.totalSeconds));
    // A HIIT recover's cue already names the move that follows: once is enough.
    else if (seg.label.type === 'recover') next = '';
    else if (view.next !== null) {
      next = COPY.next(
        segmentWords(view.next, profile).label,
        view.next.manual ? null : clockText(view.next.duration),
      );
    } else next = COPY.lastStep;
  }
  const cue = done ? COPY.total(clockText(view.totalSeconds)) : (words?.cue ?? '');
  // The ring empties as a timed segment runs (filled for a breath in), fills with
  // the circuit's sets; aimed at the end of the current second, swept linearly.
  let progress = view.progress;
  if (seg !== null && !seg.manual && snap.preset !== 'force') {
    const left = status === 'running' ? Math.max(0, view.clockSeconds - 1) : view.clockSeconds;
    const fraction = seg.duration > 0 ? left / seg.duration : 0;
    progress = seg.kind === 'in' ? 1 - fraction : fraction;
  }
  const running = status === 'running';
  // The run's and the HIIT's steps each have a ring of their own: it enters full
  // and only empties, never back up between two steps. The breathing's follows
  // the breath and the circuit's counts its sets: one ring, all along.
  const ownRing = snap.preset === 'run' || snap.preset === 'hiit';
  const now = (): number => Date.now();
  return (
    <section
      className="om-board"
      data-preset={snap.preset}
      data-seg={done ? 'done' : (seg?.kind ?? 'ready')}
      aria-label={PRESET_NAME[snap.preset]}
    >
      <p className="om-board__top">
        {!inSession && <strong>{PRESET_NAME[snap.preset]}</strong>}
        <span className="k-num">{words?.step ?? ''}</span>
      </p>
      <StatRing
        key={ownRing ? snap.index : 'all'}
        size={size}
        stroke={6}
        color="var(--om-seg-color)"
        className={ownRing ? 'om-ring om-ring--step' : 'om-ring'}
        progress={done ? 1 : progress}
        complete={done}
        label={
          <span className="k-countdown om-clock" data-final={view.finalStretch || undefined}>
            {clock}
          </span>
        }
        labelClassName="om-ringlabel"
        sublabel={status === 'paused' ? COPY.pausedInRing : undefined}
        ariaLabel={
          done
            ? COPY.done
            : seg?.manual === true
              ? COPY.clockUp(clock, words?.label ?? '')
              : COPY.clockLeft(clock, words?.label ?? '')
        }
      />
      <p className="om-board__label" aria-live="polite">
        {label}
      </p>
      <div className="om-board__words">
        <p className="om-board__cue">{cue}</p>
        <p className="om-board__next k-num">{next}</p>
      </div>
      {snap.preset === 'force' && !done && (seg?.manual === true || status !== 'ready') && (
        // Kept in the page through each transition (aria-disabled there), so
        // a keyboard or screen-reader user keeps their place (review s4).
        <Button
          full
          size="lg"
          ariaDisabled={seg?.manual !== true}
          onClick={() => timer.setDone(now())}
        >
          {COPY.setDone}
        </Button>
      )}
      {end}
      <div className="om-controls">
        <button
          type="button"
          className="k-iconbtn"
          aria-label={COPY.back}
          onClick={felt(() => timer.back(now()))}
        >
          <Icon icon={SkipBack} size={24} />
        </button>
        <button
          type="button"
          className="k-iconbtn"
          aria-label={COPY.reset}
          onClick={felt(() => {
            clearing(() => {
              timer.reset(now());
              return true;
            });
          })}
        >
          <Icon icon={RotateCcw} size={24} />
        </button>
        {!done && (
          <>
            <button
              type="button"
              className={seg?.manual === true ? 'om-play om-play--outline' : 'om-play'}
              aria-label={running ? COPY.pause : status === 'paused' ? COPY.resume : COPY.start}
              onClick={felt(() => timer.toggle(now()))}
            >
              <Icon icon={running ? Pause : Play} size={32} />
            </button>
            <button
              type="button"
              className="k-iconbtn"
              aria-label={COPY.skip}
              onClick={felt(() => timer.skip(now()))}
            >
              <Icon icon={SkipForward} size={24} />
            </button>
          </>
        )}
        <button
          type="button"
          className="k-iconbtn"
          aria-label={sound ? COPY.mute : COPY.unmute}
          onClick={felt(() => timer.soundChanged(!sound, now()))}
        >
          <Icon icon={sound ? Volume2 : VolumeX} size={24} />
        </button>
      </div>
    </section>
  );
}

function doseLine(
  snap: TimerSnapshot,
  data: OffmatData,
  todayKey: string,
): {
  text: string;
  dose: TimerDose | null;
} | null {
  const kind = PRESET_KIND[snap.preset];
  if (kind === null) return null;
  const ctx = weekContext(data, weekKey(todayKey));
  const found = weekDoseFor(ctx, kind);
  if ('off' in found) {
    return {
      text: COPY.doseOff(found.reason === null ? '' : STATUS_REASON[found.reason].toLowerCase()),
      dose: null,
    };
  }
  const s: PlannedSession = found.session;
  const what =
    kind === 'run'
      ? COPY.doseRun(s.dose.rounds)
      : kind === 'hiit'
        ? COPY.doseHiit(s.dose.blocks)
        : COPY.doseForce(s.dose.tours);
  const note = s.status === 'light' ? COPY.doseLight : s.status === 'short' ? COPY.doseShort : '';
  return { text: COPY.dose(what, note), dose: s.dose };
}

const TWEAK_LABEL: Readonly<Record<PresetId, Readonly<Record<string, string>>>> = {
  run: {
    rounds: COPY.tweakRounds,
    work: COPY.tweakWork,
    rest: COPY.tweakRest,
    warm: COPY.tweakWarm,
  },
  hiit: { rounds: COPY.tweakHiitRounds, blocks: COPY.tweakBlocks, between: COPY.tweakBetween },
  force: { tours: COPY.tweakTours, trans: COPY.tweakTrans },
  breath: { rounds: COPY.tweakCycles, work: COPY.tweakInhale, rest: COPY.tweakExhale },
};

function Settings({
  snap,
  data,
  todayKey,
}: {
  snap: TimerSnapshot;
  data: OffmatData;
  todayKey: string;
}) {
  const now = (): number => Date.now();
  /** A session under way (running or paused) keeps its settings: "Start again" first. */
  const locked = snap.status === 'running' || snap.status === 'paused';
  const dose = doseLine(snap, data, todayKey);
  const change =
    dose === null || dose.dose === null ? null : doseChange(snap.configs, snap.preset, dose.dose);
  const values = snap.configs[snap.preset] as unknown as Readonly<Record<string, number>>;
  const help =
    snap.preset === 'force'
      ? COPY.helpForce
      : snap.preset === 'breath'
        ? COPY.helpBreath
        : COPY.helpTimed;
  return (
    <section className="k-card om-card" aria-labelledby="om-tweaks-title">
      <h2 className="om-card__title" id="om-tweaks-title">
        {COPY.settingsTitle}
      </h2>
      {dose !== null && (
        <div className="om-dose">
          <p>{dose.text}</p>
          {change !== null && dose.dose !== null && (
            <Button
              variant="ghost"
              onClick={() => {
                if (!timer.applyDose(dose.dose ?? { rounds: 4, blocks: 2, tours: 3 }, now())) {
                  toast(COPY.lockedTweak);
                }
              }}
            >
              {COPY.apply}
            </Button>
          )}
        </div>
      )}
      <div className="om-tweaks">
        {TWEAKS[snap.preset].map((tweak) => {
          const label = TWEAK_LABEL[snap.preset][tweak.key] ?? tweak.key;
          const value = values[tweak.key] ?? tweak.min;
          const shown =
            tweak.unit === 'seconds'
              ? value < 60
                ? `${value} s`
                : clockText(value)
              : String(value);
          const atMin = value <= tweak.min;
          const atMax = value >= tweak.max;
          // At a bound, or locked: aria-disabled — it keeps its focus (review s4).
          const move = (steps: number): void => {
            if ((steps < 0 && atMin) || (steps > 0 && atMax)) return;
            haptic('tick');
            if (!timer.tweak(tweak.key, steps, now())) toast(COPY.lockedTweak);
          };
          return (
            <div key={tweak.key} className="om-stepper">
              <span className="om-stepper__label">{label}</span>
              <span className="om-stepper__row">
                <button
                  type="button"
                  className="k-iconbtn"
                  aria-label={COPY.tweakFewer(label)}
                  aria-disabled={atMin || locked || undefined}
                  onClick={() => move(-1)}
                >
                  <Icon icon={Minus} size={20} />
                </button>
                <output className="om-stepper__value k-num" aria-live="polite">
                  {shown}
                </output>
                <button
                  type="button"
                  className="k-iconbtn"
                  aria-label={COPY.tweakMore(label)}
                  aria-disabled={atMax || locked || undefined}
                  onClick={() => move(1)}
                >
                  <Icon icon={Plus} size={20} />
                </button>
              </span>
            </div>
          );
        })}
      </div>
      <p className="om-card__hint">{help}</p>
    </section>
  );
}

export interface TimerViewProps {
  data: OffmatData;
  /** The screen is in session mode: its bar names the programme. */
  inSession?: boolean;
  todayKey: string;
  /** After "Log to my week": show the week it was filed in, on the session's log. */
  onLogged: (session: PlannedSession['session']['id'], monday: string) => void;
}

/**
 * Where "Log to my week" files a run (review of section 4): the session a
 * card started it for, in THAT card's week — done on the day the run
 * started when that day is in the week, else on its planned day —; else the
 * first session of its kind not done in the week the run started, on that
 * day.
 */
export function logPlace(
  data: OffmatData,
  kind: PlannedSession['session']['kind'],
  target: TimerSnapshot['target'],
  startedOn: string,
): { monday: string; session: PlannedSession; weekday: number } | null {
  if (target !== null) {
    const ctx = weekContext(data, target.monday);
    const s = ctx.sessions.find((x) => x.session.id === target.session);
    if (s !== undefined && s.session.kind === kind && !s.done) {
      const inWeek = weekKey(startedOn) === target.monday;
      return { monday: target.monday, session: s, weekday: inWeek ? weekdayOf(startedOn) : s.day };
    }
  }
  const monday = weekKey(startedOn);
  const s = logTarget(weekContext(data, monday), kind, null);
  return s === null ? null : { monday, session: s, weekday: weekdayOf(startedOn) };
}

/** The wall clock, read in handlers only (never during a render). */
function clockNow(): number {
  return Date.now();
}

export function TimerView({ data, inSession = false, todayKey, onLogged }: TimerViewProps) {
  const snap = useTimer();
  const now = clockNow;
  const kind = PRESET_KIND[snap.preset];
  const [saving, setSaving] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const presetButtons = useRef<(HTMLButtonElement | null)[]>([]);
  /**
   * Focus was last on a control of the board, and has not moved to one outside it.
   * A control the run removes ("Set done", Pause, "Next step" at the end, "Breathe
   * again" once pressed) hands focus on to what replaces it (review 2026-12-17).
   */
  const boardFocus = useRef(false);
  const boardRef = useRef<HTMLDivElement>(null);
  /**
   * The last control focused on the page: one the run's end removed outside
   * the board — the session bar's cross, as a breathing ends — left focus on
   * the page, and hands it on too (review 2026-12-17).
   */
  const lastFocus = useRef<{ isConnected: boolean } | null>(null);
  useEffect(() => {
    const note = (event: Event): void => {
      const target = event.target as { isConnected?: unknown } | null;
      lastFocus.current =
        target !== null && typeof target.isConnected === 'boolean'
          ? (target as { isConnected: boolean })
          : null;
    };
    document.addEventListener('focusin', note);
    return () => document.removeEventListener('focusin', note);
  }, []);
  /** A log landing once the view is gone sends nobody back to the week (review s5). */
  const mounted = useRef(false);
  /** Shown before: this view comes back from a hide (a sign-in, StrictMode), it is not a new one. */
  const shownBefore = useRef(false);
  // Before the paint: a new view after a hidden one went never shows the
  // session it no longer is.
  useLayoutEffect(() => {
    mounted.current = true;
    timer.showBoard(!shownBefore.current, Date.now());
    shownBefore.current = true;
    return () => {
      mounted.current = false;
      // Left with the run's end on the board: it is a session no more. A
      // sign-in over the board, or StrictMode's remount, cleans this up too,
      // but leaves the address on the timer: not a leave yet (review 2026-12-17).
      if (onTimerViewPath()) timer.hideBoard();
      else timer.leaveEnd(Date.now());
    };
  }, []);

  // The circuit recalls "Last time" whichever way it was picked (review s4).
  useEffect(() => {
    timer.setLastForce(lastForce(data, weekKey(todayKey)), Date.now());
  }, [data, todayKey]);

  useEffect(() => {
    const active = document.activeElement;
    const dropped =
      (active === null || active === document.body) &&
      lastFocus.current !== null &&
      !lastFocus.current.isConnected;
    if (!boardFocus.current && !dropped) return;
    // Still on a control of the board (Back, Reset, the sound): it stays there.
    if (active !== null && boardRef.current?.contains(active) === true) return;
    const next =
      snap.status === 'done'
        ? endRef.current?.querySelector('button')
        : boardRef.current?.querySelector<HTMLButtonElement>('.om-play');
    next?.focus();
  }, [snap.status]);

  const logToWeek = (): void => {
    if (kind === null || snap.logged || saving) return;
    const startedOn = snap.startedAt === null ? todayKey : localDayKey(new Date(snap.startedAt));
    const place = logPlace(data, kind, snap.target, startedOn);
    if (place === null) {
      toast(COPY.allTicked);
      return;
    }
    const id = place.session.session.id;
    const run = snap.startedAt;
    setSaving(true);
    runOffmatWrite(
      logTimerToWeek(
        place.monday,
        id,
        place.weekday,
        place.session.session.defaultRpe,
        kind === 'hiit'
          ? { rounds: snap.configs.hiit.rounds, blocks: snap.configs.hiit.blocks }
          : null,
      )
        .then(() => {
          // Only once it is in the week (a failed write toasts and keeps the button).
          setCardOpen(cardKey(place.monday, id), true);
          toast(COPY.ticked(SESSION_NAME[id]));
          // That run only, and the week shown only while its board still is
          // (not after Play or "Start again", not once the view is gone).
          if (timer.markLogged(now(), run) && mounted.current) onLogged(id, place.monday);
        })
        .finally(() => setSaving(false)),
    );
  };

  /** The breathing has no session to log: it starts again. */
  const end =
    snap.status !== 'done' ? null : (
      <div className="om-board__end" ref={endRef}>
        {kind === null ? (
          <Button full size="lg" onClick={() => timer.toggle(now())}>
            {COPY.startAgain}
          </Button>
        ) : (
          <>
            <Button full size="lg" disabled={snap.logged} loading={saving} onClick={logToWeek}>
              {snap.logged ? COPY.logged : COPY.logToWeek}
            </Button>
            <p className="om-card__hint">{COPY.logHint}</p>
          </>
        )}
      </div>
    );

  return (
    <div className="om-timer">
      <div
        ref={boardRef}
        onFocus={() => {
          boardFocus.current = true;
        }}
        onBlur={(e) => {
          // Only a move to another control: one the run removed leaves focus on the page.
          const next = e.relatedTarget;
          if (next !== null && !e.currentTarget.contains(next)) boardFocus.current = false;
        }}
      >
        <Board snap={snap} profile={data.profile} inSession={inSession} end={end} />
      </div>
      {snap.status !== 'running' && (
        <>
          <section className="om-presets-wrap" aria-labelledby="om-presets-title">
            <SectionLabel as="h2" id="om-presets-title">
              {COPY.presetsTitle}
            </SectionLabel>
            <div
              className="om-presets"
              role="radiogroup"
              aria-labelledby="om-presets-title"
              onKeyDown={(e) => {
                // APG radio group: the arrows (and Home / End) move and pick.
                const next = radioKeyTarget(e, PRESET_IDS.indexOf(snap.preset), PRESET_IDS.length);
                const id = next === null ? undefined : PRESET_IDS[next];
                if (next === null || id === undefined) return;
                e.preventDefault();
                if (!clearing(() => timer.selectPreset(id, now()))) {
                  toast(COPY.pauseToSwitch);
                  return;
                }
                presetButtons.current[next]?.focus();
              }}
            >
              {PRESET_IDS.map((id, i) => (
                <button
                  key={id}
                  ref={(el) => {
                    presetButtons.current[i] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={snap.preset === id}
                  tabIndex={snap.preset === id ? 0 : -1}
                  className={snap.preset === id ? 'om-preset is-on' : 'om-preset'}
                  onClick={felt(() => {
                    if (!clearing(() => timer.selectPreset(id, now()))) toast(COPY.pauseToSwitch);
                  })}
                >
                  <span className="om-preset__name">{PRESET_NAME[id]}</span>
                  <span className="om-preset__sub k-num">{presetSummary(id, snap.configs)}</span>
                </button>
              ))}
            </div>
          </section>
          <Settings snap={snap} data={data} todayKey={todayKey} />
        </>
      )}
    </div>
  );
}

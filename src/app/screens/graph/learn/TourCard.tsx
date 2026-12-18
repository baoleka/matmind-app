/**
 * Flow rehearsal step card (Phase 2 spec §3.8, REQ-tour-3..10/-21) — it
 * replaces Phase 1's ChainPlayerOverlay (P2-T7 deletes that and mounts this).
 *
 * A non-modal kit Sheet, `snaps ['peek','half']`, not dismissible, opening
 * at half, with a custom header — CONTROLLED (`snap`): the card keeps its
 * detent itself (reset to half for every new tour) unless the screen passes
 * `detent` / `onDetentChange` to own it (e.g. to feed the camera's free
 * rect). Never keyed per detent: a remount would drop the drag state and
 * replay the enter.
 *
 * - Header: "Step i / n · <you-are-here>" (a polite live region) and ×
 *   (`tour/exit` — the reducer decides between a silent cancel and "Log
 *   anyway"). At PEEK the header is all there is (REQ-tour-21): it then
 *   carries the step's action as a compact primary (Reveal / Next), so the
 *   map keeps its height and the tour still advances.
 * - Ask body: "**What comes next from <here>?**", the technique's When as
 *   the hint and a 48 px **Reveal**. The step technique's name is NOT here.
 * - Shown body: the name, its When and Cue, "→ <next>" / "Dead end",
 *   ▶ Video (opens the technique sheet — the reducer pauses pacing while it
 *   is open), optional **Got it / Missed** marks for the summary's grading
 *   (`tour/mark`), and **Next ›** — "Finish ✓" on the last step with loop off.
 * - Control row (48 px): ‹ (previous step) · ▶ Auto · 4 s · ⟲ Loop · Finish (only while
 *   looping: a loop never ends by itself). A long press on Auto swaps the
 *   row for the 2–10 s stepper (− · N s per step · + · Done), so the card
 *   keeps its height.
 *
 * Keyboard / screen reader: the body keeps ONE element per slot across the
 * ask → shown swap — the primary (Reveal → Next, the same button, keyed) and
 * the control row stay mounted, so a focused Reveal or ▶ Auto keeps focus
 * through a reveal, a next or an auto-paced tick; only the text above them
 * changes. The header's live line adds the step's name once it is shown
 * (visually hidden — the body shows it), so a reveal is spoken.
 *
 * Exactly one filled button at a time — the body's primary
 * at half, the header's compact primary at peek. The rehearsal logs only
 * through the reducer (`recordRehearsal('chain', …)` on finish, ≥ 1 step
 * revealed, paused time excluded); nothing here writes. Escape is the
 * graph's (peel → `tour/exit`), and the graph owns history (no historyKey).
 */
import { Fragment, useCallback, useState } from 'react';
import { Cue } from '../../../ui/kit/Cue';
import type { SheetSnap } from '../../../ui/kit/Sheet';
import { Sheet } from '../../../ui/kit/Sheet';
import { Situation } from '../../../ui/kit/Situation';
import { Button } from '../../../ui/kit/Button';
import { IconButton } from '../../../ui/kit/IconButton';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Icon,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Video,
  X,
} from '../../../ui/icons';
import type { GraphView } from '../graphData';
import type { GraphAction, GraphUi, TourUi } from '../graphStore';
import { useLongPress } from '../nodes/useLongPress';
import { nameOf } from '../store/helpers';
import { useDispatch, useGraphUi } from '../useGraphStore';
import { TOUR } from './tourClock';
import '../graph-learn.css';

/** The detents the step card rests at. */
export type TourDetent = 'peek' | 'half';
export const TOUR_SNAPS: readonly TourDetent[] = ['peek', 'half'];

const isTourDetent = (s: SheetSnap): s is TourDetent => s === 'peek' || s === 'half';

export interface TourCardModel {
  /** 1-based step number. */
  number: number;
  total: number;
  /** "You are here": the step's position. */
  here: string;
  phase: 'ask' | 'shown';
  techId: string;
  /** The step technique's name (rendered only once shown). */
  name: string;
  trigger: string | null;
  cue: string | null;
  hasVideo: boolean;
  /** Where the technique leads; null = dead end. */
  next: string | null;
  mark: 'hit' | 'miss' | null;
  /** What the step's main action does. */
  primary: 'reveal' | 'next' | 'finish';
  canPrev: boolean;
  auto: boolean;
  seconds: number;
  loop: boolean;
  /** Pacing held by the video sheet or a hidden tab. */
  paused: boolean;
}

const present = (text: string | null | undefined): string | null =>
  text === null || text === undefined || text.trim() === '' ? null : text;

/** The card for the running tour, or null (no tour, or its summary is up). */
export function tourCardModel(
  s: Pick<GraphUi, 'tour' | 'chain'>,
  view: GraphView,
): TourCardModel | null {
  const tour = s.tour;
  const step = s.chain.steps[s.chain.index];
  if (tour === null || tour.summary || step === undefined) return null;
  const info = view.nodes.get(step.tech);
  const last = s.chain.index >= s.chain.steps.length - 1;
  const here = step.pos ?? s.chain.startId;
  return {
    number: s.chain.index + 1,
    total: s.chain.steps.length,
    here: here === null ? '' : nameOf(view, here),
    phase: tour.phase,
    techId: step.tech,
    name: nameOf(view, step.tech),
    trigger: present(info?.trigger),
    cue: present(info?.cue),
    hasVideo: info?.hasVideo ?? false,
    next: step.next === null ? null : nameOf(view, step.next),
    mark: tour.marks.get(step.tech) ?? null,
    primary: tour.phase === 'ask' ? 'reveal' : last && !tour.loop ? 'finish' : 'next',
    canPrev: s.chain.index > 0,
    auto: tour.pacing.auto,
    seconds: tour.pacing.seconds,
    loop: tour.loop,
    paused: [...tour.paused].some((by) => by !== 'summary'),
  };
}

const PRIMARY_LABEL = { reveal: 'Reveal', next: 'Next', finish: 'Finish' } as const;

/** The step's one action: in the header at peek, in the body at half. */
function Primary({
  card: { primary },
  actions,
  full,
}: {
  card: Pick<TourCardModel, 'primary'>;
  actions: Pick<TourCardActions, 'onReveal' | 'onNext'>;
  full?: boolean;
}) {
  return (
    <Button full={full} onClick={primary === 'reveal' ? actions.onReveal : actions.onNext}>
      {PRIMARY_LABEL[primary]}
      {primary === 'next' && <Icon icon={ChevronRight} size={16} />}
      {primary === 'finish' && <Icon icon={Check} size={16} />}
    </Button>
  );
}

export interface TourCardActions {
  onReveal(): void;
  onNext(): void;
  onPrev(): void;
  onExit(): void;
  onMark(hit: boolean): void;
  onAuto(): void;
  onSeconds(seconds: number): void;
  onLoop(): void;
  onFinish(): void;
  onVideo(techId: string): void;
  /** Long press on Auto: show / hide the seconds stepper. */
  onStepper(open: boolean): void;
}

export interface TourCardHeaderProps {
  card: TourCardModel;
  detent: TourDetent;
  actions: Pick<TourCardActions, 'onReveal' | 'onNext' | 'onExit'>;
}

/** The header row (the whole card at peek) — hook-free, server-renderable. */
export function TourCardHeader({ card, detent, actions }: TourCardHeaderProps) {
  return (
    <div className="g-tour-head">
      <p className="g-tour-step" aria-live="polite" aria-atomic="true">
        <span className="g-tour-count">
          Step {card.number} / {card.total}
        </span>
        {card.here !== '' && <span className="g-tour-here"> · {card.here}</span>}
        {card.phase === 'shown' && <span className="g-tour-said"> · {card.name}</span>}
        {card.paused && <span className="g-tour-paused"> · Paused</span>}
      </p>
      {detent === 'peek' && <Primary card={card} actions={actions} />}
      <IconButton icon={X} label="Exit rehearsal" onClick={actions.onExit} />
    </div>
  );
}

export interface TourPacingButtonProps {
  auto: boolean;
  seconds: number;
  onToggle(): void;
  onLong(): void;
}

/** ▶ Auto · N s — a tap toggles auto pacing, a long press opens the seconds stepper. */
export function TourPacingButton({ auto, seconds, onToggle, onLong }: TourPacingButtonProps) {
  const press = useLongPress({ onLongPress: onLong });
  const { onClick: swallowAfterPress } = press;
  return (
    <button
      type="button"
      className="g-tour-ctl g-tour-auto"
      aria-pressed={auto}
      onPointerDown={press.onPointerDown}
      onPointerMove={press.onPointerMove}
      onPointerUp={press.onPointerUp}
      onPointerCancel={press.onPointerCancel}
      onPointerLeave={press.onPointerLeave}
      onContextMenu={press.onContextMenu}
      onClick={(event) => {
        swallowAfterPress(event);
        if (event.defaultPrevented) return;
        onToggle();
      }}
    >
      <Icon icon={Play} size={16} />
      <span>Auto · {seconds} s</span>
    </button>
  );
}

export interface TourCardBodyProps {
  card: TourCardModel;
  /** The 2–10 s stepper is open. */
  stepper: boolean;
  actions: TourCardActions;
}

/**
 * The card body (half) — hook-free, server-renderable. Three keyed slots in
 * both phases — the step text (ask / shown), the action row (marks while
 * shown + the primary), the control row — so the primary and the controls
 * are the SAME elements before and after a reveal (see the module doc).
 */
export function TourCardBody({ card, stepper, actions }: TourCardBodyProps) {
  // The seconds stepper takes the control row's place while open, so the
  // card never grows past the half detent (it has no full detent to scroll).
  const controls = stepper ? (
    <div key="stepper" className="g-tour-stepper" role="group" aria-label="Seconds per step">
      <button
        type="button"
        className="g-tour-ctl"
        aria-label="Faster: one second less per step"
        disabled={card.seconds <= TOUR.pacingMin}
        onClick={() => actions.onSeconds(card.seconds - 1)}
      >
        <Icon icon={Minus} size={16} />
      </button>
      <span className="g-tour-seconds" aria-live="polite">
        {card.seconds} s<span className="g-tour-per"> per step</span>
      </span>
      <button
        type="button"
        className="g-tour-ctl"
        aria-label="Slower: one second more per step"
        disabled={card.seconds >= TOUR.pacingMax}
        onClick={() => actions.onSeconds(card.seconds + 1)}
      >
        <Icon icon={Plus} size={16} />
      </button>
      <button type="button" className="g-tour-ctl" onClick={() => actions.onStepper(false)}>
        <Icon icon={Check} size={16} />
        <span>Done</span>
      </button>
    </div>
  ) : (
    <div key="controls" className="g-tour-controls" role="group" aria-label="Rehearsal controls">
      <button
        type="button"
        className="g-tour-ctl g-tour-prev"
        aria-label="Previous step"
        disabled={!card.canPrev}
        onClick={actions.onPrev}
      >
        <Icon icon={ChevronLeft} size={20} />
      </button>
      <TourPacingButton
        auto={card.auto}
        seconds={card.seconds}
        onToggle={actions.onAuto}
        onLong={() => actions.onStepper(true)}
      />
      <button
        type="button"
        className="g-tour-ctl"
        aria-pressed={card.loop}
        onClick={actions.onLoop}
      >
        <Icon icon={RotateCcw} size={16} />
        <span>Loop</span>
      </button>
      {card.loop && (
        <button type="button" className="g-tour-ctl" onClick={actions.onFinish}>
          Finish
        </button>
      )}
    </div>
  );

  const mark = (hit: boolean) => (
    <button
      type="button"
      className="g-tour-mark"
      data-mark={hit ? 'hit' : 'miss'}
      aria-pressed={card.mark === (hit ? 'hit' : 'miss')}
      onClick={() => actions.onMark(hit)}
    >
      {hit ? 'Got it' : 'Missed'}
    </button>
  );

  const text =
    card.phase === 'ask' ? (
      <Fragment key="ask">
        <p className="g-tour-ask">
          <strong>What comes next from {card.here}?</strong>
        </p>
        {card.trigger !== null && <Situation>{card.trigger}</Situation>}
      </Fragment>
    ) : (
      <Fragment key="shown">
        <p className="g-tour-name">{card.name}</p>
        {card.trigger !== null && <Situation>{card.trigger}</Situation>}
        {card.cue !== null && <Cue>{card.cue}</Cue>}
        <div className="g-tour-where">
          <p className="g-tour-line g-tour-next">
            {card.next === null ? (
              'Dead end'
            ) : (
              <>
                <Icon icon={ArrowRight} size={16} label="Leads to" />
                {card.next}
              </>
            )}
          </p>
          {card.hasVideo && (
            <button
              type="button"
              className="g-tour-video"
              onClick={() => actions.onVideo(card.techId)}
            >
              <Icon icon={Video} size={16} />
              <span>Video</span>
            </button>
          )}
        </div>
      </Fragment>
    );

  return (
    <div className="g-tour-body" data-phase={card.phase}>
      <div key="says" className="g-tour-says">
        {text}
      </div>
      {/* Marks and the step's action share a row: at half the body must fit
          ~250 px on a small phone (the card has no full detent). The row
          stands at the card's bottom, whatever the step says above it, so the
          next tap is always where the last one was. */}
      <div key="acts" className="g-tour-acts">
        {card.phase === 'shown' && (
          <div className="g-tour-marks" role="group" aria-label="Did you recall it?">
            {mark(true)}
            {mark(false)}
          </div>
        )}
        <Primary card={card} actions={actions} full />
      </div>
      {controls}
    </div>
  );
}

/**
 * The card's actions: every step control is a `tour/*` action; the video
 * opener defaults to `navigate` (the reducer opens the technique sheet and
 * pauses pacing while it is open); the stepper is the card's own state.
 */
export function tourCardActions(
  dispatch: (a: GraphAction) => void,
  tour: Pick<TourUi, 'pacing' | 'loop'> | null,
  onStepper: (open: boolean) => void,
  onVideo?: (techId: string) => void,
): TourCardActions {
  return {
    onReveal: () => dispatch({ type: 'tour/reveal' }),
    onNext: () => dispatch({ type: 'tour/next' }),
    onPrev: () => dispatch({ type: 'tour/prev' }),
    onExit: () => dispatch({ type: 'tour/exit' }),
    onMark: (hit) => dispatch({ type: 'tour/mark', hit }),
    onAuto: () => dispatch({ type: 'tour/pacing', auto: !(tour?.pacing.auto ?? false) }),
    onSeconds: (seconds) => dispatch({ type: 'tour/pacing', seconds }),
    onLoop: () => dispatch({ type: 'tour/loop', on: !(tour?.loop ?? false) }),
    onFinish: () => dispatch({ type: 'tour/finish' }),
    onVideo: onVideo ?? ((techId) => dispatch({ type: 'navigate', id: techId })),
    onStepper,
  };
}

const selectTour = (s: GraphUi): GraphUi['tour'] => s.tour;
const selectChain = (s: GraphUi): GraphUi['chain'] => s.chain;

export interface TourCardProps {
  view: GraphView;
  /** Px of fixed chrome under the sheet (the tab bar), as GraphScreen measures it. */
  bottomInset?: number;
  /** Controlled detent; omit to let the card keep its own (half at every new tour). */
  detent?: TourDetent;
  /** The detent the learner asks for (drag, grip, keys). */
  onDetentChange?(detent: TourDetent): void;
  /**
   * ▶ Video: open the technique's sheet (on its Video tab, once P2-T7 threads
   * `initialTab`). Default: `navigate` — the reducer opens the sheet and
   * pauses pacing ('video') until it closes.
   */
  onVideo?(techId: string): void;
}

export function TourCard({
  view,
  bottomInset = 0,
  detent,
  onDetentChange,
  onVideo,
}: TourCardProps) {
  const dispatch = useDispatch();
  const tour = useGraphUi(selectTour);
  const chain = useGraphUi(selectChain);
  // Per-tour local state (React's "adjust state on prop change" pattern): a
  // new tour opens at half with the stepper closed.
  const [local, setLocal] = useState<{ key: number; detent: TourDetent; stepper: boolean }>({
    key: chain.startedAtMs,
    detent: 'half',
    stepper: false,
  });
  if (local.key !== chain.startedAtMs) {
    setLocal({ key: chain.startedAtMs, detent: 'half', stepper: false });
  }
  const shown: TourDetent = detent ?? local.detent;

  const onSnapChange = useCallback(
    (snap: SheetSnap) => {
      if (!isTourDetent(snap)) return;
      setLocal((l) => ({ ...l, detent: snap }));
      onDetentChange?.(snap);
    },
    [onDetentChange],
  );

  const card = tourCardModel({ tour, chain }, view);
  const actions = tourCardActions(
    dispatch,
    tour,
    (open) => setLocal((l) => ({ ...l, stepper: open })),
    onVideo,
  );

  return (
    <Sheet
      open={card !== null}
      onClose={() => {
        // Not dismissible, no historyKey, custom header: only Escape can land
        // here, and the graph's peel owns Escape (→ tour/exit).
      }}
      title="Chain rehearsal"
      modal={false}
      snaps={TOUR_SNAPS}
      dismissible={false}
      initialSnap="half"
      snap={shown}
      onSnapChange={onSnapChange}
      bottomInset={bottomInset}
      header={
        card === null ? undefined : <TourCardHeader card={card} detent={shown} actions={actions} />
      }
    >
      {card !== null && shown !== 'peek' && (
        <TourCardBody card={card} stepper={local.stepper} actions={actions} />
      )}
    </Sheet>
  );
}

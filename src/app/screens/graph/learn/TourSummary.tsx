/**
 * Chain complete (Phase 2 spec §3.8, REQ-tour-12..14): the non-modal Sheet
 * (half) a finished tour opens — "Chain complete · n steps · m:ss", one row
 * per step with editable **Got it / Missed** chips (`tour/mark {hit,
 * index}`), **Grade what you recalled (N)** and **Done**. "Ended at a dead
 * end" when a branch truncated the route.
 *
 * The clock is the honest one (L5): the tour is paused ('summary') since it
 * finished, so `tourDurationS(pausedAtMs, startedAtMs, pausedMs)` is the
 * very duration the reducer logged — paused time never counts. The
 * rehearsal itself was logged by the reducer on finish (≥ 1 step revealed);
 * this sheet writes nothing directly.
 *
 * Grading: the button (the sheet's one filled button) dispatches
 * `tour/gradeMarked`; the reducer writes each marked step through
 * `recordReview` in step order (Got it → 4, Missed → 1) and reports
 * progress, shown here as "Grading 3 / 5" in a polite live region; the
 * final toast ("Graded N: M advanced") is the reducer's. Chips lock while
 * a batch is in flight. A step never revealed gets no chip and no name —
 * the learner never attempted it (and recall mode may still hide it).
 *
 * Done / a drag-down / Escape (the graph's peel) → `tour/closeSummary`; a
 * batch still in flight goes on and its final toast is still given.
 */
import { Button } from '../../../ui/kit/Button';
import { Sheet } from '../../../ui/kit/Sheet';
import type { GraphView } from '../graphData';
import type { GraphAction, GraphUi, TourUi } from '../graphStore';
import { nameOf } from '../store/helpers';
import { useDispatch, useGraphUi } from '../useGraphStore';
import { gradedCount, tourDurationS } from './tourClock';
import '../graph-learn.css';

export interface TourSummaryStep {
  index: number;
  tech: string;
  /** Null for a step never revealed. */
  name: string | null;
  revealed: boolean;
  mark: 'hit' | 'miss' | null;
}

export interface TourSummaryModel {
  total: number;
  /** "m:ss". */
  duration: string;
  truncated: boolean;
  steps: TourSummaryStep[];
  /** Marked steps = what "Grade what you recalled" writes. */
  marked: number;
  grading: TourUi['grading'];
}

/** Seconds → "m:ss". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The summary of a finished tour, or null (no tour, or still playing). */
export function tourSummaryModel(
  s: Pick<GraphUi, 'tour' | 'chain'>,
  view: GraphView,
): TourSummaryModel | null {
  const tour = s.tour;
  if (tour === null || !tour.summary) return null;
  const endMs = tour.pausedAtMs ?? s.chain.startedAtMs;
  return {
    total: s.chain.steps.length,
    duration: formatDuration(tourDurationS(endMs, s.chain.startedAtMs, tour.pausedMs)),
    truncated: tour.truncated,
    steps: s.chain.steps.map((step, index) => {
      const revealed = tour.revealedIdx.has(index);
      return {
        index,
        tech: step.tech,
        name: revealed ? nameOf(view, step.tech) : null,
        revealed,
        mark: revealed ? (tour.marks.get(step.tech) ?? null) : null,
      };
    }),
    marked: tour.marks.size,
    grading: tour.grading,
  };
}

export interface TourSummaryBodyProps {
  summary: TourSummaryModel;
  onMark(index: number, hit: boolean): void;
  onGrade(): void;
  onDone(): void;
}

/** The summary — hook-free, server-renderable. */
export function TourSummaryBody({ summary, onMark, onGrade, onDone }: TourSummaryBodyProps) {
  const grading = summary.grading;
  const locked = grading !== null;
  const steps = summary.total === 1 ? '1 step' : `${summary.total} steps`;
  let progress = '';
  if (grading !== null) {
    progress =
      grading.done < grading.total
        ? `Grading ${grading.done} / ${grading.total}`
        : `Graded ${gradedCount(grading)} / ${grading.total}`;
  }
  return (
    <div className="g-summary g-tour-summary">
      <p className="g-summary-title">
        <strong>Chain complete</strong> · {steps} · {summary.duration}
      </p>
      {summary.truncated && <p className="g-summary-note">Ended at a dead end.</p>}
      <ol className="g-summary-list">
        {summary.steps.map((step) => (
          <li key={`${step.index}-${step.tech}`} className="g-summary-row">
            <span className="g-summary-name">
              {step.name ?? `Step ${step.index + 1}: not revealed`}
            </span>
            {step.revealed && (
              <span
                className="g-summary-chips"
                role="group"
                aria-label={`${step.name ?? ''}: recalled?`}
              >
                <button
                  type="button"
                  className="g-summary-chip"
                  data-mark="hit"
                  aria-pressed={step.mark === 'hit'}
                  disabled={locked}
                  onClick={() => onMark(step.index, true)}
                >
                  Got it
                </button>
                <button
                  type="button"
                  className="g-summary-chip"
                  data-mark="miss"
                  aria-pressed={step.mark === 'miss'}
                  disabled={locked}
                  onClick={() => onMark(step.index, false)}
                >
                  Missed
                </button>
              </span>
            )}
          </li>
        ))}
      </ol>
      <p className="g-summary-progress" aria-live="polite" aria-atomic="true">
        {progress}
      </p>
      <div className="g-summary-actions">
        <Button full disabled={summary.marked === 0 || locked} onClick={onGrade}>
          Grade what you recalled ({summary.marked})
        </Button>
        <Button variant="secondary" full onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** Chips re-mark a revealed step, Grade writes the marks, Done closes the summary. */
export function tourSummaryActions(
  dispatch: (a: GraphAction) => void,
): Pick<TourSummaryBodyProps, 'onMark' | 'onGrade' | 'onDone'> {
  return {
    onMark: (index, hit) => dispatch({ type: 'tour/mark', hit, index }),
    onGrade: () => dispatch({ type: 'tour/gradeMarked' }),
    onDone: () => dispatch({ type: 'tour/closeSummary' }),
  };
}

const selectTour = (s: GraphUi): GraphUi['tour'] => s.tour;
const selectChain = (s: GraphUi): GraphUi['chain'] => s.chain;

export interface TourSummaryProps {
  view: GraphView;
  /** Px of fixed chrome under the sheet (the tab bar), as GraphScreen measures it. */
  bottomInset?: number;
}

export function TourSummary({ view, bottomInset = 0 }: TourSummaryProps) {
  const dispatch = useDispatch();
  const tour = useGraphUi(selectTour);
  const chain = useGraphUi(selectChain);
  const summary = tourSummaryModel({ tour, chain }, view);
  const actions = tourSummaryActions(dispatch);
  return (
    <Sheet
      open={summary !== null}
      onClose={actions.onDone}
      title="Chain complete"
      modal={false}
      snaps={['half', 'full']}
      initialSnap="half"
      bottomInset={bottomInset}
    >
      {summary !== null && <TourSummaryBody summary={summary} {...actions} />}
    </Sheet>
  );
}

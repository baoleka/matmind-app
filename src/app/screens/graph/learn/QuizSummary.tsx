/**
 * Quiz results (Phase 2 spec §3.7, REQ-quiz-7): once the last question is
 * answered, a non-modal Sheet at half shows "N / total", each miss as
 * "<technique> → <correct position>", the drill button and **Done**.
 *
 * - The drill (the one filled button, only when something was missed)
 *   rehearses ONE miss — the first the map can route — as a chain, and its
 *   label says which (`drillLabel`: "Drill this" beside a single miss, else
 *   "Drill the first miss"): `tour/start` from the technique's position to
 *   where it really leads, origin 'drill' (so the rehearsal logs against a
 *   technique, spec §6), with the ONE step pinned — the cheapest route
 *   between the two positions can open with a sibling technique, and the
 *   tour would then drill (and log) that instead. Starting the tour ends the
 *   quiz as Done would (store/tour.ts `start` gives `quizEndFx`).
 * - Done ends the quiz (`quiz/exit`: dim cleared, answer edges reset).
 *
 * The quiz itself wrote every pick through `recordReview` already; this
 * sheet writes nothing, and a quiz logs no rehearsal (DEC-11). The graph
 * owns history and Escape (peel → `quiz/exit`), so no `historyKey`.
 */
import { ArrowRight, Icon } from '../../../ui/icons';
import { Button } from '../../../ui/kit/Button';
import { Sheet } from '../../../ui/kit/Sheet';
import type { GraphView } from '../graphData';
import type { GraphAction, GraphUi } from '../graphStore';
import { nameOf } from '../store/helpers';
import { countedResults } from './quizResults';
import { useDispatch, useGraphUi } from '../useGraphStore';
import '../graph-learn.css';

export interface QuizMiss {
  tech: string;
  name: string;
  /** The right answer's name. */
  answer: string;
}

export interface QuizSummaryModel {
  score: number;
  total: number;
  misses: QuizMiss[];
  /** Rehearse the first routable miss: its position → it → its real leads-to (the step pinned). */
  drill: Extract<GraphAction, { type: 'tour/start' }> | null;
}

/** The results of a finished quiz, or null while it runs (or with none). */
export function quizSummaryModel(quiz: GraphUi['quiz'], view: GraphView): QuizSummaryModel | null {
  if (quiz === null || !quiz.done) return null;
  const misses: QuizMiss[] = [];
  let drill: QuizSummaryModel['drill'] = null;
  // Only answers about techniques the map still shows count (`countedResults`,
  // as the HUD): a drill on a lost one would seed a tour on a node that is gone.
  const results = countedResults(quiz.results, view);
  for (const r of results) {
    if (r.correct) continue;
    const q = quiz.questions.find((question) => question.tech === r.tech);
    if (q === undefined) continue;
    misses.push({ tech: q.tech, name: nameOf(view, q.tech), answer: nameOf(view, q.answer) });
    const routable = view.positionIds.includes(q.pos) && view.positionIds.includes(q.answer);
    if (!routable) continue;
    drill ??= {
      type: 'tour/start',
      startId: q.pos,
      targetId: q.answer,
      origin: 'drill',
      steps: [{ pos: q.pos, tech: q.tech, next: q.answer }],
    };
  }
  return {
    score: results.length - misses.length,
    total: results.length,
    misses,
    drill,
  };
}

/**
 * What the drill button says (A13): it drills ONE miss, never "these" — "Drill
 * this" beside a single miss, "Drill the first miss" when it is the first one
 * listed, and the drilled technique by name when a miss listed before it
 * cannot be routed (its answer left the map). '' without a drill.
 */
export function drillLabel(summary: Pick<QuizSummaryModel, 'misses' | 'drill'>): string {
  const tech = summary.drill?.steps?.[0]?.tech;
  if (tech === undefined) return '';
  if (summary.misses.length === 1) return 'Drill this';
  if (summary.misses[0]?.tech === tech) return 'Drill the first miss';
  const miss = summary.misses.find((m) => m.tech === tech);
  return `Drill ${miss?.name ?? tech}`;
}

export interface QuizSummaryBodyProps {
  summary: QuizSummaryModel;
  onDrill(): void;
  onDone(): void;
}

/** The results — server-renderable. */
export function QuizSummaryBody({ summary, onDrill, onDone }: QuizSummaryBodyProps) {
  return (
    <div className="g-summary g-quiz-summary">
      <p className="g-summary-title">
        <strong>
          {summary.score} / {summary.total}
        </strong>{' '}
        right
      </p>
      {summary.misses.length > 0 ? (
        <ul className="g-summary-list" aria-label="Missed">
          {summary.misses.map((m) => (
            <li key={m.tech} className="g-summary-row">
              <span className="g-summary-name">{m.name}</span>
              <span className="g-summary-answer">
                <Icon icon={ArrowRight} size={16} label="leads to" />
                {m.answer}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="g-summary-note">Every link placed.</p>
      )}
      <div className="g-summary-actions">
        {summary.drill !== null && (
          <Button full onClick={onDrill}>
            {drillLabel(summary)}
          </Button>
        )}
        <Button variant="secondary" full onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** Drill rehearses the first miss (starting the tour ends the quiz); Done ends the quiz. */
export function quizSummaryActions(
  dispatch: (a: GraphAction) => void,
  summary: QuizSummaryModel | null,
): Pick<QuizSummaryBodyProps, 'onDrill' | 'onDone'> {
  return {
    onDrill: () => {
      if (summary?.drill != null) dispatch(summary.drill);
    },
    onDone: () => dispatch({ type: 'quiz/exit' }),
  };
}

const selectQuiz = (s: GraphUi): GraphUi['quiz'] => s.quiz;

export interface QuizSummaryProps {
  view: GraphView;
  /** Px of fixed chrome under the sheet (the tab bar), as GraphScreen measures it. */
  bottomInset?: number;
}

export function QuizSummary({ view, bottomInset = 0 }: QuizSummaryProps) {
  const dispatch = useDispatch();
  const quiz = useGraphUi(selectQuiz);
  const summary = quizSummaryModel(quiz, view);
  const actions = quizSummaryActions(dispatch, summary);
  return (
    <Sheet
      open={summary !== null}
      onClose={actions.onDone}
      title="Quiz results"
      modal={false}
      snaps={['half', 'full']}
      initialSnap="half"
      bottomInset={bottomInset}
    >
      {summary !== null && <QuizSummaryBody summary={summary} {...actions} />}
    </Sheet>
  );
}

/**
 * The question of the fill-in-the-map quiz (Phase 2 spec §3.7,
 * REQ-quiz-2/-4/-5/-6/-9): "Where does <technique> lead?", how far the quiz
 * is, × to end it. The map shows every position (store/quiz.ts), the one the
 * technique starts from ringed, and the answer's line stays hidden until one is
 * tapped.
 *
 * After the pick: the answer (a wrong pick names the right position, a right
 * one confirms it) and **Next**, the card's one filled button, in a row that is
 * there from the start: nothing moves under the thumb, or on the map, from a
 * question to its answer. The last Next completes the quiz and the results
 * (QuizSummary) take over. The card writes nothing: the reducer grades through
 * `recordReview`.
 *
 * On a phone it is the card at the bottom of the map (overlays/MapDock.tsx),
 * under the thumb; on a desktop the side panel holds it (GraphModes ModePanel).
 * The question and the verdict are polite live regions.
 */
import { ArrowRight, Check, ChevronRight, Icon, X } from '../../../ui/icons';
import { Button } from '../../../ui/kit/Button';
import { IconButton } from '../../../ui/kit/IconButton';
import { ProgressTrack } from '../../../ui/kit/ProgressTrack';
import type { GraphView } from '../graphData';
import type { GraphAction, GraphUi } from '../graphStore';
import { nameOf } from '../store/helpers';
import '../graph-learn.css';
import '../graph-nav.css';

export interface QuizCardModel {
  /** The asked technique's name. */
  tech: string;
  /** 1-based question number. */
  number: number;
  total: number;
  /** After a pick: whether it was right, and the answer's name. */
  verdict: { correct: boolean; answer: string } | null;
}

/** The card of the question on the map: none without a quiz, or once it is complete. */
export function quizCardModel(quiz: GraphUi['quiz'], view: GraphView): QuizCardModel | null {
  const q = quiz?.questions[quiz.index];
  if (quiz === null || quiz.done || q === undefined) return null;
  return {
    tech: nameOf(view, q.tech),
    number: quiz.index + 1,
    total: quiz.questions.length,
    verdict:
      quiz.picked === null
        ? null
        : { correct: quiz.picked === q.answer, answer: nameOf(view, q.answer) },
  };
}

export interface QuizCardProps {
  card: QuizCardModel;
  onNext(): void;
  onExit(): void;
}

/** The card, server-renderable. */
export function QuizCard({ card, onNext, onExit }: QuizCardProps) {
  const { tech, number, total, verdict } = card;
  return (
    <div className="g-quiz" role="group" aria-label="Quiz">
      <div className="g-card__head">
        <div className="g-card__titles">
          <h2 className="g-card__name g-quiz__q" aria-live="polite" aria-atomic="true">
            Where does {tech} lead?
          </h2>
        </div>
        <IconButton icon={X} label="End the quiz" className="g-card__x" onClick={onExit} />
      </div>
      <ProgressTrack
        done={verdict === null ? number - 1 : number}
        total={total}
        label="Questions answered"
      />
      <div className="g-quiz__foot">
        <p className="g-quiz__line" aria-live="polite" aria-atomic="true">
          {verdict === null ? (
            <>
              <span className="g-quiz__count">
                {number} / {total}
              </span>
              Tap a position
            </>
          ) : (
            <span className={verdict.correct ? 'g-quiz__answer is-ok' : 'g-quiz__answer'}>
              <Icon
                icon={verdict.correct ? Check : ArrowRight}
                size={20}
                label={verdict.correct ? 'Right:' : 'It leads to'}
              />
              {verdict.answer}
            </span>
          )}
        </p>
        {verdict !== null && (
          <Button onClick={onNext}>
            Next
            <Icon icon={ChevronRight} size={16} />
          </Button>
        )}
      </div>
    </div>
  );
}

/** Next moves on (the last Next completes the quiz); × ends it. */
export function quizCardActions(
  dispatch: (a: GraphAction) => void,
): Pick<QuizCardProps, 'onNext' | 'onExit'> {
  return {
    onNext: () => dispatch({ type: 'quiz/next' }),
    onExit: () => dispatch({ type: 'quiz/exit' }),
  };
}

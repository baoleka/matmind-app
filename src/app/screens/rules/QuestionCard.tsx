/**
 * Rules (SPEC §7 "Rules") — one question, for the drill and for an
 * explainer's "Check yourself". Retrieval first: the options show, the
 * learner commits, THEN the card says right or wrong, marks the right
 * answer, explains why and cites the rule (feedback right after the answer
 * is what makes the retrieval stick). An "explain it" card is free recall:
 * reveal the key points, grade yourself 0–5.
 *
 * Presentational: it reports `onAnswered` once and never writes; the caller
 * records the answer (`recordRuleAnswer`). A one-tap answer is graded with
 * the app's one-tap grades (`qualityFor`: right 4, wrong 1).
 *
 * Keys (the drill, fine pointers): 1–4 pick an option; once answered, Enter
 * goes on — from the page, the prompt or one of this card's options, never
 * from a link or another control (a focused source link opens), and on an
 * "explain it" card too (its GradeRow keeps the digits). Never under an open
 * modal dialog, in a field, on a repeat, mid-composition or for a key
 * something else handled (review s36). The verdict is said in a live region
 * that is there before the answer; `autoFocus` moves focus to the prompt.
 */
import { useEffect, useId, useRef, useState } from 'react';
import type { RuleItem } from '../../../shared/rules/questions';
import { qualityFor, type Quality } from '../../../shared/srs';
import { haptic } from '../../pwa/haptics';
import { ChevronRight, CircleCheck, Icon, X } from '../../ui/icons';
import { isTypingTarget, modalDialogOpen } from '../../ui/layout/shortcuts';
import { Button } from '../../ui/kit/Button';
import { Dock } from '../../ui/kit/Dock';
import { GradeRow } from '../../ui/kit/GradeRow';
import { Reveal } from '../../ui/kit/Reveal';
import { questionView } from './content/questions';
import { SourceLine } from './RulesBits';
import { RULES_COPY as COPY } from './rulesCopy';

export interface QuestionAnswer {
  quality: Quality;
  /** The option code chosen; null for an "explain it" grade. */
  answer: string | null;
  /** Right or wrong; null for an "explain it" grade. */
  right: boolean | null;
}

export interface QuestionCardProps {
  item: RuleItem;
  onAnswered: (answer: QuestionAnswer) => void;
  onNext?: () => void;
  nextLabel?: string;
  onLearnMore?: (to: string) => void;
  /** The grade row owns the digit keys only where nothing else does (Review rule). */
  keyboard?: boolean;
  /** The prompt's heading level: 2 in the drill (under the page's h1), 3 under a section. */
  headingLevel?: 2 | 3;
  /** Focus the prompt on mount (a question that replaced another; never a page's first). */
  autoFocus?: boolean;
  /**
   * The question has the screen to itself (the drill): the way on, or the
   * grades of an "explain it" card, stay in view at the bottom of it.
   */
  docked?: boolean;
  /** Already answered (the drill, found again on Back): shown answered, never reported again. */
  initial?: QuestionAnswer | null;
}

/** Enter goes on from the page, the prompt or this card's own options — not from a link or another control. */
function entersHere(target: EventTarget | null, cardId: string): boolean {
  const el = target as { tagName?: unknown; getAttribute?: unknown } | null;
  if (el === null || typeof el.tagName !== 'string') return true;
  if (typeof el.getAttribute === 'function') {
    const card: unknown = (el.getAttribute as (name: string) => string | null).call(
      el,
      'data-card',
    );
    if (card === cardId) return true;
  }
  return !/^(A|BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY)$/i.test(el.tagName);
}

export function QuestionCard({
  item,
  onAnswered,
  onNext,
  nextLabel = COPY.next,
  onLearnMore,
  keyboard = false,
  headingLevel = 3,
  autoFocus = false,
  docked = false,
  initial = null,
}: QuestionCardProps) {
  const Prompt = headingLevel === 2 ? 'h2' : 'h3';
  const id = useId();
  const promptRef = useRef<HTMLHeadingElement>(null);
  const view = questionView(item);
  const explain = item.kind === 'explain';
  const [chosen, setChosen] = useState<string | null>(explain ? null : (initial?.answer ?? null));
  const [revealed, setRevealed] = useState(explain && initial !== null);
  const [graded, setGraded] = useState(explain && initial !== null);
  const done = explain ? graded : chosen !== null;

  const choose = (code: string): void => {
    if (chosen !== null) return;
    setChosen(code);
    const right = code === item.answer;
    // As the map's quiz: a right answer is felt, a wrong one is never punished.
    if (right) haptic('success');
    onAnswered({ quality: qualityFor(right), answer: code, right });
  };

  useEffect(() => {
    if (autoFocus) promptRef.current?.focus();
    // Mount only: a question that replaced another takes focus once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keys (fine pointers, the drill): 1–4 pick an option; Enter goes on once answered.
  const latest = useRef({ choose, onNext, options: view.options, done, explain });
  useEffect(() => {
    latest.current = { choose, onNext, options: view.options, done, explain };
  });
  useEffect(() => {
    if (!keyboard) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.repeat || e.isComposing) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (isTypingTarget(e.target)) return;
      if (modalDialogOpen(typeof document === 'undefined' ? null : document)) return;
      const { choose: pick, onNext: next, options, done: answered, explain: free } = latest.current;
      if (answered) {
        if (e.key !== 'Enter' || next === undefined || !entersHere(e.target, id)) return;
        e.preventDefault();
        next();
        return;
      }
      if (free) return; // the GradeRow owns the digits
      const n = Number(e.key);
      const picked = Number.isInteger(n) && n >= 1 ? options[n - 1] : undefined;
      if (picked === undefined) return;
      e.preventDefault();
      pick(picked.code);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keyboard, id]);

  /** What the live region says once answered (an "explain it" grade says nothing more). */
  const verdict =
    !done || explain
      ? ''
      : chosen === item.answer
        ? COPY.right
        : `${COPY.wrong} ${view.options.find((o) => o.code === item.answer)?.label ?? ''}`.trim();

  const verdictLine = !explain && (
    <p className={`ru-q__verdict${chosen === item.answer ? ' is-right' : ' is-wrong'}`}>
      <Icon icon={chosen === item.answer ? CircleCheck : X} size={20} />
      {chosen === item.answer ? COPY.right : COPY.wrong}
    </p>
  );
  const actions = (
    <div className="ru-q__actions">
      {onLearnMore !== undefined && (
        <Button variant="ghost" onClick={() => onLearnMore(view.learnMore)}>
          {COPY.learnMore}
        </Button>
      )}
      {onNext !== undefined && (
        <Button variant={docked ? 'primary' : 'secondary'} onClick={onNext}>
          {nextLabel}
          <Icon icon={ChevronRight} size={16} />
        </Button>
      )}
    </div>
  );
  const grades = explain && revealed && !graded && (
    <GradeRow
      ariaLabel={COPY.gradeYourself}
      keyboard={keyboard}
      onGrade={(q) => {
        setGraded(true);
        onAnswered({ quality: q, answer: null, right: null });
      }}
    />
  );

  return (
    <article className={docked ? 'ru-q ru-q--docked' : 'ru-q'} aria-labelledby={`${id}-prompt`}>
      {view.context !== null && <p className="ru-q__context">{view.context}</p>}
      <Prompt className="ru-q__prompt" id={`${id}-prompt`} ref={promptRef} tabIndex={-1}>
        {view.prompt}
      </Prompt>
      <p className="k-visually-hidden" aria-live="polite">
        {verdict}
      </p>
      {explain ? (
        <>
          <Reveal
            revealed={revealed}
            onReveal={() => setRevealed(true)}
            label={COPY.showAnswer}
            compact
          >
            <p className="ru-q__why">{view.why}</p>
            {view.points.length > 0 && (
              <ul className="ru-q__points">
                {view.points.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
          </Reveal>
          {!docked && grades}
        </>
      ) : (
        <ul className="ru-q__options" aria-label={COPY.options}>
          {view.options.map((o) => {
            const isRight = o.code === item.answer;
            const isChosen = o.code === chosen;
            const state =
              chosen === null ? '' : isRight ? ' is-right' : isChosen ? ' is-wrong' : ' is-other';
            return (
              <li key={o.code}>
                <button
                  type="button"
                  className={`ru-q__option${state}`}
                  data-card={id}
                  aria-pressed={isChosen}
                  disabled={chosen !== null && !isChosen && !isRight}
                  onClick={() => choose(o.code)}
                >
                  <span>{o.label}</span>
                  {chosen !== null && isRight && <Icon icon={CircleCheck} size={20} />}
                  {isChosen && !isRight && <Icon icon={X} size={20} />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {done && (
        <div className="ru-q__feedback">
          {!docked && verdictLine}
          {!explain && <p className="ru-q__why">{view.why}</p>}
          {view.src !== null && <SourceLine src={view.src} />}
          {!docked && actions}
        </div>
      )}
      {docked && (done || (explain && revealed)) && (
        <Dock>
          {done ? (
            <>
              {verdictLine}
              {actions}
            </>
          ) : (
            grades
          )}
        </Dock>
      )}
    </article>
  );
}

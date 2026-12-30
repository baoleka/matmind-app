/**
 * [F5] One full-screen review card (SPEC §7; Phase 3 spec §3.1 R-1..R-8, R-12).
 *
 * FRONT — a situation, never the answer (plan §2 P2/P8): the position, then
 * the trigger as the screen's sign under its amber "When" (kit Situation),
 * "What do you do?" and a one-line recall field. The technique name, cue, notes and grade row are NOT in the
 * markup before the reveal (D3) — the front and the back are two conditional
 * subtrees, not one masked tree, so nothing leaks to the accessibility tree,
 * to find-in-page or to a screen reader. The one documented exception is a
 * trigger-less card (owner decision 2026-09-28): it has no situation to ask,
 * so it is asked by name — `.rv-situation--name`, "Key points of <name>?",
 * with the type as a hint and "What makes it work?" as its ask — and its cue,
 * notes and grade row stay off the front like every other card's. Every line
 * of the question side comes from `CARD_COPY` (shared/situation.ts).
 *
 * The recall line is always there (offline too, D4): what the learner
 * produced is stored as `review_log.recalled_text` and echoed on the back
 * ("You said: …") so the grade is against their own attempt. When AI grading
 * is usable (online + AI on) and the line is non-empty, the primary control
 * becomes "Check my recall" (the /api/ai/recall-grade flow: suggested grade +
 * got/missed points); otherwise it is exactly "Reveal".
 *
 * BACK — the same position and question as context (grade against the
 * question), then the answer (the bullet, the name, its priority as the kit
 * `PriorityBadge`) inside the shared kit `<Reveal revealed>` (opacity + blur
 * enter, opacity only under reduced motion), and the kit `GradeRow` in the
 * kit `Dock`, in view however long the notes are, with a labelled interval
 * PREVIEW per grade (`previewGrade`). The row owns the grade haptic (D5) and
 * digits 0–5 (R-12) — this card vibrates nothing on a grade.
 *
 * `ReviewCardFront` / `ReviewCardBack` are exported presentational seams
 * (D21) so tests render each side without Dexie or the network.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { apiAiRecallGrade, isApiError } from '../../api/client';
import { haptic } from '../../pwa/haptics';
import { Check, Icon, X } from '../../ui/icons';
import { PriorityBadge } from '../../ui/kit/Badge';
import { Button } from '../../ui/kit/Button';
import { Callout } from '../../ui/kit/Callout';
import { CategoryAvatar } from '../../ui/kit/CategoryAvatar';
import { Cue } from '../../ui/kit/Cue';
import { Dock } from '../../ui/kit/Dock';
import { GradeRow } from '../../ui/kit/GradeRow';
import { Reveal } from '../../ui/kit/Reveal';
import { pressesSave } from '../../ui/kit/enterKey';
import { Situation } from '../../ui/kit/Situation';
import { TextLink } from '../../ui/kit/TextLink';
import { useFinePointer } from '../../ui/hooks/useFinePointer';
import type { CardEntry } from '../../db/repo';
import { graphHashId, techniquePath } from '../../nav';
import { isOnMap } from '../../../shared/graph';
import type { RecallGrade } from '../../../shared/types';
import { CARD_COPY, type Situation as Question } from '../../../shared/situation';
import { isQuality, previewGrade, type Quality } from '../../../shared/srs';
import { keepOpenCard, leaveOpenCard, openCard } from './reviewDraft';
import { cardFront, GRADES } from './reviewLogic';
// F6b's canonical decision-tree renderer — one renderer over the shared AST
// (a review-local duplicate would drift when the markdown grammar grows).
import { DecisionTree } from '../technique/DecisionTree';
import { DEFAULT_TECHNIQUE_TYPE, notesTone } from '../technique/techniqueLogic';

export interface GradePayload {
  quality: Quality;
  /** The trimmed recall line, when the learner wrote one. */
  recalledText?: string;
  /** The AI check's suggestion, only when the check completed. */
  aiSuggestedQuality?: number;
}

export interface ReviewCardProps {
  card: CardEntry;
  /** AI grading is usable: online AND the AI setting is on (D4). */
  aiAvailable: boolean;
  /** "Now" for the interval previews. */
  nowIso: string;
  onGrade: (payload: GradePayload) => void;
  /** True while recordReview is in flight — freezes the grade row. */
  grading: boolean;
  /**
   * The graph shows this technique RIGHT NOW (a live read, `isOnMap`): the
   * frozen card may have moved or its position turned thematic mid-session.
   * Omitted: the frozen card decides (static renders only).
   */
  onMap?: boolean;
}

export type AiState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; grade: RecallGrade }
  | { status: 'error'; message: string };

/** Verbatim failure lines (R-6): the card reveals anyway, the learner self-grades. */
export const AI_ERROR_COPY = {
  failed: 'The AI check failed. Grade yourself below.',
  offline: 'You are offline, so there is no AI check. Grade yourself below.',
} as const;

export function ReviewCard({
  card,
  aiAvailable,
  nowIso,
  onGrade,
  grading,
  onMap,
}: ReviewCardProps) {
  const finePointer = useFinePointer();
  // As it was left, when a link of its own was followed and Back brought it up again.
  const [opened] = useState(() => openCard(card));
  const [revealed, setRevealed] = useState(opened.revealed);
  const [text, setText] = useState(opened.text);
  const [ai, setAi] = useState<AiState>(opened.ai);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  useEffect(() => keepOpenCard(card, { revealed, text, ai }), [card, revealed, text, ai]);
  useEffect(() => () => leaveOpenCard(card), [card]);

  const checkRecall = async (): Promise<void> => {
    const recalled = text.trim();
    // D4: the API is called only online, with AI on and a non-empty line.
    if (!aiAvailable || recalled === '') {
      setRevealed(true);
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setAi({ status: 'loading' });
    try {
      const grade = await apiAiRecallGrade(
        {
          techniqueName: card.technique.name,
          notesMd: card.technique.notes_md,
          cue: card.technique.cue ?? undefined,
          recalledText: recalled,
        },
        controller.signal,
      );
      setAi({ status: 'done', grade });
      haptic('success');
    } catch (error) {
      if (controller.signal.aborted) return;
      setAi({
        status: 'error',
        message: isApiError(error) ? AI_ERROR_COPY.failed : AI_ERROR_COPY.offline,
      });
    }
    setRevealed(true);
  };

  // R-8: no haptic here — GradeRow owns the grade haptic (D5).
  const grade = (quality: Quality): void => {
    if (grading) return;
    const payload: GradePayload = { quality };
    const recalled = text.trim();
    if (recalled !== '') payload.recalledText = recalled;
    if (ai.status === 'done') payload.aiSuggestedQuality = ai.grade.suggestedQuality;
    onGrade(payload);
  };

  return (
    <div className="rv-card">
      {revealed ? (
        <ReviewCardBack
          card={card}
          recalled={text}
          ai={ai}
          nowIso={nowIso}
          onGrade={grade}
          grading={grading}
          autoFocus={finePointer}
          onMap={onMap}
        />
      ) : (
        <ReviewCardFront
          card={card}
          text={text}
          onText={setText}
          aiAvailable={aiAvailable}
          aiLoading={ai.status === 'loading'}
          onCheck={() => void checkRecall()}
          onReveal={() => setRevealed(true)}
          autoFocus={finePointer}
        />
      )}
    </div>
  );
}

/**
 * The question both sides show: the position, then the situation (the kit
 * Situation, its amber "When" over it) — or, for a trigger-less card, the
 * name-first question (`.rv-situation--name`, the one place the name is on
 * the front: "Key points of <name>?") with its type as a hint. The tag, or its
 * absence, tells the two kinds of question apart at a glance.
 */
function QuestionHeader({
  card,
  question,
  asked,
}: {
  card: CardEntry;
  question: Question;
  /** The question side: the situation is the screen's moment. On the back it steps down. */
  asked: boolean;
}) {
  return (
    <>
      <div className="rv-card__position">{card.position.name}</div>
      {question.kind === 'trigger' ? (
        <Situation size={asked ? 'sign' : 'text'} className="rv-situation">
          {question.when}
        </Situation>
      ) : (
        <p className="rv-situation rv-situation--name">{question.text}</p>
      )}
      {question.hint !== null && (
        <p className="rv-hint">
          <CategoryAvatar type={question.hint} size={20} />
          {`${CARD_COPY.typeHint} ${question.hint}`}
        </p>
      )}
    </>
  );
}

export interface ReviewCardFrontProps {
  card: CardEntry;
  /** The recall line (owned by ReviewCard, so it survives an online→offline flip). */
  text: string;
  onText: (text: string) => void;
  aiAvailable: boolean;
  /** The AI check is in flight. */
  aiLoading: boolean;
  onCheck: () => void;
  onReveal: () => void;
  /** Focus the line (fine pointers only: a phone keyboard would cover the situation). */
  autoFocus: boolean;
}

/**
 * R-1..R-5: position → situation → "What do you do?" → the recall line →
 * the thumb zone (a trigger-less card: position → "Key points of <name>?" →
 * "What makes it work?" → the recall line → the thumb zone). Exactly one
 * control named "Reveal" unless the AI check is on offer ("Check my recall"
 * + "Reveal without checking").
 */
export function ReviewCardFront({
  card,
  text,
  onText,
  aiAvailable,
  aiLoading,
  onCheck,
  onReveal,
  autoFocus,
}: ReviewCardFrontProps) {
  const askId = useId();
  const checkable = aiAvailable && text.trim() !== '';
  const question = cardFront(card);
  const byName = question.kind === 'fallback';
  return (
    <div className="rv-card__front">
      <QuestionHeader card={card} question={question} asked />
      <p className="rv-ask" id={askId}>
        {byName ? CARD_COPY.askKeyPoints : CARD_COPY.ask}
      </p>
      <textarea
        className="k-input rv-recall-line"
        rows={2}
        value={text}
        onChange={(e) => onText(e.target.value)}
        // Ctrl / ⌘ + Enter: the button under it, whichever it is.
        onKeyDown={(e) => {
          if (!pressesSave(e)) return;
          e.preventDefault();
          if (checkable) onCheck();
          else onReveal();
        }}
        placeholder={byName ? CARD_COPY.keyPointsPlaceholder : CARD_COPY.askPlaceholder}
        aria-labelledby={askId}
        autoFocus={autoFocus}
        disabled={aiLoading}
      />
      <Dock plain>
        {checkable ? (
          <>
            <Button full size="lg" loading={aiLoading} onClick={onCheck}>
              Check my recall
            </Button>
            <Button full variant="ghost" onClick={onReveal}>
              Reveal without checking
            </Button>
          </>
        ) : (
          <Button full size="lg" onClick={onReveal}>
            Reveal
          </Button>
        )}
      </Dock>
    </div>
  );
}

export interface ReviewCardBackProps {
  card: CardEntry;
  /** The recall line as typed ("You said: …" when non-blank). */
  recalled: string;
  ai: AiState;
  nowIso: string;
  onGrade: (q: Quality) => void;
  grading: boolean;
  /** Focus the grade row group, never a button (fine pointers only; GradeRow G-6). */
  autoFocus: boolean;
  /** The live map read (`ReviewCardProps.onMap`); omitted: the frozen card decides. */
  onMap?: boolean;
}

/**
 * R-7: the question stays as context, the answer enters through the kit
 * Reveal, and the GradeRow (with interval previews and the AI's suggested
 * grade ringed) sits in the kit Dock: it stays in view while long notes
 * scroll behind it.
 */
export function ReviewCardBack({
  card,
  recalled,
  ai,
  nowIso,
  onGrade,
  grading,
  autoFocus,
  onMap = isOnMap(card.technique, card.position),
}: ReviewCardBackProps) {
  const said = recalled.trim();
  const suggested =
    ai.status === 'done' && isQuality(ai.grade.suggestedQuality) ? ai.grade.suggestedQuality : null;
  const { technique } = card;
  return (
    <div className="rv-card__back">
      <QuestionHeader card={card} question={cardFront(card)} asked={false} />
      <Reveal revealed className="rv-answer">
        <div className="rv-card__title">
          <CategoryAvatar type={technique.type ?? DEFAULT_TECHNIQUE_TYPE} />
          <h2 className="rv-card__name">
            {technique.name}
            {technique.gi_only === 1 && <span className="rv-gi"> · gi</span>}
          </h2>
          {/* The one priority notation (kit PriorityBadge) — on the back only,
              beside the answer, never on the question side. */}
          <PriorityBadge priority={technique.priority} size="md" />
        </div>
        {said !== '' && (
          <blockquote className="rv-said">
            <span className="rv-said__label">You said:</span>
            {` ${said}`}
          </blockquote>
        )}
        {ai.status === 'error' && <Callout tone="warning">{ai.message}</Callout>}
        {ai.status === 'done' && <RecallResult grade={ai.grade} />}

        <DecisionTree notesMd={technique.notes_md} tone={notesTone(technique)} />

        {technique.cue !== null && technique.cue.trim() !== '' && <Cue>{technique.cue.trim()}</Cue>}

        {/* Legacy quiz printed a gameplan deep link after each answer.
            Graph deep links keep raw ids in the fragment, '%' alone escaped
            (`graphHashId`, §7 URL safety: the graph decodes its hash). A
            card the map does not show (off the game plan, a thematic position)
            links its own page instead: `/graph#<id>` would open the bare map.
            The Review screen passes a live read, never the frozen snapshot. */}
        {onMap ? (
          <TextLink
            // '#' written out: React Router keeps a hash that starts with one as
            // is, and an id may (`#1_armbar` lost it: B4 review round 3).
            to={{ pathname: '/graph', hash: `#${graphHashId(card.technique.id)}` }}
          >
            See on the map
          </TextLink>
        ) : (
          <TextLink to={techniquePath(card.technique.id)}>Open the technique</TextLink>
        )}
      </Reveal>

      <Dock>
        <GradeRow
          onGrade={onGrade}
          suggested={suggested}
          disabled={grading}
          autoFocus={autoFocus}
          hint={(q) => previewGrade(card.srs, q, nowIso)}
        />
      </Dock>
    </div>
  );
}

function RecallResult({ grade }: { grade: RecallGrade }) {
  return (
    <div className="rv-ai">
      <div className="rv-ai__head">
        AI suggests <strong>{grade.suggestedQuality}</strong>{' '}
        {GRADES[grade.suggestedQuality]?.label ?? ''}
      </div>
      {grade.gotPoints.length > 0 && (
        <ul className="rv-ai__list rv-ai__list--got">
          {grade.gotPoints.map((point, i) => (
            <li key={i}>
              <Icon icon={Check} size={16} label="Got" />
              {point}
            </li>
          ))}
        </ul>
      )}
      {grade.missedPoints.length > 0 && (
        <ul className="rv-ai__list rv-ai__list--missed">
          {grade.missedPoints.map((point, i) => (
            <li key={i}>
              <Icon icon={X} size={16} label="Missed" />
              {point}
            </li>
          ))}
        </ul>
      )}
      {grade.comment !== '' && <div className="rv-ai__comment">{grade.comment}</div>}
      <div className="rv-ai__hint">Confirm the suggested grade below, or adjust it.</div>
    </div>
  );
}

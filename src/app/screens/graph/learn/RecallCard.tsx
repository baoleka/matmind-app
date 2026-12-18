/**
 * Recall card (Phase 2 spec §3.6, REQ-recall-3..8): the "what is this?" of a
 * hidden technique while recall mode is on. It stands at the bottom of the map
 * (overlays/MapDock.tsx), under the thumb, and the map stays in sight.
 *
 * - ask: the kit Situation (fallback "<position> · <type>") and Cue,
 *   an optional **Sure / Unsure** call (session-only calibration, P8), a
 *   44 px **Reveal** (the moment's one filled button) and × (skip — the name
 *   shows, nothing is written). The technique's NAME is not in this markup.
 * - shown: the name, then **Got it** / **Missed** (48 px) rising 8 px 60 ms
 *   after the reveal (opacity only under reduced motion). Under each, a
 *   labelled PREVIEW of what that grade would do (`previewGradeFor`: "→ 3 d",
 *   or "logged only, reviewed today"); the truth replaces it once
 *   `recordReview` answers (`outcomeText` on the HUD). Previews exist only
 *   after the reveal — a card front never shows an interval.
 * - Long-press Got it or Missed (or the "Grade 0–5" toggle) opens the kit
 *   `<GradeRow keyboard={false}>` for an explicit 0–5 grade: the graph owns
 *   digits 0–5 through `keyAction` (and 1 / 2 are its focus-degree keys), so
 *   the row must not install its document listener here.
 * - grading: every grade button disabled; a spinner on the pressed one (the
 *   GradeRow marks its own pressed button `aria-busy`). The × still skips:
 *   the write stays tracked (`recall.writes`), so its grade is counted, or
 *   its failure said, whenever it lands. A failed write puts the card still
 *   on screen back to "shown" (the reducer), so the learner can retry.
 *
 * Grades: Got it → `recall/grade {hit:true}` (4), Missed → `{hit:false}` (1),
 * a GradeRow grade → `{hit: q >= 3, quality: q}` — the reducer validates
 * `quality`, writes through `recordReview` and never predicts `advances`.
 * Haptics: a direct Got it ticks from the reducer; a GradeRow grade vibrates
 * from the row (`confirm` on 3–5) and the reducer adds none — one owner.
 *
 * Keyboard / screen reader: the card root and its top line are the SAME
 * elements in both phases (the line is a polite live region, so the name is
 * spoken on reveal); the rest is one keyed slot per phase. Reveal leaves the
 * DOM when it is pressed, so a Reveal that had focus hands it to the card
 * itself (`tabIndex -1`, labelled with the name) — not to Got it, where a
 * second Enter would grade.
 */
import { Fragment, useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Ref } from 'react';
import { motion, useReducedMotionConfig } from 'motion/react';
import type { Quality } from '../../../../shared/srs';
import { X } from '../../../ui/icons';
import { Button } from '../../../ui/kit/Button';
import { Cue } from '../../../ui/kit/Cue';
import { GradeRow } from '../../../ui/kit/GradeRow';
import { IconButton } from '../../../ui/kit/IconButton';
import { Situation } from '../../../ui/kit/Situation';
import { Spinner } from '../../../ui/kit/Spinner';
import { tween } from '../../../ui/motion';
import type { GraphView, NodeSrsInfo } from '../graphData';
import type { Confidence, GraphAction, GraphUi, RecallPending } from '../graphStore';
import { useLongPress } from '../nodes/useLongPress';
import { useDispatch, useGraphUi } from '../useGraphStore';
import { BINARY_QUALITY, previewGradeFor, type GradePreview } from './grades';
import '../graph-learn.css';

export interface RecallCardModel {
  id: string;
  phase: RecallPending['phase'];
  /** The technique's name — null while asking (it must not be in the markup). */
  name: string | null;
  /** Its trigger, when the technique has one (drawn as a kit Situation). */
  trigger: string | null;
  /** The fallback situation line "<position> · <type>" (no trigger). */
  situation: string;
  cue: string | null;
  confidence: Confidence;
  /** What Got it / Missed would do — only once revealed. */
  previews: { hit: GradePreview; miss: GradePreview } | null;
  /** The grade being written (phase 'grading'). */
  pressed: Quality | null;
  srs: NodeSrsInfo | null;
}

const present = (text: string | null): string | null =>
  text === null || text.trim() === '' ? null : text;

/** The card for the pending recall prompt, or null (none, or not a technique). */
export function recallCardModel(
  pending: RecallPending | null,
  view: GraphView,
  nowIso: string,
): RecallCardModel | null {
  if (pending === null) return null;
  const info = view.nodes.get(pending.id);
  if (info === undefined || info.kind !== 'option') return null;
  const parent = info.parent === null ? null : view.nodes.get(info.parent);
  const positionName = parent?.name ?? (info.parent ?? '').replace(/_/g, ' ');
  const revealed = pending.phase !== 'ask';
  return {
    id: info.id,
    phase: pending.phase,
    name: revealed ? info.name : null,
    trigger: present(info.trigger),
    situation: [positionName, info.type].filter((part) => part !== '').join(' · '),
    cue: present(info.cue),
    confidence: pending.confidence,
    previews: revealed
      ? {
          hit: previewGradeFor(info.srs, BINARY_QUALITY.hit, nowIso),
          miss: previewGradeFor(info.srs, BINARY_QUALITY.miss, nowIso),
        }
      : null,
    pressed: pending.phase === 'grading' ? pending.quality : null,
    srs: info.srs,
  };
}

export interface RecallGradeButtonProps {
  hit: boolean;
  disabled: boolean;
  busy: boolean;
  onGrade(): void;
  /** Long press: open the 0–5 row. */
  onLong(): void;
}

/** Got it / Missed: a tap grades, a long press opens the GradeRow. */
export function RecallGradeButton({
  hit,
  disabled,
  busy,
  onGrade,
  onLong,
}: RecallGradeButtonProps) {
  const press = useLongPress({ onLongPress: onLong, disabled });
  const { onClick: swallowAfterPress } = press;
  return (
    <button
      type="button"
      className={hit ? 'g-recall-btn g-recall-hit' : 'g-recall-btn g-recall-miss'}
      disabled={disabled}
      aria-busy={busy || undefined}
      onPointerDown={press.onPointerDown}
      onPointerMove={press.onPointerMove}
      onPointerUp={press.onPointerUp}
      onPointerCancel={press.onPointerCancel}
      onPointerLeave={press.onPointerLeave}
      onContextMenu={press.onContextMenu}
      onClick={(event) => {
        // The click the browser synthesises after a long press is not a grade.
        swallowAfterPress(event);
        if (event.defaultPrevented) return;
        onGrade();
      }}
    >
      {busy && <Spinner size={16} inline />}
      <span>{hit ? 'Got it' : 'Missed'}</span>
    </button>
  );
}

export interface RecallCardBodyProps {
  card: RecallCardModel;
  nowIso: string;
  /** The 0–5 GradeRow is open. */
  rowOpen: boolean;
  /** Reduced motion: the grade buttons fade in without rising. */
  reduced: boolean;
  onReveal(): void;
  onSkip(): void;
  onConfidence(value: Confidence): void;
  /** Got it (true) / Missed (false). */
  onHit(hit: boolean): void;
  /** An explicit 0–5 grade from the GradeRow. */
  onQuality(q: Quality): void;
  onRow(open: boolean): void;
  /** The card root (RecallCard moves focus onto it after a keyboard Reveal). */
  rootRef?: Ref<HTMLDivElement>;
}

/** The card — hook-free and server-renderable. */
export function RecallCardBody({
  card,
  nowIso,
  rowOpen,
  reduced,
  onReveal,
  onSkip,
  onConfidence,
  onHit,
  onQuality,
  onRow,
  rootRef,
}: RecallCardBodyProps) {
  const ask = card.phase === 'ask';
  const grading = card.phase === 'grading';
  const skip = (
    <IconButton icon={X} label="Skip and show the name" className="g-card__x" onClick={onSkip} />
  );

  const conf = (value: 'sure' | 'unsure', label: string) => (
    <button
      type="button"
      className="g-conf-btn"
      aria-pressed={card.confidence === value}
      onClick={() => onConfidence(card.confidence === value ? null : value)}
    >
      {label}
    </button>
  );

  const pressed = card.pressed;
  const busyHit = grading && !rowOpen && pressed !== null && pressed >= 3;
  const busyMiss = grading && !rowOpen && pressed !== null && pressed < 3;
  const previews = card.previews;
  const srs = card.srs;
  const preview = (p: GradePreview | undefined) =>
    p === undefined ? null : (
      <span className="g-recall-preview">
        <span className="g-recall-preview-tag">Preview</span> {p.label}
      </span>
    );

  const rest = ask ? (
    <Fragment key="ask">
      {card.cue !== null && <Cue>{card.cue}</Cue>}
      <div className="g-conf" role="group" aria-label="How sure are you?">
        {conf('sure', 'Sure')}
        {conf('unsure', 'Unsure')}
      </div>
      <Button full onClick={onReveal}>
        Reveal
      </Button>
    </Fragment>
  ) : (
    <Fragment key="shown">
      <motion.div
        className="g-recall-grades"
        initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
        animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
        transition={{ ...tween('base', 'decel'), delay: 0.06 }}
      >
        <div className="g-recall-grade">
          <RecallGradeButton
            hit
            disabled={grading}
            busy={busyHit}
            onGrade={() => onHit(true)}
            onLong={() => onRow(true)}
          />
          {preview(previews?.hit)}
        </div>
        <div className="g-recall-grade">
          <RecallGradeButton
            hit={false}
            disabled={grading}
            busy={busyMiss}
            onGrade={() => onHit(false)}
            onLong={() => onRow(true)}
          />
          {preview(previews?.miss)}
        </div>
      </motion.div>
      <button
        type="button"
        className="g-recall-more"
        aria-expanded={rowOpen}
        onClick={() => onRow(!rowOpen)}
      >
        Grade 0–5
      </button>
      {rowOpen && (
        <div className="g-recall-row">
          <GradeRow
            keyboard={false}
            disabled={grading}
            hint={(q) => previewGradeFor(srs, q, nowIso)}
            onGrade={onQuality}
          />
        </div>
      )}
    </Fragment>
  );

  return (
    <div
      ref={rootRef}
      className="g-recall-card"
      role="group"
      aria-label={ask ? 'Recall: hidden technique' : `Recall: ${card.name ?? 'technique'}`}
      data-phase={card.phase}
      aria-busy={grading || undefined}
      tabIndex={-1}
    >
      <div className="g-recall-top">
        {/* One line in both phases, a polite live region: the situation while
            asking, the name once revealed (spoken then). */}
        <div
          className={ask ? 'g-recall-when' : 'g-recall-name'}
          aria-live="polite"
          aria-atomic="true"
        >
          {!ask ? (
            card.name
          ) : card.trigger !== null ? (
            <Situation>{card.trigger}</Situation>
          ) : (
            card.situation
          )}
        </div>
        {skip}
      </div>
      {rest}
    </div>
  );
}

/** The card's store actions (the GradeRow opener is local state, not an action). */
export type RecallCardActions = Pick<
  RecallCardBodyProps,
  'onReveal' | 'onSkip' | 'onConfidence' | 'onHit' | 'onQuality'
>;

/**
 * Got it / Missed ride the binary map (the reducer turns `hit` into 4 / 1);
 * a GradeRow grade carries its explicit `quality`, which also tells the
 * reducer the row already vibrated.
 */
export function recallCardActions(dispatch: (a: GraphAction) => void): RecallCardActions {
  return {
    onReveal: () => dispatch({ type: 'recall/reveal' }),
    onSkip: () => dispatch({ type: 'recall/skip' }),
    onConfidence: (value) => dispatch({ type: 'recall/confidence', value }),
    onHit: (hit) => dispatch({ type: 'recall/grade', hit }),
    onQuality: (q) => dispatch({ type: 'recall/grade', hit: q >= 3, quality: q }),
  };
}

const selectPending = (s: GraphUi): RecallPending | null => s.recall.pending;

export interface RecallCardProps {
  view: GraphView;
  /** The view's instant, the shared wall clock (the grade previews read it). */
  nowIso: string;
}

export function RecallCard({ view, nowIso }: RecallCardProps) {
  const dispatch = useDispatch();
  const pending = useGraphUi(selectPending);
  const reduced = useReducedMotionConfig() === true;
  // A Reveal pressed from the keyboard unmounts with the ask phase: keep the
  // learner's focus in the card (see the module doc).
  const rootRef = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const phase = pending?.phase ?? null;
  useLayoutEffect(() => {
    if (!refocus.current || phase === 'ask') return;
    refocus.current = false;
    if (phase === 'shown') rootRef.current?.focus({ preventScroll: true });
  }, [phase]);
  // The 0–5 row belongs to one card: a new prompt starts closed (React's
  // "adjust state on prop change" pattern — no effect, no flash).
  const [row, setRow] = useState<{ id: string | null; open: boolean }>({
    id: pending?.id ?? null,
    open: false,
  });
  const pendingId = pending?.id ?? null;
  if (row.id !== pendingId) setRow({ id: pendingId, open: false });
  const onRow = useCallback((open: boolean) => setRow((r) => ({ ...r, open })), []);

  const card = recallCardModel(pending, view, nowIso);
  if (card === null) return null;
  const actions = recallCardActions(dispatch);
  return (
    <RecallCardBody
      card={card}
      nowIso={nowIso}
      rowOpen={row.id === card.id && row.open}
      reduced={reduced}
      {...actions}
      onReveal={() => {
        const root = rootRef.current;
        refocus.current = root !== null && root.contains(document.activeElement);
        actions.onReveal();
      }}
      onRow={onRow}
      rootRef={rootRef}
    />
  );
}

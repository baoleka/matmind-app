/**
 * GradeRow — the ONE 0–5 self-grade row (plan §3.2 "Grade row"; Phase 3
 * spec §3.2 G-1..G-8, built complete in Phase 2 P2-T6 so Phase 3 only
 * extends it). Review, the technique self-test and the graph's recall card
 * all grade through it.
 *
 * Markup (G-1):
 *   div.k-graderow[role=group][aria-label]
 *     div.k-graderow__caps[aria-hidden]   "Forgot" over 0–2 · "Recalled" over 3–5
 *     div.k-graderow__btns                grid 3 · gap · 3
 *       button.k-graderow__btn.k-graderow__btn--{fail|fail|fail|hard|good|easy}[data-q]
 *         span.k-graderow__num · span.k-graderow__label (GRADE_LABELS[q]) · [span.k-graderow__hint]
 *       span.k-graderow__gap[aria-hidden]  after button 2 — SM-2's q < 3 restart line
 *     [p.k-graderow__note]                "Preview: next review if you pick that grade"
 *     [span.k-graderow__desc[hidden] × n] each button's spoken preview (aria-describedby)
 *
 * Why the gap: 0–2 restart the card (reps → 0) and 3–5 advance it, so the
 * row is two groups, not a scale; the gap and the captions stop "Hard"
 * being misused as a fail (the Anki finding). One solid button (Easy, the
 * `--positive` fill — a grade, not the screen's filled ink button).
 *
 * Behaviour:
 * - G-3 keys: a DOCUMENT CAPTURE listener while mounted and `keyboard !==
 *   false` — digits 0–5 grade (preventDefault + stopPropagation), ignored
 *   while disabled, when already handled, with Ctrl / Alt / Meta held, or
 *   from a text field. **Every consumer under `src/app/screens/graph/**` passes
 *   `keyboard={false}`**: the graph owns digits through `keyAction` (where
 *   1 / 2 are the focus-degree stepper) and this listener would swallow them.
 * - G-4 haptic: `confirm` (12 ms) iff q ≥ 3, nothing on 0–2 — failure is
 *   never punished physically. The row is the ONE haptic owner of a grade;
 *   callers must not vibrate again.
 * - G-5 `disabled`: all six disabled; the pressed one carries `aria-busy`.
 * - G-6 `autoFocus`: the row GROUP takes focus once mounted (tabIndex -1,
 *   `preventScroll`), never a grade button. Digits still grade (the listener
 *   is on the document), but an Enter / Space that follows the reveal —
 *   a held key's auto-repeat, a second press, Space to scroll the notes —
 *   can no longer click "0 Blackout" and write an irreversible failing
 *   grade; and the revealed answer is not scrolled away to bring the row
 *   into view. Tab moves on to the buttons as usual.
 * - G-6 activation guard (every consumer, `autoFocus` or not): an Enter /
 *   Space on a grade button presses it only as a FRESH press made after the
 *   row mounted. An auto-repeat never presses one, and neither does a key
 *   whose press began before the mount (the Enter / Space that revealed
 *   the answer, released over a button — Space activates on keyup). The
 *   row's capture-phase key handlers `preventDefault` those, which cancels
 *   the browser's native button activation (`blockGradeActivation`).
 * - G-7 `enter` (default on): the row rises 8 px and fades in 60 ms after
 *   mount (`tween('base','decel')`); reduced motion keeps the fade only.
 * - G-8 press: scale .97 over --dur-instant (tokens.css; none under RM).
 *
 * Phase 3 P3-T3 additions (all optional, Phase 2 call sites unchanged):
 * - The interval-PREVIEW slot. `hint` may return plain text (Phase 2) or a
 *   preview `{ short, label }` — pass `previewGrade(srs, q, nowIso)` itself:
 *   `short` ("→ 3 d" / "logged only") fills `span.k-graderow__hint`, and the
 *   span's `title` reads "Preview: <label>". The slot is always titled as a
 *   preview because it is one: `recordReview` (its `canAdvanceSrs`) decides
 *   what a grade does, and the row never reads nor claims `advances` — the
 *   preview type it accepts has no such field.
 * - The preview is said, not only hovered (follow-up B6: a `title` never
 *   reaches a touch user or a screen reader). Once any slot is shown, the
 *   row carries ONE visible caption under the buttons, `GRADE_PREVIEW_NOTE`
 *   ("Preview: next review if you pick that grade"), and every button with
 *   a slot is `aria-describedby` a `hidden` span holding its spoken preview
 *   (`gradeHintSlot().description`: "Preview: next review in 3 days", or
 *   "Preview: logged only, reviewed today"). When every grade would only be
 *   logged, the caption says it once (`GRADE_LOGGED_NOTE`) and no slot shows.
 *   The visible "→ 3 d" is
 *   `aria-hidden` inside the button, so a screen reader hears "4 Good",
 *   then the description — never "right arrow 3 d". Conditional wording
 *   only: nothing says a grade WILL move the card.
 * - Keys, hardened: a held digit grades once (its auto-repeats are still
 *   claimed, so they never reach a screen's own shortcuts); an IME
 *   composition and anything inside an editing host (`isContentEditable`)
 *   never grade; a row that is EXITING under `<AnimatePresence>` (still
 *   mounted, already leaving) no longer listens — a digit pressed during a
 *   card's exit can never grade the card behind it.
 *
 * `Quality` comes from src/shared/srs — the kit never imports a screen.
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { motion, useIsPresent, useReducedMotionConfig } from 'motion/react';
import { GRADE_LABELS } from '../../../shared/constants';
import { countNoun } from '../../../shared/plural';
import { isQuality, type Quality } from '../../../shared/srs';
import { haptic, type HapticKind } from '../../pwa/haptics';
import { tween } from '../motion';
import { coveredByModalDialog } from './modalDialog';
import { inTypeahead } from './typeahead';

/** The six grades, left to right. */
export const GRADE_QUALITIES: readonly Quality[] = [0, 1, 2, 3, 4, 5];

/** Tint per grade (G-2): 0–2 danger, 3 warning, 4 positive outline, 5 positive fill. */
export type GradeTint = 'fail' | 'hard' | 'good' | 'easy';

export function gradeTint(q: Quality): GradeTint {
  if (q <= 2) return 'fail';
  if (q === 3) return 'hard';
  return q === 4 ? 'good' : 'easy';
}

/** Default accessible name of the row. */
export const GRADE_ROW_LABEL = 'Grade 0 to 5';

/** The two captions over the groups (both sides of SM-2's q < 3 restart rule). */
export const GRADE_CAPS = { fail: 'Forgot', pass: 'Recalled' } as const;

/** G-4: the haptic a grade earns — `confirm` for a recalled card, nothing for a failed one. */
export function gradeHaptic(q: Quality): HapticKind | null {
  return q >= 3 ? 'confirm' : null;
}

/** A grade press: the haptic (if any) then the caller — the one place both happen. */
export function pressGrade(q: Quality, onGrade: (q: Quality) => void): void {
  const kind = gradeHaptic(q);
  if (kind !== null) haptic(kind);
  onGrade(q);
}

/**
 * An interval preview for the hint slot — structurally `GradePreview`
 * (src/shared/srs) minus `advances` (its `intervalDays` is optional here,
 * used only to word the spoken description): the row shows what a grade
 * WOULD do and never learns whether it will.
 */
export interface GradeHintPreview {
  /** In the slot: "→ 3 d" or "logged only" (fits six columns). */
  short: string;
  /** The full wording for the title: "→ 3 d" or "logged only, reviewed today". */
  label: string;
  /**
   * The interval the preview shows, in days, or null for "logged only" —
   * only to SAY the slot ("next review in 3 days"); `GradePreview` has it.
   */
  intervalDays?: number | null;
}

/** What `hint(q)` may return: plain text, a preview, or nothing. */
export type GradeHint = string | GradeHintPreview | null;

/** Every hint slot is titled as a preview (the saved review is the truth). */
export const GRADE_PREVIEW_PREFIX = 'Preview: ';

/** The row's one visible caption for its preview slots (shown once any slot is). */
export const GRADE_PREVIEW_NOTE = 'Preview: next review if you pick that grade';

/**
 * The caption when every grade would only be logged (reviewed earlier today).
 * Six times the same two words say less than one sentence, so it is said once
 * and the slots stay empty; each button still has it as its description.
 */
export const GRADE_LOGGED_NOTE = 'Already reviewed today: logged only, next review unchanged';

/** One grade's preview slot: what shows, its hover title, and what a screen reader hears. */
export interface GradeHintSlot {
  /** Visible in the button (`aria-hidden` there): "→ 3 d" / "logged only". */
  text: string;
  /** The span's hover title: "Preview: → 3 d". */
  title: string;
  /** The button's accessible description: "Preview: next review in 3 days". */
  description: string;
}

/** The hint slot for one grade — its text, title and spoken description — or null (no slot). */
export function gradeHintSlot(hint: GradeHint | undefined): GradeHintSlot | null {
  if (hint === null || hint === undefined) return null;
  const text = typeof hint === 'string' ? hint : hint.short;
  if (text === '') return null;
  const label = typeof hint === 'string' ? hint : hint.label;
  const days = typeof hint === 'string' ? undefined : hint.intervalDays;
  const spoken = typeof days === 'number' ? `next review in ${countNoun(days, 'day')}` : label;
  return {
    text,
    title: `${GRADE_PREVIEW_PREFIX}${label}`,
    description: `${GRADE_PREVIEW_PREFIX}${spoken}`,
  };
}

/** A preview that moves nothing: `previewGrade`'s `intervalDays: null`. */
function isLoggedOnly(hint: GradeHint | undefined): boolean {
  return typeof hint === 'object' && hint !== null && hint.intervalDays === null;
}

/** The slice of a KeyboardEvent G-3 reads (a plain object in tests). */
export interface GradeKeyEvent {
  key: string;
  defaultPrevented: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  target: EventTarget | null;
  /** An auto-repeat of a held key: still claimed, never graded again (`handleGradeKey`). */
  repeat?: boolean;
  /** Mid IME composition: the key belongs to the text being composed. */
  isComposing?: boolean;
}

const TEXT_TARGET = 'input, textarea, select, [contenteditable]';

function isTextTarget(target: EventTarget | null): boolean {
  if (target === null || typeof target !== 'object') return false;
  // Any element inside an editing host, whatever its own attributes.
  if ((target as { isContentEditable?: unknown }).isContentEditable === true) return true;
  // A result row that sends what is typed on it into its search field.
  if (inTypeahead(target)) return true;
  const matches = (target as { matches?: unknown }).matches;
  if (typeof matches !== 'function') return false;
  try {
    return (matches as (s: string) => boolean).call(target, TEXT_TARGET) === true;
  } catch {
    return false;
  }
}

/**
 * G-3: the grade a keydown asks for, or null when the row must leave it
 * alone. Shift does not count as a modifier: on an AZERTY keyboard the top
 * row types its digits WITH Shift, and `key` is already the digit. A
 * repeat is still answered here: `handleGradeKey` claims it, grades it never.
 */
export function gradeFromKey(e: GradeKeyEvent, disabled: boolean): Quality | null {
  if (disabled || e.defaultPrevented) return null;
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  if (e.isComposing === true) return null;
  if (!/^[0-5]$/.test(e.key)) return null;
  if (isTextTarget(e.target)) return null;
  const q = Number(e.key);
  return isQuality(q) ? q : null;
}

/** A keydown as the document listener sees it: what G-3 reads, plus the two claims. */
export interface GradeKeyDown extends GradeKeyEvent {
  preventDefault(): void;
  stopPropagation(): void;
}

/**
 * The document listener's whole decision (G-3), DOM-free so tests can drive
 * it: an exiting row leaves every key alone; a digit the row answers is
 * claimed (preventDefault + stopPropagation, before any bubble listener);
 * a claimed auto-repeat grades nothing. Returns the grade to press, or null.
 */
export function handleGradeKey(
  e: GradeKeyDown,
  row: { present: boolean; disabled: boolean; covered?: boolean },
): Quality | null {
  // An exiting row is still mounted: the digit belongs to what replaces it. A row
  // under a modal dialog it is not in (the search sheet opened over a self-test) is
  // not the one asked: the dialog's own keys take it.
  if (!row.present || row.covered === true) return null;
  const q = gradeFromKey(e, row.disabled);
  if (q === null) return null;
  e.preventDefault();
  e.stopPropagation();
  // A held digit grades once; its auto-repeats are swallowed, not re-graded.
  if (e.repeat === true) return null;
  return q;
}

/** The keys that natively press a focused button: Enter (on keydown) and Space (on keyup). */
export const GRADE_ACTIVATION_KEYS: ReadonlySet<string> = new Set(['Enter', ' ']);

/** The slice of a keydown / keyup the activation guard reads (a plain object in tests). */
export interface GradeActivationEvent {
  type: string;
  key: string;
  /** An auto-repeat of a held key. */
  repeat?: boolean;
}

/**
 * G-6 activation guard, DOM-free: must the NATIVE activation of a grade
 * button by this Enter / Space event be cancelled? `down` holds the
 * activation keys pressed inside the row since it mounted; the guard keeps
 * it up to date. `onButton`: the event targets a grade button (anything
 * else in the row — the focused group itself — is left alone).
 * - keydown, auto-repeat → cancelled: a held key never presses a grade;
 * - keydown, fresh → allowed (a learner who tabbed to a button chose it),
 *   and remembered in `down`;
 * - keyup of a key NOT in `down` → cancelled: its press began before the
 *   row mounted (the Enter / Space that revealed the answer).
 */
export function blockGradeActivation(
  e: GradeActivationEvent,
  down: Set<string>,
  onButton: boolean,
): boolean {
  if (!GRADE_ACTIVATION_KEYS.has(e.key)) return false;
  if (e.type === 'keydown') {
    if (e.repeat === true) return onButton;
    down.add(e.key);
    return false;
  }
  if (e.type === 'keyup') {
    const pressedSinceMount = down.delete(e.key);
    return onButton && !pressedSinceMount;
  }
  return false;
}

/** The event targets one of the row's grade buttons (duck-typed: tests pass plain objects). */
export function isGradeButtonTarget(target: EventTarget | null): boolean {
  if (target === null || typeof target !== 'object') return false;
  const closest = (target as { closest?: unknown }).closest;
  if (typeof closest !== 'function') return false;
  try {
    return (closest as (s: string) => unknown).call(target, '.k-graderow__btn') !== null;
  } catch {
    return false;
  }
}

/**
 * G-6: what `autoFocus` focuses — the row's group element itself, without
 * scrolling. Never a grade button: a focused "0 Blackout" turns the Enter
 * that revealed the answer (its auto-repeat, or the next press) into a
 * failing grade.
 */
export function focusGradeRow(root: { focus(options?: FocusOptions): void } | null): void {
  root?.focus({ preventScroll: true });
}

export interface GradeRowProps {
  onGrade: (q: Quality) => void;
  /**
   * The interval-preview slot under a grade's caption: text ("→ 3 d"), a
   * preview (`previewGrade(srs, q, nowIso)` — `short` shows, `label` titles
   * it, `intervalDays` words its description), or null for none. Always
   * titled, captioned and described as a preview — never a promise.
   */
  hint?: (q: Quality) => GradeHint;
  /** Ring on the suggested grade (e.g. the AI's). */
  suggested?: Quality | null;
  /** All six disabled (a write in flight); the pressed one gets aria-busy. */
  disabled?: boolean;
  /**
   * Focus the row GROUP once mounted (fine pointers): digits grade, Enter /
   * Space press nothing, and the page does not scroll to it.
   */
  autoFocus?: boolean;
  /** Accessible name of the group (default "Grade 0 to 5"). */
  ariaLabel?: string;
  /** Digits 0–5 grade (default true). Pass false under screens/graph — the graph owns its keys. */
  keyboard?: boolean;
  /** Rise-and-fade enter (default true). */
  enter?: boolean;
}

export interface GradeRowViewProps {
  onGrade: (q: Quality) => void;
  /** Told which grade was pressed, before `onGrade` runs (the busy marker). */
  onPressed?: (q: Quality) => void;
  hint?: (q: Quality) => GradeHint;
  suggested?: Quality | null;
  disabled?: boolean;
  /** The grade the learner pressed last (aria-busy while disabled). */
  pressed?: Quality | null;
  /** Prefix of the preview descriptions' ids — unique per row (GradeRow passes `useId()`). */
  idBase?: string;
}

/** The id of grade q's spoken preview (`aria-describedby` target). */
export function gradeDescriptionId(idBase: string, q: Quality): string {
  return `${idBase}-preview-${q}`;
}

/** The caps, the six buttons and the preview caption — hook-free, so tests can walk it and press it. */
export function GradeRowView({
  onGrade,
  onPressed,
  hint,
  suggested = null,
  disabled = false,
  pressed = null,
  idBase = 'k-graderow',
}: GradeRowViewProps) {
  const hints = GRADE_QUALITIES.map((q) => hint?.(q));
  const slots = hints.map((given) => gradeHintSlot(given));
  const loggedOnly = hints.every(isLoggedOnly);
  const buttons = GRADE_QUALITIES.map((q) => {
    const slot = slots[q] ?? null;
    const classes = ['k-graderow__btn', `k-graderow__btn--${gradeTint(q)}`];
    if (suggested === q) classes.push('k-graderow__btn--suggested');
    return (
      <button
        key={q}
        type="button"
        className={classes.join(' ')}
        data-q={q}
        disabled={disabled}
        aria-busy={disabled && pressed === q ? true : undefined}
        aria-describedby={slot !== null ? gradeDescriptionId(idBase, q) : undefined}
        onClick={() => {
          if (disabled) return;
          onPressed?.(q);
          pressGrade(q, onGrade);
        }}
      >
        <span className="k-graderow__num">{q}</span>
        <span className="k-graderow__label">{GRADE_LABELS[q]}</span>
        {slot !== null && !loggedOnly && (
          // Said through the description instead ("next review in 3 days").
          <span className="k-graderow__hint" title={slot.title} aria-hidden="true">
            {slot.text}
          </span>
        )}
      </button>
    );
  });
  const previewed = slots.some((slot) => slot !== null);
  return (
    <>
      <div className="k-graderow__caps" aria-hidden="true">
        <span>{GRADE_CAPS.fail}</span>
        <span>{GRADE_CAPS.pass}</span>
      </div>
      <div className="k-graderow__btns">
        {buttons.slice(0, 3)}
        <span className="k-graderow__gap" aria-hidden="true" />
        {buttons.slice(3)}
      </div>
      {previewed && (
        <p className="k-graderow__note">{loggedOnly ? GRADE_LOGGED_NOTE : GRADE_PREVIEW_NOTE}</p>
      )}
      {GRADE_QUALITIES.map((q) => {
        const slot = slots[q] ?? null;
        // `hidden`: read only as its button's description, never on its own.
        return slot === null ? null : (
          <span key={q} id={gradeDescriptionId(idBase, q)} className="k-graderow__desc" hidden>
            {slot.description}
          </span>
        );
      })}
    </>
  );
}

export function GradeRow({
  onGrade,
  hint,
  suggested = null,
  disabled = false,
  autoFocus = false,
  ariaLabel = GRADE_ROW_LABEL,
  keyboard = true,
  enter = true,
}: GradeRowProps) {
  const reduced = useReducedMotionConfig() === true;
  // False while an <AnimatePresence> parent plays this row's exit (true anywhere else).
  const present = useIsPresent();
  const idBase = useId();
  const [pressed, setPressed] = useState<Quality | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // The key listener reads the latest props without re-subscribing per render.
  const onGradeRef = useRef(onGrade);
  const disabledRef = useRef(disabled);
  const presentRef = useRef(present);
  useEffect(() => {
    onGradeRef.current = onGrade;
    disabledRef.current = disabled;
    presentRef.current = present;
  }, [onGrade, disabled, present]);

  // G-3: capture phase on document, so a digit is claimed before any bubble
  // listener (a screen's own shortcut map) sees it.
  useEffect(() => {
    if (!keyboard) return;
    const onKey = (e: KeyboardEvent): void => {
      const q = handleGradeKey(e, {
        present: presentRef.current,
        disabled: disabledRef.current,
        covered: coveredByModalDialog(rootRef.current),
      });
      if (q === null) return;
      setPressed(q);
      pressGrade(q, onGradeRef.current);
    };
    document.addEventListener('keydown', onKey, { capture: true });
    return () => document.removeEventListener('keydown', onKey, { capture: true });
  }, [keyboard]);

  // G-6: the group, never a grade button (see the header), and no scroll.
  useEffect(() => {
    if (!autoFocus) return;
    focusGradeRow(rootRef.current);
  }, [autoFocus]);

  // G-6 activation guard: the Enter / Space keys pressed inside the row since it mounted.
  const activationDownRef = useRef<Set<string>>(new Set());
  const guardActivation = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    const onButton = isGradeButtonTarget(e.target);
    if (blockGradeActivation(e, activationDownRef.current, onButton)) e.preventDefault();
  };

  // Focusable only by script, and only when asked to take focus: no extra tab stop.
  const tabIndex = autoFocus ? -1 : undefined;

  const view = (
    <GradeRowView
      onGrade={onGrade}
      onPressed={setPressed}
      hint={hint}
      suggested={suggested}
      disabled={disabled}
      pressed={pressed}
      idBase={idBase}
    />
  );

  if (!enter) {
    return (
      <div
        ref={rootRef}
        className="k-graderow"
        role="group"
        aria-label={ariaLabel}
        tabIndex={tabIndex}
        onKeyDownCapture={guardActivation}
        onKeyUpCapture={guardActivation}
      >
        {view}
      </div>
    );
  }
  // G-7: a state transition with a delay, never a setTimeout.
  return (
    <motion.div
      ref={rootRef}
      className="k-graderow"
      role="group"
      aria-label={ariaLabel}
      tabIndex={tabIndex}
      onKeyDownCapture={guardActivation}
      onKeyUpCapture={guardActivation}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
      animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
      transition={{ ...tween('base', 'decel'), delay: 0.06 }}
    >
      {view}
    </motion.div>
  );
}
